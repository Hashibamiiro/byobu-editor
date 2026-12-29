// Synthetic browser DB isolation checks for createTranslationCopy (localhost:4185).
// No fixture file, no TTS/LLM/network: the work, assets, sessions, keys, audio rows
// and trash are seeded directly into IndexedDB.
let db, useViewerStore;

async function appImport(pathname) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try {
      const u = new URL(name);
      return u.origin === location.origin && u.pathname === pathname;
    } catch { return false; }
  });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  return new Function('spec', 'return import(spec)')(spec);
}

async function ensureModules() {
  if (!db) db = (await appImport('/src/db/database.ts')).db;
  if (!useViewerStore) useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hex = buf => Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
const json = value => JSON.stringify(value);

function collect() {
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  return {checks, failed, notes, ok};
}

async function rejects(fn, pattern, label) {
  try {
    await fn();
    return `${label}: expected rejection`;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return pattern.test(message) ? '' : `${label}: unexpected message ${message}`;
  }
}

function makeWav(ms = 80, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) {
    v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  }
  return new Uint8Array(buf);
}

const stale = () => ({
  reading: 'ふるい読み',
  ttsText: 'old tts',
  acting: 'soft',
  actingTags: ['[soft]'],
  takeDraft: {text: 'draft', voice: 'v1', seed: '1', sourceText: 'Hello', sourceSpeaker: 'a', savedAt: 1},
  audioParts: ['voice.wav'],
  detachedAudioParts: ['voice.wav'],
  voiceReview: {originalText: 'Hello', status: 'keep', reviewedText: 'Hello'},
});

const STALE_FIELDS = Object.keys(stale());

function scriptFixture() {
  return {
    cast: {
      narrator: {name: '地の文', slot: 0, voice: ''},
      a: {
        name: 'アリス',
        slot: 1,
        voice: 'v1',
        expressions: {normal: 'a_normal.png'},
        outfits: {casual: 'a_casual.png'},
      },
    },
    initialCast: ['a'],
    background: 'bg.png',
    sounds: [{id: 'bgm1', kind: 'bgm', asset: 'voice.wav', start: 1, end: 2, volume: 50, loop: false, enabled: true}],
    book: {base: {light: 80}, scenes: {}, lines: {}},
    lines: [
      {
        lineId: 'l0', speaker: 'a', text: 'Hello', ...stale(),
        enter: ['a'], art: {asset: 'bg.png', endLine: 2}, expression: 'normal', image: 'cg.png',
        looks: {a: {expression: 'normal', outfit: 'casual'}}, lineLooks: {a: {expression: 'normal'}},
        reaction: {a: 'normal'},
      },
      {lineId: 'l1', speaker: 'a', text: 'Keep', ...stale(), exit: ['a']},
      {
        lineId: 'l2', speaker: 'narrator', text: 'Note', infoOnly: true, ...stale(),
        enter: ['a'], custom: {keep: {nested: true}},
      },
      {lineId: 'l3', speaker: 'narrator', text: 'End'},
    ],
  };
}

async function resetApp() {
  await ensureModules();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    cartridges: [], stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1, canUndoStructure: false, canRedoStructure: false,
  });
  await sleep(120);
}

async function assetSnapshot(owner) {
  const rows = await db.assets.where('cartridgeId').equals(owner).toArray();
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return Promise.all(rows.map(async a => ({
    name: a.name, mime: a.mime, bytes: hex(await a.blob.arrayBuffer()),
  })));
}

async function audioSnapshot(owner) {
  const rows = await db.audio.where('owner').equals(owner).toArray();
  rows.sort((a, b) => a.key.localeCompare(b.key));
  return rows.map(r => ({key: r.key, len: r.data.byteLength, bytes: hex(r.data)}));
}

async function ownerSnapshot(owner, extra = {}) {
  const rows = extra.rows ? await extra.rows : {};
  return {
    work: json(await db.cartridges.get(owner)),
    assets: json(await assetSnapshot(owner)),
    sessions: json(await db.sessions.where('cartridgeId').equals(owner).toArray()),
    audio: json(await audioSnapshot(owner)),
    assetTrash: json(await db.assetTrash.where('owner').equals(owner).toArray()),
    lineTrash: json(await db.lineTrash.where('owner').equals(owner).toArray()),
    lineTrashAudio: json(await db.lineTrashAudio.where('owner').equals(owner).toArray()),
    rows,
  };
}

async function seed(sourceId) {
  const script = scriptFixture();
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const wav = makeWav();
  const bgBlob = new Blob([png], {type: 'image/png'});
  const voiceBlob = new Blob([wav], {type: 'audio/wav'});
  const work = {
    id: sourceId,
    name: '原作',
    fileName: '原作.charx',
    importedAt: 1,
    assetCount: 2,
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '原作',
        description: 'PRIVATE_CARD_NOTE',
        extensions: {
          byobu: script,
          byobuLore: [{id: 'lore1', content: 'Lore stays original'}],
          byobuWorld: {location: 'keep-world', secret: 'DO_NOT_COPY_KEYS'},
        },
      },
    },
    sceneManifest: {
      version: 1,
      scenes: [{id: 's1', charId: 'a', label: 'Scene', stages: [{index: 0, image: 'bg.png', label: '', text: '', audio: 'voice.wav', ttsText: 'old'}]}],
    },
  };
  const takeKey = `take:${JSON.stringify({id: 'take-1', line: 0, voice: 'v1', text: 'Hello', seed: 1, seconds: 1})}`;
  const session = {
    id: 'sess-1', cartridgeId: sourceId, kind: 'chat', title: 'Private chat', updatedAt: 2, fmIndex: 0,
    messages: [{role: 'user', data: 'SECRET_CHAT_LOG'}], scriptstate: {x: '1'},
  };
  await db.transaction('rw', db.tables, async () => {
    await db.assets.bulkAdd([
      {cartridgeId: sourceId, name: 'bg.png', mime: 'image/png', blob: bgBlob},
      {cartridgeId: sourceId, name: 'voice.wav', mime: 'audio/wav', blob: voiceBlob},
    ]);
    await db.cartridges.add(work);
    await db.sessions.add(session);
    await db.prefs.put({key: 'llm_config_v1', value: {apiKey: 'sk-SECRET-KEY'}});
    await db.audio.bulkAdd([
      {owner: sourceId, key: takeKey, data: wav.slice().buffer},
      {owner: sourceId, key: 'choice:0', data: new TextEncoder().encode('take-1').buffer},
      {owner: sourceId, key: 'note:take-1', data: new TextEncoder().encode('private memo').buffer},
    ]);
    await db.assetTrash.add({id: 'at-1', owner: sourceId, name: 'old.png', blob: bgBlob, created: 3, reason: 'delete'});
    await db.lineTrash.add({
      id: 'lt-1', owner: sourceId, index: 0, created: 3, speaker: 'a', text: 'Deleted',
      line: {speaker: 'a', text: 'Deleted'}, takeCount: 0, memoCount: 0,
    });
    await db.lineTrashAudio.add({trashId: 'lt-1', owner: sourceId, key: 'note:take-1', data: new Uint8Array([1, 2, 3]).buffer});
  });
  try {
    localStorage.setItem(`byobu:take-draft-consent:v1:${sourceId}`, '1');
    localStorage.setItem('byobu.lang', 'ja');
  } catch { /* ignore */ }
  useViewerStore.setState({
    cartridges: [work],
    activeCartridge: work,
    sessions: [session],
    activeSession: session,
    notice: null,
    error: null,
    loading: false,
  });
  return {work, script, session};
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  const sourceId = 'source-work';
  try {
    await resetApp();
    const {work, script, session} = await seed(sourceId);
    const prefsBefore = json(await db.prefs.toArray());
    const lsBefore = json(Object.fromEntries(Array.from({length: localStorage.length}, (_, i) => {
      const k = localStorage.key(i);
      return [k, localStorage.getItem(k)];
    }).sort((a, b) => String(a[0]).localeCompare(String(b[0])))));
    const before = await ownerSnapshot(sourceId);
    const originalScriptJson = json(script);

    const source = script.lines.map(l => l.text);
    const translated = ['こんにちは', 'Keep', '注記', 'End'];
    await useViewerStore.getState().createTranslationCopy({workId: sourceId, source, translated, language: 'en'});

    const all = await db.cartridges.toArray();
    ok('creates one separate shelf work', all.length === 2, `count=${all.length}`);
    const copy = all.find(c => c.id !== sourceId);
    ok('new work has its own ID', !!copy && copy.id !== sourceId, `newId=${copy?.id}`);
    if (!copy) throw Error('translated copy missing');
    ok('title carries target language', copy.name === '原作（en）' && copy.name !== work.name, copy.name);
    ok('file name follows new title', copy.fileName === '原作（en）.byobu', copy.fileName);
    ok('card title uses shelf title', copy.card?.data?.name === copy.name, copy.card?.data?.name);
    ok('original work row unchanged', json(await db.cartridges.get(sourceId)) === before.work);
    ok('active work is not switched', useViewerStore.getState().activeCartridge?.id === sourceId);
    ok('active session is not switched', useViewerStore.getState().activeSession?.id === 'sess-1');
    ok('shelf state lists both works', useViewerStore.getState().cartridges.length === 2);
    ok('translation notice mentions both addition and unchanged original',
      /翻訳版/.test(useViewerStore.getState().notice ?? '') && /原作は変更していません/.test(useViewerStore.getState().notice ?? ''),
      useViewerStore.getState().notice ?? '');
    ok('error stays clear', useViewerStore.getState().error === null);

    const copyScript = copy.card.data.extensions.byobu;
    ok('script line count is preserved', copyScript.lines.length === script.lines.length);
    ok('translated line 0 text is updated', copyScript.lines[0].text === 'こんにちは', copyScript.lines[0].text);
    ok('translated line 0 drops stale fields',
      STALE_FIELDS.every(field => !Object.hasOwn(copyScript.lines[0], field)),
      STALE_FIELDS.filter(field => Object.hasOwn(copyScript.lines[0], field)).join(','));
    ok('translated line 0 keeps speaker/lineId', copyScript.lines[0].speaker === 'a' && copyScript.lines[0].lineId === 'l0');
    ok('translated line 0 keeps stage cues',
      json(copyScript.lines[0].enter) === json(script.lines[0].enter)
      && json(copyScript.lines[0].art) === json(script.lines[0].art)
      && copyScript.lines[0].expression === script.lines[0].expression
      && copyScript.lines[0].image === script.lines[0].image
      && json(copyScript.lines[0].looks) === json(script.lines[0].looks)
      && json(copyScript.lines[0].lineLooks) === json(script.lines[0].lineLooks)
      && json(copyScript.lines[0].reaction) === json(script.lines[0].reaction));
    ok('untranslated line 1 keeps all original fields including reading/audio/takeDraft',
      json(copyScript.lines[1]) === json(script.lines[1]),
      json(copyScript.lines[1]));
    ok('translated info-only line 2 keeps infoOnly and custom data',
      copyScript.lines[2].text === '注記' && copyScript.lines[2].infoOnly === true
      && json(copyScript.lines[2].custom) === json(script.lines[2].custom)
      && json(copyScript.lines[2].enter) === json(script.lines[2].enter));
    ok('translated info-only line 2 drops stale fields',
      STALE_FIELDS.every(field => !Object.hasOwn(copyScript.lines[2], field)),
      STALE_FIELDS.filter(field => Object.hasOwn(copyScript.lines[2], field)).join(','));
    ok('untranslated line 3 unchanged', json(copyScript.lines[3]) === json(script.lines[3]));
    ok('cast and direction data are preserved',
      json(copyScript.cast) === json(script.cast)
      && copyScript.background === script.background
      && json(copyScript.sounds) === json(script.sounds)
      && json(copyScript.book) === json(script.book)
      && json(copyScript.initialCast) === json(script.initialCast));
    ok('card extras and scene manifest are preserved',
      json(copy.card.data.extensions.byobuLore) === json(work.card.data.extensions.byobuLore)
      && json(copy.card.data.extensions.byobuWorld) === json(work.card.data.extensions.byobuWorld)
      && json(copy.sceneManifest) === json(work.sceneManifest));
    ok('original card script was not mutated',
      json((await db.cartridges.get(sourceId)).card.data.extensions.byobu) === originalScriptJson);

    const copyAssets = await assetSnapshot(copy.id);
    ok('assets are copied under the new work with same bytes/mimes',
      json(copyAssets) === json(await assetSnapshot(sourceId)) && copyAssets.length === 2,
      json(copyAssets));
    ok('new asset count matches copied assets', copy.assetCount === 2, String(copy.assetCount));
    ok('original assets unchanged', json(await assetSnapshot(sourceId)) === before.assets);

    ok('no chat sessions copied',
      (await db.sessions.count()) === 1
      && (await db.sessions.where('cartridgeId').equals(copy.id).count()) === 0);
    ok('no audio/take/choice/memo rows copied',
      (await db.audio.where('owner').equals(copy.id).count()) === 0,
      `new audio=${await db.audio.where('owner').equals(copy.id).count()}`);
    ok('original audio rows unchanged', json(await audioSnapshot(sourceId)) === before.audio);
    ok('preferences/API keys untouched', json(await db.prefs.toArray()) === prefsBefore);
    ok('trash and deleted-line rows not copied',
      (await db.assetTrash.where('owner').equals(copy.id).count()) === 0
      && (await db.lineTrash.where('owner').equals(copy.id).count()) === 0
      && (await db.lineTrashAudio.where('owner').equals(copy.id).count()) === 0);
    ok('original trash and deleted-line rows unchanged',
      json(await db.assetTrash.where('owner').equals(sourceId).toArray()) === before.assetTrash
      && json(await db.lineTrash.where('owner').equals(sourceId).toArray()) === before.lineTrash
      && json(await db.lineTrashAudio.where('owner').equals(sourceId).toArray()) === before.lineTrashAudio);
    const lsAfter = json(Object.fromEntries(Array.from({length: localStorage.length}, (_, i) => {
      const k = localStorage.key(i);
      return [k, localStorage.getItem(k)];
    }).sort((a, b) => String(a[0]).localeCompare(String(b[0])))));
    ok('localStorage keys are untouched', lsAfter === lsBefore);
    ok('full source snapshot unchanged after create', json(await ownerSnapshot(sourceId)) === json(before));

    // Stale source text must abort before any write.
    const staleErr = await rejects(
      () => useViewerStore.getState().createTranslationCopy({
        workId: sourceId,
        source: ['STALE', 'Keep', 'Note', 'End'],
        translated: ['こんにちは', 'Keep', '注記', 'End'],
        language: 'en',
      }),
      /元の本文が現在の台本と一致しません/,
      'stale source',
    );
    ok('stale source is rejected', staleErr === '', staleErr);
    const origActive = useViewerStore.getState().activeCartridge;
    const activeChanged = structuredClone(origActive);
    activeChanged.card.data.extensions.byobu.lines[0].text = 'ACTIVE_STALE';
    activeChanged.card.data.extensions.byobu.lines[0].lineId = 'l0';
    useViewerStore.setState({activeCartridge: activeChanged});
    const activeErr = await rejects(
      () => useViewerStore.getState().createTranslationCopy({
        workId: sourceId, source, translated, language: 'en',
      }),
      /元の本文が現在の台本と一致しません/,
      'stale active screen',
    );
    ok('stale active screen snapshot is rejected', activeErr === '', activeErr);
    useViewerStore.setState({activeCartridge: origActive});
    const countErr = await rejects(
      () => useViewerStore.getState().createTranslationCopy({workId: sourceId, source: source.slice(0, 3), translated: translated.slice(0, 3), language: 'en'}),
      /行数/,
      'source line count',
    );
    ok('source line count mismatch is rejected', countErr === '', countErr);
    const transCountErr = await rejects(
      () => useViewerStore.getState().createTranslationCopy({workId: sourceId, source, translated: translated.slice(0, 3), language: 'en'}),
      /行数/,
      'translated line count',
    );
    ok('translated line count mismatch is rejected', transCountErr === '', transCountErr);
    const emptyErr = await rejects(
      () => useViewerStore.getState().createTranslationCopy({workId: sourceId, source, translated: ['こんにちは', 'Keep', '  ', 'End'], language: 'en'}),
      /翻訳後の本文が空/,
      'empty translation',
    );
    ok('empty translated line is rejected', emptyErr === '', emptyErr);
    const missingWorkErr = await rejects(
      () => useViewerStore.getState().createTranslationCopy({workId: 'missing', source, translated, language: 'en'}),
      /作品が見つかりません/,
      'missing work',
    );
    ok('missing work is rejected', missingWorkErr === '', missingWorkErr);
    ok('failed attempts add no works or assets',
      (await db.cartridges.count()) === 2
      && (await assetSnapshot(copy.id)).length === 2
      && (await db.assets.count()) === 4,
      `works=${await db.cartridges.count()} assets=${await db.assets.count()}`);

    // A second translation must not overwrite the first and gets a distinct title/ID.
    await useViewerStore.getState().createTranslationCopy({
      workId: sourceId, source, translated: ['こんばんは', 'Keep', 'メモ', 'End'], language: 'en',
    });
    const all2 = await db.cartridges.toArray();
    const copies = all2.filter(c => c.id !== sourceId);
    ok('second translation creates another shelf work', all2.length === 3 && copies.length === 2);
    ok('translated copies have distinct IDs', copies[0].id !== copies[1].id);
    const names = copies.map(c => c.name).sort();
    ok('translated titles are unique and carry the language',
      names.length === 2 && names.includes('原作（en）') && names.includes('原作（en2）'), json(names));
    ok('first translated copy was not overwritten',
      json((await db.cartridges.get(copy.id)).card.data.extensions.byobu) === json(copyScript));
    const second = copies.find(c => c.id !== copy.id);
    ok('second copy has its own translated text and stripped fields',
      second.card.data.extensions.byobu.lines[0].text === 'こんばんは'
      && second.card.data.extensions.byobu.lines[2].text === 'メモ'
      && STALE_FIELDS.every(field => !Object.hasOwn(second.card.data.extensions.byobu.lines[0], field)));
    ok('each copy owns its own asset rows',
      (await assetSnapshot(copy.id)).length === 2
      && (await assetSnapshot(second.id)).length === 2
      && (await assetSnapshot(sourceId)).length === 2
      && (await db.assets.count()) === 6,
      `assets=${await db.assets.count()}`);
    ok('original remains unchanged after repeated translations',
      json(await ownerSnapshot(sourceId)) === json(before));

    // Deleting one copy's rows must not affect the original or the other copy.
    await db.transaction('rw', [db.cartridges, db.assets], async () => {
      await db.assets.where('cartridgeId').equals(copy.id).delete();
      await db.cartridges.delete(copy.id);
    });
    ok('deleting a copy leaves the original DB rows intact',
      json(await ownerSnapshot(sourceId)) === json(before));
    ok('deleting a copy leaves the other copy intact',
      (await db.cartridges.get(second.id)) !== undefined && (await assetSnapshot(second.id)).length === 2);

    notes.push(`new work id=${copy.id}, shelf titles=${names.join(' / ')}, assets per copy=2, sessions=${await db.sessions.count()}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

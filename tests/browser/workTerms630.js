// Synthetic browser DB isolation checks for work terms and lore translation copies (localhost:4186).
// No fixture file, no TTS/LLM/network: works, assets, sessions, keys, audio rows,
// trash rows and glossary are seeded directly into IndexedDB.
let db, useViewerStore, getWorkTerms, loreSignature, getWorkLore;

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
  if (!getWorkTerms) {
    const core = await appImport('/src/core/workTerms.ts');
    getWorkTerms = core.getWorkTerms;
    loreSignature = core.loreSignature;
  }
  if (!getWorkLore) getWorkLore = (await appImport('/src/core/loreTransfer.ts')).getWorkLore;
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

function makeWav(ms = 60, rate = 8000, freq = 440) {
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
      {lineId: 'l0', speaker: 'a', text: 'Hello', enter: ['a'], art: {asset: 'bg.png', endLine: 2}},
      {lineId: 'l1', speaker: 'a', text: 'End', exit: ['a']},
    ],
  };
}

function loreFixture() {
  return [
    {
      id: 'lore_1',
      name: 'Hero',
      comment: 'Hero notes',
      keys: ['hero', 'sword'],
      secondary_keys: ['light'],
      content: 'A hero protects the realm.',
      enabled: true,
      constant: false,
      case_sensitive: true,
      position: 'before_char',
      depth: 4,
      insertion_order: 10,
      selective: true,
      customMeta: {keep: true, tags: ['a', 'b']},
    },
    {
      id: 'lore_2',
      name: 'Villain',
      comment: 'Villain notes',
      keys: ['villain'],
      secondary_keys: [],
      content: 'A villain plots in the dark.',
      enabled: false,
      constant: true,
      case_sensitive: false,
      position: 'after_char',
      depth: 2,
      insertion_order: 20,
      selective: false,
      customMeta: {keep: 'villain'},
    },
    {
      id: 'lore_3',
      name: 'World',
      comment: 'World notes',
      keys: ['world'],
      secondary_keys: ['castle'],
      content: 'The castle floats above the sea.',
      enabled: true,
      constant: false,
      case_sensitive: false,
      position: 'at_depth',
      depth: 1,
      insertion_order: 30,
      selective: true,
      customMeta: 'untouched-entry',
    },
  ];
}

function termsFixture() {
  return {
    en: [
      {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
      {source: '魔王', target: 'Demon Lord'},
    ],
    ko: [{source: '勇者', target: '영웅'}],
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

function lsSnapshot() {
  return json(Object.fromEntries(Array.from({length: localStorage.length}, (_, i) => {
    const k = localStorage.key(i);
    return [k, localStorage.getItem(k)];
  }).sort((a, b) => String(a[0]).localeCompare(String(b[0])))));
}

async function ownerSnapshot(owner) {
  return {
    work: json(await db.cartridges.get(owner)),
    assets: json(await assetSnapshot(owner)),
    sessions: json(await db.sessions.where('cartridgeId').equals(owner).toArray()),
    audio: json(await audioSnapshot(owner)),
    assetTrash: json(await db.assetTrash.where('owner').equals(owner).toArray()),
    lineTrash: json(await db.lineTrash.where('owner').equals(owner).toArray()),
    lineTrashAudio: json(await db.lineTrashAudio.where('owner').equals(owner).toArray()),
  };
}

async function seed(sourceId) {
  const script = scriptFixture();
  const lore = loreFixture();
  const terms = termsFixture();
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
          byobuLore: lore,
          byobuTerms: terms,
          byobuWorld: {location: 'castle', secret: 'DO_NOT_COPY_KEYS'},
          otherExtension: {keep: true},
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
    await db.prefs.put({key: 'llm_config_v1', value: {apiKey: '***'}});
    await db.audio.bulkAdd([
      {owner: sourceId, key: takeKey, data: wav.slice().buffer},
      {owner: sourceId, key: 'choice:0', data: new TextEncoder().encode('take-1').buffer},
    ]);
    await db.assetTrash.add({id: 'at-1', owner: sourceId, name: 'old.png', blob: bgBlob, created: 3, reason: 'delete'});
    await db.lineTrash.add({
      id: 'lt-1', owner: sourceId, index: 0, created: 3, speaker: 'a', text: 'Deleted',
      line: {speaker: 'a', text: 'Deleted'}, takeCount: 0, memoCount: 0,
    });
    await db.lineTrashAudio.add({trashId: 'lt-1', owner: sourceId, key: 'memo:0', data: new Uint8Array([4, 5, 6]).buffer});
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
  return {work, script, lore, terms, session};
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  const sourceId = 'source-work';
  try {
    await resetApp();
    const {work, script, lore, terms, session} = await seed(sourceId);
    const prefsBefore = json(await db.prefs.toArray());
    const lsBefore = lsSnapshot();
    const initial = await ownerSnapshot(sourceId);

    // Core readers work against the seeded card.
    ok('getWorkTerms reads seeded English terms', json(getWorkTerms(work.card, 'en')) === json(terms.en));
    ok('getWorkTerms reads seeded Korean terms', json(getWorkTerms(work.card, 'ko')) === json(terms.ko));
    ok('getWorkTerms returns empty for unknown language', json(getWorkTerms(work.card, 'ja')) === '[]');
    const sig = loreSignature(work.card);
    ok('loreSignature is deterministic and non-empty',
      typeof sig === 'string' && sig.length > 0 && sig === loreSignature(structuredClone(work.card)));

    // saveWorkTerms persists per language without touching other card/scene/DB data.
    const savedTerms = [
      {source: ' 勇者 ', target: ' Hero ', reading: ' ゆうしゃ '},
      {source: '魔王', target: 'Demon Lord'},
      {source: '聖剣', target: 'Holy Sword', reading: 'せいけん'},
    ];
    await useViewerStore.getState().saveWorkTerms(sourceId, 'en', savedTerms);
    const afterSaveWork = await db.cartridges.get(sourceId);
    const normalizedSaved = [
      {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
      {source: '魔王', target: 'Demon Lord'},
      {source: '聖剣', target: 'Holy Sword', reading: 'せいけん'},
    ];
    ok('saveWorkTerms stores normalized terms under its language',
      json(afterSaveWork.card.data.extensions.byobuTerms.en) === json(normalizedSaved));
    ok('saveWorkTerms preserves other languages glossary',
      json(afterSaveWork.card.data.extensions.byobuTerms.ko) === json(terms.ko));
    ok('saveWorkTerms preserves script, lore and other extensions',
      json(afterSaveWork.card.data.extensions.byobu) === json(script)
      && json(afterSaveWork.card.data.extensions.byobuLore) === json(lore)
      && json(afterSaveWork.card.data.extensions.byobuWorld) === json(work.card.data.extensions.byobuWorld)
      && json(afterSaveWork.card.data.extensions.otherExtension) === json({keep: true})
      && afterSaveWork.card.data.name === work.card.data.name
      && afterSaveWork.card.data.description === work.card.data.description);
    ok('saveWorkTerms keeps original work identity and scene manifest',
      afterSaveWork.id === work.id && afterSaveWork.name === work.name && afterSaveWork.fileName === work.fileName
      && json(afterSaveWork.sceneManifest) === json(work.sceneManifest));
    ok('saveWorkTerms does not touch assets/sessions/audio/trash',
      json(await assetSnapshot(sourceId)) === initial.assets
      && json(await db.sessions.where('cartridgeId').equals(sourceId).toArray()) === initial.sessions
      && json(await audioSnapshot(sourceId)) === initial.audio
      && json(await db.assetTrash.where('owner').equals(sourceId).toArray()) === initial.assetTrash
      && json(await db.lineTrash.where('owner').equals(sourceId).toArray()) === initial.lineTrash
      && json(await db.lineTrashAudio.where('owner').equals(sourceId).toArray()) === initial.lineTrashAudio);
    ok('saveWorkTerms updates shelf state and active work card',
      json(useViewerStore.getState().cartridges.find(c => c.id === sourceId)?.card) === json(afterSaveWork.card)
      && json(useViewerStore.getState().activeCartridge?.card) === json(afterSaveWork.card));
    ok('saveWorkTerms leaves session/prefs/localStorage/notice/error untouched',
      useViewerStore.getState().activeSession?.id === session.id
      && json(await db.prefs.toArray()) === prefsBefore
      && lsSnapshot() === lsBefore
      && useViewerStore.getState().error === null);

    // Saving another language keeps existing languages.
    await useViewerStore.getState().saveWorkTerms(sourceId, 'zh-CN', [{source: '勇者', target: '勇者'}]);
    const afterZh = await db.cartridges.get(sourceId);
    ok('saveWorkTerms adds another language without dropping previous ones',
      json(afterZh.card.data.extensions.byobuTerms.en) === json(normalizedSaved)
      && json(afterZh.card.data.extensions.byobuTerms.ko) === json(terms.ko)
      && json(afterZh.card.data.extensions.byobuTerms['zh-CN']) === json([{source: '勇者', target: '勇者'}]));
    ok('saveWorkTerms leaves lore signature unchanged',
      loreSignature(afterZh.card) === sig);

    const beforeFailedTerms = json(await db.cartridges.get(sourceId));
    const activeBeforeFail = json(useViewerStore.getState().activeCartridge);
    const badTermCalls = [
      [await rejects(() => useViewerStore.getState().saveWorkTerms('', 'en', []), /作品が指定されていません/, 'empty workId')],
      [await rejects(() => useViewerStore.getState().saveWorkTerms('missing', 'en', []), /作品が見つかりません/, 'missing work')],
      [await rejects(() => useViewerStore.getState().saveWorkTerms(sourceId, '   ', []), /用語の言語/, 'blank language')],
      [await rejects(() => useViewerStore.getState().saveWorkTerms(sourceId, 'en', null), /用語の指定/, 'terms not array')],
      [await rejects(() => useViewerStore.getState().saveWorkTerms(sourceId, 'en', [{source: '', target: 'x'}]), /用語の指定/, 'empty source')],
      [await rejects(() => useViewerStore.getState().saveWorkTerms(sourceId, 'en', [{source: 'x', target: '   '}]), /用語の指定/, 'empty target')],
      [await rejects(() => useViewerStore.getState().saveWorkTerms(sourceId, 'en', [{source: 'x', target: 'y', reading: 3}]), /用語の指定/, 'bad reading')],
    ].map(x => x[0]).filter(Boolean);
    ok('invalid saveWorkTerms calls are rejected', badTermCalls.length === 0, badTermCalls.join('; '));
    ok('failed saveWorkTerms calls write nothing',
      json(await db.cartridges.get(sourceId)) === beforeFailedTerms
      && json(useViewerStore.getState().activeCartridge) === activeBeforeFail
      && (await db.cartridges.count()) === 1);

    const beforeCreate = await ownerSnapshot(sourceId);
    const activeWorkBefore = useViewerStore.getState().activeCartridge?.id;
    const activeSessionBefore = useViewerStore.getState().activeSession?.id;
    const activeRecordBefore = structuredClone(useViewerStore.getState().activeCartridge);

    // Wrong signature is rejected before any write.
    const staleSigErr = await rejects(
      () => useViewerStore.getState().createLoreTranslationCopy({
        workId: sourceId,
        language: 'en',
        sourceSignature: 'stale-signature',
        updates: [{index: 0, content: 'NG', keys: ['x']}],
      }),
      /一致しません/,
      'stale signature',
    );
    ok('mismatched lore signature is rejected', staleSigErr === '', staleSigErr);

    const staleActive = structuredClone(useViewerStore.getState().activeCartridge);
    staleActive.card.data.extensions.byobuLore[0].content = 'ACTIVE_STALE';
    useViewerStore.setState({activeCartridge: staleActive});
    const staleActiveErr = await rejects(
      () => useViewerStore.getState().createLoreTranslationCopy({
        workId: sourceId,
        language: 'en',
        sourceSignature: sig,
        updates: [{index: 0, content: 'NG', keys: ['x']}],
      }),
      /一致しません/,
      'stale active lore',
    );
    ok('stale active lore snapshot is rejected', staleActiveErr === '', staleActiveErr);
    useViewerStore.setState({activeCartridge: activeRecordBefore});

    const badLoreCalls = [
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: [{index: 9, content: 'X', keys: []}],
        }),
        /行番号/, 'index out of range',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: [{index: -1, content: 'X', keys: []}],
        }),
        /行番号/, 'negative index',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: [{index: 1.5, content: 'X', keys: []}],
        }),
        /行番号/, 'fractional index',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: [{index: 0, content: '   ', keys: []}],
        }),
        /空/, 'empty content',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: [{index: 0, content: 'X', keys: 'hero'}],
        }),
        /キー/, 'keys not array',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: [{index: 0, content: 'X', keys: [1]}],
        }),
        /キー/, 'non-string key',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: 'en', sourceSignature: sig, updates: 'nope',
        }),
        /指定が不正/, 'updates not array',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: sourceId, language: '  ', sourceSignature: sig, updates: [],
        }),
        /言語/, 'blank language',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: 'missing', language: 'en', sourceSignature: sig, updates: [],
        }),
        /作品が見つかりません/, 'missing work',
      ),
      await rejects(
        () => useViewerStore.getState().createLoreTranslationCopy({
          workId: '', language: 'en', sourceSignature: sig, updates: [],
        }),
        /作品が指定されていません/, 'empty workId',
      ),
    ].filter(Boolean);
    ok('invalid createLoreTranslationCopy calls are rejected', badLoreCalls.length === 0, badLoreCalls.join('; '));
    ok('failed lore copies write no works/assets and leave the source unchanged',
      json(await ownerSnapshot(sourceId)) === json(beforeCreate)
      && (await db.cartridges.count()) === 1
      && (await db.assets.count()) === 2,
      `works=${await db.cartridges.count()} assets=${await db.assets.count()}`);

    // Valid lore translation copy.
    const updates = [
      {index: 0, content: '勇者は世界を守る。', keys: ['hero', 'sword', 'yusha', 'bright']},
      {index: 1, content: '魔王は闇で企む。', keys: ['maou']},
    ];
    await useViewerStore.getState().createLoreTranslationCopy({
      workId: sourceId, language: 'en', sourceSignature: sig, updates,
    });

    const all = await db.cartridges.toArray();
    ok('creates one separate shelf work', all.length === 2, `count=${all.length}`);
    const copy = all.find(c => c.id !== sourceId);
    ok('new lore copy has its own ID', !!copy && copy.id !== sourceId, `newId=${copy?.id}`);
    if (!copy) throw Error('lore translated copy missing');
    ok('title carries the target language',
      copy.name === '原作（en）' && copy.name !== work.name && copy.fileName === '原作（en）.byobu',
      `${copy.name} / ${copy.fileName}`);
    ok('card title uses shelf title', copy.card?.data?.name === copy.name, copy.card?.data?.name);
    ok('original work row unchanged', json(await db.cartridges.get(sourceId)) === beforeCreate.work);
    ok('active work is not switched', useViewerStore.getState().activeCartridge?.id === activeWorkBefore);
    ok('active session is not switched', useViewerStore.getState().activeSession?.id === activeSessionBefore);
    ok('shelf state lists both works', useViewerStore.getState().cartridges.length === 2);
    ok('lore translation notice mentions addition and unchanged original',
      /ロア翻訳版/.test(useViewerStore.getState().notice ?? '')
      && /原作は変更していません/.test(useViewerStore.getState().notice ?? ''),
      useViewerStore.getState().notice ?? '');
    ok('error stays clear', useViewerStore.getState().error === null);

    const copyExt = copy.card.data.extensions;
    ok('script, cast and scene manifest are retained',
      json(copyExt.byobu) === json(script)
      && json(copyExt.byobu.cast) === json(script.cast)
      && json(copy.sceneManifest) === json(work.sceneManifest));
    ok('glossary and other extensions are retained on the copy',
      json(copyExt.byobuTerms) === json(afterZh.card.data.extensions.byobuTerms)
      && json(copyExt.byobuWorld) === json(work.card.data.extensions.byobuWorld)
      && json(copyExt.otherExtension) === json({keep: true})
      && copy.card.data.description === work.card.data.description);

    const copyLore = copyExt.byobuLore;
    ok('copy lore keeps the same entry count and untouched other entries',
      Array.isArray(copyLore) && copyLore.length === lore.length
      && json(copyLore[2]) === json(lore[2]));
    const mergeMeta = (entry) => {
      const rest = {...entry};
      delete rest.content;
      delete rest.keys;
      return rest;
    };
    const expectedKeys0 = ['hero', 'sword', 'yusha', 'bright'];
    const expectedKeys1 = ['villain', 'maou'];
    ok('updated entry 0 translates content and adds keys without removing originals',
      copyLore[0].content === '勇者は世界を守る。'
      && json(copyLore[0].keys) === json(expectedKeys0),
      json(copyLore[0]));
    ok('updated entry 0 preserves all metadata',
      json(mergeMeta(copyLore[0])) === json(mergeMeta(lore[0])), json(mergeMeta(copyLore[0])));
    ok('updated entry 1 translates content and adds keys without removing originals',
      copyLore[1].content === '魔王は闇で企む。'
      && json(copyLore[1].keys) === json(expectedKeys1),
      json(copyLore[1]));
    ok('updated entry 1 preserves all metadata',
      json(mergeMeta(copyLore[1])) === json(mergeMeta(lore[1])), json(mergeMeta(copyLore[1])));
    const readLore = getWorkLore(copy.card);
    ok('getWorkLore on the copy returns translated content and added keys',
      readLore.length === lore.length
      && readLore[0].content === '勇者は世界を守る。'
      && json(readLore[0].keys) === json(expectedKeys0)
      && readLore[1].content === '魔王は闇で企む。'
      && json(readLore[1].keys) === json(expectedKeys1)
      && readLore[1].enabled === false
      && readLore[1].constant === true
      && readLore[1].caseSensitive === false
      && readLore[1].position === 'after_char'
      && readLore[1].depth === 2
      && readLore[1].order === 20);
    ok('original card lore and signature are not mutated',
      json((await db.cartridges.get(sourceId)).card.data.extensions.byobuLore) === json(lore)
      && loreSignature((await db.cartridges.get(sourceId)).card) === sig
      && loreSignature(copy.card) !== sig);

    const copyAssets = await assetSnapshot(copy.id);
    ok('assets are copied under the new work with same bytes/mimes',
      json(copyAssets) === json(await assetSnapshot(sourceId)) && copyAssets.length === 2,
      json(copyAssets));
    ok('new asset count matches copied assets', copy.assetCount === 2, String(copy.assetCount));
    ok('original assets unchanged', json(await assetSnapshot(sourceId)) === beforeCreate.assets);

    ok('no chat sessions copied',
      (await db.sessions.count()) === 1
      && (await db.sessions.where('cartridgeId').equals(copy.id).count()) === 0);
    ok('no audio/take/choice rows copied',
      (await db.audio.where('owner').equals(copy.id).count()) === 0);
    ok('original audio rows unchanged', json(await audioSnapshot(sourceId)) === beforeCreate.audio);
    ok('preferences/API keys untouched', json(await db.prefs.toArray()) === prefsBefore);
    ok('trash and deleted-line rows not copied',
      (await db.assetTrash.where('owner').equals(copy.id).count()) === 0
      && (await db.lineTrash.where('owner').equals(copy.id).count()) === 0
      && (await db.lineTrashAudio.where('owner').equals(copy.id).count()) === 0);
    ok('original trash and deleted-line rows unchanged',
      json(await db.assetTrash.where('owner').equals(sourceId).toArray()) === beforeCreate.assetTrash
      && json(await db.lineTrash.where('owner').equals(sourceId).toArray()) === beforeCreate.lineTrash
      && json(await db.lineTrashAudio.where('owner').equals(sourceId).toArray()) === beforeCreate.lineTrashAudio);
    ok('localStorage keys are untouched', lsSnapshot() === lsBefore);
    ok('full source snapshot unchanged after create',
      json(await ownerSnapshot(sourceId)) === json(beforeCreate));

    // A second lore translation gets a unique title and does not overwrite the first.
    await useViewerStore.getState().createLoreTranslationCopy({
      workId: sourceId,
      language: 'en',
      sourceSignature: sig,
      updates: [{index: 2, content: '浮かぶ城のロア訳。', keys: ['world', 'sekai']}],
    });
    const all2 = await db.cartridges.toArray();
    const copies = all2.filter(c => c.id !== sourceId);
    ok('second lore translation creates another shelf work',
      all2.length === 3 && copies.length === 2, `count=${all2.length}`);
    ok('lore copies have distinct IDs', copies[0].id !== copies[1].id);
    const names = copies.map(c => c.name).sort();
    const expectedNames = ['原作（en）', '原作（en2）'].sort();
    ok('lore copy titles are unique and carry the language',
      json(names) === json(expectedNames), json(names));
    ok('first lore copy was not overwritten',
      json((await db.cartridges.get(copy.id)).card.data.extensions.byobuLore) === json(copyLore));
    const second = copies.find(c => c.id !== copy.id);
    const secondLore = second.card.data.extensions.byobuLore;
    ok('second copy translates only its updated entry and keeps other entries original',
      secondLore[2].content === '浮かぶ城のロア訳。'
      && json(secondLore[2].keys) === json(['world', 'sekai'])
      && json(secondLore[0]) === json(lore[0])
      && json(secondLore[1]) === json(lore[1])
      && json(second.card.data.extensions.byobu) === json(script)
      && json(second.card.data.extensions.byobuTerms) === json(afterZh.card.data.extensions.byobuTerms));
    ok('each lore copy owns its own asset rows',
      (await assetSnapshot(copy.id)).length === 2
      && (await assetSnapshot(second.id)).length === 2
      && (await assetSnapshot(sourceId)).length === 2
      && (await db.assets.count()) === 6,
      `assets=${await db.assets.count()}`);
    ok('original remains unchanged after repeated lore translations',
      json(await ownerSnapshot(sourceId)) === json(beforeCreate));

    // Editing a copy's glossary must not touch the original or the other copy.
    await useViewerStore.getState().saveWorkTerms(second.id, 'fr', [{source: '勇者', target: 'Héros'}]);
    ok('saving terms on a copy updates only that copy',
      json((await db.cartridges.get(second.id)).card.data.extensions.byobuTerms.fr)
        === json([{source: '勇者', target: 'Héros'}])
      && json((await db.cartridges.get(copy.id)).card.data.extensions.byobuTerms)
        === json(afterZh.card.data.extensions.byobuTerms)
      && json((await db.cartridges.get(sourceId)).card.data.extensions.byobuTerms)
        === json(afterZh.card.data.extensions.byobuTerms));

    // Deleting one copy's rows must not affect the original or the other copy.
    await db.transaction('rw', [db.cartridges, db.assets], async () => {
      await db.assets.where('cartridgeId').equals(copy.id).delete();
      await db.cartridges.delete(copy.id);
    });
    ok('deleting a copy leaves the original DB rows intact',
      json(await ownerSnapshot(sourceId)) === json(beforeCreate));
    ok('deleting a copy leaves the second lore copy intact',
      (await db.cartridges.get(second.id)) !== undefined
      && (await assetSnapshot(second.id)).length === 2
      && (await db.assets.count()) === 4);

    // Embedded character_book fallback is also read through getWorkLore(card).
    const embeddedId = 'embedded-work';
    const embeddedEntries = [
      {
        id: 'emb_1', name: 'Embedded Hero', comment: 'Embedded note', keys: ['hero'],
        secondary_keys: ['light'], content: 'Embedded hero lore.', enabled: true,
        constant: false, case_sensitive: true, position: 'before_char', depth: 3,
        insertion_order: 7, selective: true, customField: {preserve: 'yes'},
      },
      {
        id: 'emb_2', name: 'Embedded World', keys: ['world'], content: 'Embedded world lore.',
        enabled: true, constant: false, position: 'after_char', depth: 1, insertion_order: 8,
      },
    ];
    const embeddedWork = {
      id: embeddedId,
      name: '埋込',
      fileName: '埋込.charx',
      importedAt: 2,
      assetCount: 0,
      card: {
        spec: 'chara_card_v2',
        data: {
          name: '埋込',
          character_book: {name: 'Embedded Book', entries: embeddedEntries},
          extensions: {byobuTerms: {ja: [{source: '城', target: 'Castle', reading: 'しろ'}]}},
        },
      },
    };
    await db.cartridges.add(embeddedWork);
    const embeddedSig = loreSignature(embeddedWork.card);
    ok('loreSignature reads embedded character_book through getWorkLore',
      getWorkLore(embeddedWork.card).length === 2
      && embeddedSig === loreSignature(structuredClone(embeddedWork.card)));
    const embeddedBefore = json(await db.cartridges.get(embeddedId));
    await useViewerStore.getState().createLoreTranslationCopy({
      workId: embeddedId,
      language: 'en',
      sourceSignature: embeddedSig,
      updates: [{index: 0, content: '埋め込み英雄のロア訳。', keys: ['embedded', 'hero']}],
    });
    const embeddedCopy = (await db.cartridges.toArray()).find(c => c.id !== sourceId && c.id !== second.id && c.id !== embeddedId);
    ok('embedded lore source creates an independent copy with isolated byobuLore',
      !!embeddedCopy && embeddedCopy.name === '埋込（en）'
      && json(await db.cartridges.get(embeddedId)) === embeddedBefore
      && json(embeddedCopy.card.data.extensions.byobuTerms) === json({ja: [{source: '城', target: 'Castle', reading: 'しろ'}]}));
    const embeddedCopyLore = getWorkLore(embeddedCopy.card);
    ok('embedded lore copy updates content/keys and preserves metadata and other entries',
      embeddedCopyLore.length === 2
      && embeddedCopyLore[0].content === '埋め込み英雄のロア訳。'
      && json(embeddedCopyLore[0].keys) === json(['hero', 'embedded'])
      && embeddedCopyLore[0].name === 'Embedded Hero'
      && json(embeddedCopyLore[0].secondaryKeys) === json(['light'])
      && embeddedCopyLore[0].caseSensitive === true
      && embeddedCopyLore[0].order === 7
      && embeddedCopyLore[1].id === 'emb_2'
      && embeddedCopyLore[1].content === 'Embedded world lore.'
      && json(embeddedCopyLore[1].keys) === json(['world']),
      json(embeddedCopyLore));
    ok('embedded lore copy preserves raw metadata and leaves original embedded book untouched',
      json(embeddedCopy.card.data.extensions.byobuLore[0].customField) === json({preserve: 'yes'})
      && json((await db.cartridges.get(embeddedId)).card.data.character_book.entries) === json(embeddedEntries));

    notes.push(`lore copy id=${copy.id}, titles=${names.join(' / ')}, assets per copy=2, sessions=${await db.sessions.count()}, terms languages=${Object.keys(afterZh.card.data.extensions.byobuTerms).join(',')}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

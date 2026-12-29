// Isolated real-backend browser checks for existing-line 話者変更 backend (localhost:4184).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {speakerChoices} from '/src/core/speakerEdit.ts';
import {stalePlaybackLines} from '/src/core/scriptPersist.ts';
import {ensureLineIds, resolveVoice} from '/src/core/scriptEdit.ts';
import {splitSpeechChunks} from '/src/core/ttsText.ts';
import {unzipSync, strFromU8} from '/node_modules/fflate/esm/browser.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const textBuf = value => new TextEncoder().encode(value).buffer;
function makeWav(ms = 80, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  return new Uint8Array(buf);
}
function hashBytes(data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = 2166136261;
  for (let i = 0; i < b.length; i += 1) { h ^= b[i]; h = Math.imul(h, 16777619); }
  return `${b.length}:${(h >>> 0).toString(16)}`;
}
const sortedEntries = map => [...map.entries()].map(([k, v]) => [k, v]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
async function rejectMessage(fn) {
  try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
}
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}

async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useSoundNavReset();
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(150);
}
function useSoundNavReset() {
  // setSoundLine(null) resets the selected line; preview is not used in this test.
}
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const activeScript = () => useViewerStore.getState().activeCartridge.card.data.extensions.byobu;

async function importFresh(fixtureBytes) {
  await resetApp();
  const { id } = await parseAndStoreCharx(new File([fixtureBytes.slice()], 'bell-278f-qa.charx', {type: 'application/octet-stream'}));
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await sleep(160);
  await ttsClient.openAudio(id);
  await sleep(100);
  return id;
}

function captureErrors() {
  const errors = [], starts = [];
  const unsubscribe = ttsClient.setCallbacks({
    onError: message => errors.push(message),
    onLineStart: index => starts.push(index),
  });
  return { errors, starts, remove: () => unsubscribe() };
}

async function seedPersistedTake(owner, line, text) {
  const take = { id: 'tk-' + line + '-' + Date.now(), line, voice: 'rubi', text, seed: 7, seconds: 0.5, createdAt: 100 };
  const wav = makeWav(90, 8000, 550);
  await db.audio.bulkPut([
    {owner, key: 'take:' + JSON.stringify(take), data: wav.buffer.slice(0)},
    {owner, key: 'choice:' + line, data: textBuf(take.id)},
    {owner, key: 'note:' + take.id, data: textBuf('メモ：' + line)},
    {owner, key: 'enabled', data: new ArrayBuffer(0)},
  ]);
  await ttsClient.openAudio(owner);
  await sleep(100);
  return take;
}

function addEphemeralTake(line, text) {
  const take = { id: 'eph-' + line + '-' + Date.now(), line, voice: 'rubi', text, seed: 3, seconds: 0.4, createdAt: 200 };
  const snap = ttsClient.snapshotLineState();
  snap.takes.push({ ...take });
  snap.choices.set(line, take.id);
  snap.notes.set(take.id, '一時メモ：' + line);
  snap.temporary.set(take.id, makeWav(110, 8000, 770).buffer.slice(0));
  ttsClient.restoreLineState(snap);
  return take;
}

function cacheStandard(voice, text, wavBytes) {
  const cfg = ttsClient.getConfig();
  const chunks = splitSpeechChunks(text, cfg.periodMode, cfg.splitMode);
  for (const chunk of chunks) {
    const key = JSON.stringify([cfg.endpointUrl, cfg.model, voice, cfg.seed, cfg.periodMode, chunk]);
    ttsClient.cache.set(key, wavBytes.buffer.slice(0));
  }
}

async function snapshot(id) {
  const [cartridges, audio, assets, sessions, prefs, trash] = await Promise.all([
    db.cartridges.toArray(), db.audio.toArray(), db.assets.toArray(), db.sessions.toArray(), db.prefs.toArray(), db.assetTrash.toArray(),
  ]);
  const store = useViewerStore.getState();
  const scriptState = useScriptNav.getState();
  return JSON.stringify({
    db: {
      cartridges: cartridges.map(c => ({id: c.id, card: c.card, sceneManifest: c.sceneManifest})).sort((a, b) => a.id.localeCompare(b.id)),
      audio: audio.map(a => `${a.owner}|${a.key}|${hashBytes(a.data)}`).sort(),
      assets: assets.map(a => `${a.cartridgeId}|${a.name}|${a.mime}|${a.blob.size}`).sort(),
      sessions: sessions.map(s => s.id).sort(),
      prefs: prefs.map(p => p.key).sort(),
      trash: trash.map(t => t.id).sort(),
    },
    tts: {
      owner: ttsClient.ownerId(),
      saveEnabled: ttsClient.saveEnabled,
      takes: structuredClone(ttsClient.takes),
      choices: sortedEntries(ttsClient.choices),
      detached: sortedEntries(ttsClient.detachedChoices),
      stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      notes: sortedEntries(ttsClient.notes),
      saved: [...ttsClient.saved].sort(),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]).sort((a, b) => a[0].localeCompare(b[0])),
    },
    store: {
      activeId: store.activeCartridge?.id ?? null,
      activeCard: store.activeCartridge?.card ?? null,
      cards: store.cartridges.map(c => ({id: c.id, card: c.card})).sort((a, b) => a.id.localeCompare(b.id)),
      nativeStage: store.nativeStage,
      stage: store.stagePosition ? {index: store.stagePosition.index, ownerId: store.stagePosition.owner?.id ?? null} : null,
      notice: store.notice,
      error: store.error,
      canUndo: store.canUndoStructure,
      canRedo: store.canRedoStructure,
    },
    nav: {index: scriptState.index, dirty: scriptState.dirty, takeLine: scriptState.takeLine, open: scriptState.open},
  });
}

async function exportWork(work, { expectPrompt = false } = {}) {
  const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL, origClick = HTMLAnchorElement.prototype.click;
  const origConfirm = window.confirm;
  const confirms = [];
  let captured = null, downloaded = '';
  URL.createObjectURL = obj => {
    if (obj instanceof Blob && obj.type === 'application/zip') captured = obj;
    return origCreate.call(URL, obj);
  };
  HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
  window.confirm = message => { confirms.push(String(message)); return true; };
  let dialog;
  try {
    const pending = packAudio(work, () => {});
    pending.catch(() => {});
    dialog = await waitFor(() => document.querySelector('dialog[aria-label="鑑賞版の収録確認"]'), 'export confirm dialog', 20000);
    const exportBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === '鑑賞版を書き出す');
    if (!exportBtn) throw Error('export button missing');
    exportBtn.click();
    const name = await pending;
    return { ok: true, name, downloaded, blob: captured, confirms, promptShown: confirms.length > 0 };
  } catch (e) {
    return { ok: false, error: e?.message ?? String(e), blob: captured, confirms, promptShown: confirms.length > 0 };
  } finally {
    URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke; HTMLAnchorElement.prototype.click = origClick;
    window.confirm = origConfirm;
    if (dialog?.isConnected) {
      const cancel = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'キャンセル');
      cancel?.click();
    }
  }
}

async function readZip(blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const card = JSON.parse(strFromU8(files['card.json']));
  const assetBytes = name => {
    const entry = (card.data.assets ?? []).find(a => a.name === name);
    if (!entry) return null;
    const path = entry.uri.replace(/^embeded:\/\//, '');
    return files[path] ?? files['assets/' + path] ?? null;
  };
  return { files, card, assetBytes };
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated speakerChange287 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    const fixtureBytes = new Uint8Array(await res.arrayBuffer());
    const ttsFetches = [];
    const realFetch = window.fetch;
    window.fetch = (...args) => {
      const u = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
      if (u.includes('/v1/audio/speech')) ttsFetches.push(u);
      return realFetch(...args);
    };

    // ---------- 1. stage choices and guards ----------
    {
      const id = await importFresh(fixtureBytes);
      const script = await dbScript(id);
      ok('choice: line 2 includes narrator and initial cast only', JSON.stringify(speakerChoices(script, 1)) === JSON.stringify(['narrator', 'rubi', 'ametista', 'saphir', 'shinju']), JSON.stringify(speakerChoices(script, 1)));
      ok('choice: entering actor is valid on its own line', speakerChoices(script, 6).includes('onyx') && !speakerChoices(script, 6).includes('cuilu'), JSON.stringify(speakerChoices(script, 6)));
      ok('choice: replacing actor becomes valid and replaced actor is removed', speakerChoices(script, 9).includes('cuilu') && !speakerChoices(script, 9).includes('onyx'), JSON.stringify(speakerChoices(script, 9)));
      ok('choice: line 1 excludes not-yet-entered actors', !speakerChoices(script, 0).includes('onyx') && !speakerChoices(script, 0).includes('cuilu'));
      const before = await snapshot(id);
      const offStage = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(0, 'onyx', 'detach'));
      const unknown = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(0, 'ghost', 'detach'));
      const sameSpeaker = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(0, 'narrator', 'detach'));
      const badDecision = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(0, 'rubi', 'other'));
      const badIndex = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(99, 'rubi', 'detach'));
      ok('guard: off-stage speaker rejected', /選べません|配役/.test(offStage), offStage);
      ok('guard: unknown speaker rejected', /配役/.test(unknown), unknown);
      ok('guard: same speaker rejected', /同じ話者/.test(sameSpeaker), sameSpeaker);
      ok('guard: invalid decision rejected', /不正/.test(badDecision), badDecision);
      ok('guard: invalid line index rejected', /行番号/.test(badIndex), badIndex);
      ok('guard: rejected changes leave DB and live state untouched', (await snapshot(id)) === before);
    }

    // ---------- 2. direct detach with persisted took choice, embedded audio and IDs ----------
    {
      const id = await importFresh(fixtureBytes);
      // Give every line an existing stable ID before the speaker change.
      const seeded = structuredClone((await db.cartridges.get(id)));
      seeded.card.data.extensions.byobu.lines.forEach((l, i) => { l.lineId = 'keep-' + i; });
      await db.cartridges.put(seeded);
      await useViewerStore.getState().selectCartridge(id);
      await sleep(140);
      await ttsClient.openAudio(id);
      const take = await seedPersistedTake(id, 1, (await dbScript(id)).lines[1].text);
      ok('detach setup: persisted take loaded with save enabled', ttsClient.saveEnabled === true && ttsClient.chosen(1)?.id === take.id);
      const scriptBefore = structuredClone(await dbScript(id));
      const originalParts = [...scriptBefore.lines[1].audioParts];
      const beforeRows = await db.audio.where('owner').equals(id).toArray();
      const takeRowBefore = beforeRows.find(r => r.key === 'take:' + JSON.stringify(take));
      const noteRowBefore = beforeRows.find(r => r.key === 'note:' + take.id);
      ttsFetches.length = 0;

      await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach');
      await sleep(80);
      const script = await dbScript(id);
      const line = script.lines[1];
      ok('detach: speaker changed and text/ID retained', line.speaker === 'narrator' && line.text === scriptBefore.lines[1].text && line.lineId === 'keep-1');
      ok('detach: live embedded audio moved to production metadata', line.audioParts === undefined && JSON.stringify(line.detachedAudioParts) === JSON.stringify(originalParts));
      ok('detach: private review metadata records old/new speakers', line.voiceReview?.status === 'detach'
        && line.voiceReview.originalSpeaker === 'rubi' && line.voiceReview.reviewedSpeaker === 'narrator'
        && line.voiceReview.originalText === line.text && line.voiceReview.reviewedText === line.text,
        JSON.stringify(line.voiceReview));
      ok('detach: all other lines and unrelated script data unchanged', script.lines.every((l, i) => i === 1 || JSON.stringify(l) === JSON.stringify(scriptBefore.lines[i]))
        && JSON.stringify(script.cast) === JSON.stringify(scriptBefore.cast)
        && JSON.stringify(script.book) === JSON.stringify(scriptBefore.book)
        && JSON.stringify(script.sounds) === JSON.stringify(scriptBefore.sounds)
        && script.lines[1].expression === scriptBefore.lines[1].expression);
      const rows = await db.audio.where('owner').equals(id).toArray();
      const takeRow = rows.find(r => r.key === 'take:' + JSON.stringify(take));
      const noteRow = rows.find(r => r.key === 'note:' + take.id);
      ok('detach: persisted take bytes and memo are preserved', !!takeRow && !!noteRow
        && new Uint8Array(takeRow.data).join(',') === new Uint8Array(takeRowBefore.data).join(',')
        && new TextDecoder().decode(noteRow.data) === 'メモ：1');
      ok('detach: only the live choice row is removed', !rows.some(r => r.key === 'choice:1') && rows.filter(r => !r.key.startsWith('choice:')).length === beforeRows.filter(r => !r.key.startsWith('choice:')).length);
      ok('detach: live choice cleared and remembered, takes/memos intact', ttsClient.getChoiceId(1) === undefined
        && ttsClient.getDetachedChoice(1) === take.id && ttsClient.chosen(1) === undefined
        && ttsClient.takes.some(t => t.id === take.id) && ttsClient.notes.get(take.id) === 'メモ：1'
        && !ttsClient.saved.has('choice:1') && ttsClient.saved.has('take:' + JSON.stringify(take)));
      ok('detach: store refreshed with notice and no stale block', JSON.stringify(activeScript()) === JSON.stringify(script)
        && (useViewerStore.getState().notice ?? '').includes('話者')
        && ttsClient.isStaleLine(1) === false && stalePlaybackLines(script).length === 0);
      ok('detach: no regeneration or TTS request', ttsFetches.length === 0 && ttsClient.generating === false && useViewerStore.getState().castTurn === undefined);
    }

    // ---------- 3. pending blocks playback, survives reload, existing resolveVoice works with identical text ----------
    {
      const id = await importFresh(fixtureBytes);
      const before = await dbScript(id);
      const parts = [...before.lines[3].audioParts];
      const text = before.lines[3].text;
      await useViewerStore.getState().changeScriptSpeaker(3, 'ametista', 'pending');
      await sleep(60);
      let script = await dbScript(id);
      let line = script.lines[3];
      ok('pending: speaker changed, text and embedded audio kept', line.speaker === 'ametista' && line.text === text
        && JSON.stringify(line.audioParts) === JSON.stringify(parts) && line.detachedAudioParts === undefined);
      ok('pending: metadata records identical text and both speakers', line.voiceReview?.status === 'pending'
        && line.voiceReview.originalSpeaker === 'saphir' && line.voiceReview.reviewedSpeaker === 'ametista'
        && line.voiceReview.originalText === text && line.voiceReview.reviewedText === text,
        JSON.stringify(line.voiceReview));
      ok('pending: blocked in stored script and live state', stalePlaybackLines(script).includes(3) && ttsClient.isStaleLine(3) === true);
      {
        const cap = captureErrors();
        try { await ttsClient.playPacked(3, line.audioParts); } finally { cap.remove(); }
        ok('pending: old embedded audio refuses to play', cap.errors.some(m => m.includes('音声確認')) && cap.starts.length === 0, JSON.stringify(cap));
      }
      // Reload audio state from DB.
      await ttsClient.openAudio(id);
      await useViewerStore.getState().selectCartridge(id);
      await sleep(140);
      script = await dbScript(id);
      ok('pending reload: stored pending line still blocks playback', ttsClient.isStaleLine(3) === true && stalePlaybackLines(script).includes(3));

      // Existing resolveVoice + saveScriptText with unchanged text -> keep.
      let draft = resolveVoice(ensureLineIds(await dbScript(id)), 3, 'keep');
      await useViewerStore.getState().saveScriptText(draft);
      await sleep(70);
      script = await dbScript(id);
      line = script.lines[3];
      ok('resolve keep: identical text approved and live audio kept', line.text === text
        && line.voiceReview?.status === 'keep' && line.voiceReview.originalSpeaker === 'saphir'
        && line.voiceReview.reviewedSpeaker === 'ametista' && line.voiceReview.reviewedText === text
        && JSON.stringify(line.audioParts) === JSON.stringify(parts) && line.detachedAudioParts === undefined,
        JSON.stringify({review: line.voiceReview, audio: line.audioParts}));
      ok('resolve keep: stale block cleared', stalePlaybackLines(script).includes(3) === false && ttsClient.isStaleLine(3) === false);

      // Existing resolveVoice + saveScriptText with unchanged text -> detach.
      await useViewerStore.getState().changeScriptSpeaker(4, 'ametista', 'pending');
      await sleep(60);
      draft = resolveVoice(ensureLineIds(await dbScript(id)), 4, 'detach');
      await useViewerStore.getState().saveScriptText(draft);
      await sleep(70);
      script = await dbScript(id);
      line = script.lines[4];
      ok('resolve detach: identical text kept and embedded audio detached', line.text === before.lines[4].text
        && line.voiceReview?.status === 'detach' && line.voiceReview.originalSpeaker === 'narrator'
        && line.voiceReview.reviewedSpeaker === 'ametista' && line.audioParts === undefined
        && JSON.stringify(line.detachedAudioParts) === JSON.stringify(before.lines[4].audioParts),
        JSON.stringify(line));
      ok('resolve detach: stale block cleared', stalePlaybackLines(script).includes(4) === false && ttsClient.isStaleLine(4) === false);
    }

    // ---------- 5. ephemeral take detach retains memory take/memo ----------
    {
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[2].text;
      const take = addEphemeralTake(2, text);
      ok('ephemeral setup: save disabled and in-memory take chosen', ttsClient.saveEnabled === false && ttsClient.getChoiceId(2) === take.id && ttsClient.temporary.has(take.id));
      await useViewerStore.getState().changeScriptSpeaker(2, 'narrator', 'detach');
      await sleep(60);
      const rows = await db.audio.where('owner').equals(id).toArray();
      ok('ephemeral detach: choice cleared but temp take and memo stay in memory', ttsClient.getChoiceId(2) === undefined && ttsClient.getDetachedChoice(2) === take.id
        && ttsClient.takes.some(t => t.id === take.id) && ttsClient.temporary.has(take.id) && ttsClient.notes.get(take.id) === '一時メモ：2');
      ok('ephemeral detach: no DB rows leaked for ephemeral data', rows.every(r => !r.key.startsWith('choice:') && !r.key.startsWith('take:') && !r.key.startsWith('note:')));
      ok('ephemeral detach: still no regeneration', ttsFetches.length === 0 && ttsClient.generating === false);
    }

    // ---------- 6. stale DB and rollback ----------
    {
      const id = await importFresh(fixtureBytes);
      const take = await seedPersistedTake(id, 1, (await dbScript(id)).lines[1].text);
      // Pre-commit failure (cartridge put).
      let before = await snapshot(id);
      const origPut = db.cartridges.put;
      db.cartridges.put = async () => { throw new Error('injected cartridge put failure'); };
      let err = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach'));
      db.cartridges.put = origPut;
      ok('rollback prep', /台本を保存できませんでした/.test(err), err);
      ok('rollback: failed commit leaves DB, live audio and store unchanged', (await snapshot(id)) === before);

      // Post-commit failure (live audio apply) must restore DB too.
      const origApply = ttsClient.applySavedLineAudio;
      ttsClient.applySavedLineAudio = () => { throw new Error('injected live failure'); };
      const beforePost = await snapshot(id);
      err = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach'));
      ttsClient.applySavedLineAudio = origApply;
      ok('rollback post-commit: fails in Japanese', /台本を保存できませんでした/.test(err), err);
      ok('rollback post-commit: DB card/choice and live state restored', (await snapshot(id)) === beforePost);

      // External cartridge update is stale and rejected without overwrite.
      const external = structuredClone(await db.cartridges.get(id));
      external.card.data.extensions.byobu.lines[0].text += '（別タブ）';
      await db.cartridges.put(external);
      err = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach'));
      ok('stale card: external DB update rejected', /更新/.test(err), err);
      const afterStale = await dbScript(id);
      ok('stale card: external change not overwritten', afterStale.lines[0].text.endsWith('（別タブ）') && afterStale.lines[1].speaker === 'rubi');

      // Fresh work: external DB audio change is stale and rejected.
      const id2 = await importFresh(fixtureBytes);
      const take2 = await seedPersistedTake(id2, 1, (await dbScript(id2)).lines[1].text);
      await db.audio.delete([id2, 'choice:1']);
      err = await rejectMessage(() => useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach'));
      ok('stale audio: external DB choice change rejected', /音声情報|更新/.test(err), err);
      const rows2 = await db.audio.where('owner').equals(id2).toArray();
      ok('stale audio: no overwrite happens', !rows2.some(r => r.key === 'choice:1') && (await dbScript(id2)).lines[1].speaker === 'rubi' && ttsClient.getChoiceId(1) === take2.id);
    }

    // ---------- 7. undo history invalidated ----------
    {
      const id = await importFresh(fixtureBytes);
      await useViewerStore.getState().changeScriptStructure(0, {kind: 'insert', before: false, speaker: 'narrator', text: '追加行'});
      await sleep(120);
      ok('history setup: structure change is undoable/present', useViewerStore.getState().canUndoStructure === true);
      const before = await dbScript(id);
      ok('history setup: inserted line present', before.lines.length === 15);
      await useViewerStore.getState().changeScriptSpeaker(0, 'rubi', 'detach');
      await sleep(80);
      const after = await dbScript(id);
      ok('history: speaker change applied', after.lines[0].speaker === 'rubi');
      ok('history: speaker change invalidates structural undo/redo', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);
      const undoErr = await rejectMessage(() => useViewerStore.getState().undoScriptStructure());
      ok('history: old structural undo no longer applies', /取り消せる|ありません/.test(undoErr), undoErr);
    }

    // ---------- 8. standard cache respects the new speaker, no regeneration ----------
    {
      const id = await importFresh(fixtureBytes);
      const script = await dbScript(id);
      const text = script.lines[1].text;
      const oldVoice = script.cast[script.lines[1].speaker].voice;
      const newVoice = script.cast.narrator.voice;
      const oldBytes = makeWav(120, 8000, 330);
      const newBytes = makeWav(160, 8000, 880);
      cacheStandard(oldVoice, text, oldBytes);
      cacheStandard(newVoice, text, newBytes);
      const beforeFetch = ttsFetches.length;
      const okPlayback = await ttsClient.standardAudio(id, oldVoice, text);
      ok('cache setup: old and new voices have distinct cached standard audio', same(new Uint8Array(okPlayback[0]), oldBytes));
      await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach');
      await sleep(60);
      ok('cache: speaker change triggers no TTS request', ttsFetches.length === beforeFetch && ttsClient.generating === false);
      const partsNew = await ttsClient.standardAudio(id, newVoice, text);
      ok('cache: standard audio uses the new speaker voice', same(new Uint8Array(partsNew[0]), newBytes) && !same(new Uint8Array(partsNew[0]), oldBytes));
      ok('cache: new speaker line is reported ready from cache', ttsClient.getLineStatus(newVoice, text) === 'cached' && ttsClient.isFullyCached(newVoice, text));
    }

    // ---------- 9. public export: private metadata stripped, old voice not leaked ----------
    {
      // A: detach then export -> new speaker's cached standard audio is exported.
      {
        const id = await importFresh(fixtureBytes);
        const script0 = await dbScript(id);
        const oldName = script0.lines[1].audioParts[0];
        const oldBytes = await bytesOf((await db.assets.get([id, oldName])).blob);
        const text = script0.lines[1].text;
        const newBytes = makeWav(140, 8000, 700);
        cacheStandard(script0.cast.narrator.voice, text, newBytes);
        await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach');
        await sleep(60);
        const work = await db.cartridges.get(id);
        const exported = await exportWork(work);
        ok('export detach: export succeeds without TTS', exported.ok && ttsFetches.length === 0, exported.error || '');
        if (exported.ok) {
          const zip = await readZip(exported.blob);
          const card = zip.card;
          const line = card.data.extensions.byobu.lines[1];
          const raw = JSON.stringify(card);
          ok('export detach: card has new speaker and no private voice metadata', line.speaker === 'narrator'
            && card.data.extensions.byobu.lines.every(l => l.voiceReview === undefined && l.detachedAudioParts === undefined)
            && !raw.includes('originalSpeaker') && !raw.includes('reviewedSpeaker'));
          const bytes = zip.assetBytes(line.audioParts?.[0]);
          ok('export detach: exported voice is the new speaker cached audio', !!bytes && same(bytes, newBytes) && !same(bytes, oldBytes));
          ok('export detach: old detached audio asset is not exported', !raw.includes(oldName), oldName);
        }
      }
      // B: pending speaker change -> prompt, old embedded voice removed, new speaker voice exported.
      {
        const id = await importFresh(fixtureBytes);
        const script0 = await dbScript(id);
        const oldName1 = script0.lines[1].audioParts[0];
        const oldName2 = script0.lines[2].audioParts[0];
        const oldBytes2 = await bytesOf((await db.assets.get([id, oldName2])).blob);
        const text1 = script0.lines[1].text, text2 = script0.lines[2].text;
        const newBytes1 = makeWav(130, 8000, 610);
        const newBytes2 = makeWav(170, 8000, 910);
        cacheStandard(script0.cast.narrator.voice, text1, newBytes1);
        cacheStandard(script0.cast.narrator.voice, text2, newBytes2);
        await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach');
        await useViewerStore.getState().changeScriptSpeaker(2, 'narrator', 'pending');
        await sleep(60);
        const work = await db.cartridges.get(id);
        const exported = await exportWork(work, {expectPrompt: true});
        ok('export pending: prompt shown and export succeeds', exported.ok && exported.promptShown && exported.confirms.some(m => m.includes('話者')), exported.error || JSON.stringify(exported.confirms));
        if (exported.ok) {
          const zip = await readZip(exported.blob);
          const card = zip.card;
          const lines = card.data.extensions.byobu.lines;
          const raw = JSON.stringify(card);
          ok('export pending: speakers updated and metadata removed', lines[1].speaker === 'narrator' && lines[2].speaker === 'narrator'
            && lines.every(l => l.voiceReview === undefined && l.detachedAudioParts === undefined)
            && !raw.includes('originalSpeaker') && !raw.includes('reviewedSpeaker'));
          const bytes1 = zip.assetBytes(lines[1].audioParts?.[0]);
          const bytes2 = zip.assetBytes(lines[2].audioParts?.[0]);
          ok('export pending: exported voices are new speaker audio', !!bytes1 && !!bytes2
            && same(bytes1, newBytes1) && same(bytes2, newBytes2) && !same(bytes2, oldBytes2));
          ok('export pending: old audio assets are not exported', !raw.includes(oldName1) && !raw.includes(oldName2));
          const production = await dbScript(id);
          ok('export pending: production keeps pending metadata and old audio draft', production.lines[2].voiceReview?.status === 'pending'
            && production.lines[2].audioParts?.length > 0 && production.lines[2].speaker === 'narrator');
        }
      }
      // C: explicit keep -> old embedded voice remains exported, metadata still stripped.
      {
        const id = await importFresh(fixtureBytes);
        const script0 = await dbScript(id);
        const oldName = script0.lines[1].audioParts[0];
        const oldBytes = await bytesOf((await db.assets.get([id, oldName])).blob);
        await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'keep');
        await sleep(60);
        const work = await db.cartridges.get(id);
        const exported = await exportWork(work);
        ok('export keep: explicit keep exports without pending prompt', exported.ok && !exported.promptShown, exported.error || JSON.stringify(exported.confirms));
        if (exported.ok) {
          const zip = await readZip(exported.blob);
          const card = zip.card;
          const lines = card.data.extensions.byobu.lines;
          const raw = JSON.stringify(card);
          ok('export keep: private metadata removed but old voice explicitly kept', lines[1].speaker === 'narrator'
            && lines.every(l => l.voiceReview === undefined && l.detachedAudioParts === undefined)
            && !raw.includes('originalSpeaker') && !raw.includes('reviewedSpeaker'));
          const bytes = zip.assetBytes(lines[1].audioParts?.[0]);
          ok('export keep: exported voice is the old embedded audio', !!bytes && same(bytes, oldBytes));
        }
      }
    }

    // ---------- 4. persisted pending with adopted take across reload (resolved later after real reload) ----------
    {
      // Last scenario before returning: reset and prepare state used by exerciseReload.
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[5].text;
      const take = await seedPersistedTake(id, 5, text);
      await useViewerStore.getState().changeScriptSpeaker(5, 'saphir', 'pending');
      await sleep(80);
      const script = await dbScript(id);
      const line = script.lines[5];
      const rows = await db.audio.where('owner').equals(id).toArray();
      ok('pending adopted: choice row kept in DB and live choice blocked', rows.some(r => r.key === 'choice:5') && ttsClient.getChoiceId(5) === take.id
        && line.voiceReview?.status === 'pending' && ttsClient.isStaleLine(5) === true
        && stalePlaybackLines(script, i => !!ttsClient.getChoiceId(i)).includes(5));
      {
        const cap = captureErrors();
        try { await ttsClient.playTake(take); } finally { cap.remove(); }
        ok('pending adopted: old take refuses to play', cap.errors.some(m => m.includes('音声確認')) && cap.starts.length === 0, JSON.stringify(cap));
      }
      ok('pending adopted: take bytes and memo still in DB', rows.some(r => r.key === 'take:' + JSON.stringify(take)) && rows.some(r => r.key === 'note:' + take.id));
      localStorage.setItem('speaker287-id', id);
      localStorage.setItem('speaker287-take', take.id);
    }

    window.fetch = realFetch;
    notes.push('speaker change backend desktop flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exerciseReload(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated speakerChange287 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    const id = localStorage.getItem('speaker287-id');
    const takeId = localStorage.getItem('speaker287-take');
    if (!id) throw Error('missing persisted id after reload');
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    const ttsFetches = [];
    const realFetch = window.fetch;
    window.fetch = (...args) => {
      const u = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
      if (u.includes('/v1/audio/speech')) ttsFetches.push(u);
      return realFetch(...args);
    };
    await ttsClient.openAudio(id);
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(id);
    await sleep(180);
    await ttsClient.openAudio(id);
    await sleep(120);
    const script = await dbScript(id);
    const line = script.lines[5];
    ok('reload: pending speaker change and metadata survived page reload', line.speaker === 'saphir' && line.voiceReview?.status === 'pending'
      && line.voiceReview.originalSpeaker === 'shinju' && line.voiceReview.reviewedSpeaker === 'saphir'
      && line.voiceReview.originalText === line.text && line.voiceReview.reviewedText === line.text,
      JSON.stringify(line.voiceReview));
    ok('reload: pending line blocks playback after reload', ttsClient.isStaleLine(5) === true && stalePlaybackLines(script, i => !!ttsClient.getChoiceId(i)).includes(5));
    const take = ttsClient.findTake(takeId);
    ok('reload: persisted take and note reloaded', !!take && ttsClient.getChoiceId(5) === takeId && ttsClient.notes.get(takeId) === 'メモ：5'
      && ttsClient.saveEnabled === true);
    {
      const cap = captureErrors();
      try { await ttsClient.playTake(take); } finally { cap.remove(); }
      ok('reload: old adopted take refuses to play', cap.errors.some(m => m.includes('音声確認')) && cap.starts.length === 0, JSON.stringify(cap));
    }
    // Resolve existing pending review as detach after reload with identical text.
    const draft = resolveVoice(ensureLineIds(script), 5, 'detach');
    await useViewerStore.getState().saveScriptText(draft);
    await sleep(80);
    const after = await dbScript(id);
    const resolved = after.lines[5];
    const rows = await db.audio.where('owner').equals(id).toArray();
    ok('reload resolve detach: identical text kept, audio detached', resolved.text === line.text && resolved.voiceReview?.status === 'detach'
      && resolved.audioParts === undefined && JSON.stringify(resolved.detachedAudioParts) === JSON.stringify(line.audioParts)
      && resolved.voiceReview.originalSpeaker === 'shinju' && resolved.voiceReview.reviewedSpeaker === 'saphir',
      JSON.stringify(resolved));
    ok('reload resolve detach: persisted take/memo retained, choice removed', rows.some(r => r.key === 'take:' + JSON.stringify(take))
      && rows.some(r => r.key === 'note:' + take.id) && !rows.some(r => r.key === 'choice:5'));
    ok('reload resolve detach: live state unblocked and remembered', ttsClient.isStaleLine(5) === false
      && ttsClient.getChoiceId(5) === undefined && ttsClient.getDetachedChoice(5) === takeId
      && ttsClient.takes.some(t => t.id === takeId) && ttsClient.notes.get(takeId) === 'メモ：5');
    ok('reload resolve: no TTS regeneration', ttsFetches.length === 0 && ttsClient.generating === false);
    window.fetch = realFetch;
    notes.push('speaker change pending reload resolution complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

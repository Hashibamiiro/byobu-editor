// Isolated browser checks for structural move persistence + durable deleted-line trash (localhost:4184).
// Fresh profile, empty DB, bell-278f-qa fixture, no real TTS/network.
import { db } from '/src/db/database.ts';
import { parseAndStoreCharx } from '/src/core/charxParser.ts';
import { ttsClient } from '/src/core/ttsClient.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { useScriptNav } from '/src/store/scriptNav.ts';
import { useSoundNav, setSoundLine } from '/src/store/soundNav.ts';
import { useDirectionNav } from '/src/store/directionNav.ts';
import { checkWorks } from '/src/core/projectFormat.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeWav(ms = 80, rate = 8000, freq = 330) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) {
    v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 4000), true);
  }
  return buf;
}

function hashBytes(data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = 2166136261;
  for (let i = 0; i < b.length; i += 1) { h ^= b[i]; h = Math.imul(h, 16777619); }
  return `${b.length}:${(h >>> 0).toString(16)}`;
}

function canon(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return '[' + value.map((item) => canon(item)).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canon(value[k])).join(',') + '}';
  }
  const encoded = JSON.stringify(value);
  return encoded === undefined ? 'null' : encoded;
}
const sortedEntries = (map) => [...map.entries()].map(([k, v]) => [k, v]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

async function snapshot() {
  const [cartridges, assets, audio, sessions, prefs, trash, lineTrash, lineTrashAudio] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.audio.toArray(), db.sessions.toArray(),
    db.prefs.toArray(), db.assetTrash.toArray(), db.lineTrash.toArray(), db.lineTrashAudio.toArray(),
  ]);
  const store = useViewerStore.getState();
  const sn = useScriptNav.getState();
  const snd = useSoundNav.getState();
  const dir = useDirectionNav.getState();
  return {
    db: {
      cartridges: cartridges.map((c) => ({ id: c.id, name: c.name, fileName: c.fileName, importedAt: c.importedAt, assetCount: c.assetCount, card: c.card, sceneManifest: c.sceneManifest })).sort((a, b) => a.id.localeCompare(b.id)),
      assets: assets.map((a) => `${a.cartridgeId}|${a.name}|${a.mime}|${a.blob.size}`).sort(),
      audio: audio.map((a) => ({ owner: a.owner, key: a.key, hash: hashBytes(a.data) })).sort((a, b) => (a.owner + '\0' + a.key).localeCompare(b.owner + '\0' + b.key)),
      sessions: sessions.slice().sort((a, b) => a.id.localeCompare(b.id)),
      prefs: prefs.slice().sort((a, b) => a.key.localeCompare(b.key)),
      trash: trash.slice().sort((a, b) => a.id.localeCompare(b.id)),
      lineTrash: lineTrash.slice().sort((a, b) => a.id.localeCompare(b.id)),
      lineTrashAudio: lineTrashAudio.map((r) => ({ trashId: r.trashId, owner: r.owner, key: r.key, hash: hashBytes(r.data) })).sort((a, b) => (a.trashId + '\0' + a.key).localeCompare(b.trashId + '\0' + b.key)),
    },
    tts: {
      owner: ttsClient.ownerId(),
      saveEnabled: ttsClient.saveEnabled,
      takes: structuredClone(ttsClient.takes),
      choices: sortedEntries(ttsClient.choices),
      notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices),
      stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]).sort((a, b) => a[0].localeCompare(b[0])),
      saved: [...ttsClient.saved].sort(),
    },
    store: {
      activeId: store.activeCartridge?.id ?? null,
      activeCard: store.activeCartridge?.card ?? null,
      cards: store.cartridges.map((c) => ({ id: c.id, name: c.name, card: c.card })).sort((a, b) => a.id.localeCompare(b.id)),
      nativeStage: store.nativeStage,
      stage: store.stagePosition ? { index: store.stagePosition.index, ownerId: store.stagePosition.owner?.id ?? null } : null,
      castTurn: store.castTurn ?? null,
      notice: store.notice,
      error: store.error,
      canUndo: store.canUndoStructure,
      canRedo: store.canRedoStructure,
    },
    nav: {
      script: { open: sn.open, index: sn.index, minimized: sn.minimized, dirty: sn.dirty, takeLine: sn.takeLine },
      sound: { line: snd.line, preview: snd.preview },
      direction: { nav: dir.nav, opening: dir.opening },
    },
  };
}
const snapText = async () => canon(await snapshot());

async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false,
  });
  useScriptNav.setState({ open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null });
  setSoundLine(null);
  useSoundNav.setState({ preview: null });
  useDirectionNav.setState({ nav: null, opening: false });
  await sleep(120);
}

function insertOp(script, index, before = true, text = '追加行') {
  const speaker = script.lines[index]?.speaker ?? Object.keys(script.cast)[0];
  return { kind: 'insert', before, speaker, text };
}

function deleteOp(script, index) {
  const sounds = {};
  for (const track of script.sounds ?? []) if (track.start === index + 1) sounds[track.id] = 'drop';
  return { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds };
}

function seedTakes(id) {
  const takeA = { id: 'take-saved-2', line: 2, voice: 'purpura', text: 'カスタム読み上げ文', seed: 111, seconds: 0.12, createdAt: 1001 };
  const takeB = { id: 'take-later-6', line: 6, voice: 'yantar', text: '後の読み上げ', seed: 222, seconds: 0.1, createdAt: 1002 };
  const takeC = { id: 'take-far-13', line: 13, voice: 'onyx02', text: '最後の読み上げ', seed: 333, seconds: 0.09, createdAt: 1003 };
  const wavA = makeWav(120, 8000, 440);
  const wavB = makeWav(100, 8000, 520);
  const wavC = makeWav(90, 8000, 600);
  const rows = [
    { owner: id, key: 'enabled', data: new ArrayBuffer(0) },
    { owner: id, key: 'cache-chunk-keep', data: new Uint8Array([9, 8, 7]).buffer },
    { owner: id, key: 'take:' + JSON.stringify(takeA), data: wavA },
    { owner: id, key: 'take:' + JSON.stringify(takeB), data: wavB },
    { owner: id, key: 'take:' + JSON.stringify(takeC), data: wavC },
    { owner: id, key: 'choice:2', data: new TextEncoder().encode(takeA.id).buffer },
    { owner: id, key: 'choice:6', data: new TextEncoder().encode(takeB.id).buffer },
    { owner: id, key: 'choice:13', data: new TextEncoder().encode(takeC.id).buffer },
    { owner: id, key: 'note:' + takeA.id, data: new TextEncoder().encode('残すメモ').buffer },
    { owner: id, key: 'note:' + takeB.id, data: new TextEncoder().encode('後のメモ').buffer },
    { owner: id, key: 'note:' + takeC.id, data: new TextEncoder().encode('最後のメモ').buffer },
  ];
  return { takeA, takeB, takeC, wavA, wavB, wavC, rows };
}

function addEphemeralAndCursors(ownerRecord, takeB) {
  const takeTemp = { id: 'take-temp-4', line: 4, voice: 'purpura', text: '一時読み上げ文', seed: 444, seconds: 0.06, createdAt: 1004 };
  const wavTemp = makeWav(60, 8000, 700);
  ttsClient.takes.push(takeTemp);
  ttsClient.temporary.set(takeTemp.id, wavTemp);
  ttsClient.notes.set(takeTemp.id, '一時メモ');
  ttsClient.choices.set(4, takeTemp.id);
  ttsClient.detachedChoices.set(6, takeB.id);
  ttsClient.staleLines.add(9);
  useViewerStore.setState({ stagePosition: { owner: ownerRecord, index: 6 } });
  useScriptNav.setState({ open: true, index: 2, minimized: false, dirty: false, takeLine: 10, leave: null });
  useSoundNav.setState({ line: 6, preview: { line: 6, active: true, paused: false, continuous: true } });
  return { takeTemp, wavTemp };
}

function ttsSnapshotNow() {
  return {
    takes: structuredClone(ttsClient.takes),
    choices: sortedEntries(ttsClient.choices),
    notes: sortedEntries(ttsClient.notes),
    detached: sortedEntries(ttsClient.detachedChoices),
    stale: [...ttsClient.staleLines].sort((a, b) => a - b),
    temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]).sort((a, b) => a[0].localeCompare(b[0])),
    saved: [...ttsClient.saved].sort(),
    saveEnabled: ttsClient.saveEnabled,
  };
}

async function setup(fixtureUrl) {
  const response = await fetch(fixtureUrl);
  if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
  const fixtureBytes = new Uint8Array(await response.arrayBuffer());
  return async () => {
    await resetApp();
    const { id } = await parseAndStoreCharx(new File([fixtureBytes], 'bell-278f-qa.charx'));
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(id);
    await sleep(200);
    await ttsClient.openAudio(id);
    await sleep(100);
    return id;
  };
}

export async function exerciseMove(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated origin http://localhost:4184');
  const initial = await Promise.all([db.lineTrash.count(), db.lineTrashAudio.count()]);
  if (initial.some(Boolean)) throw Error('requires an empty isolated DB');
  const importFresh = await setup(fixtureUrl);
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(`${name}: wrong error: ${msg}`);
    }
  };
  const ttsFetches = [];
  const realFetch = window.fetch;
  window.fetch = (...args) => {
    const u = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
    if (u.includes('/v1/audio/speech')) ttsFetches.push(u);
    return realFetch(...args);
  };
  const activeScript = () => useViewerStore.getState().activeCartridge.card.data.extensions.byobu;
  const storedScript = async (id) => (await db.cartridges.get(id)).card.data.extensions.byobu;
  const structuralRows = async (id) => (await db.audio.where('owner').equals(id).toArray())
    .filter((r) => r.key.startsWith('take:') || r.key.startsWith('choice:') || r.key.startsWith('note:'))
    .map((r) => ({ key: r.key, hash: hashBytes(r.data) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const allRows = async (id) => (await db.audio.where('owner').equals(id).toArray())
    .map((r) => ({ key: r.key, hash: hashBytes(r.data) }))
    .sort((a, b) => a.key.localeCompare(b.key));

  try {
    // ---------- 1. move forward: persist + live + cursors + undo + redo ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      const owner = useViewerStore.getState().activeCartridge;
      const { takeTemp } = addEphemeralAndCursors(owner, take.takeB);
      const beforeScript = structuredClone(baseScript);
      const beforeRows = await structuralRows(id);
      const beforeAll = await allRows(id);
      const beforeTts = ttsSnapshotNow();

      await useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 7 });
      const stored = await storedScript(id);
      ok('move: 14 lines, moved line at final index 7, others in order', stored.lines.length === 14
        && stored.lines[7].speaker === baseScript.lines[2].speaker && stored.lines[7].text === baseScript.lines[2].text
        && stored.lines[2].text === baseScript.lines[3].text && stored.lines[6].text === baseScript.lines[7].text
        && stored.lines[13].text === baseScript.lines[13].text
        && stored.lines.every((l) => typeof l.lineId === 'string')
        && new Set(stored.lines.map((l) => l.lineId)).size === 14);
      ok('move: no durable trash created', (await db.lineTrash.count()) === 0 && (await db.lineTrashAudio.count()) === 0);
      ok('move: store card matches DB', JSON.stringify(useViewerStore.getState().activeCartridge.card) === JSON.stringify((await db.cartridges.get(id)).card)
        && JSON.stringify(useViewerStore.getState().cartridges.find((c) => c.id === id).card) === JSON.stringify((await db.cartridges.get(id)).card));

      const afterRows = await structuralRows(id);
      const byKey = Object.fromEntries(afterRows.map((r) => [r.key, r.hash]));
      const takeA7 = 'take:' + JSON.stringify({ ...take.takeA, line: 7 });
      const takeB5 = 'take:' + JSON.stringify({ ...take.takeB, line: 5 });
      const takeC13 = 'take:' + JSON.stringify({ ...take.takeC, line: 13 });
      ok('move: persisted takes remapped with same bytes', byKey[takeA7] === hashBytes(take.wavA)
        && byKey[takeB5] === hashBytes(take.wavB) && byKey[takeC13] === hashBytes(take.wavC));
      ok('move: old take rows removed', !byKey['take:' + JSON.stringify(take.takeA)] && !byKey['take:' + JSON.stringify(take.takeB)]);
      ok('move: choices remapped and notes/enabled/cache kept', new TextDecoder().decode((await db.audio.get([id, 'choice:7'])).data) === take.takeA.id
        && new TextDecoder().decode((await db.audio.get([id, 'choice:5'])).data) === take.takeB.id
        && new TextDecoder().decode((await db.audio.get([id, 'choice:13'])).data) === take.takeC.id
        && !(await db.audio.get([id, 'choice:2'])) && !(await db.audio.get([id, 'choice:6']))
        && new TextDecoder().decode((await db.audio.get([id, 'note:' + take.takeA.id])).data) === '残すメモ'
        && new TextDecoder().decode((await db.audio.get([id, 'note:' + take.takeB.id])).data) === '後のメモ'
        && !!(await db.audio.get([id, 'enabled'])) && !!(await db.audio.get([id, 'cache-chunk-keep'])));
      ok('move: live takes shifted incl ephemeral', ttsClient.takes.some((t) => t.id === take.takeA.id && t.line === 7)
        && ttsClient.takes.some((t) => t.id === take.takeB.id && t.line === 5)
        && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 3)
        && ttsClient.takes.some((t) => t.id === take.takeC.id && t.line === 13));
      ok('move: live choices/detached/stale/notes/temp consistent', ttsClient.choices.get(7) === take.takeA.id
        && ttsClient.choices.get(3) === takeTemp.id && ttsClient.choices.get(5) === take.takeB.id
        && ttsClient.detachedChoices.get(5) === take.takeB.id && ttsClient.staleLines.has(9)
        && ttsClient.notes.get(take.takeA.id) === '残すメモ' && ttsClient.notes.get(takeTemp.id) === '一時メモ'
        && ttsClient.temporary.has(takeTemp.id));
      ok('move: saved keys remapped', ttsClient.saved.has('take:' + JSON.stringify({ ...take.takeB, line: 5 }))
        && ttsClient.saved.has('take:' + JSON.stringify({ ...take.takeA, line: 7 }))
        && ttsClient.saved.has('choice:7') && ttsClient.saved.has('choice:5') && ttsClient.saved.has('choice:13')
        && !ttsClient.saved.has('choice:2') && !ttsClient.saved.has('choice:6'));
      ok('move: cursors follow line identity', useViewerStore.getState().stagePosition?.index === 5
        && useViewerStore.getState().stagePosition?.owner === useViewerStore.getState().activeCartridge
        && useScriptNav.getState().index === 7 && useScriptNav.getState().takeLine === 10
        && useSoundNav.getState().line === 5 && useSoundNav.getState().preview?.line === 5);
      ok('move: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
      try {
        const record = await db.cartridges.get(id);
        const projectAssets = (await db.assets.where('cartridgeId').equals(id).toArray()).map((a, i) => ({ ...a, path: `assets/${i}` }));
        checkWorks([record], projectAssets, [], [], true);
        ok('move: stored card passes project validation', true);
      } catch (e) { ok('move: stored card passes project validation', false, String(e?.message ?? e)); }

      const afterMoveTts = ttsSnapshotNow();
      await useViewerStore.getState().undoScriptStructure();
      ok('undo move: script exactly restored', JSON.stringify(await storedScript(id)) === JSON.stringify(beforeScript));
      ok('undo move: rows restored byte-for-byte, non-structural untouched', JSON.stringify(await structuralRows(id)) === JSON.stringify(beforeRows)
        && JSON.stringify(await allRows(id)) === JSON.stringify(beforeAll));
      ok('undo move: live audio restored', JSON.stringify(ttsSnapshotNow()) === JSON.stringify(beforeTts));
      ok('undo move: cursors restored', useViewerStore.getState().stagePosition?.index === 6
        && useScriptNav.getState().index === 2 && useScriptNav.getState().takeLine === 10
        && useSoundNav.getState().line === 6 && useSoundNav.getState().preview?.line === 6);
      ok('undo move: flags', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === true);

      await useViewerStore.getState().redoScriptStructure();
      ok('redo move: script and rows match post-move', JSON.stringify(await storedScript(id)) === JSON.stringify(stored)
        && JSON.stringify(await structuralRows(id)) === JSON.stringify(afterRows));
      ok('redo move: live audio and cursors forward', JSON.stringify(ttsSnapshotNow()) === JSON.stringify(afterMoveTts)
        && useScriptNav.getState().index === 7 && useSoundNav.getState().line === 5);
      ok('redo move: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
      ok('move/undo/redo: no TTS fetch', ttsFetches.length === 0 && !ttsClient.generating);
    }

    // ---------- 2. validation, busy guards, rollback ----------
    {
      await importFresh();
      const baseScript = structuredClone(activeScript());
      const before = await snapText();
      await reject('reject: move index out of range', () => useViewerStore.getState().changeScriptStructure(99, { kind: 'move', to: 1 }), /行番号/);
      await reject('reject: move to out of range', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 14 }), /移動先|行番号|範囲|不正/);
      await reject('reject: move to negative', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: -1 }), /移動先|行番号|範囲|不正/);
      await reject('reject: move to float', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 1.5 }), /移動先|行番号|範囲|不正/);
      await reject('reject: move missing to', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move' }), /移動先|行番号|範囲|不正/);
      await reject('reject: move same index', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 2 }), /同じ|移動/);
      await reject('reject: unknown op', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'swap', to: 1 }), /不正/);
      useScriptNav.setState({ dirty: true });
      await reject('reject: dirty editor blocks move', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }), /未保存/);
      useScriptNav.setState({ dirty: false });
      useDirectionNav.setState({ nav: { rows: [], name: 'x', range: '', move: () => {} } });
      await reject('reject: direction editor blocks move', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }), /演出/);
      useDirectionNav.setState({ nav: null });
      useViewerStore.setState({ castTurn: { run: 1, paused: false, index: 0, slot: 0, playing: true } });
      await reject('reject: playback blocks move', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }), /再生中/);
      useViewerStore.setState({ castTurn: undefined });
      ttsClient.loadingAudio = true;
      await reject('reject: audio loading blocks move', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }), /準備中/);
      ttsClient.loadingAudio = false;
      ok('reject: validation leaves state untouched', (await snapText()) === before);

      const id = useViewerStore.getState().activeCartridge.id;
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(100);
      const beforeFail = await snapText();
      const origCartPut = db.cartridges.put;
      db.cartridges.put = async () => { throw new Error('injected cartridge put failure'); };
      let err = '';
      try { await useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }); } catch (e) { err = String(e?.message ?? e); }
      db.cartridges.put = origCartPut;
      ok('rollback: cartridge failure rejects in Japanese', /台本|変更|保存/.test(err), err);
      ok('rollback: DB, live audio, store, nav unchanged', (await snapText()) === beforeFail);
      ok('rollback: no history entry', useViewerStore.getState().canUndoStructure === false);

      const origBulkPut = db.audio.bulkPut;
      db.audio.bulkPut = async () => { throw new Error('injected audio put failure'); };
      let err2 = '';
      try { await useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }); } catch (e) { err2 = String(e?.message ?? e); }
      db.audio.bulkPut = origBulkPut;
      ok('rollback audio: move failure rejects in Japanese', /台本|変更|保存/.test(err2), err2);
      ok('rollback audio: everything unchanged', (await snapText()) === beforeFail);
      void baseScript;
    }

    // ---------- 3. stale guards and concurrent moves ----------
    {
      const id = await importFresh();
      const s = structuredClone(activeScript());
      await useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 3 });
      ok('stale setup: history available', useViewerStore.getState().canUndoStructure === true);
      const row = await db.cartridges.get(id);
      const external = structuredClone(row);
      external.card.data.extensions.byobu.lines[6].text = '別タブで更新された本文';
      await db.cartridges.put(external);
      await reject('stale card: move rejected', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }), /更新|読み込み直/);
      const afterStale = await db.cartridges.get(id);
      ok('stale card: external edit preserved and history cleared', afterStale.card.data.extensions.byobu.lines[6].text === '別タブで更新された本文'
        && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);

      const id2 = await importFresh();
      const s2 = structuredClone(activeScript());
      const t2 = seedTakes(id2);
      const takeAlt = { id: 'take-saved-2-alt', line: 2, voice: 'purpura', text: '別テイク', seed: 555, seconds: 0.11, createdAt: 1005 };
      await db.audio.bulkPut([...t2.rows, { owner: id2, key: 'take:' + JSON.stringify(takeAlt), data: makeWav(110, 8000, 480) }]);
      await ttsClient.openAudio(id2);
      await sleep(120);
      await db.audio.put({ owner: id2, key: 'choice:2', data: new TextEncoder().encode(takeAlt.id).buffer });
      const beforeAudioStale = await snapText();
      await reject('stale audio: move rejected', () => useViewerStore.getState().changeScriptStructure(2, { kind: 'move', to: 5 }), /音声情報がほかの画面|更新/);
      ok('stale audio: external choice preserved and nothing else changed', JSON.stringify(await snapText()) === JSON.stringify(beforeAudioStale)
        && new TextDecoder().decode((await db.audio.get([id2, 'choice:2'])).data) === takeAlt.id
        && (await storedScript(id2)).lines.length === 14);

      const id3 = await importFresh();
      const s3 = structuredClone(activeScript());
      await db.audio.bulkPut(seedTakes(id3).rows);
      await ttsClient.openAudio(id3);
      await sleep(100);
      await useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 3 });
      const insertedScript = await storedScript(id3);
      await db.audio.put({ owner: id3, key: 'note:take-saved-2', data: new TextEncoder().encode('別タブのメモ').buffer });
      await reject('stale audio before undo move: rejected', () => useViewerStore.getState().undoScriptStructure(), /音声情報|読み込み直/);
      ok('stale audio before undo move: external note preserved, history cleared', new TextDecoder().decode((await db.audio.get([id3, 'note:take-saved-2'])).data) === '別タブのメモ'
        && JSON.stringify(await storedScript(id3)) === JSON.stringify(insertedScript)
        && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);

      const id4 = await importFresh();
      const [r1, r2] = await Promise.allSettled([
        useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 3 }),
        useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 4 }),
      ]);
      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled').length;
      const rejected = [r1, r2].find((r) => r.status === 'rejected');
      const concScript = await storedScript(id4);
      ok('concurrent: exactly one move wins', fulfilled === 1 && !!rejected && concScript.lines.length === 14, JSON.stringify({ r1: r1.status, r2: r2.status }));
      ok('concurrent: loser rejects stale in Japanese', !rejected || /更新|読み込み直|切り替わ/.test(String(rejected.reason?.message ?? '')), String(rejected?.reason?.message ?? ''));
      ok('concurrent: line ids unique', new Set(concScript.lines.map((l) => l.lineId)).size === 14);
      void s; void s2; void s3;
    }

    // ---------- 4. history invalidation and redo truncation for move ----------
    {
      const id = await importFresh();
      await useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 3 });
      ok('move history available', useViewerStore.getState().canUndoStructure === true);
      await useViewerStore.getState().selectCartridge(id);
      ok('switch clears move history', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);
      await ttsClient.openAudio(id);
      await sleep(100);
      await useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 3 });
      await useViewerStore.getState().undoScriptStructure();
      ok('move redo available', useViewerStore.getState().canRedoStructure === true);
      await useViewerStore.getState().changeScriptStructure(1, { kind: 'move', to: 4 });
      ok('new move truncates redo', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
      await useViewerStore.getState().saveScriptText(structuredClone(activeScript()));
      ok('save text clears move history', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);
    }
  } finally {
    window.fetch = realFetch;
  }
  return { failed, notes: [`ok: ${failed.length === 0 ? 'all move checks passed' : failed.length + ' failed'}`] };
}

export async function exerciseTrash(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated origin http://localhost:4184');
  const initial = await Promise.all([db.lineTrash.count(), db.lineTrashAudio.count()]);
  if (initial.some(Boolean)) throw Error('requires an empty isolated DB');
  const importFresh = await setup(fixtureUrl);
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(`${name}: wrong error: ${msg}`);
    }
  };
  const activeScript = () => useViewerStore.getState().activeCartridge.card.data.extensions.byobu;
  const storedScript = async (id) => (await db.cartridges.get(id)).card.data.extensions.byobu;
  const structuralRows = async (id) => (await db.audio.where('owner').equals(id).toArray())
    .filter((r) => r.key.startsWith('take:') || r.key.startsWith('choice:') || r.key.startsWith('note:'))
    .map((r) => ({ key: r.key, hash: hashBytes(r.data) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const allRows = async (id) => (await db.audio.where('owner').equals(id).toArray())
    .map((r) => ({ key: r.key, hash: hashBytes(r.data) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  const trashCount = async () => ({ meta: await db.lineTrash.count(), audio: await db.lineTrashAudio.count() });

  try {
    // ---------- 1. delete archives inside the transaction; undo consumes; redo re-archives ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      const owner = useViewerStore.getState().activeCartridge;
      const { takeTemp } = addEphemeralAndCursors(owner, take.takeB);
      const beforeScript = structuredClone(baseScript);
      const beforeRows = await structuralRows(id);
      const beforeAll = await allRows(id);
      const beforeTts = ttsSnapshotNow();

      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const deletedRecord = await db.lineTrash.toArray();
      ok('delete: exactly one durable trash record', deletedRecord.length === 1 && (await db.lineTrashAudio.count()) === 3);
      const rec = deletedRecord[0];
      ok('delete: trash metadata matches deleted line', !!rec && rec.owner === id && rec.index === 2
        && rec.speaker === baseScript.lines[2].speaker && rec.text === baseScript.lines[2].text
        && JSON.stringify(rec.line) === JSON.stringify(baseScript.lines[2])
        && Number.isFinite(rec.created) && rec.takeCount === 1 && rec.memoCount === 1);
      const trashAudio = await db.lineTrashAudio.where('trashId').equals(rec.id).toArray();
      const trashKeys = trashAudio.map((r) => r.key).sort();
      ok('delete: archived audio holds persisted take/choice/note bytes only', trashKeys.length === 3
        && trashKeys.includes('take:' + JSON.stringify(take.takeA)) && trashKeys.includes('choice:2') && trashKeys.includes('note:' + take.takeA.id)
        && trashAudio.every((r) => r.owner === id && r.trashId === rec.id)
        && hashBytes(trashAudio.find((r) => r.key.startsWith('take:')).data) === hashBytes(take.wavA)
        && !trashKeys.some((k) => k.includes(takeTemp.id) || k === 'enabled' || k === 'cache-chunk-keep'));
      const afterDeleteScript = await storedScript(id);
      const afterDeleteRows = await structuralRows(id);
      const afterDeleteAll = await allRows(id);
      const afterDeleteTts = ttsSnapshotNow();
      ok('delete: script/live audio deleted as before', afterDeleteScript.lines.length === 13 && afterDeleteScript.lines[2].text === baseScript.lines[3].text
        && !ttsClient.takes.some((t) => t.id === take.takeA.id) && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 3)
        && ttsClient.choices.get(3) === takeTemp.id && ttsClient.choices.get(5) === take.takeB.id
        && ttsClient.detachedChoices.get(5) === take.takeB.id && ttsClient.staleLines.has(8)
        && ttsClient.notes.get(takeTemp.id) === '一時メモ' && ttsClient.temporary.has(takeTemp.id));
      ok('delete: flags and no ephemeral persisted', useViewerStore.getState().canUndoStructure === true
        && (await allRows(id)).every((r) => !r.key.includes(takeTemp.id)));

      await useViewerStore.getState().undoScriptStructure();
      ok('undo delete: trash consumed', JSON.stringify(await trashCount()) === JSON.stringify({ meta: 0, audio: 0 }));
      ok('undo delete: script and DB rows restored exactly', JSON.stringify(await storedScript(id)) === JSON.stringify(beforeScript)
        && JSON.stringify(await structuralRows(id)) === JSON.stringify(beforeRows)
        && JSON.stringify(await allRows(id)) === JSON.stringify(beforeAll));
      ok('undo delete: live audio restored incl ephemeral', JSON.stringify(ttsSnapshotNow()) === JSON.stringify(beforeTts));
      ok('undo delete: cursors and flags', useViewerStore.getState().stagePosition?.index === 6
        && useScriptNav.getState().index === 2 && useSoundNav.getState().line === 6
        && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === true);

      await useViewerStore.getState().redoScriptStructure();
      const redoneRecords = await db.lineTrash.toArray();
      const redoneRec = redoneRecords[0];
      ok('redo delete: re-archived with a new trash id', redoneRecords.length === 1 && !!redoneRec
        && redoneRec.id !== rec.id && redoneRec.owner === id && redoneRec.index === 2
        && JSON.stringify(redoneRec.line) === JSON.stringify(baseScript.lines[2])
        && (await db.lineTrashAudio.count()) === 3
        && (await db.lineTrashAudio.toArray()).every((r) => r.trashId === redoneRec.id && r.owner === id));
      ok('redo delete: script/rows/live match post-delete', JSON.stringify(await storedScript(id)) === JSON.stringify(afterDeleteScript)
        && JSON.stringify(await structuralRows(id)) === JSON.stringify(afterDeleteRows)
        && JSON.stringify(await allRows(id)) === JSON.stringify(afterDeleteAll)
        && JSON.stringify(ttsSnapshotNow()) === JSON.stringify(afterDeleteTts));
      ok('redo delete: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);

      await useViewerStore.getState().undoScriptStructure();
      ok('undo delete again: consumes second trash record', JSON.stringify(await trashCount()) === JSON.stringify({ meta: 0, audio: 0 })
        && JSON.stringify(await storedScript(id)) === JSON.stringify(beforeScript)
        && useViewerStore.getState().canRedoStructure === true);
      void beforeRows;
    }

    // ---------- 2. durable archive survives switch/reload and restores persisted takes ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      ok('reload setup: archive created', !!rec && rec.index === 2);
      // Switch/reload clears session history, but the durable archive stays.
      await useViewerStore.getState().selectCartridge(id);
      await ttsClient.openAudio(id);
      await sleep(140);
      ok('reload: history cleared but archive retained', useViewerStore.getState().canUndoStructure === false
        && (await db.lineTrash.count()) === 1 && (await db.lineTrashAudio.count()) === 3
        && !ttsClient.takes.some((t) => t.id === take.takeA.id));
      await useViewerStore.getState().restoreScriptTrash(rec.id, 2);
      const restoredScript = await storedScript(id);
      ok('restore reload: script line restored at slot with unique ids', restoredScript.lines.length === 14
        && restoredScript.lines[2].speaker === baseScript.lines[2].speaker
        && restoredScript.lines[2].text === baseScript.lines[2].text
        && new Set(restoredScript.lines.map((l) => l.lineId)).size === 14);
      const rowsObj = Object.fromEntries((await db.audio.where('owner').equals(id).toArray()).map((r) => [r.key, r]));
      ok('restore reload: persisted take/choice/note restored with bytes', !!rowsObj['choice:2']
        && new TextDecoder().decode(rowsObj['choice:2'].data) === take.takeA.id
        && new TextDecoder().decode(rowsObj['note:' + take.takeA.id].data) === '残すメモ'
        && (await structuralRows(id)).some((r) => r.key === 'take:' + JSON.stringify({ ...take.takeA, line: 2 }) && r.hash === hashBytes(take.wavA))
        && !!rowsObj['choice:6'] && !!rowsObj['choice:13']);
      ok('restore reload: live state reloads restored persisted takes', ttsClient.saveEnabled === true
        && ttsClient.takes.some((t) => t.id === take.takeA.id && t.line === 2)
        && ttsClient.takes.some((t) => t.id === take.takeB.id && t.line === 6)
        && ttsClient.takes.some((t) => t.id === take.takeC.id && t.line === 13)
        && ttsClient.choices.get(2) === take.takeA.id && ttsClient.choices.get(6) === take.takeB.id
        && ttsClient.notes.get(take.takeA.id) === '残すメモ'
        && ttsClient.saved.has('choice:2') && ttsClient.saved.has('take:' + JSON.stringify({ ...take.takeA, line: 2 })));
      ok('restore reload: trash consumed, history invalidated, notice set', JSON.stringify(await trashCount()) === JSON.stringify({ meta: 0, audio: 0 })
        && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false
        && String(useViewerStore.getState().notice ?? '').includes('復元'));
      try {
        const record = await db.cartridges.get(id);
        const projectAssets = (await db.assets.where('cartridgeId').equals(id).toArray()).map((a, i) => ({ ...a, path: `assets/${i}` }));
        checkWorks([record], projectAssets, [], [], true);
        ok('restore reload: stored card passes project validation', true);
      } catch (e) { ok('restore reload: stored card passes project validation', false, String(e?.message ?? e)); }
    }

    // ---------- 3. restore with ephemeral live state: keeps ephemerals, never persists them ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      const owner = useViewerStore.getState().activeCartridge;
      const { takeTemp, wavTemp } = addEphemeralAndCursors(owner, take.takeB);
      const beforeRows = await allRows(id);
      const beforeTts = ttsSnapshotNow();
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      await useViewerStore.getState().restoreScriptTrash(rec.id, 2);
      const afterRows = await allRows(id);
      ok('restore ephemeral: DB rows match exact pre-delete rows', JSON.stringify(afterRows) === JSON.stringify(beforeRows));
      const restoredEphemeralScript = await storedScript(id);
      ok('restore ephemeral: line restored in order with unique ids', restoredEphemeralScript.lines.length === 14
        && restoredEphemeralScript.lines[2].speaker === baseScript.lines[2].speaker
        && restoredEphemeralScript.lines[2].text === baseScript.lines[2].text
        && restoredEphemeralScript.lines[3].text === baseScript.lines[3].text
        && restoredEphemeralScript.lines[0].text === baseScript.lines[0].text
        && new Set(restoredEphemeralScript.lines.map((l) => l.lineId)).size === 14);
      ok('restore ephemeral: live persisted takes restored', ttsClient.takes.some((t) => t.id === take.takeA.id && t.line === 2)
        && ttsClient.takes.some((t) => t.id === take.takeB.id && t.line === 6)
        && ttsClient.takes.some((t) => t.id === take.takeC.id && t.line === 13)
        && ttsClient.choices.get(2) === take.takeA.id && ttsClient.choices.get(6) === take.takeB.id
        && ttsClient.notes.get(take.takeA.id) === '残すメモ');
      ok('restore ephemeral: temp take, memo, buffer preserved and shifted', ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 4)
        && ttsClient.temporary.has(takeTemp.id) && hashBytes(ttsClient.temporary.get(takeTemp.id)) === hashBytes(wavTemp)
        && ttsClient.choices.get(4) === takeTemp.id && ttsClient.notes.get(takeTemp.id) === '一時メモ'
        && ttsClient.detachedChoices.get(6) === take.takeB.id && ttsClient.staleLines.has(9));
      ok('restore ephemeral: ephemeral never persisted', afterRows.every((r) => !r.key.includes(takeTemp.id))
        && (await db.lineTrash.count()) === 0 && (await db.lineTrashAudio.count()) === 0
        && !ttsClient.saved.has('choice:4') && ![...ttsClient.saved].some((k) => k.includes(takeTemp.id)));
      ok('restore ephemeral: live matches pre-delete snapshot', JSON.stringify(ttsSnapshotNow()) === JSON.stringify(beforeTts));
      ok('restore ephemeral: cursors/notice/flags', useScriptNav.getState().index === 2
        && useViewerStore.getState().stagePosition?.index === 6 && useScriptNav.getState().takeLine === 10
        && useSoundNav.getState().line === 6 && useViewerStore.getState().canUndoStructure === false
        && String(useViewerStore.getState().notice ?? '').includes('復元'));
    }

    // ---------- 4. restore at head and tail slots ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      const owner = useViewerStore.getState().activeCartridge;
      const { takeTemp } = addEphemeralAndCursors(owner, take.takeB);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      await useViewerStore.getState().restoreScriptTrash(rec.id, 0);
      const script0 = await storedScript(id);
      ok('restore head: archived line inserted at 0', script0.lines.length === 14
        && script0.lines[0].text === baseScript.lines[2].text && script0.lines[1].text === baseScript.lines[0].text);
      const keys0 = (await db.audio.where('owner').equals(id).toArray()).map((r) => r.key);
      ok('restore head: persisted audio shifted and archived audio at 0', keys0.includes('take:' + JSON.stringify({ ...take.takeA, line: 0 }))
        && keys0.includes('take:' + JSON.stringify({ ...take.takeB, line: 6 }))
        && keys0.includes('take:' + JSON.stringify({ ...take.takeC, line: 13 }))
        && new TextDecoder().decode((await db.audio.get([id, 'choice:0'])).data) === take.takeA.id
        && new TextDecoder().decode((await db.audio.get([id, 'choice:6'])).data) === take.takeB.id);
      ok('restore head: live persisted + ephemeral shifted', ttsClient.choices.get(0) === take.takeA.id
        && ttsClient.takes.some((t) => t.id === take.takeA.id && t.line === 0)
        && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 4)
        && ttsClient.choices.get(4) === takeTemp.id);
    }
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      const owner = useViewerStore.getState().activeCartridge;
      const { takeTemp } = addEphemeralAndCursors(owner, take.takeB);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      await useViewerStore.getState().restoreScriptTrash(rec.id, 13);
      const scriptEnd = await storedScript(id);
      ok('restore tail: archived line appended at final slot', scriptEnd.lines.length === 14
        && scriptEnd.lines[13].text === baseScript.lines[2].text && scriptEnd.lines[2].text === baseScript.lines[3].text);
      const keysEnd = (await db.audio.where('owner').equals(id).toArray()).map((r) => r.key);
      ok('restore tail: earlier audio unshifted, archived audio at 13', keysEnd.includes('take:' + JSON.stringify({ ...take.takeA, line: 13 }))
        && keysEnd.includes('take:' + JSON.stringify({ ...take.takeB, line: 5 }))
        && ttsClient.takes.some((t) => t.id === take.takeA.id && t.line === 13)
        && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 3)
        && ttsClient.choices.get(13) === take.takeA.id);
    }

    // ---------- 5. restore validation, guards, rollback, stale guards ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      const before = await snapText();
      await reject('restore reject: missing id', () => useViewerStore.getState().restoreScriptTrash('no-such-id', 2), /見つかりません|ごみ箱|復元/);
      await reject('restore reject: negative slot', () => useViewerStore.getState().restoreScriptTrash(rec.id, -1), /位置|範囲|行番号|不正/);
      await reject('restore reject: slot after end', () => useViewerStore.getState().restoreScriptTrash(rec.id, 14), /位置|範囲|行番号|不正/);
      await reject('restore reject: float slot', () => useViewerStore.getState().restoreScriptTrash(rec.id, 1.5), /位置|範囲|行番号|不正/);
      useScriptNav.setState({ dirty: true });
      await reject('restore reject: dirty editor', () => useViewerStore.getState().restoreScriptTrash(rec.id, 2), /未保存/);
      useScriptNav.setState({ dirty: false });
      useDirectionNav.setState({ nav: { rows: [], name: 'x', range: '', move: () => {} } });
      await reject('restore reject: direction editor', () => useViewerStore.getState().restoreScriptTrash(rec.id, 2), /演出/);
      useDirectionNav.setState({ nav: null });
      useViewerStore.setState({ castTurn: { run: 1, paused: false, index: 0, slot: 0, playing: true } });
      await reject('restore reject: playback', () => useViewerStore.getState().restoreScriptTrash(rec.id, 2), /再生中/);
      useViewerStore.setState({ castTurn: undefined });
      ttsClient.loadingAudio = true;
      await reject('restore reject: audio loading', () => useViewerStore.getState().restoreScriptTrash(rec.id, 2), /準備中/);
      ttsClient.loadingAudio = false;
      ok('restore reject: state untouched incl trash', (await snapText()) === before);

      // transaction rollback keeps archive row and state
      const origCartPut = db.cartridges.put;
      db.cartridges.put = async () => { throw new Error('injected restore cartridge failure'); };
      let err = '';
      try { await useViewerStore.getState().restoreScriptTrash(rec.id, 2); } catch (e) { err = String(e?.message ?? e); }
      db.cartridges.put = origCartPut;
      ok('restore rollback: rejects in Japanese', /台本|復元|保存/.test(err), err);
      ok('restore rollback: DB/live/trash unchanged', (await snapText()) === before
        && (await db.lineTrash.count()) === 1 && (await db.lineTrashAudio.count()) === 3);

      // retry succeeds after rollback
      await useViewerStore.getState().restoreScriptTrash(rec.id, 2);
      ok('restore rollback: retry succeeds and consumes trash', (await db.lineTrash.count()) === 0
        && (await storedScript(id)).lines.length === 14);
      void take;
    }

    // ---------- 6. delete transaction failure rolls back archive too ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      const before = await snapText();
      const origCartPut = db.cartridges.put;
      db.cartridges.put = async () => { throw new Error('injected delete cartridge failure'); };
      let err = '';
      try { await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2)); } catch (e) { err = String(e?.message ?? e); }
      db.cartridges.put = origCartPut;
      ok('delete rollback: cartridge failure rejects', /台本|削除|保存/.test(err), err);
      ok('delete rollback: archive and state rolled back together', (await snapText()) === before
        && (await db.lineTrash.count()) === 0 && (await db.lineTrashAudio.count()) === 0);

      const origBulkPut = db.audio.bulkPut;
      db.audio.bulkPut = async () => { throw new Error('injected delete audio failure'); };
      let err2 = '';
      try { await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2)); } catch (e) { err2 = String(e?.message ?? e); }
      db.audio.bulkPut = origBulkPut;
      ok('delete rollback: audio failure rolls back archive', (await snapText()) === before
        && (await db.lineTrash.count()) === 0 && (await db.lineTrashAudio.count()) === 0 && /台本|削除|保存/.test(err2), err2);
      void take;
    }

    // ---------- 7. undo/redo transaction failure keeps archive in sync ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const afterDelete = await snapText();
      const origCartPut = db.cartridges.put;
      db.cartridges.put = async () => { throw new Error('injected undo failure'); };
      let err = '';
      try { await useViewerStore.getState().undoScriptStructure(); } catch (e) { err = String(e?.message ?? e); }
      db.cartridges.put = origCartPut;
      ok('undo delete rollback: rejects and keeps history + trash', /台本|取り消し|保存/.test(err)
        && useViewerStore.getState().canUndoStructure === true && (await db.lineTrash.count()) === 1
        && (await db.lineTrashAudio.count()) === 3, err);
      ok('undo delete rollback: state unchanged', (await snapText()) === afterDelete);
      await useViewerStore.getState().undoScriptStructure();
      ok('undo delete rollback: retry restores and consumes trash', (await db.lineTrash.count()) === 0
        && JSON.stringify(await storedScript(id)) === JSON.stringify(baseScript));
      const afterUndo = await snapText();
      const origCartPut2 = db.cartridges.put;
      db.cartridges.put = async () => { throw new Error('injected redo failure'); };
      let err2 = '';
      try { await useViewerStore.getState().redoScriptStructure(); } catch (e) { err2 = String(e?.message ?? e); }
      db.cartridges.put = origCartPut2;
      ok('redo delete rollback: rejects, keeps history and no orphan archive', /台本|やり直し|保存/.test(err2)
        && useViewerStore.getState().canRedoStructure === true && (await db.lineTrash.count()) === 0
        && (await db.lineTrashAudio.count()) === 0, err2);
      ok('redo delete rollback: state unchanged', (await snapText()) === afterUndo);
      await useViewerStore.getState().redoScriptStructure();
      ok('redo delete rollback: retry archives again', (await db.lineTrash.count()) === 1
        && (await db.lineTrashAudio.count()) === 3 && (await storedScript(id)).lines.length === 13);
      void take;
    }

    // ---------- 8. stale guards on restore ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      const row = await db.cartridges.get(id);
      const external = structuredClone(row);
      external.card.data.extensions.byobu.lines[6].text = '別タブで更新された本文';
      await db.cartridges.put(external);
      const beforeStaleRows = await allRows(id);
      const beforeStaleScript = structuredClone((await db.cartridges.get(id)).card.data.extensions.byobu);
      await reject('stale card: restore rejected', () => useViewerStore.getState().restoreScriptTrash(rec.id, 2), /更新|読み込み直/);
      ok('stale card: external edit preserved, trash kept, history cleared', JSON.stringify((await storedScript(id))) === JSON.stringify(beforeStaleScript)
        && JSON.stringify(await allRows(id)) === JSON.stringify(beforeStaleRows)
        && (await db.lineTrash.count()) === 1 && (await db.lineTrashAudio.count()) === 3
        && useViewerStore.getState().canUndoStructure === false);

      const id2 = await importFresh();
      const s2 = structuredClone(activeScript());
      const t2 = seedTakes(id2);
      await db.audio.bulkPut(t2.rows);
      await ttsClient.openAudio(id2);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(s2, 2));
      const rec2 = (await db.lineTrash.toArray())[0];
      await db.audio.put({ owner: id2, key: 'note:take-later-6', data: new TextEncoder().encode('別タブのメモ').buffer });
      const beforeAudioRows = await allRows(id2);
      const beforeAudioScript = structuredClone((await db.cartridges.get(id2)).card.data.extensions.byobu);
      await reject('stale audio: restore rejected', () => useViewerStore.getState().restoreScriptTrash(rec2.id, 2), /音声情報がほかの画面|更新/);
      ok('stale audio: external row preserved and trash kept, history cleared', new TextDecoder().decode((await db.audio.get([id2, 'note:take-later-6'])).data) === '別タブのメモ'
        && JSON.stringify(await storedScript(id2)) === JSON.stringify(beforeAudioScript)
        && JSON.stringify(await allRows(id2)) === JSON.stringify(beforeAudioRows)
        && (await db.lineTrash.count()) === 1 && (await db.lineTrashAudio.count()) === 3
        && useViewerStore.getState().canUndoStructure === false);
    }

    // ---------- 9. work deletion purges both trash tables ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      await useViewerStore.getState().changeScriptStructure(5, deleteOp(await storedScript(id), 5));
      ok('deleteCartridge setup: two trash records', (await db.lineTrash.where('owner').equals(id).count()) === 2
        && (await db.lineTrashAudio.where('owner').equals(id).count()) === 6);
      const realConfirm = window.confirm;
      window.confirm = () => true;
      try {
        await useViewerStore.getState().deleteCartridge(id);
      } finally {
        window.confirm = realConfirm;
      }
      ok('deleteCartridge: work trash rows purged from both tables', (await db.lineTrash.where('owner').equals(id).count()) === 0
        && (await db.lineTrashAudio.where('owner').equals(id).count()) === 0
        && (await db.lineTrash.count()) === 0 && (await db.lineTrashAudio.count()) === 0
        && !(await db.cartridges.get(id)));
    }
    // ---------- 10. purged trash blocks stale undo and clears history ----------
    {
      const id = await importFresh();
      const baseScript = structuredClone(activeScript());
      const take = seedTakes(id);
      await db.audio.bulkPut(take.rows);
      await ttsClient.openAudio(id);
      await sleep(120);
      await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
      const rec = (await db.lineTrash.toArray())[0];
      await db.transaction('rw', db.lineTrash, db.lineTrashAudio, async () => {
        await db.lineTrashAudio.where('trashId').equals(rec.id).delete();
        await db.lineTrash.delete(rec.id);
      });
      const beforeUndo = await snapText();
      await reject('purged trash: undo rejected', () => useViewerStore.getState().undoScriptStructure(), /ごみ箱|見つからない|読み込み直/);
      ok('purged trash: no line resurrected, history cleared', (await storedScript(id)).lines.length === 13
        && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false
        && (await db.lineTrash.count()) === 0 && (await db.lineTrashAudio.count()) === 0);
      // Notice/state changed only by history invalidation, not script/audio rows.
      const after = await snapshot();
      const beforeSnap = JSON.parse(beforeUndo);
      const afterSnap = JSON.parse(canon(after));
      ok('purged trash: script/audio/live untouched', JSON.stringify(afterSnap.db.audio) === JSON.stringify(beforeSnap.db.audio)
        && JSON.stringify(afterSnap.db.cartridges) === JSON.stringify(beforeSnap.db.cartridges)
        && JSON.stringify(afterSnap.tts) === JSON.stringify(beforeSnap.tts));
      void take;
    }
  } catch (e) {
    failed.push('exception: ' + (e?.stack ?? e));
  }
  return { failed, notes: [`ok: ${failed.length === 0 ? 'all trash checks passed' : failed.length + ' failed'}`] };
}

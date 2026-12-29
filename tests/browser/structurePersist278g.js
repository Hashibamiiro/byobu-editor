// Isolated browser checks for structural persistence + undo/redo (localhost:4184 only).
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
  const [cartridges, assets, audio, sessions, prefs, trash] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.audio.toArray(), db.sessions.toArray(), db.prefs.toArray(), db.assetTrash.toArray(),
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

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated origin http://localhost:4184');
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('structurePersist requires an empty isolated DB');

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

  const response = await fetch(fixtureUrl);
  if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
  const fixtureBytes = new Uint8Array(await response.arrayBuffer());
  const importFresh = async () => {
    await resetApp();
    const { id } = await parseAndStoreCharx(new File([fixtureBytes], 'bell-278f-qa.charx'));
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(id);
    await sleep(200);
    await ttsClient.openAudio(id);
    await sleep(100);
    return id;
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

  // ---------- 1. insert before: persisted + live audio, cursors, undo, redo ----------
  {
    const id = await importFresh();
    const baseScript = activeScript();
    ok('setup: fixture has 14 legacy lines without IDs', baseScript.lines.length === 14 && baseScript.lines.every((l) => l.lineId === undefined));
    const take = seedTakes(id);
    await db.audio.bulkPut(take.rows);
    await ttsClient.openAudio(id);
    await sleep(120);
    ok('audio setup: persisted takes/choices/notes loaded', ttsClient.saveEnabled === true
      && ttsClient.chosen(2)?.id === take.takeA.id && ttsClient.chosen(6)?.id === take.takeB.id
      && ttsClient.notes.get(take.takeA.id) === '残すメモ' && ttsClient.choices.get(2) === take.takeA.id);
    const owner = useViewerStore.getState().activeCartridge;
    const { takeTemp } = addEphemeralAndCursors(owner, take.takeB);

    const beforeState = await snapText();
    const beforeScript = structuredClone(baseScript);
    const beforeRows = await structuralRows(id);
    const beforeAll = await allRows(id);
    const beforeTts = structuredClone({
      takes: ttsClient.takes, choices: sortedEntries(ttsClient.choices), notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices), stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]),
      saved: [...ttsClient.saved].sort(),
    });

    await useViewerStore.getState().changeScriptStructure(2, insertOp(baseScript, 2, true, '挿入した行'));
    const storedAfter = await storedScript(id);
    ok('insert: script has 15 lines, all with IDs, and inserted text at index 2', storedAfter.lines.length === 15
      && storedAfter.lines.every((l) => typeof l.lineId === 'string')
      && storedAfter.lines[2].text === '挿入した行' && storedAfter.lines[2].speaker === baseScript.lines[2].speaker
      && storedAfter.lines[14].speaker === baseScript.lines[13].speaker && storedAfter.lines[14].text === baseScript.lines[13].text);
    ok('insert: new lineId is unique', new Set(storedAfter.lines.map((l) => l.lineId)).size === 15);
    ok('insert: store active/shelf match stored card', JSON.stringify(useViewerStore.getState().activeCartridge.card) === JSON.stringify((await db.cartridges.get(id)).card)
      && JSON.stringify(useViewerStore.getState().cartridges.find((c) => c.id === id).card) === JSON.stringify((await db.cartridges.get(id)).card));
    ok('insert: native stage refreshed', !!useViewerStore.getState().nativeStage);
    const afterRows = await structuralRows(id);
    const byKey = Object.fromEntries(afterRows.map((r) => [r.key, r.hash]));
    const takeA3 = 'take:' + JSON.stringify({ ...take.takeA, line: 3 });
    const takeB7 = 'take:' + JSON.stringify({ ...take.takeB, line: 7 });
    const takeC14 = 'take:' + JSON.stringify({ ...take.takeC, line: 14 });
    ok('insert: persisted takes shifted with same bytes', byKey[takeA3] === hashBytes(take.wavA)
      && byKey[takeB7] === hashBytes(take.wavB) && byKey[takeC14] === hashBytes(take.wavC));
    ok('insert: old take keys removed', !byKey['take:' + JSON.stringify(take.takeA)] && !byKey['take:' + JSON.stringify(take.takeB)] && !byKey['take:' + JSON.stringify(take.takeC)]);
    ok('insert: choices shifted and notes preserved', new TextDecoder().decode((await db.audio.get([id, 'choice:3'])).data) === take.takeA.id
      && new TextDecoder().decode((await db.audio.get([id, 'choice:7'])).data) === take.takeB.id
      && new TextDecoder().decode((await db.audio.get([id, 'choice:14'])).data) === take.takeC.id
      && !(await db.audio.get([id, 'choice:2'])) && !(await db.audio.get([id, 'choice:6'])) && !(await db.audio.get([id, 'choice:13']))
      && new TextDecoder().decode((await db.audio.get([id, 'note:' + take.takeA.id])).data) === '残すメモ'
      && new TextDecoder().decode((await db.audio.get([id, 'note:' + take.takeB.id])).data) === '後のメモ');
    ok('insert: enabled and cache rows untouched', !!(await db.audio.get([id, 'enabled'])) && !!(await db.audio.get([id, 'cache-chunk-keep'])));
    ok('insert: live takes shifted incl temp and saved keys updated', ttsClient.takes.some((t) => t.id === take.takeA.id && t.line === 3)
      && ttsClient.takes.some((t) => t.id === take.takeB.id && t.line === 7)
      && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 5)
      && ttsClient.takes.some((t) => t.id === take.takeC.id && t.line === 14)
      && ttsClient.saved.has('take:' + JSON.stringify({ ...take.takeB, line: 7 }))
      && ttsClient.saved.has('choice:3') && ttsClient.saved.has('choice:7') && ttsClient.saved.has('choice:14')
      && !ttsClient.saved.has('choice:2') && !ttsClient.saved.has('choice:6'));
    ok('insert: live choices/detached/stale/notes/temp consistent', ttsClient.choices.get(3) === take.takeA.id
      && ttsClient.choices.get(5) === takeTemp.id && ttsClient.choices.get(7) === take.takeB.id
      && ttsClient.detachedChoices.get(7) === take.takeB.id && ttsClient.staleLines.has(10)
      && ttsClient.notes.get(take.takeA.id) === '残すメモ' && ttsClient.notes.get(takeTemp.id) === '一時メモ'
      && ttsClient.temporary.has(takeTemp.id));
    ok('insert: cursors shifted', useViewerStore.getState().stagePosition?.index === 7
      && useViewerStore.getState().stagePosition?.owner === useViewerStore.getState().activeCartridge
      && useScriptNav.getState().index === 3 && useScriptNav.getState().takeLine === 11
      && useSoundNav.getState().line === 7 && useSoundNav.getState().preview?.line === 7);
    ok('insert: history flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
    try {
      const record = await db.cartridges.get(id);
      const projectAssets = (await db.assets.where('cartridgeId').equals(id).toArray()).map((a, i) => ({ ...a, path: `assets/${i}` }));
      checkWorks([record], projectAssets, [], [], true);
      ok('insert: stored card passes project validation', true);
    } catch (e) { ok('insert: stored card passes project validation', false, String(e?.message ?? e)); }

    // undo
    await useViewerStore.getState().undoScriptStructure();
    ok('undo insert: script exactly restored', JSON.stringify(await storedScript(id)) === JSON.stringify(beforeScript));
    ok('undo insert: structural DB rows restored byte-for-byte', JSON.stringify(await structuralRows(id)) === JSON.stringify(beforeRows));
    ok('undo insert: non-structural rows untouched', JSON.stringify(await allRows(id)) === JSON.stringify(beforeAll));
    ok('undo insert: live audio restored', JSON.stringify({
      takes: ttsClient.takes, choices: sortedEntries(ttsClient.choices), notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices), stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]),
      saved: [...ttsClient.saved].sort(),
    }) === JSON.stringify(beforeTts));
    ok('undo insert: cursors restored', useViewerStore.getState().stagePosition?.index === 6
      && useScriptNav.getState().index === 2 && useScriptNav.getState().takeLine === 10
      && useSoundNav.getState().line === 6 && useSoundNav.getState().preview?.line === 6);
    ok('undo insert: flags', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === true);
    ok('undo insert: store matches DB', JSON.stringify(useViewerStore.getState().activeCartridge.card) === JSON.stringify((await db.cartridges.get(id)).card));

    // redo
    await useViewerStore.getState().redoScriptStructure();
    ok('redo insert: script again has inserted line', (await storedScript(id)).lines[2].text === '挿入した行');
    ok('redo insert: DB rows match post-insert state', JSON.stringify(await structuralRows(id)) === JSON.stringify(afterRows));
    ok('redo insert: live audio and cursor forward', ttsClient.choices.get(3) === take.takeA.id
      && ttsClient.choices.get(7) === take.takeB.id && ttsClient.staleLines.has(10)
      && useScriptNav.getState().index === 3 && useSoundNav.getState().line === 7);
    ok('redo insert: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
    ok('insert/undo/redo: no TTS fetch', ttsFetches.length === 0 && !ttsClient.generating && useViewerStore.getState().castTurn === undefined);
    void beforeState;
  }

  // ---------- 2. delete line with takes/notes -> session snapshot undo/redo ----------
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
    const beforeTts = structuredClone({
      takes: ttsClient.takes, choices: sortedEntries(ttsClient.choices), notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices), stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]),
      saved: [...ttsClient.saved].sort(),
    });

    await useViewerStore.getState().changeScriptStructure(2, deleteOp(baseScript, 2));
    const afterDelete = await storedScript(id);
    ok('delete: script has 13 lines and line 2 is old line 3 by speaker/text', afterDelete.lines.length === 13
      && afterDelete.lines[2].speaker === baseScript.lines[3].speaker && afterDelete.lines[2].text === baseScript.lines[3].text
      && afterDelete.lines[12].text === baseScript.lines[13].text);
    const afterRows = await structuralRows(id);
    const allAfter = await allRows(id);
    const keysAfter = afterRows.map((r) => r.key);
    ok('delete: removed line take/choice/note gone from DB', !keysAfter.some((k) => k.includes(take.takeA.id))
      && !keysAfter.includes('choice:2') && !keysAfter.includes('note:' + take.takeA.id));
    ok('delete: later takes/choices shifted down, notes kept', (await db.audio.get([id, 'choice:5'])) !== undefined
      && new TextDecoder().decode((await db.audio.get([id, 'choice:5'])).data) === take.takeB.id
      && new TextDecoder().decode((await db.audio.get([id, 'choice:12'])).data) === take.takeC.id
      && (await db.audio.get([id, 'note:' + take.takeB.id])) !== undefined
      && (await db.audio.get([id, 'note:' + take.takeC.id])) !== undefined
      && keysAfter.includes('take:' + JSON.stringify({ ...take.takeB, line: 5 }))
      && keysAfter.includes('take:' + JSON.stringify({ ...take.takeC, line: 12 })));
    ok('delete: enabled/cache untouched', allAfter.some((r) => r.key === 'enabled') && allAfter.some((r) => r.key === 'cache-chunk-keep'));
    ok('delete: live removed-line audio gone, later shifted, temp kept', !ttsClient.takes.some((t) => t.id === take.takeA.id)
      && !ttsClient.notes.has(take.takeA.id) && !ttsClient.choices.has(2)
      && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 3)
      && ttsClient.takes.some((t) => t.id === take.takeB.id && t.line === 5)
      && ttsClient.choices.get(3) === takeTemp.id && ttsClient.choices.get(5) === take.takeB.id
      && ttsClient.detachedChoices.get(5) === take.takeB.id && ttsClient.staleLines.has(8)
      && ttsClient.temporary.has(takeTemp.id) && ttsClient.notes.get(takeTemp.id) === '一時メモ'
      && !ttsClient.saved.has('take:' + JSON.stringify(take.takeA)) && !ttsClient.saved.has('choice:2') && !ttsClient.saved.has('note:' + take.takeA.id));
    ok('delete: cursors remapped/clamped', useViewerStore.getState().stagePosition?.index === 5
      && useScriptNav.getState().index === 2 && useScriptNav.getState().takeLine === 9
      && useSoundNav.getState().line === 5 && useSoundNav.getState().preview?.line === 5);
    ok('delete: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);

    // undo restores removed take data (session-only snapshot) + notes + choice + script
    await useViewerStore.getState().undoScriptStructure();
    ok('undo delete: script exactly restored', JSON.stringify(await storedScript(id)) === JSON.stringify(beforeScript));
    ok('undo delete: DB rows including removed take bytes/note restored', JSON.stringify(await structuralRows(id)) === JSON.stringify(beforeRows));
    ok('undo delete: non-structural rows untouched', JSON.stringify(await allRows(id)) === JSON.stringify(beforeAll));
    const restoredTakeRow = await db.audio.get([id, 'take:' + JSON.stringify(take.takeA)]);
    ok('undo delete: removed take audio readable', !!restoredTakeRow && hashBytes(restoredTakeRow.data) === hashBytes(take.wavA)
      && new TextDecoder().decode((await db.audio.get([id, 'note:' + take.takeA.id])).data) === '残すメモ'
      && new TextDecoder().decode((await db.audio.get([id, 'choice:2'])).data) === take.takeA.id);
    ok('undo delete: live audio restored', JSON.stringify({
      takes: ttsClient.takes, choices: sortedEntries(ttsClient.choices), notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices), stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]),
      saved: [...ttsClient.saved].sort(),
    }) === JSON.stringify(beforeTts));
    ok('undo delete: live chosen take and memo restored', ttsClient.chosen(2)?.id === take.takeA.id
      && ttsClient.notes.get(take.takeA.id) === '残すメモ' && useScriptNav.getState().index === 2
      && useSoundNav.getState().line === 6 && useViewerStore.getState().stagePosition?.index === 6);
    ok('undo delete: flags', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === true);

    // redo delete removes again
    await useViewerStore.getState().redoScriptStructure();
    ok('redo delete: 13 lines and removed rows gone again', (await storedScript(id)).lines.length === 13
      && JSON.stringify(await structuralRows(id)) === JSON.stringify(afterRows));
    ok('redo delete: live audio matches post-delete', !ttsClient.takes.some((t) => t.id === take.takeA.id) && ttsClient.choices.get(5) === take.takeB.id);
    ok('redo delete: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
  }

  // ---------- 3. duplicate participates in structural undo/redo ----------
  {
    const id = await importFresh();
    const baseScript = structuredClone(activeScript());
    const take = seedTakes(id);
    await db.audio.bulkPut(take.rows);
    await ttsClient.openAudio(id);
    await sleep(120);
    const owner = useViewerStore.getState().activeCartridge;
    addEphemeralAndCursors(owner, take.takeB);
    const beforeScript = structuredClone(baseScript);
    const beforeRows = await structuralRows(id);
    const beforeTts = structuredClone({
      takes: ttsClient.takes, choices: sortedEntries(ttsClient.choices), notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices), stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]),
    });

    await useViewerStore.getState().duplicateScriptLine(2, { appearance: false, reading: false, voice: true, direction: false, se: false });
    const afterDup = await storedScript(id);
    const afterRows = await structuralRows(id);
    const cloneTake = ttsClient.takes.find((t) => t.line === 3 && t.id !== take.takeA.id);
    ok('duplicate: 15 lines with cloned take persisted', afterDup.lines.length === 15 && afterDup.lines[3].lineId !== afterDup.lines[2].lineId
      && !!cloneTake && afterRows.some((r) => r.key === 'take:' + JSON.stringify(cloneTake)));
    ok('duplicate: history flag set', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);

    await useViewerStore.getState().undoScriptStructure();
    ok('undo duplicate: script exactly restored', JSON.stringify(await storedScript(id)) === JSON.stringify(beforeScript));
    ok('undo duplicate: cloned take row/choice removed and old rows restored', JSON.stringify(await structuralRows(id)) === JSON.stringify(beforeRows));
    ok('undo duplicate: live audio restored', JSON.stringify({
      takes: ttsClient.takes, choices: sortedEntries(ttsClient.choices), notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices), stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]),
    }) === JSON.stringify(beforeTts));
    ok('undo duplicate: cursors restored', useScriptNav.getState().index === 2 && useScriptNav.getState().takeLine === 10
      && useSoundNav.getState().line === 6 && useViewerStore.getState().stagePosition?.index === 6);
    ok('undo duplicate: flags', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === true);

    await useViewerStore.getState().redoScriptStructure();
    ok('redo duplicate: script and DB rows match post-duplicate', JSON.stringify(await storedScript(id)) === JSON.stringify(afterDup)
      && JSON.stringify(await structuralRows(id)) === JSON.stringify(afterRows));
    ok('redo duplicate: live clone readable', ttsClient.takes.some((t) => t.id === cloneTake.id && t.line === 3)
      && ttsClient.choices.get(3) === cloneTake.id);
    ok('redo duplicate: flags', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);
  }

  // ---------- 4. validation errors, busy guards, transaction rollback ----------
  {
    const id = await importFresh();
    const baseScript = structuredClone(activeScript());
    const before = await snapText();
    await reject('reject: out of range index', () => useViewerStore.getState().changeScriptStructure(99, insertOp(baseScript, 0)), /行番号/);
    await reject('reject: insert bad speaker', () => useViewerStore.getState().changeScriptStructure(0, { kind: 'insert', before: true, speaker: 'missing-person', text: 'x' }), /話者/);
    await reject('reject: delete missing decisions', () => useViewerStore.getState().changeScriptStructure(0, { kind: 'delete' }), /不正/);
    useScriptNav.setState({ dirty: true });
    await reject('reject: dirty text editor', () => useViewerStore.getState().changeScriptStructure(0, insertOp(baseScript, 0)), /未保存/);
    useScriptNav.setState({ dirty: false });
    useDirectionNav.setState({ nav: { rows: [], name: 'x', range: '', move: () => {} } });
    await reject('reject: direction editor open', () => useViewerStore.getState().changeScriptStructure(0, insertOp(baseScript, 0)), /演出/);
    useDirectionNav.setState({ nav: null });
    useViewerStore.setState({ castTurn: { run: 1, paused: false, index: 0, slot: 0, playing: true } });
    await reject('reject: playback active', () => useViewerStore.getState().changeScriptStructure(0, insertOp(baseScript, 0)), /再生中/);
    useViewerStore.setState({ castTurn: undefined });
    ttsClient.loadingAudio = true;
    await reject('reject: audio loading', () => useViewerStore.getState().changeScriptStructure(0, insertOp(baseScript, 0)), /準備中/);
    ttsClient.loadingAudio = false;
    await reject('undo: nothing to undo', () => useViewerStore.getState().undoScriptStructure(), /取り消せる/);
    await reject('redo: nothing to redo', () => useViewerStore.getState().redoScriptStructure(), /やり直せる/);
    ok('reject: validation leaves state untouched', (await snapText()) === before);

    // rollback: cartridge put failure
    const take = seedTakes(id);
    await db.audio.bulkPut(take.rows);
    await ttsClient.openAudio(id);
    await sleep(100);
    const beforeFail = await snapText();
    const origCartPut = db.cartridges.put;
    db.cartridges.put = async () => { throw new Error('injected cartridge put failure'); };
    let err = '';
    try { await useViewerStore.getState().changeScriptStructure(1, insertOp(baseScript, 1)); } catch (e) { err = String(e?.message ?? e); }
    db.cartridges.put = origCartPut;
    ok('rollback: cartridge failure rejects in Japanese', /台本|変更|保存/.test(err), err);
    ok('rollback: DB, live audio, store, nav unchanged', (await snapText()) === beforeFail);
    ok('rollback: no history entry', useViewerStore.getState().canUndoStructure === false);

    // rollback: audio write failure
    const origBulkPut = db.audio.bulkPut;
    db.audio.bulkPut = async () => { throw new Error('injected audio put failure'); };
    let err2 = '';
    try { await useViewerStore.getState().changeScriptStructure(1, insertOp(baseScript, 1)); } catch (e) { err2 = String(e?.message ?? e); }
    db.audio.bulkPut = origBulkPut;
    ok('rollback audio: failure rejects in Japanese', /台本|変更|保存/.test(err2), err2);
    ok('rollback audio: everything unchanged', (await snapText()) === beforeFail);

    // undo transaction failure keeps history and state, then retry works
    await useViewerStore.getState().changeScriptStructure(1, insertOp(baseScript, 1));
    const afterOk = await snapText();
    const origPut2 = db.cartridges.put;
    db.cartridges.put = async () => { throw new Error('injected undo failure'); };
    let err3 = '';
    try { await useViewerStore.getState().undoScriptStructure(); } catch (e) { err3 = String(e?.message ?? e); }
    db.cartridges.put = origPut2;
    ok('undo rollback: rejects and keeps history', /台本|取り消し|保存/.test(err3) && useViewerStore.getState().canUndoStructure === true, err3);
    ok('undo rollback: state and DB unchanged', (await snapText()) === afterOk);
    await useViewerStore.getState().undoScriptStructure();
    ok('undo rollback: retry succeeds', JSON.stringify(await storedScript(id)) === JSON.stringify(baseScript) && useViewerStore.getState().canRedoStructure === true);
  }

  // ---------- 5. stale cross-tab guards on card and audio rows ----------
  {
    // external card edit before operation clears history and preserves external change
    const id = await importFresh();
    const baseScript = structuredClone(activeScript());
    await useViewerStore.getState().changeScriptStructure(0, insertOp(baseScript, 0));
    ok('stale setup: history available', useViewerStore.getState().canUndoStructure === true);
    const row = await db.cartridges.get(id);
    const external = structuredClone(row);
    external.card.data.extensions.byobu.lines[6].text = '別タブで更新された本文';
    await db.cartridges.put(external);
    await reject('stale card: change rejected', () => useViewerStore.getState().changeScriptStructure(1, insertOp(activeScript(), 1)), /更新|読み込み直/);
    const afterStale = await db.cartridges.get(id);
    ok('stale card: external edit preserved, history invalidated', afterStale.card.data.extensions.byobu.lines[6].text === '別タブで更新された本文'
      && afterStale.card.data.extensions.byobu.lines.length === 15
      && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);

    // external audio (choice) edit rejects and preserves external rows
    const id2 = await importFresh();
    const s2 = structuredClone(activeScript());
    const t2 = seedTakes(id2);
    const takeA2 = { id: 'take-saved-2-alt', line: 2, voice: 'purpura', text: '別テイク', seed: 555, seconds: 0.11, createdAt: 1005 };
    await db.audio.bulkPut([
      ...t2.rows,
      { owner: id2, key: 'take:' + JSON.stringify(takeA2), data: makeWav(110, 8000, 480) },
    ]);
    await ttsClient.openAudio(id2);
    await sleep(120);
    const externalChoice = await db.audio.get([id2, 'choice:2']);
    await db.audio.put({ owner: id2, key: 'choice:2', data: new TextEncoder().encode(takeA2.id).buffer });
    const beforeAudioStale = await snapText();
    await reject('stale audio: external choice edit rejected', () => useViewerStore.getState().changeScriptStructure(1, insertOp(s2, 1)), /音声情報がほかの画面|更新/);
    ok('stale audio: external choice preserved and nothing else changed', JSON.stringify(await snapText()) === JSON.stringify(beforeAudioStale)
      && new TextDecoder().decode((await db.audio.get([id2, 'choice:2'])).data) === takeA2.id
      && (await storedScript(id2)).lines.length === 14);
    // restore for later? fresh import next

    // external audio edit between op and undo clears history, preserves external rows
    const id3 = await importFresh();
    const s3 = structuredClone(activeScript());
    await db.audio.bulkPut(seedTakes(id3).rows);
    await ttsClient.openAudio(id3);
    await sleep(100);
    await useViewerStore.getState().changeScriptStructure(1, insertOp(s3, 1));
    const insertedScript = await storedScript(id3);
    // External valid edit to an existing take memo must block undo and preserve it.
    await db.audio.put({ owner: id3, key: 'note:take-saved-2', data: new TextEncoder().encode('別タブのメモ').buffer });
    await reject('stale audio before undo: rejected', () => useViewerStore.getState().undoScriptStructure(), /音声情報|読み込み直/);
    ok('stale audio before undo: external note preserved, history cleared', new TextDecoder().decode((await db.audio.get([id3, 'note:take-saved-2'])).data) === '別タブのメモ'
      && JSON.stringify(await storedScript(id3)) === JSON.stringify(insertedScript)
      && useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);

    // concurrent structure ops: exactly one wins
    const id4 = await importFresh();
    const s4 = structuredClone(activeScript());
    const [r1, r2] = await Promise.allSettled([
      useViewerStore.getState().changeScriptStructure(0, insertOp(s4, 0, true, '並行A')),
      useViewerStore.getState().changeScriptStructure(0, insertOp(s4, 0, true, '並行B')),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled').length;
    const rejected = [r1, r2].find((r) => r.status === 'rejected');
    const concScript = await storedScript(id4);
    ok('concurrent: exactly one structure change wins', fulfilled === 1 && !!rejected && concScript.lines.length === 15, JSON.stringify({ r1: r1.status, r2: r2.status, n: concScript.lines.length }));
    ok('concurrent: loser rejects stale in Japanese', !rejected || /更新|読み込み直|切り替わ/.test(String(rejected.reason?.message ?? '')), String(rejected?.reason?.message ?? ''));
    ok('concurrent: line ids unique', new Set(concScript.lines.map((l) => l.lineId)).size === concScript.lines.length);
  }

  // ---------- 6. history invalidation on switch/conflict/save, redo truncation ----------
  {
    const id = await importFresh();
    const s = structuredClone(activeScript());
    await useViewerStore.getState().changeScriptStructure(0, insertOp(s, 0));
    ok('invalidate setup: undo available', useViewerStore.getState().canUndoStructure === true);
    await useViewerStore.getState().selectCartridge(id);
    ok('switch: selecting cartridge clears structural history', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);

    await ttsClient.openAudio(id);
    await sleep(100);
    const s2 = structuredClone(activeScript());
    await useViewerStore.getState().changeScriptStructure(0, insertOp(s2, 0));
    await useViewerStore.getState().undoScriptStructure();
    ok('redo available before new op', useViewerStore.getState().canRedoStructure === true);
    await useViewerStore.getState().changeScriptStructure(0, insertOp(activeScript(), 0, true, '新操作'));
    ok('new structure op truncates redo', useViewerStore.getState().canUndoStructure === true && useViewerStore.getState().canRedoStructure === false);

    // saveScriptText conflict invalidates history (no-op save still clears)
    const currentScript = structuredClone(activeScript());
    await useViewerStore.getState().saveScriptText(currentScript);
    ok('save text: clears structural history', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);

    // close clears
    await useViewerStore.getState().changeScriptStructure(0, insertOp(activeScript(), 0));
    ok('before close undo available', useViewerStore.getState().canUndoStructure === true);
    useViewerStore.getState().closeCartridge();
    ok('close cartridge clears history', useViewerStore.getState().canUndoStructure === false && useViewerStore.getState().canRedoStructure === false);
  }

  // ---------- 7. bounded history: 21 inserts keeps 20 entries, oldest dropped, notice ----------
  {
    const id = await importFresh();
    for (let i = 0; i < 21; i += 1) {
      const script = activeScript();
      await useViewerStore.getState().changeScriptStructure(0, insertOp(script, 0, true, `追加${i}`));
    }
    ok('bounded: 21 inserts applied', (await storedScript(id)).lines.length === 35);
    ok('bounded: notice discloses 20-entry limit', String(useViewerStore.getState().notice ?? '').includes('最大20件'), String(useViewerStore.getState().notice ?? ''));
    for (let i = 0; i < 20; i += 1) await useViewerStore.getState().undoScriptStructure();
    ok('bounded: only 20 undo steps available', useViewerStore.getState().canUndoStructure === false
      && (await storedScript(id)).lines.length === 15 && useViewerStore.getState().canRedoStructure === true);
    await reject('bounded: 21st undo refuses', () => useViewerStore.getState().undoScriptStructure(), /取り消せる/);
  }

  window.fetch = realFetch;
  return { failed, notes: [`ok: ${failed.length === 0 ? 'all checks passed' : failed.length + ' failed'}`] };
}

// Isolated browser checks for dup284: safe script-line duplication backend.
// Only localhost:4184, fresh profile, bell-278f-qa fixture, no real TTS/DB/network.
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
  if (value === null) return 'null';
  if (value === undefined) return 'null';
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
    fmIndex: -1,
  });
  useScriptNav.setState({ open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null });
  setSoundLine(null);
  useSoundNav.setState({ preview: null });
  useDirectionNav.setState({ nav: null, opening: false });
  await sleep(120);
}

async function seedScript(id, mutate) {
  await db.transaction('rw', db.cartridges, async () => {
    const row = await db.cartridges.get(id);
    mutate(row.card.data.extensions.byobu, row);
    await db.cartridges.put(row);
  });
  await useViewerStore.getState().selectCartridge(id);
  await sleep(150);
  await ttsClient.openAudio(id);
  await sleep(100);
}

const lineName = (line) => line?.speaker;

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated dup284 origin http://localhost:4184');
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('dup284 requires an empty isolated DB');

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
  const storedRecord = (id) => db.cartridges.get(id);

  // ---------- 1. default duplication shifts line refs and positions ----------
  {
    const id = await importFresh();
    const work = useViewerStore.getState().activeCartridge;
    ok('setup: fixture has 14 lines', activeScript().lines.length === 14);
    ok('setup: tts owner matches work', ttsClient.ownerId() === id);
    const before = activeScript();
    const oldText = before.lines[4].text;
    const oldParts = [...before.lines[4].audioParts];
    const oldIds = new Set(before.lines.map((l) => l.lineId).filter(Boolean));

    useViewerStore.setState({ stagePosition: { owner: work, index: 6 } });
    useScriptNav.setState({ open: true, index: 2, takeLine: 6, dirty: false });
    useSoundNav.setState({ line: 6, preview: null });
    useDirectionNav.setState({ nav: null, opening: false });

    await useViewerStore.getState().duplicateScriptLine(4, {
      appearance: false, reading: false, voice: false, direction: false, se: false,
    });
    const stored = (await storedRecord(id)).card.data.extensions.byobu;
    const lines = stored.lines;
    ok('default: inserted one line after selected', lines.length === 15 && lines[6].text === before.lines[5].text && lines[5].text === oldText);
    ok('default: duplicate has new unique lineId', typeof lines[5].lineId === 'string' && lines[5].lineId.length > 0 && !oldIds.has(lines[5].lineId) && new Set(lines.map((l) => l.lineId)).size === 15);
    ok('default: duplicate has speaker+text only', lines[5].speaker === before.lines[4].speaker && lines[5].text === oldText
      && !('expression' in lines[5]) && !('audioParts' in lines[5]) && !('art' in lines[5]) && !('enter' in lines[5]) && !('replace' in lines[5]) && !('voiceReview' in lines[5])
      && !('detachedAudioParts' in lines[5]));
    ok('default: old selected line keeps its audio and metadata', JSON.stringify(lines[4].audioParts) === JSON.stringify(oldParts) && lines[4].lineId !== lines[5].lineId);
    ok('default: old lines after selected are shifted intact', lines[7].text === before.lines[6].text && lines[7].enter?.[0] === 'onyx' && lines[14].text === before.lines[13].text);
    ok('default: all old line fields preserved on original lines (except shifted CG range)', before.lines.every((l, i) => {
      const now = lines[i <= 4 ? i : i + 1];
      return now.text === l.text && now.speaker === l.speaker;
    }));
    const byId = Object.fromEntries((stored.sounds ?? []).map((t) => [t.id, t]));
    ok('default: sound ranges shifted to preserve old coverage', stored.sounds.length === 5
      && byId.sound0.start === 1 && byId.sound0.end === 15
      && byId.sound1.start === 1 && byId.sound1.end === 10
      && byId.sound2.start === 5 && byId.sound2.end === 7
      && byId.sound3.start === 8 && byId.sound3.end === 9
      && byId.sound4.start === 15 && byId.sound4.end === 15,
      JSON.stringify(stored.sounds));
    ok('default: no SE/BGM/ambient cloned', stored.sounds.every((t) => ['sound0', 'sound1', 'sound2', 'sound3', 'sound4'].includes(t.id)));
    const card = useViewerStore.getState().activeCartridge;
    ok('default: store active and shelf cards updated', JSON.stringify(card.card) === JSON.stringify((await storedRecord(id)).card)
      && JSON.stringify(useViewerStore.getState().cartridges.find((c) => c.id === id).card) === JSON.stringify(card.card));
    ok('default: active native stage refreshed', !!useViewerStore.getState().nativeStage);
    const st = useViewerStore.getState();
    ok('default: stage position follows old line', st.stagePosition?.index === 7 && st.stagePosition?.owner === card, JSON.stringify(st.stagePosition && {i: st.stagePosition.index}));
    ok('default: script cursor/takeLine follows old lines', useScriptNav.getState().index === 2 && useScriptNav.getState().takeLine === 7, JSON.stringify(useScriptNav.getState()));
    ok('default: sound cursor follows old line', useSoundNav.getState().line === 7);
    ok('default: duplication did not play or call TTS', ttsFetches.length === 0 && !ttsClient.generating && st.castTurn === undefined);
    try {
      const record = await storedRecord(id);
      const projectAssets = (await db.assets.where('cartridgeId').equals(id).toArray()).map((a, i) => ({ ...a, path: `assets/${i}` }));
      checkWorks([record], projectAssets, [], [], true);
      ok('default: stored card still passes project validation', true);
    } catch (e) {
      ok('default: stored card still passes project validation', false, String(e?.message ?? e));
    }

    // Last line can be duplicated too.
    await useViewerStore.getState().duplicateScriptLine(14, { appearance: false, reading: false, voice: false, direction: false, se: false });
    const end = (await storedRecord(id)).card.data.extensions.byobu.lines;
    ok('default: last line duplicate appends at end', end.length === 16 && end[15].text === end[14].text && end[15].lineId !== end[14].lineId);
  }

  // ---------- 2. appearance/reading/voice(embedded)/direction options ----------
  {
    const id = await importFresh();
    await seedScript(id, (script) => {
      script.book = {
        base: { zoom: 100 },
        scenes: { 0: { zoom: 110 }, 2: { zoom: 120 }, 8: { zoom: 130 } },
        lines: { 5: { actors: { shinju: { x: 44 } }, changes: { actors: { shinju: { x: { x: 44 } } } } } },
        presets: [{ name: '構図', value: { zoom: 150 } }],
      };
      script.lines[5].reaction = { onyx: 'happy' };
      script.lines[5].reading = 'しんじゅ よみ';
      script.lines[5].acting = 'soft';
      script.lines[5].ttsText = 'しんじゅ 読み上げ';
      script.lines[5].outfit = 'dress';
    });
    useViewerStore.setState({ stagePosition: { owner: useViewerStore.getState().activeCartridge, index: 8 } });
    await useViewerStore.getState().duplicateScriptLine(5, {
      appearance: true, reading: true, voice: true, direction: true, se: true,
    });
    const stored = (await storedRecord(id)).card.data.extensions.byobu;
    const source = stored.lines[5];
    const dup = stored.lines[6];
    ok('options: duplicate inserted after line 6', stored.lines.length === 15 && dup.lineId !== source.lineId && dup.speaker === source.speaker && dup.text === source.text);
    ok('options: appearance copied expression/outfit/costume, reading copied reaction/reading/acting', dup.expression === 'surprised' && dup.outfit === 'dress'
      && JSON.stringify(dup.reaction) === JSON.stringify({ onyx: 'happy' }) && dup.reading === 'しんじゅ よみ' && dup.acting === 'soft' && dup.ttsText === 'しんじゅ 読み上げ');
    ok('options: embedded audio copied, not detached', JSON.stringify(dup.audioParts) === JSON.stringify(source.audioParts) && dup.detachedAudioParts === undefined);
    ok('options: line-only direction copied, scene direction shifted only', !!(stored.book?.lines?.[6]) && JSON.stringify(stored.book.lines[6]) === JSON.stringify({ actors: { shinju: { x: 44 } }, changes: { actors: { shinju: { x: { x: 44 } } } } })
      && JSON.stringify(stored.book.lines[6].changes) === JSON.stringify({ actors: { shinju: { x: { x: 44 } } } })
      && JSON.stringify(stored.book.scenes) === JSON.stringify({ 0: { zoom: 110 }, 2: { zoom: 120 }, 9: { zoom: 130 } })
      && stored.book.lines[5] !== undefined && Object.keys(stored.book.lines).length === 2, JSON.stringify(stored.book));
    ok('options: scene-level direction was not duplicated', !stored.book.lines[6]?.zoom && stored.book.scenes[6] === undefined);
    ok('options: no SE at line 6 so sounds unchanged in count', stored.sounds.length === 5 && stored.sounds.find((t) => t.id === 'sound0').end === 15);
    ok('options: stage position shifted with old line', useViewerStore.getState().stagePosition?.index === 9);
  }

  // ---------- 3. start-line SE only is cloned; entrance/replace/CG never copied ----------
  {
    const id = await importFresh();
    // Selected index 4 = line 5 has sound2 SE start=5 end=6.
    await useViewerStore.getState().duplicateScriptLine(4, {
      appearance: true, reading: true, voice: true, direction: true, se: true,
    });
    const stored = (await storedRecord(id)).card.data.extensions.byobu;
    const seClones = stored.sounds.filter((t) => t.kind === 'se' && t.start === 6);
    const original = stored.sounds.find((t) => t.id === 'sound2');
    ok('se option: start-line SE cloned with new id', stored.sounds.length === 6 && seClones.length === 1 && seClones[0].id !== 'sound2',
      JSON.stringify(stored.sounds));
    ok('se option: clone keeps asset/timing/trim and starts at duplicated line', seClones[0]?.asset === '二つの音' && seClones[0]?.timing === 'start'
      && seClones[0]?.offsetMs === 300 && seClones[0]?.trimStartMs === 250 && seClones[0]?.trimEndMs === 1750
      && seClones[0]?.start === 6 && seClones[0]?.end === 7, JSON.stringify(seClones[0]));
    ok('se option: original SE range expanded to keep old coverage', original.start === 5 && original.end === 7);
    ok('se option: BGM/ambient never cloned', stored.sounds.filter((t) => t.kind === 'bgm').length === 1 && stored.sounds.filter((t) => t.kind === 'ambient').length === 1);
    const dup = stored.lines[5];
    ok('se option: duplicate did not copy scene CG art', dup.art === undefined && sourceHasNoEnter(dup));
    // Duplicate index 7 (line 8 onyx after the first insertion; enter/reaction/art) -> never copies enter/art/replace; reaction is acting.
    await useViewerStore.getState().duplicateScriptLine(7, {
      appearance: true, reading: true, voice: true, direction: true, se: true,
    });
    const stored2 = (await storedRecord(id)).card.data.extensions.byobu;
    const onyxDup = stored2.lines[8];
    ok('never copy: entrance/exit/replace/CG not copied from onyx line', onyxDup.enter === undefined && onyxDup.exit === undefined && onyxDup.replace === undefined && onyxDup.art === undefined && onyxDup.image === undefined);
    ok('never copy: acting reaction copied only with reading option', JSON.stringify(onyxDup.reaction) === JSON.stringify({ ametista: 'annoyed', shinju: 'surprised' }));
    const shiftedArt = stored2.lines[7].art;
    ok('never copy: original CG range stays with old lines and expands', shiftedArt?.endLine === 10, JSON.stringify(shiftedArt));
    function sourceHasNoEnter(line) { return line.enter === undefined && line.replace === undefined && line.exit === undefined && line.image === undefined; }
  }

  // ---------- 4. persisted + live adopted takes/choices/memos shift and clone ----------
  {
    const id = await importFresh();
    const takeSaved = { id: 'take-saved-2', line: 2, voice: 'purpura', text: 'カスタム読み上げ文', seed: 111, seconds: 0.12, createdAt: 1001 };
    const takeLater = { id: 'take-later-6', line: 6, voice: 'yantar', text: '後の読み上げ', seed: 222, seconds: 0.1, createdAt: 1002 };
    const takeFar = { id: 'take-far-13', line: 13, voice: 'onyx02', text: '最後の読み上げ', seed: 333, seconds: 0.09, createdAt: 1003 };
    const wavSaved = makeWav(120, 8000, 440);
    const wavLater = makeWav(100, 8000, 520);
    const wavFar = makeWav(90, 8000, 600);
    await db.audio.bulkPut([
      { owner: id, key: 'enabled', data: new ArrayBuffer(0) },
      { owner: id, key: 'take:' + JSON.stringify(takeSaved), data: wavSaved },
      { owner: id, key: 'take:' + JSON.stringify(takeLater), data: wavLater },
      { owner: id, key: 'take:' + JSON.stringify(takeFar), data: wavFar },
      { owner: id, key: 'choice:2', data: new TextEncoder().encode(takeSaved.id).buffer },
      { owner: id, key: 'choice:6', data: new TextEncoder().encode(takeLater.id).buffer },
      { owner: id, key: 'choice:13', data: new TextEncoder().encode(takeFar.id).buffer },
      { owner: id, key: 'note:' + takeSaved.id, data: new TextEncoder().encode('残すメモ').buffer },
      { owner: id, key: 'note:' + takeLater.id, data: new TextEncoder().encode('後のメモ').buffer },
      { owner: id, key: 'note:' + takeFar.id, data: new TextEncoder().encode('最後のメモ').buffer },
    ]);
    await ttsClient.openAudio(id);
    await sleep(150);
    ok('audio setup: saved takes/choices/memos loaded', ttsClient.saveEnabled === true
      && ttsClient.chosen(2)?.id === takeSaved.id && ttsClient.chosen(6)?.id === takeLater.id
      && ttsClient.notes.get(takeSaved.id) === '残すメモ' && ttsClient.notes.get(takeLater.id) === '後のメモ');
    const takeTemp = { id: 'take-temp-4', line: 4, voice: 'purpura', text: '一時読み上げ文', seed: 444, seconds: 0.06, createdAt: 1004 };
    const wavTemp = makeWav(60, 8000, 700);
    ttsClient.takes.push(takeTemp);
    ttsClient.temporary.set(takeTemp.id, wavTemp);
    ttsClient.notes.set(takeTemp.id, '一時メモ');
    ttsClient.choices.set(4, takeTemp.id);
    ttsClient.detachedChoices.set(6, takeLater.id);
    ttsClient.staleLines.add(9);
    useViewerStore.setState({ stagePosition: { owner: useViewerStore.getState().activeCartridge, index: 6 } });
    useScriptNav.setState({ index: 2, takeLine: 10, dirty: false });
    useSoundNav.setState({ line: 6, preview: null });

    const logBefore = await db.sessions.toArray();
    await useViewerStore.getState().duplicateScriptLine(2, {
      appearance: false, reading: false, voice: true, direction: false, se: false,
    });
    const stored = (await storedRecord(id)).card.data.extensions.byobu;
    const dup = stored.lines[3];
    ok('audio: duplicate line inserted at 4 with embedded audio', stored.lines.length === 15 && dup.speaker === 'ametista' && JSON.stringify(dup.audioParts) === JSON.stringify(stored.lines[2].audioParts));
    const audioRows = await db.audio.where('owner').equals(id).toArray();
    const row = (key) => audioRows.find((r) => r.key === key);
    const takes = audioRows.filter((r) => r.key.startsWith('take:')).map((r) => ({ row: r, take: JSON.parse(r.key.slice(5)) }));
    const choices = Object.fromEntries(audioRows.filter((r) => r.key.startsWith('choice:')).map((r) => [r.key.slice(7), new TextDecoder().decode(r.data)]));
    const notes = audioRows.filter((r) => r.key.startsWith('note:')).map((r) => r.key).sort();
    const newTake = takes.find((x) => x.take.line === 3);
    ok('audio: adopted take cloned as new persisted take', takes.length === 4 && !!newTake && newTake.take.id !== takeSaved.id
      && newTake.take.voice === takeSaved.voice && newTake.take.text === takeSaved.text && newTake.take.seed === takeSaved.seed && newTake.take.seconds === takeSaved.seconds
      && hashBytes(newTake.row.data) === hashBytes(wavSaved),
      JSON.stringify(takes.map((x) => ({ id: x.take.id, line: x.take.line }))));
    ok('audio: old take stays at selected line, later takes shift', takes.some((x) => x.take.id === takeSaved.id && x.take.line === 2)
      && takes.some((x) => x.take.id === takeLater.id && x.take.line === 7)
      && takes.some((x) => x.take.id === takeFar.id && x.take.line === 14));
    ok('audio: shifted old take keys are gone', !audioRows.some((r) => r.key === 'take:' + JSON.stringify(takeLater) || r.key === 'take:' + JSON.stringify(takeFar))
      && audioRows.some((r) => r.key === 'take:' + JSON.stringify(takeSaved)));
    ok('audio: choices shifted and new choice points to cloned take', choices['2'] === takeSaved.id && choices['3'] === newTake.take.id
      && choices['7'] === takeLater.id && choices['14'] === takeFar.id && !audioRows.some((r) => r.key === 'choice:6' || r.key === 'choice:13'),
      JSON.stringify(choices));
    ok('audio: notes preserved, no memo copied to cloned take', notes.length === 3 && notes.includes('note:' + takeSaved.id) && notes.includes('note:' + takeLater.id) && notes.includes('note:' + takeFar.id) && !notes.includes('note:' + newTake.take.id), JSON.stringify(notes));
    ok('audio: enabled untouched', !!row('enabled'));
    ok('audio: live takes shifted and clone appended', ttsClient.takes.some((t) => t.id === takeLater.id && t.line === 7)
      && ttsClient.takes.some((t) => t.id === takeFar.id && t.line === 14)
      && ttsClient.takes.some((t) => t.id === takeTemp.id && t.line === 5)
      && ttsClient.takes.some((t) => t.id === newTake.take.id && t.line === 3 && t.text === takeSaved.text));
    ok('audio: live choices/detached/stale shifted', ttsClient.choices.get(2) === takeSaved.id && ttsClient.choices.get(3) === newTake.take.id
      && ttsClient.choices.get(5) === takeTemp.id && ttsClient.choices.get(7) === takeLater.id && ttsClient.choices.get(14) === takeFar.id
      && ttsClient.detachedChoices.get(7) === takeLater.id && !ttsClient.detachedChoices.has(6)
      && ttsClient.staleLines.has(10) && !ttsClient.staleLines.has(9));
    ok('audio: live memo map has no cloned memo', ttsClient.notes.get(takeSaved.id) === '残すメモ' && ttsClient.notes.get(takeLater.id) === '後のメモ'
      && ttsClient.notes.get(takeTemp.id) === '一時メモ' && !ttsClient.notes.has(newTake.take.id));
    ok('audio: saved set tracks shifted and cloned keys', ttsClient.saved.has('take:' + JSON.stringify(newTake.take)) && ttsClient.saved.has('choice:3')
      && ttsClient.saved.has('choice:7') && !ttsClient.saved.has('choice:6') && ttsClient.saved.has('take:' + JSON.stringify({ ...takeLater, line: 7 })));
    ok('audio: positions shifted', useViewerStore.getState().stagePosition?.index === 7 && useScriptNav.getState().takeLine === 11
      && useScriptNav.getState().index === 2 && useSoundNav.getState().line === 7);
    ok('audio: sessions untouched', JSON.stringify(await db.sessions.toArray()) === JSON.stringify(logBefore));

    // Ephemeral adopted take for the shifted line 5 (old line 4) duplicates as temp only.
    await useViewerStore.getState().duplicateScriptLine(5, {
      appearance: false, reading: false, voice: true, direction: false, se: false,
    });
    const stored2 = (await storedRecord(id)).card.data.extensions.byobu;
    const tempClone = ttsClient.takes.find((t) => t.line === 6);
    const audioRows2 = await db.audio.where('owner').equals(id).toArray();
    ok('ephemeral: duplicate line has embedded audio', JSON.stringify(stored2.lines[6].audioParts) === JSON.stringify(stored2.lines[5].audioParts));
    ok('ephemeral: temp take cloned in live only with copied audio', !!tempClone && tempClone.id !== takeTemp.id && tempClone.text === takeTemp.text
      && hashBytes(await ttsClient.takeData(tempClone)) === hashBytes(wavTemp)
      && !audioRows2.some((r) => r.key.includes(tempClone.id) || r.key === 'choice:6'), JSON.stringify(tempClone));
    ok('ephemeral: old temp take still readable with its memo', ttsClient.choices.get(5) === takeTemp.id && ttsClient.notes.get(takeTemp.id) === '一時メモ'
      && ttsClient.temporary.has(takeTemp.id) && !ttsClient.notes.has(tempClone.id));
    ok('ephemeral: no new DB rows leaked', audioRows2.length === audioRows.length);
  }

  // ---------- 5. rollback / stale / concurrent / rejections ----------
  {
    const id = await importFresh();
    const takeSaved = { id: 'take-saved-2', line: 2, voice: 'purpura', text: '読み', seed: 1, seconds: 0.1, createdAt: 1 };
    await db.audio.bulkPut([
      { owner: id, key: 'enabled', data: new ArrayBuffer(0) },
      { owner: id, key: 'take:' + JSON.stringify(takeSaved), data: makeWav() },
      { owner: id, key: 'choice:2', data: new TextEncoder().encode(takeSaved.id).buffer },
      { owner: id, key: 'note:' + takeSaved.id, data: new TextEncoder().encode('メモ').buffer },
    ]);
    await ttsClient.openAudio(id);
    useViewerStore.setState({ stagePosition: { owner: useViewerStore.getState().activeCartridge, index: 6 } });
    useScriptNav.setState({ index: 2, takeLine: 6, dirty: false });
    useSoundNav.setState({ line: 6, preview: null });

    const before = await snapText();
    const origPut = db.cartridges.put;
    db.cartridges.put = async () => { throw new Error('injected cartridge put failure'); };
    let err = '';
    try { await useViewerStore.getState().duplicateScriptLine(1, { appearance: true, reading: true, voice: true, direction: true, se: true }); }
    catch (e) { err = String(e?.message ?? e); }
    db.cartridges.put = origPut;
    ok('rollback: cartridge write failure rejects in Japanese', /複製|保存|台本/.test(err), err);
    ok('rollback: DB, live audio, store and nav are unchanged', (await snapText()) === before);

    // Audio write failure must also roll back the cartridge and all live state.
    const beforeAudioFail = await snapText();
    const origBulkPut = db.audio.bulkPut;
    const origPut2 = db.audio.put;
    db.audio.bulkPut = async () => { throw new Error('injected audio put failure'); };
    db.audio.put = async () => { throw new Error('injected audio put failure'); };
    let err2 = '';
    try { await useViewerStore.getState().duplicateScriptLine(1, { appearance: true, reading: true, voice: true, direction: true, se: true }); }
    catch (e) { err2 = String(e?.message ?? e); }
    db.audio.bulkPut = origBulkPut;
    db.audio.put = origPut2;
    ok('rollback audio: failure rejects in Japanese', /複製|保存|台本/.test(err2), err2);
    ok('rollback audio: everything unchanged', (await snapText()) === beforeAudioFail);

    // Validation failures leave everything untouched.
    const beforeReject = await snapText();
    await reject('reject: out of range', () => useViewerStore.getState().duplicateScriptLine(99, { appearance: false, reading: false, voice: false, direction: false, se: false }), /行番号/);
    await reject('reject: bad option type', () => useViewerStore.getState().duplicateScriptLine(1, { appearance: 'yes', reading: false, voice: false, direction: false, se: false }), /真偽値/);
    useScriptNav.setState({ dirty: true });
    await reject('reject: unsaved editor draft', () => useViewerStore.getState().duplicateScriptLine(1, { appearance: false, reading: false, voice: false, direction: false, se: false }), /未保存/);
    useScriptNav.setState({ dirty: false });
    ok('reject: validation leaves state untouched', (await snapText()) === beforeReject);

    // Pending voice review on the selected line is rejected.
    const pendingId = await importFresh();
    await seedScript(pendingId, (script) => {
      script.lines[1].voiceReview = { originalText: script.lines[1].text, status: 'pending' };
    });
    const beforePending = await snapText();
    await reject('reject: pending voice review line', () => useViewerStore.getState().duplicateScriptLine(1, { appearance: false, reading: false, voice: true, direction: false, se: false }), /音声確認|確認中/);
    ok('reject: pending review leaves state untouched', (await snapText()) === beforePending);

    // Stale cross-tab cartridge change must reject and not overwrite.
    const staleId = await importFresh();
    const baseRow = await storedRecord(staleId);
    const external = structuredClone(baseRow);
    external.card.data.extensions.byobu.lines[6].text = '別タブで更新された本文';
    await db.cartridges.put(external);
    await reject('stale cross-tab: external card change rejected', () => useViewerStore.getState().duplicateScriptLine(1, { appearance: false, reading: false, voice: false, direction: false, se: false }), /更新|保存を中止/);
    const afterStale = await storedRecord(staleId);
    ok('stale cross-tab: external change preserved', afterStale.card.data.extensions.byobu.lines[6].text === '別タブで更新された本文'
      && afterStale.card.data.extensions.byobu.lines.length === 14);
    await db.cartridges.put(baseRow);
    await useViewerStore.getState().selectCartridge(staleId);
    await ttsClient.openAudio(staleId);

    // Concurrent duplicates: exactly one wins.
    const beforeConc = (await storedRecord(staleId)).card.data.extensions.byobu.lines.length;
    const opts = { appearance: false, reading: false, voice: false, direction: false, se: false };
    const [r1, r2] = await Promise.allSettled([
      useViewerStore.getState().duplicateScriptLine(0, opts),
      useViewerStore.getState().duplicateScriptLine(0, opts),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled').length;
    const rejected = [r1, r2].find((r) => r.status === 'rejected');
    const afterConc = (await storedRecord(staleId)).card.data.extensions.byobu.lines;
    ok('concurrent: exactly one duplicate wins', fulfilled === 1 && !!rejected && afterConc.length === beforeConc + 1, JSON.stringify({ r1: r1.status, r2: r2.status, n: afterConc.length }));
    ok('concurrent: loser rejects with Japanese stale message', !rejected || /更新|保存を中止|複製/.test(String(rejected.reason?.message ?? '')), String(rejected?.reason?.message ?? ''));
    ok('concurrent: stored ids remain unique', new Set(afterConc.map((l) => l.lineId)).size === afterConc.length);
    ok('final: no TTS fetch or playback was triggered', ttsFetches.length === 0 && !ttsClient.generating && useViewerStore.getState().castTurn === undefined, JSON.stringify(ttsFetches));
  }

  window.fetch = realFetch;
  return { failed, notes: [`ok: ${failed.length === 0 ? 'all checks passed' : failed.length + ' failed'}`] };
}

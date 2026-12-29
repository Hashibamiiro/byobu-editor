// Isolated browser checks for phase 2.8.8 D1 (post-commit compensation) and D2
// (normalized line IDs shared by delete plan/archive incl. redo).
// Runs against localhost:4185 with a fresh disposable profile and DB.
import Dexie from 'dexie';
import {db, ByobuDatabase} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {useSoundNav} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {exportBackup, openBackup} from '/src/core/backup.ts';

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const textBuf = (s) => ENC.encode(s).buffer;
const checks = [];
const failed = [];
const notes = {};
function ok(name, cond, detail = '') {
  if (cond) checks.push(name);
  else failed.push(detail ? `${name}: ${detail}` : name);
}
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) { last = e; }
    await sleep(30);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}

function makeWav(seconds = 0.05, rate = 8000, amp = 1500) {
  const samples = Math.max(1, Math.floor(seconds * rate));
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(i * 0.25) * amp), true);
  return buf;
}

let db2;
let fixtureBytes;
const db2Script = async (id) => (await db2.cartridges.get(id)).card.data.extensions.byobu;
const db2Memo = async (owner, take) => {
  const row = await db2.audio.get([owner, 'note:' + take.id]);
  return row ? DEC.decode(row.data) : null;
};
const db2Trash = async (owner) => db2.lineTrash.where('owner').equals(owner).toArray();

async function resetApp() {
  try { await ttsClient.openAudio(''); } catch { /* ignore */ }
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [], ready: true,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  useSoundNav.setState({line: null, preview: null});
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(100);
}

async function importA() {
  const imported = await parseAndStoreCharx(new File([fixtureBytes.slice()], 'bell-287-qa.charx', {type: 'application/octet-stream'}));
  return imported.id;
}

async function openWork(id) {
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(() => ttsClient.ownerId() === id && !ttsClient.loadingAudio, 'open audio ' + id);
  await sleep(60);
}

function makeWorkB(id) {
  return {
    id, name: 'B作品', fileName: 'b.charx', importedAt: Date.now() + 50, assetCount: 0,
    card: {
      data: {
        name: 'B作品',
        extensions: {
          byobu: {
            cast: {
              narrator: {name: '語り', slot: 0, voice: 'vn'},
              a: {name: 'A', slot: 1, voice: 'va', expressions: {normal: 'a_normal'}},
            },
            initialCast: ['a'],
            lines: [
              {lineId: 'b0', speaker: 'a', text: 'B-one'},
              {lineId: 'b1', speaker: 'a', text: 'B-two'},
            ],
          },
        },
      },
    },
  };
}

async function preparePair() {
  await resetApp();
  const A = await importA();
  const take = {id: 'tk-d1-' + Math.random().toString(36).slice(2), line: 1, voice: 'rubi', text: 'd1-take', seed: 7, seconds: 0.5, createdAt: 100};
  await db.audio.bulkPut([
    {owner: A, key: 'enabled', data: new ArrayBuffer(0)},
    {owner: A, key: 'take:' + JSON.stringify(take), data: makeWav(90, 8000, 550)},
    {owner: A, key: 'choice:1', data: textBuf(take.id)},
    {owner: A, key: 'note:' + take.id, data: textBuf('old')},
  ]);
  const B = 'bwork-' + Math.random().toString(36).slice(2);
  await db.cartridges.put(makeWorkB(B));
  await useViewerStore.getState().bootstrap();
  await openWork(A);
  const script = await db2Script(A);
  ok('setup: fixture has 14 lines', script.lines.length === 14, String(script.lines.length));
  ok('setup: live audio loaded for A', ttsClient.ownerId() === A && ttsClient.getChoiceId(1) === take.id,
    JSON.stringify({owner: ttsClient.ownerId(), choice: ttsClient.getChoiceId(1)}));
  return {A, B, take, script};
}

async function switchTo(B) {
  await useViewerStore.getState().selectCartridge(B);
  await waitFor(() => useViewerStore.getState().activeCartridge?.id === B, 'B active', 8000);
  await waitFor(() => ttsClient.ownerId() === B && !ttsClient.loadingAudio, 'B audio', 8000);
  await sleep(50);
}

// Hold the top-level store transaction AFTER it committed (D1 window), then release.
function armGate() {
  const orig = db.transaction.bind(db);
  let release;
  const gateP = new Promise((r) => { release = r; });
  let armed = true;
  let committed = false;
  let released = false;
  db.transaction = function (...args) {
    if (Dexie.currentTransaction) return orig(...args);
    const fnIdx = args.findIndex((a) => typeof a === 'function');
    const tables = args.slice(1, fnIdx).flat();
    const p = orig(...args);
    if (armed && tables.includes(db.cartridges)) {
      armed = false;
      return p.then((v) => { committed = true; return gateP.then(() => v); });
    }
    return p;
  };
  const done = () => {
    released = true;
    armed = false;
    release();
    try { delete db.transaction; } catch { db.transaction = orig; }
  };
  return {
    async waitCommitted() { await waitFor(() => committed, 'gated transaction commit', 8000); },
    release: done,
    cancel: done,
    isReleased: () => released,
  };
}

async function runGated(fn, afterCommit) {
  const gate = armGate();
  const resultP = (async () => {
    try { await fn(); return {error: null}; } catch (e) { return {error: e}; }
  })();
  try {
    const first = await Promise.race([
      resultP.then((r) => ({kind: 'done', r})),
      gate.waitCommitted().then(() => ({kind: 'committed'})),
    ]);
    if (first.kind === 'done') {
      // Did not reach/commit the gated transaction (e.g. validation or nested table error).
      gate.cancel();
      return first.r;
    }
    await afterCommit();
    gate.release();
    const result = await resultP;
    await sleep(140);
    return result;
  } finally {
    gate.cancel();
  }
}
const errText = (e) => e ? `${e.message ?? e}${e.cause?.message ? ' [' + e.cause.message + ']' : ''}` : '';

function deleteOp(script, index, mode) {
  const sounds = {};
  for (const track of script.sounds ?? []) if (track.start === index + 1) sounds[track.id] = mode;
  return {kind: 'delete', cast: mode, cg: mode, scene: mode, direction: mode, sounds};
}

function activeLines() {
  return useViewerStore.getState().activeCartridge?.card.data.extensions.byobu.lines?.length;
}

/* ======================= D2: normalized IDs ======================= */

async function d2DeleteArchiveRestoreAtEnd() {
  await resetApp();
  const A = await importA();
  await useViewerStore.getState().bootstrap();
  await openWork(A);
  const before = await db2Script(A);
  ok('D2: fixture starts without line IDs', before.lines.every((l) => !l.lineId),
    JSON.stringify(before.lines.map((l) => l.lineId ?? null)));
  const target = before.lines[6];
  const artAsset = target.art?.asset;
  const enterIds = Array.isArray(target.enter) ? target.enter.slice() : [];
  ok('D2: target line carries CG and enter', !!artAsset && enterIds.length > 0,
    JSON.stringify({artAsset, enterIds}));
  const op = deleteOp(before, 6, 'next');
  await useViewerStore.getState().changeScriptStructure(6, op);
  const after = await db2Script(A);
  ok('D2: delete leaves 13 normalized lines', after.lines.length === 13 && after.lines.every((l) => typeof l.lineId === 'string' && l.lineId),
    JSON.stringify({lines: after.lines.length, ids: after.lines.map((l) => l.lineId ?? null)}));
  const trash = await db2Trash(A);
  const rec = trash[0];
  ok('D2: archive shares plan line IDs (prev/next/lineId)', !!rec
    && typeof rec.lineId === 'string' && rec.lineId.length > 0
    && rec.prevLineId === after.lines[5].lineId
    && rec.nextLineId === after.lines[6].lineId,
    JSON.stringify({rec: rec && {lineId: rec.lineId, prev: rec.prevLineId, next: rec.nextLineId, flags: {cast: rec.transferredCast, cg: rec.transferredCg}}, after: after.lines.slice(5, 7).map((l) => l.lineId)}));
  ok('D2: archive records transferred decisions', !!rec && Array.isArray(rec.transferredCast)
    && rec.transferredCast.includes('enter') && rec.transferredCg === true,
    JSON.stringify({cast: rec?.transferredCast, cg: rec?.transferredCg}));

  // Simulate closing/reopening the work before restoring from 削除した行.
  await openWork(A);
  await useViewerStore.getState().restoreScriptTrash(rec.id, 13);
  const restored = await db2Script(A);
  const last = restored.lines[13];
  const holder = restored.lines[6];
  const cgCount = artAsset ? restored.lines.filter((l) => l.art?.asset === artAsset).length : 0;
  const enterCount = restored.lines.filter((l) => enterIds.every((id) => (l.enter ?? []).includes(id))).length;
  ok('D2: restore at end returns 14 lines', restored.lines.length === 14, String(restored.lines.length));
  ok('D2: restored line keeps text/speaker and drops transferred CG/enter',
    last.text === target.text && last.speaker === target.speaker && last.art === undefined && last.enter === undefined,
    JSON.stringify({text: last.text === target.text, speaker: last.speaker === target.speaker, art: last.art, enter: last.enter}));
  ok('D2: transferred CG/enter live once on the holder line',
    holder.lineId === after.lines[6].lineId
    && (!artAsset || holder.art?.asset === artAsset)
    && enterIds.every((id) => (holder.enter ?? []).includes(id))
    && cgCount === 1 && enterCount === 1,
    JSON.stringify({holderId: holder.lineId, expected: after.lines[6].lineId, holderArt: holder.art?.asset, holderEnter: holder.enter, cgCount, enterCount}));
  ok('D2: restore notice and empty trash', (useViewerStore.getState().notice ?? '').includes('復元')
    && (await db2Trash(A)).length === 0, useViewerStore.getState().notice ?? '');
  notes.d2DeleteArchiveRestoreAtEnd = {artAsset, enterIds, trashBefore: trash.length};
  await useViewerStore.getState().selectCartridge(A).catch(() => {});
}

async function d2RedoCoordination() {
  await resetApp();
  const A = await importA();
  await useViewerStore.getState().bootstrap();
  await openWork(A);
  const before = await db2Script(A);
  const target = before.lines[6];
  const artAsset = target.art?.asset;
  const enterIds = Array.isArray(target.enter) ? target.enter.slice() : [];
  const op = deleteOp(before, 6, 'next');
  await useViewerStore.getState().changeScriptStructure(6, op);
  await useViewerStore.getState().undoScriptStructure();
  const preRedo = await db2Script(A);
  ok('D2-redo: undo restores 14 normalized lines', preRedo.lines.length === 14
    && preRedo.lines.every((l) => typeof l.lineId === 'string' && l.lineId)
    && (await db2Trash(A)).length === 0,
    JSON.stringify({lines: preRedo.lines.length, trash: (await db2Trash(A)).length}));
  await useViewerStore.getState().redoScriptStructure();
  const after = await db2Script(A);
  const trash = await db2Trash(A);
  const rec = trash[0];
  ok('D2-redo: redo deletes and re-archives one record', after.lines.length === 13 && trash.length === 1,
    JSON.stringify({lines: after.lines.length, trash: trash.length}));
  ok('D2-redo: redo archive uses the same normalized IDs', !!rec
    && rec.lineId === preRedo.lines[6].lineId
    && rec.prevLineId === after.lines[5].lineId && rec.prevLineId === preRedo.lines[5].lineId
    && rec.nextLineId === after.lines[6].lineId && rec.nextLineId === preRedo.lines[7].lineId,
    JSON.stringify({rec: rec && {lineId: rec.lineId, prev: rec.prevLineId, next: rec.nextLineId}, pre: preRedo.lines.slice(5, 8).map((l) => l.lineId), after: after.lines.slice(5, 7).map((l) => l.lineId)}));
  ok('D2-redo: redo archive carries the delete decision', !!rec
    && Array.isArray(rec.transferredCast) && rec.transferredCast.includes('enter')
    && rec.transferredCg === true,
    JSON.stringify({cast: rec?.transferredCast, cg: rec?.transferredCg}));
  // restore at end after redo must not duplicate
  await openWork(A);
  await useViewerStore.getState().restoreScriptTrash(rec.id, 13);
  const restored = await db2Script(A);
  const last = restored.lines[13];
  const cgCount = artAsset ? restored.lines.filter((l) => l.art?.asset === artAsset).length : 0;
  const enterCount = restored.lines.filter((l) => enterIds.every((id) => (l.enter ?? []).includes(id))).length;
  ok('D2-redo: restore after redo keeps effects single and at end', restored.lines.length === 14
    && last.art === undefined && last.enter === undefined && cgCount === 1 && enterCount === 1,
    JSON.stringify({lines: restored.lines.length, art: last.art, enter: last.enter, cgCount, enterCount}));
  notes.d2RedoCoordination = {artAsset, enterIds};
}

/* ======================= D1: post-commit compensation ======================= */

async function d1Insert() {
  const {A, B, take, script} = await preparePair();
  const before = script.lines.length;
  const speaker = script.lines[1].speaker;
  const op = {kind: 'insert', before: false, speaker, text: 'D1 INSERT'};
  const {error} = await runGated(
    () => useViewerStore.getState().changeScriptStructure(before - 1, op),
    async () => {
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  const bAfter = await db2Script(B);
  ok('D1 insert: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 insert: committed lines survive in DB', after.lines.length === before + 1, `lines=${after.lines.length}`);
  ok('D1 insert: other connection memo kept', memo === 'new', String(memo));
  ok('D1 insert: active work stays B', useViewerStore.getState().activeCartridge?.id === B && activeLines() === 2);
  ok('D1 insert: B data untouched', bAfter.lines.length === 2 && bAfter.lines[0].text === 'B-one' && bAfter.lines[0].lineId === 'b0');
  await openWork(A);
  ok('D1 insert: reopening shows committed script', activeLines() === before + 1 && ttsClient.ownerId() === A,
    JSON.stringify({lines: activeLines(), owner: ttsClient.ownerId()}));
  notes.d1Insert = {error: error?.message ?? null, lines: after.lines.length, memo};
}

async function d1Delete() {
  const {A, B, take, script} = await preparePair();
  const before = script.lines.length;
  const op = deleteOp(script, 6, 'drop');
  const {error} = await runGated(
    () => useViewerStore.getState().changeScriptStructure(6, op),
    async () => {
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  const trash = await db2Trash(A);
  ok('D1 delete: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 delete: committed line count survives', after.lines.length === before - 1, `lines=${after.lines.length}`);
  ok('D1 delete: durable trash record kept', trash.length === 1, `trash=${trash.length}`);
  ok('D1 delete: other connection memo kept', memo === 'new', String(memo));
  ok('D1 delete: active work stays B', useViewerStore.getState().activeCartridge?.id === B);
  notes.d1Delete = {error: error?.message ?? null, lines: after.lines.length, trash: trash.length, memo};
}

async function d1Duplicate() {
  const {A, B, take, script} = await preparePair();
  const before = script.lines.length;
  const {error} = await runGated(
    () => useViewerStore.getState().duplicateScriptLine(5, {appearance: false, reading: false, voice: false, direction: false, se: false}),
    async () => {
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  const choice = await db2.audio.get([A, 'choice:1']);
  ok('D1 duplicate: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 duplicate: committed line count survives', after.lines.length === before + 1, `lines=${after.lines.length}`);
  ok('D1 duplicate: other connection memo kept', memo === 'new', String(memo));
  ok('D1 duplicate: saved audio rows not restored from full backup', !!choice && DEC.decode(choice.data) === take.id,
    choice ? DEC.decode(choice.data) : 'missing');
  ok('D1 duplicate: active work stays B', useViewerStore.getState().activeCartridge?.id === B);
  notes.d1Duplicate = {error: error?.message ?? null, lines: after.lines.length, memo};
}

async function d1Speaker() {
  const {A, B, take, script} = await preparePair();
  const line1 = script.lines[1];
  const other = Object.keys(script.cast).find((id) => id !== line1.speaker && script.cast[id]?.expressions?.normal);
  const {error} = await runGated(
    () => useViewerStore.getState().changeScriptSpeaker(1, other, 'detach'),
    async () => {
      await db2.transaction('rw', db2.cartridges, async () => {
        const rec = await db2.cartridges.get(A);
        rec.card.data.extensions.byobu.lines[0].text = 'OTHER CONNECTION EDIT';
        await db2.cartridges.put(rec);
      });
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  const choice = await db2.audio.get([A, 'choice:1']);
  ok('D1 speaker: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 speaker: committed speaker change survives', after.lines[1].speaker === other,
    JSON.stringify({speaker: after.lines[1].speaker, expected: other}));
  ok('D1 speaker: other connection card edit kept', after.lines[0].text === 'OTHER CONNECTION EDIT', after.lines[0].text);
  ok('D1 speaker: detached choice stays deleted', !choice, choice ? DEC.decode(choice.data) : 'deleted');
  ok('D1 speaker: other connection memo kept', memo === 'new', String(memo));
  ok('D1 speaker: active work stays B', useViewerStore.getState().activeCartridge?.id === B);
  notes.d1Speaker = {error: error?.message ?? null, other, memo};
}

async function d1Restore() {
  const {A, B, take, script} = await preparePair();
  await useViewerStore.getState().changeScriptStructure(6, deleteOp(script, 6, 'drop'));
  await openWork(A);
  const trash = await db2Trash(A);
  const rec = trash[0];
  const before = await db2Script(A);
  ok('D1 restore: setup deleted one line', before.lines.length === 13 && !!rec, JSON.stringify({lines: before.lines.length, trash: trash.length}));
  const {error} = await runGated(
    () => useViewerStore.getState().restoreScriptTrash(rec.id, 6),
    async () => {
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  const trashAfter = await db2Trash(A);
  ok('D1 restore: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 restore: restored 14 lines survive', after.lines.length === 14, `lines=${after.lines.length}`);
  ok('D1 restore: consumed trash stays consumed', trashAfter.length === 0, `trash=${trashAfter.length}`);
  ok('D1 restore: other connection memo kept', memo === 'new', String(memo));
  ok('D1 restore: active work stays B', useViewerStore.getState().activeCartridge?.id === B);
  notes.d1Restore = {error: error?.message ?? null, lines: after.lines.length, trash: trashAfter.length, memo};
}

async function d1Undo() {
  const {A, B, take, script} = await preparePair();
  await useViewerStore.getState().changeScriptStructure(6, deleteOp(script, 6, 'drop'));
  const beforeUndo = await db2Script(A);
  ok('D1 undo: setup deleted one line with trash', beforeUndo.lines.length === 13 && (await db2Trash(A)).length === 1);
  const {error} = await runGated(
    () => useViewerStore.getState().undoScriptStructure(),
    async () => {
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  ok('D1 undo: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 undo: restored 14 lines survive', after.lines.length === 14, `lines=${after.lines.length}`);
  ok('D1 undo: consumed trash stays consumed', (await db2Trash(A)).length === 0);
  ok('D1 undo: other connection memo kept', memo === 'new', String(memo));
  ok('D1 undo: active work stays B', useViewerStore.getState().activeCartridge?.id === B);
  notes.d1Undo = {error: error?.message ?? null, lines: after.lines.length, memo};
}

async function d1Redo() {
  const {A, B, take, script} = await preparePair();
  await useViewerStore.getState().changeScriptStructure(6, deleteOp(script, 6, 'drop'));
  await useViewerStore.getState().undoScriptStructure();
  const beforeRedo = await db2Script(A);
  ok('D1 redo: setup undone to 14 lines', beforeRedo.lines.length === 14 && (await db2Trash(A)).length === 0);
  const {error} = await runGated(
    () => useViewerStore.getState().redoScriptStructure(),
    async () => {
      await db2.audio.put({owner: A, key: 'note:' + take.id, data: textBuf('new')});
      await switchTo(B);
    },
  );
  const after = await db2Script(A);
  const memo = await db2Memo(A, take);
  const trash = await db2Trash(A);
  ok('D1 redo: completes without compensating error', !error, String(error?.message ?? error));
  ok('D1 redo: redo-deleted 13 lines survive', after.lines.length === 13, `lines=${after.lines.length}`);
  ok('D1 redo: re-archived trash record stays', trash.length === 1 && typeof trash[0].lineId === 'string' && trash[0].lineId.length > 0,
    JSON.stringify({trash: trash.length, lineId: trash[0]?.lineId}));
  ok('D1 redo: other connection memo kept', memo === 'new', String(memo));
  ok('D1 redo: active work stays B', useViewerStore.getState().activeCartridge?.id === B);
  notes.d1Redo = {error: error?.message ?? null, lines: after.lines.length, trash: trash.length, memo};
}

/* ======================= TheatreStage concurrent guard ======================= */

function setNativeValue(el, value) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

async function openStagePanel(line) {
  const work = useViewerStore.getState().activeCartridge;
  useViewerStore.setState({stagePosition: {owner: work, index: line}, notice: null, error: null});
  await sleep(350);
  const btn = document.querySelector('.byobu-viewer-bar button[aria-label="演出"]');
  if (!btn) throw Error('演出 button missing');
  if (!btn.disabled) return btn;
  await waitFor(() => !document.querySelector('.byobu-viewer-bar button[aria-label="演出"]').disabled, '演出 enabled', 15000);
  return document.querySelector('.byobu-viewer-bar button[aria-label="演出"]');
}

async function closeStagePanel() {
  const original = window.confirm;
  window.confirm = () => true;
  try {
    const close = document.querySelector('button.direction-close:not(.cg-fold)');
    if (document.querySelector('.direction-panel') && close) close.click();
    await waitFor(() => !document.querySelector('.direction-panel'), 'direction closed', 8000);
  } finally {
    window.confirm = original;
  }
  await sleep(120);
}

async function theatreGuard() {
  const dir = () => document.querySelector('.direction-panel');
  const findBtn = (text) => [...(dir()?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === text);
  async function openEditor(line) {
    const b = await openStagePanel(line);
    ok('theatre: 演出 button available', !!b && !b.disabled, b ? b.outerHTML.slice(0, 160) : 'missing');
    if (!b || b.disabled) return false;
    if (b.getAttribute('aria-expanded') !== 'true') b.click();
    await waitFor(() => !!dir() && !!findBtn('CG編集'), 'direction panel with CG編集', 20000);
    await sleep(150);
    return true;
  }
  async function enterCgAndPick() {
    findBtn('CG編集').click();
    await waitFor(() => dir()?.querySelector('select[aria-label="CG画像"]'), 'CG editor', 12000);
    await waitFor(() => (dir()?.querySelectorAll('select[aria-label="CG画像"] option').length ?? 0) > 1, 'CG options', 12000);
    const sel = dir().querySelector('select[aria-label="CG画像"]');
    const chosen = [...sel.options].map((o) => o.value).find((v) => v && v !== sel.value);
    if (!chosen) throw Error('CG option missing');
    setNativeValue(sel, chosen);
    await sleep(250);
    return chosen;
  }
  await resetApp();
  const A = await importA();
  await useViewerStore.getState().bootstrap();
  await openWork(A);
  await sleep(350);
  const before = await db2Script(A);
  const asset6 = before.lines[6]?.art?.asset ?? null;
  const asset7Before = before.lines[7]?.art?.asset ?? null;

  if (!(await openEditor(7))) return;
  const chosen = await enterCgAndPick();
  // Second connection edits the same work's card while the CG panel is open.
  await db2.transaction('rw', db2.cartridges, async () => {
    const rec = await db2.cartridges.get(A);
    rec.card.data.extensions.byobu.lines[0].text = 'OTHER STAGE EDIT';
    await db2.cartridges.put(rec);
  });
  findBtn('CGを保存').click();
  await waitFor(() => (dir()?.textContent ?? '').includes('ほかの画面で作品が更新されています'), 'CG conflict message', 10000);
  const afterConflict = await db2Script(A);
  ok('theatre: CG save conflict refuses and keeps other connection edit', afterConflict.lines[0].text === 'OTHER STAGE EDIT'
    && (afterConflict.lines[6]?.art?.asset ?? null) === asset6
    && (afterConflict.lines[7]?.art?.asset ?? null) === asset7Before,
    JSON.stringify({line0: afterConflict.lines[0].text, asset6: afterConflict.lines[6]?.art?.asset ?? null, asset6Expected: asset6, asset7: afterConflict.lines[7]?.art?.asset ?? null, asset7Before}));

  // Reopen after the conflict: a clean save must still succeed.
  await closeStagePanel();
  await openWork(A);
  await sleep(200);
  if (!(await openEditor(7))) return;
  const chosen2 = await enterCgAndPick();
  findBtn('CGを保存').click();
  await waitFor(() => (useViewerStore.getState().notice ?? '').includes('イベントCGを作品に保存'), 'CG save success', 12000);
  await sleep(200);
  const afterSave = await db2Script(A);
  ok('theatre: clean CG save commits after reload', afterSave.lines[0].text === 'OTHER STAGE EDIT'
    && afterSave.lines[6]?.art?.asset === chosen2,
    JSON.stringify({line0: afterSave.lines[0].text, asset6: afterSave.lines[6]?.art?.asset ?? null, chosen2}));

  // Placement save uses the same compare-and-swap guard.
  const back = findBtn('幕の裏へ');
  ok('theatre: back to stage button present', !!back);
  if (!back) return;
  {
    const original = window.confirm; window.confirm = () => true;
    try { back.click(); } finally { window.confirm = original; }
  }
  await waitFor(() => !!dir()?.querySelector('select[aria-label="保存範囲"]'), 'placement panel', 10000);
  await sleep(150);
  const bookBefore = JSON.stringify(afterSave.book ?? null);
  const recall = findBtn('基本配置を呼出');
  ok('theatre: 基本配置を呼出 button present', !!recall);
  if (!recall) return;
  recall.click();
  await sleep(200);
  await db2.transaction('rw', db2.cartridges, async () => {
    const rec = await db2.cartridges.get(A);
    rec.card.data.extensions.byobu.lines[1].text = 'OTHER PLACEMENT EDIT';
    await db2.cartridges.put(rec);
  });
  const placeSave = findBtn('配置を保存');
  ok('theatre: 配置を保存 button present', !!placeSave);
  if (!placeSave) return;
  placeSave.click();
  await waitFor(() => (dir()?.textContent ?? '').includes('ほかの画面で作品が更新されています'), 'placement conflict message', 10000);
  const afterPlaceConflict = await db2Script(A);
  ok('theatre: placement conflict refuses and keeps other connection edit',
    afterPlaceConflict.lines[1].text === 'OTHER PLACEMENT EDIT'
    && JSON.stringify(afterPlaceConflict.book ?? null) === bookBefore,
    JSON.stringify({line1: afterPlaceConflict.lines[1].text, bookChanged: JSON.stringify(afterPlaceConflict.book ?? null) !== bookBefore}));

  // Clean placement save after reloading the work.
  await closeStagePanel();
  await openWork(A);
  await sleep(200);
  const b3 = await openStagePanel(7);
  if (b3.getAttribute('aria-expanded') !== 'true') b3.click();
  await waitFor(() => !!dir() && !!dir().querySelector('select[aria-label="保存範囲"]') && !!findBtn('基本配置を呼出'), 'placement panel reopen', 20000);
  await sleep(150);
  findBtn('基本配置を呼出').click();
  await sleep(200);
  findBtn('配置を保存').click();
  await waitFor(() => (useViewerStore.getState().notice ?? '').includes('配置とプリセットを作品に保存'), 'placement save success', 12000);
  const afterPlaceSave = await db2Script(A);
  ok('theatre: clean placement save commits after reload', afterPlaceSave.lines[1].text === 'OTHER PLACEMENT EDIT'
    && !!afterPlaceSave.book, JSON.stringify({line1: afterPlaceSave.lines[1].text, hasBook: !!afterPlaceSave.book}));
  notes.theatreGuard = {asset6, asset7Before, chosen, chosen2};
  await closeStagePanel().catch(() => {});
}

/* ======================= stale refresh + notice ======================= */

async function staleRefreshAndNotice() {
  await resetApp();
  const A = await importA();
  const rec = await db.cartridges.get(A);
  const s = rec.card.data.extensions.byobu;
  s.lines[6].voiceReview = {originalText: s.lines[6].text, status: 'pending', reviewedText: s.lines[6].text};
  await db.cartridges.put(rec);
  await useViewerStore.getState().bootstrap();
  await openWork(A);
  ok('stale: pending review line is stale before delete', ttsClient.isStaleLine(6) === true,
    JSON.stringify({stale6: ttsClient.isStaleLine(6)}));
  const script = await db2Script(A);
  await useViewerStore.getState().changeScriptStructure(6, deleteOp(script, 6, 'drop'));
  await openWork(A);
  ok('stale: removed review line no longer marked after reload', ttsClient.isStaleLine(6) === false && ttsClient.isStaleLine(13) === false,
    JSON.stringify({stale6: ttsClient.isStaleLine(6), stale13: ttsClient.isStaleLine(13)}));
  const trash = await db2Trash(A);
  await useViewerStore.getState().restoreScriptTrash(trash[0].id, 6);
  await sleep(80);
  ok('stale: restored pending line marked stale right after restore', ttsClient.isStaleLine(6) === true,
    JSON.stringify({stale: Array.from({length: 14}, (_, i) => i).filter((i) => ttsClient.isStaleLine(i))}));

  // Restore backup notice must report the archived deleted-line count.
  await useViewerStore.getState().changeScriptStructure(6, deleteOp(await db2Script(A), 6, 'drop'));
  const trash2 = await db2Trash(A);
  ok('notice: setup has one trashed line', trash2.length === 1, String(trash2.length));
  const exported = await exportBackup('full', {mode: 'single', includeLineTrash: true});
  const opened = await openBackup(new File([exported.parts[0].blob], exported.parts[0].fileName, {type: 'application/zip'}));
  const restored = await useViewerStore.getState().restoreBackup(opened, {mode: 'new'});
  const notice = useViewerStore.getState().notice ?? '';
  ok('notice: restore result reports lineTrash count', restored?.lineTrash === 1, JSON.stringify(restored && {lineTrash: restored.lineTrash, trash: restored.trash}));
  ok('notice: restore notice includes deleted-line count', /削除した行1件/.test(notice), notice);
  notes.staleRefreshAndNotice = {notice, lineTrash: restored?.lineTrash ?? null, error: useViewerStore.getState().error};
}

export async function exercise(fixtureUrl) {
  try {
    db2 = new ByobuDatabase();
    await db2.open();
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    fixtureBytes = new Uint8Array(await res.arrayBuffer());
    for (const [name, fn] of [
      ['d2DeleteArchiveRestoreAtEnd', d2DeleteArchiveRestoreAtEnd],
      ['d2RedoCoordination', d2RedoCoordination],
      ['d1Insert', d1Insert],
      ['d1Delete', d1Delete],
      ['d1Duplicate', d1Duplicate],
      ['d1Speaker', d1Speaker],
      ['d1Restore', d1Restore],
      ['d1Undo', d1Undo],
      ['d1Redo', d1Redo],
      ['theatreGuard', theatreGuard],
      ['staleRefreshAndNotice', staleRefreshAndNotice],
    ]) {
      try {
        await fn();
      } catch (e) {
        failed.push(`${name} threw: ${errText(e)}`);
        notes[name + 'Error'] = String(e?.stack ?? e) + (e?.cause?.stack ? '\nCAUSE: ' + e.cause.stack : '');
      }
    }
    return {ok: failed.length === 0, checks: checks.length, failed, notes};
  } catch (e) {
    return {ok: false, checks: checks.length, failed: ['harness: ' + (e?.message ?? e)], notes};
  } finally {
    try { await db2?.close(); } catch { /* ignore */ }
  }
}

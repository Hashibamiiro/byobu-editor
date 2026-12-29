import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ensureLineIds } from '../src/core/scriptEdit.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { StructureHistory } from '../src/core/structureHistory.ts';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

const rawScript = () => ({
  cast: {
    narrator: { name: '語り', slot: 0, voice: 'vn' },
    a: { name: 'A', slot: 1, voice: 'va', expressions: { normal: 'a_normal' } },
    b: { name: 'B', slot: 2, voice: 'vb', expressions: { normal: 'b_normal' } },
  },
  initialCast: ['a', 'b'],
  lines: [
    { speaker: 'narrator', text: 'zero' },
    { speaker: 'a', text: 'one', enter: ['b'], art: { asset: 'cg1', endLine: 3 } },
    { speaker: 'b', text: 'two' },
    { speaker: 'a', text: 'three' },
  ],
});

const deleteNext = () => ({
  kind: 'delete', cast: 'next', cg: 'next', scene: 'next', direction: 'next', sounds: {},
});

test('D2: normalize line IDs once and share them between plan and archive', () => {
  const script = rawScript();
  assert.equal(script.lines.every((line) => line.lineId === undefined), true);
  const normalized = ensureLineIds(script);
  assert.equal(normalized.lines.every((line) => typeof line.lineId === 'string' && line.lineId.length > 0), true);

  const op = deleteNext();
  const planned = planStructure(normalized, 1, op);
  const archive = planLineTrashArchive('w-d2', normalized, 1, [], op);
  const plannedIds = planned.lines.map((line) => line.lineId);
  assert.equal(archive.metadata.lineId, normalized.lines[1].lineId);
  assert.equal(archive.metadata.prevLineId, normalized.lines[0].lineId);
  assert.equal(archive.metadata.nextLineId, normalized.lines[2].lineId);
  assert.equal(plannedIds.includes(normalized.lines[0].lineId), true);
  assert.equal(plannedIds.includes(normalized.lines[2].lineId), true);
  assert.deepEqual(archive.metadata.transferredCast, ['enter']);
  assert.equal(archive.metadata.transferredCg, true);

  // Restoring at the end must not clone transferred CG/enter back onto the line.
  const record = { ...archive.metadata, id: 'trash-d2', created: 1 };
  const restored = planLineTrashRestore('w-d2', record, archive.audioRows, planned, planned.lines.length, []);
  const last = restored.script.lines[restored.script.lines.length - 1];
  assert.equal(restored.script.lines.length, 4);
  assert.equal(last.text, 'one');
  assert.equal(last.speaker, 'a');
  assert.equal(last.art, undefined);
  assert.equal(last.enter, undefined);
  const holder = restored.script.lines[1];
  assert.equal(holder.lineId, normalized.lines[2].lineId);
  assert.deepEqual(holder.enter, ['b']);
  assert.equal(holder.art?.asset, 'cg1');
  assert.equal(restored.script.lines.filter((line) => line.art?.asset === 'cg1').length, 1);
  assert.equal(restored.script.lines.filter((line) => (line.enter ?? []).includes('b')).length, 1);
});

test('D2: dropping effects archives without transfer flags and restores them on the line', () => {
  const normalized = ensureLineIds(rawScript());
  const op = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
  const planned = planStructure(normalized, 1, op);
  const archive = planLineTrashArchive('w-d2-drop', normalized, 1, [], op);
  assert.deepEqual(archive.metadata.transferredCast, []);
  assert.equal(archive.metadata.transferredCg, false);
  const record = { ...archive.metadata, id: 'trash-drop', created: 1 };
  const restored = planLineTrashRestore('w-d2-drop', record, archive.audioRows, planned, 1, []);
  const line = restored.script.lines[1];
  assert.equal(line.art?.asset, 'cg1');
  assert.deepEqual(line.enter, ['b']);
});

test('D2: structure history keeps the delete decision for redo', () => {
  const history = new StructureHistory(5);
  const trashOp = deleteNext();
  const live = { takes: [], choices: new Map(), detachedChoices: new Map(), staleLines: new Set(), notes: new Map(), saved: new Set(), temporary: new Map() };
  const cursor = { stageIndex: null, scriptIndex: 0, takeLine: null, soundLine: null, soundPreview: null };
  history.push({
    workId: 'w', beforeScript: { lines: [] }, afterScript: { lines: [] },
    beforeRows: [], afterRows: [], beforeLive: live, afterLive: live, beforeCursor: cursor, afterCursor: cursor,
    trashId: 't1', trashIndex: 1, trashOp,
  });
  const undone = history.commitUndo();
  assert.deepEqual(undone?.trashOp, trashOp);
  const redone = history.commitRedo();
  assert.equal(redone?.trashId, 't1');
  assert.equal(redone?.trashIndex, 1);
  assert.deepEqual(redone?.trashOp, trashOp);
});

test('D1: store compensations are removed and commit boundaries are guarded', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.doesNotMatch(store, /restoreStructureDbBackup/);
  assert.doesNotMatch(store, /restoreLineTrashRows/);
  assert.doesNotMatch(store, /removeLineTrash/);
  assert.doesNotMatch(store, /db\.audio\.where\('owner'\)\.equals\(workId\)\.delete\(\)/);
  assert.doesNotMatch(store, /post-commit failure/);
  // Normalized IDs are computed once before planning and archiving.
  assert.match(store, /const storedScript = ensureLineIds\(rawScript\)/);
  assert.match(store, /archiveDeletedLine\(workId, storedScript, inferred\.index, rows, op\)/);
  // Redo re-archives with the stored delete decision.
  assert.match(store, /archiveDeletedLine\(workId, fromScript, deleteIndex, rows, entry\.trashOp\)/);
  // Restore and undo open db.assets inside the caller transaction.
  const transactions = store.match(/db\.audio, db\.lineTrash, db\.lineTrashAudio, db\.assets, db\.assetTrash/g) ?? [];
  assert.equal(transactions.length, 2);
  // Restored audio refreshes stalePlaybackLines; backup notice reports lineTrash.
  assert.match(store, /ttsClient\.setStaleLines\(workId, stalePlaybackLines\(finalScript/);
  assert.match(store, /削除した行\$\{result\.lineTrash\}件/);
  // Post-commit store updates skip the active view instead of throwing.
  const skips = store.match(/if \(state\.activeCartridge\?\.id !== workId\) return \{ cartridges \};/g) ?? [];
  assert.ok(skips.length >= 5, `expected at least 5 post-commit activeCartridge guards, got ${skips.length}`);
});

test('D1: TheatreStage compares the stored card before writing CG or placement', () => {
  const stage = read('src/components/RightPane/TheatreStage.tsx');
  assert.match(stage, /const baseCard=useRef\(structuredClone\(work\.card\)\)/);
  assert.match(stage, /if\(!sameValue\(fresh\.card,base\)\)throw Error\('ほかの画面で作品が更新されています/);
  const guards = stage.match(/sameValue\(fresh\.card,base\)/g) ?? [];
  assert.equal(guards.length, 2);
});

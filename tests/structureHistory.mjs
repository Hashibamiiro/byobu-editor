import test from 'node:test';
import assert from 'node:assert/strict';
import { StructureHistory, inferStructureChange } from '../src/core/structureHistory.ts';

const script = (ids) => ({lines: ids.map((id, i) => ({lineId: id, speaker: 'a', text: 't' + i}))});
const entry = (workId = 'w') => ({
  workId,
  beforeScript: script(['a']),
  afterScript: script(['a', 'b']),
  beforeRows: [],
  afterRows: [],
  beforeLive: {takes: [], choices: new Map(), detachedChoices: new Map(), staleLines: new Set(), notes: new Map(), saved: new Set(), temporary: new Map()},
  afterLive: {takes: [], choices: new Map(), detachedChoices: new Map(), staleLines: new Set(), notes: new Map(), saved: new Set(), temporary: new Map()},
  beforeCursor: {stageIndex: null, scriptIndex: 0, takeLine: null, soundLine: null, soundPreview: null},
  afterCursor: {stageIndex: null, scriptIndex: 1, takeLine: null, soundLine: null, soundPreview: null},
});

test('undo/redo stacks move entries and clear redo on a new change', () => {
  const history = new StructureHistory(3);
  assert.equal(history.canUndo, false);
  history.push(entry());
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  assert.equal(history.peekUndo()?.afterScript.lines.length, 2);
  history.commitUndo();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, true);
  assert.equal(history.peekRedo()?.beforeScript.lines.length, 1);
  history.commitRedo();
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  history.commitUndo();
  history.push(entry());
  assert.equal(history.canRedo, false, 'new operation discards redo stack');
});

test('history is bounded and reports dropped entries', () => {
  const history = new StructureHistory(3);
  assert.equal(history.limit, 3);
  assert.deepEqual(history.push(entry()).dropped, false);
  assert.deepEqual(history.push(entry()).dropped, false);
  assert.deepEqual(history.push(entry()).dropped, false);
  assert.equal(history.undoSize, 3);
  assert.deepEqual(history.push(entry()).dropped, true);
  assert.equal(history.undoSize, 3);
  assert.equal(history.redoSize, 0);
});

test('history resets when the cartridge changes', () => {
  const history = new StructureHistory();
  history.push(entry('w1'));
  history.commitUndo();
  assert.equal(history.canRedo, true);
  history.push(entry('w2'));
  assert.equal(history.currentWorkId, 'w2');
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
  history.reset();
  assert.equal(history.canUndo, false);
  assert.equal(history.canRedo, false);
  assert.equal(history.currentWorkId, null);
});

test('inferStructureChange finds insert before/after positions and delete index', () => {
  const base = script(['a', 'b', 'c']);
  assert.deepEqual(
    inferStructureChange(base, script(['x', 'a', 'b', 'c']), 0, {kind: 'insert', before: true}),
    {kind: 'insert', position: 0},
  );
  assert.deepEqual(
    inferStructureChange(base, script(['a', 'x', 'b', 'c']), 0, {kind: 'insert', before: false}),
    {kind: 'insert', position: 1},
  );
  assert.deepEqual(
    inferStructureChange(base, script(['a', 'b', 'c', 'x']), 2, {kind: 'insert', before: false}),
    {kind: 'insert', position: 3},
  );
  assert.deepEqual(
    inferStructureChange(base, script(['a', 'c']), 1, {kind: 'delete'}),
    {kind: 'delete', index: 1},
  );
});

test('inferStructureChange rejects malformed ops and plans changing multiple lines', () => {
  const base = script(['a', 'b', 'c']);
  assert.throws(() => inferStructureChange(base, script(['x', 'a', 'b', 'c']), 0, {kind: 'insert'}), /挿入位置/);
  assert.throws(() => inferStructureChange(base, script(['a', 'b', 'c']), 0, {kind: 'insert', before: true}), /挿入結果/);
  assert.throws(() => inferStructureChange(base, script(['a', 'b']), 1, {kind: 'delete'}), /削除結果/);
  assert.throws(() => inferStructureChange(base, script(['c', 'b', 'a']), 1, {kind: 'delete'}), /削除結果/);
  assert.throws(() => inferStructureChange(base, script(['a']), 5, {kind: 'delete'}), /行番号/);
  assert.throws(() => inferStructureChange(base, script(['x', 'a', 'b', 'c']), 0, {kind: 'move'}), /移動先/);
  const changedTwo = script(['x', 'y', 'b', 'c']);
  assert.throws(() => inferStructureChange(base, changedTwo, 0, {kind: 'insert', before: true}), /挿入結果/);
});

test('inferStructureChange infers a move to its final zero-based index', () => {
  const base = script(['a', 'b', 'c', 'd']);
  assert.deepEqual(
    inferStructureChange(base, script(['b', 'c', 'a', 'd']), 0, {kind: 'move', to: 2}),
    {kind: 'move', index: 0, to: 2},
  );
  assert.deepEqual(
    inferStructureChange(base, script(['a', 'd', 'b', 'c']), 3, {kind: 'move', to: 1}),
    {kind: 'move', index: 3, to: 1},
  );
  assert.deepEqual(
    inferStructureChange(base, script(['d', 'a', 'b', 'c']), 3, {kind: 'move', to: 0}),
    {kind: 'move', index: 3, to: 0},
  );
  assert.deepEqual(
    inferStructureChange(base, base, 1, {kind: 'move', to: 1}),
    {kind: 'move', index: 1, to: 1},
  );
});

test('inferStructureChange rejects impossible moves and bad targets', () => {
  const base = script(['a', 'b', 'c', 'd']);
  assert.throws(() => inferStructureChange(base, script(['b', 'a', 'c', 'd']), 0, {kind: 'move', to: 2}), /移動結果/);
  assert.throws(() => inferStructureChange(base, script(['b', 'c', 'a']), 0, {kind: 'move', to: 2}), /移動結果/);
  assert.throws(() => inferStructureChange(base, script(['b', 'c', 'a', 'd']), 0, {kind: 'move', to: 4}), /移動先/);
  assert.throws(() => inferStructureChange(base, script(['b', 'c', 'a', 'd']), 0, {kind: 'move', to: -1}), /移動先/);
  assert.throws(() => inferStructureChange(base, script(['b', 'c', 'a', 'd']), 0, {kind: 'move', to: 1.5}), /移動先/);
  assert.throws(() => inferStructureChange(base, script(['b', 'c', 'a', 'd']), 0, {kind: 'move', to: '2'}), /移動先/);
});

test('inferStructureChange accepts legacy lines gaining IDs through a move', () => {
  const legacy = {lines: [{speaker: 'a', text: 't0'}, {speaker: 'a', text: 't1'}, {speaker: 'b', text: 't2'}]};
  const moved = {
    lines: [
      {lineId: 'line-1', speaker: 'a', text: 't1'},
      {lineId: 'line-2', speaker: 'b', text: 't2'},
      {lineId: 'line-3', speaker: 'a', text: 't0'},
    ],
  };
  assert.deepEqual(
    inferStructureChange(legacy, moved, 0, {kind: 'move', to: 2}),
    {kind: 'move', index: 0, to: 2},
  );
});

test('inferStructureChange tolerates legacy lines receiving IDs', () => {
  const legacy = {lines: [{speaker: 'a', text: 't0'}, {speaker: 'a', text: 't1'}]};
  const withIds = {
    lines: [
      {lineId: 'line-1', speaker: 'a', text: 't0'},
      {lineId: 'line-2', speaker: 'a', text: 'new'},
      {lineId: 'line-3', speaker: 'a', text: 't1'},
    ],
  };
  assert.deepEqual(
    inferStructureChange(legacy, withIds, 0, {kind: 'insert', before: false}),
    {kind: 'insert', position: 1},
  );
});

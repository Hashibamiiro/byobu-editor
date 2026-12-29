import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyStructureAudioChange,
  planStructureAudioRows,
  remapStructureCursor,
  snapshotStructureAudio,
  restoreStructureAudio,
  structureRowsEqual,
  validateLiveAudioAgainstRows,
  validateStructureAudioRows,
} from '../src/core/structureAudio.ts';

const take = (id, line, extra = {}) => ({
  id, line, voice: 'v', text: 't-' + id, seed: 1, seconds: 0.1, createdAt: 100, ...extra,
});

function liveState() {
  const t0 = take('t0', 0);
  const t1 = take('t1', 1);
  const temp = take('temp', 1);
  const t2 = take('t2', 4);
  return {
    takes: [t0, t1, temp, t2],
    choices: new Map([[0, 't0'], [1, 'temp'], [4, 't2']]),
    detachedChoices: new Map([[1, 't1'], [4, 't2']]),
    staleLines: new Set([1, 4]),
    notes: new Map([['t0', 'note0'], ['t1', 'note1'], ['temp', 'noteT'], ['t2', 'note2']]),
    saved: new Set([
      'enabled',
      'take:' + JSON.stringify(t0),
      'take:' + JSON.stringify(t1),
      'take:' + JSON.stringify(t2),
      'choice:0', 'choice:1', 'choice:4',
      'note:t0', 'note:t1', 'note:t2',
      'cache-chunk',
    ]),
    temporary: new Map([['temp', new ArrayBuffer(4)]]),
  };
}

const rowsFor = (owner = 'w1') => {
  const t0 = take('t0', 0);
  const t1 = take('t1', 1);
  const t2 = take('t2', 4);
  return [
    { owner, key: 'enabled', data: new ArrayBuffer(0) },
    { owner, key: 'take:' + JSON.stringify(t0), data: new Uint8Array([1, 2, 3]).buffer },
    { owner, key: 'take:' + JSON.stringify(t1), data: new Uint8Array([4, 5]).buffer },
    { owner, key: 'take:' + JSON.stringify(t2), data: new Uint8Array([6]).buffer },
    { owner, key: 'choice:0', data: new TextEncoder().encode('t0').buffer },
    { owner, key: 'choice:1', data: new TextEncoder().encode('t1').buffer },
    { owner, key: 'choice:4', data: new TextEncoder().encode('t2').buffer },
    { owner, key: 'note:t0', data: new TextEncoder().encode('note0').buffer },
    { owner, key: 'note:t1', data: new TextEncoder().encode('note1').buffer },
    { owner, key: 'note:t2', data: new TextEncoder().encode('note2').buffer },
    { owner, key: 'cache-chunk', data: new Uint8Array([9, 9]).buffer },
  ];
};

test('persisted move remaps take line and choice keys by identity, preserving notes and bytes', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const beforeKeys = rows.map(r => r.key);
  const plan = planStructureAudioRows(rows, 5, { kind: 'move', index: 1, to: 3 }, owner);
  assert.deepEqual(rows.map(r => r.key), beforeKeys, 'input rows not mutated');

  const byKey = Object.fromEntries(plan.afterRows.map(r => [r.key, r]));
  assert.ok(byKey['enabled'] && byKey['cache-chunk']);
  assert.ok(byKey['take:' + JSON.stringify(take('t0', 0))]);
  assert.ok(byKey['take:' + JSON.stringify(take('t1', 3))]);
  assert.ok(byKey['take:' + JSON.stringify(take('t2', 4))]);
  assert.ok(!byKey['take:' + JSON.stringify(take('t1', 1))]);
  assert.equal(new TextDecoder().decode(byKey['choice:0'].data), 't0');
  assert.equal(new TextDecoder().decode(byKey['choice:3'].data), 't1');
  assert.equal(new TextDecoder().decode(byKey['choice:4'].data), 't2');
  assert.ok(!byKey['choice:1']);
  assert.equal(new TextDecoder().decode(byKey['note:t1'].data), 'note1');
  assert.equal(new TextDecoder().decode(byKey['note:t2'].data), 'note2');

  // Data buffers are preserved exactly.
  assert.equal(structureRowsEqual(
    [byKey['take:' + JSON.stringify(take('t1', 3))]],
    [{ owner, key: 'take:' + JSON.stringify(take('t1', 3)), data: new Uint8Array([4, 5]).buffer }],
  ), true);
  assert.ok(plan.deletes.includes('take:' + JSON.stringify(take('t1', 1))));
  assert.ok(plan.deletes.includes('choice:1'));
  assert.ok(plan.puts.some(r => r.key === 'take:' + JSON.stringify(take('t1', 3))));
  assert.ok(plan.puts.some(r => r.key === 'choice:3'));

  validateStructureAudioRows(plan.afterRows, 5);
});

test('persisted move backward to index 0 shifts every crossed take and choice down/up correctly', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const plan = planStructureAudioRows(rows, 5, { kind: 'move', index: 4, to: 0 }, owner);
  const keys = plan.afterRows.map(r => r.key);
  assert.ok(keys.includes('take:' + JSON.stringify(take('t2', 0))));
  assert.ok(keys.includes('take:' + JSON.stringify(take('t0', 1))));
  assert.ok(keys.includes('take:' + JSON.stringify(take('t1', 2))));
  assert.ok(!keys.some(k => k.startsWith('take:') && JSON.parse(k.slice(5)).line === 4));
  assert.ok(keys.includes('choice:0') && keys.includes('choice:1') && keys.includes('choice:2'));
  assert.ok(!keys.includes('choice:4'));
  assert.equal(new TextDecoder().decode(plan.afterRows.find(r => r.key === 'choice:0').data), 't2');
  assert.equal(new TextDecoder().decode(plan.afterRows.find(r => r.key === 'choice:1').data), 't0');
  assert.equal(new TextDecoder().decode(plan.afterRows.find(r => r.key === 'choice:2').data), 't1');
  // Notes stay attached to takes (ids unchanged).
  assert.ok(keys.includes('note:t0') && keys.includes('note:t1') && keys.includes('note:t2'));
  validateStructureAudioRows(plan.afterRows, 5);
});

test('persisted move to the same index makes no row changes and validates destination range', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const plan = planStructureAudioRows(rows, 5, { kind: 'move', index: 1, to: 1 }, owner);
  assert.deepEqual(plan.deletes, []);
  assert.deepEqual(plan.puts, []);
  assert.equal(structureRowsEqual(plan.beforeRows, plan.afterRows), true);
  assert.throws(() => planStructureAudioRows(rows, 5, { kind: 'move', index: 5, to: 1 }, owner), /範囲|不正/);
  assert.throws(() => planStructureAudioRows(rows, 5, { kind: 'move', index: 1, to: -1 }, owner), /範囲|不正/);
  assert.throws(() => planStructureAudioRows(rows, 5, { kind: 'move', index: 1, to: 1.5 }, owner), /範囲|不正/);
  assert.throws(() => planStructureAudioRows(rows, 5, { kind: 'move', index: 1, to: '1' }, owner), /範囲|不正/);
});

test('live move remaps takes, choices, detached choices, stale lines, saved keys, notes and temporary audio', () => {
  const state = liveState();
  const before = snapshotStructureAudio(state);
  const tempBuffer = state.temporary.get('temp');
  applyStructureAudioChange(state, { kind: 'move', index: 1, to: 3 });

  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 0], ['t1', 3], ['temp', 3], ['t2', 4]]);
  assert.deepEqual([...state.choices], [[0, 't0'], [3, 'temp'], [4, 't2']]);
  assert.deepEqual([...state.detachedChoices], [[3, 't1'], [4, 't2']]);
  assert.deepEqual([...state.staleLines].sort((a, b) => a - b), [3, 4]);
  assert.deepEqual([...state.notes], [['t0', 'note0'], ['t1', 'note1'], ['temp', 'noteT'], ['t2', 'note2']]);
  assert.equal(state.temporary.get('temp'), tempBuffer);
  assert.equal(state.temporary.size, 1);

  assert.ok(state.saved.has('enabled') && state.saved.has('cache-chunk'));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t0', 0))));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t1', 3))));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t2', 4))));
  assert.ok(!state.saved.has('take:' + JSON.stringify(take('t1', 1))));
  assert.ok(state.saved.has('choice:0') && state.saved.has('choice:3') && state.saved.has('choice:4'));
  assert.ok(!state.saved.has('choice:1'));
  assert.ok(state.saved.has('note:t0') && state.saved.has('note:t1') && state.saved.has('note:temp') === false && state.saved.has('note:t2'));

  // Snapshot rollback restores every live structure.
  restoreStructureAudio(state, before);
  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 0], ['t1', 1], ['temp', 1], ['t2', 4]]);
  assert.deepEqual([...state.choices], [[0, 't0'], [1, 'temp'], [4, 't2']]);
  assert.deepEqual([...state.detachedChoices], [[1, 't1'], [4, 't2']]);
  assert.deepEqual([...state.staleLines].sort((a, b) => a - b), [1, 4]);
  assert.equal(state.notes.get('temp'), 'noteT');
  assert.equal(state.temporary.get('temp'), tempBuffer);
});

test('live move backward remaps all line-keyed live state, not the notes or temporary map', () => {
  const state = liveState();
  applyStructureAudioChange(state, { kind: 'move', index: 4, to: 0 });
  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 1], ['t1', 2], ['temp', 2], ['t2', 0]]);
  assert.deepEqual([...state.choices], [[1, 't0'], [2, 'temp'], [0, 't2']]);
  assert.deepEqual([...state.detachedChoices], [[2, 't1'], [0, 't2']]);
  assert.deepEqual([...state.staleLines].sort((a, b) => a - b), [0, 2]);
  assert.ok(state.notes.has('temp') && state.notes.has('t1'));
  assert.ok(state.temporary.has('temp'));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t0', 1))));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t1', 2))));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t2', 0))));
  assert.ok(state.saved.has('choice:0') && state.saved.has('choice:1') && state.saved.has('choice:2'));
  assert.ok(!state.saved.has('choice:4'));
});

test('live move and persisted move stay consistent for cross-tab validation', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const state = liveState();
  state.takes = [take('t0', 0), take('t1', 1), take('t2', 4)];
  state.choices = new Map([[0, 't0'], [1, 't1'], [4, 't2']]);
  state.saved = new Set(rows.filter(r => r.key.startsWith('take:') || r.key.startsWith('choice:') || r.key.startsWith('note:'))
    .map(r => r.key).concat(['enabled', 'cache-chunk']));
  state.notes = new Map([['t0', 'note0'], ['t1', 'note1'], ['t2', 'note2']]);
  state.detachedChoices = new Map();
  state.staleLines = new Set();
  state.temporary = new Map();

  const plan = planStructureAudioRows(rows, 5, { kind: 'move', index: 1, to: 3 }, owner);
  applyStructureAudioChange(state, { kind: 'move', index: 1, to: 3 });
  validateLiveAudioAgainstRows(state, plan.afterRows, 5);
  assert.throws(() => validateLiveAudioAgainstRows(state, rows, 5), /音声情報がほかの画面で更新/);
});

test('cursor remapping follows line identity for move and clamps out-of-range values', () => {
  assert.equal(remapStructureCursor(0, { kind: 'move', index: 1, to: 3 }, 5), 0);
  assert.equal(remapStructureCursor(1, { kind: 'move', index: 1, to: 3 }, 5), 3);
  assert.equal(remapStructureCursor(2, { kind: 'move', index: 1, to: 3 }, 5), 1);
  assert.equal(remapStructureCursor(3, { kind: 'move', index: 1, to: 3 }, 5), 2);
  assert.equal(remapStructureCursor(4, { kind: 'move', index: 1, to: 3 }, 5), 4);

  assert.equal(remapStructureCursor(0, { kind: 'move', index: 3, to: 1 }, 5), 0);
  assert.equal(remapStructureCursor(1, { kind: 'move', index: 3, to: 1 }, 5), 2);
  assert.equal(remapStructureCursor(2, { kind: 'move', index: 3, to: 1 }, 5), 3);
  assert.equal(remapStructureCursor(3, { kind: 'move', index: 3, to: 1 }, 5), 1);
  assert.equal(remapStructureCursor(2, { kind: 'move', index: 2, to: 2 }, 5), 2);
  assert.equal(remapStructureCursor(9, { kind: 'move', index: 0, to: 2 }, 5), 4);
  assert.equal(remapStructureCursor(-3, { kind: 'move', index: 0, to: 2 }, 5), 0);
});

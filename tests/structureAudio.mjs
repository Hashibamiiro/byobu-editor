import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STRUCTURE_HISTORY_LIMIT,
  applyStructureAudioChange,
  isStructureAudioKey,
  planReplaceStructureRows,
  planStructureAudioRows,
  remapStructureCursor,
  snapshotStructureAudio,
  restoreStructureAudio,
  sameStructureAudioSnapshot,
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
  const t2 = take('t2', 3);
  const temp = take('temp', 1);
  return {
    takes: [t0, t1, temp, t2],
    choices: new Map([[0, 't0'], [1, 'temp'], [3, 't2']]),
    detachedChoices: new Map([[1, 't1'], [3, 't2']]),
    staleLines: new Set([1, 3]),
    notes: new Map([['t0', 'note0'], ['t1', 'note1'], ['temp', 'noteT'], ['t2', 'note2']]),
    saved: new Set([
      'enabled',
      'take:' + JSON.stringify(t0),
      'take:' + JSON.stringify(t1),
      'take:' + JSON.stringify(t2),
      'choice:0', 'choice:1', 'choice:3',
      'note:t0', 'note:t1', 'note:t2',
      'cache-chunk',
    ]),
    temporary: new Map([['temp', new ArrayBuffer(4)]]),
  };
}

const rowsFor = (owner = 'w1') => {
  const t0 = take('t0', 0);
  const t1 = take('t1', 1);
  const t2 = take('t2', 3);
  return [
    {owner, key: 'enabled', data: new ArrayBuffer(0)},
    {owner, key: 'take:' + JSON.stringify(t0), data: new Uint8Array([1, 2, 3]).buffer},
    {owner, key: 'take:' + JSON.stringify(t1), data: new Uint8Array([4, 5]).buffer},
    {owner, key: 'take:' + JSON.stringify(t2), data: new Uint8Array([6]).buffer},
    {owner, key: 'choice:0', data: new TextEncoder().encode('t0').buffer},
    {owner, key: 'choice:1', data: new TextEncoder().encode('t1').buffer},
    {owner, key: 'choice:3', data: new TextEncoder().encode('t2').buffer},
    {owner, key: 'note:t0', data: new TextEncoder().encode('note0').buffer},
    {owner, key: 'note:t1', data: new TextEncoder().encode('note1').buffer},
    {owner, key: 'note:t2', data: new TextEncoder().encode('note2').buffer},
    {owner, key: 'cache-chunk', data: new Uint8Array([9, 9]).buffer},
  ];
};

test('history limit is bounded and disclosed', () => {
  assert.equal(STRUCTURE_HISTORY_LIMIT, 20);
});

test('insert shifts live takes, choices, detached, stale and saved keys but keeps notes/temp', () => {
  const state = liveState();
  applyStructureAudioChange(state, {kind: 'insert', position: 1});
  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 0], ['t1', 2], ['temp', 2], ['t2', 4]]);
  assert.deepEqual([...state.choices], [[0, 't0'], [2, 'temp'], [4, 't2']]);
  assert.deepEqual([...state.detachedChoices], [[2, 't1'], [4, 't2']]);
  assert.deepEqual([...state.staleLines], [2, 4]);
  assert.deepEqual([...state.notes], [['t0', 'note0'], ['t1', 'note1'], ['temp', 'noteT'], ['t2', 'note2']]);
  assert.equal(state.temporary.size, 1);
  assert.ok(state.saved.has('enabled'));
  assert.ok(state.saved.has('cache-chunk'));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t1', 2))));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t2', 4))));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t0', 0))));
  assert.ok(!state.saved.has('take:' + JSON.stringify(take('t1', 1))));
  assert.ok(state.saved.has('choice:0') && state.saved.has('choice:2') && state.saved.has('choice:4'));
  assert.ok(!state.saved.has('choice:1') && !state.saved.has('choice:3'));
  assert.ok(state.saved.has('note:t1') && state.saved.has('note:t2'));
});

test('insert does not shift records on a line before the insertion point', () => {
  const state = liveState();
  applyStructureAudioChange(state, {kind: 'insert', position: 0});
  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 1], ['t1', 2], ['temp', 2], ['t2', 4]]);
  assert.deepEqual([...state.choices], [[1, 't0'], [2, 'temp'], [4, 't2']]);
  assert.ok(state.takes.every(t => t.line >= 1));
});

test('delete removes the deleted line live data, shifts later lines, and snapshot restores exactly', () => {
  const state = liveState();
  const before = snapshotStructureAudio(state);
  applyStructureAudioChange(state, {kind: 'delete', index: 1});
  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 0], ['t2', 2]]);
  assert.deepEqual([...state.choices], [[0, 't0'], [2, 't2']]);
  assert.deepEqual([...state.detachedChoices], [[2, 't2']]);
  assert.deepEqual([...state.staleLines], [2]);
  assert.ok(!state.notes.has('t1') && !state.notes.has('temp') && state.notes.has('t0') && state.notes.has('t2'));
  assert.ok(!state.temporary.has('temp'));
  assert.ok(!state.saved.has('take:' + JSON.stringify(take('t1', 1))));
  assert.ok(!state.saved.has('choice:1') && !state.saved.has('note:t1'));
  assert.ok(state.saved.has('take:' + JSON.stringify(take('t2', 2))) && state.saved.has('choice:2'));
  assert.ok(state.saved.has('enabled') && state.saved.has('cache-chunk'));
  restoreStructureAudio(state, before);
  assert.deepEqual(state.takes.map(t => [t.id, t.line]), [['t0', 0], ['t1', 1], ['temp', 1], ['t2', 3]]);
  assert.deepEqual([...state.choices], [[0, 't0'], [1, 'temp'], [3, 't2']]);
  assert.equal(state.notes.get('temp'), 'noteT');
  assert.ok(state.temporary.has('temp'));
  assert.deepEqual([...state.saved].sort(), [...before.saved].sort());
});

test('live snapshots compare by content, including temporary keys', () => {
  const a = snapshotStructureAudio(liveState());
  const b = snapshotStructureAudio(liveState());
  assert.equal(sameStructureAudioSnapshot(a, b), true);
  restoreStructureAudio({takes: [], choices: new Map(), detachedChoices: new Map(), staleLines: new Set(), notes: new Map(), saved: new Set(), temporary: new Map()}, a);
  b.choices.set(7, 't0');
  assert.equal(sameStructureAudioSnapshot(a, b), false);
  b.choices.delete(7);
  b.temporary.set('x', new ArrayBuffer(1));
  assert.equal(sameStructureAudioSnapshot(a, b), false);
});

test('persisted insert shifts take and choice keys while preserving notes, enabled and cache', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const beforeCopy = rows.map(r => ({owner: r.owner, key: r.key, data: r.data}));
  const plan = planStructureAudioRows(rows, 4, {kind: 'insert', position: 1}, owner);
  assert.deepEqual(rows.map(r => r.key), beforeCopy.map(r => r.key), 'input rows not mutated');
  const byKey = Object.fromEntries(plan.afterRows.map(r => [r.key, r]));
  assert.ok(byKey['enabled']);
  assert.ok(byKey['cache-chunk']);
  assert.ok(byKey['take:' + JSON.stringify(take('t0', 0))]);
  assert.ok(byKey['take:' + JSON.stringify(take('t1', 2))]);
  assert.ok(byKey['take:' + JSON.stringify(take('t2', 4))]);
  assert.ok(!byKey['take:' + JSON.stringify(take('t1', 1))]);
  assert.equal(new TextDecoder().decode(byKey['choice:0'].data), 't0');
  assert.equal(new TextDecoder().decode(byKey['choice:2'].data), 't1');
  assert.equal(new TextDecoder().decode(byKey['choice:4'].data), 't2');
  assert.ok(!byKey['choice:1'] && !byKey['choice:3']);
  assert.equal(new TextDecoder().decode(byKey['note:t1'].data), 'note1');
  assert.equal(new TextDecoder().decode(byKey['note:t2'].data), 'note2');
  assert.equal(structureRowsEqual([byKey['take:' + JSON.stringify(take('t1', 2))]], [{owner, key: 'take:' + JSON.stringify(take('t1', 2)), data: new Uint8Array([4, 5]).buffer}]), true);
  assert.ok(plan.deletes.includes('take:' + JSON.stringify(take('t1', 1))));
  assert.ok(plan.deletes.includes('choice:1'));
  assert.ok(plan.puts.some(r => r.key === 'take:' + JSON.stringify(take('t1', 2))));
});

test('persisted delete removes line takes, choice and notes and shifts later lines down', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const plan = planStructureAudioRows(rows, 4, {kind: 'delete', index: 1}, owner);
  const keys = plan.afterRows.map(r => r.key);
  assert.ok(!keys.some(k => k.includes('"id":"t1"')));
  assert.ok(!keys.includes('choice:1'));
  assert.ok(!keys.includes('note:t1'));
  assert.ok(keys.includes('take:' + JSON.stringify(take('t0', 0))));
  assert.ok(keys.includes('take:' + JSON.stringify(take('t2', 2))));
  assert.ok(keys.includes('choice:0') && keys.includes('choice:2') && !keys.includes('choice:3'));
  assert.ok(keys.includes('note:t0') && keys.includes('note:t2'));
  assert.ok(keys.includes('enabled') && keys.includes('cache-chunk'));
  assert.ok(plan.deletes.includes('take:' + JSON.stringify(take('t1', 1))));
  assert.ok(plan.deletes.includes('note:t1'));
  assert.ok(plan.deletes.includes('choice:1'));
  // delete last line
  const last = planStructureAudioRows(rows, 4, {kind: 'delete', index: 3}, owner);
  assert.ok(!last.afterRows.some(r => r.key.includes('"id":"t2"')));
  assert.ok(!last.afterRows.some(r => r.key === 'choice:3' || r.key === 'note:t2'));
  assert.ok(last.afterRows.some(r => r.key === 'choice:1'));
});

test('deleting an empty line keeps unrelated notes/takes and does not touch cache', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const plan = planStructureAudioRows(rows, 4, {kind: 'delete', index: 2}, owner);
  assert.ok(plan.afterRows.some(r => r.key === 'take:' + JSON.stringify(take('t1', 1))));
  assert.ok(plan.afterRows.some(r => r.key === 'take:' + JSON.stringify(take('t2', 2))));
  assert.ok(plan.afterRows.some(r => r.key === 'cache-chunk'));
});

test('persisted row validation rejects malformed take, choice and note rows', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  assert.equal(isStructureAudioKey('take:x') && isStructureAudioKey('choice:0') && isStructureAudioKey('note:x'), true);
  assert.equal(isStructureAudioKey('enabled') || isStructureAudioKey('cache-chunk'), false);
  validateStructureAudioRows(rows, 4);

  const badTake = structuredClone(rows);
  badTake.find(r => r.key.startsWith('take:')).key = 'take:{bad json';
  assert.throws(() => validateStructureAudioRows(badTake, 4), /テイク情報が不正/);

  const outOfRange = rowsFor(owner).map(r => r.key.startsWith('take:')
    ? {...r, key: 'take:' + JSON.stringify(take('t0', 9))} : r)
    .filter(r => !r.key.startsWith('choice:') && !r.key.startsWith('note:') || r.key.startsWith('choice:0') || r.key.startsWith('note:t0'));
  assert.throws(() => validateStructureAudioRows(outOfRange, 4), /テイク情報が不正/);

  const wrongLine = rowsFor(owner);
  wrongLine.find(r => r.key === 'choice:0').data = new TextEncoder().encode('t1').buffer;
  assert.throws(() => validateStructureAudioRows(wrongLine, 4), /採用情報が不正/);

  const orphanNote = rowsFor(owner).map(r => r.key === 'note:t1' ? {...r, key: 'note:missing'} : r);
  assert.throws(() => validateStructureAudioRows(orphanNote, 4), /テイクメモが不正/);

  assert.throws(() => planStructureAudioRows(rows, 4, {kind: 'insert', position: 9}, owner), /範囲|不正/);
  assert.throws(() => planStructureAudioRows(rows, 4, {kind: 'delete', index: -1}, owner), /範囲|不正/);
});

test('planReplaceStructureRows replaces only structural rows and keeps non-structural rows', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const target = rows.filter(r => r.key !== 'choice:1' && r.key !== 'note:t1' && !r.key.includes('"id":"t1"'));
  const plan = planReplaceStructureRows(rows, target, owner);
  assert.ok(plan.deletes.every(k => isStructureAudioKey(k)));
  assert.ok(!plan.deletes.includes('enabled') && !plan.deletes.includes('cache-chunk'));
  assert.ok(plan.puts.every(r => isStructureAudioKey(r.key)));
  assert.ok(plan.deletes.includes('choice:1'));
});

test('live vs persisted validation detects stale cross-tab changes on takes, choices and notes', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const state = liveState();
  // match live state to persisted rows exactly for this check
  state.takes = [take('t0', 0), take('t1', 1), take('t2', 3)];
  state.choices = new Map([[0, 't0'], [1, 't1'], [3, 't2']]);
  state.saved = new Set(rows.filter(r => isStructureAudioKey(r.key)).map(r => r.key).concat(['enabled', 'cache-chunk']));
  state.notes = new Map([['t0', 'note0'], ['t1', 'note1'], ['t2', 'note2']]);
  state.detachedChoices = new Map();
  state.staleLines = new Set();
  state.temporary = new Map();
  validateLiveAudioAgainstRows(state, rows, 4);

  const changedChoice = rowsFor(owner);
  changedChoice.push({owner, key: 'take:' + JSON.stringify(take('t1b', 1)), data: new Uint8Array([7]).buffer});
  changedChoice.find(r => r.key === 'choice:1').data = new TextEncoder().encode('t1b').buffer;
  assert.throws(() => validateLiveAudioAgainstRows(state, changedChoice, 4), /音声情報がほかの画面で更新/);

  const changedTake = rowsFor(owner).map(r => r.key === 'take:' + JSON.stringify(take('t0', 0))
    ? {...r, key: 'take:' + JSON.stringify(take('t0', 0, {text: 'changed'}))} : r);
  assert.throws(() => validateLiveAudioAgainstRows(state, changedTake, 4), /音声情報がほかの画面で更新/);

  const changedNote = rowsFor(owner).map(r => r.key === 'note:t0'
    ? {...r, data: new TextEncoder().encode('other').buffer} : r);
  assert.throws(() => validateLiveAudioAgainstRows(state, changedNote, 4), /音声情報がほかの画面で更新/);

  const deletedRow = rowsFor(owner).filter(r => r.key !== 'choice:0');
  assert.throws(() => validateLiveAudioAgainstRows(state, deletedRow, 4), /音声情報がほかの画面で更新/);

  const extraRow = [...rowsFor(owner),
    {owner, key: 'take:' + JSON.stringify(take('t2b', 2)), data: new Uint8Array([8]).buffer},
    {owner, key: 'choice:2', data: new TextEncoder().encode('t2b').buffer}];
  assert.throws(() => validateLiveAudioAgainstRows(state, extraRow, 4), /音声情報がほかの画面で更新/);
});

test('persisted baseline allows temporary OFF choices and memos while still detecting true cross-tab edits', () => {
  const owner = 'w1';
  const rows = rowsFor(owner);
  const state = liveState();
  state.takes = [take('t0', 0), take('t1', 1), take('t2', 3)];
  state.choices = new Map([[0, 't0'], [1, 't1'], [3, 't2']]);
  state.notes = new Map([['t0', 'note0'], ['t1', 'note1'], ['t2', 'note2']]);
  state.saved = new Set(rows.filter(r => isStructureAudioKey(r.key)).map(r => r.key).concat(['enabled', 'cache-chunk']));
  state.detachedChoices = new Map();
  state.staleLines = new Set();
  state.temporary = new Map();
  // Persisted baseline matches the DB rows at open time.
  state.persistedChoices = new Map([[0, 't0'], [1, 't1'], [3, 't2']]);
  state.persistedNotes = new Map([['t0', 'note0'], ['t1', 'note1'], ['t2', 'note2']]);

  // OFF temporary edits change only live memory; the DB and baseline still agree.
  state.choices.set(1, 'temp-choice');
  state.choices.delete(3);
  state.notes.set('t0', 'temporary memo');
  state.notes.set('temp', 'temp take memo');
  validateLiveAudioAgainstRows(state, rows, 4);

  // A real other-tab change to the persisted choice value is still a conflict,
  // even when live memory happens to look the same.
  const changedChoice = rowsFor(owner);
  const otherTake = take('t1-other', 1);
  changedChoice.push({owner, key: 'take:' + JSON.stringify(otherTake), data: new Uint8Array([7]).buffer});
  changedChoice.find(r => r.key === 'choice:1').data = new TextEncoder().encode('t1-other').buffer;
  assert.throws(() => validateLiveAudioAgainstRows(state, changedChoice, 4), /音声情報がほかの画面で更新/);
  state.choices.set(1, 't1-other');
  assert.throws(() => validateLiveAudioAgainstRows(state, changedChoice, 4), /音声情報がほかの画面で更新/);

  // A real other-tab memo change is also retained as a conflict.
  const changedNote = rowsFor(owner).map(r => r.key === 'note:t0'
    ? {...r, data: new TextEncoder().encode('other-tab').buffer} : r);
  assert.throws(() => validateLiveAudioAgainstRows(state, changedNote, 4), /音声情報がほかの画面で更新/);
});

test('persisted baseline shifts with structure edits and snapshots', () => {
  const state = {
    takes: [take('t0', 0), take('t1', 1), take('t2', 3)],
    choices: new Map([[0, 't0'], [1, 't1'], [3, 't2']]),
    detachedChoices: new Map(),
    staleLines: new Set(),
    notes: new Map([['t0', 'n0'], ['t1', 'n1'], ['t2', 'n2']]),
    saved: new Set(['choice:0', 'choice:1', 'choice:3', 'note:t0', 'note:t1', 'note:t2']),
    temporary: new Map(),
    persistedChoices: new Map([[0, 't0'], [1, 't1'], [3, 't2']]),
    persistedNotes: new Map([['t0', 'n0'], ['t1', 'n1'], ['t2', 'n2']]),
  };
  const snapshot = snapshotStructureAudio(state);
  const mapEntries = map => [...map.entries()].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
  applyStructureAudioChange(state, {kind: 'insert', position: 1});
  assert.deepEqual(mapEntries(state.persistedChoices), [[0, 't0'], [2, 't1'], [4, 't2']]);
  applyStructureAudioChange(state, {kind: 'move', index: 2, to: 0});
  assert.deepEqual(mapEntries(state.persistedChoices), [[0, 't1'], [1, 't0'], [4, 't2']]);
  applyStructureAudioChange(state, {kind: 'delete', index: 0});
  assert.deepEqual(mapEntries(state.persistedChoices), [[0, 't0'], [3, 't2']]);
  assert.deepEqual(mapEntries(state.persistedNotes), [['t0', 'n0'], ['t2', 'n2']]);
  assert.equal(sameStructureAudioSnapshot(snapshot, snapshotStructureAudio(state)), false);
  restoreStructureAudio(state, snapshot);
  assert.deepEqual(mapEntries(state.persistedChoices), [[0, 't0'], [1, 't1'], [3, 't2']]);
  assert.deepEqual(mapEntries(state.persistedNotes), [['t0', 'n0'], ['t1', 'n1'], ['t2', 'n2']]);
});

test('structure rows equality compares data bytes as well as keys', () => {
  const a = rowsFor().filter(r => isStructureAudioKey(r.key));
  const b = a.map(r => ({...r, data: r.data}));
  assert.equal(structureRowsEqual(a, b), true);
  b[0] = {...b[0], data: new Uint8Array([9, 9, 9]).buffer};
  assert.equal(structureRowsEqual(a, b), false);
  assert.equal(structureRowsEqual(a, a.slice(1)), false);
});

test('cursor remapping shifts insert, decrements delete and clamps at the new last line', () => {
  assert.equal(remapStructureCursor(0, {kind: 'insert', position: 1}, 5), 0);
  assert.equal(remapStructureCursor(1, {kind: 'insert', position: 1}, 5), 2);
  assert.equal(remapStructureCursor(3, {kind: 'insert', position: 1}, 5), 4);
  assert.equal(remapStructureCursor(0, {kind: 'delete', index: 1}, 3), 0);
  assert.equal(remapStructureCursor(1, {kind: 'delete', index: 1}, 3), 1);
  assert.equal(remapStructureCursor(3, {kind: 'delete', index: 1}, 3), 2);
  assert.equal(remapStructureCursor(3, {kind: 'delete', index: 3}, 3), 2);
  assert.equal(remapStructureCursor(2, {kind: 'delete', index: 0}, 3), 1);
});

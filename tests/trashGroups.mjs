import test from 'node:test';
import assert from 'node:assert/strict';
import { groupTrashRows } from '../src/core/trashGroups.ts';

const row = (id, over = {}) => ({ id, name: id, created: 100, reason: 'replace', ...over });

test('ungrouped trash rows stay individual in their original order', () => {
  const rows = [row('a', {created: 3}), row('b', {created: 2}), row('c', {created: 1})];
  const buckets = groupTrashRows(rows);
  assert.equal(buckets.length, 3);
  assert.deepEqual(buckets.map(b => b.rows.map(r => r.id)), [['a'], ['b'], ['c']]);
  assert.ok(buckets.every(b => b.groupId === '' && b.groupSize === 1));
});

test('rows sharing a groupId form one bucket ordered by groupIndex with declared size', () => {
  const rows = [
    row('c', {groupId: 'g1', groupSize: 3, groupIndex: 2, created: 10}),
    row('x', {created: 9}),
    row('a', {groupId: 'g1', groupSize: 3, groupIndex: 0, created: 12}),
    row('b', {groupId: 'g1', groupSize: 3, groupIndex: 1, created: 11}),
    row('y', {groupId: 'g2', groupSize: 2, groupIndex: 1, created: 8}),
    row('z', {groupId: 'g2', groupSize: 2, groupIndex: 0, created: 8}),
  ];
  const buckets = groupTrashRows(rows);
  assert.equal(buckets.length, 3);
  assert.equal(buckets[0].groupId, 'g1');
  assert.equal(buckets[0].groupSize, 3);
  assert.deepEqual(buckets[0].rows.map(r => r.id), ['a', 'b', 'c']);
  assert.equal(buckets[1].groupId, '');
  assert.deepEqual(buckets[1].rows.map(r => r.id), ['x']);
  assert.equal(buckets[2].groupId, 'g2');
  assert.deepEqual(buckets[2].rows.map(r => r.id), ['z', 'y']);
});

test('partial groups still render with actual remaining rows and safe declared size', () => {
  const rows = [
    row('a', {groupId: 'g1', groupSize: 3, groupIndex: 2}),
    row('b', {groupId: 'g1', groupSize: 3, groupIndex: undefined}),
    row('c', {groupId: 'g3', groupSize: 0, groupIndex: 0}),
    row('d', {groupId: 'g4'}),
  ];
  const buckets = groupTrashRows(rows);
  const g1 = buckets.find(b => b.groupId === 'g1');
  assert.deepEqual(g1.rows.map(r => r.id), ['a', 'b']);
  assert.equal(g1.groupSize, 3);
  assert.equal(g1.remaining, 2);
  const g3 = buckets.find(b => b.groupId === 'g3');
  assert.equal(g3.groupSize, 1, 'declared 0 is clamped to actual rows');
  assert.equal(g3.remaining, 1);
  const g4 = buckets.find(b => b.groupId === 'g4');
  assert.equal(g4.groupSize, 1);
  assert.equal(g4.remaining, 1);
});

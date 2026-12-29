import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planLineTrashArchive,
  planLineTrashRestore,
  suggestDeletedLineIndex,
} from '../src/core/lineTrash.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { planStructureAudioRows, validateStructureAudioRows } from '../src/core/structureAudio.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const fixture = () => ({
  cast: {
    narrator: { name: '語り', slot: 0, voice: 'vn' },
    a: { name: 'A', slot: 1, voice: 'va', expressions: { normal: 'a_normal', smile: 'a_smile' } },
    b: { name: 'B', slot: 2, voice: 'vb', expressions: { normal: 'b_normal' } },
  },
  initialCast: ['a', 'b'],
  lines: [
    { lineId: 'l0', speaker: 'narrator', text: 'zero', audioParts: ['embedded0'] },
    {
      lineId: 'l1', speaker: 'a', text: 'one', audioParts: ['embedded1'],
      enter: ['b'], reaction: { b: 'normal' },
      art: { asset: 'cg1', endLine: 3, enter: 'fade' },
      voiceReview: { originalText: 'one', status: 'keep', reviewedText: 'one' },
    },
    { lineId: 'l2', speaker: 'b', text: 'two' },
    { lineId: 'l3', speaker: 'a', text: 'three' },
    { lineId: 'l4', speaker: 'b', text: 'four' },
  ],
  book: {
    base: { zoom: 100 },
    scenes: { 1: { zoom: 110 } },
    lines: { 1: { zoom: 130 } },
  },
  sounds: [
    { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 4, volume: 20, loop: true, enabled: true },
    { id: 'se1', kind: 'se', asset: 'bell', start: 2, end: 2, volume: 30, loop: false, enabled: true },
  ],
});

const take = (id, line, extra = {}) => ({
  id, line, voice: 'va', text: 't-' + id, seed: 1, seconds: 0.5, createdAt: 100, ...extra,
});

const rowsFor = (owner = 'w1') => {
  const t1 = take('t1', 1);
  const t2 = take('t2', 1);
  const t0 = take('t0', 0);
  return [
    { owner, key: 'enabled', data: new ArrayBuffer(0) },
    { owner, key: 'take:' + JSON.stringify(t0), data: new Uint8Array([9]).buffer },
    { owner, key: 'take:' + JSON.stringify(t1), data: new Uint8Array([1, 2, 3]).buffer },
    { owner, key: 'take:' + JSON.stringify(t2), data: new Uint8Array([4, 5]).buffer },
    { owner, key: 'choice:0', data: encoder.encode('t0').buffer },
    { owner, key: 'choice:1', data: encoder.encode('t1').buffer },
    { owner, key: 'note:t0', data: encoder.encode('memo0').buffer },
    { owner, key: 'note:t1', data: encoder.encode('memo1').buffer },
    { owner, key: 'note:t2', data: encoder.encode('memo2').buffer },
    { owner, key: 'cache-chunk', data: new Uint8Array([8, 8]).buffer },
  ];
};

const bytes = (buf) => [...new Uint8Array(buf)];

test('archive plan captures full line, adjacent IDs, persisted takes/memos only and clones bytes', () => {
  const script = fixture();
  const rows = rowsFor();
  const beforeScript = structuredClone(script);
  const beforeKeys = rows.map((r) => r.key);
  const plan = planLineTrashArchive('w1', script, 1, rows);
  assert.deepEqual(script, beforeScript, 'script is not mutated');
  assert.deepEqual(rows.map((r) => r.key), beforeKeys, 'rows are not mutated');
  assert.equal(plan.metadata.index, 1);
  assert.equal(plan.metadata.speaker, 'a');
  assert.equal(plan.metadata.text, 'one');
  assert.equal(plan.metadata.lineId, 'l1');
  assert.equal(plan.metadata.prevLineId, 'l0');
  assert.equal(plan.metadata.nextLineId, 'l2');
  assert.equal(plan.metadata.takeCount, 2);
  assert.equal(plan.metadata.memoCount, 2);
  assert.deepEqual(plan.metadata.line, beforeScript.lines[1]);

  const keys = plan.audioRows.map((r) => r.key).sort();
  assert.deepEqual(keys, [
    'choice:1',
    'note:t1',
    'note:t2',
    'take:' + JSON.stringify(take('t1', 1)),
    'take:' + JSON.stringify(take('t2', 1)),
  ].sort());
  const byKey = Object.fromEntries(plan.audioRows.map((r) => [r.key, r]));
  assert.deepEqual(bytes(byKey['take:' + JSON.stringify(take('t1', 1))].data), [1, 2, 3]);
  assert.deepEqual(bytes(byKey['take:' + JSON.stringify(take('t2', 1))].data), [4, 5]);
  assert.equal(decoder.decode(byKey['choice:1'].data), 't1');
  assert.equal(decoder.decode(byKey['note:t1'].data), 'memo1');
  assert.equal(decoder.decode(byKey['note:t2'].data), 'memo2');
  assert.ok(!plan.audioRows.some((r) => r.key === 'enabled' || r.key === 'cache-chunk'), 'ephemeral/nonstructural rows excluded');
  assert.ok(!plan.audioRows.some((r) => r.key.startsWith('choice:0') || r.key.includes('"id":"t0"')));
  // Embedded audio stays a reference on the archived line; its bytes are never copied or read.
  assert.deepEqual(plan.metadata.line.audioParts, ['embedded1']);
  assert.ok(!plan.audioRows.some((r) => r.key.includes('embedded')));
  // Each archived buffer is an independent copy.
  const source = rows.find((r) => r.key === 'take:' + JSON.stringify(take('t1', 1)));
  source.data = new Uint8Array([9, 9, 9]).buffer;
  assert.deepEqual(bytes(byKey['take:' + JSON.stringify(take('t1', 1))].data), [1, 2, 3]);
});

test('suggested insertion index follows adjacent line IDs and is omitted when neither exists', () => {
  const script = fixture();
  const after = planStructure(script, 1, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { se1: 'drop' } });
  assert.equal(suggestDeletedLineIndex({ index: 1, prevLineId: 'l0', nextLineId: 'l2' }, after), 1);
  assert.equal(suggestDeletedLineIndex({ index: 1, prevLineId: 'l0', nextLineId: 'missing' }, after), 1);
  assert.equal(suggestDeletedLineIndex({ index: 1, prevLineId: 'missing', nextLineId: 'l2' }, after), 1);
  assert.equal(suggestDeletedLineIndex({ index: 1, prevLineId: 'l0' }, after), 1, 'insertion is after prev');
  const firstDeleted = planStructure(script, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { bgm: 'drop' } });
  assert.equal(suggestDeletedLineIndex({ index: 0, nextLineId: 'l1' }, firstDeleted), 0);
  assert.equal(suggestDeletedLineIndex({ index: 1, prevLineId: 'missing', nextLineId: 'missing' }, after), undefined);
  assert.equal(suggestDeletedLineIndex({ index: 1, prevLineId: 'l0' }, null), undefined);
  // Deleted last line can only be suggested after the previous line.
  const tail = fixture();
  const tailDeleted = planStructure(tail, 4, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} });
  assert.equal(suggestDeletedLineIndex({ index: 4, prevLineId: 'l3', nextLineId: undefined }, tailDeleted), 4);
});

test('restore plan inserts the full archived line, shifts audio, and restores takes/choice/notes', () => {
  const owner = 'w1';
  const script = fixture();
  const rows = rowsFor(owner);
  const archive = planLineTrashArchive(owner, script, 1, rows);
  const metadata = { id: 'trash1', owner, created: 1, ...archive.metadata };
  const deleted = planStructure(script, 1, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop',
    sounds: { se1: 'drop' },
  });
  const deleteRows = planStructureAudioRows(rows, 5, { kind: 'delete', index: 1 }, owner).afterRows;

  const restored = planLineTrashRestore(owner, metadata, archive.audioRows, deleted, 1, deleteRows, () => 'fixed');
  assert.equal(restored.script.lines.length, 5);
  assert.equal(restored.script.lines[1].speaker, 'a');
  assert.equal(restored.script.lines[1].text, 'one');
  assert.equal(restored.script.lines[1].lineId, 'l1');
  assert.deepEqual(restored.script.lines[1].audioParts, ['embedded1']);
  assert.deepEqual(restored.script.lines[1].reaction, { b: 'normal' });
  assert.deepEqual(restored.script.lines[1].art, { asset: 'cg1', endLine: 3, enter: 'fade' });
  assert.deepEqual(restored.script.book.lines, {});
  assert.equal(restored.script.sounds.find((t) => t.id === 'bgm').end, 4);
  // Existing audio rows are not mutated.
  assert.equal(deleteRows.length, rows.length - 5);

  const parsed = validateStructureAudioRows(restored.audioRows, 5);
  assert.deepEqual([...parsed.takes.values()].map((t) => [t.id, t.line]).sort(), [['t0', 0], ['t1', 1], ['t2', 1]]);
  assert.equal(parsed.choices.get(1), 't1');
  assert.equal(parsed.notes.get('t1'), 'memo1');
  assert.equal(parsed.notes.get('t2'), 'memo2');
  const restoredRows = Object.fromEntries(restored.audioRows.map((r) => [r.key, r]));
  assert.deepEqual(bytes(restoredRows['take:' + JSON.stringify(take('t1', 1))].data), [1, 2, 3]);
  assert.ok(restoredRows.enabled && restoredRows['cache-chunk']);
});

test('restore plan supports a different insertion slot including zero and end', () => {
  const owner = 'w1';
  const script = fixture();
  const rows = rowsFor(owner);
  const archive = planLineTrashArchive(owner, script, 1, rows);
  const metadata = { id: 'trash1', owner, created: 1, ...archive.metadata };
  const deleted = planStructure(script, 1, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop',
    sounds: { se1: 'drop' },
  });
  const deleteRows = planStructureAudioRows(rows, 5, { kind: 'delete', index: 1 }, owner).afterRows;

  const atZero = planLineTrashRestore(owner, metadata, archive.audioRows, deleted, 0, deleteRows, () => 'fixed');
  assert.equal(atZero.script.lines[0].lineId, 'l1');
  assert.equal(atZero.script.lines[1].lineId, 'l0');
  const p0 = validateStructureAudioRows(atZero.audioRows, 5);
  assert.deepEqual([...p0.takes.values()].map((t) => [t.id, t.line]).sort(), [['t0', 1], ['t1', 0], ['t2', 0]]);
  assert.equal(p0.choices.get(0), 't1');
  assert.equal(p0.choices.get(1), 't0');

  const atEnd = planLineTrashRestore(owner, metadata, archive.audioRows, deleted, 4, deleteRows, () => 'fixed');
  assert.equal(atEnd.script.lines[4].lineId, 'l1');
  assert.equal(atEnd.script.lines[4].art.endLine, 5, 'CG span clamps to the new line count');
  const pEnd = validateStructureAudioRows(atEnd.audioRows, 5);
  assert.deepEqual([...pEnd.takes.values()].map((t) => [t.id, t.line]).sort(), [['t0', 0], ['t1', 4], ['t2', 4]]);
  assert.equal(pEnd.choices.get(4), 't1');
});

test('restore is collision safe for line IDs and take IDs (choice and memo follow the renamed take)', () => {
  const owner = 'w1';
  const script = fixture();
  const rows = rowsFor(owner);
  const archive = planLineTrashArchive(owner, script, 1, rows);
  const metadata = { id: 'trash1', owner, created: 1, ...archive.metadata };
  const deleted = planStructure(script, 1, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop',
    sounds: { se1: 'drop' },
  });
  // Another line now owns the archived line ID, and an existing take uses t1 on line 0.
  deleted.lines[0].lineId = 'l1';
  const existingTake = take('t1', 0);
  const collisionRows = [
    { owner, key: 'take:' + JSON.stringify(existingTake), data: new Uint8Array([7]).buffer },
    { owner, key: 'choice:0', data: encoder.encode('t1').buffer },
    { owner, key: 'note:t1', data: encoder.encode('existing memo').buffer },
  ];
  let n = 0;
  const restored = planLineTrashRestore(owner, metadata, archive.audioRows, deleted, 2, collisionRows, () => `new${++n}`);
  const ids = restored.script.lines.map((l) => l.lineId);
  assert.equal(new Set(ids).size, ids.length, 'line IDs stay unique');
  assert.notEqual(restored.script.lines[2].lineId, 'l1');
  assert.equal(restored.script.lines[2].lineId, 'line-new1');

  const parsed = validateStructureAudioRows(restored.audioRows, 5);
  assert.equal(parsed.takes.get('t1').line, 0, 'existing take untouched');
  const restoredTakes = [...parsed.takes.values()].filter((t) => t.line === 2);
  assert.equal(restoredTakes.length, 2);
  const renamed = restoredTakes.find((t) => t.text === 't-t1');
  assert.ok(renamed && renamed.id !== 't1');
  const unchanged = restoredTakes.find((t) => t.text === 't-t2');
  assert.equal(unchanged.id, 't2');
  assert.equal(parsed.choices.get(2), renamed.id);
  assert.equal(parsed.notes.get(renamed.id), 'memo1');
  assert.equal(parsed.notes.get('t1'), 'existing memo');
  const byKey = Object.fromEntries(restored.audioRows.map((r) => [r.key, r]));
  assert.deepEqual(bytes(byKey['take:' + JSON.stringify(renamed)].data), [1, 2, 3]);
});

test('restore never steals transferred cast/CG effects from the following line', () => {
  const owner = 'w1';
  const script = fixture();
  const archive = planLineTrashArchive(owner, script, 1, []);
  const metadata = { id: 'trash1', owner, created: 1, ...archive.metadata };
  const deleted = planStructure(script, 1, {
    kind: 'delete', cast: 'next', cg: 'next', scene: 'next', direction: 'next',
    sounds: { se1: 'next' },
  });
  const moved = deleted.lines[1];
  assert.deepEqual(moved.enter, ['b']);
  assert.equal(moved.art.asset, 'cg1');
  const restored = planLineTrashRestore(owner, metadata, [], deleted, 1, [], () => 'fixed');
  assert.equal(restored.script.lines.length, 5);
  // The next line keeps its transferred effects untouched.
  assert.deepEqual(restored.script.lines[2].enter, ['b']);
  assert.equal(restored.script.lines[2].art.asset, 'cg1');
  assert.deepEqual(restored.script.book.lines, { 2: { zoom: 130 } });
  assert.deepEqual(restored.script.book.scenes, { 2: { zoom: 110 } });
  assert.equal(restored.script.sounds.find((t) => t.id === 'se1').start, 3);
  // The restored line does not duplicate the effects already transferred to the next line.
  assert.equal(restored.script.lines[1].enter, undefined);
  assert.equal(restored.script.lines[1].art, undefined);
});

test('restore rejects missing/corrupt trash data before planning and validates range', () => {
  const owner = 'w1';
  const script = fixture();
  const archive = planLineTrashArchive(owner, script, 1, rowsFor(owner));
  const metadata = { id: 'trash1', owner, created: 1, ...archive.metadata };
  assert.throws(() => planLineTrashRestore(owner, metadata, archive.audioRows, script, 9, rowsFor(owner)), /挿入位置|行番号|範囲/);
  assert.throws(
    () => planLineTrashRestore(owner, metadata, [{ owner, key: 'note:ghost', data: encoder.encode('x').buffer }], script, 0, rowsFor(owner)),
    /音声情報|不正/,
  );
  assert.throws(() => planLineTrashArchive(owner, script, 99, rowsFor(owner)), /行番号/);
  assert.throws(() => planLineTrashArchive(owner, null, 0, []), /台本/);
});

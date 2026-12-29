import test from 'node:test';
import assert from 'node:assert/strict';
import {
  moveFinalIndex,
  moveSelectionForFinal,
  defaultMoveFinal,
  movePreview,
  moveTargetOptions,
  defaultMoveSelection,
} from '../src/components/LeftPane/moveModel.ts';

const CAST = {
  narrator: {name: '地の文'},
  rubi: {name: 'ルビー'},
  onyx: {name: 'オニキス'},
};

function baseScript() {
  return {
    cast: CAST,
    lines: [
      {lineId: 'l0', speaker: 'narrator', text: 'zero'},
      {lineId: 'l1', speaker: 'onyx', text: 'one', enter: ['onyx'], art: {asset: 'evening', endLine: 3}},
      {lineId: 'l2', speaker: 'rubi', text: 'two'},
      {lineId: 'l3', speaker: 'onyx', text: 'three'},
    ],
    book: {
      base: {},
      scenes: {1: {changes: {}}},
      lines: {1: {changes: {}}},
    },
    sounds: [
      {id: 'bgm', kind: 'bgm', asset: 'theme', start: 1, end: 4, volume: 20, loop: true, enabled: true},
      {id: 'se1', kind: 'se', asset: 'bell', start: 2, end: 2, volume: 30, loop: false, enabled: true},
    ],
  };
}

test('destination before/after maps to a final zero-based index', () => {
  // Moving line 0 after line 2 => final index 2.
  assert.equal(moveFinalIndex(0, 2, 'after'), 2);
  // Moving line 0 before line 2 => final index 1.
  assert.equal(moveFinalIndex(0, 2, 'before'), 1);
  // Moving line 3 before line 1 => final index 1.
  assert.equal(moveFinalIndex(3, 1, 'before'), 1);
  // Moving line 3 after line 1 => final index 2.
  assert.equal(moveFinalIndex(3, 1, 'after'), 2);
  // Neighbours: up one is "before previous", down one is "after next".
  assert.equal(moveFinalIndex(2, 1, 'before'), 1);
  assert.equal(moveFinalIndex(2, 3, 'after'), 3);
  // Same slot as source.
  assert.equal(moveFinalIndex(2, 2, 'before'), 2);
  assert.equal(moveFinalIndex(2, 2, 'after'), 2);
});

test('move selection round-trips every valid final index', () => {
  for (let count = 2; count <= 6; count += 1) {
    for (let index = 0; index < count; index += 1) {
      for (let to = 0; to < count; to += 1) {
        if (to === index) continue;
        const sel = moveSelectionForFinal(index, to);
        assert.equal(moveFinalIndex(index, sel.target, sel.position), to, JSON.stringify({index, to, sel}));
        assert.ok(sel.target >= 0 && sel.target < count);
      }
    }
  }
});

test('default move is one line down, or one line up for the last line; single line has none', () => {
  assert.equal(defaultMoveFinal(0, 4), 1);
  assert.equal(defaultMoveFinal(1, 4), 2);
  assert.equal(defaultMoveFinal(3, 4), 2);
  assert.equal(defaultMoveFinal(0, 1), 0);
  const sel = defaultMoveSelection(1, 4);
  assert.equal(moveFinalIndex(1, sel.target, sel.position), 2);
  const last = defaultMoveSelection(3, 4);
  assert.equal(moveFinalIndex(3, last.target, last.position), 2);
});

test('target options list every line with speaker and snippet, marking the source', () => {
  const script = baseScript();
  const options = moveTargetOptions(script, 1);
  assert.equal(options.length, 4);
  assert.deepEqual(options.map(o => o.value), [0, 1, 2, 3]);
  assert.match(options[1].label, /現在の行/);
  assert.match(options[2].label, /ルビー/);
  assert.match(options[2].label, /two/);
  assert.ok(!options[2].label.includes('現在の行'));
  const long = baseScript();
  long.lines[2].text = 'あ'.repeat(60);
  assert.ok(moveTargetOptions(long, 0)[2].label.length < 60);
});

test('preview reports valid move with impact strings and no mutation', () => {
  const script = baseScript();
  const before = structuredClone(script);
  const sel = {target: 2, position: 'after'};
  const preview = movePreview(script, 0, sel);
  assert.deepEqual(script, before, 'must not mutate input');
  assert.equal(preview.to, 2);
  assert.equal(preview.valid, true, preview.error);
  assert.equal(preview.error, '');
  assert.ok(Array.isArray(preview.impacts) && preview.impacts.length > 0, JSON.stringify(preview.impacts));
  assert.ok(preview.impacts.every(s => typeof s === 'string' && s.length > 0));
  assert.equal(preview.next?.lines?.length, 4);
  assert.equal(preview.next.lines[2].lineId, 'l0');
  assert.equal(preview.next.lines[0].lineId, 'l1');
  assert.equal(preview.next.lines[1].lineId, 'l2');
});

test('preview rejects same position, missing target and out of range', () => {
  const script = baseScript();
  const same = movePreview(script, 1, {target: 1, position: 'after'});
  assert.equal(same.valid, false);
  assert.equal(same.next, null);
  assert.match(same.error, /同じ位置/);
  const bad = movePreview(script, 1, {target: 9, position: 'after'});
  assert.equal(bad.valid, false);
  assert.match(bad.error, /移動先/);
  const nan = movePreview(script, 1, {target: Number.NaN, position: 'before'});
  assert.equal(nan.valid, false);
  assert.ok(nan.error.length > 0);
  const single = movePreview({cast: CAST, lines: [{speaker: 'narrator', text: 'only'}]}, 0, {target: 0, position: 'before'});
  assert.equal(single.valid, false);
  assert.match(single.error, /同じ位置/);
});

test('preview surfaces planner rejection without throwing', () => {
  const script = baseScript();
  // Overlapping CG after a move must be rejected by planStructure, not crash the dialog.
  script.lines[0].art = {asset: 'other', endLine: 1};
  script.lines[2].art = {asset: 'tail', endLine: 4};
  // Moving line 0 past line 2 would reorder CG start lines; either valid remap or explicit error.
  const preview = movePreview(script, 0, {target: 3, position: 'after'});
  assert.equal(typeof preview.error, 'string');
  if (!preview.valid) {
    assert.equal(preview.next, null);
    assert.ok(preview.error.length > 0);
  }
});

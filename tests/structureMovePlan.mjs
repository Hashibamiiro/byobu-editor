import test from 'node:test';
import assert from 'node:assert/strict';
import { planStructure, moveImpact } from '../src/core/structurePlan.ts';

const actor = (name, slot, extra = {}) => ({
  name,
  slot,
  voice: `v${slot}`,
  expressions: { normal: name.toLowerCase(), happy: `${name.toLowerCase()}_happy`, annoyed: `${name.toLowerCase()}_annoyed` },
  ...extra,
});
const narrator = { name: '語り', slot: 0, voice: 'vn' };

function moveFixture() {
  return {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2), c: actor('C', 3) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: 'zero', art: { asset: 'cg0', endLine: 3, enter: 'fade' } },
      { lineId: 'l1', speaker: 'a', text: 'one' },
      { lineId: 'l2', speaker: 'b', text: 'two', exit: ['a'] },
      { lineId: 'l3', speaker: 'a', text: 'three' },
      { lineId: 'l4', speaker: 'b', text: 'four', enter: ['c'], reaction: { a: 'happy' }, custom: { keep: true } },
      { lineId: 'l5', speaker: 'narrator', text: 'five' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 4: { zoom: 120 } },
      lines: { 1: { zoom: 130 }, 4: { zoom: 140 } },
      presets: [{ name: 'p', value: { zoom: 150 } }],
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 6, volume: 20, loop: true, enabled: true },
      { id: 'se', kind: 'se', asset: 'se1', start: 5, end: 6, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'se2', kind: 'se', asset: 'se2', start: 2, end: 3, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
}

test('move uses the final zero-based destination and remaps lines, book, CG and sound references by identity', () => {
  const script = moveFixture();
  const before = structuredClone(script);
  const out = planStructure(script, 4, { kind: 'move', to: 1 });
  assert.deepEqual(script, before, 'input must not be mutated');

  // Old line 4 lands at index 1; old lines 1..3 shift down by one.
  assert.deepEqual(out.lines.map(l => l.lineId), ['l0', 'l4', 'l1', 'l2', 'l3', 'l5']);
  assert.deepEqual(out.lines[1].reaction, { a: 'happy' });
  assert.deepEqual(out.lines[1].enter, ['c']);
  assert.deepEqual(out.lines[1].custom, { keep: true });
  assert.deepEqual(out.lines[3].exit, ['a']);

  // CG start line stays line 1; its end anchor was old line 3 (index 2) -> new line 4.
  assert.equal(out.lines[0].art.asset, 'cg0');
  assert.equal(out.lines[0].art.endLine, 4);
  assert.equal(out.lines[0].art.enter, 'fade');

  // Book keys follow their line identities (zero-based keys).
  assert.deepEqual(Object.keys(out.book.scenes).map(Number).sort((a, b) => a - b), [0, 1]);
  assert.deepEqual(out.book.scenes[0], { zoom: 110 });
  assert.deepEqual(out.book.scenes[1], { zoom: 120 });
  assert.deepEqual(Object.keys(out.book.lines).map(Number).sort((a, b) => a - b), [1, 2]);
  assert.deepEqual(out.book.lines[1], { zoom: 140 });
  assert.deepEqual(out.book.lines[2], { zoom: 130 });
  assert.deepEqual(out.book.presets, script.book.presets);

  // Sound endpoints are one-based inclusive and follow their anchor lines.
  const byId = Object.fromEntries(out.sounds.map(t => [t.id, t]));
  assert.equal(byId.bgm.start, 1);
  assert.equal(byId.bgm.end, 6);
  assert.equal(byId.se.start, 2);
  assert.equal(byId.se.end, 6);
  assert.equal(byId.se2.start, 3);
  assert.equal(byId.se2.end, 4);
  assert.equal(byId.se2.timing, 'start');
});

test('move backward remaps endpoints and leaves untouched lines in order', () => {
  const script = moveFixture();
  const out = planStructure(script, 1, { kind: 'move', to: 0 });
  assert.deepEqual(out.lines.map(l => l.lineId), ['l1', 'l0', 'l2', 'l3', 'l4', 'l5']);
  // CG moved with l0 to line 2; old end anchor l2 remains line 3.
  assert.equal(out.lines[1].art.asset, 'cg0');
  assert.equal(out.lines[1].art.endLine, 3);
  assert.deepEqual(out.book.scenes, { 1: { zoom: 110 }, 4: { zoom: 120 } });
  assert.deepEqual(out.book.lines, { 0: { zoom: 130 }, 4: { zoom: 140 } });
  const byId = Object.fromEntries(out.sounds.map(t => [t.id, t]));
  assert.equal(byId.se2.start, 1);
  assert.equal(byId.se2.end, 3);
  assert.equal(byId.se.start, 5);
  assert.equal(byId.se.end, 6);
});

test('move keeps legacy single-line CG single-line and adds line IDs to legacy scripts', () => {
  const legacy = {
    cast: { a: actor('A', 1) },
    lines: [
      { speaker: 'a', text: 'zero' },
      { speaker: 'a', text: 'one', art: { asset: 'old' }, custom: 'keep' },
      { speaker: 'a', text: 'two' },
    ],
  };
  const copy = structuredClone(legacy);
  const out = planStructure(legacy, 1, { kind: 'move', to: 2 });
  assert.deepEqual(legacy, copy, 'input unchanged');
  assert.deepEqual(out.lines.map(l => l.text), ['zero', 'two', 'one']);
  assert.ok(out.lines.every(l => typeof l.lineId === 'string' && l.lineId.length > 0));
  assert.equal(new Set(out.lines.map(l => l.lineId)).size, 3);
  assert.deepEqual(out.lines[2].art, { asset: 'old' });
  assert.equal(out.lines[2].custom, 'keep');
});

test('move to the same index is a valid no-op and still validates', () => {
  const script = moveFixture();
  const before = structuredClone(script);
  const out = planStructure(script, 2, { kind: 'move', to: 2 });
  assert.deepEqual(script, before);
  assert.notEqual(out, script);
  assert.deepEqual(out.lines.map(l => l.lineId), ['l0', 'l1', 'l2', 'l3', 'l4', 'l5']);
  assert.equal(out.lines[0].art.endLine, 3);
  assert.deepEqual(moveImpact(script, 2, 2), []);
});

test('move rejects invalid destination and malformed operations without mutating input', () => {
  const script = moveFixture();
  const before = structuredClone(script);
  assert.throws(() => planStructure(script, 0, { kind: 'move' }), /移動|行番号|不正/);
  assert.throws(() => planStructure(script, 0, { kind: 'move', to: -1 }), /移動|行番号|範囲|不正/);
  assert.throws(() => planStructure(script, 0, { kind: 'move', to: 6 }), /移動|行番号|範囲|不正/);
  assert.throws(() => planStructure(script, 0, { kind: 'move', to: 1.5 }), /移動|行番号|範囲|不正/);
  assert.throws(() => planStructure(script, 0, { kind: 'move', to: '1' }), /移動|行番号|範囲|不正/);
  assert.throws(() => planStructure(script, 99, { kind: 'move', to: 1 }), /行番号/);
  assert.deepEqual(script, before);
});

test('move rejects reversed CG spans and overlapping CG spans', () => {
  // Reversed CG: moving the start line of a span past its end line.
  const reversedStart = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 2 } },
      { lineId: 'l1', speaker: 'a', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two' },
    ],
  };
  const before = structuredClone(reversedStart);
  assert.throws(() => planStructure(reversedStart, 0, { kind: 'move', to: 1 }), /CG/);
  assert.throws(() => planStructure(reversedStart, 0, { kind: 'move', to: 2 }), /CG/);
  assert.deepEqual(reversedStart, before);

  // Reversed CG: moving the end anchor line before the start line.
  assert.throws(() => planStructure(reversedStart, 1, { kind: 'move', to: 0 }), /CG/);

  // Overlap: moving a single-line CG line inside another CG span.
  const overlap = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 2 } },
      { lineId: 'l1', speaker: 'a', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two', art: { asset: 'cg1' } },
    ],
  };
  assert.throws(() => planStructure(overlap, 2, { kind: 'move', to: 1 }), /CG/);
});

test('move rejects reversed sound spans', () => {
  const script = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero' },
      { lineId: 'l1', speaker: 'a', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two' },
      { lineId: 'l3', speaker: 'a', text: 'three' },
    ],
    sounds: [
      { id: 'se', kind: 'se', asset: 'se', start: 2, end: 3, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
  // Moving the start anchor line past the end anchor would reverse the range.
  assert.throws(() => planStructure(script, 1, { kind: 'move', to: 3 }), /音響/);
  // Moving the end anchor before the start reverses it too.
  assert.throws(() => planStructure(script, 2, { kind: 'move', to: 0 }), /音響/);
});

test('move rejects invalid staging, reactions, book and conflicts in the script', () => {
  const badReaction = moveFixture();
  badReaction.lines[4].reaction = { a: 'nope' };
  assert.throws(() => planStructure(badReaction, 4, { kind: 'move', to: 1 }), /リアクション|反応/);

  const badReactionActor = moveFixture();
  badReactionActor.lines[4].reaction = { ghost: 'happy' };
  assert.throws(() => planStructure(badReactionActor, 4, { kind: 'move', to: 1 }), /リアクション|反応/);

  const badBook = moveFixture();
  badBook.book.scenes = { 9: { zoom: 110 } };
  assert.throws(() => planStructure(badBook, 4, { kind: 'move', to: 1 }), /演出/);

  const dupIds = moveFixture();
  dupIds.lines[1].lineId = 'l0';
  assert.throws(() => planStructure(dupIds, 4, { kind: 'move', to: 1 }), /重複|行ID/);

  const badCastRef = moveFixture();
  badCastRef.lines[4].enter = ['ghost'];
  assert.throws(() => planStructure(badCastRef, 4, { kind: 'move', to: 1 }), /登場/);
});

test('moveImpact summarizes changed CG, sounds, scene, direction and appearance timing', () => {
  const script = moveFixture();
  const before = structuredClone(script);
  const impact = moveImpact(script, 4, 1);
  assert.deepEqual(script, before, 'moveImpact must not mutate input');
  assert.ok(Array.isArray(impact));
  const text = impact.join('\n');

  // CG span endpoint changed and the moved line entered the span.
  const cg = impact.find(line => line.includes('CG') && line.includes('cg0'));
  assert.ok(cg, 'CG impact entry exists');
  assert.match(cg, /1〜3行目/);
  assert.match(cg, /1〜4行目/);
  assert.match(cg, /範囲|含ま|入り|通過/);

  // Sounds: unchanged bgm is omitted; changed tracks list old/new ranges.
  assert.ok(!impact.some(line => line.includes('bgm')), 'unchanged track omitted');
  const se = impact.find(line => line.includes('音響') && line.includes('se') && !line.includes('se2'));
  assert.ok(se, 'se impact entry exists');
  assert.match(se, /5〜6行目/);
  assert.match(se, /2〜6行目/);
  const se2 = impact.find(line => line.includes('音響') && line.includes('se2'));
  assert.ok(se2);
  assert.match(se2, /2〜3行目/);
  assert.match(se2, /3〜4行目/);

  // Scene and line-direction keys follow identities (zero-based + 1 for display).
  assert.ok(impact.some(line => line.includes('場面') && line.includes('5行目') && line.includes('2行目')));
  assert.ok(impact.some(line => line.includes('演出') && line.includes('2行目') && line.includes('3行目')));
  assert.ok(impact.some(line => line.includes('演出') && line.includes('5行目') && line.includes('2行目')));

  // Appearance timing: moved line's enter and crossed line's exit change line numbers.
  assert.ok(impact.some(line => line.includes('登場') && line.includes('c') && line.includes('5行目') && line.includes('2行目')));
  assert.ok(impact.some(line => line.includes('退場') && line.includes('a') && line.includes('3行目') && line.includes('4行目')));
});

test('moveImpact reports crossing spans when a moved line enters or leaves a span', () => {
  const script = {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 4 } },
      { lineId: 'l1', speaker: 'b', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two' },
      { lineId: 'l3', speaker: 'b', text: 'three' },
      { lineId: 'l4', speaker: 'a', text: 'four' },
      { lineId: 'l5', speaker: 'b', text: 'five' },
    ],
    sounds: [
      { id: 'span', kind: 'se', asset: 'se', start: 2, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
  // Line 3 (index 2) sits inside both spans and moves outside to the end.
  const impact = moveImpact(script, 2, 5);
  const cg = impact.find(line => line.includes('CG') && line.includes('cg0'));
  assert.ok(cg);
  assert.match(cg, /1〜4行目/);
  assert.match(cg, /1〜3行目/);
  assert.match(cg, /外れ|出/);
  const sound = impact.find(line => line.includes('音響') && line.includes('span'));
  assert.ok(sound);
  assert.match(sound, /2〜4行目/);
  assert.match(sound, /2〜3行目/);
  assert.match(sound, /外れ|出/);
});

test('moveImpact throws on invalid moves and returns an empty list when nothing changes', () => {
  const script = moveFixture();
  assert.throws(() => moveImpact(script, 0, 99), /移動|行番号|範囲|不正/);
  const reversed = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 2 } },
      { lineId: 'l1', speaker: 'a', text: 'one' },
    ],
  };
  assert.throws(() => moveImpact(reversed, 0, 1), /CG/);

  const plain = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero' },
      { lineId: 'l1', speaker: 'a', text: 'one' },
    ],
  };
  assert.deepEqual(moveImpact(plain, 0, 1), [], 'no referenced span, cue, scene or sound changes');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { planStructure, availableSpeakers } from '../src/core/structurePlan.ts';

const actor = (name, slot, extra = {}) => ({
  name,
  slot,
  voice: `v${slot}`,
  expressions: { normal: name.toLowerCase(), happy: `${name.toLowerCase()}_happy`, annoyed: `${name.toLowerCase()}_annoyed`, surprised: `${name.toLowerCase()}_surprised`, blush: `${name.toLowerCase()}_blush` },
  ...extra,
});

const narrator = { name: '語り', slot: 0, voice: 'vn' };

function remapFixture() {
  return {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 2, enter: 'fade' } },
      { lineId: 'l1', speaker: 'b', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two', art: { asset: 'cg1', endLine: 4 }, reaction: { b: 'happy' }, custom: { keep: true } },
      { lineId: 'l3', speaker: 'b', text: 'three' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 2: { zoom: 120 } },
      lines: { 0: { zoom: 130 }, 1: { zoom: 140 } },
      presets: [{ name: 'p', value: { zoom: 150 } }],
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 4, volume: 20, loop: true, enabled: true },
      { id: 'seStart', kind: 'se', asset: 'se1', start: 1, end: 2, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seMid', kind: 'se', asset: 'se2', start: 3, end: 3, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seBefore', kind: 'se', asset: 'se3', start: 2, end: 2, volume: 30, loop: false, enabled: true, timing: 'before', offsetMs: 250, overlap: true },
    ],
  };
}

function bellFixture() {
  return {
    cast: {
      narrator,
      rubi: actor('Rubi', 1),
      ametista: actor('Ametista', 2),
      saphir: actor('Saphir', 3),
      shinju: actor('Shinju', 4),
      onyx: actor('Onyx', 5),
      cuilu: actor('Cuilu', 5),
    },
    initialCast: ['rubi', 'ametista', 'saphir', 'shinju'],
    lines: [
      { speaker: 'narrator', text: 'zero', art: { asset: 'evening', endLine: 2, enter: 'fade', exit: 'fade', ms: 550 } },
      { speaker: 'rubi', text: 'one', expression: 'surprised' },
      { speaker: 'ametista', text: 'two', expression: 'annoyed' },
      { speaker: 'saphir', text: 'three', expression: 'happy' },
      { speaker: 'narrator', text: 'four' },
      { speaker: 'shinju', text: 'five', expression: 'surprised' },
      { speaker: 'onyx', text: 'six', expression: 'normal', enter: ['onyx'], reaction: { ametista: 'annoyed', shinju: 'surprised' }, art: { asset: 'entrance', endLine: 8, enter: 'right', exit: 'fade', ms: 550 } },
      { speaker: 'rubi', text: 'seven', expression: 'blush' },
      { speaker: 'onyx', text: 'eight', expression: 'happy' },
      { speaker: 'cuilu', text: 'nine', replace: { onyx: 'cuilu' }, expression: 'happy', reaction: { shinju: 'surprised' } },
      { speaker: 'narrator', text: 'ten' },
      { speaker: 'rubi', text: 'eleven', reaction: { cuilu: 'annoyed' } },
      { speaker: 'cuilu', text: 'twelve', expression: 'blush' },
      { speaker: 'narrator', text: 'thirteen' },
    ],
    sounds: [
      { id: 'sound0', asset: 'A_Gentle_Relay', kind: 'bgm', start: 1, end: 14, volume: 22, loop: true, enabled: true, duck: 10, fadeInMs: 1200, fadeOutMs: 800 },
      { id: 'sound1', asset: 'air', kind: 'ambient', start: 1, end: 9, volume: 14, loop: true, enabled: true, fadeInMs: 500, fadeOutMs: 450 },
      { id: 'sound2', asset: 'two', kind: 'se', start: 5, end: 6, volume: 30, loop: false, enabled: true, timing: 'start', offsetMs: 300, trimStartMs: 250, trimEndMs: 1750 },
      { id: 'sound3', asset: 'door', kind: 'se', start: 7, end: 8, volume: 22, loop: false, enabled: true, timing: 'before', offsetMs: 4500, overlap: true, reach: 'timeline' },
      { id: 'sound4', asset: 'bell', kind: 'se', start: 14, end: 14, volume: 32, loop: false, enabled: true, timing: 'start', offsetMs: 450, tail: 'wait' },
    ],
  };
}

const ALL_NEXT = { cast: 'next', cg: 'next', scene: 'next', direction: 'next' };

test('insert before/after remaps book, CG and sound ranges while preserving IDs and unknown fields', () => {
  const script = remapFixture();
  const before = structuredClone(script);
  const out = planStructure(script, 1, { kind: 'insert', before: true, speaker: 'a', text: 'new' });
  assert.deepEqual(script, before, 'input must not be mutated');
  assert.equal(out.lines.length, 5);
  assert.deepEqual(out.lines.map(l => l.lineId), ['l0', out.lines[1].lineId, 'l1', 'l2', 'l3']);
  assert.ok(typeof out.lines[1].lineId === 'string' && out.lines[1].lineId.length > 0);
  assert.notEqual(out.lines[1].lineId, 'l0');
  assert.deepEqual(Object.keys(out.lines[1]).sort(), ['lineId', 'speaker', 'text']);
  assert.deepEqual(out.lines.map(l => l.text), ['zero', 'new', 'one', 'two', 'three']);
  assert.deepEqual(out.lines[3].custom, { keep: true });

  // CG ranges keep covering the same old lines (the inserted line falls inside old span 1..2).
  assert.equal(out.lines[0].art.endLine, 3);
  assert.equal(out.lines[2].art, undefined);
  assert.equal(out.lines[3].art.asset, 'cg1');
  assert.equal(out.lines[3].art.endLine, 5);

  // Book keys are zero-based line indices.
  assert.deepEqual(Object.keys(out.book.scenes).map(Number).sort((a, b) => a - b), [0, 3]);
  assert.deepEqual(Object.keys(out.book.lines).map(Number).sort((a, b) => a - b), [0, 2]);
  assert.deepEqual(out.book.scenes[3], { zoom: 120 });
  assert.deepEqual(out.book.lines[2], { zoom: 140 });
  assert.deepEqual(out.book.presets, script.book.presets);

  // Sound ranges are one-based inclusive; lines after the insertion shift.
  const byId = Object.fromEntries(out.sounds.map(t => [t.id, t]));
  assert.equal(byId.bgm.start, 1);
  assert.equal(byId.bgm.end, 5);
  assert.equal(byId.seStart.start, 1);
  assert.equal(byId.seStart.end, 3);
  assert.equal(byId.seMid.start, 4);
  assert.equal(byId.seMid.end, 4);
  assert.equal(byId.seBefore.start, 3);
  assert.equal(byId.seBefore.end, 3);
  assert.equal(byId.seBefore.offsetMs, 250);
});

test('insert after the last line and before the first line leave or shift ranges correctly', () => {
  const script = remapFixture();
  const tail = planStructure(script, 3, { kind: 'insert', before: false, speaker: 'narrator', text: 'tail' });
  assert.equal(tail.lines.length, 5);
  assert.equal(tail.lines[0].art.endLine, 2);
  assert.equal(tail.lines[2].art.endLine, 4);
  assert.deepEqual(tail.book.scenes, script.book.scenes);
  assert.deepEqual(tail.book.lines, script.book.lines);
  assert.deepEqual(tail.sounds.map(t => [t.start, t.end]), script.sounds.map(t => [t.start, t.end]));

  const head = planStructure(script, 0, { kind: 'insert', before: true, speaker: 'narrator', text: 'head' });
  assert.equal(head.lines[1].art.endLine, 3); // old line 1..2 moved to 2..3
  assert.equal(head.lines[3].art.endLine, 5);
  assert.deepEqual(head.book.scenes, { 1: { zoom: 110 }, 3: { zoom: 120 } });
  assert.deepEqual(head.book.lines, { 1: { zoom: 130 }, 2: { zoom: 140 } });
  assert.deepEqual(head.sounds.map(t => [t.start, t.end]), [[2, 5], [2, 3], [4, 4], [3, 3]]);
});

test('delete Bell line 7 with next moves entrance and CG to the next line and remaps effects', () => {
  const script = bellFixture();
  const before = structuredClone(script);
  const out = planStructure(script, 6, {
    kind: 'delete',
    ...ALL_NEXT,
    sounds: { sound0: 'next', sound1: 'next', sound2: 'next', sound3: 'next', sound4: 'next' },
  });
  assert.deepEqual(script, before, 'input must not be mutated');
  assert.equal(out.lines.length, 13);
  const ids = out.lines.map(l => l.lineId);
  assert.ok(ids.every(id => typeof id === 'string' && id.length > 0));
  assert.equal(new Set(ids).size, ids.length);

  // Line 8 (rubi) becomes line 7 and inherits the entrance and CG from the deleted line.
  const moved = out.lines[6];
  assert.equal(moved.speaker, 'rubi');
  assert.equal(moved.text, 'seven');
  assert.equal(moved.expression, 'blush');
  assert.deepEqual(moved.enter, ['onyx']);
  assert.equal(moved.art.asset, 'entrance');
  assert.equal(moved.art.endLine, 7); // old span 7..8 shrinks to line 7 only
  assert.equal(moved.art.enter, 'right');
  assert.equal(moved.art.exit, 'fade');
  assert.equal(moved.art.ms, 550);
  assert.equal(moved.reaction, undefined, 'reactions belong to the deleted line and are not copied');
  assert.equal(out.lines[7].speaker, 'onyx');
  assert.equal(out.lines[7].text, 'eight');
  assert.deepEqual(out.lines[8].replace, { onyx: 'cuilu' });
  // The earlier CG still covers lines 1..2 only.
  assert.equal(out.lines[0].art.endLine, 2);

  // Sound anchors: ongoing spans lose the deleted line, later spans shift, start-7 track moves next.
  const byId = Object.fromEntries(out.sounds.map(t => [t.id, t]));
  assert.equal(out.sounds.length, 5);
  assert.equal(byId.sound0.start, 1);
  assert.equal(byId.sound0.end, 13);
  assert.equal(byId.sound1.start, 1);
  assert.equal(byId.sound1.end, 8);
  assert.equal(byId.sound2.start, 5);
  assert.equal(byId.sound2.end, 6);
  assert.equal(byId.sound3.start, 7);
  assert.equal(byId.sound3.end, 7);
  assert.equal(byId.sound3.timing, 'before');
  assert.equal(byId.sound3.offsetMs, 4500);
  assert.equal(byId.sound3.overlap, true);
  assert.equal(byId.sound3.reach, 'timeline');
  assert.equal(byId.sound4.start, 13);
  assert.equal(byId.sound4.end, 13);
  assert.equal(byId.sound4.tail, 'wait');

  // Deleting more lines from the result keeps the script valid and unique IDs.
  const again = planStructure(out, 6, {
    kind: 'delete',
    ...ALL_NEXT,
    sounds: { sound0: 'next', sound1: 'next', sound2: 'next', sound3: 'next', sound4: 'next' },
  });
  assert.ok(again.lines.every(l => typeof l.lineId === 'string'));
  assert.equal(new Set(again.lines.map(l => l.lineId)).size, again.lines.length);
});

test('delete drop decisions remove anchored starts without touching the next line, and preserve ongoing spans', () => {
  const script = {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2), c: actor('C', 3), b2: actor('B2', 2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 3 } },
      { lineId: 'l1', speaker: 'b', text: 'one', enter: ['c'], exit: ['a'], replace: { b: 'b2' } },
      { lineId: 'l2', speaker: 'a', text: 'two', enter: ['c'] },
      { lineId: 'l3', speaker: 'b', text: 'three', art: { asset: 'cg1' } },
      { lineId: 'l4', speaker: 'a', text: 'four' },
      { lineId: 'l5', speaker: 'b', text: 'five' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 1: { zoom: 120 }, 2: { zoom: 130 } },
      lines: { 1: { zoom: 140 }, 2: { zoom: 150 } },
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 6, volume: 20, loop: true, enabled: true },
      { id: 'seA', kind: 'se', asset: 'seA', start: 1, end: 2, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seB', kind: 'se', asset: 'seB', start: 2, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seC', kind: 'se', asset: 'seC', start: 4, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };

  const out = planStructure(script, 1, {
    kind: 'delete',
    cast: 'drop',
    cg: 'drop',
    scene: 'drop',
    direction: 'drop',
    sounds: { bgm: 'drop', seA: 'drop', seB: 'drop', seC: 'drop' },
  });
  assert.equal(out.lines.length, 5);
  assert.equal(out.lines[0].art.endLine, 2, 'CG covering the deleted line shrinks and survives');
  const next = out.lines[1]; // old line 3
  assert.equal(next.text, 'two');
  assert.deepEqual(next.enter, ['c'], 'next line keeps its own entrance when deleted cast is dropped');
  assert.equal(next.lineId, 'l2');
  assert.equal(next.art, undefined);
  // Dropped scene/direction at index 1, later keys shift down.
  assert.deepEqual(out.book.scenes, { 0: { zoom: 110 }, 1: { zoom: 130 } });
  assert.deepEqual(out.book.lines, { 1: { zoom: 150 } });
  // The legacy adjacent CG moves down with its line and keeps its single-line form.
  assert.equal(out.lines[2].art.asset, 'cg1');
  assert.equal(out.lines[2].art.endLine, undefined);
  // Dropped sounds are gone.
  assert.deepEqual(out.sounds, []);
  assert.deepEqual(script.lines[1].enter, ['c'], 'input not mutated');
  assert.deepEqual(script.lines[1].replace, { b: 'b2' }, 'input not mutated');
});

test('delete drop removes only anchored starts while ongoing tracks and later anchors shift', () => {
  const script = {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2), c: actor('C', 3) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 3 } },
      { lineId: 'l1', speaker: 'b', text: 'one', enter: ['c'] },
      { lineId: 'l2', speaker: 'a', text: 'two' },
      { lineId: 'l3', speaker: 'b', text: 'three' },
      { lineId: 'l4', speaker: 'a', text: 'four' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 1: { zoom: 120 } },
      lines: { 1: { zoom: 140 }, 3: { zoom: 150 } },
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 5, volume: 20, loop: true, enabled: true },
      { id: 'seA', kind: 'se', asset: 'seA', start: 1, end: 2, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seB', kind: 'se', asset: 'seB', start: 2, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seC', kind: 'se', asset: 'seC', start: 4, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
  const out = planStructure(script, 1, {
    kind: 'delete',
    cast: 'drop',
    cg: 'drop',
    scene: 'next',
    direction: 'drop',
    sounds: { bgm: 'next', seA: 'next', seB: 'drop', seC: 'next' },
  });
  assert.equal(out.lines.length, 4);
  // Cast anchored start at line 2 is dropped; the next line has no enter.
  const next = out.lines[1];
  assert.equal(next.text, 'two');
  assert.equal(next.enter, undefined);
  // Scene at index 1 moves to the next line (index 1); no scene existed at index 2 to conflict.
  assert.deepEqual(out.book.scenes, { 0: { zoom: 110 }, 1: { zoom: 120 } });
  // Direction override at index 1 is dropped, old index 3 shifts down to 2.
  assert.deepEqual(out.book.lines, { 2: { zoom: 150 } });
  // Sounds: ongoing bgm and seA shrink ends, anchored seB is dropped, later seC shifts.
  const byId = Object.fromEntries(out.sounds.map(t => [t.id, t]));
  assert.deepEqual(Object.keys(byId), ['bgm', 'seA', 'seC']);
  assert.equal(byId.bgm.start, 1);
  assert.equal(byId.bgm.end, 4);
  assert.equal(byId.seA.start, 1);
  assert.equal(byId.seA.end, 1);
  assert.equal(byId.seC.start, 3);
  assert.equal(byId.seC.end, 3);
});

test('insert rejects unknown speakers and invalid text without mutating input', () => {
  const script = remapFixture();
  const before = structuredClone(script);
  assert.throws(() => planStructure(script, 0, { kind: 'insert', before: true, speaker: 'missing', text: 'x' }), /話者|配役/);
  assert.throws(() => planStructure(script, 0, { kind: 'insert', before: true, speaker: 'a', text: 3 }), /本文/);
  assert.throws(() => planStructure(script, 0, { kind: 'insert', before: 'yes', speaker: 'a', text: 'x' }), /挿入/);
  assert.throws(() => planStructure(script, 99, { kind: 'insert', before: true, speaker: 'a', text: 'x' }), /行番号/);
  assert.deepEqual(script, before);
});

test('delete refuses overwrite conflicts per track and missing next lines', () => {
  // CG: adjacent single-line CG on the next line cannot be overwritten.
  const cgConflict = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0' } },
      { lineId: 'l1', speaker: 'a', text: 'one', art: { asset: 'cg1' } },
    ],
  };
  assert.throws(() => planStructure(cgConflict, 0, { kind: 'delete', cast: 'drop', cg: 'next', scene: 'drop', direction: 'drop', sounds: {} }), /CG|上書き|競合/);
  // CG drop succeeds without touching the next line's CG.
  const cgDrop = planStructure(cgConflict, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} });
  assert.equal(cgDrop.lines.length, 1);
  assert.equal(cgDrop.lines[0].art.asset, 'cg1');

  // Cast: next line already has enter/replace.
  const castConflict = {
    cast: { a: actor('A', 1), b: actor('B', 2) },
    initialCast: ['a'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', enter: ['b'] },
      { lineId: 'l1', speaker: 'b', text: 'one', enter: ['a'] },
    ],
  };
  assert.throws(() => planStructure(castConflict, 0, { kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} }), /上書き|競合|登場/);
  const castDrop = planStructure(castConflict, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} });
  assert.deepEqual(castDrop.lines[0].enter, ['a']);

  // Scene: old key 1 shifts into key 0 while key 0 moves next to key 0 -> conflict.
  const book = {
    base: { zoom: 100 },
    scenes: { 0: { zoom: 110 }, 1: { zoom: 120 } },
    lines: { 0: { zoom: 130 }, 1: { zoom: 140 } },
  };
  const sceneConflict = {
    cast: { a: actor('A', 1) },
    lines: [{ speaker: 'a', text: 'zero' }, { speaker: 'a', text: 'one' }],
    book,
  };
  assert.throws(() => planStructure(sceneConflict, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'next', direction: 'drop', sounds: {} }), /シーン|場面|上書き|競合/);
  assert.throws(() => planStructure(sceneConflict, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'next', sounds: {} }), /演出|上書き|競合/);
  const sceneDrop = planStructure(sceneConflict, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} });
  assert.deepEqual(sceneDrop.book.scenes, { 0: { zoom: 120 } });
  assert.deepEqual(sceneDrop.book.lines, { 0: { zoom: 140 } });

  // No next line: anchored next decisions are refused instead of silently dropping.
  const last = {
    cast: { a: actor('A', 1), b: actor('B', 2) },
    initialCast: ['a'],
    lines: [
      { speaker: 'a', text: 'zero' },
      { speaker: 'b', text: 'one', enter: ['b'], art: { asset: 'cg' } },
    ],
    sounds: [{ id: 'se', kind: 'se', asset: 'se', start: 2, end: 2, volume: 30, loop: false, enabled: true, timing: 'start' }],
  };
  for (const op of [
    { kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { se: 'drop' } },
    { kind: 'delete', cast: 'drop', cg: 'next', scene: 'drop', direction: 'drop', sounds: { se: 'drop' } },
    { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { se: 'next' } },
  ]) {
    assert.throws(() => planStructure(last, 1, op), /次|移動|削除|行/);
  }
  // Dropping at the last line is allowed.
  const lastDrop = planStructure(last, 1, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { se: 'drop' } });
  assert.equal(lastDrop.lines.length, 1);
  assert.deepEqual(lastDrop.sounds, []);
});

test('delete requires an explicit decision for every anchored sound track and validates sound decisions', () => {
  const script = {
    cast: { a: actor('A', 1) },
    lines: [{ speaker: 'a', text: 'zero' }, { speaker: 'a', text: 'one' }],
    sounds: [
      { id: 's1', kind: 'se', asset: 'se', start: 1, end: 2, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 's2', kind: 'bgm', asset: 'bgm', start: 1, end: 2, volume: 20, loop: true, enabled: true },
    ],
  };
  const baseOp = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop' };
  assert.throws(() => planStructure(script, 0, { ...baseOp, sounds: {} }), /音響|指定/);
  assert.throws(() => planStructure(script, 0, { ...baseOp, sounds: { s1: 'next' } }), /音響|指定/);
  assert.throws(() => planStructure(script, 0, { ...baseOp, sounds: { s1: 'next', s2: 'keep' } }), /音響|指定/);
  assert.throws(() => planStructure(script, 0, { ...baseOp, sounds: { s1: 'next', s2: 'drop', nope: 'drop' } }), /音響|指定/);
  assert.throws(() => planStructure(script, 0, { ...baseOp, sounds: undefined }), /音響|指定/);
  const out = planStructure(script, 0, { ...baseOp, sounds: { s1: 'next', s2: 'drop' } });
  assert.equal(out.lines.length, 1);
  assert.deepEqual(out.sounds.map(t => [t.id, t.start, t.end]), [['s1', 1, 1]]);
});

test('delete preserves ongoing spans and shifts ends for CG and sounds; moves anchored CG with endLine adjustment', () => {
  const script = {
    cast: { a: actor('A', 1) },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'long', endLine: 4 } }, // covers lines 1..4
      { lineId: 'l1', speaker: 'a', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two' },
      { lineId: 'l3', speaker: 'a', text: 'three' },
      { lineId: 'l4', speaker: 'a', text: 'four', art: { asset: 'single' } }, // legacy single at line 5
      { lineId: 'l5', speaker: 'a', text: 'five' },
    ],
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 6, volume: 20, loop: true, enabled: true },
      { id: 'se', kind: 'se', asset: 'se', start: 2, end: 5, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
  // Delete line 5 (index 4) with cg next: anchored single CG moves to old line 6 and stays single.
  const out = planStructure(script, 4, {
    kind: 'delete', cast: 'drop', cg: 'next', scene: 'drop', direction: 'drop', sounds: { bgm: 'drop', se: 'drop' },
  });
  assert.equal(out.lines.length, 5);
  assert.equal(out.lines[0].art.endLine, 4, 'CG before the deleted line is unchanged');
  assert.equal(out.lines[4].text, 'five');
  assert.equal(out.lines[4].art.asset, 'single');
  assert.equal(out.lines[4].art.endLine, undefined, 'legacy single-line CG remains single-line');

  // Delete line 2 (index 1): ongoing long CG covers it and shrinks from endLine 4 to 3.
  const out2 = planStructure(script, 1, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { bgm: 'drop', se: 'drop' },
  });
  assert.equal(out2.lines.length, 5);
  assert.equal(out2.lines[0].art.endLine, 3, 'CG covering deleted line 2 shrinks from 4 to 3');
  assert.equal(out2.lines[3].art.asset, 'single', 'later single-line CG moves down with its line');
  assert.equal(out2.lines[3].art.endLine, undefined);

  // Delete line 2 (index 1) and move a sound anchored at line 2 to the next line.
  const out4 = planStructure(script, 1, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { bgm: 'drop', se: 'next' },
  });
  const byId = Object.fromEntries(out4.sounds.map(t => [t.id, t]));
  assert.equal(byId.se.start, 2);
  assert.equal(byId.se.end, 4);

  // Delete line 2 (index 1) keeping the ongoing background track: its end shrinks by one.
  const out5 = planStructure(script, 1, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: { bgm: 'next', se: 'drop' },
  });
  const byId5 = Object.fromEntries(out5.sounds.map(t => [t.id, t]));
  assert.equal(byId5.bgm.start, 1);
  assert.equal(byId5.bgm.end, 5);
});

test('delete moves scene and direction overrides to the next line when the target is free', () => {
  const script = {
    cast: { a: actor('A', 1) },
    lines: [
      { speaker: 'a', text: 'zero' },
      { speaker: 'a', text: 'one' },
      { speaker: 'a', text: 'two' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 2: { zoom: 120 } },
      lines: { 0: { zoom: 130 }, 2: { zoom: 140 } },
    },
  };
  const out = planStructure(script, 0, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'next', direction: 'next', sounds: {},
  });
  assert.equal(out.lines.length, 2);
  assert.deepEqual(out.book.scenes, { 0: { zoom: 110 }, 1: { zoom: 120 } });
  assert.deepEqual(out.book.lines, { 0: { zoom: 130 }, 1: { zoom: 140 } });
  // Dropping removes key 0 and shifts old key 2 down to 1.
  const dropped = planStructure(script, 0, {
    kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
  });
  assert.deepEqual(dropped.book.scenes, { 1: { zoom: 120 } });
  assert.deepEqual(dropped.book.lines, { 1: { zoom: 140 } });
});

test('delete refuses invalid operations and deleting the only line', () => {
  const script = remapFixture();
  assert.throws(() => planStructure(script, 1, { kind: 'delete', cast: 'keep', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} }), /削除|設定/);
  assert.throws(() => planStructure(script, 1, { kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: [] }), /音響|削除|設定/);
  assert.throws(() => planStructure(script, 1, { kind: 'move' }), /編集|操作|不正/);
  const single = { cast: { a: actor('A', 1) }, lines: [{ speaker: 'a', text: 'only' }] };
  assert.throws(() => planStructure(single, 0, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} }), /1行|最後|削除/);
});

test('availableSpeakers lists narrator and onstage actors at the insertion point', () => {
  const bell = bellFixture();
  // Before line 7 (index 6): onyx has not entered yet.
  assert.deepEqual(availableSpeakers(bell, 6, true), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju']);
  // After line 7 (index 6): onyx entered on that line.
  assert.deepEqual(availableSpeakers(bell, 6, false), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  // Before and after the replace line (index 9).
  assert.deepEqual(availableSpeakers(bell, 9, true), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.deepEqual(availableSpeakers(bell, 9, false), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);

  // Legacy scripts without initialCast treat all slot>0 actors as onstage.
  const legacy = {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2) },
    lines: [{ speaker: 'a', text: 'zero' }, { speaker: 'b', text: 'one' }],
  };
  assert.deepEqual(availableSpeakers(legacy, 0, true), ['narrator', 'a', 'b']);
  // Empty initialCast leaves only narrator.
  const none = { ...bell, initialCast: [] };
  assert.deepEqual(availableSpeakers(none, 0, true), ['narrator']);
  // Replace and enter are only applied after their line, not before it.
  assert.deepEqual(availableSpeakers(legacy, 1, true), ['narrator', 'a', 'b']);
  assert.throws(() => availableSpeakers(bell, 14, true), /行番号/);
  assert.throws(() => availableSpeakers(bell, -1, false), /行番号/);
});

test('validation rejects bad speakers, reactions, CG, book, sounds, replacements, initialCast and IDs', () => {
  const base = () => ({
    cast: { narrator, a: actor('A', 1), b: actor('B', 2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero' },
      { lineId: 'l1', speaker: 'b', text: 'one' },
    ],
  });
  const insert = (script, index = 0, before = true) => planStructure(script, index, { kind: 'insert', before, speaker: 'a', text: 'x' });
  const del = (script, index = 0) => planStructure(script, index, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} });

  assert.throws(() => planStructure(null, 0, { kind: 'insert', before: true, speaker: 'a', text: 'x' }), /台本/);
  assert.throws(() => planStructure({ lines: [] }, 0, { kind: 'insert', before: true, speaker: 'a', text: 'x' }), /台本|配役/);

  // Speaker missing from cast.
  const badSpeaker = base();
  badSpeaker.lines[1].speaker = 'missing';
  assert.throws(() => del(badSpeaker), /話者/);
  assert.throws(() => insert(badSpeaker), /話者/);

  // Reactions must target a cast actor and an existing expression.
  const badReactionActor = base();
  badReactionActor.lines[0].reaction = { ghost: 'happy' };
  assert.throws(() => insert(badReactionActor), /リアクション|反応/);
  const badReactionEmotion = base();
  badReactionEmotion.lines[0].reaction = { b: 'nope' };
  assert.throws(() => insert(badReactionEmotion), /リアクション|反応/);
  const goodReaction = base();
  goodReaction.lines[0].reaction = { b: 'happy' };
  assert.equal(insert(goodReaction).lines.length, 3);

  // CG asset/range/overlap.
  const badCgAsset = base();
  badCgAsset.lines[0].art = { asset: ' ' };
  assert.throws(() => insert(badCgAsset), /CG/);
  const badCgRange = base();
  badCgRange.lines[0].art = { asset: 'cg', endLine: 3 };
  assert.throws(() => insert(badCgRange), /CG/);
  const badCgOrder = base();
  badCgOrder.lines[0].art = { asset: 'cg', endLine: 0 };
  assert.throws(() => insert(badCgOrder), /CG/);
  const overlap = base();
  overlap.lines[0].art = { asset: 'cg', endLine: 2 };
  overlap.lines[1].art = { asset: 'cg2' };
  assert.throws(() => insert(overlap), /CG/);

  // Book shape/range.
  const badBookKey = base();
  badBookKey.book = { base: {}, scenes: { 5: {} }, lines: {} };
  assert.throws(() => insert(badBookKey), /演出/);
  const badBookKeyFormat = base();
  badBookKeyFormat.book = { base: {}, scenes: { '01': {} }, lines: {} };
  assert.throws(() => insert(badBookKeyFormat), /演出/);
  // Sounds.
  const badSounds = base();
  badSounds.sounds = [{ id: 'x', kind: 'se', asset: 'se', start: 2, end: 1, volume: 10, loop: false, enabled: true }];
  assert.throws(() => insert(badSounds), /音響/);
  // Replace must stay within one slot and not self-replace.
  const badReplace = base();
  badReplace.lines[0].replace = { a: 'b' };
  assert.throws(() => insert(badReplace), /交代/);
  const selfReplace = base();
  selfReplace.lines[0].replace = { a: 'a' };
  assert.throws(() => insert(selfReplace), /交代/);
  // Enter/exit must be known actors.
  const badEnter = base();
  badEnter.lines[0].enter = ['ghost'];
  assert.throws(() => insert(badEnter), /登場/);
  const badExit = base();
  badExit.lines[0].exit = ['ghost'];
  assert.throws(() => insert(badExit), /退場/);
  // initialCast must reference cast members.
  const badInitial = base();
  badInitial.initialCast = ['ghost'];
  assert.throws(() => insert(badInitial), /initialCast/);
  // Duplicate line IDs.
  const dupIds = base();
  dupIds.lines[1].lineId = 'l0';
  assert.throws(() => insert(dupIds), /重複|行ID/);
});

test('legacy scripts without lineIds, book, sounds, initialCast or endLine remain compatible', () => {
  const legacy = {
    cast: { a: actor('A', 1) },
    lines: [
      { speaker: 'a', text: '一', art: { asset: 'old' }, custom: 'keep' },
      { speaker: 'a', text: '二' },
    ],
  };
  const copy = structuredClone(legacy);
  const inserted = planStructure(legacy, 0, { kind: 'insert', before: false, speaker: 'a', text: '新' });
  assert.deepEqual(legacy, copy, 'input unchanged');
  assert.equal(inserted.lines.length, 3);
  assert.ok(inserted.lines.every(l => typeof l.lineId === 'string' && l.lineId.length > 0));
  assert.equal(new Set(inserted.lines.map(l => l.lineId)).size, 3);
  assert.deepEqual(inserted.lines[0].art, { asset: 'old' }, 'legacy single-line CG stays without endLine');
  assert.equal(inserted.lines[0].custom, 'keep');
  assert.equal(inserted.book, undefined);
  assert.equal(inserted.sounds, undefined);

  const deleted = planStructure(legacy, 1, { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} });
  assert.equal(deleted.lines.length, 1);
  assert.equal(deleted.lines[0].text, '一');
  assert.deepEqual(deleted.lines[0].art, { asset: 'old' });
  assert.equal(deleted.lines[0].custom, 'keep');

  // Deleting an old single-line CG line with cg next keeps the legacy single-line format.
  const moved = planStructure({
    cast: { a: actor('A', 1) },
    lines: [{ speaker: 'a', text: '0' }, { speaker: 'a', text: '1', art: { asset: 'old' } }, { speaker: 'a', text: '2' }],
  }, 1, { kind: 'delete', cast: 'drop', cg: 'next', scene: 'drop', direction: 'drop', sounds: {} });
  assert.equal(moved.lines.length, 2);
  assert.deepEqual(moved.lines[1].art, { asset: 'old' });
});

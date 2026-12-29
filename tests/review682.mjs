import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAMES, mouthBetween, mouthOf, ROUND, SHUT, SLIGHT, speaks, WIDE } from '../src/core/mouth.ts';
import { AS_DRAWN, between, edgeless, mouthIn, restIn } from '../src/core/mouthRim.ts';

const track = (...runs) => Uint8Array.from(runs.flatMap(([shape, n]) => Array(n).fill(shape))), loud = (n, v = AS_DRAWN) => new Float32Array(n).fill(v);
const sum = (of) => of.reduce((a, b) => a + b, 0), close = (a, b, by = 0.02) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('one shape gives way to the next little by little, as much before the change as behind it', () => {
  const made = track([WIDE, 20], [ROUND, 20]), at = (f) => mouthBetween(made, loud(40), f).seen;
  close(at(20)[1], 0.5, 0.001); close(at(20)[2], 0.5, 0.001);
  for (const d of [0.5, 1, 2, 3]) { close(at(20 - d)[1], at(20 + d)[2], 0.001); assert.ok(at(20 - d)[1] > 0.5); }
  assert.deepEqual(at(12).map((v) => +v.toFixed(6)), [0, 1, 0]); assert.deepEqual(at(28).map((v) => +v.toFixed(6)), [0, 0, 1]);
  let was = at(15); for (let f = 15; f <= 25; f += 0.25) { const is = at(f); close(sum(is), 1, 1e-6); assert.ok(is.every((v, i) => Math.abs(v - was[i]) < 0.09), `a jump at ${f}`); was = is; }
});
test('it begins and ends shut, and a short sound is still seen', () => {
  const made = track([SHUT, 10], [WIDE, 3], [SHUT, 10]), at = (f) => sum(mouthBetween(made, loud(23), f).seen);
  assert.ok(at(11.5) > 0.6 && at(11.5) < 1); assert.equal(at(3), 0); assert.equal(at(20), 0); assert.equal(sum(mouthBetween(made, loud(23), 400).seen), 0); assert.equal(sum(mouthBetween(new Uint8Array(0), new Float32Array(0), 0).seen), 0); assert.equal(sum(mouthBetween(made, loud(23), -50).seen), 0);
  const all = track([SLIGHT, 30]); close(sum(mouthBetween(all, loud(30), 0).seen), 0.5, 0.001);
});
test('none while nobody speaks, or the voice is held up', () => {
  let now = 0.2; const speech = () => ({ open: loud(60, 1), dark: new Uint8Array(60), hiss: new Uint8Array(60), breaks: [] }), end = speaks({ who: 'w:a', speech, at: () => now });
  close(mouthOf('w:a', 1).seen[1], 1, 0.001); assert.equal(mouthOf('w:b', 1), null); assert.equal(mouthOf('w:a', 0), null); now = null; assert.equal(mouthOf('w:a', 1), null); end(); now = 0.2; assert.equal(mouthOf('w:a', 1), null); assert.ok(FRAMES === 60);
});

/** Skin with a mouth in it, see-through at the edge. */
const W = 90, H = 60, SKIN = [230, 190, 170];
function face(draw, { edge = 4, skin = SKIN } = {}) {
  const out = new Uint8ClampedArray(4 * W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = Math.min(1, Math.max(0, (Math.min(x, y, W - 1 - x, H - 1 - y) - 1) / edge)), c = draw(x + 0.5, y + 0.5) ?? skin; out.set([...c, 255 * a], 4 * (y * W + x)); }
  return out;
}
const oval = (cx, cy, rx, ry, turn = 0, c = [90, 20, 20]) => (x, y) => { const p = (x - cx) * Math.cos(turn) + (y - cy) * Math.sin(turn), q = (y - cy) * Math.cos(turn) - (x - cx) * Math.sin(turn); return (p / rx) ** 2 + (q / ry) ** 2 <= 1 ? c : null; };

test('the mouth in a picture is found: where, how large, and how it is tilted', () => {
  for (const [cx, cy, rx, ry, turn] of [[45, 28, 20, 9, 0], [40, 30, 18, 6, 0.3], [48, 26, 18, 6, -0.3], [45, 30, 6, 8, 0]]) { const r = mouthIn(face(oval(cx, cy, rx, ry, turn)), W, H); close(r.x, cx, 0.6); close(r.y, cy, 0.6); close(r.rx, rx, 1.2); close(r.ry, ry, 1.2); if (rx > 1.5 * ry) close(r.turn, turn, 0.06); }
  // The corners of a smile are within, too.
  const smile = (x, y) => (y > 20 && y < 20 + 20 * (1 - ((x - 45) / 25) ** 2) && Math.abs(x - 45) < 25 ? [90, 20, 20] : null), r = mouthIn(face(smile), W, H); let out = 0, all = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (smile(x + 0.5, y + 0.5)) { all += 1; if (Math.hypot((x + 0.5 - r.x) / r.rx, (y + 0.5 - r.y) / r.ry) > 1.05) out += 1; } assert.ok(out / all < 0.03, String(out / all));
});
test('what is no mouth is not taken for one', () => {
  assert.equal(mouthIn(face(() => null), W, H), null); assert.equal(mouthIn(new Uint8ClampedArray(4 * W * H), W, H), null); assert.equal(mouthIn(face(oval(45, 30, 60, 60)), W, H), null, 'no skin around it'); assert.equal(mouthIn(new Uint8ClampedArray(4), 1, 1), null); assert.equal(mouthIn(face(oval(20, 30, 1, 1)), W, H), null);
  // A line beside it, or a shadow below the lip, changes nothing.
  const lone = mouthIn(face(oval(45, 26, 18, 7)), W, H), more = mouthIn(face((x, y) => oval(45, 26, 18, 7)(x, y) ?? (y > 50 && y < 52 ? [60, 30, 20] : y > 37 && y < 39 && Math.abs(x - 45) < 5 ? [215, 170, 155] : null)), W, H); for (const k of ['x', 'y', 'rx', 'ry']) close(more[k], lone[k], 0.6);
});
test('a mouth that is shut is often a broken line, and is one all the same; the chin is not it', () => {
  const open = mouthIn(face(oval(45, 28, 22, 10)), W, H), line = (x, y) => (Math.abs(y - 28) < 1 && Math.abs(x - 45) < 18 && Math.abs(x - 45) > 3 ? [120, 60, 50] : Math.abs(y - 48) < 1.5 ? [60, 30, 20] : null), r = restIn(face(line), W, H, open);
  close(r.x, 45, 0.8); close(r.y, 28, 0.8); close(r.rx, 18, 2); assert.ok(r.ry < 3); assert.equal(restIn(face(() => null), W, H, open), null); assert.equal(restIn(face(oval(80, 28, 4, 3)), W, H, open), null, 'somewhere else');
});
test('what is thin in the middle of a picture was drawn like that; only its edge is taken for one', () => {
  const was = face(oval(45, 28, 20, 9)); for (let y = 40; y < 46; y++) for (let x = 30; x < 60; x++) was.set([60, 220, 220, 64], 4 * (y * W + x)); const all = edgeless(was, W, H);
  assert.deepEqual([...all.slice(4 * (43 * W + 45), 4 * (43 * W + 45) + 4)], [60, 220, 220, 64]); assert.deepEqual([...all.slice(0, 3)], SKIN);
});
test('a hole in the middle of a picture has the colour of what is around it, and stays a hole', () => {
  const was = face(oval(45, 28, 20, 9)); for (let y = 40; y < 46; y++) for (let x = 30; x < 60; x++) was.set([0, 0, 0, 0], 4 * (y * W + x)); const all = edgeless(was, W, H);
  assert.deepEqual([...all.slice(4 * (43 * W + 45), 4 * (43 * W + 45) + 4)], [...SKIN, 0]);
});
test('a picture that is stretched has colours all around, and covers no more than it did', () => {
  const was = face(oval(45, 28, 20, 9)), all = edgeless(was, W, H), before = was.slice(); for (let i = 0; i < W * H; i++) { assert.equal(all[4 * i + 3], was[4 * i + 3]); if (was[4 * i + 3] >= 100) assert.deepEqual([...all.slice(4 * i, 4 * i + 3)], [...was.slice(4 * i, 4 * i + 3)]); }
  assert.deepEqual([...all.slice(0, 4)], [...SKIN, 0]); assert.deepEqual(was, before); assert.equal(edgeless(new Uint8ClampedArray(16), 2, 2).length, 16);
});

const rims = [{ x: 0.5, y: 0.25, rx: 0.012, ry: 0.004, turn: 0.1 }, { x: 0.5, y: 0.25, rx: 0.018, ry: 0.011, turn: 0.1 }, { x: 0.5, y: 0.25, rx: 0.006, ry: 0.006, turn: -0.7 }];
test('between two shapes there is one mouth, of a size in between', () => {
  for (const [k, seen] of [[0, [1, 0, 0]], [1, [0, 1, 0]], [2, [0, 0, 1]]]) { const m = between(rims, seen); for (const at of ['x', 'y', 'rx', 'ry']) close(m.rim[at], rims[k][at], 1e-9); assert.deepEqual(m.seen, seen); }
  let was = between(rims, [0, 1, 0]); for (let v = 0.05; v <= 1.0001; v += 0.05) { const m = between(rims, [0, Math.max(0, 1 - v), v]); assert.ok(m.rim.rx < was.rim.rx && m.rim.ry < was.rim.ry); close(sum(m.seen), 1, 1e-9); assert.ok(m.seen[2] >= was.seen[2]); was = m; }
  // The one that is nearer to its own size leads.
  assert.ok(between(rims, [0, 0.25, 0.75]).seen[1] < 0.2); assert.ok(between(rims, [0, 0.75, 0.25]).seen[2] < 0.2);
  // A round one lies no way at all: it is not turned about.
  const m = between(rims, [0, 0.5, 0.5]); close(m.rim.turn, 0.1, 0.02); close(m.turns[2], m.rim.turn, 0.01);
});
test('it shuts by getting small, and is gone only then', () => {
  const rest = { x: 0.501, y: 0.249, rx: 0.014, ry: 0.0004, turn: 0.1 }, at = (v, r = rest) => between(rims, [0, v, 0], AS_DRAWN, r);
  assert.equal(at(0), null); assert.equal(sum(at(0.5).seen), 1, 'half shut it still covers what is below'); assert.ok(at(0.2).rim.ry < 0.004 && sum(at(0.2).seen) > 0 && sum(at(0.2).seen) < 0.6); assert.ok(at(0.01).rim.ry > 0 && sum(at(0.01).seen) < 0.001);
  // The figure's own mouth stands open: it is not shut before it is that one again.
  close(at(0.02, rims[1]).rim.ry, rims[1].ry, 1e-6); assert.ok(at(0.05, null).rim.ry < 0.002);
});
test('louder opens it further, within bounds; and without knowing where it is, nothing is stretched', () => {
  const ry = (wide) => between(rims, [0, 1, 0], wide).rim.ry; assert.ok(ry(1) > ry(AS_DRAWN) && ry(0.4) < ry(AS_DRAWN)); assert.ok(ry(9) < 1.1 * ry(AS_DRAWN) && ry(-9) > 0.87 * ry(AS_DRAWN)); assert.equal(between(rims, [0, 1, 0], 1).rim.rx, rims[1].rx);
  assert.equal(between([null, null, null], [0, 1, 0]), null); assert.equal(between([rims[0], null, rims[2]], [0, 0.5, 0.5]), null); assert.ok(between([null, rims[1], null], [0, 1, 0])); assert.equal(between([], []), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { areaOf, around, belowBrow, changedBox, cutAlready, holdWithin, leftAt, losesMuch, reachOf, withinFace } from '../src/core/ovalCut.ts';

test('an oval keeps its middle, loses its edge, and fades evenly between', () => {
  assert.equal(leftAt(0, 0.3), 1);
  assert.equal(leftAt(0.7, 0.3), 1);
  assert.equal(leftAt(1, 0.3), 0);
  assert.equal(leftAt(1.4, 0.3), 0);
  assert.ok(Math.abs(leftAt(0.85, 0.3) - 0.5) < 1e-9);
  let before = 1;
  for (let r = 0; r <= 1.2; r += 0.01) { const now = leftAt(r, 0.5); assert.ok(now <= before + 1e-12); before = now; }
});

test('no feather is a hard edge, and too much of it no error', () => {
  assert.equal(leftAt(0.98, 0), 1);
  assert.equal(leftAt(1, 0), 0);
  assert.equal(leftAt(0, 5), 1);
  assert.equal(leftAt(1, 5), 0);
});

test('an oval is turned in the picture, not in its shares: a tall picture does not bend it', () => {
  const w = 832, h = 1216, o = { x: 0.5, y: 0.5, rx: 100 / w, ry: 40 / h, turn: 90 };
  assert.ok(Math.abs(reachOf(o, 0.5, 0.5 + 100 / h, w, h) - 1) < 1e-9);
  assert.ok(Math.abs(reachOf(o, 0.5 + 40 / w, 0.5, w, h) - 1) < 1e-9);
  const tilted = { ...o, turn: 30 }, a = Math.PI / 6;
  assert.ok(Math.abs(reachOf(tilted, 0.5 + (100 * Math.cos(a)) / w, 0.5 + (100 * Math.sin(a)) / h, w, h) - 1) < 1e-9, 'clockwise on the screen');
  // The same oval on the picture that comes back twice as large.
  assert.ok(Math.abs(reachOf(tilted, 0.55, 0.52, w, h) - reachOf(tilted, 0.55, 0.52, w * 2, h * 2)) < 1e-9);
});

test('what was cut before does not fade twice, and nothing outside comes through', () => {
  const mask = new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 128, 0, 0, 0, 0, 0, 0, 0, 200]);
  const back = new Uint8ClampedArray([9, 9, 9, 255, 9, 9, 9, 128, 9, 9, 9, 255, 9, 9, 9, 40]);
  holdWithin(back, mask);
  assert.deepEqual([back[3], back[7], back[11], back[15]], [255, 128, 0, 40]);
  const once = back.slice();
  holdWithin(back, mask);
  assert.deepEqual(back, once);
  assert.equal(back[0], 9, 'colours stay');
});

/** Changes painted as boxes: [x0, y0, x1, y1, how much]. */
const changes = (w, h, ...boxes) => { const d = new Uint8Array(w * h); for (const [x0, y0, x1, y1, v] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d[y * w + x] = v; return d; };

test('a mouth is found where the picture has changed, whatever specks there are', () => {
  const w = 416, h = 608, box = changedBox(changes(w, h, [213, 182, 237, 198, 90], [40, 500, 42, 502, 200], [213, 182, 416, 183, 30]), w, h);
  assert.ok(Math.abs(box.x - 225 / w) < 0.003 && Math.abs(box.y - 190 / h) < 0.003, JSON.stringify(box));
  assert.ok(Math.abs(box.rx - 12 / w) < 0.003 && Math.abs(box.ry - 8 / h) < 0.003, JSON.stringify(box));
  assert.equal(changedBox(changes(w, h, [10, 10, 13, 13, 200]), w, h), null, 'a speck is no mouth');
  assert.equal(changedBox(new Uint8Array(w * h), w, h), null);
});

test('the oval keeps all that has changed: its fading begins outside of that', () => {
  const w = 416, h = 608, box = { x: 0.54, y: 0.31, rx: 0.03, ry: 0.012 };
  for (const feather of [0, 0.3, 0.4, 1]) {
    const o = around(box, feather);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) assert.ok(leftAt(reachOf(o, box.x + dx * box.rx, box.y + dy * box.ry, w, h), feather) > (feather > 0.8 ? 0.4 : 0.999), `${feather} ${dx} ${dy}`);
  }
});

test('the mouth is looked for in the lower face only: eyes that have changed along with it do not count', () => {
  const w = 416, h = 608, face = { ovals: [{ x: 0.5, y: 0.25, rx: 0.16, ry: 0.12, turn: 0 }], feather: 0.15 };
  const d = changes(w, h, [170, 140, 200, 160, 99], [200, 190, 220, 198, 99], [200, 400, 220, 420, 99]);
  const eyes = withinFace(d, w, h, face, false), mouth = withinFace(d, w, h, face, true), at = (l, x, y) => l[y * w + x];
  assert.deepEqual([at(eyes, 180, 150), at(eyes, 210, 194), at(eyes, 210, 410)], [99, 99, 0]);
  assert.deepEqual([at(mouth, 180, 150), at(mouth, 210, 194), at(mouth, 210, 410)], [0, 99, 0]);
});

test('the oval of an eye ends below a brow that was drawn anew beside its old place, and only then', () => {
  const w = 416, h = 608, eye = { x: 192 / w, y: 142 / h, rx: 21 / w, ry: 10 / h }, oval = around(eye, 0.3);
  const lid = [171, 132, 213, 152, 90], old = [180, 121, 204, 124, 60], anew = [180, 124, 204, 127, 60], none = new Uint8Array(w * h);
  const lighter = changes(w, h, [180, 121, 204, 124, 1]), top = (o) => (o.y - o.ry) * h, end = (o) => (o.y + o.ry) * h;
  assert.ok(top(oval) < 124, 'it would reach the brow');
  const kept = belowBrow(oval, eye, changes(w, h, lid, old, anew), lighter, w, h);
  assert.ok(top(kept) > 125 && top(kept) < 130, `${top(kept)}`);
  assert.ok(Math.abs(end(kept) - end(oval)) < 0.01, 'the lower end stays');
  assert.ok(leftAt(reachOf(kept, eye.x, 134 / h, w, h), 0.3) > 0.99, 'the eye is whole');
  assert.deepEqual(belowBrow(oval, eye, changes(w, h, lid), none, w, h), oval, 'no brow');
  // The fold of an open eye that is gone, or one that is new: it belongs to the eye.
  assert.deepEqual(belowBrow(oval, eye, changes(w, h, lid, anew), none, w, h), oval, 'a new line');
  assert.deepEqual(belowBrow(oval, eye, changes(w, h, lid, old), lighter, w, h), oval, 'a line that is gone');
});

test('what was finished by hand is told from what comes back from a service', () => {
  const w = 416, h = 608, FACE = { ovals: [{ x: 0.52, y: 0.185, rx: 0.165, ry: 0.116, turn: 0 }], feather: 0.15 };
  const EYES = { ovals: [0.44, 0.6].map((x) => ({ x, y: 0.18, rx: 0.08, ry: 0.036, turn: 0 })), feather: 0.3 }, rule = { given: FACE, use: EYES, most: areaOf(FACE) * 0.62, least: areaOf(EYES) };
  const painted = (cut) => Uint8Array.from({ length: w * h }, (_, i) => Math.round(255 * Math.max(...cut.ovals.map((o) => leftAt(reachOf(o, ((i % w) + 0.5) / w, (Math.floor(i / w) + 0.5) / h, w, h), cut.feather)))));
  const box = (...b) => changes(w, h, ...b.map((x) => [...x, 255])), is = (alpha, other = {}) => cutAlready(alpha, w, h, { ...rule, ...other });
  assert.equal(is(painted({ ovals: [{ x: 0.52, y: 0.17, rx: 0.15, ry: 0.06, turn: 8 }], feather: 0.5 })), true, 'both eyes in one soft oval');
  assert.equal(is(box([176, 40, 190, 56], [212, 40, 226, 56])), true, 'small, with hard edges, and elsewhere');
  assert.equal(is(painted(FACE)), false, 'the face, in the shape it was given'); assert.equal(is(painted({ ...FACE, feather: 0.5 }), { given: { ...FACE, feather: 0.5 }, most: 1 }), false, 'also with a wide edge');
  assert.equal(is(box([150, 60, 290, 190])), false, 'a head with hard edges'); assert.equal(is(box([100, 30, 320, 600])), false, 'a whole figure');
  assert.equal(is(box([150, 60, 290, 190]), { asked: false, most: 1 }), true, 'nothing was handed over: it was made elsewhere, whatever its edge is like');
  for (const made of [painted(FACE), painted({ ...FACE, feather: 0 }), painted(EYES), box([100, 30, 320, 600])]) assert.equal(is(made, { asked: false }), true, 'whatever its shape and size');
  assert.equal(is(new Uint8Array(w * h), { asked: false }), false, 'but for an empty one');
  assert.deepEqual([losesMuch(0.4, 0.01), losesMuch(0.4, 0.2), losesMuch(0.2, 0.01), losesMuch(0.4, 0.06, 0.07)], [true, false, false, true]);
  assert.equal(is(painted(EYES)), false, 'the eyes as they were given: cutting them again takes nothing away'); assert.equal(is(new Uint8Array(w * h)), false);
});

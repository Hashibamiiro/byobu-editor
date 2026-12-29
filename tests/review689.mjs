import test from 'node:test';
import assert from 'node:assert/strict';
import { blinkAt, blinkWeights, CLOSE, HOLD, OPEN } from '../src/core/liveSprite.ts';
import { eyesOf } from '../src/core/figure.ts';
import { cleanMotion, eyesAtRest, eyeStep, isStill, STILL, strengthOf, UTMOST } from '../src/core/poise.ts';
import { movedBy, parseMotionTag } from '../src/core/motionNow.ts';

const near = (a, b, by = 1e-9) => assert.ok(Math.abs(a - b) <= by, `${a} ${b}`);
const seeded = (n) => () => { n = (n * 16807) % 2147483647; return n / 2147483647; };

test('a lid sets off gently, and opens quickly at first', () => {
  near(blinkAt(CLOSE / 2), 0.5); near(blinkAt(CLOSE + HOLD), 1); near(blinkAt(CLOSE + HOLD + OPEN / 2), 0.0759, 1e-4); assert.equal(blinkAt(CLOSE + HOLD + OPEN), null);
  let was = 0; for (let t = 0; t < CLOSE; t += 0.001) { assert.ok(blinkAt(t) >= was); was = blinkAt(t); }
  was = 1; for (let t = CLOSE + HOLD; t < CLOSE + HOLD + OPEN; t += 0.001) { assert.ok(blinkAt(t) <= was && blinkAt(t) >= 0); was = blinkAt(t); }
});
test('nothing of the open eye shows through between half closed and closed', () => {
  near(blinkWeights(0.2).half, 0.417, 1e-3); assert.equal(blinkWeights(0.2).closed, 0); near(blinkWeights(0.55).half, 1); near(blinkWeights(0.55).closed, 0.15625); assert.deepEqual(blinkWeights(0.9), { half: 0, closed: 1 });
  let was = 0; for (let b = 0; b <= 1; b += 0.005) { const { half, closed } = blinkWeights(b), hidden = 1 - (1 - half) * (1 - closed); assert.ok(hidden >= was - 1e-9, String(b)); was = hidden; if (b >= 0.45) near(hidden, 1); }
});
test('eyes jump now and then, never far, whatever the frame rate', () => {
  for (const seed of [1, 7, 99]) {
    const rnd = seeded(seed), e = eyesAtRest(0, rnd); let jumps = 0;
    for (let t = 1 / 60; t < 60; t += 1 / 60) { const due = t >= e.next; eyeStep(e, t, 1 / 60, rnd); if (due) { jumps++; assert.ok(e.next - t > 0.4499 && e.next - t < 2.4001); } assert.ok(Math.abs(e.x) < 2 && Math.abs(e.y) < 2); }
    assert.ok(jumps > 25 && jumps < 134, String(jumps));
    const a = eyesAtRest(0, seeded(seed)), b = eyesAtRest(0, seeded(seed)), ra = seeded(seed + 1), rb = seeded(seed + 1);
    for (let k = 1; k <= 300; k++) { eyeStep(a, k / 30 - 1 / 60, 1 / 60, ra); eyeStep(a, k / 30, 1 / 60, ra); eyeStep(b, k / 30, 1 / 30, rb); }
    near(a.x, b.x, 0.2); near(a.y, b.y, 0.2);
  }
});

const W = 200, H = 100;
const drawn = (...spots) => { const d = new Float32Array(W * H); for (const [cx, cy, rx, ry, v = 120] of spots) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) d[y * W + x] = Math.max(d[y * W + x], v); return d; };
const is = (p, [cx, cy, rx, ry]) => { near(p.x * W, cx + 0.5, 0.6); near(p.y * H, cy + 0.5, 0.6); near(p.rx * W, rx + 1, 1); near(p.ry * H, ry + 1, 1); };
test('two eyes are told by what changes when they shut', () => {
  const l = [60, 50, 14, 8], r = [130, 54, 12, 7];
  let e = eyesOf(drawn(r, l), W, H); is(e.L, l); is(e.R, r);
  e = eyesOf(drawn([...l, 50], [...r, 50]), W, H); is(e.L, l); is(e.R, r);
  assert.equal(eyesOf(new Float32Array(W * H), W, H), null); assert.equal(eyesOf(drawn([60, 50, 2, 2]), W, H), null);
});
test('a brow above it, a speck, or the other half of it is no second eye', () => {
  const eye = [130, 54, 14, 8];
  let e = eyesOf(drawn(eye, [128, 36, 14, 4]), W, H); is(e.L, eye); assert.equal(e.R, null);
  e = eyesOf(drawn(eye, [50, 54, 3, 3]), W, H); is(e.L, eye); assert.equal(e.R, null);
  // A lock of hair, one or two dots wide, over the eye.
  const cut = drawn([60, 50, 14, 8], eye); for (let y = 0; y < H; y++) cut[y * W + 127] = 0;
  e = eyesOf(cut, W, H); is(e.L, [60, 50, 14, 8]); near(e.R.x * W, 130.5, 1); near(e.R.rx * W, 15, 1);
});

test('how much the eyes stir is set like the other movements', () => {
  assert.equal(strengthOf({}, 'eye'), 1); assert.deepEqual(cleanMotion({ eye: 9 }), { eye: UTMOST.eye }); assert.equal(strengthOf({ eye: 0 }, 'eye'), 0);
  assert.deepEqual(parseMotionTag('アキ:目=0.5', { a: { name: 'アキ' } }), { 'a:eye': 0.5 }); assert.equal(movedBy({ eye: 0 }, 'a', { 'a:eye': 3 }).eye, 0);
  // Stopped altogether by an older version, which knew nothing of the eyes.
  const { eye, ...before } = STILL; assert.equal(eye, 0); assert.equal(strengthOf(before, 'eye'), 0); assert.ok(isStill(before)); assert.equal(strengthOf({ ...before, eye: 1 }, 'eye'), 1); assert.equal(strengthOf({ ...before, breath: 0.5 }, 'eye'), 1);
});

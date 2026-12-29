import assert from 'node:assert/strict';
import test from 'node:test';
import { bodyOf, chestOf, headOf, inward, partsOf, swellShift } from '../src/core/figure.ts';
import { cleanMotion, drawn, isStill, Poise, REST, STILL, USUAL } from '../src/core/poise.ts';
import { blinkAt, CLOSE, DOUBLE_GAP, HOLD, OPEN, Rhythm, swellFor, waitFor } from '../src/core/liveSprite.ts';
import { canPick, confirmPicks, pickOption, sanitizeWorldScenes, startPlay, stepsFor, tellOf } from '../src/core/worldScene.ts';

const seeded = (n) => () => { n = (Math.imul(n, 1664525) + 1013904223) >>> 0; return n / 2 ** 32; };
const near = (a, b, by = 1e-9, why = '') => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b} ${why}`);

/* ---------- blinking ---------- */
test('the time between two blinks is never quite the same, nor very long', () => {
  const rnd = seeded(7), all = Array.from({ length: 10000 }, () => waitFor(rnd)).sort((a, b) => a - b), part = (f) => all.filter(f).length / all.length;
  assert.ok(all[0] >= 2.5 && all.at(-1) <= 9); near(all[5000], 4.5, 0.2);
  assert.ok(part((t) => t < 3) > 0.08 && part((t) => t < 3) < 0.2); assert.ok(part((t) => t > 7) > 0.03 && part((t) => t > 7) < 0.13);
});
test('now and then the eyes close twice, never three times', () => {
  const rhythm = new Rhythm(0, 0, 1, seeded(3)), full = CLOSE + HOLD + OPEN, starts = [];
  let before = 0, most = 0;
  for (let i = 0; i < 60 * 3600; i++) {
    const t = i / 60, now = rhythm.blink(t);
    if (now && !before) { starts.push(t); most = 0; }
    most = Math.max(most, now);
    if (!now && before) assert.ok(most > 0.75, 'closed');
    before = now;
  }
  const gaps = starts.slice(1).map((t, i) => t - starts[i] - full), twice = gaps.map((g) => g < 1);
  for (const [i, g] of gaps.entries()) if (twice[i]) { near(g, DOUBLE_GAP, 2 / 60); assert.ok(!twice[i + 1], 'three in a row'); } else assert.ok(g > 2.5 - 2 / 60 && g < 9.1, String(g));
  const share = twice.filter(Boolean).length / twice.filter((x) => !x).length; assert.ok(share > 0.05 && share < 0.12, String(share));
  assert.equal(blinkAt(full), null);
});
test('a page that has slept does not make up for the blinks it missed', () => {
  const rhythm = new Rhythm(0, 0, 1, () => 0.5); assert.equal(rhythm.blink(500), 0); assert.ok(rhythm.blink(500 + CLOSE / 2) > 0.4); assert.equal(rhythm.blink(501), 0); assert.equal(rhythm.blink(503), 0);
});

/* ---------- what an outline tells ---------- */
const W = 96, H = 140;
const figure = (inside, w = W, h = H) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(x, y)) data[(y * w + x) * 4 + 3] = 255; return bodyOf(data, w, h); };
const body = (x, y) => (y >= 40 && x >= 30 && x < 66) || Math.hypot(x - 48, y - 24) < 14;
const strand = (x, y) => y >= 60 && y < 110 && x >= 66 && x < 90 && Math.abs(y - 60 - (x - 66) * 1.6) < 3;
const loose = (b, x, y) => b.mask.data[(y * W + x) * 4], near8 = (b, x, y) => b.mask.data[(y * W + x) * 4 + 1], solid = (b, x, y) => b.mask.data[(y * W + x) * 4 + 2];
test('what is thin and far from the body is loose; the body and the head are not', () => {
  const b = figure((x, y) => body(x, y) || strand(x, y));
  assert.equal(loose(b, 48, 80), 0); assert.equal(loose(b, 48, 24), 0); assert.ok(loose(b, 84, 89) > 170, String(loose(b, 84, 89)));
  assert.ok(loose(b, 74, 73) < loose(b, 86, 92)); assert.ok(near8(b, 48, 90) > near8(b, 32, 90)); assert.deepEqual([solid(b, 48, 80), solid(b, 5, 5)], [255, 0]);
  // The empty place beside a strand moves with it, or it would tear.
  assert.ok(Math.abs(loose(b, 84, 89) - loose(b, 84, 84)) < 60);
});
test('a figure cut off by the frame is not thought to end there', () => {
  assert.deepEqual([...inward([1, 1, 1, 1, 1, 1, 1, 1, 0], 3, 3)].map((n) => Math.round(n * 100)), [283, 241, 200, 241, 141, 100, 200, 100, 0]);
});
test('a picture with a background does not move, and an empty one breaks nothing', () => {
  assert.equal(figure(() => true).whole, true); assert.equal(figure(() => false).whole, true); assert.equal(bodyOf([], 0, 0).whole, true);
  assert.deepEqual(partsOf([], 0.3, 0.6).chest.x, 0.5); assert.ok(headOf(figure(() => false), 0.3).r > 0);
});
test('the chest is found from both edges', () => {
  const b = figure((x, y) => x >= 70 && x < 130 && y >= 30, 200, 300), chest = chestOf(b.rows, 0.3, 0.62);
  near(chest.axis, 0.5, 0.01); near(chest.reach, 0.075, 0.005); near(chest.peak, 0.444, 1e-9);
  assert.equal(chestOf(figure((x, y) => y < 30, 200, 300).rows, 0.3, 0.62), null); assert.equal(chestOf(figure((x, y) => y > 20, 200, 300).rows, 0.3, 0.62), null);
  for (const [from, to] of [[0.1, 0.4], [0.5, 0.9]]) { const { peak } = chestOf(b.rows, from, to); assert.ok(peak > from && peak < to); }
  const { chest: c, hip } = partsOf(b.rows, 0.3, 0.62); near(c.y, 0.428); near(hip.y, 0.732); near(c.rx, 0.1125, 0.003); near(hip.ry, 0.096);
});
test('a breath widens the chest to both sides alike, and nothing else', () => {
  const ribs = { axis: 0.5, reach: 0.1, peak: 0.444 }, at = (x, y) => swellShift(x, y, ribs, [0.3, 0.62], 0.008);
  for (const y of [0, 0.2, 0.3, 0.62, 0.9]) near(at(0.57, y), 0);
  near(at(0.5, 0.444), 0); near(at(0.5 + 0.0707, 0.444), 0.429 * 0.008, 1e-5); near(at(0.4, 0.44), -at(0.6, 0.44));
  for (let x = 0; x <= 1; x += 0.01) assert.ok(Math.abs(at(x, 0.444)) <= 0.429 * 0.008 + 1e-5);
  const wide = 0.429 * 2 * swellFor(832) * 832; assert.ok(wide > 4 && wide < 8, String(wide)); assert.ok(swellFor(100) > swellFor(832));
});
test('the head is around the eyes, or above the shoulders', () => {
  const b = figure(body), told = headOf(b, 0.32, [0.4, 0.15, 0.6, 0.2]), guessed = headOf(b, 0.32);
  near(told.x, 0.5); near(told.y, 0.175); near(guessed.x, 0.5, 0.02); assert.ok(guessed.y > b.top && guessed.y < 0.32 && guessed.r > 0.04);
});

/* ---------- how one stands ---------- */
const around = (motion = {}, more = {}) => ({ motion, breath: 0, seen: null, chestAt: 0.43, hipAt: 0.6, ...more });
const run = (poise, from, to, how, see = () => {}) => { let p; for (let t = from; t < to; t += 1 / 30) see(p = poise.at(t, typeof how === 'function' ? how(t) : how), t); return p; };
test('a spring comes to its place whatever the steps, a loose one past it', () => {
  const to = (rate, damping, step) => { const s = { at: 0, speed: 0 }; let most = 0; for (let t = 0; t < 4; t += step) { drawn(s, 1, step, rate, damping); most = Math.max(most, s.at); } return [s.at, most]; };
  for (const step of [1 / 60, 1 / 30, 0.2, 1]) near(to(4.6, 1, step)[0], 1, 0.01, `step ${step}`);
  assert.ok(to(4.6, 1, 1 / 60)[1] < 1.001); assert.ok(to(12, 0.32, 1 / 60)[1] > 1.2); assert.ok(to(6.5, 0.45, 1 / 60)[1] < to(12, 0.32, 1 / 60)[1]);
});
test('everything it does is small and never jumps', () => {
  const most = {}, step = {}; let last = null;
  run(new Poise(seeded(11)), 0, 600, around({ head: 0.35, sway: 1 }), (p) => { for (const k of Object.keys(REST)) { most[k] = Math.max(most[k] ?? 0, Math.abs(p[k])); if (last) step[k] = Math.max(step[k] ?? 0, Math.abs(p[k] - last[k])); } last = p; });
  // Of a picture 1216 high: no part of it goes further than some pixels, nor more than one in a frame.
  assert.ok(Math.max(...Object.values(most)) * 1216 < 20, JSON.stringify(most)); assert.ok(Math.max(...Object.values(step)) * 1216 < 1, JSON.stringify(step));
  for (const k of ['turnX', 'tilt', 'hairFar', 'lean', 'wind', 'hipX']) assert.ok(most[k] * 1216 > 0.5, `${k} ${most[k]}`);
  for (const k of ['shiftX', 'shiftY']) assert.equal(most[k], 0, 'only for the pointer');
});
test('it begins from rest, also after it was away, and answers twice alike', () => {
  const poise = new Poise(seeded(5)), first = poise.at(100, around()); for (const k of Object.keys(REST)) near(first[k], 0, 1e-4, k);
  run(poise, 100, 130, around()); const again = poise.at(200, around()); for (const k of Object.keys(REST)) near(again[k], 0, 1e-4, k);
  assert.equal(poise.at(200, around()), again);
});
test('it turns to the pointer, and away again', () => {
  const poise = new Poise(seeded(5)), motion = { glance: false, lean: 0, head: 0.35 }, seen = { x: 1, y: -0.5 }; run(poise, 0, 3, around(motion, { seen }));
  const there = poise.at(3.1, around(motion, { seen })); assert.ok(there.turnX > 0.003 && there.turnY < 0 && there.shiftX > 0.005, JSON.stringify(there));
  const back = run(poise, 3.2, 12, around(motion)); near(back.turnX, 0, 1e-5); near(back.shiftX, 0, 1e-5);
});
test('the chest follows a breath a little late and sinks past; the hips are slower', () => {
  const poise = new Poise(seeded(2)), motion = { lean: 0, head: 0 }, all = []; run(poise, 0, 8, (t) => around(motion, { breath: t < 1 ? 0 : t < 3 ? 1 : 0 }), (p, t) => all.push([t, -p.chestY]));
  const most = Math.max(...all.map((x) => x[1])), least = Math.min(...all.filter((x) => x[0] > 3).map((x) => x[1])); assert.ok(most > 0.0038 && most < 0.007 && least < 0 && least > -0.003, `${most} ${least}`); near(all.at(-1)[1], 0, 1e-4);
});
test('each kind of movement can be stopped alone, and all together', () => {
  const all = (motion, seen = null) => { const most = {}; run(new Poise(seeded(9)), 0, 60, around(motion, { seen, breath: 0.5 }), (p) => { for (const k of Object.keys(REST)) most[k] = Math.max(most[k] ?? 0, Math.abs(p[k])); }); return Object.keys(most).filter((k) => most[k] > 1e-9); };
  const usual = all({});
  assert.deepEqual(all({ head: 0 }), usual.filter((k) => !/turn|tilt|hair/.test(k))); assert.deepEqual(all({ sway: 0 }), usual.filter((k) => !/wind|hair/.test(k)), 'bare arms');
  assert.deepEqual(all({ chest: 0 }), usual.filter((k) => !/chest/.test(k))); assert.deepEqual(all({ hip: 0 }), usual.filter((k) => !/hip/.test(k))); assert.deepEqual(all(STILL), []);
});
test('what is written down about it is checked, and stays as it was', () => {
  assert.equal(cleanMotion({ head: 'x', look: 'up', glance: true, chestPart: { x: 1 } }), undefined);
  assert.deepEqual(cleanMotion({ head: 9, sway: -1, lean: 1.23456, hip: 3, look: 'all', glance: false, chestPart: { x: -1, y: 2, rx: 0, ry: 0.2, z: 1 }, other: 1 }), { glance: false, head: 2, sway: 0, lean: 1.235, hip: 2.5, look: 'all', chestPart: { x: 0, y: 1, rx: 0.02, ry: 0.2 } });
  for (const m of [{ breath: false, shoulder: 0.25 }, STILL, { head: USUAL.head, hipPart: { x: 0.5, y: 0.6, rx: 0.2, ry: 0.1 } }]) assert.deepEqual(cleanMotion(JSON.parse(JSON.stringify(m))), m);
  assert.ok(isStill(STILL) && !isStill({ breath: false, blink: false }));
});

/* ---------- one sip after another ---------- */
const TEA = () => sanitizeWorldScenes([{ id: 's', actor: 'a', backdrop: 'b', axes: [
  { id: 'tea', label: '茶', act: true, options: [{ id: 'green', label: '煎茶' }, { id: 'roast', label: 'ほうじ茶' }] },
  { id: 'drink', label: '飲', act: true, after: 'tea', options: [
    { id: 'sip', label: '飲む', stays: true, tell: '{after}を一口。', steps: [{ sounds: [{ audio: 'a' }], turn: 'each' }, { sounds: [{ audio: 'b' }], turn: 'each' }, { voice: { text: '若い' }, only: 'green', turn: 'first' }, { voice: { text: 'お日さま' }, only: 'roast', turn: 'first' }] },
    { id: 'done', label: '飲み終える', needs: 'sip', steps: [{ voice: { text: '渋い' }, turn: 'each' }, { voice: { text: '雪' }, turn: 'each' }] }] }] }])[0];
test('one can sip as often as one likes, and put the cup down after the first', () => {
  const scene = TEA(); assert.deepEqual(sanitizeWorldScenes([scene]), [scene]); const [tea, drink] = scene.axes, [sip, done] = drink.options;
  let play = startPlay(scene); const can = (o) => canPick(scene, play, drink, o);
  const go = (axis, id) => { const picks = { [axis]: id }, out = stepsFor(scene, play, picks, false).map((s) => s.voice?.text ?? s.sounds[0].audio).join(' '), tell = tellOf(scene, picks, play); play = pickOption(scene, play, axis, id); return [out, tell]; };
  assert.deepEqual([can(sip), can(done)], [false, false]); go('tea', 'green'); assert.deepEqual([can(sip), can(done)], [true, false]); assert.equal(pickOption(scene, play, 'drink', 'done'), play);
  assert.deepEqual(go('drink', 'sip'), ['a 若い', '煎茶を一口。']); assert.deepEqual([can(sip), can(done)], [true, true]); assert.equal(go('drink', 'sip')[0], 'b'); assert.equal(go('drink', 'sip')[0], 'a');
  assert.equal(go('drink', 'done')[0], '渋い'); assert.deepEqual([can(sip), can(done)], [false, false]);
  go('tea', 'roast'); assert.equal(can(done), false); assert.equal(go('drink', 'sip')[0], 'a お日さま'); go('tea', 'green'); assert.equal(can(done), false, 'poured anew'); assert.equal(go('drink', 'sip')[0], 'a 若い'); assert.equal(go('drink', 'done')[0], '雪', 'the second time with this tea'); assert.equal(tea.options.length, 2);
});
test('what an option needs is found again, or no longer asked for', () => {
  const [scene] = sanitizeWorldScenes([{ id: 's', actor: 'a', axes: [{ id: 'x', act: true, applyMode: 'confirm', options: [{ id: 'one', needs: 'one', stays: true }, { id: 'two', needs: 'one' }, { id: 'three', needs: 'gone' }] }] }]), axis = scene.axes[0];
  assert.deepEqual(axis.options.map((o) => [o.needs, o.stays]), [[undefined, undefined], ['one', undefined], ['gone', undefined]]);
  let play = startPlay(scene); assert.deepEqual(axis.options.map((o) => canPick(scene, play, axis, o)), [true, false, true]); play = confirmPicks(scene, pickOption(scene, play, 'x', 'one')); assert.equal(canPick(scene, play, axis, axis.options[1]), true);
});
test('a choice of moods stays one, also when something is said', () => {
  const [scene] = sanitizeWorldScenes([{ id: 's', actor: 'a', axes: [{ id: 'mood', options: [{ id: 'calm', expression: 'calm', steps: [{ voice: { text: 'ふう。' } }] }, { id: 'glad', expression: 'glad' }] }] }]);
  assert.equal(scene.axes[0].act, undefined); assert.deepEqual(startPlay(scene).chosen, { mood: 'calm' });
});

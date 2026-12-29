import assert from 'node:assert/strict';
import test from 'node:test';
import { FRAMES, LEAST, listen, mouthOf as said, pretended, ROUND, shapes, SHUT, SLIGHT, speaks, WIDE } from '../src/core/mouth.ts';
import { blinksFor, facesOn, isOverlay, lipsFor, lipState, mergeFaces, overlayName, successorName } from '../src/core/faceParts.ts';
import { guessBlink, guessOverlay } from '../src/core/castManager.ts';
import { partsAmong } from '../src/core/outfitMotion.ts';
import { cleanMotion, isStill, STILL, strengthOf } from '../src/core/poise.ts';
import { movedBy, parseMotionTag } from '../src/core/motionNow.ts';

const clip = (seconds, f, rate = 24000, channels = 1) => { const data = Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => f(i / rate)); return { numberOfChannels: channels, sampleRate: rate, duration: data.length / rate, getChannelData: () => data }; };
const hz = (t, n) => Math.sin(2 * Math.PI * n * t), ah = (t) => 0.25 * hz(t, 250) + 0.35 * hz(t, 800) + 0.25 * hz(t, 2200), oo = (t) => 0.5 * hz(t, 300) + 0.08 * hz(t, 700);
/** Syllables, five in a second; a rest from 1.2 to 1.8. */
const voice = (loud = 1, rate = 24000, channels = 1) => clip(3, (t) => (t > 1.2 && t < 1.8 ? 0 : loud * Math.max(0, Math.sin(((t * 5) % 1) * Math.PI)) ** 0.7 * (Math.floor(t * 5) % 3 === 2 ? oo(t) : ah(t))), rate, channels);
const at = (s, a, b) => new Set(s.slice(Math.round(a * FRAMES), Math.round(b * FRAMES))), runs = (s) => { const out = []; for (const v of s) { if (out.at(-1)?.[0] === v) out.at(-1)[1]++; else out.push([v, 1]); } return out; };

test('a mouth opens with the voice, rounds with dark sounds, and shuts while it rests', () => {
  const s = shapes(listen(voice()));
  assert.equal(s.length, 3 * FRAMES); for (const shape of [SLIGHT, WIDE, ROUND]) assert.ok(at(s, 0, 1.2).has(shape), String(shape));
  assert.deepEqual([...at(s, 1.26, 1.72)], [SHUT]); assert.ok(at(s, 1.9, 2.6).has(WIDE));
  assert.ok(at(s, 0.46, 0.54).has(ROUND), 'the third syllable is a dark one'); assert.ok(!at(s, 0.05, 0.35).has(ROUND));
});
test('however loud it was recorded, at whatever rate, on one channel or two', () => {
  const as = [...shapes(listen(voice()))].join('');
  for (const other of [voice(0.05), voice(0.4), voice(1, 24000, 2)]) assert.equal([...shapes(listen(other))].join(''), as);
  const fine = shapes(listen(voice(1, 48000))); assert.ok([...fine].filter((v, i) => v !== Number(as[i])).length < fine.length * 0.06);
});
test('silence, hum, an empty clip and one of a few samples do no harm', () => {
  for (const c of [clip(1, () => 0), clip(1, (t) => 0.0005 * hz(t, 50)), clip(0, () => 0)]) assert.ok([...shapes(listen(c))].every((v) => v === SHUT));
  assert.equal(shapes(listen(clip(0.0005, () => 1))).length, 1);
  assert.ok([...shapes(listen(clip(1, () => NaN)))].every((v) => v === SHUT));
});
test('only the part that is heard counts', () => {
  const whole = voice(), part = listen(whole, 1.2, 0.6); assert.equal(part.open.length, 36); assert.ok([...shapes(part)].every((v) => v === SHUT)); assert.ok(at(shapes(listen(whole, 1.8, 0.8)), 0, 0.8).has(WIDE));
});
test('no shape is only a flicker, and within a word the mouth does not go back to that of the picture', () => {
  const s = shapes(listen(voice())); for (const [v, n] of runs(s).slice(0, -1)) assert.ok(n >= LEAST, `${v} for ${n}`);
  assert.ok(!at(s, 0.1, 1.05).has(SHUT)); assert.ok(runs(s.slice(0, 66)).length >= 8, 'but it does not stay open, either');
});
test('told to open less it opens less, and at none it stays shut', () => {
  const v = listen(voice()), share = (k) => shapes(v, k).filter((x) => x === WIDE).length; assert.ok(share(0.5) < share(1) && share(1) <= share(1.6)); assert.ok(shapes(v, 0).every((x) => x === SHUT)); assert.ok(new Set(shapes(pretended())).size === 4 || new Set(shapes(pretended())).size === 3);
});
test('only the one whose voice it is, only as long as it lasts, and heard but once', () => {
  const mouthOf = (who, strength) => { const m = said(who, strength); return m && m.seen.some((v) => v > 0) ? WIDE : SHUT; };
  let heard = 0, now = 0.1; const speech = () => { heard += 1; return listen(voice()); }, end = speaks({ who: 'w:a', speech, at: () => now });
  assert.equal(mouthOf('w:b', 1), SHUT); assert.equal(heard, 0, 'nobody has a mouth for it'); for (now = 0; now < 1; now += 0.01) mouthOf('w:a', 1); assert.equal(heard, 1); now = 0.1; assert.notEqual(mouthOf('w:a', 1), SHUT); assert.equal(mouthOf('w:a', 0), SHUT);
  const was = now; now = null; assert.equal(mouthOf('w:a', 1), SHUT, 'held up'); now = was; const next = speaks({ who: 'w:b', speech, at: () => 0.1 }); end(); assert.notEqual(mouthOf('w:b', 1), SHUT, 'the end of one is not that of the next'); assert.equal(mouthOf('w:a', 1), SHUT); next(); assert.equal(mouthOf('w:b', 1), SHUT); now = 99;
});

const actor = { expressions: { normal: 'aki_standing_normal.avif', happy: 'aki_standing_happy_patch_1.avif', fist: 'aki_rock.avif' }, faces: ['aki_standing_normal.avif', 'aki_standing_normal_blink1.avif', 'aki_standing_normal_blink2.avif', ...[1, 2, 3].flatMap((n) => [`aki_standing_normal_lip${n}.avif`, `aki_standing_happy_lip${n}.avif`])] };
test('a mouth belongs to its picture by name, as eyes do, and neither is taken for the other', () => {
  assert.deepEqual(lipsFor(actor, 'aki_standing_normal.avif'), { slight: 'aki_standing_normal_lip1.avif', open: 'aki_standing_normal_lip2.avif', round: 'aki_standing_normal_lip3.avif' }); assert.equal(lipsFor(actor, 'aki_standing_happy_patch_1.avif').open, 'aki_standing_happy_lip2.avif'); assert.deepEqual(lipsFor(actor, 'aki_rock.avif'), {});
  assert.deepEqual(blinksFor(actor, 'aki_standing_normal.avif'), { half: 'aki_standing_normal_blink1.avif', closed: 'aki_standing_normal_blink2.avif' }); assert.deepEqual(blinksFor(actor, 'aki_standing_normal_lip2.avif'), {}); assert.deepEqual(lipsFor({ faces: ['a_lip1.png', 'a_lip3.png'] }, 'a.png'), {}, 'not without an open one'); assert.equal(lipsFor({ faces: ['a_lip2.png'] }, 'a.png').open, 'a_lip2.png');
  assert.equal(lipState('x_LIP3_2.png'), 'round'); assert.equal(lipState('x_lip4.png'), undefined); assert.equal(lipState('tulip1.png'), undefined); assert.ok(isOverlay('a_blink1.png') && isOverlay('a_lip1.png') && !isOverlay('a_patch.png')); assert.equal(overlayName('aki_standing_happy_patch_1.avif', 'round', 'png'), 'aki_standing_happy_lip3.png'); assert.equal(overlayName('a.png', 'closed', 'png'), 'a_blink2.png');
});
test('it is kept with the picture, replaced by a new one, and goes with it', () => {
  const all = mergeFaces(actor.faces, ['aki_standing_happy_lip2_1.avif'], actor.expressions); assert.ok(all.includes('aki_standing_happy_lip2_1.avif') && !all.includes('aki_standing_happy_lip2.avif') && all.includes('aki_standing_normal_lip2.avif') && all.includes('aki_standing_normal_blink2.avif'));
  assert.ok(!mergeFaces(actor.faces, [], { normal: 'aki_standing_normal.avif' }).some((n) => /happy_lip/.test(n))); assert.equal(successorName({ faces: ['old_lip2.png'], expressions: { normal: 'old.png' } }, 'old.png', 'new.png', 'png'), 'old_normal.png'); assert.equal(lipsFor({ expressions: { normal: 'old_normal.png' }, faces: ['old_lip2.png'] }, 'old_normal.png').open, 'old_lip2.png');
  assert.deepEqual(partsAmong(actor.faces, 'aki_standing_normal.avif').filter((n) => /lip/.test(n)).length, 3); assert.deepEqual(facesOn(actor, 'aki_standing_normal.avif'), []);
});
test('files are told by their names', () => { assert.deepEqual(guessOverlay('aki_angry_lip2.png', 'aki'), { state: 'open', expression: 'angry' }); assert.deepEqual(guessOverlay('normal_blink1.png'), { state: 'half', expression: 'normal' }); assert.equal(guessBlink('aki_angry_lip2.png', 'aki'), null); assert.equal(guessOverlay('angry.png'), null); });
test('how far it opens is set like the other movements', () => {
  assert.equal(strengthOf({}, 'mouth'), 1); assert.deepEqual(cleanMotion({ mouth: 9 }), { mouth: 2 }); assert.ok(isStill(STILL) && !isStill({ ...STILL, mouth: 1 })); assert.deepEqual(parseMotionTag('アキ:口=0.5', { a: { name: 'アキ' } }), { 'a:mouth': 0.5 }); assert.equal(movedBy({}, 'a', { 'a:mouth': 0.5 }).mouth, 0.5); assert.equal(movedBy({ mouth: 0 }, 'a', { 'a:mouth': 3 }).mouth, 0);
});

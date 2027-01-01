// Findings of the independent 6.5.8 reviews, figures that breathe and blink, and the request for their eyes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blinkName, blinksFor, blinkState, facePartBases, isBlink, isFacePart, mergeFaces, ownsPicture, successorName, tellFacePart } from '../src/core/faceParts.ts';
import { blinkAt, blinkWeights, breathAt, cleanMotion, pictureBox } from '../src/core/liveSprite.ts';
import { driftOf, tunePixels } from '../src/core/patchTune.ts';
import { guessBlink, planAddActor, planUpdateActor } from '../src/core/castManager.ts';
import { canDeleteAsset } from '../src/core/assetTrashModel.ts';
import { optionalImages } from '../src/core/packed.ts';
import { blinkBrief } from '../src/core/externalArt.ts';
import { buildNovelAiPayload, generateImage } from '../src/core/imageGenClient.ts';
import { sanitizeImageGenConfig } from '../src/core/imageGenConfig.ts';
import { confirmPicks, isGameHand, liveScenes, pickOption, sanitizeWorldScenes, sceneStage, sceneTemplate, startPlay } from '../src/core/worldScene.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/* ---------- reviews ---------- */
test('a picture that has been replaced is not kept for the faces', () => {
  const angry = 'aki_standing_angry_patch.png', old = 'aki_standing_normal.png', next = 'aki_standing_normal_1.png';
  assert.deepEqual(mergeFaces([old], [], { normal: next, angry }, { normal: old, angry }), [next]);
  // The same for a work in which both were written down.
  assert.deepEqual(mergeFaces([old, next], [], { normal: next, angry }), [next]);
  // Without another one to go on, the face stays on what it was made for.
  assert.deepEqual(mergeFaces([old], [], { normal: 'other.png', angry }, { normal: old, angry }), [old]);
  // Two that are both worn are both kept.
  assert.deepEqual(mergeFaces([], [], { normal: next, angry }, undefined, { 制服: old }), [next]);
  assert.deepEqual(facePartBases(angry, [old, next]), [old, next]);
  assert.match(read('src/store/useViewerStore.ts'), /assetResolver\.worn = [\s\S]{0,300}\.\.\.OUTFIT_KEYS\.map/);
});
test('a picture with a background tells nothing about the size of the figure', () => {
  const of = (share, bottom) => ({ width: 832, height: 1216, share, bottom });
  assert.equal(tellFacePart(of(0.38, 0.88), of(1, 1)), 'whole');
  assert.equal(tellFacePart(of(0.12, 0.33), of(1, 1)), 'part');
  assert.equal(tellFacePart(of(0.12, 0.33), of(0.5, 1)), 'part');
});
test('the lighter model gets nothing that it does not take', () => {
  const ask = (model, more) => buildNovelAiPayload({ prompt: 'p', negativePrompt: 'bad hands', width: 832, height: 1216, seed: 1, model, cfgRescale: 0.45, characters: [{ caption: 'girl', negative: 'hat' }], ...more }).parameters;
  const light = ask('nai-diffusion-5-full-medium'), full = ask('nai-diffusion-5-full');
  assert.deepEqual([light.cfg_rescale, light.negative_prompt, light.v4_negative_prompt.caption.base_caption, light.v4_negative_prompt.caption.char_captions[0].char_caption], [0, '', '', '']);
  assert.deepEqual([full.cfg_rescale, full.negative_prompt, full.v4_negative_prompt.caption.base_caption], [0.45, 'bad hands', 'bad hands']);
  assert.equal(ask('nai-diffusion-5-full', { transparent: true }).straight_alpha, true);
  assert.equal(full.straight_alpha, undefined);
  assert.equal(ask('nai-diffusion-4-5-full', { transparent: true }).straight_alpha, undefined);
});
test('NovelAI is asked at its own address, and whoever kept /nai learns why it fails', async () => {
  const preset = sanitizeImageGenConfig(null).presets.find((p) => p.provider === 'novelai');
  assert.equal(preset.baseUrl, 'https://image.novelai.net');
  const real = globalThis.fetch;
  try {
    for (const answer of [() => new Response('<!doctype html>', { status: 200, headers: { 'Content-Type': 'text/html' } }), () => new Response('', { status: 404 }), () => new Response('', { status: 405 })]) {
      globalThis.fetch = async () => answer();
      await assert.rejects(generateImage({ ...preset, baseUrl: '/nai' }, 'k', { prompt: 'p' }), /https:\/\/image\.novelai\.net/);
    }
    globalThis.fetch = async () => new Response('no', { status: 401 });
    await assert.rejects(generateImage({ ...preset, baseUrl: '/nai' }, 'k', { prompt: 'p' }), /401/);
  } finally { globalThis.fetch = real; }
});

test('a picture given in place of another is named so that the faces go on it', () => {
  const actor = { expressions: { normal: 'aki_default_standing_normal.avif', angry: 'aki_default_standing_angry_patch.avif' }, faces: ['alice_blink2.png'] };
  assert.equal(successorName(actor, 'aki_default_standing_normal.avif', 'a_standing_normal.png', 'png'), 'aki_default_standing_normal.png');
  assert.equal(successorName(actor, 'aki_default_standing_normal.avif', 'aki_default_standing_normal.png', 'png'), '');
  assert.equal(successorName({ expressions: { normal: 'x.png', angry: 'y.png' } }, 'x.png', 'a_standing_normal.png', 'png'), '');
  assert.equal(successorName(actor, undefined, 'a.png', 'png'), '');
  const next = successorName(actor, 'alice.png', 'a_standing_normal.png', 'webp'); assert.equal(next, 'alice_normal.webp');
  assert.equal(blinksFor(actor, next).closed, 'alice_blink2.png'); assert.equal(blinksFor(actor, 'alice_normal_1.webp').closed, 'alice_blink2.png');
});

/* ---------- eyes ---------- */
test('eyes belong to one picture, told by its name', () => {
  const faces = ['a_standing_normal_blink1.avif', 'a_standing_normal_blink2.avif', 'a_standing_angry_blink2.avif', 'a_uniform_standing_normal_blink2.avif', 'a_standing_sad_blink1.avif'];
  const eyes = (name) => blinksFor({ faces }, name);
  assert.deepEqual(eyes('a_standing_normal.png'), { half: faces[0], closed: faces[1] });
  assert.deepEqual(eyes('A_standing_normal_transparent.png'), { half: faces[0], closed: faces[1] });
  assert.deepEqual(eyes('a_standing_angry_patch.avif'), { half: undefined, closed: faces[2] });
  assert.deepEqual(eyes('a_standing_angry.avif'), { half: undefined, closed: faces[2] });
  assert.deepEqual(eyes('a_uniform_standing_normal.png'), { half: undefined, closed: faces[3] });
  // Half closed alone is no blink; and nothing for others.
  for (const none of ['a_standing_sad_patch.png', 'a_standing_happy_patch.png', 'b_standing_normal.png', '', faces[1]]) assert.deepEqual(eyes(none), {}, none);
  // A picture that has taken the place of another keeps its eyes; its own come first.
  assert.equal(eyes('a_standing_normal_1.png').closed, faces[1]);
  assert.equal(blinksFor({ faces: [...faces, 'a_standing_normal_1_blink2.png'] }, 'a_standing_normal_1.png').closed, 'a_standing_normal_1_blink2.png');
  for (const picture of ['a_standing_normal.png', 'a_standing_angry_patch.webp', 'アキ.png', 'a b_transparent.png']) for (const state of ['half', 'closed']) {
    const name = blinkName(picture, state, 'webp');
    assert.equal(blinkState(name), state); assert.equal(isFacePart(name), false);
    assert.equal(blinksFor({ faces: [blinkName(picture, 'half', 'webp'), blinkName(picture, 'closed', 'webp')] }, picture)[state], name, picture);
  }
  assert.equal(isBlink('blink.png'), false);
  assert.deepEqual(guessBlink('atrament_default_standing_angry_blink1.avif', 'atrament'), { state: 'half', expression: 'angry' });
  assert.deepEqual(guessBlink('x_normal_blink2 .png'.replace(' ', ''), 'x'), { state: 'closed', expression: 'normal' });
  assert.equal(guessBlink('angry.png'), null);
});
test('eyes stay with the character for as long as their picture does', () => {
  const start = planAddActor({ cast: {}, lines: [{ speaker: 'narrator', text: 'x' }] }, { id: 'a', name: 'A', slot: 1, voice: '', expressions: { normal: 'a_standing_normal.png', angry: 'a_standing_angry_patch.png' },
    faces: ['a_standing_normal_blink1.png', 'a_standing_normal_blink2.png', 'a_standing_angry_blink2.png', 'nobody_blink2.png'], motion: { shoulder: 0.25, breath: true, other: 1 } });
  const cast = (s) => s.cast.a, input = (more) => ({ name: 'A', slot: 1, voice: '', expressions: cast(start.script).expressions, ...more });
  assert.deepEqual(cast(start.script).faces, ['a_standing_normal.png', 'a_standing_normal_blink1.png', 'a_standing_normal_blink2.png', 'a_standing_angry_blink2.png']);
  assert.deepEqual(cast(start.script).motion, { shoulder: 0.25 });
  // Whoever says nothing about them leaves them alone.
  let next = planUpdateActor(start.script, 'a', input({ name: 'B' })).script;
  assert.deepEqual([cast(next).faces, cast(next).motion], [cast(start.script).faces, { shoulder: 0.25 }]);
  next = planUpdateActor(start.script, 'a', input({ expressions: { normal: 'a_standing_normal.png' }, motion: null })).script;
  assert.deepEqual([cast(next).faces, cast(next).motion], [['a_standing_normal_blink1.png', 'a_standing_normal_blink2.png'], undefined]);
  next = planUpdateActor(start.script, 'a', input({ removeFaces: ['a_standing_normal_blink1.png'], faces: ['a_standing_normal_blink2_1.webp'] })).script;
  assert.deepEqual(blinksFor(cast(next), 'a_standing_normal.png'), { half: undefined, closed: 'a_standing_normal_blink2_1.webp' });
  const card = { data: { extensions: { byobu: start.script } } };
  for (const name of cast(start.script).faces) assert.equal(canDeleteAsset(card, name).ok, false, name);
  assert.deepEqual(optionalImages([...cast(start.script).faces, 'loose_blink2.png'].map((name) => ({ name, mime: 'image/png' })), [], start.script, undefined, true), ['loose_blink2.png']);
  assert.equal(ownsPicture(cast(start.script), 'a_standing_angry_patch.png'), true);
  assert.equal(ownsPicture(cast(start.script), 'view.png'), false);
});

/* ---------- movement ---------- */
test('a breath goes in quickly, out slowly, and never jumps', () => {
  assert.equal(breathAt(0), 0); assert.ok(Math.abs(breathAt(4.2 * 0.38) - 1) < 1e-9); assert.ok(breathAt(4.2 - 1e-6) < 1e-6);
  for (let t = 0; t < 9; t += 1 / 60) { const step = Math.abs(breathAt(t + 1 / 60) - breathAt(t)); assert.ok(step < 0.02, `${t} ${step}`); }
});
test('eyes close in 0.075 s, stay closed for 0.06 s and open in 0.2 s, quickly at first', () => {
  assert.deepEqual([blinkAt(0), blinkAt(0.08), blinkAt(0.134), blinkAt(0.34)], [0, 1, 1, null]);
  assert.ok(Math.abs(blinkAt(0.0375) - 0.5) < 1e-9 && Math.abs(blinkAt(0.235) - 0.0759) < 1e-4);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ${b}`);
  near(blinkWeights(0).half, 0); near(blinkWeights(0).closed, 0); near(blinkWeights(0.45).half, 1); near(blinkWeights(0.55).half, 1); near(blinkWeights(0.55).closed, 0.15625); near(blinkWeights(0.9).half, 0); near(blinkWeights(0.9).closed, 1); near(blinkWeights(1).closed, 1);
});
test('what is written down about movement is checked', () => {
  for (const nothing of [undefined, null, 3, [], {}, { breath: true, blink: 'no', shoulder: 'x', waist: NaN }]) assert.equal(cleanMotion(nothing), undefined);
  assert.deepEqual(cleanMotion({ breath: false, blink: false, shoulder: -1, waist: 7, x: 1 }), { breath: false, blink: false, shoulder: 0, waist: 1 });
});
test('the moving picture lies where CSS puts the still one', () => {
  const box = { width: 90, height: 900 }, picture = { width: 832, height: 1216 };
  const cover = pictureBox(box, picture, 'cover', '50% 0%'), contain = pictureBox({ width: 624, height: 905 }, picture, 'contain', '50% 50%');
  assert.ok(Math.abs(cover.h - 900) < 1e-9 && Math.abs(cover.x - (90 - cover.w) / 2) < 1e-9 && cover.y === 0);
  assert.ok(contain.w <= 624 && contain.h <= 905 && Math.abs(contain.x * 2 + contain.w - 624) < 1e-6);
  assert.deepEqual(pictureBox(box, picture, 'fill', '50% 50%'), { x: 0, y: 0, w: 90, h: 900 });
  assert.equal(pictureBox(box, picture, 'cover', '10px 0%').x, 10);
});

/* ---------- patches ---------- */
const flat = (w, h, paint) => { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4); return { data, width: w, height: h }; };
test('a change of brightness is taken back, one of the face is not', () => {
  const below = flat(80, 80, () => [150, 120, 100, 255]);
  const patch = (k) => flat(80, 80, (x, y) => (x < 10 ? [0, 0, 0, 0] : x < 30 && y < 30 ? [20, 20, 200, 255] : [150 * k, 120 * k, 100 * k, 255]));
  const lighter = patch(1.1); assert.ok(Math.abs(driftOf(lighter, below) - 1.1) < 0.01);
  assert.equal(tunePixels(lighter, below, { bright: true, soft: false, solid: false }), true);
  assert.deepEqual([...lighter.data.slice((40 * 80 + 60) * 4, (40 * 80 + 60) * 4 + 4)], [150, 120, 100, 255]);
  for (const k of [1, 1.04, 0.96]) assert.equal(tunePixels(patch(k), below, { bright: true, soft: false, solid: false }), false, String(k));
  // Too little in common to tell.
  assert.equal(driftOf(flat(80, 80, () => [10, 200, 10, 255]), below), 1);
});
test('edges fade inwards, but not at the frame and not twice; half transparency can go', () => {
  const below = flat(832, 60, () => [100, 100, 100, 255]), alpha = (p, x, y) => p.data[(y * 832 + x) * 4 + 3];
  const patch = flat(832, 60, (x) => [100, 100, 100, x >= 200 && x < 600 ? 255 : 0]);
  assert.equal(tunePixels(patch, below, { bright: false, soft: true, solid: false }), true);
  assert.ok(alpha(patch, 200, 30) < 10 && alpha(patch, 207, 30) > 90 && alpha(patch, 207, 30) < 170 && alpha(patch, 216, 30) === 255 && alpha(patch, 400, 0) === 255 && alpha(patch, 599, 30) < 10);
  const soft = flat(832, 60, (x) => [100, 100, 100, x < 200 || x >= 600 ? 0 : Math.min(250, (x - 200) * 2, (600 - x) * 2)]);
  assert.equal(tunePixels(soft, below, { bright: false, soft: true, solid: false }), false);
  assert.equal(tunePixels(soft, below, { bright: false, soft: false, solid: true }), true);
  assert.ok([...new Set(soft.data.filter((_, i) => i % 4 === 3))].every((a) => a === 0 || a === 255));
});

/* ---------- the request, and the scene ---------- */
test('the request says how many pictures there are to be', () => {
  assert.equal(blinkBrief('ja', 1, ''), '画像サイズと透明背景と明るさと顔にかかる髪の影は維持したままで、顔の色を明るくせずに、2種類のまばたき用の目元差分（目を閉じた状態・半分目を閉じた状態）を、顔にかかる髪は透過させずに顔周辺の髪まで含めた差分パッチ形式で、サムネイル形式にはせずに、計2枚出力してください。');
  assert.match(blinkBrief('ja', 6, '睫毛を残す'), /計12枚[\s\S]*6枚それぞれについて、2枚ずつ[\s\S]*睫毛を残す$/);
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) assert.match(blinkBrief(lang, 3, ''), /6/, lang);
  assert.equal(blinkBrief('ja', 0, 'x'), '');
});
test('a scene can have a look of its own while one waits', () => {
  const names = ['normal', 'じゃんけん', 'グー', 'チョキ', 'パー'], script = { lines: [], cast: { a: { expressions: Object.fromEntries(names.map((n) => [n, n + '.png'])) } } };
  const scene = sceneTemplate('janken', { id: 'j', actor: 'a', name: 'アキ', backdrop: 'view', expressions: names });
  assert.equal(scene.expression, 'じゃんけん');
  const [clean] = sanitizeWorldScenes([scene]); assert.equal(clean.expression, 'じゃんけん');
  assert.equal(isGameHand([clean], script, 'a', 'じゃんけん'), true); assert.equal(isGameHand([clean], script, 'a', 'normal'), false); assert.equal(isGameHand([clean], script, 'b', 'じゃんけん'), false);
  assert.deepEqual(sceneStage(clean, startPlay(clean)).look, { expression: 'じゃんけん' });
  const chosen = confirmPicks(clean, pickOption(clean, startPlay(clean), 'hand', 'rock'), () => 0); assert.notEqual(sceneStage(clean, chosen).look.expression, 'じゃんけん');
  assert.equal(liveScenes([clean], script)[0].expression, 'じゃんけん');
  delete script.cast.a.expressions['じゃんけん']; assert.equal(liveScenes([clean], script)[0].expression, undefined);
});
test('new words are there in every language', () => {
  const dict = JSON.parse(read('src/i18n/dict/review659.json'));
  for (const [ja, list] of Object.entries(dict)) {
    assert.equal(list.length, 4, ja); const slots = (s) => (s.match(/\{\d\}/g) ?? []).sort().join();
    for (const s of list) { assert.ok(s, ja); assert.equal(slots(s), slots(ja), ja); }
  }
});

// Findings of the independent 6.5.9 reviews, and what was asked for after it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blinksFor } from '../src/core/faceParts.ts';
import { BREATH_LIFT, liftFor } from '../src/core/liveSprite.ts';
import { BLINK_TUNE, driftOf, FACE_TUNE, tunePixels } from '../src/core/patchTune.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const flat = (w, h, colour) => ({ width: w, height: h, data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => colour(Math.floor(i / 4) % w, Math.floor(i / 4 / w))[i % 4]) });

test('eyes are not lent to another picture while the one they were made for is in use', () => {
  const faces = ['art_blink2.png'];
  for (const key of ['expressions', 'sprites', 'outfits', 'outfit', 'costume']) {
    const actor = { faces, [key]: { normal: 'art.png', other: 'art_2.png' } };
    assert.deepEqual(blinksFor(actor, 'art_2.png'), {}, key);
    assert.equal(blinksFor(actor, 'art.png').closed, faces[0], key);
  }
  // The one before is gone: its place has been taken.
  const next = { expressions: { normal: 'art_2.png' }, faces: [...faces] };
  assert.equal(blinksFor(next, 'art_2.png').closed, 'art_blink2.png');
  next.faces.push('art_2_blink2.png');
  assert.equal(blinksFor(next, 'art_2.png').closed, 'art_2_blink2.png');
  assert.equal(blinksFor({ expressions: { normal: 'aki_standing_normal_1.png' }, faces: ['aki_standing_normal_blink2.png'] }, 'aki_standing_normal_1.png').closed, 'aki_standing_normal_blink2.png');
});

test('only a change of light is taken back, never paint', () => {
  // Black alone tells nothing; what was painted beside it stays.
  const black = flat(32, 32, () => [0, 0, 0, 255]), ink = flat(32, 32, (x) => (x < 16 ? [0, 0, 0, 255] : [32, 77, 132, 255]));
  assert.equal(driftOf(ink, black), 1);
  assert.equal(tunePixels(ink, black, FACE_TUNE), false);
  assert.deepEqual([...ink.data.slice(-4)], [32, 77, 132, 255]);
  // A blush is a colour, not a light.
  const grey = flat(32, 32, () => [80, 80, 80, 255]), blush = flat(32, 32, () => [104, 80, 80, 255]);
  assert.equal(tunePixels(blush, grey, FACE_TUNE), false);
  assert.deepEqual([...blush.data.slice(-4)], [104, 80, 80, 255]);
  // Beside a blush, the drift of the rest is still seen.
  const both = flat(64, 32, (x) => (x < 32 ? [88, 88, 88, 255] : [104, 80, 80, 255])), below = flat(64, 32, () => [80, 80, 80, 255]);
  assert.ok(Math.abs(driftOf(both, below) - 1.1) < 0.01);
  // Skin that has come back a tenth lighter.
  const skin = flat(32, 32, () => [200, 160, 145, 255]), light = flat(32, 32, () => [220, 176, 160, 255]);
  assert.equal(tunePixels(light, skin, { ...BLINK_TUNE, soft: false }), true);
  assert.ok([...light.data.slice(-4)].every((v, i) => Math.abs(v - [200, 160, 145, 255][i]) <= 1));
});

test('a breath is small on a large figure and can still be seen on a small one', () => {
  assert.equal(BREATH_LIFT, 0.005);
  assert.equal(liftFor(1000), 0.005);
  assert.ok(liftFor(160) * 160 >= 1.6 - 1e-9 && liftFor(160) <= 0.01);
  assert.equal(liftFor(40), 0.01);
  assert.ok(Number.isFinite(liftFor(0)));
});

test('the list of chats is read in one way only', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.equal(store.match(/sortBy\('updatedAt'\)/g).length, 1);
  assert.match(store, /if \(sessions === before\) \{ useViewerStore\.setState\(\{ sessions: rows, memories: readMemories\.rows \}\); return rows; \}/);
});

test('whoever saves a character says into which state of the work', () => {
  assert.match(read('src/store/useViewerStore.ts'), /typeof expected === 'object' && work !== expected/);
  for (const [file, by] of [['src/components/RightPane/CastManager.tsx', /saveCastActor\(editingId, input, pendingAssets, work\)/], ['src/components/BlinkBatch.tsx', /\}, assets, work\);/]]) assert.match(read(file), by);
  assert.equal(read('src/components/ImageGenModal.tsx').match(/^ {8,10}activeCartridge,\r?$/gm).length, 2);
});

test('an entrance moves the figure as far as its picture', () => {
  const css = read('src/styles/stage.css');
  for (const line of css.split('\n').filter((l) => l.startsWith('@keyframes cast-slide'))) {
    assert.match(line, /var\(--cast-[wh],100%\)/);
    assert.doesNotMatch(line, /translate[XY]\(-?\d+%\)/);
  }
});

test('new words are there in all languages', () => {
  const words = JSON.parse(read('src/i18n/dict/review660.json'));
  for (const [key, all] of Object.entries(words)) {
    assert.equal(all.length, 4, key);
    for (const hole of key.match(/\{\d\}/g) ?? []) assert.ok(all.every((w) => w.includes(hole)), key);
  }
  const shown = read('src/components/SettingsModal.tsx') + read('src/components/RightPane/SoundAssets.tsx') + read('src/store/useViewerStore.ts');
  for (const key of Object.keys(words)) assert.ok(shown.includes(key), key);
});

// A world saved for the first time, and scenes that are not only a game.
import assert from 'node:assert/strict';
import test from 'node:test';
import { planWorldSave } from '../src/core/worldSave.ts';
import { mergeWorldManifests } from '../src/core/worldManifestMerge.ts';
import { collectWorldAudioRefs, collectWorldImageRefs, emptyWorldManifest } from '../src/core/interactiveBoard.ts';
import { CastConflict, settleRows, settleValue } from '../src/core/castMerge.ts';
import { driftOf } from '../src/core/patchTune.ts';
import { confirmPicks, isOpen, pickOption, sanitizeWorldScenes, SCENE_TEMPLATES, sceneStage, sceneTemplate, startPlay, stepsFor, tellOf } from '../src/core/worldScene.ts';

const axis = { id: 'a', label: '軸', target: 'stage', applyMode: 'confirm', options: [{ id: 'o', label: '一', image: 'pic', actionText: '行く。' }] };

test('the first axis of a work is saved', () => {
  for (const storedWorld of [undefined, null, {}, { version: 2, axes: [], boards: [], statusItems: [] }, emptyWorldManifest()]) {
    for (const base of [emptyWorldManifest(), { version: 2, axes: [], boards: [], statusItems: [], rosterNotes: {} }]) {
      const plan = planWorldSave({ storedWorld, rawArchive: undefined, cast: {}, base, draft: { ...base, axes: [axis] } });
      assert.ok(plan.ok, JSON.stringify([storedWorld, plan.conflicts])); assert.deepEqual(plan.world.axes[0].options, axis.options);
      assert.equal(plan.mergedLatest, false, 'nothing came from another tab');
    }
  }
});

test('buttons are still merged, removed and limited', () => {
  const b = (n, at = 0) => Array.from({ length: n }, (_, i) => ({ id: `b${at + i}`, label: 'x', actionText: 'y' })), world = (buttons) => ({ ...emptyWorldManifest(), buttons });
  assert.equal(mergeWorldManifests(world(b(1)), world(b(1)), world([])).manifest.buttons, undefined);
  assert.equal(mergeWorldManifests(undefined, world(b(1)), world(b(1, 5))).manifest.buttons.length, 2);
  const over = mergeWorldManifests(world([]), world(b(20)), world(b(20, 50)));
  assert.equal(over.ok, false); assert.equal(over.conflicts[0].reason, 'limit');
});

test('every template is kept as it is, and only one is a game', () => {
  const made = SCENE_TEMPLATES.map((kind) => sceneTemplate(kind, { id: kind, actor: 'a', name: 'アキ', backdrop: 'inn', expressions: [], outfits: ['冬着'] }));
  assert.deepEqual(sanitizeWorldScenes(made), made);
  assert.deepEqual(made.filter((s) => s.axes.some((a) => a.versus)).map((s) => s.id), ['janken']);
  assert.deepEqual(sceneStage(made[3], pickOption(made[3], startPlay(made[3]), 'outfit', 'outfit_1')).look, { outfit: '冬着' });
});

test('something to do is not done from the start, and can be done again', () => {
  const [scene] = sanitizeWorldScenes([{ id: 's', actor: 'a', backdrop: '', axes: [{ id: 'act', label: 'x', applyMode: 'confirm', options: [{ id: 'tea', label: '茶', line: ' ありがとう。', tell: '茶を出す。' }, { id: 'sit', label: '座る' }] }] }]);
  assert.equal(scene.axes[0].act, true); assert.deepEqual(scene.axes[0].options[0].steps, [{ voice: { text: ' ありがとう。' } }]);
  let play = startPlay(scene); assert.deepEqual(play.chosen, {});
  for (let i = 0; i < 2; i += 1) {
    play = pickOption(scene, play, 'act', 'tea'); assert.equal(tellOf(scene, play.preview), '茶を出す。');
    play = confirmPicks(scene, play); assert.equal(play.done.act, i + 1); assert.equal(play.drawn, null);
  }
});

const TEA = () => sanitizeWorldScenes([{ id: 's', actor: 'a', backdrop: 'b', picture: 'tray', axes: [
  { id: 'time', label: '時', applyMode: 'confirm', options: [{ id: 'day', label: '昼', steps: [{ voice: { audio: 'day' } }] }, { id: 'night', label: '夜', backdrop: 'n', steps: [{ voice: { audio: 'night' } }] }] },
  { id: 'tea', label: '茶', applyMode: 'confirm', act: true, options: [{ id: 'green', label: '煎茶', tell: '頼む。', steps: [{ voice: { text: '1' }, turn: 'first' }, { voice: { text: '2' }, turn: 'again' }, { picture: 'pour', voice: { text: '3' }, sounds: [{ audio: 'x', startMs: 5, endMs: 9, volume: 300 }, { audio: '' }] }, { voice: { text: '4' }, keep: true }] }, { id: 'roast', label: 'ほうじ茶' }] },
  { id: 'drink', label: '飲', applyMode: 'confirm', act: true, after: 'tea', options: [{ id: 'up', label: '飲む', tell: '{after}を飲む。', steps: [{ picture: 'cup' }, { voice: { text: 'a' }, only: 'green', turn: 'each' }, { voice: { text: 'b' }, only: 'green', turn: 'each' }, { voice: { text: 'c' }, only: 'roast', turn: 'each' }] }] },
] }])[0];
const saidBy = (steps) => steps.map((s) => s.voice?.text ?? s.voice?.audio ?? s.picture).join('');
test('steps are chosen by how often and after what, and lines are left to the chat', () => {
  const scene = TEA(); assert.deepEqual(sanitizeWorldScenes([scene]), [scene]); assert.equal(scene.axes[0].act, undefined); assert.equal(scene.axes[1].options[0].steps[2].sounds.length, 1);
  let play = startPlay(scene); assert.deepEqual(play.chosen, { time: 'day' }); assert.equal(sceneStage(scene, play).picture, 'tray');
  assert.equal(isOpen(scene, play, scene.axes[2]), false); assert.equal(pickOption(scene, play, 'drink', 'up'), play);
  const choose = (axis, option) => { play = pickOption(scene, play, axis, option); const steps = stepsFor(scene, play, play.preview, false), told = stepsFor(scene, play, play.preview, true), tell = tellOf(scene, play.preview, play); play = confirmPicks(scene, play); return [saidBy(steps), saidBy(told), tell]; };
  assert.deepEqual(choose('tea', 'green'), ['134', 'pour4', '頼む。']);
  assert.deepEqual(choose('drink', 'up'), ['cupa', 'cup', '煎茶を飲む。']); assert.equal(isOpen(scene, play, scene.axes[2]), false);
  assert.deepEqual(choose('tea', 'green'), ['234', 'pour4', '頼む。']); assert.equal(choose('drink', 'up')[0], 'cupb');
  choose('tea', 'roast'); assert.deepEqual(choose('drink', 'up'), ['cupc', 'cup', 'ほうじ茶を飲む。']);
  choose('tea', 'green'); assert.equal(choose('drink', 'up')[0], 'cupa'); assert.equal(choose('time', 'night')[1], 'night', 'nothing is told of the place, so it is said');
});
test('pictures and sounds of steps belong to the work', () => {
  const world = { version: 2, scenes: [TEA()] };
  assert.deepEqual(collectWorldImageRefs(world).map((r) => r.asset), ['b', 'tray', 'n', 'pour', 'cup']);
  assert.deepEqual(collectWorldAudioRefs(world).map((r) => r.asset), ['day', 'night', 'x']);
});

const row = (key, assetName, file) => ({ key, assetName, ...(file ? { file } : {}) }), made = (key, assetName) => ({ key, assetName });
test('a form of a character keeps what was given elsewhere, and stops where both have changed', () => {
  const was = { normal: 'n', sad: 's' };
  assert.deepEqual(settleRows([row('normal', 'n'), row('sad', 's')], was, { normal: 'n2', angry: 'a' }, made), [row('normal', 'n2'), row('angry', 'a')]);
  assert.deepEqual(settleRows([row('normal', 'n'), row('glad', 's')], was, { ...was, angry: 'a' }, made).map((r) => r.key), ['normal', 'glad', 'angry'], 'renamed in the form');
  assert.throws(() => settleRows([row('normal', '', {}), row('sad', 's')], was, { normal: 'n2', sad: 's' }, made), CastConflict);
  assert.throws(() => settleRows([row('normal', 'n')], was, { normal: 'n', sad: 's2' }, made), CastConflict, 'taken away here, exchanged there');
  assert.equal(settleValue('x', 'x', 'y', ''), 'y'); assert.equal(settleValue('z', 'x', 'x', ''), 'z'); assert.throws(() => settleValue('z', 'x', 'y', ''), CastConflict);
});

const flat = (f, n = 80) => ({ width: n, height: n, data: Uint8ClampedArray.from({ length: n * n * 4 }, (_, i) => f(Math.floor(i / 4) % n, Math.floor(i / 4 / n))[i % 4]) });
test('light is taken back evenly, however large or bright', () => {
  for (const colour of [[200, 200, 200], [215, 215, 215], [245, 220, 205], [120, 80, 60], [225, 150, 90]]) for (const k of [0.8, 0.86, 0.92, 1.08, 1.15, 1.2]) {
    const to = colour.map((c) => c * k); if (to.filter((c) => c >= 254).length > 1) continue;
    assert.ok(Math.abs(driftOf(flat(() => [...to, 255]), flat(() => [...colour, 255])) - k) < 0.012, `${colour} ${k}`);
  }
  assert.equal(driftOf(flat(() => [32, 77, 132, 255]), flat(() => [0, 0, 0, 255])), 1); assert.equal(driftOf(flat(() => [104, 80, 80, 255]), flat(() => [80, 80, 80, 255])), 1);
});

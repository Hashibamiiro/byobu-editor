import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeWorldScenes, startPlay, pickOption, confirmPicks } from '../src/core/worldScene.ts';

test('missing option IDs cannot take over an existing win reference', () => {
  const [scene] = sanitizeWorldScenes([{ id: 's', axes: [{ id: 'a', versus: true, options: [
    { label: 'implicit' }, { id: 'p', beats: ['opt_1'] }, { id: 'opt_1', label: 'target' },
    { id: 'opt_1_2' },
  ] }] }]);
  assert.deepEqual(scene.axes[0].options.map(o => o.id), ['opt_1_3', 'p', 'opt_1', 'opt_1_2']);
  const pick = pickOption(scene, startPlay(scene), 'a', 'p');
  assert.equal(confirmPicks(scene, pick, () => 0.625).drawn.result, 'win');
  assert.equal(confirmPicks(scene, pick, () => 0.125).drawn.result, 'draw');
  assert.deepEqual(sanitizeWorldScenes([scene]), [scene]);
});

test('explicit IDs take priority over fallback IDs at scene and axis levels', () => {
  const scenes = sanitizeWorldScenes([{ id: '  ', axes: [{}, { id: 'axis_1' }] }, { id: 'scene_1' }]);
  assert.deepEqual(scenes.map(s => s.id), ['scene_1_2', 'scene_1']);
  assert.deepEqual(scenes[0].axes.map(a => a.id), ['axis_1_2', 'axis_1']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeWorldScenes, startPlay, pickOption, confirmPicks } from '../src/core/worldScene.ts';
test('an unambiguous target keeps its original id when earlier options repeat a different id', () => {
  const opts = [{ id: 'p', label: 'first', beats: ['p_2'] }, { id: 'p', label: 'second' }, { id: 'p_2', label: 'third' }];
  const [s] = sanitizeWorldScenes([{ id: 's', axes: [{ id: 'h', versus: true, options: opts }] }]);
  assert.deepEqual(s.axes[0].options.map(o => o.id), ['p','p_3','p_2']);
  const pick = pickOption(s, startPlay(s), 'h', 'p');
  assert.equal(confirmPicks(s, pick, () => (2.5/3)).drawn.result, 'win');
  assert.equal(confirmPicks(s, pick, () => (1.5/3)).drawn.result, 'draw');
  assert.deepEqual(sanitizeWorldScenes([s]), [s]);
});
test('existing suffixes are reserved, including on parents, without discarding any entry', () => {
  const ids = ['s','s','s_2','s','s_3','s_3'];
  const result = sanitizeWorldScenes(ids.map(id=>({id})));
  assert.deepEqual(result.map(s=>s.id),['s','s_4','s_2','s_5','s_3','s_3_2']);
});

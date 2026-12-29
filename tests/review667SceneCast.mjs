import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const script = { cast: { a: { name: 'アリス', expressions: { 笑顔: 'a.png' } }, b: { name: 'アリス' } } };
const read = (raw, ids) => parseSceneDraft(raw, script, ids).map(r => [r.speaker, r.text, r.expression ?? null]);
test('only the chosen performer owns the lines, even in a long scene with duplicate display names', () => {
  const sentence = '[アリス:笑顔]\n[[SE: tap | 1]]\n「ただいま」';
  assert.deepEqual(read(Array(132).fill(sentence).join('\n'), ['a']), Array(132).fill(['a','ただいま','笑顔']));
  assert.deepEqual(read('アリス「ただいま」', ['b']), [['b','ただいま',null]]);
});
test('an ambiguous or unselected name stays untouched for manual casting', () => {
  const line = 'アリス「続き」';
  for(const ids of [['a','b'], []]) assert.deepEqual(read(line, ids), [['narrator',line,null]]);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeEdits } from '../src/core/browserLocalStorage.ts';
import { sanitizeRegexRule } from '../src/core/regexEngine.ts';
const list = (s) => [...s].map((id) => ({id}));
const go = (b,l,r) => mergeEdits(list(b),list(l),list(r)).map(x=>x.id).join('');
test('keep independent reorders, prefer saved order for overlapping moves', () => {
  assert.equal(go('abcd','bacd','abdc'),'badc'); assert.equal(go('abcd','bacd','acbd'),'acbd');
  assert.equal(go('abcd','abdc','bacd'),'badc');
  assert.equal(go('abcd','bcad','abcd'),'bcad');
});
test('keep remote/local insertions near the surviving next neighbour', () => {
  assert.equal(go('abcd','bacd','abXcd'),'baXcd');
  assert.equal(go('abcd','abXcd','bacd'),'baXcd');
  assert.equal(go('abcd','abLMcd','abXYcd'),'abXYLMcd');
  assert.equal(go('abcd','abcdZ','acYd'),'acYdZ');
  assert.equal(go('abcd','bXcad','bYacd'),'bYaXcd'); // remote order, both next-neighbour anchors
});
test('deleted rows from either side never reappear; colliding create ID uses saved content', () => {
  assert.equal(go('abcd','bcad','bcX'),'bcX');
  assert.deepEqual(mergeEdits([], [{id:'x',name:'mine'}], [{id:'x',name:'theirs'}]), [{id:'x',name:'theirs'}]);
});
test('separate scope checkboxes do not undo each other, even for last unchecked scope', () => {
  const scopes=(...s)=>({scopes:s});
  assert.deepEqual(mergeEdits(scopes('display','input'),scopes('display'),scopes('display','input','tts')),scopes('display','tts'));
  assert.deepEqual(mergeEdits(scopes('display','tts'),scopes('display'),scopes('tts')),scopes());
  assert.deepEqual(sanitizeRegexRule({scopes:[]}).scopes,[]);assert.deepEqual(sanitizeRegexRule({}).scopes,['display']);
});

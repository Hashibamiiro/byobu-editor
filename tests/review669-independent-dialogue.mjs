import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const script = { cast: { narrator: { name:'語り' }, a:{ name:'アリス', expressions:{ 笑顔:'e' } }, n:{ name:'のぞみ' } } };
const parse = text => parseSceneDraft(text,script).map(r=>[r.speaker,r.text,...r.sounds.map(s=>s.prompt)]);
test('a new speaker and narrative beats do not turn a line into a title',()=>{
  assert.deepEqual(parse('アリス「はい」のぞみ「いいえ」'),[['a','はい'],['n','いいえ']]);
  for (const [q,tail] of [['痛い！','のけぞって腕を押さえた。'],['待って！','にじり寄る影を見て叫んだ。'],['任せて！','からりと笑った。'],['やめて','にらみながら言った。'],['え？','のどを押さえる。']]) assert.deepEqual(parse('アリス「'+q+'」'+tail),[['a',q],['narrator',tail]]);
  for (const s of ['アリス「走れ」にこめた意味を説明した。','アリス「森の家」にやってきた場面を解説する。','アリス『鏡の国』を戻した。']) assert.deepEqual(parse(s),[['narrator',s]]);
});
test('ASCII speech and a quoted new line stay with the speaker, but not a separate speaker',()=>{
  assert.deepEqual(parse('アリス: "The street\nwas quiet."'),[['a','The street was quiet.']]);
  assert.deepEqual(parse('アリス「昨日ね、\n『もういい』って言われたの」'),[['a','昨日ね、『もういい』って言われたの']]);
  assert.deepEqual(parse('アリス「最初\n「次」と聞こえた\nおしまい」'),[['a','最初「次」と聞こえたおしまい']]);
  assert.deepEqual(parse('アリス: "The street\n[[SE: bell | 1]]\nwas quiet."'),[['a','The street was quiet.','bell']]);
  assert.deepEqual(parse('アリス「前\nのぞみ「別」\nあと。'),[['a','前'],['n','別'],['narrator','あと。']]);
  assert.deepEqual(parse('アリス: "Hi."\nのぞみ: "Hey."'),[['a','Hi.'],['n','Hey.']]);
});

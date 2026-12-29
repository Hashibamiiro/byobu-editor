import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const cast = { a: { name: 'アリス' }, b: { name: 'ボブ' }, n: { name: 'のぞみ' }, e: { name: 'Alice' }, f: { name: 'Bob' }, t: { name: '太宰治' } };
const rows = (x) => parseSceneDraft(x, {cast}).map(r => [r.speaker, r.text]);
test('a named author and bibliographical information remain narration', () => {
  for (const line of ['太宰治「旅」のあらすじをノートにまとめた。', '太宰治「旅」のあとがきを読み返した。', '太宰治「旅」のまえがきを読む。', '太宰治『旅』は来月復刊予定だ。']) assert.deepEqual(rows(line), [['narrator', line]]);
  assert.deepEqual(rows('アリス「はい」のんびり笑う。'), [['a','はい'],['narrator','のんびり笑う。']]);
  assert.deepEqual(rows('アリス「はい」のぞみ「いいえ」'), [['a','はい'],['n','いいえ']]);
  assert.deepEqual(rows('太宰治：「旅」のあとがきを読む。'), [['t','旅'],['narrator','のあとがきを読む。']]);
});
test('an explicitly labeled speaker after a complete narrative beat is not read by the narrator', () => {
  assert.deepEqual(rows('アリス「いいよ」と笑った。ボブ「ありがとう」'), [['a','いいよ'],['narrator','と笑った。'],['b','ありがとう']]);
  assert.deepEqual(rows('Alice: “OK.” She smiled. Bob: “Thanks.”'), [['e','OK.'],['narrator','She smiled.'],['f','Thanks.']]);
  assert.deepEqual(rows('Alice: "OK." She smiled. Bob: "Thanks."'), [['e','OK.'],['narrator','She smiled.'],['f','Thanks.']]);
  for (const s of ['古い台本には「アリス『うん』。ボブ『いいえ』」とある。', 'The note said "Hold. Bob: “OK.”" in small letters.', 'ひと息ついた。ボブは席を立つ。', '夕方になった。太宰治「旅」のあらすじを書こう。']) assert.deepEqual(rows(s),[['narrator',s]]);
  assert.deepEqual(rows('壁には 5" の跡。ボブ「これかな」'), [['narrator','壁には 5" の跡。'],['b','これかな']]);
});

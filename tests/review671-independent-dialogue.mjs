import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const cast = { a:{name:'アリス',expressions:{笑顔:'a'}}, b:{name:'ボブ',expressions:{笑顔:'b'}}, t:{name:'太宰治'}, e:{name:'Bob'}, narrator:{name:'語り'} };
const rows = (s) => parseSceneDraft(s,{cast}).map(r=>[r.speaker,r.text,...r.expression?[r.expression]:[]]);
test('reading aloud, final scene and publication are explicit bibliographic contexts; an actual utterance and its beat survive',()=>{
  for (const tail of ['を朗読した。','のラストを語った。','は来月復刊予定だ。']) {const text='太宰治「走れメロス」'+tail;assert.deepEqual(rows(text),[['narrator',text]]);}
  assert.deepEqual(rows('アリス「はい」の声が響く。'),[['a','はい'],['narrator','の声が響く。']]);
  assert.deepEqual(rows('太宰治：「走れメロス」を朗読した。'),[['t','走れメロス'],['narrator','を朗読した。']]);
  assert.deepEqual(rows('アリス「朗読して！」のラストを繰り返した。'),[['a','朗読して！'],['narrator','のラストを繰り返した。']]);
});
test('an explicit narration prefix does not hide a separately labeled voice beyond a sentence boundary; nested quotations stay narration',()=>{
  assert.deepEqual(rows('地の文：雨がやんだ。ボブ（笑顔）「行こう」'),[['narrator','雨がやんだ。'],['b','行こう','笑顔']]);
  assert.deepEqual(rows('語り: The rain stopped. Bob: "Let’s go."'),[['narrator','The rain stopped.'],['e','Let’s go.']]);
  assert.deepEqual(rows('【語り】：古い本には「さて。ボブ『いいよ』」とある。'),[['narrator','古い本には「さて。ボブ『いいよ』」とある。']]);
  assert.deepEqual(rows('地の文：ボブ「その通り」'),[['narrator','ボブ「その通り」']]);
});
test('a quote containing a bullet can still name a speaker; a nested marker in ordinary narrative is preserved',()=>{
  assert.deepEqual(rows('> - **アリス（笑顔）**：「行こう」'),[['a','行こう','笑顔']]);
  assert.deepEqual(rows('> > [ボブ:笑顔] 「待って」'),[['b','待って','笑顔']]);
  assert.deepEqual(rows('> -10度の夜だった。'),[['narrator','-10度の夜だった。']]);
  assert.deepEqual(rows('> > 壁に印がある。'),[['narrator','> 壁に印がある。']]);
});

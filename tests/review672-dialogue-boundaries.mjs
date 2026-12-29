import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const cast = { a:{name:'アリス'},b:{name:'ボブ',expressions:{笑顔:'b.png'}},c:{name:'Alice'},d:{name:'Bob'} };
const rows = (s) => parseSceneDraft(s,{cast}).map(({speaker,text,expression})=>[speaker,text,...(expression?[expression]:[])]);
test('a clearly labelled unquoted speaker after a sentence owns the dialogue, as after a newline',()=>{
 for(const [prefix, next] of [['アリス：ただいま。','ボブ（笑顔）：おかえり。'],['雨がやんだ。','ボブ：行こう。'],['Alice: Good morning.','Bob: Good morning!']]) {
   assert.deepEqual(rows(prefix+' '+next),rows(prefix+'\n'+next));
 }
 assert.deepEqual(rows('アリス：メモは「雨だ。ボブ：行こう」だった。'),[['a','メモは「雨だ。ボブ：行こう」だった。']]);
 assert.deepEqual(rows('アリス：戻った。ボブは笑った。'),[['a','戻った。ボブは笑った。']]);
});
test('a separate parenthetical stage direction may precede explicitly introduced speech',()=>{
 for(const [dir,speech] of [['（ドアが開く）','アリス「入って」'],['(Door opens.)','Bob: "Come in."']]) assert.deepEqual(rows(dir+speech),rows(dir+'\n'+speech));
 assert.deepEqual(rows('（注）ボブ「鏡の国」は名作だ。'),[['narrator','（注）ボブ「鏡の国」は名作だ。']]);
 assert.deepEqual(rows('アリス：メモ（旧版）ボブが持っていた。'),[['a','メモ（旧版）ボブが持っていた。']]);
});
test('speaker and expression headings do not cross explicit scene breaks',()=>{
 for(const sep of ['***','---','* * *','―――']) {
  assert.deepEqual(rows('ボブ（笑顔）\n「またね」\n'+sep+'\n「誰かいますか？」'),[['b','またね','笑顔'],['narrator','「誰かいますか？」']]);
  assert.deepEqual(rows('ボブ（笑顔）\n'+sep+'\n「誰かいますか？」'),[['narrator','「誰かいますか？」']]);
 }
 assert.deepEqual(rows('ボブ（笑顔）\n「またね」\n「行ってきます」'),[['b','またね','笑顔'],['b','行ってきます','笑顔']]);
});
test('sound cues between complete named utterances are the cue for the following speaker',()=>{
 const parse=s=>parseSceneDraft(s,{cast}).map(r=>[r.speaker,r.text,r.sounds.map(x=>x.prompt)]);
 const utterances='アリス「静かに」 [[SE: bell | 1]] [[SE: chime | 1]] ボブ「鳴った！」 【SE: wind】 アリス「風も」';
 assert.deepEqual(parse(utterances),[['a','静かに',[]],['b','鳴った！',['bell','chime']],['a','風も',['wind']]]);
 // Inside, not between utterances: keep the original sound owner.
 assert.deepEqual(parse('アリス「途中の [[SE: tap | 1]] 音」 ボブ「うん」'),[['a','途中の  音',['tap']],['b','うん',[]]]);
 assert.deepEqual(parse('[[SE: wind | 1]] アリス「静かに」 [[SE: bell | 1]] ボブ「鳴った！」'),[['a','静かに',['wind']],['b','鳴った！',['bell']]]);
});

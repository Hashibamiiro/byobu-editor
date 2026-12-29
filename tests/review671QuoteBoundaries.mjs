import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const c={cast:{a:{name:'アリス'},b:{name:'ボブ'},e:{name:'Alice'},f:{name:'Bob'}}};
const rows=(s)=>parseSceneDraft(s,c).map(r=>[r.speaker,r.text,...r.sounds.map(x=>x.prompt)]);
test('a blank in ASCII speech cannot turn an inch mark or new opening quote in prose into its terminator',()=>{
  assert.deepEqual(rows('Alice: "Wait for me.\n\nRain fell on the 12" monitor.\nBob: "I know."'),[['e','Wait for me.'],['narrator','Rain fell on the 12" monitor.'],['f','I know.']]);
  assert.deepEqual(rows('Alice: "Wait for me.\n\nThe notice read "Road\nclosed" in red letters.'),[['e','Wait for me.'],['narrator','The notice read "Road'],['narrator','closed" in red letters.']]);
  assert.deepEqual(rows('Alice: "Wait\n\nfor me."'),[['e','Wait for me.']]);
});
test('a clearly labelled second fragment owns a multi-paragraph quote and its standalone sound',()=>{
  assert.deepEqual(rows('雨がやんだ。アリス「信じて。\n\n[[SE: bell | 1]]\n今なら行ける」'),[['narrator','雨がやんだ。'],['a','信じて。今なら行ける','bell']]);
  assert.deepEqual(rows('アリス「待って。\n\n雪が降った。\nボブ「戻ろう」'),[['a','待って。'],['narrator','雪が降った。'],['b','戻ろう']]);
});
test('the lookahead does not cross scene separators to consume prose',()=>{
  assert.deepEqual(rows('アリス「待って。\n\n---\n夜が明けた。\nまた明日」'),[['a','待って。'],['narrator','夜が明けた。'],['narrator','また明日」']]);
});

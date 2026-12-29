import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const script = { cast: { a: { name:'アリス', expressions:{笑顔:'a'} }, b:{name:'ボブ'} } };
const parse = (t) => parseSceneDraft('アリス（笑顔）'+t, script).map(r=>[r.speaker,r.text,r.expression??'']);
const narrator = (q, rest) => assert.deepEqual(parse('「'+q+'」'+rest), [['a',q,'笑顔'],['narrator',rest,'']]);
test('questions do not inherit an answer through a と + gesture or action', () => {
  for (const beat of ['と献立を広げ、','と窓を指さして、','と手を振って、','と袖を掴み、']) narrator('何にする？',beat+'「うどんを一つ」');
});
test('passive and multi-action recipient clauses stay as narration without losing text', () => {
  for (const beat of ['入口を指さされ、','手を振られ、','写真を見せられた。','と賞状を渡されて一礼し、','と告げられて思わず泣き、','と声をかけられ戸惑い、']) narrator('おめでとう',beat+'「ありがとうございます」');
});
test('positive active actions and explicit attribution on a question still resolve', () => {
  for (const beat of ['と袖を掴み、','と窓を指さして、','と手を振って、','と続け、']) assert.deepEqual(parse('「見て」'+beat+'「雪だよ」'),[['a','見て','笑顔'],['narrator',beat,''],['a','雪だよ','笑顔']]);
  assert.deepEqual(parse('「何にする？」と献立を広げ、「うどん」とボブが答えた。'),[['a','何にする？','笑顔'],['narrator','と献立を広げ、',''],['b','うどん',''],['narrator','とボブが答えた。','']]);
});

test('the agent of 言われた is not the recipient of 言った', () => {
  const q = '「行ってくるね」手を振った。「気をつけて」'; // explicit attribution
  for (const [tail, who, face] of [['とボブに言った。','a','笑顔'],['とボブに言われた。','b',''],['とボブに言われました。','b','']]) {
    assert.deepEqual(parse(q+tail), [['a','行ってくるね','笑顔'],['narrator','手を振った。',''],[who,'気をつけて',face],['narrator',tail,'']]);
  }
  for (const tail of ['とボブに言われそうだった。','とボブが言われた。']) narrator('行ってくるね','手を振った。「気をつけて」'+tail);
});

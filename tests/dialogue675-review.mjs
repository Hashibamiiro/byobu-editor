import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
const script={cast:{a:{name:'アリス',expressions:{笑顔:'pic'}},b:{name:'ボブ'},narrator:{name:'語り'}}};
function verify(first, tail, line, actor) {
  const result=parseSceneDraft('アリス（笑顔）「'+first+'」'+tail,script);
  const found=result.filter(x=>x.text.includes(line));
  assert.equal(found.length,1,tail); assert.equal(found[0].speaker,actor,tail);
  assert.equal(found[0].expression,actor==='a'?'笑顔':undefined,tail);
  if(actor==='narrator') assert.ok(found[0].text.includes('「'+line+'」'),tail);
}
test('a named speaker following an adjacent quotation takes precedence; the previous face is not theirs',()=>{
  verify('ただいま','「おかえり」とボブが答えた。','おかえり','b');
  verify('ただいま','「おかえり」とボブに言われた。','おかえり','b');
  verify('ただいま','「おかえり」と店主が答えた。','おかえり','narrator');
  verify('ただいま','「おかえり」と未登録の子が返した。','おかえり','narrator');
  verify('見て','「これが地図」とボブに言った。','これが地図','a');
  verify('ただいま','「誰かいる？」','誰かいる？','a');
});
test('requests and paired replies are not proof that the reply belongs to the first speaker',()=>{
  verify('ご注文をお願いします','献立を見せた。「うどんを一つ」','うどんを一つ','narrator');
  verify('お名前を教えてください','名簿を見せる。「山田です」','山田です','narrator');
  verify('お帰り','手を振った。「ただいま」','ただいま','narrator');
  verify('行ってらっしゃい','手を振った。「行ってきます」','行ってきます','narrator');
  verify('番号札をどうぞ','受付を指さす。「ありがとうございます」','ありがとうございます','narrator');
  verify('お帰り','と窓を指さし、「雪だよ」','雪だよ','a');
  verify('ほら','と窓を指さして、「雪だよ」','雪だよ','a');
  verify('ほら','窓を指さした。「雪だよ」','雪だよ','narrator');
});
test('an explicit continuing speech verb is stronger than a question mark; explicit attribution still wins',()=>{
  verify('誰が勝った？','と言い直し、「決勝の話だよ」','決勝の話だよ','a');
  verify('誰が勝った？','と続け、「準決勝じゃなくて」','準決勝じゃなくて','a');
  verify('誰が勝った？','と続け、「知らない」とボブが答えた。','知らない','b');
  verify('誰が勝った？','窓を指さした。「あの人」','あの人','narrator');
});

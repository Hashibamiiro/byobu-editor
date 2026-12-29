import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';
const script={cast:{a:{name:'太宰治'},b:{name:'ボブ'},narrator:{name:'語り'}}};
const draft=(s)=>parseSceneDraft(s,script,['a']).map(r=>[r.speaker,r.text,r.sounds.map(s=>s.prompt)]);
test('preserve Japanese literary citations and nested quoted speakers without stripping the author',()=>{
  for(const text of ['太宰治『道』を読み返した。','太宰治『道』の初版だ。','台本には「太宰治「はい」ボブ「いいえ」」とある。','「台本には『そうか』ボブ「行こう」とある」そう彼は説明した。'])assert.deepEqual(draft(text),[['narrator',text,[]]]);
  assert.deepEqual(draft('太宰治「待て」と彼は言った。'),[['a','待て',[]],['narrator','と彼は言った。',[]]]);
  assert.deepEqual(draft('「誰？」ボブ「俺だ」'),[['narrator','「誰？」',[]],['b','俺だ',[]]]);
  assert.deepEqual(draft('太宰治『待て』ボブ「はい」'),[['a','待て',[]],['b','はい',[]]]);
});
test('a recognized flag/motion value ends before text, without a Japanese stop; keep valid free-form stats and spaced motion lists',()=>{
  for(const [s,expected] of [['[[byobu:flag=mood:on, The rain stopped.]]','The rain stopped.'],['[[byobu:flag=mood:on、雨が止む]]','雨が止む'],['[[byobu:motion=太宰治:breath=2「朝だ」]]','「朝だ」']]) {
    assert.deepEqual(draft(s),[['narrator',expected,[]]]);
    const rep=parseChatReply(s,script);assert.equal(rep.lines.length,1);assert.equal(rep.lines[0].text,expected);assert.equal(rep.stageSnapshot.flags?.mood,undefined);assert.deepEqual(rep.stageSnapshot.motions??{},{});
  }
  assert.equal(parseChatReply('[[byobu:stat=memo:空。雨。]]',script).stageSnapshot.stats.memo,'空。雨。');
  assert.deepEqual(parseChatReply('[[byobu:motion=太宰治:breath=2 , head = 1.5]]',script).stageSnapshot.motions,{'a:breath':2,'a:head':1.5});
});
test('sound marks of different shapes keep input order; seconds and delayed closing brackets attach to prose',()=>{
  const shapes=[['[[',']]'],['【','】'],['<<','>>'],['［','］'],['＜','＞']];
  for(const [open,close] of shapes) {
    for(const [o,c] of shapes) assert.deepEqual(draft(open+'SE: first | 1'+close+' '+o+'SE: second | 2'+c+'\n戸。'),[['narrator','戸。',['first','second']]]);
    assert.deepEqual(draft(open+'SE: step | 2\n'+close+'\n戸。'),[['narrator','戸。',['step']]]);
    assert.deepEqual(draft(open+'SE: step | 2 seconds\n戸。'),[['narrator','戸。',['step']]]);
  }
  assert.deepEqual(draft('[[SE: wind left->right | 2]]\n戸。'),[['narrator','戸。',['wind left->right']]]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSceneDraft} from '../src/core/sceneFromImage.ts';
const map=s=>parseSceneDraft(s+'\n翌日。',{cast:{}},[]).map(r=>[r.text,r.sounds.map(v=>v.prompt)]);
test('a sound without a closing mark or a time cannot silently consume what may be a sentence',()=>{
  for(const body of ['door 扉が開いた。','door. The old house stood empty.','扉の音、彼女は振り返った。'])assert.deepEqual(map('[[SE: '+body),[[body,[]],['翌日。',[]]]);
  assert.deepEqual(map('[[SE: gentle wind'),[['翌日。',['gentle wind']]]);
  assert.deepEqual(map('[[SE: door | 2 扉を閉めた。'),[['扉を閉めた。',['door']],['翌日。',[]]]);
  assert.deepEqual(map('[[SE: Wind. Echo. | 2]]'),[['翌日。',['Wind. Echo.']]]);
});
import { parseChatReply } from '../src/core/chatStageParser.ts';
test('spaced separators in a known unfinished direction never become speech or state changes',()=>{
 const cast={cast:{a:{name:'太宰治'}}};
 for(const mark of ['[[byobu:flag=mood : on','[[byobu:flag=mood ： on','[[byobu:motion=太宰治:breath = 2, head = 0.5','[[byobu:motion=太宰治 : breath=2, head=1','[[byobu:motion=太宰治:breath=2, head = 1.5']){
   for(const sep of [' ','\n']) {
     const s=mark+sep+'窓が開く。', chat=parseChatReply(s,cast);
     assert.deepEqual(parseSceneDraft(s,cast,['a']).map(r=>r.text),['窓が開く。']);
     assert.deepEqual(chat.lines.map(r=>r.text),['窓が開く。']);assert.equal(chat.stageSnapshot.flags?.mood,undefined);assert.deepEqual(chat.stageSnapshot.motions??{},{});
   }
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readMotionNow, cleanMotionNow } from '../src/core/motionNow.ts';
import { replayWorldStateWithManual } from '../src/core/interactiveBoard.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
for(const count of [42,43,45,64,100])test('all '+count+' people reset and round-trip',()=>{
 const cast=Object.fromEntries(Array.from({length:count},(_,i)=>['actor'+i,{name:'人物'+i}]));
 const motions=readMotionNow({'*':'normal'},cast), last='actor'+(count-1)+':hip';assert.equal(Object.keys(motions).length,count*8);
 const msg=(id,m)=>({id,data:id,role:'char',swipes:[id],activeSwipe:0,stageSnapshots:[{emotions:{},motions:m}]});
 const s={id:'s',cartridgeId:'w',title:'test',updatedAt:1,messages:[msg('before',{[last]:3}),msg('normal',motions)]};
 const backup=parseChatLog(JSON.parse(buildChatLog(s,'w'))); assert.equal(cleanMotionNow(motions)[last],1);assert.equal(backup.messages[1].stageSnapshots[0].motions[last],1);assert.equal(replayWorldStateWithManual(undefined,backup.messages,[]).motions[last],1);
});

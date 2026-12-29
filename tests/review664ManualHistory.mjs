import assert from 'node:assert/strict';
import test from 'node:test';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
const events = n => Array.from({length:n},(_,i)=>({atMessageId:null,axes:{['byobu-wear:a']:'=衣装'+i}}));
const chat = ev=>({id:'a',cartridgeId:'w',title:'試験',messages:[],worldManualEvents:ev});
test('64, 65 and 10,000 manual events survive log round-trip with no truncation',()=>{
 for(const n of [64,65,10000]) assert.deepEqual(parseChatLog(JSON.parse(buildChatLog(chat(events(n)),'作品'))).worldManualEvents,events(n));
});
test('too many events cannot be silently removed when writing or reading',()=>{
 const too=events(10001);assert.throws(()=>buildChatLog(chat(too),'作品'),/1万/);
 const raw=JSON.parse(buildChatLog(chat([]),'作品'));raw.byobu.worldManualEvents=too;assert.throws(()=>parseChatLog(raw),/1万/);
});

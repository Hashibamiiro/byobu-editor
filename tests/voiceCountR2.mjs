import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('../src/core/packAudio.ts',import.meta.url),'utf8');
test('confirmation counts actual legacy WAV parts not predicted TTS splits',()=>{
 const sum=code.slice(code.indexOf('const voiceEntries='),code.indexOf('const audioSummary='));
 const count=Function('script','takes','source','standardCounts','splitSpeechChunks','config',sum+'return voiceEntries');
 const lines=[{text:'long'.repeat(200)},{text:'new'},{infoOnly:true},{audioParts:['embedded']},{text:'take'}];
 assert.equal(count({lines},{4:true},(_,parts)=>parts?'embedded':'generated',new Map([[0,1],[1,2]]),()=>[1,2,3],{}),4);
});

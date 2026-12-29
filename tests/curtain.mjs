import test from 'node:test';import assert from 'node:assert/strict';import {cueAt,editCue} from '../src/core/curtain.ts';
test('legacy single frame, inclusive range, backward seek and end only exit',()=>{
 const lines=Array.from({length:14},()=>({}));lines[6].art={asset:'entrance',ms:550};assert.equal(cueAt(lines,7),null);
 const next=editCue(lines,6,8,lines[6].art);assert.deepEqual([5,6,7,8,9,8,7,5].map(i=>cueAt(next,i)?.start??null),[null,6,6,6,null,6,6,null]);assert.equal(cueAt(next,7).end,8);assert.equal(lines[6].art.endLine,undefined);
 assert.throws(()=>editCue(next,7,10,{asset:'other'}));assert.throws(()=>editCue(next,6,14,next[6].art));assert.equal(cueAt(editCue(next,6,6,null),8),null);
});
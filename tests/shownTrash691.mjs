import test from 'node:test';
import assert from 'node:assert/strict';
import { sameShownTrash } from '../src/core/shownTrash.ts';
const a = {id:'r',owner:'x',name:'map',created:4,reason:'delete',blob:new Blob(['one'],{type:'image/png'}),materialFamily:'red',memo:'red'};
test('a new object for the very same trash row is accepted',()=>assert.equal(sameShownTrash(a,structuredClone(a)),true));
test('reusing the id for a same-size file from a later restore is not the row on screen',()=>assert.equal(sameShownTrash(a,{...a,created:5,blob:new Blob(['two'],{type:'image/png'})}),false));
test('owner, annotation, family and batch changes invalidate the shown row',()=>{for(const c of [{owner:'y'},{memo:''},{alias:'z'},{materialFamily:''},{groupIndex:1},{reason:'replace'},{name:'other'},{id:'s'}])assert.equal(sameShownTrash(a,{...a,...c}),false)});

import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeIssue} from '../src/core/native.ts';
const actor=slot=>({name:'A',slot,voice:'v',expressions:{normal:'a'}});
const s={cast:{a:actor(1),b:actor(3)},lines:[{speaker:'a',text:'一'}]};
test('legacy is quiet, missing slots and collisions explain the error',()=>{
 assert.equal(nativeIssue(undefined),null);
 assert.equal(nativeIssue(s),null);
 assert.match(nativeIssue({...s,cast:{a:actor(1),b:actor(1)}}),/重複/);
 assert.match(nativeIssue({...s,initialCast:42}),/initialCast/);
});

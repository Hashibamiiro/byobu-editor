import {test} from 'node:test';import assert from 'node:assert/strict';import {nativeVars} from '../src/core/native.ts';
const actor=name=>({name,voice:name,slot:1,expressions:{normal:name}});
const s={cast:{a:actor('a'),b:actor('b')},initialCast:['a'],lines:[{speaker:'a',text:'A'},{speaker:'b',text:'B',replace:{a:'b'}},{speaker:'b',text:'C'}]};
test('shared slot follows script, including rewind',()=>{assert.deepEqual([0,1,2,0].map(i=>nativeVars(s,i)?.fuf_sn1),['a','b','b','a'])});
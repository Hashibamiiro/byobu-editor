import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeVars} from '../src/core/native.ts';
const script={cast:{gem:{name:'石',slot:1,voice:'other',expressions:{normal:'portrait',happy:'smile'}}},lines:[{speaker:'gem',text:'こんにちは'}]};
test('native script without a log uses stable character IDs, not voice IDs',()=>{
 const v=nativeVars(script);assert.equal(v.fuf_sn1,'gem');assert.equal(v.fuf_scnt,'1');assert.equal(v.fuf_s1,'portrait');assert.match(v.fuf_cp1,/smile/);
});
test('legacy or malformed data is not activated',()=>{for(const s of [undefined,{}, {...script,lines:[]},{...script,cast:{}},{...script,lines:[null]}])assert.equal(nativeVars(s),null)});

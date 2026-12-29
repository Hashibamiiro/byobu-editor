import test from 'node:test';import assert from 'node:assert/strict';import {buildExternalSingleImagePrompt as build} from '../src/core/externalArt.ts';
for(const language of ['ja','en','zh-CN','zh-TW','ko']){
 const run=o=>build({language,subject:'銀髪のメイド少女',prompt:'1girl,',...o});
 test(language+' memo and prompt coexist',()=>{assert.match(run({}),/銀髪のメイド少女/);assert.match(run({}),/1girl,/)});
 test(language+' aspect ratios never imply an approximate resolution',()=>{for(const size of ['3:4','16:9','1:1']){const t=run({size});assert.ok(t.includes(size));assert.doesNotMatch(t,/\d+x\d+px/)}assert.match(run({size:'832x1216'}),/832x1216/)});
 test(language+' white then cut out',()=>{const t=run({background:'cutout'});assert.match(t,/#FFFFFF/);assert.match(t,/PNG/);assert.match(t,/銀髪のメイド少女/)});
}

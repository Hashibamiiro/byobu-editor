import test from 'node:test';
import assert from 'node:assert/strict';
import {buildExternalSingleImagePrompt as build} from '../src/core/externalArt.ts';
test('text-only single requests never demand an attachment in any language',()=>{
 for(const language of ['ja','en','zh-CN','zh-TW','ko']){
  const opt={language,subject:'花',purpose:'standing'};
  assert.equal(build({...opt,referenceAttached:false,referenceName:''}),build(opt));
  assert.match(build({...opt,referenceAttached:true,referenceName:'rose.png'}),/rose\.png/);
 }
});

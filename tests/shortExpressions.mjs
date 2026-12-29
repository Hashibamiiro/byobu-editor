import {test} from 'node:test';import assert from 'node:assert/strict';import * as art from '../src/core/externalArt.ts';
test('one expression brief per selection, not one per file',()=>{
for(const language of ['ja','en','zh-CN','zh-TW','ko'])for(const alpha of [true,false])for(const size of [true,false]){
 const text=art.expressionBrief(language,['angry','annoyed','blush','smile','sad'],alpha,size,'MEMO');assert.equal(text.split('MEMO').length,2);assert.match(text,/5/);assert.doesNotMatch(text,/===|\.png|JPEG/);assert.equal(text.includes('PNG'),alpha);assert.equal(/サイズ|dimensions|尺寸|크기/.test(text),size);if(language==='ja')assert.ok(text.includes('5種類の表情差分（怒り・呆れ・照れ・微笑・悲しみ）'));
}});
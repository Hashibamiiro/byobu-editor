import assert from 'node:assert/strict';
import test from 'node:test';
import {naiArtPrompt,isNaiAlphaModel,conflictingBackground} from '../src/core/artOptions.ts';
test('V5 alpha is opt-in and does not mutate author tags',()=>{
 const v='nai-diffusion-5-full';
 assert.equal(naiArtPrompt('1girl, hat',v,true),'1girl, hat, transparent background');
 for(const s of ['Transparent Background, 1girl','1girl, transparent_background','1girl, {transparent background}', '1girl, 1.1::transparent background::']) assert.equal(naiArtPrompt(s,v,true),s);
 assert.equal(naiArtPrompt('1girl',v,false),'1girl');assert.equal(naiArtPrompt('',v,true),'');
 for(const m of ['nai-diffusion-4-5-full','nai-diffusion-50','custom']){assert.equal(isNaiAlphaModel(m),false);assert.equal(naiArtPrompt('1girl',m,true),'1girl')}
});
test('background conflict warning never rewrites the source',()=>{
 assert.equal(conflictingBackground('1girl, white background','transparent'),true);
 assert.equal(conflictingBackground('透明背景でお願いします','white'),true);
 assert.equal(conflictingBackground('a white hat','transparent'),false);
 assert.equal(conflictingBackground('white background','none'),false);
});

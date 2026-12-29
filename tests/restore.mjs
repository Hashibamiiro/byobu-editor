import test from 'node:test';
import assert from 'node:assert/strict';
import * as fmt from '../src/core/projectFormat.ts';
const work={id:'a',name:'A',fileName:'a',assetCount:0,importedAt:1,card:{data:{name:'A'}}};
const check=(w,logs=[])=>fmt.checkWorks([w],[],logs,[],false);
test('legacy without manifest OK, malformed scenes rejected',()=>{
 check(work);
 for(const scenes of [{},[null],[{id:'x',charId:'x',stages:[{}]}]])assert.throws(()=>check({...work,sceneManifest:{version:1,scenes}}));
});
test('message requires string data',()=>assert.throws(()=>check(work,[{id:'1',cartridgeId:'a',title:'',updatedAt:1,messages:[{role:'char',data:{}}],scriptstate:{}}])));
test('CG must exist',()=>assert.throws(()=>check({...work,card:{data:{name:'A',extensions:{byobu:{cast:{a:{}},lines:[{speaker:'a',text:'',art:{asset:'lost'}}]}}}}})));
test('prefs are normalized against defaults at bootstrap',()=>{
 const defaults={theme:'Byobu',bundleActTabs:true,cropX:{},ttsEndpoint:'http://127.0.0.1:8092/v1/audio/speech',ttsModel:'m'};
 const mixed=fmt.normalizePrefs({theme:7,bundleActTabs:'yes',cropX:null,ttsEndpoint:123,ttsModel:null,nameMode:'bad'},defaults);
 assert.deepEqual(mixed,defaults);
 const partial=fmt.normalizePrefs({theme:'Vesper',bundleActTabs:false,cropX:{ok:42,bad:'1',nan:NaN,inf:Infinity,nil:null},ttsEndpoint:'http://x',ttsModel:'mm',nameMode:'vertical'},defaults);
 assert.deepEqual(partial,{theme:'Vesper',bundleActTabs:false,cropX:{ok:42},ttsEndpoint:'http://x',ttsModel:'mm',nameMode:'vertical'});
 assert.deepEqual(fmt.normalizePrefs('not-an-object',defaults),defaults);
 assert.deepEqual(fmt.normalizePrefs([1,2],defaults),defaults);
});
const refAssets=[
 {name:'pic',mime:'image/png',cartridgeId:'a'},
 {name:'cg',mime:'image/webp',cartridgeId:'a'},
 {name:'vo',mime:'audio/wav',cartridgeId:'a'},
];
const refCheck=(script={},extra={},assets=refAssets)=>fmt.checkWorks([{
 ...work,
 assetCount:assets.length,
 card:{data:{name:'A',extensions:{byobu:{cast:{a:{}},lines:[{speaker:'a',text:'ok'}],...script}}}},
 ...extra,
}],assets,[],[],false);
const scenes=stages=>({version:1,scenes:[{id:'s',charId:'a',label:'場面',stages}]});
test('image, scene, audio and cast references require existing assets of the right media kind',()=>{
 assert.doesNotThrow(()=>refCheck({lines:[{speaker:'a',text:'ok',image:'pic',art:{asset:'cg'},audioParts:['vo']}]}));
 assert.throws(()=>refCheck({lines:[{speaker:'a',text:'ok',image:'vo'}]}),/CG|画像/);
 assert.throws(()=>refCheck({lines:[{speaker:'a',text:'ok',image:'lost'}]}),/CG|画像/);
 assert.throws(()=>refCheck({lines:[{speaker:'a',text:'ok',art:{asset:'vo'}}]}),/CG|画像/);
 assert.throws(()=>refCheck({lines:[{speaker:'a',text:'ok',art:{asset:'lost'}}]}),/CG|画像/);
 assert.doesNotThrow(()=>refCheck({}, {sceneManifest:scenes([{index:0,label:'平常',image:'pic',text:'',audio:'vo'}])}));
 assert.throws(()=>refCheck({}, {sceneManifest:scenes([{index:0,label:'平常',image:'vo',text:''}])}),/場面画像/);
 assert.throws(()=>refCheck({}, {sceneManifest:scenes([{index:0,label:'平常',image:'lost',text:''}])}),/場面画像/);
 assert.throws(()=>refCheck({}, {sceneManifest:scenes([{index:0,label:'平常',image:'pic',text:'',audio:'pic'}])}),/場面音声/);
 assert.throws(()=>refCheck({}, {sceneManifest:scenes([{index:0,label:'平常',image:'pic',text:'',audio:'lost'}])}),/場面音声/);
 assert.throws(()=>refCheck({cast:{a:{expressions:{normal:'lost'}}},lines:[{speaker:'a',text:'ok'}]}),/配役|背景/);
 assert.throws(()=>refCheck({cast:{a:{sprites:{normal:'vo'}}},lines:[{speaker:'a',text:'ok'}]}),/配役|背景/);
 assert.throws(()=>refCheck({background:'lost'}),/配役|背景/);
 assert.throws(()=>refCheck({background:'vo'}),/配役|背景/);
});
test('image references allow resolver variants and legacy fallbacks without weakening native works',()=>{
 const variantAssets=[{name:'pic_01',mime:'image/png',cartridgeId:'a'}];
 assert.doesNotThrow(()=>refCheck({lines:[{speaker:'a',text:'ok',image:'pic'}]},{},variantAssets));
 const legacy={cast:{a:{expressions:{normal:'rubi_creampie_AB'}}},lines:[{speaker:'a',text:'ok'}]};
 const fallbackAssets=[{name:'rubi_standing',mime:'image/png',cartridgeId:'a'},{name:'vo',mime:'audio/wav',cartridgeId:'a'}];
 assert.doesNotThrow(()=>refCheck(legacy,{},fallbackAssets));
 const native={cast:{a:{name:'A',voice:'v',slot:1,expressions:{normal:'rubi_creampie_AB'}}},lines:[{speaker:'a',text:'ok'}]};
 assert.throws(()=>refCheck(native,{},fallbackAssets),/配役|背景|素材/);
});
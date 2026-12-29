import test from 'node:test';import assert from 'node:assert/strict';import * as m from '../src/core/projectFormat.ts';
const work={id:'a',name:'A',fileName:'a.charx',importedAt:1,assetCount:1,card:{data:{name:'A'}}};const a={name:'pic',mime:'image/png',cartridgeId:'a',path:'assets/0'};
test('reject broken records before replacement',()=>{m.checkWorks([work],[a],[],[],true);for(const [c,assets] of [[{id:'bad'},[]],[work,[]],[work,[a,a]],[work,[{...a,cartridgeId:'b'}]]])assert.throws(()=>m.checkWorks([c],assets,[],[],true))});
test('noncanonical choice cannot alias line zero',()=>{const data=new TextEncoder().encode('x').buffer;assert.throws(()=>m.verifyLinks([{key:'take:'+JSON.stringify({id:'x',line:0,voice:'v',text:'t',seed:0,seconds:1}),data},{key:'choice:00',data}],1))})
test('reject missing packed audio and malformed cue tracks',()=>{
 const script={cast:{a:{}},lines:[{speaker:'a',text:'ok',audioParts:['notFound']}]};
 const verify=()=>m.checkWorks([{...work,card:{data:{name:'A',extensions:{byobu:script}}}}],[a],[],[],true);
 assert.throws(verify,/同梱音声/);delete script.lines[0].audioParts;verify();script.book={base:{},lines:{2:{}},scenes:{}};assert.throws(verify,/演出/);
});
test('sound and line audio references require audio/* assets in light/full/project shapes',()=>{
 const img={name:'pic',mime:'image/png',cartridgeId:'a',path:'assets/0'};
 const wav={name:'vo',mime:'audio/wav',cartridgeId:'a',path:'assets/1'};
 const mk=script=>({
  ...work,
  assetCount:2,
  card:{data:{name:'A',extensions:{byobu:{cast:{a:{}},lines:[{speaker:'a',text:'ok'}],...script}}}},
 });
 const check=(script,assets)=>m.checkWorks([mk(script)],assets,[],[],true);
 for(const asset of ['pic','vo']){
  const snd={id:'s1',kind:'se',asset,start:1,end:1,volume:100,loop:false,enabled:true};
  if(asset==='pic')assert.throws(()=>check({sounds:[snd]},[img,wav]),/音響/);
  else assert.doesNotThrow(()=>check({sounds:[snd]},[img,wav]));
  const body={lines:[{speaker:'a',text:'ok',audioParts:[asset]}]};
  if(asset==='pic')assert.throws(()=>check(body,[img,wav]),/同梱音声/);
  else assert.doesNotThrow(()=>check(body,[img,wav]));
 }
 for(const full of [false,true]){
  const assets=full?[img,wav]:[{...img,path:undefined},{...wav,path:undefined}];
  const bad={...work,id:'a',assetCount:2,card:{data:{name:'A',extensions:{byobu:{cast:{a:{}},lines:[{speaker:'a',text:'ok',audioParts:['pic']}]}}}}};
  assert.throws(()=>m.checkWorks([bad],assets,[],[],full),/同梱音声/);
 }
});

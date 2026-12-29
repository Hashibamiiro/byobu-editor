import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeWorldManifests } from '../src/core/worldManifestMerge.ts';
const make = id => ({version:2, axes:[],statusItems:[],boards:[],scenes:[{id, actor:'a',label:'場面',backdrop:'',axes:[],voices:{open:{audio:'voice',text:'前',startMs:10,endMs:500}}}]});
for(const id of ['s','stageBackdrop','s/stageBackdrop','/stageBackdrop','s/voices/open']) test('merge independent fields without interpreting scene id: '+id,()=>{
  const b=make(id), a=structuredClone(b), z=structuredClone(b), other=structuredClone(b);
  a.scenes[0].voices.open.endMs=400; z.scenes[0].voices.open.text='後'; other.scenes[0].voices.open.audio='new';
  for(const [x,y] of [[a,z],[z,a]]){const r=mergeWorldManifests(b,x,y);assert.equal(r.ok,true);assert.deepEqual(r.manifest.scenes[0].voices.open,{text:'後',audio:'voice',startMs:10,endMs:400});}
  for(const [x,y] of [[a,other],[other,a]])assert.equal(mergeWorldManifests(b,x,y).ok,false);
});
for(const list of ['pins','cards']) test('actual '+list+' stageBackdrop remains atomic',()=>{
 const item = {id:'x/stageBackdrop',label:'点',title:'札',actionText:'試す',x:20,y:30,stageBackdrop:{op:'show',asset:'森',fx:'fade',ms:100}};
 const b={...make('s'),boards:[{id:'b/stageBackdrop',label:'地図',kind:list==='pins'?'map':'cards',backgroundImage:'',pins:list==='pins'?[item]:[],cards:list==='cards'?[item]:[]}]};
 const a=structuredClone(b),z=structuredClone(b);a.boards[0][list][0].stageBackdrop.ms=250;z.boards[0][list][0].stageBackdrop.asset='雨';
 for(const [x,y] of [[a,z],[z,a]])assert.equal(mergeWorldManifests(b,x,y).ok,false);
});

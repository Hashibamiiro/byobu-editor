import test from 'node:test';
import assert from 'node:assert/strict';
import { planUpdateActor, assertSceneOutfits, renameOutfitsInScenes } from '../src/core/castManager.ts';
const deps = { name:'Alice', slot:1, voice:'a', expressions:{normal:'actor-normal'} };
function world(){return {scenes:[{actor:' a ',label:'Spring',axes:[{options:[{outfit:' Dress ',label:'Wear'}]}]}]};}
test('a name-only change does not migrate competing legacy and canonical clothes',()=>{
 const a={...deps,outfits:{Dress:'rock'},costume:{Dress:'paper'}};
 const s={cast:{a},initialCast:['a'],lines:[{speaker:'a',text:'A',looks:{a:{outfit:'Dress'}}}]};
 const got=planUpdateActor(s,'a',{...deps,name:'Next'}).script.cast.a;
 assert.deepEqual(got.outfits,{Dress:'rock'});assert.deepEqual(got.costume,{Dress:'paper'});assert.equal(s.cast.a.name,'Alice');
});
test('a script reference protects an outfit stored only under the older name',()=>{
 const a={...deps,costume:{Dress:'rock'}},s={cast:{a},initialCast:['a'],lines:[{speaker:'a',text:'A',looks:{a:{outfit:'Dress'}}}]};
 assert.throws(()=>planUpdateActor(s,'a',{...deps,outfits:{}}),/1行目/);
 assert.deepEqual(s.cast.a.costume,{Dress:'rock'});
});
test('scene guard and rename use the same trimmed ID and wardrobe label as the scene reader',()=>{
 const w=world(), a={...deps,outfits:{Dress:'r'}};
 assert.throws(()=>assertSceneOutfits(w,'a',a,{...deps},{}),/Spring.*Wear/);
 assert.equal(renameOutfitsInScenes(w,'a',new Map([['Dress','Red']])),true);
 assert.equal(w.scenes[0].axes[0].options[0].outfit,'Red');
});

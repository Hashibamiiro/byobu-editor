import assert from 'node:assert/strict';
import test from 'node:test';
import { planUpdateActor } from '../src/core/castManager.ts';
test('moving two outfit names keeps both raw motions with the original form rows', () => {
  const src={cast:{a:{name:'A',slot:1,voice:'a',expressions:{normal:'a'},outfits:{Dress:'b',Coat:'c'},outfitMotions:{Dress:{head:1.43219,extra:'Dress',breath:true},Coat:{sway:.33228,extra:'Coat'}}}},lines:[{lineId:'L1',speaker:'a',text:'hi'}],initialCast:['a']};
  const moved=planUpdateActor(src,'a',{name:'A',slot:1,expressions:{normal:'a'},outfits:{Coat:'b',Dress:'c'},outfitMotionSources:{Coat:'Dress',Dress:'Coat'},outfitMotions:{Coat:{head:1.432},Dress:{sway:.332}}}).script.cast.a;
  assert.deepEqual(moved.outfitMotions,{Coat:src.cast.a.outfitMotions.Dress,Dress:src.cast.a.outfitMotions.Coat});
  const replaced=planUpdateActor(src,'a',{name:'A',slot:1,outfits:{Dress:'c'},outfitMotionSources:{Dress:null},outfitMotions:{Dress:{head:.7}}}).script.cast.a;
  assert.deepEqual(replaced.outfitMotions,{Dress:{head:.7}});
});
test('renames and swaps follow original row identities in unrelated-actor lines, or refuse used deletion', () => {
  const s={cast:{a:{name:'A',slot:1,expressions:{normal:'a'},outfits:{Dress:'b',Coat:'c'}},b:{name:'B',slot:2,expressions:{normal:'b'},outfits:{Dress:'d'}}},lines:[
    {lineId:'L1',speaker:'a',text:'x',costume:'Coat',looks:{a:{outfit:'Dress'}}},
    {lineId:'L2',speaker:'b',text:'y',outfit:'Dress',lineLooks:{a:{outfit:'Coat'},b:{outfit:'Dress'}}}],initialCast:['a','b']};
  const put=(outfits,sources)=>planUpdateActor(s,'a',{name:'A',slot:1,expressions:{normal:'a'},outfits,outfitMotionSources:sources}).script;
  const w=put({Coat:'b',Dress:'c'},{Coat:'Dress',Dress:'Coat'});
  assert.deepEqual([w.lines[0].costume,w.lines[0].looks.a.outfit,w.lines[1].outfit,w.lines[1].lineLooks.a.outfit,w.lines[1].lineLooks.b.outfit],['Dress','Coat','Dress','Dress','Dress']);
  assert.throws(()=>put({Coat:'c'},{Coat:'Coat'}),/衣装/);
  assert.equal(s.lines[0].looks.a.outfit,'Dress');
});

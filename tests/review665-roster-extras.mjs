import assert from 'node:assert/strict';
import test from 'node:test';
import {addExtras,extrasIn} from '../src/core/audienceExtras.ts';
import {stripPrivateForAudience, audienceContent} from '../src/core/audienceStrip.ts';
test('audience roster only exports its visible fields, unchanged even when long', () => {
 const profile=' '+ 'a'.repeat(4001)+'! ', live={role:' author ',profile,tags:['x',' y ',27,{memo:'hidden'}],creator_notes:'hidden'};
 const create=(note)=>({data:{extensions:{byobu:{cast:{a:{name:'A'},b:{name:'B'},narrator:{name:'Narrator',voice:'n',guestProfile:'private',shareGuestProfile:true,imagePrompt:'note'}}},byobuWorld:{rosterNotes:{a:note,b:{memo:'hidden'},narrator:{profile:'not in the roster'},gone:{role:'hidden'}}}}}});
 const card=create(live), out=stripPrivateForAudience(structuredClone(card)); assert.deepEqual(out.data.extensions.byobuWorld.rosterNotes,{a:{role:' author ',profile,tags:['x',' y ']}});
 const found=extrasIn(card);assert.deepEqual(found.profiles,[]);assert.deepEqual(found.prompts,[]);
 const withExtras=addExtras(out,card,{profiles:true,prompts:true});assert.deepEqual(withExtras.data.extensions.byobu.cast.narrator,{name:'Narrator',voice:'n'});
 assert.equal(card.data.extensions.byobuWorld.rosterNotes.a.creator_notes,'hidden');
 assert.equal(audienceContent({card}),audienceContent({card:create({...live,creator_notes:'other'})}));
 assert.notEqual(audienceContent({card}),audienceContent({card:create({...live,profile:'new'})}));
});

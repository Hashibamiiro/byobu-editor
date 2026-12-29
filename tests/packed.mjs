import test from 'node:test';import assert from 'node:assert/strict';
import {source} from '../src/core/packed.ts';
test('adopted take wins over embedded audio, otherwise use generated audio',()=>{
 assert.equal(source(true,['a']),'take');assert.equal(source(false,['a']),'embedded');assert.equal(source(false,[]),'generated');assert.equal(source(false,['']), 'generated');
});
import * as pack from '../src/core/packed.ts';
test('omit unused additions, preserve source expressions and referenced art',()=>{
 const list=['old','active','loose','draft','face'].map(name=>({name,mime:'image/png'}));
 const script={cast:{a:{sprites:{normal:'face'}}},lines:[{text:'draft',art:{asset:'active'}}],addedImages:['draft','active']};
 assert.deepEqual(pack.optionalImages(list,['old','draft'],script),['loose','draft']);
});
test('v1.1 can omit superseded assets while protecting dialogue, active sounds, portraits and scene refs',()=>{
 const names=['formerCG','formerVoice','formerPose','now','tone','muted','pose_01','scene'];
 const list=names.map(name=>({name,mime:'audio/wav'}));
 const script={lines:[{audioParts:['now']}],cast:{a:{sprites:{normal:'pose'}}},sounds:[{enabled:true,asset:'tone'},{enabled:false,asset:'muted'}]};
 assert.deepEqual(pack.optionalImages(list,names,script,{scenes:[{stages:[{image:'scene'}]}]},true),names.slice(0,3).concat('muted'));
});
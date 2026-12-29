import test from 'node:test';
import assert from 'node:assert/strict';
import {planLineTrashArchive, planLineTrashRestore} from '../src/core/lineTrash.ts';
import {planStructure} from '../src/core/structurePlan.ts';

const cue = {start:{op:'show',asset:'forest'}};
const del = {kind:'delete',cast:'drop',cg:'drop',scene:'drop',direction:'drop',sounds:{},backdrop:'next'};
const actor = {name:'A',slot:1,voice:'v',expressions:{normal:'A'}};
const script = (holder) => ({cast:{a:actor},initialCast:['a'],lines:[{}, {backdrop:cue},holder,{}]
  .map((x,i)=>({lineId:'L'+i,speaker:'a',text:'t',...x}))});
test('pre-proof old flag cannot erase an independently authored equal cue', () => {
 const before=script({backdrop:cue}), after=planStructure(before,1,del);
 const {metadata}=planLineTrashArchive('w',before,1,[],del);
 // The actual 6.4.0 shape: flag set even though the existing start blocked the handover.
 metadata.transferredBackdrop = true; delete metadata.backdropTransferProof;
 assert.deepEqual(planLineTrashRestore('w', metadata, [], after, 1, []).script.lines,before.lines);
});
test('verified handover still normally restores without duplication', () => {
 const before=script({}), after=planStructure(before,1,del);
 const {metadata}=planLineTrashArchive('w',before,1,[],del);
 assert.equal(metadata.backdropTransferProof,'verified-next-v1');
 assert.deepEqual(planLineTrashRestore('w', metadata, [], after, 1, []).script.lines,before.lines);
});

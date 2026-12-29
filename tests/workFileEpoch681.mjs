import test from 'node:test';
import assert from 'node:assert/strict';
import { workFileGuard } from '../src/core/settingsImportText.ts';
const wipe='byobu:setting-wipe-generation:v1',all='byobu.studio.rev.all',one='byobu.studio.rev.work.';
for (const key of [wipe, all, one+'A']) test('a work-file selection before '+key+' changes cannot be committed',()=>{
 const data=new Map();const read=k=>data.get(k)??null;
 const old=workFileGuard('A',read);old();data.set(one+'B','unrelated');old();data.set(key,'changed');
 assert.throws(old,/取り込みません/);workFileGuard('A',read)();
});
test('unknown origin or unreadable generation at dispatch fails without a write',()=>{
 assert.throws(()=>workFileGuard('A',()=>undefined),/中止/);
 let allow=true;const guard=workFileGuard('A',()=>allow?null:undefined);allow=false;assert.throws(guard,/取り込みません/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { assetWriteRevision } from '../src/db/assetWriteRevision.ts';

function setup(name) {
  const calls = [], table = {mutate(req) { calls.push(req);return req; }};
  return {calls,table:assetWriteRevision.create({table:()=>table}).table(name)};
}
test('create and replace get fresh local annotation revisions even with identical blobs and restored IDs',()=>{
  const {table}=setup('assets'), row={name:'same',blob:new Blob(['same']),annotationRevision:'from-backup'};
  const a=table.mutate({type:'add',values:[row,row]}).values;
  const b=table.mutate({type:'put',values:[row]}).values;
  assert.equal(new Set([...a,...b].map(r=>r.annotationRevision)).size,3);
  for(const r of [...a,...b]){assert.notEqual(r.annotationRevision,row.annotationRevision);assert.equal(r.blob,row.blob);}
  assert.equal(row.annotationRevision,'from-backup');
});
test('unrelated stores and deletes pass through without new revisions',()=>{
  const req={type:'put',values:[{}]}, del={type:'delete',keys:[['w','asset']]};
  assert.equal(setup('prefs').table.mutate(req),req);
  assert.equal(setup('assets').table.mutate(del),del);
});

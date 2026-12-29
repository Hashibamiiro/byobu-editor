import test from 'node:test';
import assert from 'node:assert/strict';
import {filterRosterNotesForCast, sanitizeWorldManifest} from '../src/core/interactiveBoard.ts';
import {planWorldSave} from '../src/core/worldSave.ts';

test('world edit preserves legacy roster text; ordinary display normalization stays bounded', () => {
  const profile = '鈴'.repeat(1000) + '!';
  const note = {profile, role: 'a'.repeat(161), tags: Array.from({length:13}, (_, i) => 't'.repeat(61)+i)};
  const raw = {version:2, boards:[{id:'b',label:'before',pins:[]}], rosterNotes:{p:note}};
  const cast = {p:{name:'P'}};
  const base = {...sanitizeWorldManifest(raw), rosterNotes:filterRosterNotesForCast(raw.rosterNotes, ['p'])};
  const draft = structuredClone(base);
  draft.boards[0].label='after';
  const plan = planWorldSave({storedWorld:raw, rawArchive:[], cast, base, draft});
  assert.equal(plan.ok,true); assert.deepEqual(plan.world.rosterNotes.p, note);
  assert.equal(sanitizeWorldManifest(raw).rosterNotes.p.profile.length,1000);
  draft.rosterNotes.p.profile='explicitly shorter';
  assert.equal(planWorldSave({storedWorld:raw, rawArchive:[], cast, base, draft}).world.rosterNotes.p.profile,'explicitly shorter');
  const latest = structuredClone(raw);latest.rosterNotes.p.profile='changed in another tab';
  assert.equal(planWorldSave({storedWorld:latest, rawArchive:[], cast, base, draft}).ok,false);
});

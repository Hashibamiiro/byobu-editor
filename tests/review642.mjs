// Findings of the independent 6.4.0 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { backdropAt, backdropTransition, backdropCueIssue } from '../src/core/backdrop.ts';
import { planStructure, moveImpact } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import * as model from '../src/components/LeftPane/structureModel.ts';
import { stripAndArchiveNonCastNotes } from '../src/core/castArchive.ts';
import { filterRosterNotesForCast, sanitizeWorldManifest } from '../src/core/interactiveBoard.ts';
import { planWorldSave } from '../src/core/worldSave.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const show = (asset, extra = {}) => ({ op: 'show', asset, ...extra });
const cast = { a: { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const script = (...cues) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: cues.map((backdrop, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}`, ...(backdrop ? { backdrop } : {}) })) });
const del = (backdrop) => ({ kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop });
const cues = (s) => s.lines.map((l) => l.backdrop);

/** Delete line 2, optionally edit, then restore it into `slot`. */
function roundTrip(s, choice, { slot = 1, edit, legacy = false } = {}) {
  const { metadata } = planLineTrashArchive('w', s, 1, [], del(choice));
  if (legacy) { metadata.transferredBackdrop = choice === 'next'; delete metadata.backdropTransferProof; }
  const after = planStructure(s, 1, del(choice));
  edit?.(after);
  return { metadata, after, back: planLineTrashRestore('w', metadata, [], after, slot, []).script };
}

test('delete and restore gives every backdrop cue back, whatever the next line holds', () => {
  const both = { start: show('forest'), end: show('lit') };
  for (const mine of [both, { start: show('forest', { fx: 'fade', ms: 700 }) }, { start: { op: 'reset' }, end: show('rain') }, { end: { op: 'hide' } }]) {
    for (const next of [undefined, { start: show('cave') }, { end: show('cave') }, { start: show('sea'), end: { op: 'hide' } }]) {
      for (const choice of ['next', 'drop']) {
        for (const legacy of [false, true]) {
          const s = script(undefined, mine, next, undefined);
          const { back } = roundTrip(s, choice, { legacy });
          const want = cues(s);
          // An old record cannot prove the move, so the moved cue stays in both lines.
          if (legacy && choice === 'next' && !next?.start) want[2] = { ...next, start: mine.end ?? mine.start };
          assert.deepEqual(cues(back), want, JSON.stringify({ mine, next, choice, legacy }));
        }
      }
    }
  }
});

test('the archive records a hand-over only when it really happened', () => {
  const s = script(undefined, { start: show('forest') }, { start: show('rain') });
  assert.equal(roundTrip(s, 'next').metadata.transferredBackdrop, false);
  assert.equal(roundTrip(script(undefined, { start: show('forest') }, { end: show('rain') }), 'next').metadata.transferredBackdrop, true);
});

test('a handed-over cue that was edited is left alone, and the restored line keeps its own', () => {
  const s = script(undefined, { start: show('forest') }, undefined, undefined);
  const edited = roundTrip(s, 'next', { edit: (x) => { x.lines[1].backdrop.start.asset = 'sea'; } }).back;
  assert.deepEqual(cues(edited), [undefined, { start: show('forest') }, { start: show('sea') }, undefined]);
  // Restored elsewhere: like a move, every line has its own cues again and nothing is doubled.
  const away = roundTrip(script(undefined, { start: { op: 'hide' }, end: show('lit') }, undefined, undefined), 'next', { slot: 3 }).back;
  assert.deepEqual(cues(away), [undefined, undefined, undefined, { start: { op: 'hide' }, end: show('lit') }]);
});

test('the delete dialog does not offer a hand-over that the next line would ignore', () => {
  const conflict = script(undefined, { start: show('forest') }, { start: show('rain') });
  const anchors = model.collectDeleteAnchors(conflict, 1);
  const available = model.probeNextAvailability(conflict, 1, anchors);
  assert.equal(available.backdrop, false);
  assert.equal(model.defaultDeleteChoices(anchors, available).backdrop, undefined, 'the author has to decide');
  const free = script(undefined, { start: show('forest') }, { end: show('rain') });
  assert.equal(model.probeNextAvailability(free, 1, model.collectDeleteAnchors(free, 1)).backdrop, true);
});

test('moving a line reports its backdrop', () => {
  assert.deepEqual(moveImpact(script(undefined, { start: show('forest') }, undefined), 1, 2), ['背景の切り替え: 2行目 → 3行目']);
});

test('before the first line is reached the stage shows the work backdrop, like its cast', () => {
  const s = script({ start: show('opening', { fx: 'fade', ms: 500 }) }, undefined);
  assert.equal(backdropAt(s, -1, 'start'), 'inn');
  assert.equal(backdropAt(s, 0, 'start'), 'opening');
  assert.deepEqual(backdropTransition(s, { line: -1, timing: 'start', playing: false }, { line: 0, timing: 'start', playing: true }), { fx: 'fade', ms: 500 });
});

test('playback that skips silent lines keeps the fade; a jump does not', () => {
  const fade = (ms) => ({ fx: 'fade', ms });
  const s = script(undefined, undefined, { start: show('forest', fade(900)) }, undefined);
  const at = (line, run, timing = 'start') => ({ line, timing, playing: true, run });
  assert.deepEqual(backdropTransition(s, at(0, 1), at(2, 1)), fade(900));
  assert.equal(backdropTransition(s, at(0, 1), at(2, 2)), null, 'a manual jump starts another run');
  assert.equal(backdropTransition(s, at(3, 1), at(2, 1)), null);
  // The cue may sit on the skipped line itself; the last one decides.
  const skipped = script({ end: show('rain', fade(100)) }, { start: show('forest', fade(200)), end: show('lit', fade(300)) }, undefined);
  assert.deepEqual(backdropTransition(skipped, at(0, 1), at(2, 1)), fade(300));
  assert.equal(backdropTransition(script({ end: show('rain', fade(100)) }, undefined, undefined), at(0, 1, 'end'), at(2, 1)), null);
});

const long = { role: 'a'.repeat(161), profile: `${'鈴'.repeat(1000)}!`, tags: Array.from({ length: 13 }, (_, i) => 't'.repeat(61) + i) };
test('saving another part of the world never shortens a long roster memo', () => {
  const people = Object.fromEntries(['p', 'q'].map((id) => [id, { name: id }]));
  const raw = { version: 2, boards: [{ id: 'b', label: 'before', pins: [] }], rosterNotes: { p: long, q: { role: 'x' } } };
  const open = () => ({ ...sanitizeWorldManifest(raw), rosterNotes: filterRosterNotesForCast(raw.rosterNotes, ['p', 'q']) });
  const save = (edit, storedWorld = raw) => { const draft = open(); edit(draft); return planWorldSave({ storedWorld, rawArchive: [], cast: people, base: open(), draft }); };
  const board = save((d) => { d.boards[0].label = 'after'; });
  assert.equal(board.world.boards[0].label, 'after');
  assert.deepEqual(board.world.rosterNotes.p, long);
  assert.deepEqual(save((d) => { d.rosterNotes.q.role = 'y'; }).world.rosterNotes.p, long);
  assert.equal(save((d) => { d.rosterNotes.p.profile = 'short'; }).world.rosterNotes.p.profile, 'short');
  const other = structuredClone(raw); other.rosterNotes.p.profile += '?';
  assert.equal(save((d) => { d.boards[0].label = 'z'; }, other).world.rosterNotes.p.profile, `${long.profile}?`, 'an edit from another tab is kept');
  assert.equal(save((d) => { d.rosterNotes.p.profile = 'mine'; }, other).ok, false);
  assert.equal(sanitizeWorldManifest(raw).rosterNotes.p.profile.length, 1000, 'screens and prompts stay bounded');
});

test('memo keys that differ only by spaces do not overwrite each other', () => {
  const world = { rosterNotes: { a: { role: 'kept' }, ' a ': { role: 'other' } } };
  for (const notes of [world.rosterNotes, Object.fromEntries(Object.entries(world.rosterNotes).reverse())]) {
    const out = stripAndArchiveNonCastNotes({ rosterNotes: notes }, [], cast, 1);
    assert.deepEqual(out.world.rosterNotes, { a: { role: 'kept' } });
    assert.deepEqual(out.archived.map((e) => e.note), [{ role: 'other' }]);
  }
});

test('texts added for backdrops exist in every language', () => {
  const dict = Object.assign({}, ...['backdrop', 'review642', 'am'].map((n) => JSON.parse(read(`src/i18n/dict/${n}.json`))));
  const keys = [backdropCueIssue(null), backdropCueIssue({ op: 'hide', ms: -1 }), '背景の切り替え: {0}行目 → {1}行目', '舞台背景（{0}／{1}）の画像「{2}」が見つかりません。'];
  const anchor = model.collectDeleteAnchors(script(undefined, { start: show('x'), end: { op: 'hide' } }), 1)[0];
  const reset = model.collectDeleteAnchors(script(undefined, { start: { op: 'hide' }, end: { op: 'reset' } }), 1)[0];
  keys.push(...[...anchor.texts, ...reset.texts].map(([key]) => key));
  for (const m of read('src/components/LeftPane/StructureDialog.tsx').matchAll(/>([^<>{}\n]*背景[^<>{}\n]*)</g)) keys.push(m[1].trim());
  for (const key of keys) {
    assert.equal(dict[key]?.length, 4, key);
    dict[key].forEach((s) => assert.doesNotMatch(s, /[\u3040-\u309f\u30a1-\u30fa]/, key));
  }
});

test('the private FUF port and its local paths are gone', () => {
  // Files, not the folder: an empty folder may stay behind after deleting them.
  for (const f of ['build.mjs', 'fuf_byobu_adapter.lua']) assert.equal(existsSync(new URL(`../tools/fuf-port/${f}`, import.meta.url)), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  castIds,
  planCastCue,
  castIdsAtPosition,
} from '../src/core/castCue.ts';
import { stageAt } from '../src/core/stage.ts';
import { nativeVars, nativeIssue } from '../src/core/native.ts';
import { speakerChoices, speakerGroupsAtPosition, isVoiceOnlySpeaker } from '../src/core/speakerEdit.ts';
import { availableSpeakers, availableSpeakerGroups, offstageSpeakerWarnings, planStructure } from '../src/core/structurePlan.ts';
import { appearanceAt, applyLook, lineAppearanceIssue } from '../src/core/appearance.ts';
import { planLineTrashArchive, planLineTrashRestore, previewLineTrashTransfers } from '../src/core/lineTrash.ts';
import { validateArchivedLineReferences } from '../src/core/lineTrashRefs.ts';
import { checkWorks } from '../src/core/projectFormat.ts';
import { validateManifest, BACKUP_FORMAT } from '../src/core/backupModel.ts';

const actor = (name, slot, extra = {}) => ({
  name, slot, voice: `v${slot}`, expressions: { normal: `${name}_normal`, happy: `${name}_happy` },
  ...extra,
});
const narrator = { name: '地の文', slot: 0, voice: 'vn' };

function fixture() {
  return {
    cast: {
      narrator,
      rubi: actor('rubi', 1),
      ametista: actor('ametista', 2),
      saphir: actor('saphir', 3),
      shinju: actor('shinju', 4),
      onyx: actor('onyx', 5),
      cuilu: actor('cuilu', 5),
    },
    initialCast: ['rubi', 'ametista', 'saphir', 'shinju'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: 'zero' },
      { lineId: 'l1', speaker: 'rubi', text: 'one', looks: { rubi: { expression: 'happy' } } },
      { lineId: 'l2', speaker: 'onyx', text: 'two', enter: ['onyx'] },
      { lineId: 'l3', speaker: 'cuilu', text: 'three', replace: { onyx: 'cuilu' } },
      { lineId: 'l4', speaker: 'rubi', text: 'four' },
    ],
  };
}

test('castIds reports before, start and end stage state in cast order', () => {
  const script = fixture();
  script.lines[1].afterCast = { enter: ['onyx'] };
  script.lines[3].afterCast = { exit: ['cuilu'] };
  assert.deepEqual(castIds(script, 0, 'before'), ['rubi', 'ametista', 'saphir', 'shinju']);
  assert.deepEqual(castIds(script, 1, 'before'), ['rubi', 'ametista', 'saphir', 'shinju']);
  assert.deepEqual(castIds(script, 1, 'start'), ['rubi', 'ametista', 'saphir', 'shinju']);
  assert.deepEqual(castIds(script, 1, 'end'), ['rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.deepEqual(castIds(script, 2, 'before'), ['rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.deepEqual(castIds(script, 2, 'start'), ['rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.deepEqual(castIds(script, 3, 'start'), ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(castIds(script, 3, 'end'), ['rubi', 'ametista', 'saphir', 'shinju']);
  assert.deepEqual(castIds(script, 4, 'before'), ['rubi', 'ametista', 'saphir', 'shinju']);
  assert.deepEqual(castIdsAtPosition(script, 2), ['rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.throws(() => castIds(script, 9, 'start'), /行番号/);
  assert.throws(() => castIds(script, 0, 'middle'), /舞台|位置|不正/);
});

function simpleFixture() {
  const script = fixture();
  script.cast.rubi2 = actor('rubi2', 1);
  script.initialCast = ['rubi', 'ametista'];
  script.lines = [
    { lineId: 'l0', speaker: 'narrator', text: 'zero' },
    { lineId: 'l1', speaker: 'rubi', text: 'one', looks: { rubi: { expression: 'happy' } } },
    { lineId: 'l2', speaker: 'ametista', text: 'two' },
    { lineId: 'l3', speaker: 'rubi', text: 'three' },
  ];
  return script;
}

test('planCastCue replaces the full timing cue without mutating input and {} clears', () => {
  const script = simpleFixture();
  script.lines[1].exit = ['ametista'];
  script.lines[1].replace = { rubi: 'rubi2' };
  const before = structuredClone(script);
  const start = planCastCue(script, 1, 'start', { enter: ['onyx'] });
  assert.deepEqual(script, before, 'input not mutated');
  assert.deepEqual(start.lines[1].enter, ['onyx']);
  assert.equal(start.lines[1].exit, undefined);
  assert.equal(start.lines[1].replace, undefined);
  assert.deepEqual(start.lines[1].looks, { rubi: { expression: 'happy' } });
  const clearedStart = planCastCue(start, 1, 'start', {});
  assert.equal(clearedStart.lines[1].enter, undefined);
  assert.equal(clearedStart.lines[1].exit, undefined);
  assert.equal(clearedStart.lines[1].replace, undefined);

  const end = planCastCue(script, 1, 'end', { enter: ['onyx'], exit: ['rubi2'] });
  assert.deepEqual(end.lines[1].afterCast, { enter: ['onyx'], exit: ['rubi2'] });
  assert.deepEqual(end.lines[1].enter, undefined);
  assert.deepEqual(end.lines[1].exit, ['ametista']);
  assert.deepEqual(end.lines[1].replace, { rubi: 'rubi2' });
  const clearedEnd = planCastCue(end, 1, 'end', {});
  assert.equal('afterCast' in clearedEnd.lines[1], false);
  // Roundtrip keeps afterCast and does not share references.
  assert.deepEqual(JSON.parse(JSON.stringify(end)), end);
  assert.notEqual(end.lines[1].afterCast, script.lines[1].afterCast);
});

test('planCastCue rejects bad shapes, unknown refs, duplicate entrance and occupied slots', () => {
  const script = simpleFixture();
  const before = structuredClone(script);
  assert.throws(() => planCastCue(script, 9, 'start', {}), /行番号/);
  assert.throws(() => planCastCue(script, 0, 'middle', {}), /タイミング|不正/);
  assert.throws(() => planCastCue(script, 0, 'start', { enter: ['ghost'] }), /登場/);
  assert.throws(() => planCastCue(script, 0, 'start', { exit: ['ghost'] }), /退場/);
  assert.throws(() => planCastCue(script, 0, 'start', { replace: { rubi: 'saphir' } }), /交代/);
  assert.throws(() => planCastCue(script, 0, 'start', { replace: { rubi: 'rubi' } }), /交代/);
  assert.throws(() => planCastCue(script, 0, 'start', { enter: 'rubi' }), /登場|指定|不正/);
  assert.throws(() => planCastCue(script, 0, 'start', { extra: [] }), /指定|不正/);
  // rubi is already on stage -> duplicate entrance.
  assert.throws(() => planCastCue(script, 0, 'end', { enter: ['rubi'] }), /既に舞台|重複|登場/);
  // onyx slot 5 is occupied by nobody yet; enter first, then second enter duplicate.
  const entered = planCastCue(script, 0, 'end', { enter: ['onyx'] });
  assert.deepEqual(castIds(entered, 1, 'before').includes('onyx'), true);
  // Entering cuilu while onyx occupies slot 5 must not silently evict onyx.
  assert.throws(() => planCastCue(script, 0, 'start', { enter: ['onyx', 'cuilu'] }), /枠|舞台|競合|既に/);
  assert.throws(() => planCastCue(entered, 0, 'start', { enter: ['onyx'] }), /既に舞台|重複|登場/);
  // Exit of an offstage actor is rejected.
  assert.throws(() => planCastCue(script, 0, 'start', { exit: ['onyx'] }), /舞台|退場/);
  // Replace source must be onstage and target offstage.
  assert.throws(() => planCastCue(script, 0, 'start', { replace: { onyx: 'cuilu' } }), /交代|舞台/);
  assert.deepEqual(script, before, 'failed planning never mutates');
});

test('planCastCue validates full chronology including later conflicts and explicit offstage consent handles warnings', () => {
  // Later enter relies on this line exiting rubi (duplicate entry without the exit).
  const script = simpleFixture();
  script.lines[1].exit = ['rubi'];
  script.lines[3].enter = ['rubi'];
  const ok = planCastCue(script, 1, 'start', { exit: ['rubi'] });
  assert.deepEqual(ok.lines[1].exit, ['rubi']);
  // Clearing the exit makes the later rubi entrance duplicate -> rejected, not silently accepted.
  assert.throws(() => planCastCue(script, 1, 'start', {}), /既に舞台|重複|登場|行目/);

  // A later replace source must still be onstage; clearing the earlier entrance conflicts.
  const later = simpleFixture();
  later.lines[1].enter = ['onyx'];
  later.lines[2].replace = { onyx: 'cuilu' };
  assert.doesNotThrow(() => planCastCue(later, 1, 'start', { enter: ['onyx'] }));
  assert.throws(() => planCastCue(later, 1, 'start', {}), /交代|舞台|行目/);

  // afterCast enter on the previous line is visible to later duplicate entrance checks.
  const endEarlier = simpleFixture();
  endEarlier.lines[2].enter = ['onyx'];
  assert.throws(() => planCastCue(endEarlier, 0, 'end', { enter: ['onyx'] }), /既に舞台|重複|登場/);

  // Offstage speaker changes are allowed by planCastCue and surfaced by offstageSpeakerWarnings.
  const offstage = simpleFixture();
  const planned = planCastCue(offstage, 0, 'end', { exit: ['rubi'] });
  assert.deepEqual(offstageSpeakerWarnings(offstage, planned).map(w => w.lineId), ['l1', 'l3']);
});

test('stage traversal, insertion choices, appearance, native vars and speakers respect afterCast', () => {
  const script = fixture();
  script.lines = [
    { lineId: 'l0', speaker: 'rubi', text: 'zero', afterCast: { enter: ['onyx'] } },
    { lineId: 'l1', speaker: 'onyx', text: 'one', afterCast: { replace: { onyx: 'cuilu' } } },
    { lineId: 'l2', speaker: 'rubi', text: 'two', afterCast: { exit: ['ametista'] } },
    { lineId: 'l3', speaker: 'rubi', text: 'three' },
  ];
  // Stage during each line: afterCast is not applied until after the line.
  assert.deepEqual(stageAt(script, 0).slots, [1, 2, 3, 4]);
  assert.deepEqual(stageAt(script, 1).slots, [1, 2, 3, 4, 5]);
  const vars0 = nativeVars(script, 0);
  assert.ok(vars0);
  assert.equal(vars0.fuf_sn5, undefined);
  const vars1 = nativeVars(script, 1);
  assert.ok(vars1);
  assert.equal(vars1.fuf_sn5, 'onyx');
  const vars2 = nativeVars(script, 2);
  assert.ok(vars2);
  assert.equal(vars2.fuf_sn5, 'cuilu');
  assert.equal(vars2.fuf_sn2, 'ametista');
  const vars3 = nativeVars(script, 3);
  assert.ok(vars3);
  assert.equal(vars3.fuf_sn2, undefined, 'afterCast exit removes the slot after that line');
  assert.equal(nativeIssue(script), null);

  // Speaker choices: afterCast enter is not available on the same line, available on next.
  assert.equal(speakerChoices(script, 0).includes('onyx'), false);
  assert.equal(speakerChoices(script, 1).includes('onyx'), true);
  assert.equal(speakerChoices(script, 2).includes('cuilu'), true);
  assert.equal(speakerChoices(script, 2).includes('onyx'), false);
  assert.equal(isVoiceOnlySpeaker(script, 0, 'onyx'), true);
  assert.equal(isVoiceOnlySpeaker(script, 1, 'onyx'), false);
  // Insertion positions include afterCast of preceding lines.
  assert.equal(availableSpeakers(script, 0, false).includes('onyx'), true);
  assert.equal(availableSpeakers(script, 1, true).includes('onyx'), true);
  assert.equal(availableSpeakers(script, 1, true).includes('cuilu'), false);
  assert.deepEqual(availableSpeakerGroups(script, 1, false).onstage, ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(speakerGroupsAtPosition(script, 2).onstage, ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(speakerGroupsAtPosition(script, 3).onstage, ['rubi', 'saphir', 'shinju', 'cuilu']);

  // Appearance: during the line old actor is visible; afterCast resets forward looks for next line.
  const withLook = applyLook(script, 0, 'rubi', { expression: 'happy' }, 'forward');
  assert.deepEqual(appearanceAt(withLook, 0, 'rubi'), { expression: 'happy' });
  assert.deepEqual(appearanceAt(withLook, 1, 'rubi'), { expression: 'happy' });
  const exited = applyLook(script, 0, 'ametista', { expression: 'happy' }, 'forward');
  assert.deepEqual(appearanceAt(exited, 2, 'ametista'), { expression: 'happy' });
  assert.deepEqual(appearanceAt(exited, 3, 'ametista'), {});
});

test('structure delete transfers/drops afterCast and line trash keeps no duplicate effects across restore', () => {
  const script = simpleFixture();
  script.lines[1] = {
    lineId: 'l1', speaker: 'rubi', text: 'one',
    enter: ['onyx'], exit: ['shinju'], replace: { rubi: 'rubi2' },
    afterCast: { enter: ['cuilu'], exit: ['ametista'] },
  };
  script.lines[2] = { lineId: 'l2', speaker: 'cuilu', text: 'two' };
  const del = { kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
  const out = planStructure(script, 1, del);
  assert.deepEqual(out.lines[1].afterCast, { enter: ['cuilu'], exit: ['ametista'] });
  assert.deepEqual(out.lines[1].enter, ['onyx']);
  assert.deepEqual(out.lines[1].exit, ['shinju']);
  assert.deepEqual(out.lines[1].replace, { rubi: 'rubi2' });

  const dropped = planStructure(script, 1, { ...del, cast: 'drop' });
  assert.equal(dropped.lines[1].afterCast, undefined);
  assert.equal(dropped.lines[1].enter, undefined);

  // Conflict when next line already has afterCast.
  const conflict = structuredClone(script);
  conflict.lines[2].afterCast = { exit: ['cuilu'] };
  assert.throws(() => planStructure(conflict, 1, del), /終了|上書き|競合/);

  assert.deepEqual(previewLineTrashTransfers(script.lines[1], del), {
    transferredCast: ['enter', 'exit', 'replace', 'afterCast'], transferredCg: false,
  });
  const archive = planLineTrashArchive('w1', script, 1, [], del);
  assert.deepEqual(archive.metadata.transferredCast, ['enter', 'exit', 'replace', 'afterCast']);
  const metadata = { id: 't1', owner: 'w1', created: 1, ...archive.metadata };
  const restored = planLineTrashRestore('w1', metadata, [], out, 1, [], () => 'new-id');
  assert.equal(restored.script.lines[1].afterCast, undefined, 'transferred afterCast not duplicated on restore');
  assert.deepEqual(restored.script.lines[2].afterCast, { enter: ['cuilu'], exit: ['ametista'] });
  assert.equal(restored.script.lines[1].enter, undefined);
  assert.equal(restored.script.lines[1].replace, undefined);
  assert.equal(restored.script.lines.filter(l => l.afterCast?.enter?.includes('cuilu')).length, 1);

  // Validation rejects malformed afterCast in archived lines and project checks.
  const mimes = (name) => name.startsWith('v') || name === 'voice' ? 'audio/wav' : 'image/png';
  assert.throws(() => validateArchivedLineReferences({
    line: { ...script.lines[0], afterCast: { enter: ['ghost'] } }, cast: script.cast, mimeOf: mimes,
  }), /削除した行.*登場/);
  const badWork = {
    id: 'w1', name: 'W', fileName: 'w.charx', importedAt: 1, assetCount: 0,
    card: { data: { name: 'W', extensions: { byobu: { ...structuredClone(script), lines: [{ ...script.lines[0], afterCast: { enter: ['ghost'] } }] } } } },
  };
  assert.throws(() => checkWorks([badWork], [], [], [], false), /登場|指定/);
  const miniCast = {
    narrator,
    rubi: { name: 'rubi', slot: 1, voice: 'vr', expressions: { normal: 'rubi_normal' } },
  };
  const miniScript = {
    cast: miniCast,
    initialCast: ['rubi'],
    lines: [{ lineId: 'm0', speaker: 'rubi', text: 'one' }],
  };
  const work = {
    id: 'w1', name: 'W', fileName: 'w.charx', importedAt: 1, assetCount: 1,
    card: { data: { name: 'W', extensions: { byobu: miniScript } } },
  };
  const assets = [{ cartridgeId: 'w1', name: 'rubi_normal', mime: 'image/png', path: 'assets/0' }];
  assert.doesNotThrow(() => checkWorks([work], assets, [], [], false));
  const manifest = {
    format: BACKUP_FORMAT, version: 3, exportedAt: 'x', kind: 'full', scope: 'complete', audio: [],
    cartridges: [work], assets, sessions: [], prefs: [],
    includeLineTrash: true,
    lineTrash: [{
      id: 'lt', owner: 'w1', index: 0, created: 1, speaker: 'rubi', text: 'one',
      line: { ...structuredClone(miniScript.lines[0]), afterCast: { enter: ['ghost'] } },
      takeCount: 0, memoCount: 0,
    }],
    lineTrashAudio: [],
  };
  assert.throws(() => validateManifest(manifest), /削除した行/);
});

test('castCue source exposes the shared API', () => {
  const source = readFileSync(new URL('../src/core/castCue.ts', import.meta.url), 'utf8');
  for (const name of ['export type CastCue', 'export function castIds', 'export function planCastCue']) {
    assert.ok(source.includes(name), `missing ${name}`);
  }
});

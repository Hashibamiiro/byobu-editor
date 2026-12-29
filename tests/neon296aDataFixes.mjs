import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BACKUP_FORMAT, BACKUP_VERSION, validateManifest } from '../src/core/backupModel.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { checkWorks } from '../src/core/projectFormat.ts';
import { scriptEditIssue } from '../src/core/scriptEdit.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { planCastCue } from '../src/core/castCue.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

function makeScript5() {
  return {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: 'vn' },
      a: { name: '翠露', slot: 1, voice: 'va' },
      b: { name: '紅玉', slot: 1, voice: 'vb' },
      c: { name: '蒼', slot: 2, voice: 'vc' },
    },
    initialCast: ['a'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: '1行目' },
      { lineId: 'l1', speaker: 'a', text: '2行目' },
      { lineId: 'l2', speaker: 'a', text: '3行目' },
      { lineId: 'l3', speaker: 'a', text: '4行目' },
      { lineId: 'l4', speaker: 'a', text: '5行目' },
    ],
  };
}

function makeWork(script = makeScript5(), id = 'w1') {
  return {
    id,
    name: 'テスト作品',
    fileName: 'test.charx',
    importedAt: 1000,
    assetCount: 0,
    card: {
      data: {
        name: 'テスト作品',
        extensions: { byobu: script },
      },
    },
  };
}

function makeManifest(work, lineTrash = [], lineTrashAudio = [], extra = {}) {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: '2026-12-19T00:00:00.000Z',
    kind: 'full',
    scope: 'complete',
    audio: [],
    cartridges: [work],
    assets: [],
    sessions: [],
    prefs: [],
    includeLineTrash: true,
    lineTrash,
    lineTrashAudio,
    ...extra,
  };
}

test('HIGH-1: backupModel validateLineTrashEntries accepts afterCast & start-cue anims and rejects invalid specs', () => {
  const work = makeWork();
  const validDeletedLine = {
    id: 'lt-anim-1',
    owner: 'w1',
    index: 1,
    created: 2000,
    speaker: 'a',
    text: '演出付き削除行',
    line: {
      lineId: 'l-del-anim',
      speaker: 'a',
      text: '演出付き削除行',
      enter: ['c'],
      enterAnim: { kind: 'slide-up', ms: 420 },
      exit: ['c'],
      exitAnim: { kind: 'fade', ms: 300 },
      replace: { a: 'b' },
      replaceAnim: { out: { kind: 'slide-left', ms: 250 }, in: { kind: 'slide-right', ms: 350 } },
      afterCast: {
        enter: ['c'],
        enterAnim: { kind: 'scale', ms: 500 },
        exit: ['c'],
        exitAnim: { kind: 'none' },
        replace: { a: 'b' },
        replaceAnim: { out: { kind: 'fade', ms: 200 }, in: { kind: 'slide-up', ms: 400 } },
      },
    },
    lineId: 'l-del-anim',
    takeCount: 0,
    memoCount: 0,
  };

  assert.doesNotThrow(() => validateManifest(makeManifest(work, [validDeletedLine])));

  // Invalid afterCast anims & extra keys must be rejected
  const invalidAfterCastCases = [
    { exit: ['a'], exitAnim: { kind: 'spin' } },
    { enter: ['c'], enterAnim: { kind: 'fade', ms: 3001 } },
    { enter: ['c'], enterAnim: { kind: 'fade', ms: -1 } },
    { enter: ['c'], enterAnim: { kind: 'fade', extra: true } },
    { replace: { a: 'b' }, replaceAnim: { out: { kind: 'bogus' } } },
    { replace: { a: 'b' }, replaceAnim: { unknown: { kind: 'fade' } } },
    { exit: ['a'], extraKey: 123 },
  ];
  for (const badAfter of invalidAfterCastCases) {
    const row = {
      ...validDeletedLine,
      line: { lineId: 'l-del-anim', speaker: 'a', text: '演出付き削除行', afterCast: badAfter },
    };
    assert.throws(
      () => validateManifest(makeManifest(work, [row])),
      /削除した行の情報が不正/,
      `should reject afterCast: ${JSON.stringify(badAfter)}`,
    );
  }

  // Invalid start-cue anims on archived lines must be rejected
  const invalidStartAnimCases = [
    { enterAnim: { kind: 'unknown' } },
    { enterAnim: { kind: 'fade', ms: 5000 } },
    { exitAnim: { kind: 'fade', ms: 12.5 } },
    { exitAnim: { kind: 'fade', extra: 1 } },
    { replaceAnim: { in: { kind: 'nope' } } },
    { replaceAnim: { bogus: { kind: 'fade' } } },
  ];
  for (const badAnim of invalidStartAnimCases) {
    const row = {
      ...validDeletedLine,
      line: { lineId: 'l-del-anim', speaker: 'a', text: '演出付き削除行', ...badAnim },
    };
    assert.throws(
      () => validateManifest(makeManifest(work, [row])),
      /削除した行の情報が不正/,
      `should reject start anim: ${JSON.stringify(badAnim)}`,
    );
  }
});

test('HIGH-2: 5-line consecutive delete (4 -> 3) supports FIFO restore of index 4 and backup validation', () => {
  const s5 = makeScript5();
  const dropOp = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };

  // Delete index 4 first (5 -> 4 lines)
  const arch4 = planLineTrashArchive('w1', s5, 4, [], dropOp);
  const s4 = planStructure(s5, 4, dropOp);
  assert.equal(arch4.metadata.index, 4);
  assert.equal(s4.lines.length, 4);

  // Delete index 3 next (4 -> 3 lines)
  const arch3 = planLineTrashArchive('w1', s4, 3, [], dropOp);
  const s3 = planStructure(s4, 3, dropOp);
  assert.equal(arch3.metadata.index, 3);
  assert.equal(s3.lines.length, 3);

  // Backup manifest with 3-line script and both deleted lines (index 4 & index 3) must validate!
  const row4 = { ...arch4.metadata, id: 'lt-4', created: 1000 };
  const row3 = { ...arch3.metadata, id: 'lt-3', created: 2000 };
  assert.doesNotThrow(() => validateManifest(makeManifest(makeWork(s3), [row4, row3])));
  // Even if row3 was purged, row4 alone (index 4 on 3-line script) must still validate!
  assert.doesNotThrow(() => validateManifest(makeManifest(makeWork(s3), [row4])));

  // FIFO restore: restore index 4 first into 3-line script at slot 3
  const afterRestore4 = planLineTrashRestore('w1', row4, [], s3, 3, []);
  assert.equal(afterRestore4.script.lines.length, 4);
  assert.equal(afterRestore4.script.lines[3].text, '5行目');

  // Then restore index 3 at slot 3
  const afterRestore3 = planLineTrashRestore('w1', row3, [], afterRestore4.script, 3, []);
  assert.equal(afterRestore3.script.lines.length, 5);
  assert.deepEqual(
    afterRestore3.script.lines.map((l) => l.text),
    ['1行目', '2行目', '3行目', '4行目', '5行目'],
  );

  // Still rejects negative, non-integer, absurdly huge (> 100000) record.index and invalid insertion slot
  assert.throws(() => planLineTrashRestore('w1', { ...row4, index: -1 }, [], s3, 0, []), /行のごみ箱の情報が不正/);
  assert.throws(() => planLineTrashRestore('w1', { ...row4, index: 1.5 }, [], s3, 0, []), /行のごみ箱の情報が不正/);
  assert.throws(() => planLineTrashRestore('w1', { ...row4, index: 100001 }, [], s3, 0, []), /行のごみ箱の情報が不正/);
  assert.throws(() => planLineTrashRestore('w1', row4, [], s3, 4, []), /挿入位置が不正/);
  assert.throws(
    () => validateManifest(makeManifest(makeWork(s3), [{ ...row4, index: 100001 }])),
    /削除した行の情報が不正/,
  );
});

test('MED-1 (N1): checkWorks and scriptEditIssue validate start-cue enterAnim/exitAnim/replaceAnim while keeping legacy compatibility', () => {
  // Legacy script without any anim fields remains valid
  const legacy = makeScript5();
  assert.equal(scriptEditIssue(legacy), null);
  assert.doesNotThrow(() => checkWorks([makeWork(legacy)], [], [], [], false));

  // Valid start-cue anims pass both scriptEditIssue and checkWorks
  const valid = planCastCue(makeScript5(), 1, 'start', {
    enter: ['c'],
    enterAnim: { kind: 'slide-up', ms: 400 },
    replace: { a: 'b' },
    replaceAnim: { out: { kind: 'fade', ms: 200 }, in: { kind: 'scale', ms: 500 } },
  });
  assert.equal(scriptEditIssue(valid), null);
  assert.doesNotThrow(() => checkWorks([makeWork(valid)], [], [], [], false));

  // Invalid start-cue anims rejected by BOTH scriptEditIssue and checkWorks
  const badSpecs = [
    { enterAnim: { kind: 'bogus' } },
    { enterAnim: { kind: 'fade', ms: 3001 } },
    { enterAnim: { kind: 'fade', ms: -10 } },
    { enterAnim: { kind: 'fade', extra: 1 } },
    { exitAnim: { kind: 'spin' } },
    { exitAnim: { kind: 'slide-left', ms: 100.5 } },
    { replaceAnim: { out: { kind: 'invalid' } } },
    { replaceAnim: { in: { kind: 'fade', ms: 4000 } } },
    { replaceAnim: { extra: { kind: 'fade' } } },
  ];
  for (const bad of badSpecs) {
    const s = makeScript5();
    Object.assign(s.lines[1], bad);
    const issue = scriptEditIssue(s);
    assert.ok(issue, `scriptEditIssue should reject ${JSON.stringify(bad)}`);
    assert.match(issue, /2行目の.*アニメーション/);
    assert.throws(
      () => checkWorks([makeWork(s)], [], [], [], false),
      /2行目の.*アニメーション/,
      `checkWorks should reject ${JSON.stringify(bad)}`,
    );
  }
});

test('MED-4 (N4): openProject strips takeDraft whenever includeTakeDraft !== true (including omitted/undefined)', () => {
  const code = read('src/core/project.ts');
  assert.match(
    code,
    /p\.includeTakeDraft!==true\?stripTakeDraftsFromCard\(p\.work\.card\):p\.work\.card/,
    'openProject must strip takeDraft when includeTakeDraft is omitted or false',
  );
  assert.match(
    code,
    /p\.includeTakeDraft!==true\?checkedCard:sanitizeTakeDraftsInCard\(checkedCard\)/,
    'openProject must only sanitize/keep takeDraft when includeTakeDraft === true',
  );
});

test('LOW (N2): structurePlan planDelete discards orphan anim fields instead of transferring or duplicating them', () => {
  const base = makeScript5();
  // Inject orphan anims (no paired enter/exit/replace) on line 1
  base.lines[1].enterAnim = { kind: 'fade', ms: 300 };
  base.lines[1].exitAnim = { kind: 'slide-left', ms: 250 };
  base.lines[1].replaceAnim = { out: { kind: 'fade' }, in: { kind: 'scale' } };

  const transferOp = { kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
  const archive = planLineTrashArchive('w1', base, 1, [], transferOp);
  const afterDelete = planStructure(base, 1, transferOp);

  // Next line (now index 1) must NOT receive any orphan anim fields
  assert.equal(afterDelete.lines[1].enterAnim, undefined);
  assert.equal(afterDelete.lines[1].exitAnim, undefined);
  assert.equal(afterDelete.lines[1].replaceAnim, undefined);

  // Even if next line already has an enter + enterAnim, deleting line with orphan enterAnim does not throw conflict
  const baseWithNextAnim = makeScript5();
  baseWithNextAnim.lines[1].enterAnim = { kind: 'fade', ms: 300 };
  baseWithNextAnim.lines[2].enter = ['c'];
  baseWithNextAnim.lines[2].enterAnim = { kind: 'slide-up', ms: 400 };
  const afterDeleteConflictFree = planStructure(baseWithNextAnim, 1, transferOp);
  assert.deepEqual(afterDeleteConflictFree.lines[1].enter, ['c']);
  assert.deepEqual(afterDeleteConflictFree.lines[1].enterAnim, { kind: 'slide-up', ms: 400 });

  // Restoring the archived line does not duplicate orphan anims onto next line
  const restored = planLineTrashRestore('w1', archive.metadata, [], afterDelete, 1, []);
  assert.equal(restored.script.lines[2].enterAnim, undefined);
  assert.equal(restored.script.lines[2].exitAnim, undefined);
  assert.equal(restored.script.lines[2].replaceAnim, undefined);

  // Paired enter + enterAnim STILL transfers normally
  const paired = planCastCue(makeScript5(), 1, 'start', {
    enter: ['c'],
    enterAnim: { kind: 'slide-up', ms: 450 },
  });
  const afterPairedDelete = planStructure(paired, 1, transferOp);
  assert.deepEqual(afterPairedDelete.lines[1].enter, ['c']);
  assert.deepEqual(afterPairedDelete.lines[1].enterAnim, { kind: 'slide-up', ms: 450 });
});

test('LOW #10: CharxCardJson types include outfit/costume on cast and cast anim fields on line and afterCast', () => {
  const charxTypes = read('src/types/charx.ts');
  assert.match(charxTypes, /outfit\?:\s*Record<string,\s*string>/);
  assert.match(charxTypes, /costume\?:\s*Record<string,\s*string>/);
  assert.match(charxTypes, /enterAnim\?:import\('\.\.\/core\/castAnim'\)\.CastAnimSpec/);
  assert.match(charxTypes, /exitAnim\?:import\('\.\.\/core\/castAnim'\)\.CastAnimSpec/);
  assert.match(charxTypes, /replaceAnim\?:import\('\.\.\/core\/castAnim'\)\.ReplaceAnimSpec/);
  assert.match(charxTypes, /afterCast\?:\{[^}]*enterAnim\?:[^}]*exitAnim\?:[^}]*replaceAnim\?:/);
});

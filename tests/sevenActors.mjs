import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        !specifier.endsWith('.ts') &&
        !specifier.endsWith('.js')
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const castTypes = await import('../src/types/cast.ts');
const castSlots = await import('../src/core/castSlots.ts');
const castCue = await import('../src/core/castCue.ts');
const castManager = await import('../src/core/castManager.ts');
const native = await import('../src/core/native.ts');
const castPreview = await import('../src/store/castPreview.ts');
const projectFormat = await import('../src/core/projectFormat.ts');
const backupModel = await import('../src/core/backupModel.ts');
const markerParser = await import('../src/core/markerParser.ts');
const syncEngine = await import('../src/core/syncEngine.ts');
const structurePlan = await import('../src/core/structurePlan.ts');
const i18n = await import('../src/i18n/runtime.ts');

const {
  MAX_STAGE_ACTORS,
  STAGE_SLOTS,
  STAGE_SLOT_MIN,
  STAGE_SLOT_MAX,
  MAX_STAGE_SLOT,
  OFFSTAGE_SLOT,
  LEGACY_FUF_MAX_ACTORS,
  isStageSlot,
  isActorSlot,
  isLegacyFufSlot,
} = castTypes;
const { castIds, planCastCue, validateChronology, afterCastIssue } = castCue;
const {
  suggestSlot,
  planAddActor,
  planUpdateActor,
  planDeleteActor,
  actorUsageSummary,
} = castManager;
const { nativeVars, nativeIssue } = native;
const { castStageVars, castStageScript } = castPreview;
const { checkWorks } = projectFormat;
const { BACKUP_FORMAT, validateManifest } = backupModel;
const { parseProseWithMarkers } = markerParser;
const { buildCharSlotMaps } = syncEngine;
const { planStructure } = structurePlan;
const { buildDictionary, translateString } = i18n;

const READ = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');
const root = fileURLToPath(new URL('..', import.meta.url));

const NAMES = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7'];

function actor(name, slot, extra = {}) {
  return {
    name,
    slot,
    voice: `v_${name}`,
    expressions: { normal: `${name}_normal`, happy: `${name}_happy` },
    ...extra,
  };
}

function sevenScript({ expressionless = false } = {}) {
  const cast = { narrator: { name: '地の文', slot: 0, voice: '' } };
  for (const [i, id] of NAMES.entries()) {
    cast[id] = expressionless
      ? { name: id, slot: i + 1, voice: `v_${id}` }
      : actor(id, i + 1);
  }
  return {
    version: 1,
    cast,
    initialCast: [...NAMES],
    lines: [
      { lineId: 'l0', speaker: 'a1', text: 'one' },
      { lineId: 'l1', speaker: 'a7', text: 'seven' },
    ],
  };
}

function fiveScript() {
  const script = sevenScript();
  for (const id of ['a6', 'a7']) delete script.cast[id];
  script.initialCast = NAMES.filter((id) => script.cast[id]);
  script.lines = [
    { lineId: 'l0', speaker: 'a1', text: 'one' },
    { lineId: 'l5', speaker: 'a5', text: 'five' },
  ];
  return script;
}

function withAlt(script, id, slot) {
  const next = structuredClone(script);
  next.cast[id] = actor(id, slot);
  return next;
}

test('7-actor constants are exported through types and core and keep legacy FUF independent', () => {
  assert.equal(MAX_STAGE_ACTORS, 7);
  assert.equal(STAGE_SLOT_MIN, 1);
  assert.equal(STAGE_SLOT_MAX, 7);
  assert.equal(MAX_STAGE_SLOT, 7);
  assert.equal(OFFSTAGE_SLOT, 0);
  assert.deepEqual([...STAGE_SLOTS], [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(LEGACY_FUF_MAX_ACTORS, 5);
  assert.equal(isStageSlot(1), true);
  assert.equal(isStageSlot(7), true);
  assert.equal(isStageSlot(0), false);
  assert.equal(isStageSlot(8), false);
  assert.equal(isStageSlot(2.5), false);
  assert.equal(isActorSlot(0), true);
  assert.equal(isActorSlot(7), true);
  assert.equal(isActorSlot(8), false);
  assert.equal(isActorSlot(-1), false);
  assert.equal(isLegacyFufSlot(5), true);
  assert.equal(isLegacyFufSlot(6), false);

  for (const ns of [castSlots, castCue, castManager, native]) {
    assert.equal(ns.MAX_STAGE_ACTORS, MAX_STAGE_ACTORS);
    assert.deepEqual([...ns.STAGE_SLOTS], [...STAGE_SLOTS]);
    assert.equal(ns.isStageSlot, isStageSlot);
  }
});

test('validateChronology accepts seven simultaneous actors and nativeVars exposes slots 1..7', () => {
  const script = sevenScript();
  assert.doesNotThrow(() => validateChronology(script));
  assert.deepEqual(castIds(script, 0, 'start'), NAMES);
  assert.deepEqual(castIds(script, 0, 'end'), NAMES);
  assert.equal(nativeIssue(script), null);
  assert.equal(afterCastIssue(script.cast, undefined), null);

  const vars = nativeVars(script);
  assert.ok(vars);
  assert.equal(vars.fuf_scnt, '7');
  for (const [i, id] of NAMES.entries()) {
    const slot = i + 1;
    assert.equal(vars[`fuf_sn${slot}`], id);
    assert.equal(vars[`fuf_snm${slot}`], id);
    assert.equal(vars[`fuf_sgv${slot}`], id);
    assert.equal(vars[`fuf_s${slot}`], `${id}_normal`);
    assert.match(vars[`fuf_cp${slot}`], /平常=/);
  }

  // Non-contiguous stage slots (e.g. 1 and 7) still work, with scnt at 7.
  const sparse = structuredClone(script);
  sparse.initialCast = ['a1', 'a7'];
  for (const id of ['a2', 'a3', 'a4', 'a5', 'a6']) delete sparse.cast[id];
  sparse.lines = [{ lineId: 's0', speaker: 'a7', text: 'sparse' }];
  const sparseVars = nativeVars(sparse);
  assert.equal(sparseVars.fuf_scnt, '7');
  assert.equal(sparseVars.fuf_sn1, 'a1');
  assert.equal(sparseVars.fuf_sn7, 'a7');
  assert.equal(sparseVars.fuf_sn2, undefined);
  assert.equal(nativeIssue(sparse), null);
});

test('cues validate seven slots, replacements at slot 7, and reject slot 8 or slot 7 collisions', () => {
  const script = sevenScript();
  const before = structuredClone(script);

  // Replacing the slot-7 occupant works at both timings.
  const alt7 = withAlt(script, 'a7b', 7);
  const replaced = planCastCue(alt7, 0, 'start', { replace: { a7: 'a7b' } });
  assert.deepEqual(alt7, withAlt(script, 'a7b', 7), 'planCastCue must not mutate input');
  assert.deepEqual(castIds(replaced, 0, 'start'), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7b']);
  assert.doesNotThrow(() => validateChronology(replaced));
  const replacedEnd = planCastCue(alt7, 0, 'end', { replace: { a7: 'a7b' } });
  assert.deepEqual(castIds(replacedEnd, 0, 'start'), NAMES);
  assert.deepEqual(castIds(replacedEnd, 0, 'end'), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7b']);
  assert.equal(afterCastIssue(alt7.cast, replacedEnd.lines[0].afterCast), null);

  // Exiting the slot-7 occupant frees it for a later entrance in a batch.
  const batch = planCastCue(alt7, 0, 'start', { exit: ['a7'] });
  assert.deepEqual(castIds(batch, 0, 'start'), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']);
  const reentered = planCastCue(batch, 0, 'end', { enter: ['a7b'] });
  assert.deepEqual(castIds(reentered, 0, 'end'), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7b']);

  // Entering a second actor into occupied slot 7 is a Japanese max-7 error.
  const withAltOffstage = withAlt(script, 'a7b', 7);
  assert.throws(
    () => planCastCue(withAltOffstage, 0, 'start', { enter: ['a7b'] }),
    /枠7には既に「a7」がいるため「a7b」を登場させられません（最大7人）/,
  );

  // Duplicate slot 7 in initialCast is rejected, and slot 8 is out of range.
  const duplicate7 = withAlt(script, 'a7b', 7);
  duplicate7.initialCast.push('a7b');
  assert.throws(() => validateChronology(duplicate7), /枠7には既に「a7」がいます（最大7人）/);

  const slot8 = withAlt(script, 'a8', 8);
  slot8.initialCast.push('a8');
  assert.throws(() => validateChronology(slot8), /枠番号は7までです/);
  assert.equal(nativeVars(slot8), null);
  assert.match(nativeIssue(slot8) ?? '', /0〜7/);

  const offstage8 = withAlt(script, 'a8', 8);
  assert.throws(() => planCastCue(offstage8, 0, 'start', { enter: ['a8'] }), /登場指定を確認/);
  assert.throws(() => planCastCue(script, 0, 'start', { replace: { a7: 'a8' } }), /交代指定を確認/);
  assert.throws(() => planCastCue(script, 0, 'start', { exit: ['a8'] }), /登場・退場・交代の指定が不正|退場指定/);
  assert.deepEqual(script, before, 'failed cue planning must not mutate the script');
});

test('suggestSlot and actor planners use slots 1..7 and reject slot 8', () => {
  const five = fiveScript();
  const free6 = suggestSlot(five.cast, five.initialCast);
  assert.equal(free6.freeSlot, 6);
  assert.deepEqual(free6.occupiedSlots, [1, 2, 3, 4, 5]);
  assert.deepEqual(Object.keys(free6.partnersBySlot).map(Number), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(free6.partnersBySlot[6], []);
  assert.deepEqual(free6.partnersBySlot[7], []);

  const six = structuredClone(five);
  six.cast.a6 = actor('a6', 6);
  six.initialCast.push('a6');
  assert.equal(suggestSlot(six.cast, six.initialCast).freeSlot, 7);

  const seven = sevenScript();
  const full = suggestSlot(seven.cast, seven.initialCast);
  assert.equal(full.freeSlot, null);
  assert.deepEqual(full.occupiedSlots, [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(full.partnersBySlot[7], [{ id: 'a7', name: 'a7' }]);

  // Add actors into slots 6 and 7, including initial staging.
  const added6 = planAddActor(five, { name: '六', voice: 'v6', slot: 6, startOnStage: true });
  assert.equal(added6.script.cast[added6.actorId].slot, 6);
  assert.equal(added6.script.initialCast.includes(added6.actorId), true);
  assert.equal(nativeIssue(added6.script), null);
  const added7 = planAddActor(added6.script, { name: '七', voice: 'v7', slot: 7, startOnStage: true });
  assert.equal(added7.script.cast[added7.actorId].slot, 7);
  assert.equal(added7.script.initialCast.includes(added7.actorId), true);
  assert.equal(nativeIssue(added7.script), null);
  assert.deepEqual(castIds(added7.script, 0, 'start'), [
    'a1', 'a2', 'a3', 'a4', 'a5', added6.actorId, added7.actorId,
  ]);

  // Seventh on-stage slot cannot be occupied twice; standby registration still works.
  assert.throws(
    () => planAddActor(seven, { name: '交代七', slot: 7, startOnStage: true }),
    /枠7にはすでに初期登場の人物がいるため、初期登場にできません/,
  );
  const standby = planAddActor(seven, { name: '交代七', slot: 7, startOnStage: false });
  assert.equal(standby.script.cast[standby.actorId].slot, 7);
  assert.equal(standby.script.initialCast.includes(standby.actorId), false);
  assert.doesNotThrow(() => validateChronology(standby.script));

  // Slot 8 and non-integers are rejected at the 0..7 boundary.
  for (const badSlot of [8, 9, -1, 1.5, '7', null, undefined]) {
    assert.throws(
      () => planAddActor(five, { name: '範囲外', slot: badSlot }),
      /立ち位置の枠は 0（舞台外）〜7 の整数で指定してください/,
      String(badSlot),
    );
  }

  // Moving an existing actor to slot 7 and toggling startOnStage works.
  const moved = planUpdateActor(five, 'a5', { name: 'a5', slot: 7, startOnStage: true });
  assert.equal(moved.script.cast.a5.slot, 7);
  assert.equal(moved.script.initialCast.includes('a5'), true);
  assert.doesNotThrow(() => validateChronology(moved.script));
  assert.equal(nativeIssue(moved.script), null);

  const alt = planAddActor(seven, { name: '交代七', slot: 7, startOnStage: false });
  assert.throws(
    () => planUpdateActor(alt.script, alt.actorId, { name: '交代七', slot: 7, startOnStage: true }),
    /枠7にはすでに初期登場の人物がいるため、初期登場にできません/,
  );
  assert.throws(
    () => planUpdateActor(five, 'a5', { name: 'a5', slot: 8 }),
    /立ち位置の枠は 0（舞台外）〜7 の整数で指定してください/,
  );

  // Existing delete planning/scanning still follows slot-aware cues at 6/7.
  const used = withAlt(seven, 'a7b', 7);
  used.lines[0].replace = { a7: 'a7b' };
  const usage = actorUsageSummary(used, 'a7b');
  assert.equal(usage.inCastCues, 1);
  assert.throws(() => planDeleteActor(used, 'a7b'), /使用中のため削除できません/);
});

test('store cast preview patches 7 slots and explicitly clears slots 6/7 when empty', () => {
  const seven = sevenScript();
  const vars = castStageVars(seven, 0, 'start');
  assert.equal(vars.fuf_sn6, 'a6');
  assert.equal(vars.fuf_sn7, 'a7');
  assert.equal(vars.fuf_snm7, 'a7');
  assert.equal(vars.fuf_scnt, '7');
  for (const field of ['fuf_sn', 'fuf_snm', 'fuf_sgv', 'fuf_s', 'fuf_cp']) {
    for (const slot of STAGE_SLOTS) {
      assert.equal(Object.hasOwn(vars, `${field}${slot}`), true, `${field}${slot}`);
    }
  }

  const five = fiveScript();
  const cleared = castStageVars(five, 0, 'start');
  assert.equal(cleared.fuf_scnt, '5');
  for (const field of ['fuf_sn', 'fuf_snm', 'fuf_sgv', 'fuf_s', 'fuf_cp']) {
    assert.equal(cleared[`${field}6`], '', `${field}6 should be cleared`);
    assert.equal(cleared[`${field}7`], '', `${field}7 should be cleared`);
  }

  // The virtual end-state preview can fold a slot-7 replacement.
  const alt7 = withAlt(seven, 'a7b', 7);
  const planned = planCastCue(alt7, 0, 'end', { replace: { a7: 'a7b' } });
  const before = structuredClone(planned);
  const virtual = castStageScript(planned, 0, 'end');
  assert.deepEqual(castIds(virtual, 0, 'start'), ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7b']);
  assert.equal(nativeVars(virtual, 0).fuf_sn7, 'a7b');
  assert.deepEqual(planned, before, 'castStageScript must not mutate its input');
  assert.equal(castStageScript(alt7, 0, 'start'), alt7);
});

test('import/export validation, structural edits, and undo-ready plans accept 7 actors', () => {
  const script = sevenScript({ expressionless: true });
  assert.equal(nativeIssue(script), null);

  // Project export/import (checkWorks) accepts a work whose script uses slots 1..7.
  const work = {
    id: 'w7',
    name: '七人作品',
    fileName: 'w7.charx',
    importedAt: 1,
    assetCount: 0,
    card: { data: { name: '七人作品', extensions: { byobu: script } } },
  };
  assert.doesNotThrow(() => checkWorks([work], [], [], [], true));

  // Backup manifest validation shares checkWorks and accepts the same 7-actor work.
  const manifest = {
    format: BACKUP_FORMAT,
    version: 3,
    exportedAt: new Date().toISOString(),
    kind: 'light',
    scope: 'complete',
    cartridges: [work],
    assets: [],
    sessions: [],
    prefs: [],
  };
  assert.doesNotThrow(() => validateManifest(manifest));
  assert.throws(
    () => validateManifest({ ...manifest, cartridges: [{ ...work, fileName: '' }] }),
    /作品情報が不足/,
  );

  // Cue edits in a batch keep all seven actors valid and can be undone via snapshots.
  const edited = planCastCue(sevenScript({ expressionless: true }), 0, 'start', { exit: ['a6'] });
  assert.deepEqual(castIds(edited, 0, 'start'), ['a1', 'a2', 'a3', 'a4', 'a5', 'a7']);
  assert.doesNotThrow(() => validateChronology(edited));
  const undone = structuredClone(sevenScript({ expressionless: true }));
  assert.doesNotThrow(() => validateChronology(undone));
  assert.deepEqual(castIds(undone, 0, 'start'), NAMES);

  // Structural edits (insert / move / delete) are validated across the 7-slot cast.
  const inserted = planStructure(sevenScript(), 0, {
    kind: 'insert', before: true, speaker: 'a7', text: '新しい行',
  });
  assert.doesNotThrow(() => validateChronology(inserted));
  assert.equal(inserted.lines.length, 3);

  const moved = planStructure(sevenScript(), 0, { kind: 'move', to: 1 });
  assert.doesNotThrow(() => validateChronology(moved));
  assert.equal(moved.lines[1].lineId, 'l0');

  const base = sevenScript();
  base.lines[1].enter = ['a7b'];
  base.cast.a7b = actor('a7b', 7);
  base.initialCast = base.initialCast.filter((id) => id !== 'a7');
  const deleteOp = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
  const deleted = planStructure(base, 0, deleteOp);
  assert.doesNotThrow(() => validateChronology(deleted));
  assert.equal(deleted.lines.length, 1);
  // Undo restores the original snapshot, which remains valid with 7 actors.
  assert.doesNotThrow(() => validateChronology(base));

  // Store wiring: source uses shared constants and core validators for cue/import/undo paths.
  const storeSrc = READ('src/store/useViewerStore.ts');
  assert.match(storeSrc, /STAGE_SLOTS/);
  assert.doesNotMatch(storeSrc, /for \(let i = 1; i <= 5; i\+\+\)/);
  assert.match(storeSrc, /planCastCue\(storedScript, index, timing, cue\)/);
  assert.match(storeSrc, /cur = planCastCue\(cur, step\.index, step\.timing, step\.cue\)/);
  assert.match(storeSrc, /validateChronology\(cur\)/);
  assert.match(storeSrc, /nativeIssue\(script\)/);
  assert.match(storeSrc, /nativeVars\(targetScript\)/);
  const previewSrc = READ('src/store/castPreview.ts');
  assert.match(previewSrc, /from '\.\.\/core\/castSlots\.ts'/);
  assert.match(previewSrc, /for\s*\(const slot of STAGE_SLOTS\)/);
});

test('legacy FUF sync remains at 1..5 independent of the 7-actor stage', () => {
  const vars = {
    fuf_scnt: '7',
    fuf_sn1: 'one', fuf_snm1: 'One',
    fuf_sn2: 'two', fuf_snm2: 'Two',
    fuf_sn3: 'three', fuf_snm3: 'Three',
    fuf_sn4: 'four', fuf_snm4: 'Four',
    fuf_sn5: 'five', fuf_snm5: 'Five',
    fuf_sn6: 'six', fuf_snm6: 'Six',
    fuf_sn7: 'seven', fuf_snm7: 'Seven',
  };
  const maps = buildCharSlotMaps(vars);
  assert.equal(maps.slotByCharId.six, undefined);
  assert.equal(maps.slotByCharId.seven, undefined);
  assert.equal(maps.slotByCharId.five, 5);

  const parsed = parseProseWithMarkers('[[byobu:focus=6]]「six」[[byobu:focus=5]]「five」');
  const focuses = parsed.markers
    .filter((m) => m.action?.type === 'focus')
    .map((m) => m.action.slot);
  assert.deepEqual(focuses, [5]);
  assert.ok(parsed.markers.every((m) => !(m.action?.type === 'focus' && m.action.slot > 5)));

  // Layout helper remains independent of cast slots.
  const layoutSrc = READ('src/core/layout.ts');
  assert.doesNotMatch(layoutSrc, /STAGE_SLOT|MAX_STAGE_ACTORS|slot/i);
});

test('five-language dictionary covers all new 7-actor messages without duplicates or untranslated leaks', () => {
  const dictDir = path.join(root, 'src', 'i18n', 'dict');
  const files = readdirSync(dictDir).filter((f) => f.endsWith('.json')).sort();
  const modules = {};
  const owners = new Map();
  for (const file of files) {
    const data = JSON.parse(readFileSync(path.join(dictDir, file), 'utf8'));
    modules[file] = data;
    for (const key of Object.keys(data)) {
      assert.equal(owners.has(key), false, `duplicate dictionary key ${key} (${owners.get(key)} and ${file})`);
      owners.set(key, file);
    }
  }
  const dict = buildDictionary(modules);
  const seven = modules['sevenActors.json'];
  assert.ok(seven && Object.keys(seven).length >= 8);
  for (const [key, tuple] of Object.entries(seven)) {
    assert.equal(Array.isArray(tuple) && tuple.length, 4, key);
    for (const value of tuple) {
      assert.equal(typeof value, 'string');
      assert.ok(value.length > 0, key);
    }
    assert.match(tuple[0], /[A-Za-z]/, `${key} en must be translated`);
    // No Japanese kana leaks in en/zh/ko (CJK ideographs are fine for zh).
    for (const idx of [0, 2, 3]) {
      assert.doesNotMatch(tuple[idx], /[\u3040-\u30ff]/, `${key} idx ${idx}`);
    }
  }

  const cases = [
    ['1行目の枠番号は7までです。', 'en', 'Line 1: slot numbers go up to 7.'],
    ['1行目の終了時の枠番号は7までです。', 'en', 'Line 1: at end, slot numbers go up to 7.'],
    ['1行目の枠7には既に「a7」がいます（最大7人）。', 'en', 'Line 1: slot 7 already has "a7" (maximum 7 characters).'],
    ['1行目の終了時の枠7には既に「a7」がいます（最大7人）。', 'en', 'Line 1: at end, slot 7 already has "a7" (maximum 7 characters).'],
    [
      '1行目の枠7には既に「a7」がいるため「a7b」を登場させられません（最大7人）。',
      'en',
      'Line 1: slot 7 already has "a7", so "a7b" cannot enter (maximum 7 characters).',
    ],
    [
      '1行目の終了時の枠7には既に「a7」がいるため「a7b」を登場させられません（最大7人）。',
      'en',
      'Line 1: at end, slot 7 already has "a7", so "a7b" cannot enter (maximum 7 characters).',
    ],
    ['initialCast: 枠7には既に「a7」がいます（最大7人）。', 'en', 'initialCast: slot 7 already has "a7" (maximum 7 characters).'],
    ['initialCast: 枠番号は7までです。', 'en', 'initialCast: slot numbers go up to 7.'],
    ['立ち位置の枠は 0（舞台外）〜7 の整数で指定してください。', 'zh-CN', '站立位置栏位请指定为 0（舞台外）～7 的整数。'],
    ['a7 の枠番号は0〜7で指定してください。', 'ko', 'a7의 칸 번호는 0~7로 지정하세요.'],
    [
      '現在 枠1〜枠7 がすべて使用中です。交代要員として登録するか、舞台外（声のみ）として登録するか選んでください。',
      'en',
      'Slots 1–7 are all in use. Choose whether to register this character as a standby or offstage (voice only).',
    ],
  ];
  for (const [text, lang, expected] of cases) {
    assert.equal(translateString(text, lang, dict), expected, `${text} [${lang}]`);
  }
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
    for (const key of Object.keys(seven)) {
      assert.ok(translateString(key, lang, dict), `${key} [${lang}]`);
    }
  }

  // Messages actually thrown by the 7-actor core must be translatable in all languages.
  const capture = (fn) => {
    try {
      fn();
    } catch (error) {
      return error.message;
    }
    throw new Error('expected core call to throw');
  };
  const duplicate7 = withAlt(sevenScript(), 'a7b', 7);
  duplicate7.initialCast.push('a7b');
  const thrown = [
    capture(() => validateChronology(duplicate7)),
    capture(() => planCastCue(withAlt(sevenScript(), 'a7b', 7), 0, 'start', { enter: ['a7b'] })),
    capture(() => planAddActor(sevenScript(), { name: '交代七', slot: 7, startOnStage: true })),
    capture(() => planAddActor(sevenScript(), { name: '八', slot: 8 })),
    nativeIssue(withAlt(sevenScript(), 'a8', 8)),
  ];
  assert.match(thrown[0], /^initialCast: /);
  assert.match(thrown[1], /^1行目の/);
  assert.match(thrown[2], /^枠7にはすでに初期登場/);
  assert.match(thrown[3], /0（舞台外）〜7/);
  assert.match(thrown[4], /^a8 の枠番号は0〜7/);
  for (const message of thrown) {
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      const translated = translateString(message, lang, dict);
      assert.ok(translated, `missing ${lang} translation for thrown message: ${message}`);
      assert.notEqual(translated, message);
    }
  }
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
    assert.match(translateString(thrown[0], lang, dict), /7/);
    assert.match(translateString(thrown[1], lang, dict), /7/);
    assert.match(translateString(thrown[2], lang, dict), /7/);
    assert.match(translateString(thrown[3], lang, dict), /7/);
    assert.match(translateString(thrown[4], lang, dict), /7/);
  }
});

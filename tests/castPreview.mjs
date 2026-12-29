import test from 'node:test';
import assert from 'node:assert/strict';
import {
  useCastPreview,
  setCastPreview,
  castPreviewFor,
  castStageScript,
  castStageVars,
  useCastEnd,
  markCastEnded,
  clearCastEnded,
} from '../src/store/castPreview.ts';
import {castIds, planCastCue} from '../src/core/castCue.ts';
import {nativeVars} from '../src/core/native.ts';
import {stageAt} from '../src/core/stage.ts';
import {appearanceAt} from '../src/core/appearance.ts';

const actor = (name, slot, extra = {}) => ({
  name, slot, voice: `v${slot}`, expressions: {normal: `${name}_normal`, happy: `${name}_happy`},
  ...extra,
});
const narrator = {name: '地の文', slot: 0, voice: 'vn'};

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
      {lineId: 'l0', speaker: 'narrator', text: 'zero', afterCast: {enter: ['onyx']}},
      {lineId: 'l1', speaker: 'onyx', expression: 'happy', text: 'one', afterCast: {replace: {onyx: 'cuilu'}}},
      {lineId: 'l2', speaker: 'rubi', text: 'two', afterCast: {exit: ['ametista']}},
      {lineId: 'l3', speaker: 'narrator', text: 'three', afterCast: {enter: ['ametista']}},
    ],
  };
}

test('setCastPreview stores and clears the preview immediately and validates ownership', () => {
  setCastPreview(null);
  assert.equal(useCastPreview.getState().preview, null);
  const script = fixture();
  const preview = {owner: 'work-1', index: 1, script, timing: 'end'};
  setCastPreview(preview);
  assert.equal(useCastPreview.getState().preview, preview);
  const active = castPreviewFor(useCastPreview.getState().preview, 'work-1', script);
  assert.equal(active.active, true);
  assert.equal(active.script, script);
  assert.equal(active.index, 1);
  assert.equal(active.timing, 'end');
  const other = castPreviewFor(useCastPreview.getState().preview, 'work-2', script);
  assert.equal(other.active, false);
  assert.equal(other.script, script);
  assert.equal(other.index, null);

  // Index clamps inside the preview script; timing normalizes to start/end.
  setCastPreview({owner: 'work-1', index: 99, script, timing: 'start'});
  assert.equal(castPreviewFor(useCastPreview.getState().preview, 'work-1', script).index, 3);
  setCastPreview({owner: 'work-1', index: 1, script, timing: 'bogus'});
  assert.equal(castPreviewFor(useCastPreview.getState().preview, 'work-1', script).timing, 'start');

  // Invalid preview scripts fall back to the persisted script.
  setCastPreview({owner: 'work-1', index: 0, script: {cast: {}, lines: []}, timing: 'end'});
  const persisted = fixture();
  const restored = castPreviewFor(useCastPreview.getState().preview, 'work-1', persisted);
  assert.equal(restored.active, false);
  assert.equal(restored.script, persisted);
  assert.equal(restored.index, null);
  setCastPreview(null);
  assert.equal(useCastPreview.getState().preview, null);
});

test('cast preview does not mutate the persisted script and planCastCue output previews before apply', () => {
  const persisted = fixture();
  const before = structuredClone(persisted);
  const planned = planCastCue(persisted, 0, 'end', {enter: ['onyx'], exit: ['shinju']});
  assert.deepEqual(persisted, before, 'planning must not mutate persisted script');
  assert.deepEqual(planned.lines[0].afterCast, {enter: ['onyx'], exit: ['shinju']});
  setCastPreview({owner: 'work-1', index: 0, script: planned, timing: 'end'});
  const preview = castPreviewFor(useCastPreview.getState().preview, 'work-1', persisted);
  assert.equal(preview.active, true);
  assert.equal(preview.script, planned);
  assert.deepEqual(persisted, before, 'preview must not mutate persisted script');
  const endScript = castStageScript(preview.script, preview.index, preview.timing);
  assert.deepEqual(castIds(endScript, 0, 'start'), ['rubi', 'ametista', 'saphir', 'onyx']);
  assert.equal(nativeVars(endScript, 0).fuf_sn5, 'onyx');
  assert.equal(nativeVars(endScript, 0).fuf_sn4, undefined);
  assert.deepEqual(persisted, before, 'virtual script must not mutate its input');
  // Cleared preview restores persisted start state.
  setCastPreview(null);
  const restored = castPreviewFor(useCastPreview.getState().preview, 'work-1', persisted);
  assert.equal(restored.active, false);
  assert.deepEqual(stageAt(restored.script, 0).slots, [1, 2, 3, 4]);
});

test('castStageScript folds afterCast into a pure virtual start state per timing', () => {
  const script = fixture();
  const snapshot = JSON.stringify(script);

  // Start timing keeps the line's start state (afterCast is not applied early).
  assert.equal(castStageScript(script, 0, 'start'), script);
  assert.deepEqual(stageAt(script, 0).slots, [1, 2, 3, 4]);
  // Previous line afterCast is visible at the next line start.
  assert.deepEqual(stageAt(script, 1).slots, [1, 2, 3, 4, 5]);
  assert.equal(nativeVars(script, 1).fuf_sn5, 'onyx');

  // End timing of line 0 applies afterCast.enter(onyx) without touching input.
  const end0 = castStageScript(script, 0, 'end');
  assert.deepEqual(castIds(end0, 0, 'start'), ['rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.deepEqual(stageAt(end0, 0).slots, [1, 2, 3, 4, 5]);
  assert.equal(nativeVars(end0, 0).fuf_sn5, 'onyx');
  assert.equal(castIds(script, 0, 'end').includes('onyx'), true);
  assert.equal(castIds(script, 0, 'start').includes('onyx'), false);

  // Same-slot replacement at the end of line 1 swaps the variable and asset.
  const end1 = castStageScript(script, 1, 'end');
  assert.deepEqual(castIds(end1, 1, 'start'), ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.equal(nativeVars(end1, 1).fuf_sn5, 'cuilu');
  assert.equal(nativeVars(end1, 1).fuf_s5, 'cuilu_normal');
  assert.equal(appearanceAt(end1, 1, 'cuilu').expression, 'normal');
  assert.equal(appearanceAt(end1, 1, 'onyx').expression, undefined);
  assert.equal(castIds(end1, 1, 'start').includes('onyx'), false);

  // Exit leaves a sparse slot without breaking vars.
  const end2 = castStageScript(script, 2, 'end');
  assert.deepEqual(castIds(end2, 2, 'start'), ['rubi', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(stageAt(end2, 2).slots, [1, 3, 4, 5]);
  const end2Vars = nativeVars(end2, 2);
  assert.ok(end2Vars);
  assert.equal(end2Vars.fuf_sn2, undefined);
  assert.equal(end2Vars.fuf_sn5, 'cuilu');
  assert.equal(end2Vars.fuf_sn1, 'rubi');

  // Final line end applies its own afterCast too.
  const end3 = castStageScript(script, 3, 'end');
  assert.deepEqual(castIds(end3, 3, 'start'), ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(stageAt(end3, 3).slots, [1, 2, 3, 4, 5]);
  assert.equal(nativeVars(end3, 3).fuf_sn2, 'ametista');

  // Pure: input script is never mutated, and start/end scripts are distinct objects only when needed.
  assert.equal(JSON.stringify(script), snapshot);
  assert.notEqual(end1, script);
  assert.equal(end0.cast, script.cast);
  assert.equal(end0.lines[1], script.lines[1]);
});

test('castStageVars returns a full slot patch that clears exited/offstage slots', () => {
  const script = fixture();
  const start0 = castStageVars(script, 0, 'start');
  assert.equal(start0.fuf_sn1, 'rubi');
  assert.equal(start0.fuf_sn2, 'ametista');
  assert.equal(start0.fuf_sn5, '');
  assert.equal(start0.fuf_scnt, '4');
  const end0 = castStageVars(script, 0, 'end');
  assert.equal(end0.fuf_sn5, 'onyx');
  assert.equal(end0.fuf_snm5, 'onyx');
  assert.equal(end0.fuf_s5, 'onyx_normal');
  assert.equal(end0.fuf_sgv5, 'onyx');
  const end1 = castStageVars(script, 1, 'end');
  assert.equal(end1.fuf_sn5, 'cuilu');
  assert.equal(end1.fuf_s5, 'cuilu_normal');
  const end2 = castStageVars(script, 2, 'end');
  assert.equal(end2.fuf_sn2, '');
  assert.equal(end2.fuf_snm2, '');
  assert.equal(end2.fuf_s5, 'cuilu_normal');
  assert.equal(end2.fuf_sn5, 'cuilu');
  for (const slot of [1, 2, 3, 4, 5]) {
    for (const key of ['fuf_sn', 'fuf_snm', 'fuf_sgv', 'fuf_s', 'fuf_cp']) {
      assert.equal(Object.hasOwn(end2, `${key}${slot}`), true, `missing ${key}${slot}`);
    }
  }
  // Merging the patch over a persisted start-vars object yields the end state.
  const merged = {...nativeVars(script, 1), ...castStageVars(script, 1, 'end')};
  assert.equal(merged.fuf_sn5, 'cuilu');
  assert.equal(merged.fuf_s5, 'cuilu_normal');
});

test('playback end marker clears and scopes by owner/index', () => {
  clearCastEnded();
  assert.equal(useCastEnd.getState().end, null);
  markCastEnded('work-1', 2);
  assert.deepEqual(useCastEnd.getState().end, {owner: 'work-1', index: 2});
  markCastEnded('work-1', 3);
  assert.deepEqual(useCastEnd.getState().end, {owner: 'work-1', index: 3});
  clearCastEnded();
  assert.equal(useCastEnd.getState().end, null);
});

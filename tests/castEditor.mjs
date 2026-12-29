import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TIMING,
  timingLabel,
  timingFullLabel,
  timingNote,
  cleanCue,
  cueFromLine,
  emptyCue,
  sameCue,
  formatCue,
  realCastIds,
  onstageAtCue,
  setEnter,
  setExit,
  setReplace,
  enterOptionState,
  exitOptionState,
  replaceSourceOptions,
  offstageWarningsFor,
  applyState,
  clearState,
  formatCastNotice,
  lineHasOtherTiming,
} from '../src/components/LeftPane/castEditorModel.ts';

const CAST = {
  narrator: {name: '地の文', slot: 0},
  a: {name: 'ア', slot: 1},
  b: {name: 'ビ', slot: 1},
  c: {name: 'シー', slot: 2},
  d: {name: 'ディー', slot: 3},
};

function baseScript() {
  return {
    cast: CAST,
    initialCast: ['a', 'c'],
    lines: [
      {lineId: 'l0', speaker: 'a', text: 'one'},
      {lineId: 'l1', speaker: 'c', text: 'two'},
      {lineId: 'l2', speaker: 'a', text: 'three'},
    ],
  };
}

test('default timing is start and labels are Japanese', () => {
  assert.equal(DEFAULT_TIMING, 'start');
  assert.equal(timingLabel('start'), '開始時');
  assert.equal(timingLabel('end'), '終了時');
  assert.equal(timingFullLabel('start'), '行の開始時');
  assert.equal(timingFullLabel('end'), '行の終了時');
  assert.match(timingNote('start'), /始まる前/);
  assert.match(timingNote('end'), /終わった後/);
});

test('cueFromLine reads start fields and afterCast separately without sharing', () => {
  const line = {
    lineId: 'x', speaker: 'a', text: 't',
    enter: ['b'], exit: ['c'], replace: {a: 'b'},
    afterCast: {enter: ['d']},
  };
  assert.deepEqual(cueFromLine(line, 'start'), {enter: ['b'], exit: ['c'], replace: {a: 'b'}});
  assert.deepEqual(cueFromLine(line, 'end'), {enter: ['d']});
  assert.deepEqual(cueFromLine({lineId: 'p', speaker: 'a', text: 't'}, 'end'), {});
  // Returned values are copies: mutating them does not touch the line.
  const start = cueFromLine(line, 'start');
  start.enter.push('d');
  assert.deepEqual(line.enter, ['b']);
});

test('cleanCue drops empty fields and normalizes malformed values', () => {
  assert.deepEqual(cleanCue({enter: [], exit: ['a', 'a', ''], replace: {}}), {exit: ['a']});
  assert.deepEqual(cleanCue({replace: {a: 'b', bad: 3}}), {replace: {a: 'b'}});
  assert.deepEqual(cleanCue(null), {});
  assert.equal(emptyCue({}), true);
  assert.equal(emptyCue({enter: []}), true);
  assert.equal(emptyCue({exit: ['a']}), false);
  assert.equal(sameCue({enter: ['a', 'b'], exit: []}, {enter: ['a', 'b']}), true);
  assert.equal(sameCue({enter: ['a']}, {enter: ['b']}), false);
});

test('formatCue names actors in Japanese and reports empty as 指定なし', () => {
  assert.equal(formatCue({}, CAST), '指定なし');
  assert.equal(
    formatCue({enter: ['b'], exit: ['c'], replace: {a: 'b'}}, CAST),
    '登場：ビ ／ 退場：シー ／ 交代：ア→ビ',
  );
});

test('real cast ids exclude narrator and onstageAtCue distinguishes start and end', () => {
  const script = baseScript();
  assert.deepEqual(realCastIds(script), ['a', 'b', 'c', 'd']);
  script.lines[0].enter = ['b'];
  script.lines[0].afterCast = {enter: ['d']};
  assert.deepEqual(onstageAtCue(script, 0, 'start'), ['a', 'c']);
  // End cue point = after start cue of the same line.
  assert.deepEqual(onstageAtCue(script, 0, 'end'), ['a', 'b', 'c']);
  assert.deepEqual(onstageAtCue(script, 1, 'start'), ['a', 'b', 'c', 'd']);
});

test('setEnter/setExit/setReplace return new cues and omit empty fields', () => {
  const original = {enter: ['b'], exit: ['c'], replace: {a: 'b'}};
  const next = setEnter(original, 'd', true);
  assert.deepEqual(next.enter, ['b', 'd']);
  assert.deepEqual(original.enter, ['b']);
  assert.deepEqual(setExit(next, 'c', false).exit, undefined);
  assert.deepEqual(setEnter({}, 'b', true), {enter: ['b']});
  assert.deepEqual(setEnter({enter: ['b']}, 'b', false), {});
  assert.deepEqual(setReplace({}, 'a', 'b'), {replace: {a: 'b'}});
  assert.deepEqual(setReplace({replace: {a: 'b'}}, 'a', undefined), {});
});

test('enter options disable already-onstage actors and slot collisions via real planner', () => {
  const script = baseScript();
  const cue = {};
  // b shares slot 1 with onstage a: entering without removing a is rejected by the planner.
  const enterB = enterOptionState(script, 0, 'start', cue, 'b');
  assert.equal(enterB.selected, false);
  assert.equal(enterB.disabled, true);
  assert.match(enterB.reason, /枠1|登場/);
  // c is onstage at line 0 start.
  const enterC = enterOptionState(script, 0, 'start', cue, 'c');
  assert.equal(enterC.disabled, true);
  // d slot 3 is free.
  const enterD = enterOptionState(script, 0, 'start', cue, 'd');
  assert.equal(enterD.disabled, false);
  assert.deepEqual(enterD.nextCue, {enter: ['d']});
  // Removing a selected enter is allowed if chronology stays valid.
  const selected = {enter: ['d']};
  const removeD = enterOptionState(script, 0, 'start', selected, 'd');
  assert.equal(removeD.selected, true);
  assert.equal(removeD.disabled, false);
  assert.deepEqual(removeD.nextCue, {});
});

test('exit options disable offstage actors and actors needed by later cues', () => {
  const script = baseScript();
  // b is offstage at line 0.
  assert.equal(exitOptionState(script, 0, 'start', {}, 'b').disabled, true);
  // a is onstage and can exit at line 0 start (later line speakers may warn but chronology is valid).
  const exitA = exitOptionState(script, 0, 'start', {}, 'a');
  assert.equal(exitA.disabled, false);
  assert.deepEqual(exitA.nextCue, {exit: ['a']});
  // At end timing, c is onstage after line 0 start.
  assert.equal(exitOptionState(script, 0, 'end', {}, 'c').disabled, false);
  // If a is replaced by b at line 0 start, a is no longer onstage, so exiting a in the same cue is invalid.
  const replaced = {replace: {a: 'b'}};
  const conflict = exitOptionState(script, 0, 'start', replaced, 'a');
  assert.equal(conflict.disabled, true);
  assert.match(conflict.reason, /舞台にい(ない|ません)|退場/);
});

test('replace sources are same-slot swaps only and respect current stage state', () => {
  const script = baseScript();
  // At line 0 start: a(slot1) onstage with b(slot1) offstage; c(slot2) has no same-slot alternative.
  const sources = replaceSourceOptions(script, 0, 'start', {});
  assert.deepEqual(sources.map(s => s.from), ['a']);
  const a = sources[0];
  assert.equal(a.name, 'ア');
  assert.equal(a.target, '');
  const b = a.targets.find(t => t.to === 'b');
  assert.ok(b);
  assert.equal(b.disabled, false);
  assert.deepEqual(b.nextCue, {replace: {a: 'b'}});
  assert.ok(a.targets.find(t => t.to === ''));
  // Wrong slot target is not offered at all.
  assert.equal(a.targets.some(t => t.to === 'c'), false);
  // At line 1, a has been replaced? no: still onstage before line 1 start? line 0 has no replace, so a onstage.
  // After line 0 start replace a->b, at line 1 start b is onstage and can swap back to a.
  script.lines[0].replace = {a: 'b'};
  const atLine1 = replaceSourceOptions(script, 1, 'start', {});
  assert.deepEqual(atLine1.map(s => s.from), ['b']);
  const back = atLine1[0].targets.find(t => t.to === 'a');
  assert.equal(back.disabled, false);
  assert.deepEqual(back.nextCue, {replace: {b: 'a'}});
});

test('replacement selection round-trips through existing cue and removal', () => {
  const script = baseScript();
  const cue = {replace: {a: 'b'}};
  const sources = replaceSourceOptions(script, 0, 'start', cue);
  const a = sources.find(s => s.from === 'a');
  assert.equal(a.target, 'b');
  const current = a.targets.find(t => t.to === 'b');
  assert.equal(current.current, true);
  assert.equal(current.disabled, false);
  const none = a.targets.find(t => t.to === '');
  assert.equal(none.disabled, false);
  assert.deepEqual(none.nextCue, {});
});

test('end timing edits afterCast without touching start cues and validates chronology', () => {
  const script = baseScript();
  // end of line 1: c onstage, d offstage slot3. Exit c is valid; enter d valid.
  assert.equal(exitOptionState(script, 1, 'end', {}, 'c').disabled, false);
  assert.equal(enterOptionState(script, 1, 'end', {}, 'd').disabled, false);
  // line 2 speaker a is onstage; entering b at end of line 1 collides with a in slot1.
  const enterB = enterOptionState(script, 1, 'end', {}, 'b');
  assert.equal(enterB.disabled, true);
  // Entering d at end of line 1 is previewed as a cloned script.
  const state = applyState({script, index: 1, timing: 'end', cue: {enter: ['d']}, allowOffstage: false});
  assert.equal(state.disabled, false);
  assert.deepEqual(state.next.lines[1].afterCast, {enter: ['d']});
  assert.equal(state.next.lines[1].enter, undefined);
  assert.equal(state.next.lines[1].exit, undefined);
  assert.equal(state.next.lines[1].replace, undefined);
});

test('apply state requires change, non-empty clear path and offstage opt-in', () => {
  const script = baseScript();
  // No change.
  const same = applyState({script, index: 0, timing: 'start', cue: {}, allowOffstage: false});
  assert.equal(same.disabled, true);
  assert.match(same.reason, /変更/);
  // Exiting a at line 0 start makes line 0 speaker offstage; warning requires opt-in.
  const exitA = applyState({script, index: 0, timing: 'start', cue: {exit: ['a']}, allowOffstage: false});
  assert.equal(exitA.error, '');
  assert.ok(exitA.warnings.length >= 1);
  assert.equal(exitA.warnings[0].speaker, 'a');
  assert.equal(exitA.needsOffstageOptIn, true);
  assert.equal(exitA.disabled, true);
  assert.match(exitA.reason, /確認/);
  assert.deepEqual(exitA.next.lines[0].exit, ['a']);
  const opted = applyState({script, index: 0, timing: 'start', cue: {exit: ['a']}, allowOffstage: true});
  assert.equal(opted.needsOffstageOptIn, false);
  assert.equal(opted.disabled, false);
  // Draft empty when saved cue exists: clearing must go through 指定を解除.
  script.lines[0].enter = ['d'];
  const emptyDraft = applyState({script, index: 0, timing: 'start', cue: {}, allowOffstage: false});
  assert.equal(emptyDraft.disabled, true);
  assert.match(emptyDraft.reason, /指定を解除/);
  // Invalid cue reports the planner error and disables apply.
  const invalid = applyState({script, index: 0, timing: 'start', cue: {enter: ['b']}, allowOffstage: true});
  assert.notEqual(invalid.error, '');
  assert.equal(invalid.disabled, true);
  assert.equal(invalid.next, null);
});

test('end timing offstage warnings are computed from the preview script', () => {
  const script = baseScript();
  // If line 2 speaker is c and line 1 end exits c, c becomes offstage on line 2.
  script.lines[2].speaker = 'c';
  const warn = offstageWarningsFor(script, 1, 'end', {exit: ['c']});
  assert.equal(warn.length, 1);
  assert.equal(warn[0].speaker, 'c');
  assert.equal(warn[0].afterLine, 3);
  const state = applyState({script, index: 1, timing: 'end', cue: {exit: ['c']}, allowOffstage: false});
  assert.equal(state.needsOffstageOptIn, true);
  assert.equal(state.disabled, true);
  assert.equal(applyState({script, index: 1, timing: 'end', cue: {exit: ['c']}, allowOffstage: true}).disabled, false);
});

test('clear state validates later chronology and requires offstage opt-in', () => {
  const script = baseScript();
  script.lines[0].replace = {a: 'b'};
  script.lines[1].replace = {b: 'a'};
  // No saved cue for this timing: nothing to clear.
  const empty = clearState({script, index: 0, timing: 'end', allowOffstage: false});
  assert.equal(empty.disabled, true);
  assert.match(empty.reason, /解除する指定/);
  // Clearing line 1's replace when line 0 already swapped a->b: a becomes offstage on line 3 -> warning.
  const clear1 = clearState({script, index: 1, timing: 'start', allowOffstage: false});
  assert.equal(clear1.error, '');
  assert.ok(clear1.warnings.some(w => w.speaker === 'a'));
  assert.equal(clear1.disabled, true);
  assert.equal(clearState({script, index: 1, timing: 'start', allowOffstage: true}).disabled, false);
  // Clearing a cue that a later cue depends on is rejected by the planner.
  const badDependency = {
    cast: {narrator: {name: '地の文', slot: 0}, a: {name: 'ア', slot: 1}, b: {name: 'ビ', slot: 1}},
    initialCast: [],
    lines: [
      {lineId: 'z0', speaker: 'narrator', text: 'x', enter: ['a']},
      {lineId: 'z1', speaker: 'narrator', text: 'y', replace: {a: 'b'}},
    ],
  };
  const blocked = clearState({script: badDependency, index: 0, timing: 'start', allowOffstage: true});
  assert.notEqual(blocked.error, '');
  assert.equal(blocked.disabled, true);
  assert.equal(lineHasOtherTiming({afterCast: {enter: ['d']}}, 'start'), true);
  assert.equal(lineHasOtherTiming({enter: ['d']}, 'start'), false);
});

import {
  collectDeleteAnchors,
  probeNextAvailability,
} from '../src/components/LeftPane/structureModel.ts';
import {planStructure} from '../src/core/structurePlan.ts';
import {onstageActorIds} from '../src/components/LeftPane/lookEditorModel.ts';

test('delete impact UI lists afterCast cues and treats next-line afterCast as a conflict', () => {
  const script = {
    cast: {narrator: {name: '地の文', slot: 0}, a: {name: 'ア', slot: 1}, b: {name: 'ビ', slot: 1}},
    initialCast: ['a'],
    lines: [
      {lineId: 'l0', speaker: 'a', text: 'x', enter: ['b'], afterCast: {exit: ['b'], enter: ['a']}},
      {lineId: 'l1', speaker: 'a', text: 'y', afterCast: {enter: ['b']}},
    ],
  };
  const anchors = collectDeleteAnchors(script, 0);
  assert.deepEqual(anchors.map(a => a.key), ['cast']);
  assert.match(anchors[0].label, /終了時/);
  assert.match(anchors[0].detail, /登場：ビ/);
  assert.match(anchors[0].detail, /終了時 退場：ビ/);
  assert.match(anchors[0].detail, /終了時 登場：ア/);
  const next = probeNextAvailability(script, 0, anchors);
  assert.equal(next.cast, false, 'next line already has afterCast, so transfer must be disabled');
  // Dropping is still available and previews through the real planner.
  const op = {kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}};
  const planned = planStructure(script, 0, op);
  assert.equal(planned.lines.length, 1);
  assert.deepEqual(planned.lines[0].afterCast, {enter: ['b']});
});

test('look editor stage membership uses start phase so afterCast does not add actors on the same line', () => {
  const script = {
    cast: {narrator: {name: '地の文', slot: 0}, a: {name: 'ア', slot: 1}, b: {name: 'ビ', slot: 2}},
    initialCast: ['a'],
    lines: [
      {lineId: 'l0', speaker: 'a', text: 'x', afterCast: {enter: ['b']}},
      {lineId: 'l1', speaker: 'a', text: 'y'},
    ],
  };
  assert.deepEqual(onstageActorIds(script, 0), ['a']);
  assert.deepEqual(onstageActorIds(script, 1), ['a', 'b']);
});

test('formatCastNotice describes apply and clear in Japanese', () => {
  assert.match(formatCastNotice(9, 'start', false), /10行目.*開始時.*登退場/);
  assert.match(formatCastNotice(9, 'end', true), /10行目.*終了時.*解除/);
});

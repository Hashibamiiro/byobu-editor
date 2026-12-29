import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  applyState,
  cleanCue,
  combineMoveExitSuggestions,
  cueFromLine,
  exitOptionState,
  formatAnimSpec,
  formatCue,
  formatOffstageInlineSummary,
  sameCue,
  setEnter,
  setEnterAnim,
  setExit,
  setExitAnim,
  setReplace,
  setReplaceAnim,
} from '../src/components/LeftPane/castEditorModel.ts';

const read = p => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

function makeFourActorExitScript() {
  const lines = [];
  for (let i = 0; i < 14; i += 1) {
    lines.push({
      lineId: `l${i}`,
      speaker: i === 12 ? 'robbia' : 'narrator',
      text: `台詞${i + 1}`,
    });
  }
  // Line 13 (index 12) end exits 4 actors AND keeps unrelated enter for extra actor `g`.
  lines[12].afterCast = {
    exit: ['robbia', 'purpura', 'cerulean', 'gofun'],
    enter: ['extra'],
  };
  return {
    cast: {
      narrator: {name: '地の文', slot: 0},
      robbia: {name: 'ロッビア', slot: 1},
      purpura: {name: 'プルプラ', slot: 2},
      cerulean: {name: 'セリュレアン', slot: 3},
      gofun: {name: '胡粉', slot: 4},
      extra: {name: 'シーリュ', slot: 5},
    },
    initialCast: ['robbia', 'purpura', 'cerulean', 'gofun'],
    lines,
  };
}

test('combineMoveExitSuggestions merges 4 actors from line 13 end to line 13 start in one atomic plan, preserving unrelated cues and detecting offstage speaker', () => {
  const script = makeFourActorExitScript();
  const snapshot = structuredClone(script);
  const actorIds = ['robbia', 'purpura', 'cerulean', 'gofun'];

  const suggestions = actorIds.map(id => {
    const opt = exitOptionState(script, 12, 'start', {}, id);
    assert.equal(opt.disabled, true, `${id} exit at 13-start should conflict with 13-end`);
    assert.ok(opt.suggestion, `${id} should offer move-exit suggestion`);
    assert.equal(opt.suggestion.kind, 'move-exit');
    assert.equal(opt.suggestion.label, '13行目終了時の退場を開始時へ移す');
    return opt.suggestion;
  });

  const plan = combineMoveExitSuggestions(script, 12, 'start', {}, suggestions);
  assert.ok(plan);
  assert.equal(plan.ok, true);
  assert.equal(plan.error, '');
  assert.equal(plan.count, 4);
  assert.deepEqual(plan.actorIds, actorIds);
  assert.deepEqual(plan.actorNames, ['ロッビア', 'プルプラ', 'セリュレアン', '胡粉']);
  assert.equal(plan.label, '選択した4件の退場をまとめて移す');
  assert.match(plan.summary, /ロッビア・プルプラ・セリュレアン・胡粉（4件）/);
  assert.match(plan.summary, /13行目開始時へまとめて設定/);

  // Combined into 2 atomic steps: clear all 4 from 13-end (keeping extra's enter), add all 4 to 13-start.
  assert.equal(plan.steps.length, 2);
  assert.deepEqual(plan.steps[0], {
    index: 12,
    timing: 'end',
    cue: {enter: ['extra']},
  });
  assert.deepEqual(plan.steps[1], {
    index: 12,
    timing: 'start',
    cue: {exit: ['robbia', 'purpura', 'cerulean', 'gofun']},
  });

  // Line 13 speaker is robbia, who now exits at line 13 start -> offstage warning detected!
  assert.ok(plan.warnings.some(w => w.speaker === 'robbia' && w.afterLine === 13));
  // Resulting script has both steps applied and original script is untouched.
  assert.deepEqual(plan.nextScript.lines[12].afterCast, {enter: ['extra']});
  assert.deepEqual(plan.nextScript.lines[12].exit, ['robbia', 'purpura', 'cerulean', 'gofun']);
  assert.deepEqual(script, snapshot);
});

test('combineMoveExitSuggestions handles multiple conflict locations, preserves current draft cues, deduplicates, and returns null on empty', () => {
  const script = {
    cast: {
      narrator: {name: '地の文', slot: 0},
      a: {name: 'ア', slot: 1},
      b: {name: 'ビ', slot: 2},
      c: {name: 'シー', slot: 3},
    },
    initialCast: ['a', 'b'],
    lines: [
      {lineId: 'l0', speaker: 'narrator', text: '1'},
      {lineId: 'l1', speaker: 'narrator', text: '2', afterCast: {exit: ['a']}},
      {lineId: 'l2', speaker: 'narrator', text: '3', exit: ['b']},
    ],
  };

  assert.equal(combineMoveExitSuggestions(script, 0, 'start', {}, []), null);

  const optA = exitOptionState(script, 0, 'start', {enter: ['c']}, 'a');
  const optB = exitOptionState(script, 0, 'start', {enter: ['c']}, 'b');
  assert.ok(optA.suggestion && optB.suggestion);

  // Passing duplicate suggestion for `a` should deduplicate cleanly.
  const plan = combineMoveExitSuggestions(
    script,
    0,
    'start',
    {enter: ['c']},
    [optB.suggestion, optA.suggestion, optA.suggestion],
  );
  assert.ok(plan);
  assert.equal(plan.ok, true);
  assert.equal(plan.count, 2);
  // 2 clearing steps sorted chronologically (line 2 end before line 3 start) + 1 target step preserving enter: ['c'].
  assert.equal(plan.steps.length, 3);
  assert.deepEqual(plan.steps[0], {index: 1, timing: 'end', cue: {}});
  assert.deepEqual(plan.steps[1], {index: 2, timing: 'start', cue: {}});
  assert.deepEqual(plan.steps[2], {index: 0, timing: 'start', cue: {enter: ['c'], exit: ['b', 'a']}});
  assert.equal(plan.warnings.length, 0);
});

test('inline offstage warning summary and opt-in immediately enable applyState', () => {
  const script = makeFourActorExitScript();
  // Remove 13-end exit so we can test direct draft exit at 13-start.
  delete script.lines[12].afterCast;

  const blocked = applyState({
    script,
    index: 12,
    timing: 'start',
    cue: {exit: ['robbia']},
    allowOffstage: false,
  });
  assert.equal(blocked.warnings.length, 1);
  assert.equal(blocked.needsOffstageOptIn, true);
  assert.equal(blocked.disabled, true);
  assert.equal(
    formatOffstageInlineSummary(blocked.warnings),
    '舞台にいない話者（13行目 ロッビア）がいます。舞台外発話を許可してから保存してください。',
  );

  // Checking the inline offstage permission checkbox immediately enables apply.
  const allowed = applyState({
    script,
    index: 12,
    timing: 'start',
    cue: {exit: ['robbia']},
    allowOffstage: true,
  });
  assert.equal(allowed.warnings.length, 1);
  assert.equal(allowed.needsOffstageOptIn, false);
  assert.equal(allowed.disabled, false);
  assert.equal(allowed.reason, '');

  // Multi-warning summary formatting.
  assert.equal(
    formatOffstageInlineSummary([
      {afterLine: 13, beforeLine: 13, lineId: 'l12', speaker: 'robbia', speakerName: 'ロッビア', hasVoice: false},
      {afterLine: 14, beforeLine: 14, lineId: 'l13', speaker: 'purpura', speakerName: 'プルプラ', hasVoice: false},
    ]),
    '舞台にいない話者（13行目 ロッビア ほか1件）がいます。舞台外発話を許可してから保存してください。',
  );
});

test('animation state reading, editing, dirty detection, summary formatting, and independent replaceAnim.out/in preservation', () => {
  const cast = {
    narrator: {name: '地の文', slot: 0},
    a: {name: 'ア', slot: 1},
    b: {name: 'ビ', slot: 1},
    c: {name: 'シー', slot: 2},
    d: {name: 'ディー', slot: 3},
  };
  const line = {
    lineId: 'l0',
    speaker: 'narrator',
    text: 'hello',
    enter: ['d'],
    enterAnim: {kind: 'slide-up', ms: 500},
    exit: ['c'],
    exitAnim: {kind: 'fade', ms: 300},
    replace: {a: 'b'},
    replaceAnim: {
      out: {kind: 'slide-left', ms: 250},
      in: {kind: 'slide-right', ms: 450},
    },
    afterCast: {
      exit: ['d'],
      exitAnim: {kind: 'none'},
    },
  };

  // Reading start and end cues preserves all animation fields as independent copies.
  const startCue = cueFromLine(line, 'start');
  assert.deepEqual(startCue, {
    enter: ['d'],
    exit: ['c'],
    replace: {a: 'b'},
    enterAnim: {kind: 'slide-up', ms: 500},
    exitAnim: {kind: 'fade', ms: 300},
    replaceAnim: {
      out: {kind: 'slide-left', ms: 250},
      in: {kind: 'slide-right', ms: 450},
    },
  });
  const endCue = cueFromLine(line, 'end');
  assert.deepEqual(endCue, {
    exit: ['d'],
    exitAnim: {kind: 'none'},
  });

  // Independent replaceAnim.out / replaceAnim.in editing preserves the other side.
  const onlyOutChanged = setReplaceAnim(startCue, 'out', {kind: 'scale', ms: 600});
  assert.deepEqual(onlyOutChanged.replaceAnim, {
    out: {kind: 'scale', ms: 600},
    in: {kind: 'slide-right', ms: 450},
  });
  const onlyInChanged = setReplaceAnim(onlyOutChanged, 'in', {kind: 'none'});
  assert.deepEqual(onlyInChanged.replaceAnim, {
    out: {kind: 'scale', ms: 600},
    in: {kind: 'none'},
  });
  const outCleared = setReplaceAnim(onlyInChanged, 'out', undefined);
  assert.deepEqual(outCleared.replaceAnim, {in: {kind: 'none'}});
  const bothCleared = setReplaceAnim(outCleared, 'in', undefined);
  assert.equal(bothCleared.replaceAnim, undefined);

  // Orphaned animations are automatically dropped when their parent cue becomes empty.
  assert.deepEqual(setEnter(startCue, 'd', false).enterAnim, undefined);
  assert.deepEqual(setExit(startCue, 'c', false).exitAnim, undefined);
  assert.deepEqual(setReplace(startCue, 'a', undefined).replaceAnim, undefined);

  // cleanCue clamps ms and drops ms on kind === 'none'.
  assert.deepEqual(
    cleanCue({enter: ['d'], enterAnim: {kind: 'fade', ms: 9999}}),
    {enter: ['d'], enterAnim: {kind: 'fade', ms: 3000}},
  );
  assert.deepEqual(
    cleanCue({exit: ['c'], exitAnim: {kind: 'none', ms: 400}}),
    {exit: ['c'], exitAnim: {kind: 'none'}},
  );

  // Dirty detection via sameCue and applyState reacts to animation changes alone.
  const script = {
    cast,
    initialCast: ['a', 'c'],
    lines: [line],
  };
  assert.equal(sameCue(startCue, cueFromLine(line, 'start')), true);
  const editedAnim = setEnterAnim(startCue, {kind: 'fade', ms: 700});
  assert.equal(sameCue(startCue, editedAnim), false);

  const applied = applyState({
    script,
    index: 0,
    timing: 'start',
    cue: editedAnim,
    allowOffstage: true,
  });
  assert.equal(applied.changed, true);
  assert.equal(applied.disabled, false);
  assert.equal(applied.error, '');
  assert.deepEqual(applied.normalized.enterAnim, {kind: 'fade', ms: 700});
  assert.deepEqual(applied.normalized.replaceAnim, startCue.replaceAnim);

  const unchanged = applyState({
    script,
    index: 0,
    timing: 'start',
    cue: startCue,
    allowOffstage: true,
  });
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.disabled, true);

  // Summary formatting.
  assert.equal(formatAnimSpec({kind: 'none'}, 'enter'), '即時');
  assert.equal(formatAnimSpec({kind: 'slide-left', ms: 300}, 'exit'), '左へ 300ms');
  assert.equal(
    formatCue(startCue, cast),
    '登場：ディー（下から 500ms） ／ 退場：シー（フェード 300ms） ／ 交代：ア→ビ（出：左へ 250ms／入：右から 450ms）',
  );
});

test('CastEditor.tsx wires multi-toggle move-exit, inline offstage checkbox right above save buttons, and conditional animation controls', () => {
  const editor = read('components/LeftPane/CastEditor.tsx');
  const css = read('components/castEditor.css');

  // 1. Multi-toggle batch move-exit UI.
  assert.match(editor, /data-cast-move-toggle=/);
  assert.match(editor, /aria-pressed=\{isMoveSelected\}/);
  assert.match(editor, /data-cast-batch-move-box/);
  assert.match(editor, /選択した \{batchMovePlan\.count\} 件をまとめて確認・適用/);
  assert.match(editor, /data-cast-batch-move-confirm/);
  assert.match(editor, /data-cast-batch-move-clear/);
  assert.match(css, /\.cast-suggest-toggle\[aria-pressed="true"\]/);

  // 2. Inline offstage permission checkbox directly above [適用] action row.
  assert.match(editor, /data-cast-inline-offstage="apply"/);
  assert.match(editor, /data-cast-inline-offstage-checkbox/);
  assert.match(editor, /舞台外からの発話として許可する/);
  const inlinePos = editor.indexOf('data-cast-inline-offstage="apply"');
  const applyBtnPos = editor.indexOf('data-cast-apply');
  assert.ok(inlinePos > 0 && applyBtnPos > inlinePos, 'inline offstage checkbox appears directly above [適用]');
  assert.match(css, /\.cast-inline-offstage-optin/);

  // 3. Conditional animation controls with independent replace out/in.
  assert.match(editor, /label="登場の見せ方"/);
  assert.match(editor, /label="退場の見せ方"/);
  assert.match(editor, /label="出る人（退場）"/);
  assert.match(editor, /label="入る人（登場）"/);
  assert.match(editor, /dataKey="replace-out"/);
  assert.match(editor, /dataKey="replace-in"/);
  assert.match(editor, /既定（変更なし）/);
  assert.match(editor, /showMs = !!spec && spec\.kind !== 'none'/);
  assert.match(css, /\.cast-anim-row/);
});

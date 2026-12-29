import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  formatCastReason,
  enterOptionState,
  exitOptionState,
  replaceSourceOptions,
  applyState,
  clearState,
} from '../src/components/LeftPane/castEditorModel.ts';

const read = p => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');

function makeStoryScript() {
  const lines = [];
  for (let i = 0; i < 14; i += 1) {
    lines.push({
      lineId: `l${i}`,
      speaker: i === 11 ? 'cuilu' : 'narrator',
      text: `台詞${i + 1}`,
    });
  }
  // Line 13 (index 12) end exits cuilu and enters extra actor d (must be preserved).
  lines[12].afterCast = {exit: ['cuilu'], enter: ['d']};
  return {
    cast: {
      narrator: {name: '地の文', slot: 0},
      cuilu: {name: '翠露', slot: 1},
      alt: {name: '紅玉', slot: 1},
      c: {name: '蒼', slot: 2},
      d: {name: '琥珀', slot: 3},
    },
    initialCast: ['cuilu', 'c'],
    lines,
  };
}

test('formatCastReason converts raw actor IDs into Japanese display names while keeping unknown IDs', () => {
  const cast = {cuilu: {name: '翠露', slot: 1}, alt: {name: '紅玉', slot: 1}};
  assert.equal(
    formatCastReason('13行目の終了時の「cuilu」は舞台にいないため退場できません。', cast),
    '13行目の終了時の「翠露」は舞台にいないため退場できません。',
  );
  assert.equal(
    formatCastReason('枠1には既に「cuilu」がいるため「alt」を登場させられません（最大5人）。', cast),
    '枠1には既に「翠露」がいるため「紅玉」を登場させられません（最大5人）。',
  );
  assert.equal(
    formatCastReason('未登録の「unknown_id」です。', cast),
    '未登録の「unknown_id」です。',
  );
});

test('disabled cast options report Japanese actor names and never leak raw actor IDs', () => {
  const script = makeStoryScript();
  // Enter alt at line 1 start collides with onstage cuilu in slot 1.
  const enterAlt = enterOptionState(script, 0, 'start', {}, 'alt');
  assert.equal(enterAlt.disabled, true);
  assert.match(enterAlt.reason, /翠露/);
  assert.match(enterAlt.reason, /紅玉/);
  assert.doesNotMatch(enterAlt.reason, /cuilu|alt/);

  // Exit cuilu at line 10 end (index 9) conflicts with line 13 end (index 12) exit.
  const exitCuilu = exitOptionState(script, 9, 'end', {}, 'cuilu');
  assert.equal(exitCuilu.disabled, true);
  assert.match(exitCuilu.reason, /13行目/);
  assert.match(exitCuilu.reason, /翠露/);
  assert.doesNotMatch(exitCuilu.reason, /cuilu/);

  // applyState and clearState also format actor names.
  const invalidApply = applyState({script, index: 0, timing: 'start', cue: {enter: ['alt']}, allowOffstage: true});
  assert.match(invalidApply.error, /翠露/);
  assert.doesNotMatch(invalidApply.error, /cuilu/);

  const depScript = {
    cast: script.cast,
    initialCast: [],
    lines: [
      {lineId: 'z0', speaker: 'narrator', text: 'x', enter: ['cuilu']},
      {lineId: 'z1', speaker: 'narrator', text: 'y', exit: ['cuilu']},
    ],
  };
  const blockedClear = clearState({script: depScript, index: 0, timing: 'start', allowOffstage: true});
  assert.match(blockedClear.error, /翠露/);
  assert.doesNotMatch(blockedClear.error, /cuilu/);
});

test('exit conflict on another line offers impact-confirmed move-exit suggestion without dropping unrelated cues', () => {
  const script = makeStoryScript();
  const before = structuredClone(script);
  // Trying to exit cuilu at line 10 end (index 9) while cuilu exits at line 13 end (index 12).
  const opt = exitOptionState(script, 9, 'end', {}, 'cuilu');
  assert.equal(opt.disabled, true);
  assert.ok(opt.suggestion, 'move-exit suggestion is offered');
  assert.equal(opt.suggestion.kind, 'move-exit');
  assert.equal(opt.suggestion.label, '13行目の退場を10行目へ移す');
  assert.match(opt.suggestion.summary, /13行目終了時.*翠露.*退場を解除.*10行目終了時へ設定/);
  assert.equal(opt.suggestion.steps.length, 2);
  // Step 1 clears cuilu from line 13 end, preserving d's enter on line 13 end!
  assert.deepEqual(opt.suggestion.steps[0], {index: 12, timing: 'end', cue: {enter: ['d']}});
  assert.deepEqual(opt.suggestion.steps[1], {index: 9, timing: 'end', cue: {exit: ['cuilu']}});
  // Line 12 (index 11) has speaker cuilu, so moving exit to line 10 end surfaces an offstage warning!
  assert.ok(opt.suggestion.warnings.some(w => w.speaker === 'cuilu' && w.afterLine === 12));
  // Input script is never mutated.
  assert.deepEqual(script, before);
  assert.deepEqual(opt.suggestion.nextScript.lines[12].afterCast, {enter: ['d']});
  assert.deepEqual(opt.suggestion.nextScript.lines[9].afterCast, {exit: ['cuilu']});
});

test('replace conflict on same line/timing offers exit-to-replace suggestion preserving unrelated cues', () => {
  const script = makeStoryScript();
  // At line 13 end (index 12), current saved cue has {exit: ['cuilu'], enter: ['d']}.
  const currentCue = {exit: ['cuilu'], enter: ['d']};
  const rows = replaceSourceOptions(script, 12, 'end', currentCue);
  const cuiluRow = rows.find(r => r.from === 'cuilu');
  assert.ok(cuiluRow);
  const altTarget = cuiluRow.targets.find(t => t.to === 'alt');
  assert.ok(altTarget);
  assert.equal(altTarget.disabled, true);
  assert.match(altTarget.reason, /翠露/);
  assert.doesNotMatch(altTarget.reason, /cuilu/);
  assert.ok(altTarget.suggestion, 'same-line exit-to-replace suggestion is offered');
  assert.equal(altTarget.suggestion.kind, 'exit-to-replace');
  assert.equal(altTarget.suggestion.label, '13行目の退場を交代に変更');
  assert.match(altTarget.suggestion.summary, /13行目終了時.*翠露の退場を解除.*翠露→紅玉の交代/);
  assert.equal(altTarget.suggestion.steps.length, 1);
  assert.deepEqual(altTarget.suggestion.steps[0], {
    index: 12,
    timing: 'end',
    cue: {enter: ['d'], replace: {cuilu: 'alt'}},
  });
  assert.deepEqual(altTarget.suggestion.nextScript.lines[12].afterCast, {
    enter: ['d'],
    replace: {cuilu: 'alt'},
  });
});

test('replace conflict on another line offers exit-to-replace suggestion across lines', () => {
  const script = makeStoryScript();
  // At line 10 end (index 9), replacing cuilu->alt conflicts with cuilu's exit at line 13 end.
  const rows = replaceSourceOptions(script, 9, 'end', {});
  const cuiluRow = rows.find(r => r.from === 'cuilu');
  assert.ok(cuiluRow);
  const altTarget = cuiluRow.targets.find(t => t.to === 'alt');
  assert.ok(altTarget);
  assert.equal(altTarget.disabled, true);
  assert.ok(altTarget.suggestion);
  assert.equal(altTarget.suggestion.kind, 'exit-to-replace');
  assert.equal(altTarget.suggestion.label, '13行目の退場を解除して10行目で交代');
  assert.equal(altTarget.suggestion.steps.length, 2);
  assert.deepEqual(altTarget.suggestion.steps[0], {index: 12, timing: 'end', cue: {enter: ['d']}});
  assert.deepEqual(altTarget.suggestion.steps[1], {index: 9, timing: 'end', cue: {replace: {cuilu: 'alt'}}});
});

test('unsafe move-exit suggestion is suppressed when intermediate chronology would fail', () => {
  const script = {
    cast: {
      narrator: {name: '地の文', slot: 0},
      cuilu: {name: '翠露', slot: 1},
      alt: {name: '紅玉', slot: 1},
    },
    initialCast: ['cuilu'],
    lines: [
      {lineId: 'l0', speaker: 'narrator', text: '1'},
      {lineId: 'l1', speaker: 'narrator', text: '2', afterCast: {exit: ['cuilu']}},
      {lineId: 'l2', speaker: 'narrator', text: '3', enter: ['alt']},
    ],
  };
  // Moving line 2 end exit to line 1 end: step 1 (removing line 2 end exit) fails because line 3 enters alt in slot 1.
  const opt = exitOptionState(script, 0, 'end', {}, 'cuilu');
  assert.equal(opt.disabled, true);
  assert.equal(opt.suggestion, undefined);
});

test('CastEditor renders visible DOM disabled reasons, explicit suggestion confirmation, and header-relative mobile top', () => {
  const castEditor = read('components/LeftPane/CastEditor.tsx');
  assert.match(castEditor, /data-cast-enter-reasons/);
  assert.match(castEditor, /data-cast-exit-reasons/);
  assert.match(castEditor, /data-cast-replace-reasons/);
  assert.match(castEditor, /data-cast-suggestion=/);
  assert.match(castEditor, /data-cast-suggestion-confirm-box/);
  assert.match(castEditor, /data-cast-suggestion-confirm/);
  assert.match(castEditor, /data-cast-suggestion-cancel/);
  assert.match(castEditor, /data-cast-suggestion-summary/);

  const castCss = read('components/castEditor.css');
  const narrow = castCss.slice(castCss.indexOf('@media (max-width: 699px)'));
  assert.doesNotMatch(narrow, /54px/, 'narrow media query must not hardcode 54px top offset');
  assert.match(narrow, /top:\s*calc\(var\(--byobu-main-header-h,\s*44px\)\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)\s*!important/);
});

test('TakeEditor omits 下書きなし, separates status/notice, notes remaining drafts on consent revoke, clears baseline on self-delete, and collapses guide', () => {
  const take = read('components/LeftPane/TakeEditor.tsx');
  assert.doesNotMatch(take, /下書きなし/, 'redundant 下書きなし must be omitted');
  assert.match(take, /data-draft-status/);
  assert.match(take, /data-draft-state="saved"/);
  assert.match(take, /data-draft-message/);
  assert.match(take, /下書きの端末保存の同意を解除しました。保存済みの下書きは残っています。/);
  // deleteDraft updates baseline.draftSavedAt when matching existing.savedAt
  const delBlock = take.slice(take.indexOf('const deleteDraft='), take.indexOf('const takes='));
  assert.match(delBlock, /setBaseline\([^)]*draftSavedAt===existing\.savedAt/);
  // Collapsible details/summary guide defaulting to collapsed
  assert.match(take, /<details className="take-guide" data-take-guide>/);
  assert.match(take, /<summary className="take-guide-summary" data-take-guide-summary>/);
  assert.match(take, /声の反映：生成→試聴→採用→閉じる/);
  assert.match(take, /下書き保存だけでは再生音は変わらず/);
  assert.match(take, /ページを閉じたり再読込すると消えて/);

  const takeCss = read('components/LeftPane/TakeEditor.css');
  assert.match(takeCss, /\.take-editor \.take-draft\{/, 'must match nested .take-draft inside .take-body');
  assert.match(takeCss, /\.take-guide-summary/);
  assert.match(takeCss, /\.take-draft-status/);
});

test('ChatStream shows 1-based .cue-index during script edit, prioritizes blocked title over failure, and localizes packAudio chunk errors', () => {
  const chat = read('components/LeftPane/ChatStream.tsx');
  // 1-based line numbers during scriptOpen without breaking cue-row / play button visibility
  assert.match(chat, /className=\{nav\|\|soundOpen\?'cue-row':''\}/);
  assert.match(chat, /scriptOpen&&!soundOpen&&!nav&&<button[^>]*className="cue-index script-index"[^>]*onClick=\{\(\)=>selectScriptLine\(i\)\}[^>]*>\{i\+1\}<\/button>/);
  // Preserves all interaction bindings on play button & audio-line
  assert.match(chat, /onContextMenu=\{/);
  assert.match(chat, /onPointerDown=\{/);
  assert.match(chat, /onDoubleClick=\{/);
  // Stale/blocked title prioritized over ttsClient.failure
  const titleStart = chat.indexOf('const buttonTitle=');
  const titleBlock = chat.slice(titleStart, chat.indexOf('return <div', titleStart));
  assert.match(titleBlock, /blocked\s*\?[\s\S]*音声確認待ち[\s\S]*:\s*\(ttsClient\.failure\(actor\.voice,(?:speakText|line\.text)\)/);
  // Clean Japanese error when loadPackAudioModule.load() fails
  assert.match(chat, /loadPackAudioModule\.load\(\)[\s\S]{0,160}書き出し機能の読み込みに失敗しました。/);
});

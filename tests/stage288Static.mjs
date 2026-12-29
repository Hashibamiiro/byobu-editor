import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  SCRIPT_CONFIRM_SELECTOR,
  tabWrapIndex,
} from '../src/components/LeftPane/scriptModalLifecycle.ts';
import {
  offstageOptInLabel,
  offstageWarningHeading,
  offstageWarningItemLabel,
  offstageWarningSummary,
} from '../src/components/LeftPane/offstageWarningModel.ts';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('modal helper targets every .script-confirm child dialog, including future ones', () => {
  assert.equal(SCRIPT_CONFIRM_SELECTOR, '.script-confirm');
  const lifecycle = read('src/components/LeftPane/scriptModalLifecycle.ts');
  assert.match(lifecycle, /querySelectorAll<HTMLElement>\(SCRIPT_CONFIRM_SELECTOR\)/);
  assert.match(lifecycle, /\.inert\s*=\s*true/);
  assert.match(lifecycle, /registerScriptModalDismiss/);
});

test('Tab/Shift+Tab wrapping only intervenes at the edges or outside the dialog', () => {
  assert.equal(tabWrapIndex(0, 3, true), 2);
  assert.equal(tabWrapIndex(2, 3, false), 0);
  assert.equal(tabWrapIndex(1, 3, false), null);
  assert.equal(tabWrapIndex(1, 3, true), null);
  assert.equal(tabWrapIndex(-1, 3, false), 0);
  assert.equal(tabWrapIndex(-1, 3, true), 2);
  assert.equal(tabWrapIndex(0, 0, false), null);
  assert.equal(tabWrapIndex(0, 1, false), 0);
});

test('offstage warning labels name line numbers before/after and include voice state', () => {
  const warnings = [
    {lineId: 'l13', speaker: 'cuilu', speakerName: 'ツイリュ', text: 'twelve', beforeLine: 13, afterLine: 12, hasVoice: true},
    {lineId: 'l1', speaker: 'a', speakerName: 'A', text: 'one', beforeLine: null, afterLine: 2, hasVoice: false},
  ];
  assert.match(offstageWarningHeading(2), /2件/);
  assert.match(offstageWarningHeading(2), /舞台にいない話者/);
  assert.equal(offstageOptInLabel(2).includes('2件'), true);
  assert.match(offstageOptInLabel(2), /舞台外発話/);
  const first = offstageWarningItemLabel(warnings[0]);
  assert.match(first, /12行目/);
  assert.match(first, /元13行目/);
  assert.match(first, /ツイリュ/);
  assert.match(first, /音声/);
  const second = offstageWarningItemLabel(warnings[1]);
  assert.match(second, /2行目/);
  assert.match(second, /復元/);
  assert.match(offstageWarningSummary(warnings), /12行目.*ツイリュ/);
});

test('ScriptEditor installs the common child-modal lifecycle and restores focus', () => {
  const editor = read('src/components/LeftPane/ScriptEditor.tsx');
  assert.match(editor, /installScriptModalLifecycle/);
  assert.match(editor, /dismissTopScriptModal/);
});

test('LineTrashDialog registers nested purge Esc handling and no longer claims backup cannot include trash', () => {
  const dialog = read('src/components/LeftPane/LineTrashDialog.tsx');
  assert.match(dialog, /registerScriptModalDismiss/);
  assert.doesNotMatch(dialog, /書き出しには対応していません/);
  assert.match(dialog, /削除した台詞を含める/);
  assert.match(dialog, /軽量版/);
  assert.match(dialog, /\.byobu/);
  assert.match(dialog, /鑑賞版/);
  assert.match(dialog, /既定/);
});

test('child modals sit above the app header and keep their headings clear at 320/360/600', () => {
  const css = read('src/components/scriptEditor.css');
  assert.match(css, /\.script-editor:has\(\.script-confirm\)\s*\{[^}]*z-index:\s*50[1-9]\d/);
  const mobile = css.slice(css.indexOf('@media (max-width: 699px)'));
  assert.match(mobile, /dialog\.script-editor\s+\.script-confirm/);
  assert.match(mobile, /padding:\s*108px 14px 14px/);
  assert.match(mobile, /max-height:\s*calc\(100dvh - 122px\)/);
});

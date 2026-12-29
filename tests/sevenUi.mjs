import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

test('CastManager derives slot limits from core and handles 7 plus offstage', () => {
  const tsx = src('components/RightPane/CastManager.tsx');
  assert.match(tsx, /MAX_STAGE_ACTORS,\s*\n\s*STAGE_SLOTS,/);
  assert.match(tsx, /isActorSlot,\s*\n\s*isStageSlot,/);
  assert.match(tsx, /Object\.fromEntries\(\s*\n\s*STAGE_SLOTS\.map\(\(s\) => \[s, \[\]\]\)/);
  assert.match(tsx, /if \(isStageSlot\(actor\.slot\)\) \{\s*\n\s*set\.add\(id\);/);
  assert.match(tsx, /isActorSlot\(actor\.slot\) \? actor\.slot : 0/);
  assert.match(tsx, /data-cast-slot-count=\{MAX_STAGE_ACTORS\}/);
  assert.match(tsx, /現在 枠1〜枠\{MAX_STAGE_ACTORS\} がすべて使用中です/);
  assert.doesNotMatch(tsx, /slot\s*<=\s*5|slot\s*>\s*5|slot\s*<\s*1\s*\|\|\s*slot\s*>\s*5/);
  assert.doesNotMatch(tsx, /setSlot\(5\)/);
});

test('VisualPane renders up to 7 tabs and equal cut-in panels', () => {
  const tsx = src('components/RightPane/VisualPane.tsx');
  assert.match(tsx, /import \{ MAX_STAGE_ACTORS \} from '\.\.\/\.\.\/core\/castManager'/);
  assert.doesNotMatch(tsx, /Math\.min\(scnt,\s*5\)/);
  assert.match(tsx, /Math\.min\(scnt, MAX_STAGE_ACTORS\)/);
  assert.match(tsx, /data-panels=\{scnt\}/);
  assert.match(tsx, /data-actors=\{players\.length\}/);
  assert.match(tsx, /data-slot=\{slot\}/);
});

test('SettingsModal exposes 7 crop controls and the 1-7 shortcut legend', () => {
  const tsx = src('components/SettingsModal.tsx');
  assert.match(tsx, /import \{ MAX_STAGE_ACTORS \} from '\.\.\/core\/castManager'/);
  assert.match(tsx, /Math\.min\(scnt, MAX_STAGE_ACTORS\)/);
  assert.doesNotMatch(tsx, /Math\.min\(scnt, 5\)/);
  assert.match(tsx, /<code>1-7<\/code> キャラ切替/);
});

test('ViewerBar adds 6-7 actor shortcuts while useShortcuts keeps legacy 1-5', () => {
  const bar = src('components/LeftPane/ViewerBar.tsx');
  const hooks = src('hooks/useShortcuts.ts');
  assert.match(bar, /e\.key\s*!==\s*'6'\s*&&\s*e\.key\s*!==\s*'7'/);
  assert.match(bar, /layer\.setViewMode\('char_portrait', ?slot\)/);
  assert.match(hooks, /e\.key >= '1' && e\.key <= '5'/);
});

test('stage and cut-in CSS encode equal seventh panels and responsive controls', () => {
  const stage = src('styles/stage.css');
  const pane = src('styles/fuf-pane.css');
  assert.match(stage, /\.theatre\[data-actor-count="7"\]>button\{width:calc\(100% \/ 7\)\}/);
  assert.match(stage, /\.theatre\[data-actor-count="7"\]>button img\{height:min\(89cqh,calc\(var\(--person\) \* 2\.95\)\)\}/);
  assert.match(stage, /\.byobu-right \.fuf-tabs2\{[^}]*flex-wrap:wrap/);
  assert.match(pane, /\.fuf-multi\.n7 > figure \{ flex: 1 1 0%; \}/);
  assert.doesNotMatch(stage, /\.theatre\[data-actor-count="7"\][^{]*\{[^}]*overflow:\s*visible/);
});

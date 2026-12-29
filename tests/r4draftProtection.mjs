import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {buildDictionary} from '../src/i18n/runtime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const dictDir = new URL('../src/i18n/dict/', import.meta.url);
const dictFiles = readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort();
const rawDicts = Object.fromEntries(dictFiles.map((file) => [file, JSON.parse(readFileSync(new URL(file, dictDir), 'utf8'))]));

const REQUIRED_KEYS = [
  // The ten r3 review gap keys.
  '未保存の翻訳があります',
  '破棄して続行',
  'キャンセルすると下書きを残したまま戻ります。',
  '翻訳方法を変更すると、未保存の対訳は破棄されます。',
  '訳語・口調の指定を変更すると、未保存の対訳は破棄されます。',
  '翻訳先を変更すると、未保存の翻訳下書き（本文・ロア）は破棄されます。',
  '翻訳範囲を変更すると、未保存の対訳は破棄されます。',
  '翻訳パネルを折り畳むと、未保存の下書き（本文・ロア）は破棄されます。',
  '台本編集を閉じると、未保存の翻訳下書き（本文・ロア）は破棄されます。',
  '翻訳の未保存下書きもあります。破棄の確認後に閉じます。',
  // r4 additions: info-only, inspect re-check, PLaMo target change, kept notice, stale guard.
  '情報のみを切り替えると、未保存の本文翻訳の下書きは破棄されます。',
  '対訳を確認し直すと、未保存の対訳は破棄されます。',
  '台本の行を変更すると、未保存の本文翻訳の下書きは破棄されます。',
  '翻訳方法をPLaMoに変更すると翻訳先が日本語になり、未保存の翻訳下書き（本文・ロア）は破棄されます。',
  '原文が変更されたため、この翻訳下書きは保存できません。原文を確認して下書きを破棄してください。',
  '破棄して確認',
  '下書きを破棄',
];

test('r4 draft dictionary covers every new confirmation and notice in all five UI languages', () => {
  const draft = rawDicts['draftR4.json'];
  assert.ok(draft, 'draftR4.json exists');
  const dict = buildDictionary(rawDicts);
  for (const key of REQUIRED_KEYS) {
    const tuple = draft[key];
    assert.ok(Array.isArray(tuple) && tuple.length === 4, `draftR4 has 4 translations for ${key}`);
    for (const value of tuple) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `non-empty translation for ${key}`);
      assert.doesNotMatch(value, /[\u3040-\u30ff]/, `no kana in non-Japanese translation for ${key}: ${value}`);
    }
    // Japanese source plus en / zh-CN / zh-TW / ko = five UI languages.
    assert.deepEqual(dict.get(key), tuple);
    // New keys must not silently shadow an existing dictionary entry elsewhere.
    const otherFiles = dictFiles.filter((file) => file !== 'draftR4.json' && Object.prototype.hasOwnProperty.call(rawDicts[file], key));
    assert.deepEqual(otherFiles, [], `${key} is only defined in draftR4.json`);
  }
});

test('r4 wiring keeps the translation panel mounted across line moves and localizes confirmations', () => {
  const panel = read('src/components/LeftPane/TranslationPanel.tsx');
  const script = read('src/components/LeftPane/ScriptEditor.tsx');
  const lore = read('src/components/LeftPane/LoreTranslate.tsx');
  const guard = read('src/components/LeftPane/draftGuard.ts');

  // Panel key no longer contains safeIndex/lines: simple line moves must keep drafts.
  assert.match(script, /<TranslationPanel key=\{work\.id\} /);
  assert.doesNotMatch(script, /<TranslationPanel key=\{`\$\{work\.id\}:\$\{safeIndex\}/);

  // Guard contract carries deferred result handling and a body-only pending probe.
  assert.match(guard, /DraftProceedResult/);
  assert.match(guard, /hasBodyDrafts\?: \(\) => boolean/);

  // Deferred discard reasons keep drafts when the parent change fails.
  assert.match(panel, /DEFERRED_DISCARD_REASONS=new Set\(\['info-only','structure','reply'\]\)/);
  assert.match(panel, /if\(result===false\)return;/);
  assert.match(panel, /hasBodyDrafts:\(\)=>hasPendingPreviewBody\(\)/);

  // Stale draft guard: old translations cannot be applied after source changes.
  assert.match(panel, /draftSourceRef/);
  assert.match(panel, /const draftStale=/);
  assert.match(panel, /data-translation-stale/);
  assert.match(panel, /draftStale\|\|applying/);

  // External-AI inspect re-press asks and keeps old drafts on a failed parse.
  assert.match(panel, /openExit\('reply'/);
  assert.match(panel, /function inspect\(raw:string,manual=true\)\{[\s\S]*?const parsed=parseTranslation\(raw,rows\);/);
  assert.match(panel, /inspectConfirmedRef/);

  // PLaMo method change that also changes the target includes lore drafts.
  assert.match(panel, /next==='plamo'&&target!=='ja'/);
  assert.match(panel, /openExit\('method-target'/);

  // Kept-row notices in both panels.
  assert.match(panel, /data-kept-rows/);
  assert.match(lore, /data-lore-kept-rows/);
  assert.match(lore, /merged\.userKept\.map/);

  // Lore inspect re-press asks and only replaces on a successful parse.
  assert.match(lore, /kind: 'inspect'/);
  assert.match(lore, /function applyInspect\(raw: string\)/);
  assert.match(lore, /pendingChange\.kind === 'inspect'/);

  // Script editor confirmations use explicit t() so non-Japanese UIs translate them.
  assert.match(script, /t\('翻訳の未保存下書きもあります。破棄の確認後に閉じます。', undefined, uiLang\)/);
  assert.match(script, /guardStructureChange\('structure'/);
  assert.match(script, /requestChildDiscard\('info-only'/);

  // Script editor and panel use translation keys that exist in the dictionary.
  for (const key of REQUIRED_KEYS) {
    assert.ok(Object.prototype.hasOwnProperty.call(rawDicts['draftR4.json'], key), key);
  }
  assert.match(panel, /t\(exitMessage\(pendingExit\.reason\),undefined,lang\)/);
  assert.match(panel, /t\('破棄して続行',undefined,lang\)/);
});

test('r4 review regressions: modal hotkey guard parity, generic FloatingPane confirm body, focus trap guard', () => {
  const shortcuts = read('src/hooks/useShortcuts.ts');
  const viewerBar = read('src/components/LeftPane/ViewerBar.tsx');
  for (const [label, src] of [['useShortcuts', shortcuts], ['ViewerBar', viewerBar]]) {
    assert.match(src, /dialog:modal/, `${label} must block behind native modal dialogs`);
    assert.match(src, /\[role="alertdialog"\]/, `${label} must block behind alertdialogs`);
  }
  const worldCss = read('src/styles/interactiveWorld.css');
  assert.match(read('src/components/FloatingPane.tsx'), /hidden=\{displayMinimized\}/);
  assert.doesNotMatch(worldCss, /\.byobu-floating-pane--confirm \.byobu-floating-body\[hidden\]/);
  const trap = read('src/components/LeftPane/modalFocusTrap.ts');
  assert.match(trap, /requestAnimationFrame\(\(\) => \{ if \(!disposed && !dialog\.contains\(document\.activeElement\)\) focusInitial\(dialog\); \}\)/);
  assert.match(trap, /setTimeout\(\(\) => \{ if \(!disposed && !dialog\.contains\(document\.activeElement\)\) focusInitial\(dialog\); \}, 40\)/);
});

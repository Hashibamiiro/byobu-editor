import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {buildDictionary} from '../src/i18n/runtime.ts';
import {sharedTermPairs} from '../src/components/LeftPane/loreTranslateModel.ts';
import {relevantTerms as relevant} from '../src/core/termSelection.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('r2gold dictionaries: new lore confirmation keys are complete in all UI languages without duplicates', () => {
  const dictDir = new URL('../src/i18n/dict/', import.meta.url);
  const modules = {};
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(readFileSync(new URL(name, dictDir), 'utf8'));
  }
  const keys = [
    '未保存の対訳があります',
    '選択を変更して対訳を破棄しますか？',
    '選択を変更すると、未保存の対訳は破棄されます。',
    '破棄して変更',
    '閉じると未保存の対訳は破棄されます。',
    '翻訳を実行中です。中止して閉じますか？',
    '中止して閉じる',
    '破棄して閉じる',
  ];
  const dict = modules['loreTranslate.json'];
  const built = buildDictionary(modules);
  for (const key of keys) {
    const values = dict[key];
    assert.ok(Array.isArray(values) && values.length === 4, `4 translations required for ${key}`);
    for (const value of values) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(values[1] + values[2], /[\u3040-\u30ff]/, `kana leaked for ${key}`);
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['loreTranslate.json'], `duplicate dictionary key ${key}`);
    assert.deepEqual(built.get(key), values);
  }
});

test('r2gold Esc ownership: topmost floating window consumes Escape before parent script close', () => {
  const stack = read('src/components/floatingStack.ts');
  assert.match(stack, /export function registerFloatingEscape\(/);
  assert.match(stack, /export function topFloatingWindow\(/);
  assert.match(stack, /export function handleFloatingEscape\(/);
  assert.match(stack, /escapeHandlers\.get\(top\)/);

  const script = read('src/components/LeftPane/ScriptEditor.tsx');
  assert.match(script, /import \{activateFloatingWindow, handleFloatingEscape, registerFloatingWindow\} from '\.\.\/floatingStack'/);
  const keyBlock = script.slice(script.indexOf('const onKey = (e: KeyboardEvent)'));
  const floatingCall = keyBlock.indexOf('handleFloatingEscape(dialog.current)');
  const closeCall = keyBlock.indexOf('requestClose();');
  assert.ok(floatingCall > 0 && closeCall > floatingCall, 'parent close must run after child Escape ownership');
  assert.match(script, /onCancel=\{e => \{[\s\S]*handleFloatingEscape\(dialog\.current\)/);

  const pane = read('src/components/FloatingPane.tsx');
  assert.match(pane, /onEscape\?: \(\) => void/);
  assert.match(pane, /registerFloatingEscape\(paneRef\.current, onEscape\)/);
  assert.match(pane, /window\.addEventListener\('keydown', onKey, true\)/);
  assert.match(pane, /const maxY = Math\.max\(minY, window\.innerHeight - h - 8\)/);
  assert.match(pane, /new ResizeObserver\(reclamp\)/);

  const windowSrc = read('src/components/LeftPane/LoreTranslateWindow.tsx');
  assert.match(windowSrc, /onClose=\{requestClose\}/);
  assert.match(windowSrc, /onEscape=\{requestClose\}/);
  assert.match(windowSrc, /closeRef=\{closeRef\}/);
  assert.match(windowSrc, /uiLanguage=\{uiLang\}/);

  const lore = read('src/components/LeftPane/LoreTranslate.tsx');
  assert.match(lore, /function requestClose\(\) \{/);
  assert.match(lore, /if \(drafts\.length > 0 \|\| running \|\| reply\.trim\(\)\.length > 0 \|\| notes\.trim\(\)\.length > 0\)/);
  assert.match(lore, /data-lore-close-confirm-dialog/);
  assert.match(lore, /data-lore-close-cancel/);
});

test('r2gold selection and draft safety: same-set all-select is no-op, changes confirm, retries keep drafts', () => {
  const lore = read('src/components/LeftPane/LoreTranslate.tsx');
  assert.match(lore, /function sameSelection\(/);
  assert.match(lore, /if \(sameSelection\(selected, next\)\) return;\s*\n\s*if \(hasPendingPreview\)/);
  assert.match(lore, /data-lore-selection-confirm-dialog/);
  assert.match(lore, /data-lore-selection-cancel/);
  assert.match(lore, /function confirmSelectionChange\(\)/);
  // PLaMo retry must not clear drafts when starting or aborting; failed rows keep previous drafts.
  assert.match(lore, /saved=\{savedTerms\}/);
  assert.match(lore, /const savedTerms = useMemo\(\s*\(\) => relevantTerms\(sharedTermPairs\(terms\), rows\)/);
  assert.match(lore, /finish=\{\(texts, meta\) => \{[\s\S]*?if \(!texts \|\| texts\.length !== rows\.length\) return;[\s\S]*?const failed = new Set\(meta\?\.failed \?\? \[\]\)/);
  assert.doesNotMatch(lore, /begin=\{\(\) => \{[\s\S]*?resetPreview\(\)/);
  // Invalid retry replies keep previous drafts.
  assert.doesNotMatch(lore, /function inspect\(raw: string\) \{[\s\S]*?setDrafts\(\[\]\)/);
  assert.match(lore, /setDrafts\(createLoreDrafts\(entries, rows, texts, terms\)\)/);

  const panel = read('src/components/LeftPane/TranslationPanel.tsx');
  assert.match(panel, /function inspect\(raw:string,manual=true\)\{[\s\S]*?const parsed=parseTranslation\(raw,rows\);[\s\S]*?setDraft\(parsed\);draftRef\.current=parsed;baselineRef\.current=parsed\.slice\(\);setSkip\(\[\]\);skipRef\.current=\[\]/);
  assert.match(panel, /finish=\{\(texts,meta\)=>\{[\s\S]*?const failed=new Set\(\[\.\.\.\(meta\?\.failed\?\?\[\]\),\.\.\.\(meta\?\.skipped\?\?\[\]\)\]\);const merged=mergeTranslationRetry\(\{previous:draftRef\.current,baseline:baselineRef\.current,skipped:skipRef\.current,next:texts,failed\}\)/);
  assert.match(panel, /begin=\{\(\)=>\{setRunning\(true\);setError\(''\);setDone\(false\)\}\}/);
  assert.doesNotMatch(panel, /begin=\{\(\)=>\{reset\(\)/);
  assert.doesNotMatch(panel, /onChange=\{e=>reset\(e\.target\.value\)\}/);

  // PlamoPanel strips readings from saved terms defensively and reports failed rows.
  const plamo = read('src/components/LeftPane/PlamoPanel.tsx');
  assert.match(plamo, /function cleanSaved\(/);
  assert.match(plamo, /out\.push\(\{source,target\}\)/);
  assert.match(plamo, /finish\(result\.texts,\{failed:result\.failed,skipped:result\.skipped\}\)/);
  assert.match(plamo, /if\(c\.signal\.aborted\|\|ctrl\.current!==c\)return/);
  assert.match(plamo, /const prev=ctrl\.current;ctrl\.current=null;prev\?\.abort\(\)/);
});

test('r2gold UI language stays separate from the translation target', () => {
  const panel = read('src/components/LeftPane/TranslationPanel.tsx');
  assert.match(panel, /<WorkTerms key=\{'terms:'\+target\} workId=\{workId\} card=\{card\} language=\{target\} uiLanguage=\{lang\}\/>/);
  assert.match(panel, /<LoreTranslateWindow[\s\S]*language=\{target\} uiLanguage=\{lang\}/);
  assert.match(panel, /<PlamoPanel[^>]*uiLanguage=\{lang\}/);
  assert.match(panel, /translationPrompt\(rows,target,lang,combined\)/);

  const work = read('src/components/LeftPane/WorkTerms.tsx');
  assert.match(work, /import \{ LANGUAGE_LABELS, t, useLanguage, type Language \} from '\.\.\/\.\.\/i18n\/runtime'/);
  assert.match(work, /const uiLang = uiLanguage \?\? displayLanguage;/);
  assert.match(work, /const tr = \(key: string, params\?: readonly \(string \| number\)\[\]\) => t\(key, params, uiLang\)/);
  assert.match(work, /buildTermSuggestionPrompt\(\{\s*target: language,\s*ui: uiLang,/);
  assert.match(work, /getWorkTerms\(card, language\)/);

  const lore = read('src/components/LeftPane/LoreTranslate.tsx');
  assert.match(lore, /const uiLang = uiLanguage \?\? language;/);
  assert.match(lore, /const tr = \(key: string, params\?: readonly \(string \| number\)\[\]\) => t\(key, params, uiLang\)/);
  assert.match(lore, /buildLorePrompt\(entries, selected, terms, language, uiLang, notes\)/);

  const plamo = read('src/components/LeftPane/PlamoPanel.tsx');
  assert.match(plamo, /const lang=uiLanguage\?\?current;/);
  assert.match(plamo, /const tr=\(key:string\)=>t\(key,undefined,lang\)/);
  assert.match(plamo, /tr\('PLaMoで翻訳'\)/);
});

test('r2gold saved PLaMo glossary keeps only terms matching the selected lore, without readings', () => {
  const terms = [
    {source: 'Hero', target: '勇者', reading: 'PRIVATE_READING'},
    {source: 'sword', target: '剣', reading: 'PRIVATE_SWORD'},
    {source: 'villain', target: '悪役'},
    {source: 'unused', target: '未使用', reading: 'PRIVATE_UNUSED'},
  ];
  const rows = [
    {index: 0, text: 'A hero wields {{char}} and %s.', speaker: 'Hero'},
    {index: 1, text: 'A villain waits.\nIn the dark.', speaker: 'Villain'},
  ];
  const saved = relevant(sharedTermPairs(terms), rows);
  assert.deepEqual(saved, [
    {source: 'villain', target: '悪役'},
    {source: 'Hero', target: '勇者'},
  ]);
  assert.doesNotMatch(JSON.stringify(saved), /PRIVATE|sword|unused|未使用|剣/);
  // Only the selected lore entry contributes matches.
  assert.deepEqual(relevant(sharedTermPairs(terms), [rows[1]]), [{source: 'villain', target: '悪役'}]);

  // Model helper import still exists (users of the pure module).
  assert.equal(typeof sharedTermPairs, 'function');
});

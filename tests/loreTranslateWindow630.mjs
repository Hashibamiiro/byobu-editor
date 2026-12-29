import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {buildDictionary} from '../src/i18n/runtime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const windowSource = () => read('src/components/LeftPane/LoreTranslateWindow.tsx');
const component = () => read('src/components/LeftPane/LoreTranslate.tsx');
const css = () => read('src/components/LeftPane/loreTranslate.css');
const panel = () => read('src/components/LeftPane/TranslationPanel.tsx');
const dict = () => JSON.parse(read('src/i18n/dict/loreTranslateWindow.json'));

test('lore window mounts the shared FloatingPane inside a document.body portal', () => {
  const src = windowSource();
  assert.match(src, /import \{createPortal\} from 'react-dom'/);
  assert.match(src, /import \{FloatingPane\} from '\.\.\/FloatingPane'/);
  assert.match(src, /import \{LoreTranslate\} from '\.\/LoreTranslate'/);
  assert.match(src, /<FloatingPane[\s\S]*className="lore-translate-window"[\s\S]*onClose=\{requestClose\}/);
  assert.match(src, /<LoreTranslate[\s\S]*workId=\{workId\}[\s\S]*card=\{card\}[\s\S]*language=\{language\}/);
  assert.match(src, /data-lore-window/);
  assert.match(src, /createPortal\(windowNode, document\.body\)/);
  // No fetch/storage/external API in the window shell.
  assert.doesNotMatch(src, /\bfetch\s*\(|XMLHttpRequest|localStorage|sessionStorage|indexedDB|apiKey/);
});

test('LoreTranslate is a two-pane layout keeping the original lore list left and controls/results right', () => {
  const src = component();
  assert.match(src, /className="drama-assist lore-translate" data-lore-translate data-lore-panes/);
  const left = src.indexOf('lore-pane--source');
  const right = src.indexOf('lore-pane--work');
  assert.ok(left > 0 && right > left, 'left source pane must precede right work pane');
  const leftBlock = src.slice(left, right);
  assert.match(leftBlock, /data-lore-left-pane/);
  assert.match(leftBlock, /data-lore-entry=/);
  assert.match(leftBlock, /data-lore-select-all/);
  assert.match(leftBlock, /data-lore-select-none/);
  assert.match(leftBlock, /data-lore-selected-count/);
  assert.doesNotMatch(leftBlock, /data-lore-method|data-lore-prompt|data-lore-save/, 'translation controls belong to the right pane');
  const rightBlock = src.slice(right);
  assert.match(rightBlock, /data-lore-right-pane/);
  assert.match(rightBlock, /data-lore-method/);
  assert.match(rightBlock, /data-lore-prompt/);
  assert.match(rightBlock, /data-lore-preview/);
  assert.match(rightBlock, /data-lore-save/);
  assert.match(rightBlock, /data-lore-error/);
  // PLaMo gets the sibling lore flag while keeping the shared saved-terms path.
  assert.match(src, /<PlamoPanel[\s\S]*saved=\{savedTerms\}[\s\S]*lore=\{true\}/);
  assert.match(src, /<TranslationApi prompt=\{prompt\}/);
});

test('TranslationPanel launches the portaled window from a button instead of inline details', () => {
  const src = panel();
  assert.match(src, /import \{LoreTranslateWindow\} from '\.\/LoreTranslateWindow'/);
  assert.match(src, /data-lore-open/);
  assert.match(src, /aria-haspopup="dialog"/);
  assert.match(src, /aria-expanded=\{loreOpen\}/);
  assert.match(src, /loreOpen&&<LoreTranslateWindow key=\{'lore:'\+target\} workId=\{workId\} card=\{card\} language=\{target\} uiLanguage=\{lang\} registerGuard=\{[\s\S]*?\} onClose=\{\(\)=>setLoreOpen\(false\)\}\/>/);
  assert.doesNotMatch(src, /data-lore-fold/);
  assert.doesNotMatch(src, /<LoreTranslate\b/);
  assert.doesNotMatch(src, /<details[^>]*lore/i);
});

test('CSS makes the window large, two-pane with independent theme scrollbars and narrow fallback', () => {
  const style = css();
  // No hard-coded palette; only theme variables.
  assert.doesNotMatch(style, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(style, /rgba?\(\s*\d/);
  for (const token of ['--fuf-bg', '--fuf-surface', '--fuf-surface2', '--fuf-border', '--fuf-text', '--fuf-accent', '--fuf-prose']) {
    assert.ok(style.includes(`var(${token})`), `missing theme token ${token}`);
  }
  // Large floating window using the shared FloatingPane shell, body does not scroll itself.
  assert.match(style, /\.byobu-floating-pane\.lore-translate-window:not\(\.byobu-floating-pane--min\)\s*\{[^}]*width:\s*min\(1120px/);
  assert.match(style, /height:\s*min\(840px/);
  assert.match(style, /\.lore-translate-window \.byobu-floating-body\s*\{[^}]*overflow:\s*hidden/);
  // Explicit two-column grid, each pane owns vertical scrolling.
  assert.match(style, /\.lore-translate\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*minmax\(260px,\s*36%\)\s*minmax\(0,\s*1fr\)/);
  assert.match(style, /\.lore-pane\s*\{[^}]*overflow-y:\s*auto/);
  assert.match(style, /\.lore-pane\s*\{[^}]*scrollbar-color:\s*var\(--fuf-accent\)\s+var\(--fuf-bg\)/);
  assert.match(style, /\.lore-pane::-webkit-scrollbar-thumb\s*\{[^}]*background:\s*var\(--fuf-accent\)/);
  // Every control is themed.
  for (const selector of [
    /\.lore-translate input:not\(\[type='checkbox'\]\),\s*\.lore-translate select,\s*\.lore-translate textarea/,
    /\.lore-translate button\s*\{/,
    /\.lore-translate button\.primary/,
    /\.lore-translate button:disabled/,
    /\.lore-translate select:focus-visible/,
    /\.lore-translate input\[type='checkbox'\]/,
  ]) {
    assert.match(style, selector);
  }
  // Narrow fallback stacks panes vertically while keeping both scrollable.
  assert.match(style, /@media \(max-width: 720px\)/);
  const narrow = style.slice(style.indexOf('@media (max-width: 720px)'));
  assert.match(narrow, /\.lore-translate\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(narrow, /grid-template-rows:\s*minmax\(130px,\s*40%\)\s*minmax\(0,\s*1fr\)/);
  assert.match(narrow, /\.lore-pane--source\s*\{[^}]*border-right:\s*0[^}]*border-bottom:/);
});

test('new window dictionary covers five UI languages with no duplicates or kana leaks', () => {
  const data = dict();
  assert.deepEqual(Object.keys(data).sort(), ['ロア翻訳を開く', '翻訳の設定と結果']);
  const dictDir = new URL('../src/i18n/dict/', import.meta.url);
  const modules = {};
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(readFileSync(new URL(name, dictDir), 'utf8'));
  }
  const built = buildDictionary(modules);
  for (const [key, values] of Object.entries(data)) {
    assert.equal(values.length, 4, `four translations required for ${key}`);
    for (const value of values) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(values[1] + values[2], /[\u3040-\u30ff]/, `kana leaked for ${key}`);
    for (const [name, other] of Object.entries(modules)) {
      if (name === 'loreTranslateWindow.json') continue;
      assert.ok(!Object.hasOwn(other, key), `duplicate key ${key} in ${name}`);
    }
    assert.deepEqual(built.get(key), values);
  }
  // Every key is actually referenced by the owned components.
  const used = new Set();
  for (const match of windowSource().matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1]);
  for (const match of component().matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1]);
  for (const match of panel().matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1]);
  for (const key of Object.keys(data)) assert.ok(used.has(key), `unused window dictionary key: ${key}`);
});

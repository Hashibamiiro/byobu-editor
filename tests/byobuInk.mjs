import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { buildDictionary } from '../src/i18n/runtime.ts';
import {
  INK_PALETTES,
  INK_STORAGE_KEY,
  inkModeForColor,
  parseCssColor,
  readStoredInkEnabled,
  relativeLuminance,
  writeStoredInkEnabled,
} from '../src/components/byobuInkEngine.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const dictDir = new URL('../src/i18n/dict/', import.meta.url);

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) { return Object.hasOwn(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
  };
}

test('theme colour resolution picks the dark/light ink palette from --fuf-bg', () => {
  assert.deepEqual(parseCssColor('#161310'), [22, 19, 16]);
  assert.deepEqual(parseCssColor('#fff'), [255, 255, 255]);
  assert.deepEqual(parseCssColor('rgb(242, 235, 218)'), [242, 235, 218]);
  assert.deepEqual(parseCssColor('rgba(32, 28, 22, 0.72)'), [32, 28, 22]);
  assert.equal(parseCssColor('not-a-color'), null);
  assert.equal(parseCssColor(''), null);

  assert.equal(inkModeForColor('#161310'), 'dark');
  assert.equal(inkModeForColor('#1E1E2E'), 'dark');
  assert.equal(inkModeForColor('#f2ebda'), 'light');
  assert.equal(inkModeForColor('rgb(255, 252, 244)'), 'light');
  assert.equal(inkModeForColor(null), 'dark');
  assert.equal(inkModeForColor('garbage'), 'dark');
  assert.ok(relativeLuminance([242, 235, 218]) > relativeLuminance([22, 19, 16]));

  // Both palettes are preserved from the prototype: 8 weighted hues each.
  assert.equal(INK_PALETTES.dark.blend, 'screen');
  assert.equal(INK_PALETTES.light.blend, 'multiply');
  for (const name of ['dark', 'light']) {
    assert.equal(INK_PALETTES[name].list.length, 8);
    assert.equal(INK_PALETTES[name].list.reduce((sum, item) => sum + item.weight, 0), 100);
    for (const item of INK_PALETTES[name].list) {
      assert.match(item.hex, /^#[0-9a-f]{6}$/i);
      assert.ok(item.weight > 0);
    }
  }
});

test('ink pref persistence defaults ON, survives storage failures, and toggles to 0', () => {
  assert.equal(INK_STORAGE_KEY, 'byobu.inkCover');
  assert.equal(readStoredInkEnabled(fakeStorage()), true);
  assert.equal(readStoredInkEnabled(fakeStorage({ [INK_STORAGE_KEY]: '1' })), true);
  assert.equal(readStoredInkEnabled(fakeStorage({ [INK_STORAGE_KEY]: '0' })), false);
  assert.equal(readStoredInkEnabled(null), true);
  assert.equal(readStoredInkEnabled({ getItem() { throw new Error('denied'); } }), true);

  const storage = fakeStorage();
  writeStoredInkEnabled(false, storage);
  assert.equal(storage.data[INK_STORAGE_KEY], '0');
  writeStoredInkEnabled(true, storage);
  assert.equal(storage.data[INK_STORAGE_KEY], '1');
  assert.doesNotThrow(() => writeStoredInkEnabled(false, { setItem() { throw new Error('quota'); } }));
});

test('ByobuInk component owns a menu-free waterdrop SVG toggle and cleans up its layer', () => {
  const component = read('src/components/ByobuInk.tsx');
  const engine = read('src/components/byobuInkEngine.ts');
  const css = read('src/components/byobuInk.css');

  assert.match(component, /export const ByobuInkToggle/);
  assert.match(component, /export const ByobuInkLayer/);
  assert.match(component, /useSyncExternalStore/);
  assert.match(component, /localStorage|readStoredInkEnabled|writeStoredInkEnabled/);
  assert.match(component, /aria-pressed=\{enabled\}/);
  assert.match(component, /data-byobu-ink-toggle/);
  assert.match(component, /<svg[\s\S]*viewBox="0 0 24 24"[\s\S]*<path/);
  assert.match(component, /createByobuInkEngine\(canvas\)/);
  assert.match(component, /return \(\) => engine\.destroy\(\)/);
  assert.match(component, /!enabled \|\| !canvas/);
  assert.doesNotMatch(component, /プロトタイプ|prototype/i);

  // Theme follows the real app token instead of prototype data-mode.
  assert.match(engine, /getPropertyValue\('--fuf-bg'\)/);
  assert.match(engine, /getComputedStyle/);
  assert.match(engine, /MutationObserver/);
  assert.match(engine, /refreshTheme/);
  assert.match(engine, /canvas\.dataset\.inkMode = mode/);
  assert.doesNotMatch(engine, /dataset\.mode|data-mode/);
  assert.doesNotMatch(engine, /ink-demo-mode/);

  // Reduced motion + complete teardown.
  assert.match(engine, /prefers-reduced-motion: reduce/);
  assert.match(engine, /if \(reduceMotion\) \{[\s\S]*stop\(\);[\s\S]*clearInk\(\);/);
  assert.match(engine, /removeEventListener\('pointermove'/);
  assert.match(engine, /removeEventListener\('pointerdown'/);
  assert.match(engine, /removeEventListener\('resize'/);
  assert.match(engine, /cancelAnimationFrame/);
  assert.match(engine, /themeObserver\?\.disconnect\(\)/);
  assert.match(engine, /media\.removeEventListener\('change'/);

  // All selectors are scoped to the new component and never touch app globals.
  for (const selector of ['.byobu-ink-canvas', '.byobu-ink-grain', '.byobu-ink-fiber', '.byobu-ink-toggle']) {
    assert.ok(css.includes(selector), selector);
  }
  assert.doesNotMatch(css, /(^|\n)\s*(html|body|#root|button|canvas)\s*\{/);
  assert.doesNotMatch(css, /#ink\b/);
  assert.match(css, /\.byobu-ink-canvas\s*\{[\s\S]*position: fixed;[\s\S]*pointer-events: none;[\s\S]*z-index: 0;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.byobu-ink-grain\s*\{[\s\S]*mix-blend-mode: overlay;/);
  assert.match(css, /\.byobu-ink-fiber\s*\{[\s\S]*mix-blend-mode: overlay;/);
});

test('ByobuEmpty wires the ink layer and header toggle without prototype copy', () => {
  const shelf = read('src/components/ByobuEmpty.tsx');
  assert.match(shelf, /import \{ ByobuInkLayer, ByobuInkToggle \} from '\.\/ByobuInk';/);
  assert.match(shelf, /<ByobuInkLayer\s*\/>/);
  assert.match(shelf, /<ByobuInkToggle\s*\/>/);
  assert.match(shelf, /data-byobu-shelf-actions/);
  assert.match(shelf, /zIndex: 2/);
  assert.doesNotMatch(shelf, /プロトタイプ|カーソルを動かすと墨|右上の切替/);
  assert.ok(shelf.indexOf('<ByobuInkToggle') < shelf.indexOf('<LanguageSelect'), 'toggle stays in the header action row');
  for (const needed of [
    'const handleFiles',
    'data-st-opening-mode-option="scenario"',
    'data-new-work-btn',
    'aria-label="作品ファイルを選択"',
    'バックアップ書き出し',
    'バックアップ復元',
  ]) {
    assert.ok(shelf.includes(needed), `existing shelf feature kept: ${needed}`);
  }
});

test('ink toggle translations are scoped to shelfInk.json with five-language columns', () => {
  const component = read('src/components/ByobuInk.tsx');
  const used = new Set([...component.matchAll(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), ['墨のアニメーションを表示', '墨のアニメーションを隠す'].sort());

  const dict = JSON.parse(read('src/i18n/dict/shelfInk.json'));
  assert.deepEqual(Object.keys(dict).sort(), [...used].sort());
  for (const [key, values] of Object.entries(dict)) {
    assert.ok(Array.isArray(values) && values.length === 4, key);
    for (const value of values) assert.ok(typeof value === 'string' && value.trim().length > 0, key);
    assert.doesNotMatch(values[1] + values[2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
  }

  const modules = {};
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(readFileSync(new URL(name, dictDir), 'utf8'));
  }
  const built = buildDictionary(modules);
  for (const key of used) {
    const tuple = built.get(key);
    assert.ok(Array.isArray(tuple) && tuple.length === 4, key);
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      const index = { en: 0, 'zh-CN': 1, 'zh-TW': 2, ko: 3 }[lang];
      assert.ok(tuple[index].trim().length > 0, `${key} ${lang}`);
    }
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['shelfInk.json'], `duplicate dictionary key ${key}`);
  }
});

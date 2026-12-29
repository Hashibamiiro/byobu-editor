import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  THEMES,
  THEME_ORDER,
  applyThemeToDocument,
  customPalette,
  palette,
} from '../src/core/themes.ts';
import { buildDictionary, t } from '../src/i18n/runtime.ts';

const THEME_NAME = 'Tankin';
const PAPER_LIGHT = {
  bg: '#f2ebda',
  surface: '#fffcf4',
  surface2: '#fffaf0',
  border: '#d7cab0',
  text: '#332a20',
  accent: '#a18763',
  prose: '#6c6050',
};
const OLD_THEMES = [
  'Byobu',
  'nEverforest',
  'Zenbones','Vesper','Miasma','Bearded Ruby','Duskfox','Light Owl','Lackluster',
  'Default',
];

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function withFakeDocument(fn) {
  const previous = globalThis.document;
  const props = {};
  globalThis.document = {
    documentElement: {
      style: {
        setProperty(key, value) { props[key] = value; },
        getPropertyValue(key) { return props[key] ?? ''; },
      },
    },
  };
  try {
    fn(props);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test('daylight pale gold theme matches the ByobuInk paper light palette and keeps old themes', () => {
  assert.deepEqual(THEMES[THEME_NAME], PAPER_LIGHT);
  assert.ok(THEME_ORDER.includes(THEME_NAME), 'new theme is selectable');
  for (const name of OLD_THEMES) assert.ok(THEME_ORDER.includes(name), `existing theme kept: ${name}`);
  assert.equal(new Set(THEME_ORDER).size, THEME_ORDER.length, 'theme order has no duplicate');
  assert.ok(THEMES.Byobu && THEMES.Vesper && THEMES.Lackluster, 'existing dark palettes kept');

  const css = read('src/components/byobuInk.css');
  const block = css.match(/\[data-shelf-paper='light'\]\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(block, 'paper light palette block exists');
  const tokens = {
    bg: '--fuf-bg',
    surface: '--fuf-surface',
    surface2: '--fuf-surface2',
    border: '--fuf-border',
    text: '--fuf-text',
    accent: '--fuf-accent',
    prose: '--fuf-prose',
  };
  for (const [field, token] of Object.entries(tokens)) {
    const hex = block.match(new RegExp(`${token}\\s*:\\s*(#[0-9a-f]{6})`, 'i'))?.[1];
    assert.equal(hex?.toLowerCase(), PAPER_LIGHT[field], `${field} matches ByobuInk.css`);
  }

  // Existing custom theme defaults and validation still use Byobu.
  assert.equal(customPalette().bg, '#161310');
  const mixed = palette({ bg: '#123ABC', accent: 'red' });
  assert.equal(mixed.bg, '#123ABC');
  assert.equal(mixed.accent, THEMES.Byobu.accent);
});

test('daylight theme applies theme tokens, glass token and light color-scheme without changing dark themes', () => {
  let applied;
  withFakeDocument((props) => {
    applyThemeToDocument(THEME_NAME);
    applied = { ...props };
  });
  assert.equal(applied['--fuf-bg'], PAPER_LIGHT.bg);
  assert.equal(applied['--fuf-surface'], PAPER_LIGHT.surface);
  assert.equal(applied['--fuf-surface2'], PAPER_LIGHT.surface2);
  assert.equal(applied['--fuf-border'], PAPER_LIGHT.border);
  assert.equal(applied['--fuf-text'], PAPER_LIGHT.text);
  assert.equal(applied['--fuf-accent'], PAPER_LIGHT.accent);
  assert.equal(applied['--fuf-prose'], PAPER_LIGHT.prose);
  assert.equal(applied['--fuf-glass-bg'], `${PAPER_LIGHT.surface}b8`);
  assert.equal(applied['color-scheme'], 'light');

  let dark;
  withFakeDocument((props) => {
    applyThemeToDocument('Byobu');
    dark = { ...props };
  });
  assert.equal(dark['--fuf-bg'], THEMES.Byobu.bg);
  assert.equal(dark['--fuf-glass-bg'], `${THEMES.Byobu.surface}b8`);
  assert.equal(dark['color-scheme'], 'dark');
});

test('settings lists the daylight theme with localized labels and preserves dark/custom options', () => {
  const settings = read('src/components/SettingsModal.tsx');
  assert.match(settings, /THEME_ORDER\.map/);
  assert.match(settings, /Object.keys\(THEMES\)/);
  assert.match(settings, /data-theme=\{tn\}/, 'theme chip exposes data-theme for selection/testing');
  assert.match(settings, /tn\s*===\s*'Default'\s*\?\s*'Custom'/, 'custom option stays');
  assert.match(settings, /prefs\.theme\s*===\s*'Default'/, 'custom palette editor stays');
  assert.match(settings, /type="button"[\s\S]{0,260}data-theme=\{tn\}/, 'theme chip is a touch-friendly button');
});

test('proper theme names remain stable',()=>assert.deepEqual(Object.keys(THEMES),THEME_ORDER.slice(0,-1)));

test('shelf cards use frosted translucent paper-ink glass for new, drop and main panels', () => {
  const css = read('src/components/byobuInk.css');
  const glass = css.match(/\.byobu-shelf-glass\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.ok(glass, 'glass panel rule exists');
  assert.match(glass, /background:\s*color-mix\(in srgb,\s*var\(--fuf-surface\)\s+\d+%,\s*transparent\)/);
  assert.match(glass, /-webkit-backdrop-filter:\s*blur\(/);
  assert.match(glass, /backdrop-filter:\s*blur\(/);
  assert.match(glass, /border:\s*1px solid color-mix\(/);
  assert.match(css, /\[data-shelf-paper='light'\]\s+\.byobu-shelf-glass\s*\{[^}]*background:\s*color-mix\(in srgb,\s*#fffcf4/i);
  assert.match(css, /\[data-shelf-paper='dark'\]\s+\.byobu-shelf-glass\s*\{[^}]*background:\s*color-mix\(in srgb,\s*#201c16/i);
  assert.match(css, /@supports not\s*\(\(backdrop-filter:/, 'opaque fallback when backdrop-filter is unsupported');
  assert.match(css, /@media\s*\(prefers-reduced-transparency:\s*reduce\)/, 'reduced transparency fallback');
  assert.match(css, /@media\s*\(max-width:\s*\d+px\)\s*\{[\s\S]*\.byobu-shelf-glass[\s\S]*backdrop-filter/, 'mobile blur tuning');
  assert.match(css, /@media\s*\(max-width:\s*\d+px\)\s*\{[\s\S]*\.byobu-shelf-glass button[\s\S]*min-height:\s*44px/, 'mobile glass card controls keep touch height');
  assert.match(css, /\.byobu-shelf-drop[^{]*\{[^}]*touch-action:\s*manipulation/, 'drop card keeps touch input responsive');

  const empty = read('src/components/ByobuEmpty.tsx');
  for (const card of ['new', 'drop', 'opening', 'modules', 'backup-export', 'backup-restore']) {
    assert.match(empty, new RegExp(`data-shelf-card="${card}"`), `shelf card marker: ${card}`);
  }
  const glassUses = [...empty.matchAll(/className="[^"]*byobu-shelf-glass[^"]*"/g)].length;
  assert.ok(glassUses >= 6, `new/drop/main panels apply the glass class (found ${glassUses})`);
  const box = empty.slice(empty.indexOf('const boxStyle'), empty.indexOf('const smallStyle'));
  assert.doesNotMatch(box, /background:/, 'box panels take their translucent background from the glass class');
});

test('day and night shelf paper palettes keep readable contrast for glass card text', () => {
  const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  const lum = (hex) => {
    const c = [0, 1, 2].map((i) => channel(hex, i)).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const contrast = (a, b) => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  assert.ok(contrast(PAPER_LIGHT.text, PAPER_LIGHT.bg) >= 4.5);
  assert.ok(contrast(PAPER_LIGHT.text, PAPER_LIGHT.surface) >= 4.5);
  assert.match(read('src/components/byobuInk.css'),/--fuf-on-accent:#000000/);
  assert.ok(contrast('#000000', PAPER_LIGHT.accent) >= 4.5);
  assert.ok(contrast('#d9c8aa', '#201c16') >= 4.5);
  assert.ok(contrast('#d9c8aa', '#17130f') >= 4.5);
});
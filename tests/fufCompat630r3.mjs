import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hasExplicitFufVars,
  hasLegacyFufState,
  hasLegacyFufWork,
  isLegacyFufCompat,
} from '../src/adapters/fuf/compat.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const nativeCard = {
  data: {
    extensions: {
      byobu: {
        cast: {
          narrator: { name: '地の文', slot: 0, voice: '' },
          hero: { name: 'アリス', slot: 1, voice: 'v1' },
        },
        initialCast: ['hero'],
        lines: [{ lineId: 'l0', speaker: 'hero', text: '一行目。' }],
      },
    },
  },
};

const legacyCard = {
  data: {
    extensions: {
      risuai: {
        defaultVariables: 'fuf_rankname=年季会員\nfuf_eum=12\nfuf_locname=旧市街',
      },
    },
  },
};

const plainCard = {
  data: {
    extensions: {
      risuai: { defaultVariables: 'hp=5\nroute=north' },
    },
  },
};

test('explicit FUF vars: only fuf_ prefixed state enables legacy FUF compat', () => {
  assert.equal(hasExplicitFufVars(null), false);
  assert.equal(hasExplicitFufVars(undefined), false);
  assert.equal(hasExplicitFufVars({}), false);
  assert.equal(hasExplicitFufVars({ hp: '5', route: 'north' }), false);
  assert.equal(hasExplicitFufVars({ fuf_tab: 'app' }), true);
  assert.equal(hasExplicitFufVars({ $fuf_rankname: '会員' }), true);
});

test('ordinary Risu logs and stored non-FUF vars never count as legacy FUF sessions', () => {
  assert.equal(hasLegacyFufState(null), false);
  assert.equal(hasLegacyFufState({ kind: 'risu', scriptstate: {} }), false);
  assert.equal(hasLegacyFufState({ kind: 'risu', scriptstate: { hp: '5', route: 'north' } }), false);
  assert.equal(hasLegacyFufState({ kind: 'risu', scriptstate: { fuf_tab: 'app', fuf_rankname: '会員' } }), true);
  assert.equal(hasLegacyFufState({ kind: undefined, scriptstate: { fuf_eum: '7' } }), true);
});

test('native chat sessions keep native stage even when stored vars include fuf_ keys', () => {
  assert.equal(hasLegacyFufState({ kind: 'chat', scriptstate: { fuf_tab: 'inv' } }), false);
});

test('old FUF works are explicit only when they have no native script and carry FUF default vars', () => {
  assert.equal(hasLegacyFufWork(null), false);
  assert.equal(hasLegacyFufWork(plainCard), false);
  assert.equal(hasLegacyFufWork(nativeCard), false);
  assert.equal(hasLegacyFufWork(legacyCard), true);
  // A native work that also carries legacy defaultVariables stays native.
  assert.equal(hasLegacyFufWork({
    data: {
      extensions: {
        ...nativeCard.data.extensions,
        ...legacyCard.data.extensions,
      },
    },
  }), false);
});

test('combined compat keeps explicit FUF logs and works while blocking ordinary logs on native works', () => {
  const ordinarySession = { kind: 'risu', scriptstate: { hp: '5' } };
  const fufSession = { kind: 'risu', scriptstate: { fuf_tab: 'app', fuf_rankname: '上級会員' } };
  assert.equal(isLegacyFufCompat(nativeCard, null), false);
  assert.equal(isLegacyFufCompat(nativeCard, ordinarySession), false);
  assert.equal(isLegacyFufCompat(nativeCard, fufSession), true);
  assert.equal(isLegacyFufCompat(legacyCard, null), true);
  assert.equal(isLegacyFufCompat(legacyCard, ordinarySession), true);
});

test('source contracts: legacy UI is gated by explicit compat and ordinary log import preserves nativeStage', () => {
  const store = read('src/store/useViewerStore.ts');
  const visual = read('src/components/RightPane/VisualPane.tsx');
  const mobile = read('src/components/MobileNav.tsx');
  const app = read('src/App.tsx');

  assert.match(store, /import\s*\{\s*hasLegacyFufState,\s*isLegacyFufCompat\s*\}\s*from\s*'\.\.\/adapters\/fuf\/compat'/);
  assert.match(store, /function\s+isLegacyFufSession\s*\([\s\S]*?return\s+hasLegacyFufState\(session\);/);
  assert.doesNotMatch(store, /if\s*\(\s*session\.kind\s*===\s*'risu'\s*\)\s*return\s+true/);
  assert.doesNotMatch(store, /activeSession:\s*session,\s*nativeStage:\s*null/);
  assert.match(store, /nativeStage:\s*isLegacyFufSession\(session\)\s*\?\s*null\s*:\s*(?:\(?\s*)?nativeVars\(cart\.card\.data\.extensions\?\.byobu\)/);
  assert.match(store, /toggleSubTab:\s*\(tab\)\s*=>\s*\{[\s\S]*?if\s*\(\s*!isLegacyFufCompat\(get\(\)\.activeCartridge\?\.card,\s*get\(\)\.activeSession\)\s*\)\s*return;/);
  assert.match(store, /setMobDrawer:\s*\(drawer\)\s*=>\s*\{[\s\S]*?if\s*\(\s*!isLegacyFufCompat\(get\(\)\.activeCartridge\?\.card,\s*get\(\)\.activeSession\)\s*\)\s*return;/);
  assert.match(store, /togglePanelFold:\s*\(\)\s*=>\s*\{[\s\S]*?if\s*\(\s*!isLegacyFufCompat\(get\(\)\.activeCartridge\?\.card,\s*get\(\)\.activeSession\)\s*\)\s*return;/);

  assert.match(visual, /import\s*\{[^}]*isLegacyFufCompat[^}]*\}\s*from\s*'\.\.\/\.\.\/adapters\/fuf\/compat'/);
  assert.match(visual, /const\s+legacyFuf\s*=\s*isLegacyFufCompat\(activeCartridge\?\.card,\s*activeSession\)/);
  assert.match(visual, /const\s+showSubView\s*=\s*legacyFuf\s*&&/);
  assert.match(visual, /\{\s*isMobile\s*&&\s*legacyFuf\s*\?\s*<MobileNav/);

  assert.match(mobile, /import\s*\{[^}]*isLegacyFufCompat[^}]*\}\s*from\s*'\.\.\/adapters\/fuf\/compat'/);
  assert.match(mobile, /const\s+legacyFuf\s*=\s*isLegacyFufCompat\(activeCartridge\?\.card,\s*activeSession\)/);
  assert.match(mobile, /if\s*\(\s*!legacyFuf\s*\)\s*return\s+null;/);
  assert.match(mobile, /mobDrawer\s*===\s*'panel'\s*&&\s*legacyFuf/);

  assert.match(app, /import\s*\{[^}]*isLegacyFufCompat[^}]*\}\s*from\s*'\.\/adapters\/fuf\/compat'/);
  assert.match(app, /const\s+legacyFuf\s*=\s*isLegacyFufCompat\(activeCartridge\?\.card,\s*activeSession\)/);
  assert.match(app, /legacyFuf\s*&&\s*<StatusPanel\s*\/>/);
});

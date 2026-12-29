import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  extractWorkLorebook,
  parseImportedLorebookJson,
} from '../src/core/lorebook.ts';
import {
  LoreTransferError,
  confirmLoreTransfer,
  createLoreTransferPlan,
  getWorkLore,
  listShelfLoreSources,
  loreTransferSignature,
} from '../src/core/loreTransfer.ts';
import { buildDictionary, t, translateString } from '../src/i18n/runtime.ts';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const fullEntry = (over = {}) => ({
  id: 'lore_1',
  name: 'Entry',
  keys: ['key'],
  secondaryKeys: [],
  content: 'content',
  enabled: true,
  constant: false,
  caseSensitive: false,
  position: 'before_history',
  depth: 2,
  order: 10,
  ...over,
});

test('importer: SillyTavern V2/V3 nested data.character_book.entries arrays and keyed maps', () => {
  const v2 = parseImportedLorebookJson(
    JSON.stringify({
      spec: 'chara_card_v2',
      data: {
        name: 'Card',
        character_book: {
          entries: [
            {
              id: 1,
              keys: ['dragon'],
              secondary_keys: ['fire'],
              comment: 'Dragon',
              content: 'Dragons breathe fire.',
              enabled: true,
              case_sensitive: true,
              position: 'after_char',
              depth: 3,
              insertion_order: 50,
            },
            {
              keys: ['ghost'],
              content: 'Ghosts.',
              disable: true,
              extensions: { position: 4, depth: 1, order: 15 },
            },
          ],
        },
      },
    }),
  );
  assert.equal(v2.length, 2);
  assert.equal(v2[0].name, 'Dragon');
  assert.deepEqual(v2[0].keys, ['dragon']);
  assert.deepEqual(v2[0].secondaryKeys, ['fire']);
  assert.equal(v2[0].caseSensitive, true);
  assert.equal(v2[0].position, 'after_char');
  assert.equal(v2[0].depth, 3);
  assert.equal(v2[0].order, 50);
  assert.equal(v2[1].enabled, false);
  assert.equal(v2[1].position, 'at_depth');
  assert.equal(v2[1].depth, 1);
  assert.equal(v2[1].order, 15);
  assert.equal(new Set(v2.map((e) => e.id)).size, 2, 'imported IDs must be unique');

  // V3 with keyed entries map under data.character_book.entries
  const v3 = parseImportedLorebookJson(
    JSON.stringify({
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        character_book: {
          entries: {
            0: { uid: 0, key: ['sea'], keysecondary: ['blue'], comment: 'Sea', content: 'Ocean lore', position: 0 },
            7: { uid: 7, keys: ['sky'], content: 'Sky lore', disable: true, position: 'after_characters' },
          },
        },
      },
    }),
  );
  assert.equal(v3.length, 2);
  assert.equal(v3[0].name, 'Sea');
  assert.deepEqual(v3[0].secondaryKeys, ['blue']);
  assert.equal(v3[0].position, 'before_char');
  assert.equal(v3[1].name, 'ロア 2');
  assert.equal(v3[1].enabled, false);
  assert.equal(v3[1].position, 'after_char');
});

test('importer: V1 cards, V1 top-level character_book, and standalone keyed World Info', () => {
  const v1 = parseImportedLorebookJson(
    JSON.stringify({
      name: 'Old Card',
      character_book: {
        entries: [
          { key: 'old', keysecondary: 'second', comment: 'Old', content: 'Old lore', disable: true, order: 7, position: 1 },
        ],
      },
    }),
  );
  assert.equal(v1.length, 1);
  assert.equal(v1[0].name, 'Old');
  assert.deepEqual(v1[0].keys, ['old']);
  assert.deepEqual(v1[0].secondaryKeys, ['second']);
  assert.equal(v1[0].enabled, false);
  assert.equal(v1[0].position, 'after_char');
  assert.equal(v1[0].order, 7);

  const standalone = parseImportedLorebookJson(
    JSON.stringify({
      name: 'World Info',
      entries: {
        0: {
          uid: 0,
          key: ['dragon'],
          keysecondary: [],
          comment: 'Dragon',
          content: 'Standalone lore',
          constant: true,
          order: 100,
          position: 4,
          depth: 2,
          disable: false,
        },
        12: {
          uid: 12,
          key: 'single',
          keysecondary: 's2',
          content: 'Keyed entry 12',
          disable: true,
          extensions: { depth: 5, order: 33 },
        },
      },
    }),
  );
  assert.equal(standalone.length, 2);
  assert.equal(standalone[0].name, 'Dragon');
  assert.equal(standalone[0].constant, true);
  assert.equal(standalone[0].position, 'at_depth');
  assert.equal(standalone[0].order, 100);
  assert.equal(standalone[1].keys[0], 'single');
  assert.equal(standalone[1].secondaryKeys[0], 's2');
  assert.equal(standalone[1].enabled, false);
  assert.equal(standalone[1].depth, 5);
  assert.equal(standalone[1].order, 33);
});

test('importer: rejects invalid JSON, unrelated shapes, oversized files and too many entries', () => {
  assert.throws(() => parseImportedLorebookJson('{oops'), /JSONの構文/);
  assert.throws(() => parseImportedLorebookJson(JSON.stringify({ foo: 1 })), /ロアブック項目を含む/);
  assert.throws(() => parseImportedLorebookJson(' '.repeat(1_000_001)), /大きすぎます/);
  const many = Array.from({ length: 301 }, (_, i) => ({ content: `lore ${i}` }));
  assert.throws(() => parseImportedLorebookJson(JSON.stringify(many)), /300件/);
  assert.equal(parseImportedLorebookJson(JSON.stringify([])).length, 0);
});

test('getWorkLore/extractWorkLorebook: embedded book fallback (array/keyed), isolated storage precedence, and uniqueness', () => {
  const embedded = {
    data: {
      character_book: {
        entries: [
          { id: 'emb1', keys: ['a'], comment: 'Embedded', content: 'Embedded lore' },
          { uid: 5, key: 'b', content: 'Second embedded lore' },
        ],
      },
    },
  };
  const lore = getWorkLore(embedded);
  assert.equal(lore.length, 2);
  assert.equal(lore[0].name, 'Embedded');
  assert.equal(lore[0].content, 'Embedded lore');
  assert.equal(lore[1].id, 'lore_5');
  assert.deepEqual(getWorkLore(null), []);

  const keyed = getWorkLore({
    data: { character_book: { entries: { 0: { uid: 0, key: ['x'], content: 'Keyed lore' } } } },
  });
  assert.equal(keyed.length, 1);
  assert.equal(keyed[0].content, 'Keyed lore');

  const topLevel = getWorkLore({
    name: 'V1',
    character_book: { entries: [{ key: ['v1'], content: 'V1 embedded lore' }] },
  });
  assert.equal(topLevel.length, 1);
  assert.equal(topLevel[0].content, 'V1 embedded lore');

  const isolated = extractWorkLorebook({
    data: {
      extensions: {
        byobuLore: [{ id: 'iso', name: 'Isolated', keys: ['b'], content: 'iso', enabled: true }],
      },
      character_book: { entries: [{ id: 'orig', name: 'Original', keys: ['a'], content: 'orig' }] },
    },
  });
  assert.equal(isolated.length, 1);
  assert.equal(isolated[0].id, 'iso');
});

test('loreTransfer: append plan preserves existing entries and assigns collision-free IDs without mutating inputs', () => {
  const existing = [
    fullEntry({ id: 'lore_1', name: 'Existing 1', content: 'KEEP 1' }),
    fullEntry({ id: 'lore_2', name: 'Existing 2', content: 'KEEP 2' }),
  ];
  const selected = [
    fullEntry({ id: 'lore_2', name: 'Incoming collision', content: 'INCOMING 1' }),
    fullEntry({ id: 'lore_2', name: 'Incoming duplicate', content: 'INCOMING 2' }),
    fullEntry({ id: 'lore_3', name: 'Incoming fresh', content: 'INCOMING 3' }),
  ];
  const existingSnapshot = structuredClone(existing);
  const selectedSnapshot = structuredClone(selected);
  const plan = createLoreTransferPlan(existing, selected);

  assert.deepEqual(existing, existingSnapshot);
  assert.deepEqual(selected, selectedSnapshot);
  assert.equal(plan.existingCount, 2);
  assert.equal(plan.addedCount, 3);
  assert.equal(plan.resultCount, 5);
  assert.deepEqual(plan.entries.slice(0, 2), existing, 'existing entries must be preserved verbatim');
  assert.deepEqual(plan.entries.slice(2).map((e) => e.content), ['INCOMING 1', 'INCOMING 2', 'INCOMING 3']);
  const ids = plan.entries.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, `duplicate IDs: ${ids.join(', ')}`);
  assert.equal(plan.entries[2].id, 'lore_2_2');
  assert.equal(plan.entries[3].id, 'lore_2_3');
  assert.equal(plan.entries[4].id, 'lore_3');
  assert.equal(plan.renamedCount, 2);
  assert.deepEqual(plan.renamed.map((r) => [r.from, r.to]), [
    ['lore_2', 'lore_2_2'],
    ['lore_2', 'lore_2_3'],
  ]);

  const confirmed = confirmLoreTransfer(plan, { existing, selected });
  assert.deepEqual(confirmed.appendedEntries.map((e) => e.id), ['lore_2_2', 'lore_2_3', 'lore_3']);
  assert.equal(confirmed.entries.length, 5);
  confirmed.appendedEntries[0].content = 'MUTATED';
  assert.equal(plan.appendedEntries[0].content, 'INCOMING 1', 'confirmation must return clones');

  assert.throws(
    () => confirmLoreTransfer(plan, { existing: [...existing, fullEntry({ id: 'lore_9' })], selected }),
    (err) => err instanceof LoreTransferError && err.code === 'stalePreview',
  );
  const changedSelected = structuredClone(selected);
  changedSelected[0].content = 'CHANGED';
  assert.throws(
    () => confirmLoreTransfer(plan, { existing, selected: changedSelected }),
    (err) => err instanceof LoreTransferError && err.code === 'stalePreview',
  );
  const emptyPlan = createLoreTransferPlan(existing, []);
  assert.throws(
    () => confirmLoreTransfer(emptyPlan, { existing, selected: [] }),
    (err) => err instanceof LoreTransferError && err.code === 'noSelection',
  );
});

test('loreTransfer: listShelfLoreSources excludes current work and reads embedded lore fallback', () => {
  const sources = listShelfLoreSources(
    [
      {
        id: 'current',
        name: 'Current',
        card: { data: { name: 'Current', character_book: { entries: [{ comment: 'Cur', content: 'cur' }] } } },
      },
      {
        id: 'other',
        name: 'Other Work',
        card: { data: { name: 'Other', character_book: { entries: [{ comment: 'Other', content: 'other lore' }] } } },
      },
      {
        id: 'empty',
        name: 'Empty Work',
        card: { data: { name: 'Empty' } },
      },
    ],
    'current',
  );
  assert.deepEqual(sources.map((s) => s.id), ['other', 'empty']);
  assert.equal(sources[0].name, 'Other Work');
  assert.equal(sources[0].entries.length, 1);
  assert.equal(sources[0].entries[0].content, 'other lore');
  assert.equal(sources[1].entries.length, 0);
  assert.equal(loreTransferSignature([]), '[]');
});

test('loreTransfer UI: lore tab wires shelf transfer panel with preview checklist and safe append handlers', () => {
  const tabs = read('src/components/LlmPhase31Tabs.tsx');
  const panel = read('src/components/LoreTransferPanel.tsx');
  const core = read('src/core/loreTransfer.ts');

  assert.match(tabs, /import \{ LoreTransferPanel \} from '\.\/LoreTransferPanel'/);
  assert.match(tabs, /import \{ t, useLanguage \} from '\.\.\/i18n\/runtime'/);
  assert.match(tabs, /<LoreTransferPanel[\s\S]*?existing=\{existingLoreEntries\}[\s\S]*?currentWorkId=\{workId\}[\s\S]*?scope=\{scope\}[\s\S]*?onAppend=\{handleTransferAppend\}/);
  assert.match(tabs, /async function handleTransferAppend\(items: LorebookEntry\[\]\)/);
  assert.match(tabs, /flushPendingIfAny\(\);[\s\S]*?saveWorkLorebook\(\{ appendItems: items \}, startWorkId\)/);
  assert.match(tabs, /updateGlobalLorebook\(\[\.\.\.curGlobal, \.\.\.items\]\)/);
  assert.match(tabs, /useLanguage\(\)/);
  assert.match(tabs, /export const LorebookTabPanel/);

  assert.match(panel, /import \{[\s\S]*?getWorkLore,[\s\S]*?\} from '\.\.\/core\/loreTransfer'/);
  assert.match(panel, /getWorkLore\(cartridge\.card\)/);
  assert.match(panel, /createLoreTransferPlan\(existing, selectedEntries\)/);
  assert.match(panel, /confirmLoreTransfer\(preview, \{ existing, selected: selectedEntries \}\)/);
  assert.match(panel, /data-lore-transfer/);
  assert.match(panel, /data-lore-transfer-work/);
  assert.match(panel, /data-lore-transfer-list/);
  assert.match(panel, /data-lore-transfer-entry/);
  assert.match(panel, /type="checkbox"[\s\S]{0,80}?data-lore-transfer-check/);
  assert.match(panel, /data-lore-transfer-preview-btn/);
  assert.match(panel, /data-lore-transfer-preview/);
  assert.match(panel, /data-lore-transfer-preview-item/);
  assert.match(panel, /data-lore-transfer-apply/);
  assert.match(panel, /useLanguage\(\)/);
  assert.match(panel, /\bt\(/);
  assert.doesNotMatch(panel, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|eval\s*\(|new Function|dangerouslySetInnerHTML/);
  assert.doesNotMatch(core, /\bdb\b|useViewerStore|localStorage|\bfetch\s*\(/);
});

test('loreTransfer dictionary: five locales cover every new key without duplicate keys', () => {
  const raw = JSON.parse(read('src/i18n/dict/loreTransfer.json'));
  const modules = {};
  for (const name of fs.readdirSync(path.join(ROOT, 'src/i18n/dict')).filter((f) => f.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(read(`src/i18n/dict/${name}`));
  }
  const dict = buildDictionary(modules);
  assert.ok(dict.size > 3000);

  for (const [key, tuple] of Object.entries(raw)) {
    assert.ok(Array.isArray(tuple), `tuple for ${key}`);
    assert.equal(tuple.length, 4, `four locales for ${key}`);
    for (const language of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      const translated = translateString(key, language, dict);
      assert.ok(translated && translated.length > 0, `${language} translation missing for ${key}`);
      assert.notEqual(translated, key, `${language} translation must differ for ${key}`);
    }
  }

  const panel = read('src/components/LoreTransferPanel.tsx');
  const tabs = read('src/components/LlmPhase31Tabs.tsx');
  const keys = new Set();
  for (const src of [panel, tabs]) {
    for (const match of src.matchAll(/\bt\(\s*'([^']*)'/g)) keys.add(match[1]);
  }
  assert.ok(keys.size >= 20, `expected transfer UI keys, got ${keys.size}`);
  for (const key of keys) {
    assert.ok(Object.prototype.hasOwnProperty.call(raw, key), `missing loreTransfer dictionary key: ${key}`);
    assert.ok(dict.has(key), `missing dictionary key: ${key}`);
    for (const language of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      assert.notEqual(t(key, undefined, language, dict), key, `${language} missing for ${key}`);
    }
  }
});

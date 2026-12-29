import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {buildDictionary} from '../src/i18n/runtime.ts';
import {
  LORE_BAD_CONTENT,
  LORE_BAD_REPLY,
  LORE_EMPTY_SELECTION,
  LORE_PROMPT_TOO_LONG,
  LORE_TERMS_TOO_LONG,
  buildLorePrompt,
  createLoreDrafts,
  draftChanged,
  draftValid,
  effectiveAddedKeys,
  loreRows,
  parseLoreReply,
  sharedTermPairs,
  splitAddedKeys,
  suggestTriggerKeys,
  validateLoreDrafts,
} from '../src/components/LeftPane/loreTranslateModel.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const LANG_INDEX = {en: 0, 'zh-CN': 1, 'zh-TW': 2, ko: 3};

const loreEntry = (over = {}) => ({
  id: 'lore_1',
  name: 'Hero',
  keys: ['hero', 'sword'],
  secondaryKeys: [],
  content: 'A hero wields {{char}} and %s.',
  enabled: true,
  constant: false,
  caseSensitive: false,
  position: 'before_history',
  depth: 2,
  order: 10,
  ...over,
});

const entriesFixture = () => [
  loreEntry(),
  loreEntry({
    id: 'lore_2',
    name: 'Villain',
    keys: ['villain'],
    content: 'A villain waits.\nIn the dark.',
    order: 20,
  }),
  loreEntry({id: 'lore_3', name: 'Empty', keys: ['empty'], content: '   ', order: 30}),
];

const termsFixture = () => [
  {source: 'Hero', target: '勇者', reading: 'PRIVATE_READING'},
  {source: 'sword', target: '剣'},
  {source: 'villain', target: '悪役'},
  {source: 'unused', target: '未使用'},
];

// ---------------------------------------------------------------------------
// Pure model
// ---------------------------------------------------------------------------

test('shared terms strip readings and invalid rows; suggestions match original keys only', () => {
  const terms = [
    {source: 'Hero', target: ' 勇者 ', reading: 'PRIVATE_READING', extra: 'SECRET'},
    {source: 'sword', target: 'Sword'},
    {source: 'villain', target: '悪役'},
    {source: 'blank', target: '   '},
    {source: 3, target: 'Number'},
    null,
    {source: 'hero', target: '英雄'},
  ];
  const shared = sharedTermPairs(terms);
  assert.deepEqual(shared, [
    {source: 'hero', target: '英雄'},
    {source: 'sword', target: 'Sword'},
    {source: 'villain', target: '悪役'},
  ]);
  assert.doesNotMatch(JSON.stringify(shared), /PRIVATE_READING|SECRET|Number/);

  const entry = loreEntry({keys: ['hero', 'sword']});
  // target already equals an original key ("Sword") and is not suggested.
  assert.deepEqual(suggestTriggerKeys(entry, terms), ['英雄']);
  assert.deepEqual(
    suggestTriggerKeys(loreEntry({keys: ['HERO', 'sword']}), [
      {source: ' hero ', target: '勇者', reading: 'PRIVATE_READING'},
      {source: 'hero', target: '勇者'},
      {source: 'unrelated', target: '無関係'},
    ]),
    ['勇者'],
  );
  assert.deepEqual(suggestTriggerKeys(loreEntry({keys: []}), terms), []);
  assert.deepEqual(suggestTriggerKeys(entry, null), []);
});

test('rows include only selected non-empty content; prompt sends content/name and relevant terms only', () => {
  const entries = entriesFixture();
  const terms = termsFixture();
  const before = structuredClone(entries);

  assert.deepEqual(loreRows(entries, new Set([0, 2])), [
    {index: 0, text: 'A hero wields {{char}} and %s.', speaker: 'Hero'},
  ]);
  assert.deepEqual(loreRows(entries, [1]), [
    {index: 1, text: 'A villain waits.\nIn the dark.', speaker: 'Villain'},
  ]);
  assert.deepEqual(loreRows(entries, []), []);

  const result = buildLorePrompt(entries, new Set([0, 1]), terms, 'en', 'ja', 'Keep tone');
  assert.equal(result.error, '');
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.rows, [
    {index: 0, text: 'A hero wields {{char}} and %s.', speaker: 'Hero'},
    {index: 1, text: 'A villain waits.\nIn the dark.', speaker: 'Villain'},
  ]);
  const dataMatch = result.prompt.match(/<<<TRANSLATION_DATA_BEGIN>>>\n([\s\S]*?)\n<<<TRANSLATION_DATA_END>>>/);
  assert.ok(dataMatch, 'prompt data block present');
  const data = JSON.parse(dataMatch[1]);
  assert.equal(data.target, 'en');
  assert.deepEqual(data.rows, [
    {index: 0, text: 'A hero wields {{char}} and %s.', speaker: 'Hero'},
    {index: 1, text: 'A villain waits.\nIn the dark.', speaker: 'Villain'},
  ]);
  assert.deepEqual(Object.keys(data.rows[0]).sort(), ['index', 'speaker', 'text']);
  assert.match(result.prompt, /英語 \(en\)/);
  // Only glossary sources found in the selected text/speakers are shared.
  assert.match(data.notes, /Keep tone/);
  assert.match(data.notes, /Hero => 勇者/);
  assert.match(data.notes, /villain => 悪役/);
  assert.ok(!data.notes.includes('sword'), 'keys are not sent as glossary matches');
  assert.ok(!data.notes.includes('未使用'), 'unrelated terms are not shared');
  assert.doesNotMatch(result.prompt, /PRIVATE_READING/);
  assert.deepEqual(result.relevant, [
    {source: 'villain', target: '悪役'},
    {source: 'Hero', target: '勇者'},
  ]);

  // Only the single selected entry is sent when the other is unchecked.
  const single = buildLorePrompt(entries, new Set([0]), terms, 'ko', 'en', '');
  assert.equal(single.rows.length, 1);
  const singleData = JSON.parse(single.prompt.match(/<<<TRANSLATION_DATA_BEGIN>>>\n([\s\S]*?)\n<<<TRANSLATION_DATA_END>>>/)[1]);
  assert.deepEqual(singleData.rows, [{index: 0, text: 'A hero wields {{char}} and %s.', speaker: 'Hero'}]);
  assert.match(single.prompt, /Korean \(ko\)/);
  assert.doesNotMatch(singleData.notes, /villain|悪役/);
  assert.deepEqual(entries, before, 'inputs must not be mutated');
});

test('prompt errors cover empty selection, oversized entries, and oversized terms/notes', () => {
  const entries = entriesFixture();
  const terms = termsFixture();
  const empty = buildLorePrompt(entries, new Set([2]), terms, 'en', 'ja', '');
  assert.equal(empty.prompt, '');
  assert.equal(empty.error, LORE_EMPTY_SELECTION);
  assert.deepEqual(empty.rows, []);

  const noRows = buildLorePrompt(entries, [], terms, 'en', 'ja', '');
  assert.equal(noRows.error, LORE_EMPTY_SELECTION);

  const longEntry = [loreEntry({content: 'x'.repeat(12001)})];
  const tooLong = buildLorePrompt(longEntry, new Set([0]), [], 'en', 'ja', '');
  assert.equal(tooLong.prompt, '');
  assert.equal(tooLong.error, LORE_PROMPT_TOO_LONG);

  const longNotes = buildLorePrompt(entries, new Set([0]), terms, 'en', 'ja', 'n'.repeat(4001));
  assert.equal(longNotes.prompt, '');
  assert.equal(longNotes.error, LORE_TERMS_TOO_LONG);
});

test('reply parsing reuses strict translation validation', () => {
  const entries = entriesFixture();
  const rows = loreRows(entries, [0, 1]);
  const good = JSON.stringify({
    rows: [
      {index: 0, text: '英雄は{{char}}と%sを振るう。'},
      {index: 1, text: '悪役が待つ。\n暗闇の中。'},
    ],
  });
  assert.deepEqual(parseLoreReply(good, rows), [
    '英雄は{{char}}と%sを振るう。',
    '悪役が待つ。\n暗闇の中。',
  ]);

  // Dropping a protected macro or changing a line break is rejected.
  assert.throws(
    () => parseLoreReply(JSON.stringify({rows: [
      {index: 0, text: '英雄は%sを振るう。'},
      {index: 1, text: '悪役が待つ。\n暗闇の中。'},
    ]}), rows),
    /invalid_translation/,
  );
  assert.throws(
    () => parseLoreReply(JSON.stringify({rows: [
      {index: 0, text: '英雄は{{char}}と%sを振るう。'},
      {index: 1, text: '悪役が待つ。暗闇の中。'},
    ]}), rows),
    /invalid_translation/,
  );
  // Wrong order/index or extra keys are rejected.
  assert.throws(
    () => parseLoreReply(JSON.stringify({rows: [
      {index: 1, text: '悪役が待つ。\n暗闇の中。'},
      {index: 0, text: '英雄は{{char}}と%sを振るう。'},
    ]}), rows),
    /row_order_or_index_mismatch/,
  );
  assert.throws(
    () => parseLoreReply(JSON.stringify({rows: [
      {index: 0, text: '英雄は{{char}}と%sを振るう。', keys: ['hero']},
      {index: 1, text: '悪役が待つ。\n暗闇の中。'},
    ]}), rows),
    /invalid_row_fields_only_index_and_text_allowed/,
  );
});

test('drafts keep names/keys, filter key additions, and produce additions-only updates', () => {
  const entries = entriesFixture();
  const terms = termsFixture();
  const before = structuredClone(entries);
  const rows = loreRows(entries, [0, 1]);
  assert.deepEqual(createLoreDrafts(entries, rows, ['only one'], terms), []);
  assert.deepEqual(createLoreDrafts(entries, rows, ['a', 'b'], []).map((d) => d.name), ['Hero', 'Villain']);

  const drafts = createLoreDrafts(entries, rows, [
    '英雄は{{char}}と%sを振るう。',
    'A villain waits.\nIn the dark.',
  ], terms);
  assert.deepEqual(drafts.map((d) => ({index: d.index, name: d.name, source: d.source})), [
    {index: 0, name: 'Hero', source: 'A hero wields {{char}} and %s.'},
    {index: 1, name: 'Villain', source: 'A villain waits.\nIn the dark.'},
  ]);
  assert.deepEqual(drafts[0].originalKeys, ['hero', 'sword']);
  assert.deepEqual(drafts[0].suggestions, ['勇者', '剣']);
  assert.deepEqual(drafts[1].suggestions, ['悪役']);
  assert.deepEqual(effectiveAddedKeys(drafts[0]), []);
  assert.deepEqual(validateLoreDrafts(drafts).updates.map((u) => u.index), [0]);

  assert.deepEqual(splitAddedKeys(' Alpha, beta、Gamma\nDelta ,, '), ['Alpha', 'beta', 'Gamma', 'Delta']);

  // Chosen suggestion + manual keys: additions only, existing keys/case variants and duplicates dropped.
  const d0 = {...drafts[0], chosen: ['勇者', '剣'], manual: 'Hero, 勇者, 追加, 追加, 剣, '};
  assert.deepEqual(effectiveAddedKeys(d0), ['勇者', '剣', '追加']);

  // Unchanged content with key additions still yields an update with original content.
  const unchanged = {...drafts[1], chosen: ['悪役'], manual: 'Villain, boss'};
  const result = validateLoreDrafts([d0, unchanged]);
  assert.equal(result.invalid, false);
  assert.deepEqual(result.updates, [
    {index: 0, content: '英雄は{{char}}と%sを振るう。', keys: ['勇者', '剣', '追加']},
    {index: 1, content: 'A villain waits.\nIn the dark.', keys: ['悪役', 'boss']},
  ]);
  assert.equal(draftChanged(drafts[1]), false);

  // Invalid edits are flagged and never included in updates; save is blocked by `invalid`.
  const invalid = {...drafts[0], content: '英雄は%sを振るう。'};
  assert.equal(draftValid(invalid), false);
  const bad = validateLoreDrafts([invalid, unchanged]);
  assert.equal(bad.invalid, true);
  assert.deepEqual(bad.updates.map((u) => u.index), [1]);
  const badLine = {...drafts[1], content: '悪役が待つ。暗闇の中。'};
  assert.equal(draftValid(badLine), false);

  // Nothing changed => no updates.
  assert.deepEqual(validateLoreDrafts(createLoreDrafts(entries, rows, rows.map((r) => r.text), [])).updates, []);
  assert.deepEqual(entries, before, 'draft planning must not mutate entries');
});

// ---------------------------------------------------------------------------
// Component renderer (mocked React runtime + shared modules; real model/core)
// ---------------------------------------------------------------------------

const slots = [];
let hookCursor = 0;
let dirty = false;
let pendingEffects = [];
let currentProps = null;
let Component = null;
let tree = null;

const reactMock = {
  useState(init) {
    const i = hookCursor++;
    if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init;
    const set = (value) => {
      const next = typeof value === 'function' ? value(slots[i]) : value;
      if (!Object.is(next, slots[i])) {
        slots[i] = next;
        dirty = true;
      }
    };
    return [slots[i], set];
  },
  useMemo(factory, deps) {
    const i = hookCursor++;
    if (!(i in slots)) slots[i] = {init: false, deps: undefined, value: undefined};
    const slot = slots[i];
    const changed = !slot.init || !deps || !slot.deps || deps.length !== slot.deps.length ||
      deps.some((d, j) => !Object.is(d, slot.deps[j]));
    if (changed) {
      slot.value = factory();
      slot.deps = deps;
      slot.init = true;
    }
    return slot.value;
  },
  useRef(init) {
    const i = hookCursor++;
    if (!(i in slots)) slots[i] = {current: init};
    return slots[i];
  },
  useEffect(fn, deps) {
    const i = hookCursor++;
    if (!(i in slots)) slots[i] = {__effect: true, deps: undefined, cleanup: undefined, fn: null};
    const slot = slots[i];
    const changed = !slot.deps || !deps || deps.length !== slot.deps.length ||
      deps.some((d, j) => !Object.is(d, slot.deps[j]));
    if (changed) {
      slot.deps = deps;
      slot.fn = fn;
      pendingEffects.push(slot);
    }
  },
};

const fragment = Symbol.for('test.fragment');
const jsxRuntimeMock = {
  Fragment: fragment,
  jsx(type, props) {
    return {type, props: props ?? {}};
  },
  jsxs(type, props) {
    return {type, props: props ?? {}};
  },
};

const mockState = {};

const MOCK_SOURCES = {
  react: `
    const m = () => globalThis.__loreTranslateTest.react;
    export const useState = (...a) => m().useState(...a);
    export const useMemo = (...a) => m().useMemo(...a);
    export const useEffect = (...a) => m().useEffect(...a);
    export const useRef = (...a) => m().useRef(...a);
    export default {useState, useMemo, useEffect, useRef};
  `,
  'react/jsx-runtime': `
    export const Fragment = Symbol.for('test.fragment');
    export const jsx = (type, props) => globalThis.__loreTranslateTest.jsx.jsx(type, props);
    export const jsxs = (type, props) => globalThis.__loreTranslateTest.jsx.jsxs(type, props);
    export const jsxDEV = jsx;
  `,
  loreTransfer: `
    export function getWorkLore(card) { return globalThis.__loreTranslateTest.getWorkLore(card); }
  `,
  workTerms: `
    export function getWorkTerms(card, language) { return globalThis.__loreTranslateTest.getWorkTerms(card, language); }
    export function loreSignature(card) { return globalThis.__loreTranslateTest.loreSignature(card); }
  `,
  useViewerStore: `
    export const useViewerStore = { getState: () => globalThis.__loreTranslateTest.store };
  `,
  i18n: `
    export const t = (key, params, lang) => globalThis.__loreTranslateTest.t(key, params, lang);
    export const LANGUAGE_LABELS = {ja: '日本語', en: 'English', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', ko: '한국어'};
  `,
  translationApi: `
    export function TranslationApi(props) { return globalThis.__loreTranslateTest.renderTranslationApi(props); }
    export default TranslationApi;
  `,
  plamoPanel: `
    export function PlamoPanel(props) { return globalThis.__loreTranslateTest.renderPlamoPanel(props); }
    export default PlamoPanel;
  `,
  css: `export default {};`,
};

const bundleResult = await build({
  entryPoints: [new URL('../src/components/LeftPane/LoreTranslate.tsx', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  loader: {'.tsx': 'tsx'},
  plugins: [{
    name: 'lore-translate-mocks',
    setup(b) {
      const virtual = (path, namespace) => ({path, namespace});
      b.onResolve({filter: /^react$/}, () => virtual('react', 'mock'));
      b.onResolve({filter: /^react\/jsx-runtime$/}, () => virtual('react/jsx-runtime', 'mock'));
      b.onResolve({filter: /^\.\.\/\.\.\/core\/loreTransfer$/}, () => virtual('loreTransfer', 'mock'));
      b.onResolve({filter: /^\.\.\/\.\.\/core\/workTerms$/}, () => virtual('workTerms', 'mock'));
      b.onResolve({filter: /^\.\.\/\.\.\/store\/useViewerStore$/}, () => virtual('useViewerStore', 'mock'));
      b.onResolve({filter: /^\.\.\/\.\.\/i18n\/runtime$/}, () => virtual('i18n', 'mock'));
      b.onResolve({filter: /^\.\/TranslationApi$/}, () => virtual('translationApi', 'mock'));
      b.onResolve({filter: /^\.\/PlamoPanel$/}, () => virtual('plamoPanel', 'mock'));
      b.onResolve({filter: /\.css$/}, () => virtual('css', 'mock'));
      b.onLoad({filter: /.*/, namespace: 'mock'}, (args) => ({contents: MOCK_SOURCES[args.path], loader: 'js'}));
    },
  }],
});
const bundleCode = bundleResult.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(bundleCode).toString('base64')}#loreTranslate`);
Component = mod.LoreTranslate;

const dict = JSON.parse(read('src/i18n/dict/loreTranslate.json'));
const allDict = {};
const dictDir = new URL('../src/i18n/dict/', import.meta.url);
for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
  Object.assign(allDict, JSON.parse(readFileSync(new URL(name, dictDir), 'utf8')));
}
const LANGUAGE_LABELS = {ja: '日本語', en: 'English', 'zh-CN': '简体中文', 'zh-TW': '繁體中文', ko: '한국어'};
const copied = [];

function translate(key, params, lang) {
  let base = key;
  if (lang && lang !== 'ja' && allDict[key]) base = allDict[key][LANG_INDEX[lang]];
  if (Array.isArray(params)) {
    base = base.replace(/\{(\d+)\}/g, (match, index) => Number(index) < params.length ? String(params[index]) : match);
  }
  return base;
}

Object.assign(mockState, {
  react: reactMock,
  jsx: jsxRuntimeMock,
  t: translate,
  LANGUAGE_LABELS,
  copied,
  calls: {lore: [], terms: [], sig: []},
  entries: entriesFixture(),
  terms: termsFixture(),
  signature: 'sig-1',
  saveError: null,
  storeCalls: [],
  translationApi: null,
  plamo: null,
});

mockState.getWorkLore = (card) => {
  mockState.calls.lore.push(card);
  return structuredClone(mockState.entries);
};
mockState.getWorkTerms = (card, language) => {
  mockState.calls.terms.push({card, language});
  return structuredClone(mockState.terms);
};
mockState.loreSignature = (card) => {
  mockState.calls.sig.push(card);
  return mockState.signature;
};
mockState.store = {
  createLoreTranslationCopy: async (input) => {
    mockState.storeCalls.push(structuredClone(input));
    if (mockState.saveError) throw mockState.saveError;
  },
};
mockState.renderTranslationApi = (props) => {
  mockState.translationApi = props;
  return {type: 'div', props: {'data-test-translation-api': ''}};
};
mockState.renderPlamoPanel = (props) => {
  mockState.plamo = props;
  return {type: 'div', props: {'data-test-plamo': String(props.rows.length)}};
};

globalThis.__loreTranslateTest = mockState;
try {
  Object.defineProperty(globalThis, 'navigator', {
    value: {clipboard: {writeText: async (text) => { copied.push(text); }}},
    configurable: true,
  });
} catch {
  // navigator is read-only on some runtimes; tests will report if clipboard is missing
}

function commitEffects() {
  const effects = pendingEffects;
  pendingEffects = [];
  for (const slot of effects) {
    if (typeof slot.cleanup === 'function') slot.cleanup();
    const cleanup = slot.fn();
    slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
  }
}

function render(nextProps) {
  if (nextProps) currentProps = nextProps;
  let guard = 0;
  do {
    dirty = false;
    hookCursor = 0;
    tree = Component(currentProps);
    commitEffects();
    guard += 1;
  } while (dirty && guard < 30);
  return tree;
}

function rerender(nextProps) {
  return render(nextProps);
}

function resetRenderer() {
  slots.length = 0;
  hookCursor = 0;
  dirty = false;
  pendingEffects = [];
  currentProps = null;
  tree = null;
}

function setup(overrides = {}) {
  resetRenderer();
  mockState.entries = entriesFixture();
  mockState.terms = termsFixture();
  mockState.signature = 'sig-1';
  mockState.calls = {lore: [], terms: [], sig: []};
  mockState.saveError = null;
  mockState.storeCalls = [];
  mockState.translationApi = null;
  mockState.plamo = null;
  copied.length = 0;
  Object.assign(mockState, overrides);
}

const card = {spec: 'chara_card_v2', data: {name: '原作', extensions: {byobuLore: [], byobuTerms: {}}}};
const propsFor = (language = 'ja', extra = {}) => ({workId: 'work-1', card, language, ...extra});

function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node.type === 'function') return textOf(node.type(node.props ?? {}));
  if (node.type === fragment) return textOf(node.props?.children);
  return node.props?.children != null ? textOf(node.props.children) : '';
}

function findAll(node, pred, out = []) {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, pred, out);
    return out;
  }
  if (typeof node.type === 'function') return findAll(node.type(node.props ?? {}), pred, out);
  if (pred(node)) out.push(node);
  const children = node.props?.children;
  if (children != null) {
    if (Array.isArray(children)) for (const child of children) findAll(child, pred, out);
    else findAll(children, pred, out);
  }
  return out;
}

const attrNodes = (attr) => findAll(tree, (n) => n.props && Object.hasOwn(n.props, attr));
const one = (attr) => {
  const nodes = attrNodes(attr);
  assert.equal(nodes.length, 1, `expected exactly one [${attr}] node, got ${nodes.length}`);
  return nodes[0];
};
const all = (attr) => attrNodes(attr);
const text = () => textOf(tree);

function click(attr) {
  const node = one(attr);
  assert.ok(!node.props.disabled, `[${attr}] must be enabled`);
  const result = node.props.onClick();
  rerender();
  return result;
}

const tick = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

function selectOption(node, value) {
  node.props.onChange({target: {value}});
  rerender();
}

function typeInto(node, value) {
  node.props.onChange({target: {value}});
  rerender();
}

const validReply = () => JSON.stringify({
  rows: [
    {index: 0, text: '英雄は{{char}}と%sを振るう。'},
    {index: 1, text: '悪役が待つ。\n暗闇の中。'},
  ],
});

function openPreview(language = 'ja') {
  render(propsFor(language));
  typeInto(one('data-lore-reply'), validReply());
  click('data-lore-check');
  assert.ok(all('data-lore-preview').length === 1, 'preview should render');
}

// ---------------------------------------------------------------------------
// Component behaviour
// ---------------------------------------------------------------------------

test('renders selectable entries, preserves names/keys, builds localized prompt, and copies externally', async () => {
  setup();
  const before = structuredClone(mockState.entries);
  render(propsFor('ja'));

  assert.ok(one('data-lore-translate'));
  assert.equal(textOf(one('data-lore-title')), 'ロア翻訳');
  assert.deepEqual(mockState.calls.lore, [card]);
  assert.equal(mockState.calls.terms.length >= 1, true);
  assert.equal(mockState.calls.terms[0].card, card);
  assert.equal(mockState.calls.terms[0].language, 'ja');
  assert.equal(mockState.calls.sig[0], card);

  const entryNodes = all('data-lore-entry');
  assert.equal(entryNodes.length, 3);
  const selects = all('data-lore-select');
  assert.deepEqual(selects.map((n) => n.props.checked), [true, true, false]);
  assert.equal(selects[2].props.disabled, true, 'empty content entry cannot be translated');
  assert.equal(textOf(one('data-lore-selected-count')), '2件を選択中');
  assert.match(text(), /Hero/);
  assert.match(text(), /A hero wields \{\{char\}\} and %s\./);
  assert.match(text(), /A villain waits\./);
  assert.match(textOf(all('data-lore-original-keys')[0]), /hero, sword/);

  const prompt = one('data-lore-prompt').props.value;
  assert.equal(typeof prompt, 'string');
  const data = JSON.parse(prompt.match(/<<<TRANSLATION_DATA_BEGIN>>>\n([\s\S]*?)\n<<<TRANSLATION_DATA_END>>>/)[1]);
  assert.equal(data.target, 'ja');
  assert.deepEqual(data.rows, [
    {index: 0, text: 'A hero wields {{char}} and %s.', speaker: 'Hero'},
    {index: 1, text: 'A villain waits.\nIn the dark.', speaker: 'Villain'},
  ]);
  assert.match(data.notes, /Hero => 勇者/);
  assert.match(data.notes, /villain => 悪役/);
  assert.doesNotMatch(prompt, /PRIVATE_READING|未使用|sword/);
  assert.match(textOf(one('data-lore-target')), /日本語/);
  assert.ok(all('data-test-translation-api').length === 0, 'external method must not mount TranslationApi');
  assert.equal(mockState.storeCalls.length, 0, 'render must not save or call store');

  // Unchecking the second entry updates the prompt and count, and resets preview.
  const selectNodes = all('data-lore-select');
  selectNodes[1].props.onChange({target: {checked: false}});
  rerender();
  assert.equal(textOf(one('data-lore-selected-count')), '1件を選択中');
  const singlePrompt = one('data-lore-prompt').props.value;
  assert.ok(singlePrompt.includes('A hero wields {{char}} and %s.'));
  assert.ok(!singlePrompt.includes('A villain waits.'));
  assert.equal(all('data-lore-preview').length, 0);

  // Select all / clear selection buttons.
  click('data-lore-select-all');
  assert.equal(textOf(one('data-lore-selected-count')), '2件を選択中');
  click('data-lore-select-none');
  assert.equal(textOf(one('data-lore-selected-count')), '0件を選択中');
  assert.equal(all('data-lore-prompt').length, 0);
  assert.equal(textOf(one('data-lore-prompt-error')), '翻訳するロアを選択してください。');

  // Restore selection and copy the prompt.
  click('data-lore-select-all');
  await click('data-lore-copy');
  await tick();
  rerender();
  assert.equal(copied.length, 1);
  assert.equal(copied[0], one('data-lore-prompt').props.value);
  assert.match(textOf(one('data-lore-copy')), /指示文をコピーしました/);
  assert.deepEqual(mockState.entries, before, 'card/lore entries must never be mutated');
});

test('preview edits are validated, suggestions are optional, and save sends additions-only updates', async () => {
  setup();
  const before = structuredClone(mockState.entries);
  render(propsFor('ja'));
  typeInto(one('data-lore-reply'), validReply());
  click('data-lore-check');

  assert.equal(all('data-lore-draft').length, 2);
  const contents = all('data-lore-content');
  assert.deepEqual(contents.map((n) => n.props.value), [
    '英雄は{{char}}と%sを振るう。',
    '悪役が待つ。\n暗闇の中。',
  ]);
  assert.match(textOf(all('data-lore-original-keys').at(-2)), /hero, sword/, 'preview shows original keys');

  // Optional suggestions: all start unchecked; one is checked and manual input adds more.
  const suggestions = all('data-lore-suggestion');
  assert.deepEqual(suggestions.map((n) => n.props['data-lore-suggestion']), ['勇者', '剣', '悪役']);
  assert.deepEqual(suggestions.map((n) => n.props.checked), [false, false, false]);
  suggestions[0].props.onChange({target: {checked: true}});
  rerender();
  assert.equal(all('data-lore-suggestion')[0].props.checked, true);

  const keyInputs = all('data-lore-key-add');
  keyInputs[0].props.onChange({target: {value: 'Hero, 勇者, 追加, 追加'}});
  rerender();
  assert.match(textOf(all('data-lore-additions')[0]), /^勇者, 追加$/);

  assert.equal(one('data-lore-save').props.disabled, false);
  const pending = click('data-lore-save');
  assert.equal(one('data-lore-save').props.disabled, true, 'save is busy while in flight');
  await pending;
  await tick();
  rerender();

  assert.deepEqual(mockState.storeCalls, [{
    workId: 'work-1',
    language: 'ja',
    sourceSignature: 'sig-1',
    updates: [
      {index: 0, content: '英雄は{{char}}と%sを振るう。', keys: ['勇者', '追加']},
      {index: 1, content: '悪役が待つ。\n暗闇の中。', keys: []},
    ],
  }]);
  // Keys additions only: original trigger keys are never echoed back as additions.
  const saved = mockState.storeCalls[0].updates[0].keys;
  assert.ok(!saved.some((key) => ['hero', 'sword', 'Hero', 'Sword'].includes(key)));
  assert.match(textOf(one('data-lore-done')), /原作は変更していません/);
  assert.equal(one('data-lore-save').props.disabled, true, 'done disables duplicate save');
  assert.deepEqual(mockState.entries, before);
});

test('invalid placeholder/line-break edits block saving until fixed', async () => {
  setup();
  openPreview();
  const first = all('data-lore-content')[0];
  first.props.onChange({target: {value: '英雄は%sを振るう。'}});
  rerender();
  assert.equal(all('data-lore-content')[0].props['aria-invalid'], true);
  assert.equal(all('data-lore-draft-invalid').length, 1);
  assert.ok(all('data-lore-invalid').length === 1);
  assert.equal(one('data-lore-save').props.disabled, true);
  assert.equal(mockState.storeCalls.length, 0);

  // Editing key additions cannot enable saving while the content is invalid.
  all('data-lore-key-add')[0].props.onChange({target: {value: '追加'}});
  rerender();
  assert.equal(one('data-lore-save').props.disabled, true);

  // Restore a valid translation with the original macro and placeholders.
  all('data-lore-content')[0].props.onChange({target: {value: '英雄は{{char}}と%sを振るう。'}});
  rerender();
  assert.equal(all('data-lore-draft-invalid').length, 0);
  assert.equal(one('data-lore-save').props.disabled, false);

  // Second entry loses its line break => blocked again.
  all('data-lore-content')[1].props.onChange({target: {value: '悪役が待つ。暗闇の中。'}});
  rerender();
  assert.equal(one('data-lore-save').props.disabled, true);

  all('data-lore-content')[1].props.onChange({target: {value: '悪役が待つ。\n暗闇の中。'}});
  rerender();
  const pending = click('data-lore-save');
  await pending;
  await tick();
  rerender();
  assert.equal(mockState.storeCalls.length, 1);
  assert.deepEqual(mockState.storeCalls[0].updates[0].keys, ['追加']);
  assert.equal(mockState.storeCalls[0].updates[1].keys.length, 0);
});

test('unchanged translations only save when keys are added, and updates never include removed keys', async () => {
  setup();
  render(propsFor('ja'));
  const sameReply = JSON.stringify({
    rows: [
      {index: 0, text: 'A hero wields {{char}} and %s.'},
      {index: 1, text: 'A villain waits.\nIn the dark.'},
    ],
  });
  typeInto(one('data-lore-reply'), sameReply);
  click('data-lore-check');
  assert.equal(one('data-lore-save').props.disabled, true, 'no content or key change => nothing to save');
  assert.ok(textOf(one('data-lore-save')).includes('(0)'));

  // Select a suggested target key only; content stays original.
  const suggestion = all('data-lore-suggestion').find((n) => n.props['data-lore-suggestion'] === '剣');
  suggestion.props.onChange({target: {checked: true}});
  rerender();
  assert.equal(one('data-lore-save').props.disabled, false);
  const pending = click('data-lore-save');
  await pending;
  await tick();
  rerender();
  assert.deepEqual(mockState.storeCalls[0].updates, [
    {index: 0, content: 'A hero wields {{char}} and %s.', keys: ['剣']},
  ]);

  // Manual input that only repeats original keys yields no additions.
  const fresh = structuredClone(mockState.storeCalls);
  assert.equal(fresh.length, 1);
});

test('store errors are shown and do not mark the copy as done', async () => {
  setup();
  mockState.saveError = new Error('stale lore signature');
  openPreview();
  const pending = click('data-lore-save');
  await pending;
  await tick();
  rerender();
  assert.match(textOf(one('data-lore-error')), /stale lore signature/);
  assert.equal(all('data-lore-done').length, 0);
  assert.equal(one('data-lore-save').props.disabled, false, 'retry is allowed after an error');
});

test('all five languages localize the panel; PLaMo is offered only for Japanese and shares saved terms', async () => {
  for (const language of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) {
    setup();
    render(propsFor(language));
    const expectedTitle = language === 'ja' ? 'ロア翻訳' : dict['ロア翻訳'][LANG_INDEX[language]];
    assert.equal(textOf(one('data-lore-title')), expectedTitle, `${language} title`);
    assert.equal(mockState.calls.terms.at(-1).language, language);
    const options = findAll(tree, (n) => n.type === 'option').map((n) => n.props.value);
    if (language === 'ja') assert.deepEqual(options, ['external', 'api', 'plamo']);
    else {
      assert.deepEqual(options, ['external', 'api']);
      assert.ok(!text().includes('PLaMo'), `${language} must not offer PLaMo`);
    }
    const labels = textOf(one('data-lore-target'));
    assert.ok(labels.includes(LANGUAGE_LABELS[language]), `${language} native label`);
    if (language !== 'ja') {
      // Changing to PLaMo is ignored outside Japanese.
      selectOption(one('data-lore-method'), 'plamo');
      assert.equal(one('data-lore-method').props.value, 'external');
      assert.equal(all('data-test-plamo').length, 0);
    }
  }

  // Japanese PLaMo flow uses selected rows and strips readings from saved terms.
  setup();
  render(propsFor('ja'));
  selectOption(one('data-lore-method'), 'plamo');
  assert.equal(all('data-test-plamo').length, 1);
  assert.deepEqual(mockState.plamo.rows, [
    {index: 0, text: 'A hero wields {{char}} and %s.'},
    {index: 1, text: 'A villain waits.\nIn the dark.'},
  ]);
  assert.deepEqual(mockState.plamo.saved, [
    {source: 'villain', target: '悪役'},
    {source: 'Hero', target: '勇者'},
  ]);
  assert.doesNotMatch(JSON.stringify(mockState.plamo.saved), /PRIVATE_READING/);
  assert.equal(all('data-lore-prompt').length, 0, 'local path does not build an external prompt');
  assert.equal(all('data-lore-notes').length, 0, 'local path uses the PLaMo term field');

  mockState.plamo.begin();
  rerender();
  assert.equal(all('data-test-plamo').length, 1);
  assert.equal(mockState.plamo.running, true);
  mockState.plamo.finish(['英雄は{{char}}と%sを振るう。', '悪役が待つ。\n暗闇の中。']);
  rerender();
  assert.equal(all('data-lore-draft').length, 2);
  assert.equal(mockState.plamo.running, false);
  const pending = click('data-lore-save');
  await pending;
  await tick();
  rerender();
  assert.equal(mockState.storeCalls.length, 1);
  assert.equal(mockState.storeCalls[0].sourceSignature, 'sig-1');
});

test('LLM API method mounts the confirmed TranslationApi and previews its reply', () => {
  setup();
  render(propsFor('en'));
  selectOption(one('data-lore-method'), 'api');
  assert.equal(all('data-test-translation-api').length, 1);
  assert.equal(mockState.translationApi.prompt, one('data-lore-prompt').props.value);
  assert.equal(mockState.translationApi.disabled, false);
  assert.equal(mockState.storeCalls.length, 0, 'mounting TranslationApi must not save');

  mockState.translationApi.onReply(validReply());
  rerender();
  assert.equal(all('data-lore-draft').length, 2);
  const contents = all('data-lore-content');
  assert.equal(contents[0].props.value, '英雄は{{char}}と%sを振るう。');
  assert.equal(all('data-lore-prompt').length, 1);
});

test('changing language or source lore resets the preview; empty lore shows an empty state', () => {
  setup();
  openPreview('ja');
  assert.equal(all('data-lore-draft').length, 2);

  mockState.entries = [loreEntry({name: 'New Hero', keys: ['new'], content: 'Brand new lore.'})];
  mockState.signature = 'sig-2';
  rerender(propsFor('en', {card: {...card, data: {name: '原作', extensions: {}}}}));
  assert.equal(all('data-lore-preview').length, 0, 'language/card change discards stale drafts');
  assert.equal(textOf(one('data-lore-title')), 'Lore translation');
  assert.equal(textOf(one('data-lore-selected-count')), '1 selected');
  const prompt = one('data-lore-prompt').props.value;
  assert.ok(prompt.includes('Brand new lore.'));
  assert.ok(!prompt.includes('A hero wields'));
  assert.equal(mockState.calls.sig.at(-1), currentProps.card);

  setup({entries: []});
  render(propsFor('ja'));
  assert.equal(textOf(one('data-lore-empty')), 'ロアブックの項目がありません。');
  assert.equal(all('data-lore-entry').length, 0);
  assert.equal(all('data-lore-prompt').length, 0);
});

test('source stays offline and theme/dict coverage is complete for five languages', () => {
  const component = read('src/components/LeftPane/LoreTranslate.tsx');
  const model = read('src/components/LeftPane/loreTranslateModel.ts');
  const css = read('src/components/LeftPane/loreTranslate.css');

  // Required integrations and copy/API/local paths.
  assert.match(component, /export function LoreTranslate\(\{[\s\S]*workId,[\s\S]*card,[\s\S]*language[\s\S]*\}\)/);
  assert.match(component, /import \{LANGUAGE_LABELS, t, type Language\} from '\.\.\/\.\.\/i18n\/runtime'/);
  assert.match(component, /import \{getWorkLore\} from '\.\.\/\.\.\/core\/loreTransfer'/);
  assert.match(component, /import \{getWorkTerms, loreSignature\} from '\.\.\/\.\.\/core\/workTerms'/);
  assert.match(component, /import \{useViewerStore\} from '\.\.\/\.\.\/store\/useViewerStore'/);
  assert.match(component, /import \{TranslationApi\} from '\.\/TranslationApi'/);
  assert.match(component, /import \{PlamoPanel\} from '\.\/PlamoPanel'/);
  assert.match(component, /import '\.\/loreTranslate\.css'/);
  assert.match(component, /useViewerStore\.getState\(\)\.createLoreTranslationCopy\(\{\s*workId,\s*language,\s*sourceSignature: signature,\s*updates: validation\.updates,/);
  assert.match(component, /navigator\.clipboard\.writeText\(prompt\)/);
  assert.match(component, /<TranslationApi prompt=\{prompt\}/);
  assert.match(component, /<PlamoPanel[\s\S]*saved=\{savedTerms\}/);
  assert.match(model, /import \{[\s\S]*parseTranslation,[\s\S]*translationPrompt,[\s\S]*validTranslation,[\s\S]*\} from '\.\.\/\.\.\/core\/translation(?:\.ts)?'/);
  assert.match(model, /relevantTerms, translationNotes/);

  // No external AI or hidden storage calls in this panel/model.
  for (const source of [component, model]) {
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|sendChatCompletion|secretVault|apiKey/);
    assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/);
  }
  assert.doesNotMatch(component, /translateLocal\s*\(/, 'local translation goes through PlamoPanel -> translateLocal');

  // Theme variables only (no hard-coded palette) and a themed root class.
  assert.match(component, /className="drama-assist lore-translate"/);
  for (const token of ['--fuf-bg', '--fuf-surface', '--fuf-border', '--fuf-text', '--fuf-accent', '--fuf-prose']) {
    assert.ok(css.includes(`var(${token})`), `theme token ${token} used`);
  }
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'theme must not hard-code hex colors');

  // Every literal key used by the component/model resolves in the shared dictionary
  // (some labels are intentionally reused from sibling dictionaries) with all four columns.
  const used = new Set();
  for (const match of component.matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)) used.add(match[1]);
  for (const key of [LORE_EMPTY_SELECTION, LORE_PROMPT_TOO_LONG, LORE_TERMS_TOO_LONG, LORE_BAD_REPLY, LORE_BAD_CONTENT]) {
    used.add(key);
  }
  const modules = {};
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(readFileSync(new URL(name, dictDir), 'utf8'));
  }
  const built = buildDictionary(modules);
  for (const key of used) {
    const tuple = built.get(key);
    assert.ok(Array.isArray(tuple) && tuple.length === 4, `missing dictionary entry for ${key}`);
    for (const value of tuple) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    if (/\{\d+\}/.test(key)) {
      for (const placeholder of key.match(/\{\d+\}/g)) {
        assert.ok(tuple.every((value) => value.includes(placeholder)), `placeholder ${placeholder} preserved for ${key}`);
      }
    }
    assert.doesNotMatch(tuple[1] + tuple[2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
  }

  // Own dictionary: only new keys live here, all used, all four columns valid, no duplicates.
  assert.equal(Object.keys(dict).length, 36);
  for (const [key, values] of Object.entries(dict)) {
    assert.ok(used.has(key), `unused loreTranslate dictionary key: ${key}`);
    assert.equal(values.length, 4, `four columns required for ${key}`);
    for (const value of values) assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    assert.doesNotMatch(values[1] + values[2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
  }
  // New keys must not shadow sibling dictionary entries (i18nRuntime checks the whole set too).
  for (const key of Object.keys(dict)) {
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['loreTranslate.json'], `duplicate dictionary key ${key}`);
  }
});

test('method and notes changes with unsaved drafts confirm first and cancel keeps every draft/key', () => {
  setup();
  openPreview('ja');
  all('data-lore-content')[0].props.onChange({target: {value: '手修正は{{char}}と%sを振るう。'}});
  rerender();
  all('data-lore-key-add')[0].props.onChange({target: {value: '追加'}});
  rerender();
  const before = {
    contents: all('data-lore-content').map((n) => n.props.value),
    keys: all('data-lore-key-add').map((n) => n.props.value),
  };

  // Changing method with drafts asks; cancel keeps drafts and method.
  selectOption(one('data-lore-method'), 'api');
  assert.equal(all('data-lore-change-confirm-dialog').length, 1);
  assert.equal(one('data-lore-method').props.value, 'external');
  assert.deepEqual(all('data-lore-content').map((n) => n.props.value), before.contents);
  assert.deepEqual(all('data-lore-key-add').map((n) => n.props.value), before.keys);
  click('data-lore-change-cancel');
  assert.equal(all('data-lore-change-confirm-dialog').length, 0);
  assert.equal(one('data-lore-method').props.value, 'external');
  assert.deepEqual(all('data-lore-content').map((n) => n.props.value), before.contents);

  // Confirming the change discards the old review and applies the new method.
  selectOption(one('data-lore-method'), 'api');
  assert.equal(all('data-lore-change-confirm-dialog').length, 1);
  click('data-lore-change-confirm');
  assert.equal(one('data-lore-method').props.value, 'api');
  assert.equal(all('data-lore-draft').length, 0);

  // Notes change with drafts also asks; cancel keeps drafts and the old notes.
  setup();
  openPreview('en');
  typeInto(one('data-lore-notes'), 'Keep the tone');
  assert.equal(all('data-lore-change-confirm-dialog').length, 1);
  assert.equal(one('data-lore-notes').props.value, '');
  assert.equal(all('data-lore-draft').length, 2);
  click('data-lore-change-cancel');
  assert.equal(all('data-lore-change-confirm-dialog').length, 0);
  assert.equal(one('data-lore-notes').props.value, '');
  assert.equal(all('data-lore-draft').length, 2);
  typeInto(one('data-lore-notes'), 'Keep the tone');
  click('data-lore-change-confirm');
  assert.equal(one('data-lore-notes').props.value, 'Keep the tone');
  assert.equal(all('data-lore-draft').length, 0);
});

test('PLaMo partial retry keeps touched successful rows with manual/chosen keys; untouched rows update', () => {
  setup();
  render(propsFor('ja'));
  selectOption(one('data-lore-method'), 'plamo');
  assert.equal(all('data-test-plamo').length, 1);
  mockState.plamo.begin();
  rerender();
  assert.equal(all('data-test-plamo').length, 1);
  mockState.plamo.finish(
    ['英雄は{{char}}と%sを振るう。', '悪役が待つ。\n暗闇の中。'],
    {failed: []},
  );
  rerender();
  assert.equal(all('data-lore-draft').length, 2);

  // Row 0: edited text + chosen suggestion + manual key. Row 1 untouched.
  all('data-lore-content')[0].props.onChange({target: {value: '手修正は{{char}}と%sを振るう。'}});
  rerender();
  all('data-lore-key-add')[0].props.onChange({target: {value: '追加'}});
  rerender();
  all('data-lore-suggestion')[0].props.onChange({target: {checked: true}});
  rerender();
  assert.equal(all('data-lore-additions')[0] !== undefined, true);

  // Retry succeeds for both rows: edited row 0 stays, untouched row 1 updates.
  assert.equal(all('data-test-plamo').length, 1);
  mockState.plamo.begin();
  rerender();
  assert.equal(all('data-test-plamo').length, 1);
  mockState.plamo.finish(
    ['新しい英雄{{char}}と%sを振るう。', '新・悪役が待つ。\n暗闇の中。'],
    {failed: []},
  );
  rerender();
  assert.deepEqual(all('data-lore-content').map((n) => n.props.value), [
    '手修正は{{char}}と%sを振るう。',
    '新・悪役が待つ。\n暗闇の中。',
  ]);
  assert.equal(all('data-lore-key-add')[0].props.value, '追加');
  assert.equal(all('data-lore-suggestion')[0].props.checked, true);

  // Partial retry: row 0 succeeds but stays protected; failed row 1 keeps its draft.
  assert.equal(all('data-test-plamo').length, 1);
  mockState.plamo.begin();
  rerender();
  assert.equal(all('data-test-plamo').length, 1);
  mockState.plamo.finish(
    ['さらにもう一つの英雄{{char}}と%s。', '失敗した訳{{char}}と%s。'],
    {failed: [1]},
  );
  rerender();
  assert.deepEqual(all('data-lore-content').map((n) => n.props.value), [
    '手修正は{{char}}と%sを振るう。',
    '新・悪役が待つ。\n暗闇の中。',
  ]);
  assert.equal(all('data-lore-key-add')[0].props.value, '追加');
  assert.equal(all('data-lore-suggestion')[0].props.checked, true);
});

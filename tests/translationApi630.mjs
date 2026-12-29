import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {buildDictionary} from '../src/i18n/runtime.ts';
import {extractSseDelta, sendChatCompletion} from '../src/core/llmClient.ts';
import {defaultLlmConfig} from '../src/core/llmConfig.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------------------
// Tiny hook runtime (same approach as the drama API tests). Every external
// module is mocked: no network, no storage, no real API key.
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
  jsx(type, props) { return {type, props: props ?? {}}; },
  jsxs(type, props) { return {type, props: props ?? {}}; },
};

const mockState = {
  config: null,
  secret: '',
  vaultEncrypted: false,
  vaultUnlocked: true,
  calls: [],
  reply: () => Promise.resolve({text: ''}),
};

globalThis.__translationApiTest = {
  react: reactMock,
  jsx: jsxRuntimeMock,
  loadLlmConfig: () => mockState.config,
  sendChatCompletion: (args) => {
    mockState.calls.push(args);
    return mockState.reply(args);
  },
  getSecret: (...args) => {
    mockState.secretCalls = (mockState.secretCalls ?? 0) + 1;
    mockState.lastSecretArgs = args;
    return mockState.secret;
  },
  normalizeOrigin: (url) => {
    try {
      const o = new URL(String(url).trim()).origin;
      return o === 'null' ? '' : o;
    } catch {
      return '';
    }
  },
  hasEncryptedVault: () => mockState.vaultEncrypted,
  isVaultUnlocked: () => mockState.vaultUnlocked,
  t: (key) => key,
  useLanguage: () => 'ja',
};

const MOCK_SOURCES = {
  react: `
    const m = globalThis.__translationApiTest.react;
    export const useState = m.useState;
    export const useRef = m.useRef;
    export const useEffect = m.useEffect;
    export default {useState, useRef, useEffect};
  `,
  'react/jsx-runtime': `
    const m = globalThis.__translationApiTest.jsx;
    export const Fragment = m.Fragment;
    export const jsx = m.jsx;
    export const jsxs = m.jsxs;
    export const jsxDEV = m.jsx;
  `,
  llmConfig: `
    export function loadLlmConfig(){ return globalThis.__translationApiTest.loadLlmConfig(); }
    export function currentLlmConfig(){ return globalThis.__translationApiTest.loadLlmConfig(); }
  `,
  llmClient: `
    export function sendChatCompletion(args){ return globalThis.__translationApiTest.sendChatCompletion(args); }
  `,
  secretVault: `
    export const getSecret = (...a) => globalThis.__translationApiTest.getSecret(...a);
    export const normalizeOrigin = (...a) => globalThis.__translationApiTest.normalizeOrigin(...a);
    export const hasEncryptedVault = (...a) => globalThis.__translationApiTest.hasEncryptedVault(...a);
    export const isVaultUnlocked = (...a) => globalThis.__translationApiTest.isVaultUnlocked(...a);
  `,
  i18n: `
    export const t = (...a) => globalThis.__translationApiTest.t(...a);
    export const useLanguage = (...a) => globalThis.__translationApiTest.useLanguage(...a);
  `,
  css: `export default {};`,
};

async function bundleComponent(relPath, exportName, testKey) {
  const result = await build({
    entryPoints: [new URL(`../${relPath}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    loader: {'.tsx': 'tsx'},
    plugins: [{
      name: 'api-mocks',
      setup(b) {
        const virtual = (path, namespace) => ({path, namespace});
        b.onResolve({filter: /^react$/}, () => virtual('react', 'mock'));
        b.onResolve({filter: /^react\/jsx-runtime$/}, () => virtual('react/jsx-runtime', 'mock'));
        b.onResolve({filter: /^\.\.\/\.\.\/core\/llmConfig$/}, () => virtual('llmConfig', 'mock'));
        b.onResolve({filter: /^\.\.\/\.\.\/core\/llmClient$/}, () => virtual('llmClient', 'mock'));
        b.onResolve({filter: /^\.\.\/\.\.\/core\/secretVault$/}, () => virtual('secretVault', 'mock'));
        b.onResolve({filter: /^\.\.\/\.\.\/i18n\/runtime$/}, () => virtual('i18n', 'mock'));
        b.onResolve({filter: /\.css$/}, () => virtual('css', 'mock'));
        b.onLoad({filter: /.*/, namespace: 'mock'}, (args) => ({contents: MOCK_SOURCES[args.path], loader: 'js'}));
      },
    }],
  });
  const code = result.outputFiles[0].text;
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${testKey}`);
  return mod[exportName];
}

Component = await bundleComponent('src/components/LeftPane/TranslationApi.tsx', 'TranslationApi', 'translation');
const TranslationApiComponent = Component;
const DramaApi = await bundleComponent('src/components/LeftPane/DramaApi.tsx', 'DramaApi', 'drama');

function setComponent(next) {
  Component = next;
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

function render(props) {
  currentProps = props;
  let guard = 0;
  do {
    dirty = false;
    hookCursor = 0;
    tree = Component(currentProps);
    commitEffects();
    guard += 1;
  } while (dirty && guard < 20);
  return tree;
}

function rerender() {
  return render(currentProps);
}

function unmount() {
  for (const slot of slots) {
    if (slot && slot.__effect && typeof slot.cleanup === 'function') {
      const cleanup = slot.cleanup;
      slot.cleanup = undefined;
      cleanup();
    }
  }
}

function resetRenderer() {
  slots.length = 0;
  hookCursor = 0;
  dirty = false;
  pendingEffects = [];
  currentProps = null;
  tree = null;
}

function textOf(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node.type === fragment) return textOf(node.props.children);
  return node.props?.children != null ? textOf(node.props.children) : '';
}

function findAll(node, pred, out = []) {
  if (node == null || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, pred, out);
    return out;
  }
  if (pred(node)) out.push(node);
  const children = node.props?.children;
  if (children != null) {
    if (Array.isArray(children)) for (const child of children) findAll(child, pred, out);
    else findAll(children, pred, out);
  }
  return out;
}

const byAttr = (attr) => findAll(tree, (n) => n.props && Object.hasOwn(n.props, attr));
const one = (attr) => {
  const nodes = byAttr(attr);
  assert.equal(nodes.length, 1, `expected exactly one [${attr}] node, got ${nodes.length}`);
  return nodes[0];
};
const click = (attr) => {
  const node = one(attr);
  assert.ok(!node.props.disabled, `[${attr}] must be enabled`);
  node.props.onClick();
  rerender();
};

const tick = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

function basePreset(overrides = {}) {
  return {
    id: 'preset-1',
    name: 'Saved Preset',
    baseUrl: 'https://api.example.test/v1?api_key=QUERY_SECRET#frag',
    model: 'model-alpha',
    temperature: 0.7,
    maxTokens: 512,
    stream: true,
    systemPrompt: 'SYSTEM PROMPT MUST NOT BE SENT',
    customPrompts: [{id: 's1', label: 'slot', role: 'system', content: 'CUSTOM PROMPT MUST NOT BE SENT', enabled: true, position: 'after_system'}],
    phiPrompt: 'PHI MUST NOT BE SENT',
    ...overrides,
  };
}

function setup(config = {activePresetId: 'preset-1', presets: [basePreset()]}, extra = {}) {
  resetRenderer();
  mockState.config = config;
  mockState.calls = [];
  mockState.secret = '«redacted:sk-…»';
  mockState.vaultEncrypted = false;
  mockState.vaultUnlocked = true;
  mockState.reply = () => Promise.resolve({text: ''});
  mockState.secretCalls = 0;
  Object.assign(mockState, extra);
  return mockState.config;
}

const text = () => textOf(tree);

test('TranslationApi renders translation-specific UI without drama strings and without network', () => {
  setComponent(Component);
  setup();
  render({prompt: 'hello text', onReply: () => {}, disabled: false});
  const rendered = text();
  assert.ok(byAttr('data-translation-api').length === 1);
  assert.ok(byAttr('data-drama-api').length === 0, 'translation must not use drama attributes');
  assert.equal(textOf(one('data-translation-api-endpoint')), 'https://api.example.test/v1/chat/completions');
  assert.equal(textOf(one('data-translation-api-model')), 'model-alpha');
  assert.match(rendered, /翻訳/);
  assert.doesNotMatch(rendered, /ドラマ|drama/i, 'translation UI strings must not be drama specific');
  for (const leaked of ['QUERY_SECRET', '«redacted:sk-…»', 'SYSTEM PROMPT MUST NOT BE SENT', 'PHI MUST NOT BE SENT']) {
    assert.ok(!rendered.includes(leaked), `must not render ${leaked}`);
  }
  assert.equal(mockState.calls.length, 0, 'render must not call the LLM client');
  assert.equal(mockState.secretCalls ?? 0, 0, 'secret is only read after explicit confirmation');
});

test('TranslationApi confirms and sends only the translation prompt with the saved preset', async () => {
  setComponent(Component);
  setup();
  const replies = [];
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'translate this text', onReply: (r) => replies.push(r), disabled: false});
  click('data-translation-api-send');
  assert.equal(mockState.calls.length, 0, 'first click is only a confirmation step');
  assert.ok(byAttr('data-translation-api-confirm').length === 1);
  assert.equal(mockState.calls.length, 0);
  click('data-translation-api-confirm-send');
  assert.equal(mockState.calls.length, 1);
  const call = mockState.calls[0];
  assert.equal(call.preset.id, 'preset-1');
  assert.deepEqual(call.messages, [{role: 'user', content: 'translate this text'}]);
  assert.equal(call.apiKey, '«redacted:sk-…»');
  assert.equal(call.signal.aborted, false);
  assert.equal(mockState.lastSecretArgs[1], 'https://api.example.test');
  d.resolve({text: 'translated text'});
  await tick();
  rerender();
  assert.deepEqual(replies, ['translated text']);
  assert.equal(one('data-translation-api-notice').props['data-translation-api-notice'], 'done');
  assert.match(textOf(one('data-translation-api-notice')), /翻訳/);
});

test('TranslationApi abort, prompt change, and unmount cancel and ignore late replies', async () => {
  setComponent(Component);
  setup();
  const replies = [];
  const d1 = deferred();
  mockState.reply = () => d1.promise;
  render({prompt: 'p1', onReply: (r) => replies.push(r), disabled: false});
  click('data-translation-api-send');
  click('data-translation-api-confirm-send');
  const first = mockState.calls[0];
  click('data-translation-api-abort');
  assert.equal(first.signal.aborted, true);
  assert.equal(one('data-translation-api-notice').props['data-translation-api-notice'], 'aborted');
  d1.resolve({text: 'stale'});
  await tick();
  rerender();
  assert.deepEqual(replies, []);

  const d2 = deferred();
  mockState.reply = () => d2.promise;
  render({prompt: 'p2', onReply: (r) => replies.push(r), disabled: false});
  click('data-translation-api-send');
  click('data-translation-api-confirm-send');
  const second = mockState.calls[1];
  render({prompt: 'p3', onReply: (r) => replies.push(r), disabled: false});
  assert.equal(second.signal.aborted, true);
  assert.equal(byAttr('data-translation-api-abort').length, 0);
  assert.match(textOf(one('data-translation-api-notice')), /テキストが変更/);

  const d3 = deferred();
  mockState.reply = () => d3.promise;
  render({prompt: 'p4', onReply: (r) => replies.push(r), disabled: false});
  click('data-translation-api-send');
  click('data-translation-api-confirm-send');
  const third = mockState.calls[2];
  unmount();
  assert.equal(third.signal.aborted, true);
  d3.resolve({text: 'late'});
  await tick();
  assert.deepEqual(replies, []);
});

test('TranslationApi errors are redacted', async () => {
  setComponent(Component);
  setup();
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'p', onReply: () => {}, disabled: false});
  click('data-translation-api-send');
  click('data-translation-api-confirm-send');
  d.reject(new Error('failed with «redacted:sk-…» and Bearer topsecret123'));
  await tick();
  rerender();
  const notice = one('data-translation-api-notice');
  assert.equal(notice.props['data-translation-api-notice'], 'error');
  const shown = textOf(notice);
  for (const secret of ['«redacted:sk-…»', 'topsecret123']) {
    assert.ok(!shown.includes(secret), `error must redact ${secret}`);
  }
  assert.match(shown, /\[REDACTED\]/);
});

for (const [name, attrPrefix, pickComponent] of [
  ['TranslationApi', 'translation', () => TranslationApiComponent],
  ['DramaApi', 'drama', () => DramaApi],
]) {
  test(`${name} shows a specific localized truncation error for finish_reason=length results`, async () => {
    setComponent(pickComponent());
    setup();
    const replies = [];
    const d = deferred();
    mockState.reply = () => d.promise;
    render({prompt: 'p', onReply: (r) => replies.push(r), disabled: false});
    click(`data-${attrPrefix}-api-send`);
    click(`data-${attrPrefix}-api-confirm-send`);
    d.resolve({text: 'partial output', truncated: true, finishReason: 'length'});
    await tick();
    rerender();
    assert.deepEqual(replies, [], 'truncated output must not be passed to onReply');
    const notice = one(`data-${attrPrefix}-api-notice`);
    assert.equal(notice.props[`data-${attrPrefix}-api-notice`], 'error');
    assert.equal(notice.props.role, 'alert');
    const shown = textOf(notice);
    assert.match(shown, /出力上限/);
    assert.match(shown, /途中で切れました/);
    if (name === 'TranslationApi') assert.match(shown, /翻訳/);
    if (name === 'DramaApi') assert.match(shown, /ドラマ/);
  });
}

test('llmClient detects finish_reason=length for non-streaming JSON', async () => {
  const basePreset = defaultLlmConfig().presets[0];
  const res = await sendChatCompletion({
    preset: {...basePreset, stream: false},
    apiKey: '',
    messages: [{role: 'user', content: 'hi'}],
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{message: {content: 'partial'}, finish_reason: 'length'}],
    }), {status: 200, headers: {'Content-Type': 'application/json'}}),
  });
  assert.equal(res.text, 'partial');
  assert.equal(res.truncated, true);
  assert.equal(res.finishReason, 'length');
});

test('llmClient detects finish_reason=length in streaming SSE and stops the reader', async () => {
  const basePreset = defaultLlmConfig().presets[0];
  const enc = new TextEncoder();
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"途中"}}]}\n\n'));
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n'));
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
    },
    cancel() {
      cancelled = true;
    },
  });
  const res = await sendChatCompletion({
    preset: {...basePreset, stream: true},
    apiKey: '',
    messages: [{role: 'user', content: 'hi'}],
    fetchImpl: async () => new Response(stream, {
      status: 200,
      headers: {'Content-Type': 'text/event-stream'},
    }),
  });
  assert.equal(res.text, '途中');
  assert.equal(res.truncated, true);
  assert.equal(res.finishReason, 'length');
  assert.equal(cancelled, true);
  const {truncated, finishReason} = extractSseDelta('data: {"choices":[{"delta":{},"finish_reason":"length"}]}');
  assert.equal(truncated, true);
  assert.equal(finishReason, 'length');
});

test('translationApi.json provides all languages and covers every t() key in TranslationApi.tsx', () => {
  const dict = JSON.parse(read('src/i18n/dict/translationApi.json'));
  const src = read('src/components/LeftPane/TranslationApi.tsx');
  const keys = new Set([...src.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1]));
  assert.ok(keys.size >= 10);
  for (const key of keys) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, `missing 4 translations for ${key}`);
    for (const value of dict[key]) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(dict[key][1] + dict[key][2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
    assert.doesNotMatch([key, ...dict[key]].join('\n'), /ドラマ|drama/i, `translation strings must not be drama specific (${key})`);
  }
  const built = buildDictionary({translationApi: dict});
  assert.equal(built.size, Object.keys(dict).length);
  for (const key of keys) assert.ok(built.has(key), `runtime dictionary missing ${key}`);
});

test('TranslationApi reuses DramaApi internals and keeps security invariants', () => {
  const src = read('src/components/LeftPane/TranslationApi.tsx');
  assert.match(src, /export function TranslationApi\(\{prompt,onReply,disabled\}:\{prompt:string;onReply:\(reply:string\)=>void;disabled:boolean\}\)/);
  assert.match(src, /from '\.\/DramaApi'/);
  assert.doesNotMatch(src, /console\.(log|info|warn|error|debug)/);
  assert.doesNotMatch(src, /localStorage|sessionStorage|document\.cookie|indexedDB/);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
  assert.doesNotMatch(src, /DramaApi\s+prompt=/);
  // Dictionary strings for both scopes are complete.
  const dramaDict = JSON.parse(read('src/i18n/dict/dramaApi.json'));
  const dramaSrc = read('src/components/LeftPane/DramaApi.tsx');
  for (const key of new Set([...dramaSrc.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1]))) {
    assert.ok(Array.isArray(dramaDict[key]) && dramaDict[key].length === 4, `missing drama translation for ${key}`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {buildDictionary} from '../src/i18n/runtime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------------------
// Tiny hook runtime so the component can be exercised in plain Node with
// esbuild. All external modules (LLM client/config, vault, i18n, React) are
// mocked. No network, browser storage, or real API key is ever touched.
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

globalThis.__dramaApiTest = {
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
    return mockState.getSecret ? mockState.getSecret(...args) : mockState.secret;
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
    const m = globalThis.__dramaApiTest.react;
    export const useState = m.useState;
    export const useRef = m.useRef;
    export const useEffect = m.useEffect;
    export default {useState, useRef, useEffect};
  `,
  'react/jsx-runtime': `
    const m = globalThis.__dramaApiTest.jsx;
    export const Fragment = m.Fragment;
    export const jsx = m.jsx;
    export const jsxs = m.jsxs;
    export const jsxDEV = m.jsx;
  `,
  llmConfig: `
    export function loadLlmConfig(){ return globalThis.__dramaApiTest.loadLlmConfig(); }
    export function currentLlmConfig(){ return globalThis.__dramaApiTest.loadLlmConfig(); }
  `,
  llmClient: `
    export function sendChatCompletion(args){ return globalThis.__dramaApiTest.sendChatCompletion(args); }
  `,
  secretVault: `
    export const getSecret = (...a) => globalThis.__dramaApiTest.getSecret(...a);
    export const normalizeOrigin = (...a) => globalThis.__dramaApiTest.normalizeOrigin(...a);
    export const hasEncryptedVault = (...a) => globalThis.__dramaApiTest.hasEncryptedVault(...a);
    export const isVaultUnlocked = (...a) => globalThis.__dramaApiTest.isVaultUnlocked(...a);
  `,
  i18n: `
    export const t = (...a) => globalThis.__dramaApiTest.t(...a);
    export const useLanguage = (...a) => globalThis.__dramaApiTest.useLanguage(...a);
  `,
  css: `export default {};`,
};

const result = await build({
  entryPoints: [new URL('../src/components/LeftPane/DramaApi.tsx', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  loader: {'.tsx': 'tsx'},
  plugins: [{
    name: 'drama-api-mocks',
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
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
Component = mod.DramaApi;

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
  mockState.secret = 'sk-supersecret-123456';
  mockState.vaultEncrypted = false;
  mockState.vaultUnlocked = true;
  mockState.reply = () => Promise.resolve({text: ''});
  mockState.secretCalls = 0;
  Object.assign(mockState, extra);
  return mockState.config;
}

function text() {
  return textOf(tree);
}

test('renders sanitized endpoint/model and cost warning without any network or secret exposure', () => {
  setup();
  render({prompt: 'hello prompt', onReply: () => {}, disabled: false});

  const rendered = text();
  const endpoint = one('data-drama-api-endpoint');
  assert.equal(textOf(endpoint), 'https://api.example.test/v1/chat/completions');
  assert.equal(textOf(one('data-drama-api-model')), 'model-alpha');
  assert.ok(byAttr('data-drama-api-cost-warning').length === 1);
  assert.match(rendered, /API/);
  assert.match(rendered, /利用料金/);
  for (const leaked of ['QUERY_SECRET', 'user:pass', 'frag', 'sk-supersecret-123456', 'SYSTEM PROMPT MUST NOT BE SENT', 'CUSTOM PROMPT', 'PHI MUST NOT BE SENT']) {
    assert.ok(!rendered.includes(leaked), `must not render ${leaked}`);
  }
  assert.equal(mockState.calls.length, 0, 'render must not call the LLM client');
  assert.equal(mockState.secretCalls ?? 0, 0, 'secret is only read after explicit confirmation');
});

test('prepare opens an explicit confirmation and confirm sends only the prompt with the saved preset', async () => {
  setup();
  const replies = [];
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'only this prompt', onReply: (r) => replies.push(r), disabled: false});

  assert.equal(mockState.calls.length, 0);
  click('data-drama-api-send');
  assert.equal(mockState.calls.length, 0, 'first click is only a confirmation step');
  assert.equal(byAttr('data-drama-api-confirm').length, 1);
  assert.equal(one('data-drama-api-confirm-endpoint').props.children, 'https://api.example.test/v1/chat/completions');
  assert.equal(textOf(one('data-drama-api-confirm-model')), 'model-alpha');
  assert.equal(textOf(one('data-drama-api-confirm-warning')), '送信すると API 利用料金が発生する場合があります。');

  click('data-drama-api-confirm-send');
  assert.equal(mockState.calls.length, 1);
  const call = mockState.calls[0];
  assert.equal(call.preset.id, 'preset-1');
  assert.equal(call.preset.model, 'model-alpha');
  assert.deepEqual(call.messages, [{role: 'user', content: 'only this prompt'}]);
  assert.equal(call.apiKey, 'sk-supersecret-123456');
  assert.ok(call.signal instanceof AbortSignal);
  assert.equal(call.signal.aborted, false);
  assert.equal(mockState.lastSecretArgs[0], 'preset-1');
  assert.equal(mockState.lastSecretArgs[1], 'https://api.example.test');
  assert.ok(byAttr('data-drama-api-abort').length === 1);
  assert.ok(!text().includes('sk-supersecret-123456'), 'secret must never be rendered');

  d.resolve({text: 'generated reply'});
  await tick();
  rerender();
  assert.deepEqual(replies, ['generated reply']);
  assert.equal(textOf(one('data-drama-api-notice')), '返信を受け取りました。');
  assert.equal(one('data-drama-api-notice').props['data-drama-api-notice'], 'done');
});

test('abort button cancels the in-flight signal and ignores late replies', async () => {
  setup();
  const replies = [];
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'p', onReply: (r) => replies.push(r), disabled: false});
  click('data-drama-api-send');
  click('data-drama-api-confirm-send');
  const call = mockState.calls[0];

  click('data-drama-api-abort');
  assert.equal(call.signal.aborted, true);
  assert.equal(textOf(one('data-drama-api-notice')), '送信を中止しました。');
  assert.equal(one('data-drama-api-notice').props['data-drama-api-notice'], 'aborted');

  d.resolve({text: 'stale reply'});
  await tick();
  rerender();
  assert.deepEqual(replies, []);
  assert.equal(mockState.calls.length, 1);
});

test('changing the prompt aborts in-flight work, clears confirmation, and rejects stale replies/errors', async () => {
  setup();
  const replies = [];
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'first prompt', onReply: (r) => replies.push(r), disabled: false});
  click('data-drama-api-send');
  assert.equal(byAttr('data-drama-api-confirm').length, 1);
  render({prompt: 'changed before confirm', onReply: (r) => replies.push(r), disabled: false});
  assert.equal(byAttr('data-drama-api-confirm').length, 0, 'prompt change invalidates confirmation');
  assert.equal(mockState.calls.length, 0);

  click('data-drama-api-send');
  click('data-drama-api-confirm-send');
  const call = mockState.calls[0];
  assert.equal(call.messages[0].content, 'changed before confirm');
  render({prompt: 'changed while sending', onReply: (r) => replies.push(r), disabled: false});
  assert.equal(call.signal.aborted, true);
  assert.equal(byAttr('data-drama-api-abort').length, 0);
  assert.equal(textOf(one('data-drama-api-notice')), 'プロンプトが変更されたため送信を中止しました。');

  d.resolve({text: 'stale reply after prompt change'});
  await tick();
  rerender();
  assert.deepEqual(replies, [], 'stale reply must not reach onReply');
});

test('unmount aborts the in-flight request and suppresses late callbacks', async () => {
  setup();
  const replies = [];
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'p', onReply: (r) => replies.push(r), disabled: false});
  click('data-drama-api-send');
  click('data-drama-api-confirm-send');
  const call = mockState.calls[0];
  unmount();
  assert.equal(call.signal.aborted, true);
  d.resolve({text: 'late'});
  await tick();
  assert.deepEqual(replies, []);
});

test('errors are redacted and never displayed with the API key or bearer tokens', async () => {
  setup();
  const d = deferred();
  mockState.reply = () => d.promise;
  render({prompt: 'p', onReply: () => {}, disabled: false});
  click('data-drama-api-send');
  click('data-drama-api-confirm-send');
  d.reject(new Error('failed with sk-supersecret-123456 and Bearer topsecret123 and ?api_key=QUERY_SECRET'));
  await tick();
  rerender();
  const notice = one('data-drama-api-notice');
  assert.equal(notice.props['data-drama-api-notice'], 'error');
  assert.equal(notice.props.role, 'alert');
  const shown = textOf(notice);
  for (const secret of ['sk-supersecret-123456', 'topsecret123', 'QUERY_SECRET']) {
    assert.ok(!shown.includes(secret), `error must redact ${secret}`);
  }
  assert.match(shown, /\[REDACTED\]/);
});

test('disabled, blank prompt, missing preset, invalid endpoint, and locked vault block sending', () => {
  setup();
  render({prompt: '   ', onReply: () => {}, disabled: false});
  assert.equal(one('data-drama-api-send').props.disabled, true);
  render({prompt: 'ok', onReply: () => {}, disabled: true});
  assert.equal(one('data-drama-api-send').props.disabled, true);
  assert.equal(mockState.calls.length, 0);

  setup({activePresetId: 'none', presets: []});
  render({prompt: 'ok', onReply: () => {}, disabled: false});
  assert.equal(byAttr('data-drama-api-no-preset').length, 1);
  assert.equal(one('data-drama-api-send').props.disabled, true);

  setup({activePresetId: 'preset-1', presets: [basePreset({baseUrl: 'https://user:pass@bad.example/v1'})]});
  render({prompt: 'ok', onReply: () => {}, disabled: false});
  assert.equal(byAttr('data-drama-api-invalid-endpoint').length, 1);
  assert.equal(one('data-drama-api-send').props.disabled, true);
  assert.ok(!text().includes('bad.example'));

  setup({activePresetId: 'preset-1', presets: [basePreset({baseUrl: 'https://api.example.test/v1'})]}, {vaultEncrypted: true, vaultUnlocked: false});
  render({prompt: 'ok', onReply: () => {}, disabled: false});
  click('data-drama-api-send');
  assert.equal(byAttr('data-drama-api-confirm').length, 0);
  assert.match(textOf(one('data-drama-api-notice')), /ロック/);
  assert.equal(mockState.calls.length, 0);
});

test('localized dictionary provides all five languages and covers every t() key in DramaApi.tsx', () => {
  const dict = JSON.parse(read('src/i18n/dict/dramaApi.json'));
  const src = read('src/components/LeftPane/DramaApi.tsx');
  const keys = new Set([...src.matchAll(/\bt\('([^']+)'\)/g)].map((m) => m[1]));
  assert.ok(keys.size >= 10);
  for (const key of keys) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, `missing 4 translations for ${key}`);
    for (const value of dict[key]) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(dict[key][1] + dict[key][2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
  }
  const built = buildDictionary({dramaApi: dict});
  assert.equal(built.size, Object.keys(dict).length);
  for (const key of keys) assert.ok(built.has(key), `runtime dictionary missing ${key}`);
  for (const value of Object.values(dict)) assert.equal(new Set(value.map((s) => s.trim())).size >= 1, true);
});

test('source keeps security invariants: no logging/storage, no history/system prompts, cancel before send', () => {
  const src = read('src/components/LeftPane/DramaApi.tsx');
  assert.match(src, /export function DramaApi\(\{prompt,onReply,disabled\}:\{prompt:string;onReply:\(reply:string\)=>void;disabled:boolean\}\)/);
  assert.doesNotMatch(src, /console\.(log|info|warn|error|debug)/);
  assert.doesNotMatch(src, /localStorage|sessionStorage|document\.cookie|indexedDB/);
  assert.doesNotMatch(src, /buildOpenAiMessages|systemPrompt\s*:|customPrompts\s*:|phiPrompt\s*:|history\s*:/);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
  assert.match(src, /messages:\s*\[\{\s*role:\s*'user',\s*content:\s*sentPrompt\s*\}\]/);
  assert.match(src, /getSecret\(sentPreset\.id,\s*normalizeOrigin\(sentPreset\.baseUrl\)\)/);
  assert.match(src, /abortRef\.current\.abort\(\)/);
  assert.match(src, /promptRef\.current !== sentPrompt/);
  assert.match(src, /seq !== requestSeqRef\.current/);
});

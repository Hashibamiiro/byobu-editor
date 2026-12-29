// Browser QA for r4 NAI/ImageGen regressions (synthetic fixtures only).
// Covers: 0-character NAI PNG replace must not redirect a character edit to base;
// re-summarizing with reordered actors must keep actor UIDs and splice the right person.
// No real works, DB data, APIs or external network. Fixture: tests/browser/naiR4.json.
let db, useViewerStore, runtime;
let React = null, ReactDOM = null;
let root = null, host = null;
let fixture = null;
let realFetch = null;
let llmCalls = [];
const workId = 'work-nai-r4-synthetic';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const q = (sel, rootEl = document) => rootEl.querySelector(sel);
const qa = (sel, rootEl = document) => Array.from(rootEl.querySelectorAll(sel));

async function appImport(pathname) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try {
      const u = new URL(name);
      return u.origin === location.origin && u.pathname === pathname;
    } catch { return false; }
  });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  return new Function('spec', 'return import(spec)')(spec);
}

function moduleUrl(suffix) {
  const urls = performance.getEntriesByType('resource').map(e => e.name).filter(name => {
    try {
      const u = new URL(name);
      return u.origin === location.origin && u.pathname.endsWith(suffix);
    } catch { return false; }
  });
  return urls[0] || '';
}

async function ensureModules() {
  if (!db) db = (await appImport('/src/db/database.ts')).db;
  if (!useViewerStore) useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
  if (!runtime) runtime = await appImport('/src/i18n/runtime.ts');
  if (!React) {
    const reactUrl = moduleUrl('/node_modules/.vite/deps/react.js');
    const domUrl = moduleUrl('/node_modules/.vite/deps/react-dom_client.js');
    if (!reactUrl || !domUrl) throw Error('React module URLs missing');
    React = (await (new Function('u', 'return import(u)')(reactUrl))).default;
    const domMod = await (new Function('u', 'return import(u)')(domUrl));
    ReactDOM = domMod.default || domMod;
  }
  if (!fixture) {
    const res = await fetch('/tests/browser/naiR4.json', {cache: 'no-store'});
    fixture = await res.json();
  }
}

function collect() {
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${JSON.stringify(detail)}` : name);
  };
  return {checks, failed, notes, ok};
}

async function waitFor(fn, label, ms = 8000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const value = fn();
      if (value) return value;
    } catch { /* retry */ }
    await sleep(30);
  }
  throw Error('timeout: ' + label);
}

function click(el) {
  if (!el) throw Error('click: element missing');
  el.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
}

function selectValue(el, value) {
  if (!el) throw Error('selectValue: element missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

function makePng(comment) {
  const enc = new TextEncoder();
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const kb = enc.encode('Comment');
  const vb = enc.encode(JSON.stringify(comment));
  const data = new Uint8Array(kb.length + 1 + vb.length);
  data.set(kb, 0);
  data[kb.length] = 0;
  data.set(vb, kb.length + 1);
  const chunk = new Uint8Array(12 + data.length);
  new DataView(chunk.buffer).setUint32(0, data.length);
  chunk.set(enc.encode('tEXt'), 4);
  chunk.set(data, 8);
  const out = new Uint8Array(sig.length + chunk.length);
  out.set(sig, 0);
  out.set(chunk, sig.length);
  return out;
}

function installFetch() {
  if (!realFetch) realFetch = window.fetch.bind(window);
  llmCalls = [];
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input?.url ?? String(input));
    if (url.includes('/mock-llm/')) {
      llmCalls.push(url);
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{finish_reason: 'stop', message: {content: fixture.llmSummary}}],
      }), {status: 200, headers: {'Content-Type': 'application/json'}}));
    }
    return realFetch(input, init);
  };
}

function workFixture(cast) {
  return {
    id: workId,
    name: 'NAI R4 合成検証',
    fileName: 'NAI_R4_synthetic.charx',
    importedAt: 1,
    assetCount: 0,
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '合成作品',
        description: '',
        extensions: {
          byobu: {
            cast: JSON.parse(JSON.stringify(cast)),
            initialCast: ['a'],
            lines: JSON.parse(JSON.stringify(fixture.scriptLines)),
          },
        },
      },
    },
  };
}

async function resetApp(cast) {
  await ensureModules();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  try {
    localStorage.setItem('byobu:imagegen:config:v1', JSON.stringify(fixture.imageGenConfig));
  } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: workFixture(cast), activeSession: null, sessions: [],
    error: null, notice: null, cartridges: [], stagePosition: undefined, castTurn: undefined,
    nativeStage: null, localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1,
    canUndoStructure: false, canRedoStructure: false,
    llmConfig: JSON.parse(JSON.stringify(fixture.llmConfig)),
  });
  await sleep(80);
}

function cleanupMount() {
  try { if (root) root.unmount(); } catch { /* ignore */ }
  try { if (host) host.remove(); } catch { /* ignore */ }
  root = null;
  host = null;
}

async function mountModal() {
  cleanupMount();
  await ensureModules();
  runtime.setLanguage('ja', {persist: false});
  host = document.createElement('div');
  host.id = 'nai-r4-modal-host';
  document.body.appendChild(host);
  const mod = await appImport('/src/components/ImageGenModal.tsx');
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(mod.ImageGenModal, {onClose: () => {}}));
  await waitFor(() => q('[data-image-gen-modal]', host), 'image gen modal');
  await waitFor(() => q('[data-nai-studio-panel]', host), 'NAI studio panel');
}

function openSplicePanel() {
  const toggle = q('[data-nai-appearance-splice] button[aria-expanded]', host);
  if (toggle.getAttribute('aria-expanded') !== 'true') {
    click(toggle);
  }
}

async function choosePng(comment, name) {
  const input = q('[data-nai-appearance-splice] input[type="file"]', host);
  if (!input) throw Error('PNG file input missing');
  const file = new File([makePng(comment)], name, {type: 'image/png'});
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
  await sleep(80);
  return input;
}

function spliceTargetSelect() {
  return qa('[data-nai-appearance-splice] select', host)
    .find(s => Array.from(s.options).some(o => o.value === 'base')) || null;
}

function targetValues(select) {
  return Array.from(select.options).map(o => o.value).filter(v => v.startsWith('char:'));
}

function cardPrompt(idx) {
  return q(`[data-nai-char-prompt="${idx}"]`, host)?.value ?? '';
}

const ALICE_PROMPT = 'girl, silver hair, blue eyes';
const BOB_PROMPT = 'boy, black hair, green eyes';
const ZERO_BASE = 'masterpiece, empty room, blue sky, night, rain';

async function testZeroCharacterImport(ok) {
  await resetApp(fixture.castOrderAB);
  await mountModal();
  openSplicePanel();
  await waitFor(() => q('[data-nai-png-mode="import"]', host), 'import tab');

  click(q('[data-nai-png-mode="import"]', host));
  await choosePng(fixture.pngComments.twoChars, 'two_chars.png');
  await waitFor(() => q('[data-nai-selective-import]', host), 'two-char import panel');
  await waitFor(() => q('[data-nai-selective-import]', host).textContent.includes('2人'), 'two-char count label');
  click(q('[data-nai-apply-selective-import]', host));
  await waitFor(() => qa('[data-nai-char-card]', host).length === 2, 'two character cards');
  ok('setup: 2-character PNG import creates two character cards',
    cardPrompt(0) === 'girl, silver hair, blue eyes' && cardPrompt(1) === 'boy, black hair, blue eyes',
    {c0: cardPrompt(0), c1: cardPrompt(1)});

  click(q('[data-nai-png-mode="splice"]', host));
  await waitFor(() => spliceTargetSelect(), 'splice target select after import');
  let target = spliceTargetSelect();
  const opts = targetValues(target);
  const chosen = opts[1];
  selectValue(target, chosen);
  await sleep(80);
  ok('setup: second character is selected as splice target', target.value === chosen, {chosen, values: opts});

  click(q('[data-nai-png-mode="import"]', host));
  await choosePng(fixture.pngComments.zeroChars, 'zero_chars.png');
  await waitFor(() => {
    const panel = q('[data-nai-selective-import]', host);
    return panel && panel.textContent.includes('0人');
  }, 'zero-character label');
  click(q('[data-nai-apply-selective-import]', host));
  await waitFor(() => qa('[data-nai-char-card]', host).length === 0, 'characters cleared by replace');
  const baseAfterImport = q('[data-nai-base-prompt]', host).value;
  ok('0-character replace applies the imported base prompt and clears character cards',
    baseAfterImport === ZERO_BASE, {baseAfterImport});

  click(q('[data-nai-png-mode="splice"]', host));
  await waitFor(() => spliceTargetSelect(), 'splice target select after zero import');
  target = spliceTargetSelect();
  ok('0-character replace does NOT switch splice target to base',
    target.value !== 'base', {selected: target.value});
  ok('0-character replace leaves the target cleared (identity guard), not base or a stale char',
    target.value === '', {selected: target.value, values: targetValues(target)});

  await choosePng(fixture.pngComments.oneChar, 'one_char.png');
  await waitFor(() => q('[data-nai-splice-auto]', host), 'splice action after source load');
  await waitFor(() => q('[data-nai-appearance-splice]', host).textContent.includes('silver hair'), 'source appearance extracted');
  click(q('[data-nai-splice-auto]', host));
  await sleep(150);
  const baseAfterSplice = q('[data-nai-base-prompt]', host).value;
  const err = q('[data-image-gen-modal] .llm-settings-error', host)?.textContent ?? '';
  ok('splice with cleared target refuses and does not edit the base prompt',
    baseAfterSplice === ZERO_BASE && err.includes('差し込み先のキャラクターが見つかりません'),
    {baseAfterSplice, err});
}

async function testResummarizeReorder(ok) {
  await resetApp(fixture.castOrderAB);
  await mountModal();
  await waitFor(() => q('[data-imggen-scene-llm]', host), 'scene LLM summarize button');

  click(q('[data-imggen-scene-llm]', host));
  await waitFor(() => qa('[data-nai-char-card]', host).length === 2, 'first summary creates 2 cards');
  await waitFor(() => cardPrompt(0) === ALICE_PROMPT && cardPrompt(1) === BOB_PROMPT, 'first summary order Alice, Bob');
  ok('first LLM summary populates character cards in cast order (Alice, Bob)',
    cardPrompt(0) === ALICE_PROMPT && cardPrompt(1) === BOB_PROMPT,
    {c0: cardPrompt(0), c1: cardPrompt(1)});

  openSplicePanel();
  await waitFor(() => spliceTargetSelect(), 'splice target select');
  let target = spliceTargetSelect();
  let values = targetValues(target);
  ok('auto scene character target IDs are unique', new Set(values).size === values.length, {values});
  const bobTarget = values[1];
  selectValue(target, bobTarget);
  await sleep(80);
  ok('Bob target selection is kept before reorder', target.value === bobTarget, {bobTarget, selected: target.value});

  // Change cast definition order and summarize again: slots become [Bob, Alice].
  useViewerStore.setState({activeCartridge: workFixture(fixture.castOrderBA)});
  await sleep(160);
  click(q('[data-imggen-scene-llm]', host));
  await waitFor(() => cardPrompt(0) === BOB_PROMPT && cardPrompt(1) === ALICE_PROMPT, 'reordered summary Bob, Alice');
  ok('re-summarize reorders character cards to the new actor order (Bob, Alice)',
    cardPrompt(0) === BOB_PROMPT && cardPrompt(1) === ALICE_PROMPT,
    {c0: cardPrompt(0), c1: cardPrompt(1)});

  target = spliceTargetSelect();
  values = targetValues(target);
  const bobStillExists = values.includes(bobTarget);
  ok('same actor target ID survives actor reorder (no UID loss)', bobStillExists && target.value === bobTarget,
    {bobTarget, values, selected: target.value});
  ok('no duplicate character target IDs after reorder', new Set(values).size === values.length, {values});

  if (bobStillExists && target.value === bobTarget) {
    await choosePng(fixture.pngComments.oneChar, 'one_char.png');
    await waitFor(() => q('[data-nai-splice-auto]', host), 'splice action after reorder');
    await waitFor(() => q('[data-nai-appearance-splice]', host).textContent.includes('silver hair'), 'source appearance after reorder');
    click(q('[data-nai-splice-auto]', host));
    await waitFor(() => cardPrompt(0) === 'silver hair, hat,', 'Bob card receives splice');
    ok('after reorder, splice lands on Bob (now first) and leaves Alice untouched',
      cardPrompt(0) === 'silver hair, hat,' && cardPrompt(1) === ALICE_PROMPT,
      {c0: cardPrompt(0), c1: cardPrompt(1)});
  } else {
    ok('after reorder, splice lands on Bob (now first) and leaves Alice untouched', false,
      'skipped because stable Bob target was lost');
  }
  ok('synthetic LLM endpoint was used with no external provider', llmCalls.length === 2 && llmCalls.every(u => u.includes('/mock-llm/')),
    {llmCalls});
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await ensureModules();
    installFetch();
    try {
      await testZeroCharacterImport(ok);
    } catch (e) {
      failed.push('0-character import scenario aborted: ' + (e?.message ?? String(e)));
    }
    notes.push('zero-character scenario finished');
    try {
      await testResummarizeReorder(ok);
    } catch (e) {
      failed.push('re-summarize reorder scenario aborted: ' + (e?.message ?? String(e)));
    }
  } finally {
    cleanupMount();
  }
  return {checks, failed, notes};
}

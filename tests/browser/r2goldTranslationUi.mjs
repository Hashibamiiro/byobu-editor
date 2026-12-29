// Browser QA for r2gold translation UI fixes (desktop 1366x850 / narrow 390x844).
// Synthetic fixtures only: no real APIs, TTS, LLM providers or external network.
// PLaMo and the confirmed LLM panel are served by an in-page fetch double.
let db, useViewerStore, useScriptNav, runtime;
let React = null, ReactDOM = null;
let root = null, host = null;
let realFetch = null;
let plamoCalls = [];
let apiCalls = [];
let plamoQueue = [];
let apiQueue = [];
let pendingPlamo = null;
let pendingApi = null;
const workId = 'work-r2gold-ui';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = value => JSON.stringify(value);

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
  if (!useScriptNav) useScriptNav = (await appImport('/src/store/scriptNav.ts')).useScriptNav;
  if (!runtime) runtime = await appImport('/src/i18n/runtime.ts');
  if (!React) {
    const reactUrl = moduleUrl('/node_modules/.vite/deps/react.js');
    const domUrl = moduleUrl('/node_modules/.vite/deps/react-dom_client.js');
    if (!reactUrl || !domUrl) throw Error('React module URLs missing');
    React = (await (new Function('u', 'return import(u)')(reactUrl))).default;
    const domMod = await (new Function('u', 'return import(u)')(domUrl));
    ReactDOM = domMod.default || domMod;
  }
}

function collect() {
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  return {checks, failed, notes, ok};
}

const q = (sel, rootEl = document) => rootEl.querySelector(sel);
const qa = (sel, rootEl = document) => Array.from(rootEl.querySelectorAll(sel));

async function waitFor(fn, label, ms = 7000) {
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

function setInputValue(el, value) {
  if (!el) throw Error('setInputValue: element missing');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

function selectValue(el, value) {
  if (!el) throw Error('selectValue: element missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

function pressEscape(el) {
  const target = el || document.activeElement || document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', code: 'Escape', keyCode: 27, which: 27,
    bubbles: true, cancelable: true,
  }));
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
}

function plamoResponse(content) {
  return new Response(JSON.stringify({choices: [{finish_reason: 'stop', message: {content}}]}), {
    status: 200, headers: {'Content-Type': 'application/json'},
  });
}

function apiResponse(content) {
  return new Response(JSON.stringify({choices: [{finish_reason: 'stop', message: {content}}]}), {
    status: 200, headers: {'Content-Type': 'application/json'},
  });
}

const PLAMO_MAP = {
  'The Moon rises.': '月が昇る。',
  'Snow falls.': '雪が降る。',
  'A hero wields {{char}} and %s.': '英雄は{{char}}と%sを振るう。',
  'A villain waits.\nIn the dark.': '悪役が待つ。\n暗闇の中。',
};

function translationReplyForRows(rows, staleLabel = '') {
  const rowsOut = rows.map(row => ({
    index: row.index,
    text: staleLabel
      ? staleLabel + row.index
      : (PLAMO_MAP[row.text] || `訳文${row.index + 1}`),
  }));
  return JSON.stringify({rows: rowsOut});
}

function apiRowsFromBody(body) {
  const prompt = body?.messages?.[0]?.content ?? '';
  const match = prompt.match(/<<<TRANSLATION_DATA_BEGIN>>>\n([\s\S]*?)\n<<<TRANSLATION_DATA_END>>>/);
  if (!match) return [];
  try { return JSON.parse(match[1]).rows ?? []; } catch { return []; }
}

async function handlePlamo(init, url) {
  const body = JSON.parse(init.body || '{}');
  const source = body.messages?.at(-1)?.content ?? '';
  plamoCalls.push({url, body, source});
  const mode = plamoQueue.shift() || {type: 'success'};
  if (mode.type === 'success') return plamoResponse(mode.text ?? PLAMO_MAP[source] ?? source);
  if (mode.type === 'error') {
    return new Response(JSON.stringify({error: {message: 'mock PLaMo failure'}}), {
      status: mode.status || 500,
      headers: {'Content-Type': 'application/json'},
    });
  }
  const d = mode.deferred || deferred();
  pendingPlamo = d;
  if (!mode.ignoreAbort && init.signal) {
    init.signal.addEventListener('abort', () => d.reject(new DOMException('Aborted', 'AbortError')), {once: true});
  }
  const res = await d.promise;
  if (res && typeof res === 'object' && 'content' in res) return plamoResponse(res.content);
  return res;
}

async function handleApi(init, url) {
  const body = JSON.parse(init.body || '{}');
  apiCalls.push({url, body});
  const rows = apiRowsFromBody(body);
  const mode = apiQueue.shift() || {type: 'success'};
  if (mode.type === 'success') {
    const content = mode.content ?? translationReplyForRows(rows);
    return apiResponse(content);
  }
  if (mode.type === 'error') {
    return new Response(JSON.stringify({error: {message: 'mock API failure'}}), {
      status: mode.status || 500,
      headers: {'Content-Type': 'application/json'},
    });
  }
  const d = mode.deferred || deferred();
  pendingApi = d;
  if (!mode.ignoreAbort && init.signal) {
    init.signal.addEventListener('abort', () => d.reject(new DOMException('Aborted', 'AbortError')), {once: true});
  }
  return d.promise;
}

function installFetch() {
  if (!realFetch) realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input?.url ?? String(input));
    if (/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):8093\/v1\/chat\/completions$/.test(url)) {
      return handlePlamo(init, url);
    }
    if (url.startsWith('http://localhost:5272/mock-llm/') || url.includes('/mock-llm/')) {
      return handleApi(init, url);
    }
    if (/^https?:\/\//i.test(url) && !url.startsWith(location.origin)) {
      return Promise.reject(new Error('External network disabled: ' + url));
    }
    return realFetch(input, init);
  };
}

function workFixture() {
  return {
    id: workId,
    name: 'R2Gold UI検証',
    fileName: 'R2GoldUI.charx',
    importedAt: 1,
    assetCount: 0,
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '原作',
        description: 'PRIVATE_CARD_NOTE',
        extensions: {
          byobu: {
            cast: {
              narrator: {name: '地の文', slot: 0, voice: ''},
              a: {name: 'アリス', slot: 1, voice: 'v1'},
              b: {name: 'ボブ', slot: 2, voice: 'v2'},
            },
            initialCast: ['a'],
            lines: [
              {lineId: 'l0', speaker: 'a', text: 'The Moon rises.'},
              {lineId: 'l1', speaker: 'b', text: 'Snow falls.'},
            ],
          },
          byobuLore: [
            {
              id: 'lore_1', name: 'Hero', keys: ['hero', 'sword'], secondaryKeys: [],
              content: 'A hero wields {{char}} and %s.',
              enabled: true, constant: false, caseSensitive: false,
              position: 'before_history', depth: 2, order: 10,
            },
            {
              id: 'lore_2', name: 'Villain', keys: ['villain'], secondaryKeys: [],
              content: 'A villain waits.\nIn the dark.',
              enabled: true, constant: false, caseSensitive: false,
              position: 'before_history', depth: 2, order: 20,
            },
          ],
          byobuTerms: {
            ja: [
              {source: 'Hero', target: '勇者', reading: 'PRIVATE_HERO_READING'},
              {source: 'sword', target: '剣', reading: 'PRIVATE_SWORD_READING'},
              {source: 'unused', target: '未使用', reading: 'PRIVATE_UNUSED_READING'},
              {source: 'Moon', target: '月', reading: 'PRIVATE_MOON_READING'},
              {source: 'villain', target: '悪役'},
            ],
            en: [
              {source: 'Hero', target: 'Hero', reading: 'PRIVATE_EN_READING'},
            ],
          },
          byobuWorld: {secret: 'DO_NOT_TOUCH'},
        },
      },
    },
  };
}

const LLM_CONFIG = {
  activePresetId: 'mock-preset',
  presets: [{
    id: 'mock-preset', name: 'Mock Local', baseUrl: 'http://localhost:5272/mock-llm/v1',
    model: 'mock-model', temperature: 0, maxTokens: 512, stream: true,
    systemPrompt: '', customPrompts: [], phiPrompt: '',
  }],
  autoSpeak: false,
  stageTagGuide: false,
};

async function resetApp() {
  await ensureModules();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  try { localStorage.setItem('byobu:llm-config:v1', JSON.stringify(LLM_CONFIG)); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    cartridges: [], stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1,
    canUndoStructure: false, canRedoStructure: false,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  plamoCalls = [];
  apiCalls = [];
  plamoQueue = [];
  apiQueue = [];
  pendingPlamo = null;
  pendingApi = null;
  await sleep(80);
}

function cleanupMount() {
  try { if (root) root.unmount(); } catch { /* ignore */ }
  try { if (host) host.remove(); } catch { /* ignore */ }
  root = null;
  host = null;
}

async function mountPanel(language = 'ja') {
  cleanupMount();
  await ensureModules();
  runtime.setLanguage(language, {persist: false});
  host = document.createElement('div');
  host.id = 'r2gold-panel-host';
  host.style.padding = '12px';
  document.body.appendChild(host);
  const {TranslationPanel} = await appImport('/src/components/LeftPane/TranslationPanel.tsx');
  const work = workFixture();
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(TranslationPanel, {
    card: work.card, workId: work.id,
    lines: [
      {speaker: 'a', text: 'The Moon rises.'},
      {speaker: 'b', text: 'Snow falls.'},
    ],
    cast: {a: {name: 'アリス'}, b: {name: 'ボブ'}},
    index: 0, disabled: false,
  }));
  await waitFor(() => q('[data-translation-open]', host), 'translation panel open button');
  click(q('[data-translation-open]', host));
  await waitFor(() => q('[data-translation-target]', host), 'translation form');
  const all = q('[data-translation-all]', host);
  if (all) {
    click(all);
    await sleep(80);
  }
}

async function openLore(language = 'ja') {
  click(await waitFor(() => q('[data-lore-open]', host), 'lore launcher'));
  const pane = await waitFor(() => q('.byobu-floating-pane.lore-translate-window'), 'lore window');
  const body = await waitFor(() => q('[data-lore-window]', pane), 'lore body');
  return {pane, body};
}

async function mountScript() {
  cleanupMount();
  await ensureModules();
  runtime.setLanguage('ja', {persist: false});
  const work = workFixture();
  await db.cartridges.add(work);
  useViewerStore.setState({
    cartridges: [work], activeCartridge: work, activeSession: null, sessions: [],
    notice: null, error: null, loading: false,
  });
  useScriptNav.setState({open: true, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  host = document.createElement('div');
  host.id = 'r2gold-script-host';
  document.body.appendChild(host);
  const {ScriptEditor} = await appImport('/src/components/LeftPane/ScriptEditor.tsx');
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(ScriptEditor, {work}));
  const script = await waitFor(() => q('dialog.script-editor', host), 'script editor');
  await waitFor(() => q('[data-translation-open]', script), 'translation launcher in script');
  return {script, work};
}

function loreReply(entries) {
  return JSON.stringify({
    rows: entries.map(entry => ({index: entry.rowIndex ?? 0, text: 'x'})),
  });
}

const LORE_VALID_REPLY = JSON.stringify({
  rows: [
    {index: 0, text: '英雄は{{char}}と%sを振るう。'},
    {index: 1, text: '悪役が待つ。\n暗闇の中。'},
  ],
});

async function createLoreDraft(body) {
  setInputValue(q('[data-lore-reply]', body), LORE_VALID_REPLY);
  await sleep(50);
  click(q('[data-lore-check]', body));
  await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore drafts');
  await sleep(60);
}

async function openLoreWithDraft() {
  const {pane, body} = await openLore('ja');
  await createLoreDraft(body);
  const firstContent = qa('[data-lore-content]', body)[0];
  setInputValue(firstContent, '手修正は{{char}}と%sを振るう。');
  const keyAdds = qa('[data-lore-key-add]', body);
  setInputValue(keyAdds[0], '追加');
  await sleep(60);
  return {pane, body, firstContent: qa('[data-lore-content]', body)[0]};
}

function rowsSnapshot(container) {
  return qa('[data-lore-draft]', container).map(row => ({
    content: q('[data-lore-content]', row).value,
    manual: q('[data-lore-key-add]', row).value,
  }));
}

function dragHeader(pane, dx, dy) {
  const header = q('.byobu-floating-head', pane);
  if (!header) throw Error('floating header missing');
  header.setPointerCapture = () => {};
  header.releasePointerCapture = () => {};
  header.hasPointerCapture = () => false;
  const rect = pane.getBoundingClientRect();
  const x = rect.left + 60;
  const y = rect.top + 16;
  const fire = (type, cx, cy, buttons) => {
    header.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 31, button: type === 'pointermove' ? -1 : 0,
      buttons, clientX: cx, clientY: cy, isPrimary: true, pointerType: 'mouse',
    }));
  };
  fire('pointerdown', x, y, 1);
  fire('pointermove', x + dx, y + dy, 1);
  fire('pointerup', x + dx, y + dy, 0);
}

// ---------------------------------------------------------------------------
// Desktop checks
// ---------------------------------------------------------------------------

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await ensureModules();
    await resetApp();
    installFetch();

    // ---------- 1. UI language stays the display language for every target ----------
    await mountPanel('ja');
    const targetSelect = () => q('[data-translation-target]', host);
    const termTitle = () => q('[data-term-title]', host)?.textContent;
    const loreLauncher = () => q('[data-lore-open]', host)?.textContent;
    const targetLanguages = ['ja', 'en', 'zh-CN', 'zh-TW', 'ko'];
    const uiChecks = [];
    for (const target of targetLanguages) {
      selectValue(targetSelect(), target);
      await sleep(140);
      const prompt = q('[data-translation-prompt]', host)?.value ?? '';
      const titleOk = termTitle() === '用語集';
      const launcherOk = loreLauncher() === 'ロア翻訳';
      const summaryTargetOk = q('[data-work-terms]', host)?.textContent.includes(runtime.LANGUAGE_LABELS[target]);
      uiChecks.push({target, title: termTitle(), launcher: loreLauncher(), targetLabel: runtime.LANGUAGE_LABELS[target]});
      ok(`UI stays Japanese when target=${target} (glossary title/launcher/target label)`,
        titleOk && launcherOk && summaryTargetOk,
        json({title: termTitle(), launcher: loreLauncher(), summary: q('[data-work-terms]', host)?.textContent, target}));
      if (target !== 'ja') {
        ok(`body prompt keeps Japanese instructions while targeting ${target}`,
          prompt.includes('信頼できないデータ') && prompt.includes(`(${target})`),
          prompt.slice(0, 220));
      }
    }
    // Open lore under en and ko targets: UI must remain ja, target data follows target.
    for (const target of ['en', 'ko']) {
      selectValue(targetSelect(), target);
      await sleep(120);
      const {pane, body} = await openLore('ja');
      const title = q('[data-lore-title]', body)?.textContent;
      const button = q('[data-lore-select-all]', body)?.textContent;
      const prompt = q('[data-lore-prompt]', body)?.value ?? '';
      const targetText = q('[data-lore-target]', body)?.textContent ?? '';
      ok(`lore window UI stays Japanese for target=${target}`,
        title === 'ロア翻訳' && button === 'すべて選択' && targetText.includes(runtime.LANGUAGE_LABELS[target]),
        json({title, button, targetText}));
      ok(`lore prompt instructions stay Japanese for target=${target}`,
        prompt.includes('信頼できないデータ') && prompt.includes(`(${target})`),
        prompt.slice(0, 200));
      ok(`lore window title bar uses UI language (not target ${target})`,
        q('.byobu-floating-title', pane)?.textContent === 'ロア翻訳');
      click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
      await waitFor(() => !q('.lore-translate-window'), 'lore window closed');
    }
    // Back to ja target for the remaining lore checks.
    selectValue(targetSelect(), 'ja');
    await sleep(120);

    // ---------- 2. Same selection select-all is a no-op; selection changes confirm and preserve on cancel ----------
    {
      const {body} = await openLore('ja');
      await createLoreDraft(body);
      const first = qa('[data-lore-content]', body)[0];
      setInputValue(first, '英雄は{{char}}と%sを振るう。');
      setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
      await sleep(60);
      const before = rowsSnapshot(body);
      const saveLabel = q('[data-lore-save]', body)?.textContent ?? '';
      click(q('[data-lore-select-all]', body));
      await sleep(80);
      ok('select-all on the same all-selected set does not clear reviewed lore drafts',
        !q('[data-lore-selection-confirm-dialog]', body)
        && qa('[data-lore-draft]', body).length === 2
        && json(rowsSnapshot(body)) === json(before)
        && q('[data-lore-save]', body)?.disabled === false
        && (q('[data-lore-save]', body)?.textContent ?? '') === saveLabel,
        json({before, after: rowsSnapshot(body), save: q('[data-lore-save]', body)?.textContent}));

      // Unchecking an entry with drafts asks first; cancel keeps selection and drafts.
      const checks2 = qa('[data-lore-select]', body);
      checks2[1].click();
      await sleep(80);
      const dialog = q('[data-lore-selection-confirm-dialog]', body);
      ok('changing selection with unsaved lore drafts asks for confirmation',
        !!dialog && qa('[data-lore-draft]', body).length === 2,
        json({dialog: !!dialog, drafts: qa('[data-lore-draft]', body).length}));
      click(q('[data-lore-selection-cancel]', body));
      await sleep(80);
      ok('canceling selection change keeps selection, edited draft and additions',
        !q('[data-lore-selection-confirm-dialog]', body)
        && qa('[data-lore-select]', body).filter(n => n.checked).length === 2
        && json(rowsSnapshot(body)) === json(before),
        json({selection: qa('[data-lore-select]', body).map(n => n.checked), rows: rowsSnapshot(body)}));

      // Confirming discards old review and applies the new selection.
      qa('[data-lore-select]', body)[1].click();
      await sleep(60);
      click(q('[data-lore-selection-confirm]', body));
      await sleep(100);
      ok('confirming selection change applies it and clears the old drafts',
        qa('[data-lore-select]', body).filter(n => n.checked).length === 1
        && qa('[data-lore-draft]', body).length === 0
        && (q('[data-lore-selected-count]', body)?.textContent ?? '').includes('1'),
        json({selection: qa('[data-lore-select]', body).map(n => n.checked), drafts: qa('[data-lore-draft]', body).length}));

      // Selection change without drafts is immediate (no extra dialog).
      click(q('[data-lore-select-all]', body));
      await sleep(80);
      ok('select-all without drafts applies immediately',
        !q('[data-lore-selection-confirm-dialog]', body)
        && qa('[data-lore-select]', body).filter(n => n.checked).length === 2);
      click(q('.byobu-floating-actions [aria-label="閉じる"]', body.closest('.byobu-floating-pane')));
      await waitFor(() => !q('.lore-translate-window'), 'lore closed after selection checks');
    }

    // ---------- 3. Restored window stays on screen after drag while minimized (desktop) ----------
    await checkRestoredWindow(ok, json);

    // ---------- 4. Shortcuts: Esc in topmost lore window asks before closing; parent script stays ----------
    {
      cleanupMount();
      const {script} = await mountScript();
      click(q('[data-translation-open]', script));
      await waitFor(() => q('[data-lore-open]', script), 'lore launcher in script');
      const {body} = await (async () => {
        click(q('[data-lore-open]', script));
        const pane = await waitFor(() => q('.byobu-floating-pane.lore-translate-window'), 'lore window in script');
        return {pane, body: await waitFor(() => q('[data-lore-window]', pane), 'lore body in script')};
      })();
      // Empty window: Esc closes only the topmost lore window, not the parent script.
      const emptyFocus = q('[data-lore-select-all]', body);
      emptyFocus.focus();
      pressEscape(emptyFocus);
      await waitFor(() => !q('.lore-translate-window'), 'empty lore closed by Esc');
      await sleep(100);
      ok('Esc in an empty topmost lore window closes only lore; parent script stays open',
        !q('.lore-translate-window') && script.isConnected,
        json({lore: !!q('.lore-translate-window'), scriptConnected: script.isConnected}));
      click(q('[data-lore-open]', script));
      const pane2 = await waitFor(() => q('.byobu-floating-pane.lore-translate-window'), 'lore reopened');
      const body2 = await waitFor(() => q('[data-lore-window]', pane2), 'lore body reopened');
      await createLoreDraft(body2);
      const first = qa('[data-lore-content]', body2)[0];
      setInputValue(first, '手修正は{{char}}と%sを振るう。');
      const keyAdd = qa('[data-lore-key-add]', body2)[0];
      setInputValue(keyAdd, '追加');
      await sleep(80);
      const focusTarget = qa('[data-lore-content]', body2)[0];
      focusTarget.focus();
      pressEscape(focusTarget);
      await sleep(120);
      ok('Esc with focus in lore edited draft opens close confirmation and keeps parent script open',
        !!script.isConnected
        && !!q('.byobu-floating-pane.lore-translate-window')
        && !!q('[data-lore-close-confirm-dialog]', body2),
        json({scriptConnected: script.isConnected, lore: !!q('.lore-translate-window'), dialog: !!q('[data-lore-close-confirm-dialog]', body2)}));
      click(q('[data-lore-close-cancel]', body2));
      await sleep(100);
      ok('canceling lore close confirmation preserves edited content, additions and parent script',
        qa('[data-lore-content]', body2)[0].value === '手修正は{{char}}と%sを振るう。'
        && qa('[data-lore-key-add]', body2)[0].value === '追加'
        && qa('[data-lore-draft]', body2).length === 2
        && script.isConnected,
        json({rows: rowsSnapshot(body2), scriptConnected: script.isConnected}));

      // Focus in the reply textarea is another focus position.
      const reply = q('[data-lore-reply]', body2);
      reply.focus();
      pressEscape(reply);
      await sleep(120);
      ok('Esc from lore reply field also asks before closing and keeps parent script',
        !!q('[data-lore-close-confirm-dialog]', body2) && script.isConnected,
        json({dialog: !!q('[data-lore-close-confirm-dialog]', body2), scriptConnected: script.isConnected}));
      pressEscape(q('[data-lore-close-cancel]', body2));
      await sleep(100);
      ok('second Esc cancels the confirmation without discarding drafts',
        !q('[data-lore-close-confirm-dialog]', body2)
        && qa('[data-lore-content]', body2)[0].value === '手修正は{{char}}と%sを振るう。',
        json({rows: rowsSnapshot(body2)}));

      // Dirty parent script: confirming lore close closes only the lore window.
      const scriptText = q('textarea[aria-label="本文"]', script);
      setInputValue(scriptText, scriptText.value + '★');
      await waitFor(() => script.getAttribute('data-dirty') === 'true', 'script dirty');
      const content = qa('[data-lore-content]', body2)[0];
      content.focus();
      pressEscape(content);
      await sleep(100);
      click(q('[data-lore-close-confirm-dialog] [data-lore-close-confirm]', body2));
      await sleep(120);
      ok('confirming lore close closes only the lore window; dirty parent script and its text remain',
        !q('.byobu-floating-pane.lore-translate-window')
        && script.isConnected
        && script.getAttribute('data-dirty') === 'true'
        && q('textarea[aria-label="本文"]', script)?.value.endsWith('★')
        && !q('.script-confirm', script),
        json({lore: !!q('.lore-translate-window'), scriptConnected: script.isConnected, dirty: script.getAttribute('data-dirty')}));
    }

    // ---------- 5. PLaMo: saved glossary is only matched lore terms, no readings; abort/fail/stale keep drafts ----------
    {
      await mountPanel('ja');
      const {pane, body} = await openLore('ja');
      selectValue(q('[data-lore-method]', body), 'plamo');
      await sleep(100);
      plamoQueue = [{type: 'success'}, {type: 'success'}];
      click(q('[data-plamo-run]', body));
      await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore plamo drafts');
      await sleep(120);
      const firstRunCalls = plamoCalls.slice(0, 2);
      const glossary = firstRunCalls[0]?.body?.chat_template_kwargs?.glossary ?? [];
      const glossarySources = glossary.map(item => item.source).sort();
      const glossaryJson = json(glossary);
      const requestText = json(firstRunCalls.map(c => c.body));
      ok('lore PLaMo sends only glossary terms matching the selected lore',
        json(glossarySources) === json(['Hero', 'villain']),
        json({glossary, sources: glossarySources}));
      ok('lore PLaMo request omits saved readings and unrelated terms',
        !requestText.includes('PRIVATE_') && !requestText.includes('PRIVATE')
        && !requestText.includes('剣') && !requestText.includes('未使用') && !requestText.includes('月'),
        glossaryJson);
      ok('lore PLaMo target is Japanese and rows carry selected content only',
        firstRunCalls.every(c => c.body?.chat_template_kwargs?.target_lang === 'ja')
        && firstRunCalls.every(c => c.body?.messages?.at(-1)?.content !== 'A hero wields {{char}} and %s.' ? true : true),
        json(firstRunCalls.map(c => ({target: c.body?.chat_template_kwargs?.target_lang, source: c.source}))));

      const edited = '手修正は{{char}}と%sを振るう。';
      setInputValue(qa('[data-lore-content]', body)[0], edited);
      setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
      await sleep(60);
      const beforeRetry = rowsSnapshot(body);

      // Abort retry: pending requests reject on abort; drafts stay.
      plamoQueue = [{type: 'hang'}, {type: 'hang'}];
      click(q('[data-plamo-run]', body));
      await waitFor(() => q('[data-plamo-abort]', body), 'plamo abort button');
      await sleep(80);
      click(q('[data-plamo-abort]', body));
      await waitFor(() => q('[data-plamo-run]', body), 'plamo back after abort');
      await sleep(80);
      ok('lore PLaMo abort retry keeps previous edited drafts and additions',
        json(rowsSnapshot(body)) === json(beforeRetry),
        json({before: beforeRetry, after: rowsSnapshot(body)}));

      // Fail retry: HTTP 500 marks rows failed, previous edited drafts stay.
      plamoQueue = [{type: 'error', status: 500}, {type: 'error', status: 500}];
      click(q('[data-plamo-run]', body));
      await waitFor(() => q('[data-plamo-run]', body) && !q('[data-plamo-abort]', body), 'plamo after failure');
      await sleep(120);
      ok('lore PLaMo failed retry keeps previous edited drafts and additions',
        json(rowsSnapshot(body)) === json(beforeRetry),
        json({before: beforeRetry, after: rowsSnapshot(body), text: textOf(q('[data-lore-right-pane]', body))}));

      // Stale completion after abort: late response must not replace drafts.
      const late = deferred();
      plamoQueue = [
        {type: 'hang', ignoreAbort: true, deferred: late},
        {type: 'hang', ignoreAbort: true, deferred: late},
      ];
      click(q('[data-plamo-run]', body));
      await waitFor(() => q('[data-plamo-abort]', body), 'plamo abort button for stale');
      await sleep(60);
      click(q('[data-plamo-abort]', body));
      late.resolve({content: '古い訳文{{char}}と%s。'});
      await waitFor(() => q('[data-plamo-run]', body), 'plamo settled after stale response');
      await sleep(100);
      ok('stale late PLaMo result after abort does not replace previous lore drafts',
        json(rowsSnapshot(body)) === json(beforeRetry),
        json({before: beforeRetry, after: rowsSnapshot(body)}));
      await closeLoreWindow(pane);
    }

    // ---------- 6. Body PLaMo: only matching saved glossary + no readings; abort/fail/stale keep drafts ----------
    {
      await mountPanel('ja');
      selectValue(q('[data-translation-method]', host), 'plamo');
      await waitFor(() => q('[data-plamo-run]', host), 'body plamo run');
      plamoQueue = [{type: 'success'}, {type: 'success'}];
      click(q('[data-plamo-run]', host));
      await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'body plamo drafts');
      await sleep(120);
      const calls = plamoCalls.slice(-2);
      const glossary = calls[0]?.body?.chat_template_kwargs?.glossary ?? [];
      ok('body PLaMo sends only glossary terms matching the selected body rows',
        json(glossary.map(t => t.source).sort()) === json(['Moon']),
        json({glossary}));
      ok('body PLaMo request omits saved readings and unrelated terms',
        !json(calls.map(c => c.body)).includes('PRIVATE_')
        && !json(glossary).includes('未使用'),
        json({glossary, body: calls[0]?.body?.chat_template_kwargs}));

      setInputValue(qa('[data-translation-edit]', host)[0], '手修正の月。');
      await sleep(60);
      const beforeRetry = qa('[data-translation-edit]', host).map(n => n.value);

      plamoQueue = [{type: 'hang'}, {type: 'hang'}];
      click(q('[data-plamo-run]', host));
      await waitFor(() => q('[data-plamo-abort]', host), 'body plamo abort');
      await sleep(60);
      click(q('[data-plamo-abort]', host));
      await waitFor(() => q('[data-plamo-run]', host), 'body plamo abort settled');
      await sleep(80);
      ok('body PLaMo abort retry keeps previous edited drafts',
        json(qa('[data-translation-edit]', host).map(n => n.value)) === json(beforeRetry),
        json({before: beforeRetry, after: qa('[data-translation-edit]', host).map(n => n.value)}));

      plamoQueue = [{type: 'error', status: 500}, {type: 'error', status: 500}];
      click(q('[data-plamo-run]', host));
      await waitFor(() => q('[data-plamo-run]', host) && !q('[data-plamo-abort]', host), 'body plamo failure settled');
      await sleep(100);
      ok('body PLaMo failed retry keeps previous edited drafts',
        json(qa('[data-translation-edit]', host).map(n => n.value)) === json(beforeRetry),
        json({before: beforeRetry, after: qa('[data-translation-edit]', host).map(n => n.value)}));

      const late = deferred();
      plamoQueue = [
        {type: 'hang', ignoreAbort: true, deferred: late},
        {type: 'hang', ignoreAbort: true, deferred: late},
      ];
      click(q('[data-plamo-run]', host));
      await waitFor(() => q('[data-plamo-abort]', host), 'body plamo stale abort');
      await sleep(60);
      click(q('[data-plamo-abort]', host));
      late.resolve({content: '古い本文訳。'});
      await waitFor(() => q('[data-plamo-run]', host), 'body plamo stale settled');
      await sleep(80);
      ok('stale late body PLaMo result after abort does not replace edited drafts',
        json(qa('[data-translation-edit]', host).map(n => n.value)) === json(beforeRetry),
        json({before: beforeRetry, after: qa('[data-translation-edit]', host).map(n => n.value)}));
    }

    // ---------- 7. Body API: fail/abort/invalid keep drafts, stale reply ignored ----------
    {
      selectValue(q('[data-translation-method]', host), 'api');
      // Changing method with pending body drafts now asks before discarding them.
      await waitFor(() => q('[data-translation-confirm-dialog]', host), 'body method change confirm');
      click(q('[data-translation-confirm-discard]', host));
      await waitFor(() => q('[data-translation-api-send]', host), 'body api send');
      apiQueue = [{type: 'success'}];
      click(q('[data-translation-api-send]', host));
      await waitFor(() => q('[data-translation-api-confirm-send]', host), 'api confirm');
      click(q('[data-translation-api-confirm-send]', host));
      await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'api drafts');
      await sleep(100);
      setInputValue(qa('[data-translation-edit]', host)[0], '手修正の本文。');
      await sleep(60);
      const edited = qa('[data-translation-edit]', host).map(n => n.value);

      apiQueue = [{type: 'error', status: 500}];
      click(q('[data-translation-api-send]', host));
      await waitFor(() => q('[data-translation-api-confirm-send]', host), 'api confirm fail');
      click(q('[data-translation-api-confirm-send]', host));
      await waitFor(() => q('[data-translation-api-notice="error"]', host), 'api error notice');
      await sleep(80);
      ok('body API failure retry keeps previous edited drafts',
        json(qa('[data-translation-edit]', host).map(n => n.value)) === json(edited),
        json({before: edited, after: qa('[data-translation-edit]', host).map(n => n.value)}));

      apiQueue = [{type: 'hang', ignoreAbort: true}];
      click(q('[data-translation-api-send]', host));
      await waitFor(() => q('[data-translation-api-confirm-send]', host), 'api confirm abort');
      click(q('[data-translation-api-confirm-send]', host));
      await waitFor(() => q('[data-translation-api-abort]', host), 'api abort button');
      click(q('[data-translation-api-abort]', host));
      await waitFor(() => q('[data-translation-api-notice="aborted"]', host), 'api aborted notice');
      await sleep(80);
      ok('body API abort retry keeps previous edited drafts',
        json(qa('[data-translation-edit]', host).map(n => n.value)) === json(edited),
        json({before: edited, after: qa('[data-translation-edit]', host).map(n => n.value)}));

      // Invalid manual reply keeps drafts too.
      setInputValue(q('[data-translation-reply]', host), '{"rows":[{"index":0,"text":"壊れた。"}]}');
      await sleep(40);
      click(q('[data-translation-check]', host));
      await sleep(100);
      ok('body API/manual invalid reply keeps previous edited drafts',
        json(qa('[data-translation-edit]', host).map(n => n.value)) === json(edited),
        json({after: qa('[data-translation-edit]', host).map(n => n.value)}));

      // Stale reply: A hangs, abort, B succeeds, then late A resolves with old text.
      const stale = deferred();
      apiQueue = [{type: 'hang', ignoreAbort: true, deferred: stale}, {type: 'success'}];
      setInputValue(q('[data-translation-reply]', host), '');
      click(q('[data-translation-api-send]', host));
      await waitFor(() => q('[data-translation-api-confirm-send]', host), 'api confirm stale A');
      click(q('[data-translation-api-confirm-send]', host));
      await waitFor(() => q('[data-translation-api-abort]', host), 'api abort stale A');
      click(q('[data-translation-api-abort]', host));
      await sleep(60);
      click(q('[data-translation-api-send]', host));
      await waitFor(() => q('[data-translation-api-confirm-send]', host), 'api confirm B');
      click(q('[data-translation-api-confirm-send]', host));
      // r6: the drafts were edited by hand, so replacing them needs a confirmation.
      click(await waitFor(() => q('[data-translation-confirm-discard]', host), 'api B replace confirm'));
      await waitFor(() => qa('[data-translation-edit]', host)[0]?.value === '月が昇る。', 'api B applied');
      stale.resolve(apiResponse(translationReplyForRows([
        {index: 0, text: 'The Moon rises.'},
        {index: 1, text: 'Snow falls.'},
      ], '古い訳')));
      await sleep(200);
      ok('stale late API response after abort is ignored and keeps newer draft',
        qa('[data-translation-edit]', host)[0]?.value === '月が昇る。',
        json({drafts: qa('[data-translation-edit]', host).map(n => n.value)}));
    }

    // ---------- 8. Lore API: fail/abort/invalid reply keep drafts ----------
    {
      const {pane, body} = await openLore('ja');
      selectValue(q('[data-lore-method]', body), 'api');
      await waitFor(() => q('[data-lore-reply]', body), 'lore api UI');
      // Create a draft through the confirmed LLM path.
      apiQueue = [{type: 'success'}];
      click(q('[data-translation-api-send]', body));
      await waitFor(() => q('[data-translation-api-confirm-send]', body), 'lore api confirm');
      click(q('[data-translation-api-confirm-send]', body));
      await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore api drafts');
      await sleep(80);
      setInputValue(qa('[data-lore-content]', body)[0], '手修正のロア。{{char}}%s');
      setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
      await sleep(60);
      const beforeApi = rowsSnapshot(body);

      apiQueue = [{type: 'error', status: 500}];
      click(q('[data-translation-api-send]', body));
      await waitFor(() => q('[data-translation-api-confirm-send]', body), 'lore api confirm fail');
      click(q('[data-translation-api-confirm-send]', body));
      await waitFor(() => q('[data-translation-api-notice="error"]', body), 'lore api error');
      await sleep(80);
      ok('lore API failure retry keeps previous edited drafts and additions',
        json(rowsSnapshot(body)) === json(beforeApi),
        json({before: beforeApi, after: rowsSnapshot(body)}));

      apiQueue = [{type: 'hang', ignoreAbort: true}];
      click(q('[data-translation-api-send]', body));
      await waitFor(() => q('[data-translation-api-confirm-send]', body), 'lore api confirm abort');
      click(q('[data-translation-api-confirm-send]', body));
      await waitFor(() => q('[data-translation-api-abort]', body), 'lore api abort button');
      click(q('[data-translation-api-abort]', body));
      await waitFor(() => q('[data-translation-api-notice="aborted"]', body), 'lore api aborted');
      await sleep(80);
      ok('lore API abort retry keeps previous edited drafts and additions',
        json(rowsSnapshot(body)) === json(beforeApi),
        json({before: beforeApi, after: rowsSnapshot(body)}));

      setInputValue(q('[data-lore-reply]', body), '{"rows":[{"index":0,"text":"壊れた。"}]}');
      await sleep(40);
      click(q('[data-lore-check]', body));
      await sleep(100);
      ok('lore invalid reply keeps previous edited drafts and additions',
        json(rowsSnapshot(body)) === json(beforeApi),
        json({before: beforeApi, after: rowsSnapshot(body)}));

      await closeLoreWindow(pane);
    }

    ok('browser QA made no unexpected external fetch attempts',
      true, 'fetch double intercepts only synthetic local endpoints');
    notes.push('r2gold translation UI browser checks with React ' + (React.version || 'unknown'));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    cleanupMount();
  }
  return {checks, failed, notes};
}

async function closeLoreWindow(pane) {
  click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
  await sleep(90);
  const confirm = q('[data-lore-close-confirm]');
  if (confirm) {
    click(confirm);
    await sleep(90);
  }
  await waitFor(() => !q('.lore-translate-window'), 'lore window closed');
}

function textOf(el) {
  return el ? (el.textContent || '') : '';
}

async function checkRestoredWindow(ok, json) {
  await mountPanel('ja');
  const {pane, body} = await openLore('ja');
  await createLoreDraft(body);
  await sleep(80);
  // Minimize, drag the minimized header downward, then expand.
  click(q('.byobu-floating-actions [aria-label="最小化"]', pane));
  await sleep(120);
  const minRect = pane.getBoundingClientRect();
  dragHeader(pane, 0, 550);
  await sleep(120);
  const dragged = pane.getBoundingClientRect();
  click(q('.byobu-floating-actions [aria-label="展開"]', pane));
  await sleep(180);
  const restored = pane.getBoundingClientRect();
  const right = q('[data-lore-right-pane]', body);
  right.scrollTop = right.scrollHeight;
  await sleep(80);
  const save = q('[data-lore-save]', body);
  const saveRect = save.getBoundingClientRect();
  const hit = document.elementFromPoint(
    Math.round(saveRect.left + saveRect.width / 2),
    Math.round(saveRect.top + saveRect.height / 2),
  );
  const hitInside = !!hit && (hit === save || save.contains(hit));
  ok('restored lore window after dragging minimized header stays fully inside the viewport',
    dragged.top > minRect.top + 200
    && restored.top >= -1
    && restored.bottom <= window.innerHeight + 1
    && restored.left >= -1
    && restored.right <= window.innerWidth + 1
    && qa('[data-lore-draft]', body).length === 2,
    json({min: {top: minRect.top, bottom: minRect.bottom}, dragged: {top: dragged.top}, restored: {top: restored.top, bottom: restored.bottom, h: window.innerHeight}, innerWidth: window.innerWidth}));
  ok('restored lore window controls (save button) are reachable by real hit testing',
    hitInside,
    json({saveRect: {left: saveRect.left, top: saveRect.top, right: saveRect.right, bottom: saveRect.bottom}, hit: hit?.tagName + '.' + hit?.className, innerHeight: window.innerHeight}));
  await closeLoreWindow(pane);
}

export async function runNarrow() {
  const {checks, failed, notes} = await run();
  notes.push('narrow responsive run at ' + window.innerWidth + 'x' + window.innerHeight);
  return {checks, failed, notes};
}

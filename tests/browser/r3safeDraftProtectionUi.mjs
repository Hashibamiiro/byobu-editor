// Browser QA for r3safe draft protections and confirmation focus traps.
// Synthetic fixtures only: PLaMo is served by an in-page fetch double and all
// other external network is rejected. No real APIs, TTS, LLM or PLaMo server.
let db, useViewerStore, useScriptNav, runtime;
let React = null, ReactDOM = null;
let root = null, host = null;
let realFetch = null;
let plamoCalls = [];
let plamoQueue = [];
const workId = 'work-r3safe-ui';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = value => JSON.stringify(value);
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

function pressKey(key, shift = false, target = document.activeElement || document.body) {
  const code = key === 'Tab' ? 9 : key === 'Escape' ? 27 : key === 'Enter' ? 13 : 0;
  const event = new KeyboardEvent('keydown', {
    key, code: key, keyCode: code, which: code, shiftKey: shift,
    bubbles: true, cancelable: true,
  });
  (target || document.body).dispatchEvent(event);
  return event;
}

const pressEscape = (el) => pressKey('Escape', false, el);
const pressTab = (shift = false) => pressKey('Tab', shift, document.activeElement || document.body);

function dialogOf(sel) {
  return q(`${sel}[data-draft-confirm-dialog]`) || q(sel);
}

function isInside(sel) {
  const active = document.activeElement;
  const dialog = q(sel);
  return !!active && !!dialog && dialog.contains(active);
}

function plamoResponse(content) {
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

async function handlePlamo(init, url) {
  const body = JSON.parse(init.body || '{}');
  const source = body.messages?.at(-1)?.content ?? '';
  plamoCalls.push({url, body, source});
  const mode = plamoQueue.shift() || {type: 'success'};
  if (mode.type === 'error') {
    return new Response(JSON.stringify({error: {message: 'mock PLaMo failure'}}), {
      status: mode.status || 500, headers: {'Content-Type': 'application/json'},
    });
  }
  return plamoResponse(mode.text ?? PLAMO_MAP[source] ?? source);
}

function installFetch() {
  if (!realFetch) realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input?.url ?? String(input));
    if (/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):8093\/v1\/chat\/completions$/.test(url)) {
      return handlePlamo(init, url);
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
    name: 'R3 Safe UI検証',
    fileName: 'R3SafeUI.charx',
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
              {source: 'villain', target: '悪役'},
            ],
          },
          byobuWorld: {secret: 'DO_NOT_TOUCH'},
        },
      },
    },
  };
}

async function resetApp() {
  await ensureModules();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    cartridges: [], stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1,
    canUndoStructure: false, canRedoStructure: false,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  plamoCalls = [];
  plamoQueue = [];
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
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  host = document.createElement('div');
  host.id = 'r3safe-panel-host';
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

async function openLore(scope = host) {
  click(await waitFor(() => q('[data-lore-open]', scope), 'lore launcher'));
  const pane = await waitFor(() => q('.byobu-floating-pane.lore-translate-window'), 'lore window');
  const body = await waitFor(() => q('[data-lore-window]', pane), 'lore body');
  return {pane, body};
}

const LORE_VALID_REPLY = JSON.stringify({
  rows: [
    {index: 0, text: '英雄は{{char}}と%sを振るう。'},
    {index: 1, text: '悪役が待つ。\n暗闇の中。'},
  ],
});

async function createLoreDraftManual(body) {
  setInputValue(q('[data-lore-reply]', body), LORE_VALID_REPLY);
  await sleep(40);
  click(q('[data-lore-check]', body));
  await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore drafts');
  await sleep(50);
}

async function editLoreDraft(body) {
  const first = qa('[data-lore-content]', body)[0];
  setInputValue(first, '手修正は{{char}}と%sを振るう。');
  setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
  const suggestion = qa('[data-lore-suggestion]', body)[0];
  if (suggestion && !suggestion.checked) suggestion.click();
  await sleep(60);
}

function loreSnapshot(body) {
  return qa('[data-lore-draft]', body).map(row => ({
    content: q('[data-lore-content]', row)?.value ?? '',
    manual: q('[data-lore-key-add]', row)?.value ?? '',
    chosen: qa('[data-lore-suggestion]', row).filter(n => n.checked).map(n => n.dataset.loreSuggestion),
    keys: q('[data-lore-additions]', row)?.textContent ?? '',
  }));
}

function bodySnapshot(scope) {
  return qa('[data-translation-edit]', scope).map((el, i) => ({
    value: el.value,
    skip: qa('.drama-piece input[type="checkbox"]', scope)[i]?.checked ?? null,
  }));
}

async function closeLoreWindow(pane) {
  click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
  await sleep(80);
  const confirm = q('[data-lore-close-confirm]');
  if (confirm) {
    click(confirm);
    await sleep(80);
  }
}

async function dbCounts() {
  return {cartridges: await db.cartridges.count(), assets: await db.assets.count()};
}

async function mountScript() {
  cleanupMount();
  await ensureModules();
  runtime.setLanguage('ja', {persist: false});
  const work = workFixture();
  await db.cartridges.put(work);
  useViewerStore.setState({
    cartridges: [work], activeCartridge: work, activeSession: null, sessions: [],
    notice: null, error: null, loading: false,
  });
  // Let App's layout effect react to the cartridge change before opening the editor.
  await sleep(80);
  useScriptNav.setState({open: true, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  host = document.createElement('div');
  host.id = 'r3safe-script-host';
  document.body.appendChild(host);
  const {ScriptEditor} = await appImport('/src/components/LeftPane/ScriptEditor.tsx');
  function Host() {
    const open = useScriptNav(s => s.open);
    return open ? React.createElement(ScriptEditor, {work}) : null;
  }
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(Host));
  const script = await waitFor(() => q('dialog.script-editor', host), 'script editor');
  await waitFor(() => q('[data-translation-open]', script), 'translation launcher in script');
  return {script, work};
}

async function openScriptLoreDrafts({minimizeLore = false} = {}) {
  const {script, work} = await mountScript();
  click(q('[data-translation-open]', script));
  await waitFor(() => q('[data-lore-open]', script), 'lore launcher in script');
  const all = q('[data-translation-all]', script);
  if (all) {
    click(all);
    await sleep(60);
  }
  const {pane, body} = await openLore(script);
  await createLoreDraftManual(body);
  await editLoreDraft(body);
  if (minimizeLore) {
    click(q('.byobu-floating-actions [aria-label="最小化"]', pane));
    await waitFor(() => q('.byobu-floating-body', pane)?.hidden === true, 'lore minimized');
    await sleep(80);
  }
  return {script, pane, body, work};
}

async function runDraftSuite(ok) {
  // -------------------------------------------------------------------------
  // 1. Body PLaMo retry: edited successful row and skipped row are protected.
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    selectValue(q('[data-translation-method]', host), 'plamo');
    await waitFor(() => q('[data-plamo-run]', host), 'body plamo run');
    plamoQueue = [{type: 'success'}, {type: 'success'}];
    click(q('[data-plamo-run]', host));
    await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'body plamo drafts');
    await waitFor(() => q('[data-plamo-run]', host), 'body plamo settled');
    await sleep(80);

    const runPlamo = async (queue) => {
      plamoQueue = queue;
      await waitFor(() => q('[data-plamo-run]', host), 'body run ready');
      click(q('[data-plamo-run]', host));
      await sleep(60);
      await waitFor(() => q('[data-plamo-run]', host) && !q('[data-plamo-abort]', host), 'body run settled');
      await sleep(80);
    };

    setInputValue(qa('[data-translation-edit]', host)[0], '手修正の月。');
    await sleep(40);
    const skipBoxes = qa('.drama-piece input[type="checkbox"]', host);
    skipBoxes[1].click();
    await waitFor(() => qa('.drama-piece input[type="checkbox"]', host)[1]?.checked === false, 'row 1 skipped');
    await sleep(50);
    const before = bodySnapshot(host);

    // Both retry requests succeed: edited row 0 and skipped row 1 stay untouched.
    await runPlamo([{type: 'success', text: '新しい月。'}, {type: 'success', text: '新しい雪。'}]);
    ok('body PLaMo retry keeps edited successful row and skipped row (and skip flag)',
      json(bodySnapshot(host)) === json(before),
      json({before, after: bodySnapshot(host)}));

    // Partial failure: row 0 succeeds but is edited; row 1 fails; both keep drafts.
    await runPlamo([{type: 'success', text: 'さらに新しい月。'}, {type: 'error', status: 500}]);
    ok('body PLaMo partial failure keeps edited success row and failed/skipped row',
      json(bodySnapshot(host)) === json(before),
      json({before, after: bodySnapshot(host)}));
    ok('body references stayed synthetic and local', plamoCalls.length >= 4
      && plamoCalls.every(c => c.url.startsWith('http://localhost:8093/')), json(plamoCalls.map(c => c.url)));
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 2. Lore PLaMo retry: edited success row + manual/chosen keys + failed row.
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    const {pane, body} = await openLore();
    selectValue(q('[data-lore-method]', body), 'plamo');
    await waitFor(() => q('[data-plamo-run]', body), 'lore plamo run');
    const runLorePlamo = async (queue) => {
      plamoQueue = queue;
      await waitFor(() => q('[data-plamo-run]', body), 'lore run ready');
      click(q('[data-plamo-run]', body));
      await sleep(60);
      await waitFor(() => q('[data-plamo-run]', body) && !q('[data-plamo-abort]', body), 'lore run settled');
      await sleep(100);
    };
    await runLorePlamo([{type: 'success'}, {type: 'success'}]);
    await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore plamo drafts');

    setInputValue(qa('[data-lore-content]', body)[0], '手修正は{{char}}と%sを振るう。');
    setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
    qa('[data-lore-suggestion]', body)[0].click();
    await sleep(60);
    const before = loreSnapshot(body);

    // Partial retry: row 0 success but edited; row 1 failed; both keep old drafts/keys.
    await runLorePlamo([{type: 'success', text: '新しい英雄は{{char}}と%sを振るう。'}, {type: 'error', status: 500}]);
    ok('lore PLaMo partial retry keeps edited successful row, manual key, chosen suggestion and failed row',
      json(loreSnapshot(body)) === json(before),
      json({before, after: loreSnapshot(body)}));
    ok('lore row additions still include the manual key after partial retry',
      (q('[data-lore-additions]', body)?.textContent ?? '').includes('追加'),
      q('[data-lore-additions]', body)?.textContent ?? '');

    // Both succeed: edited row 0 still keeps its manual edit/keys; untouched row 1 updates.
    await runLorePlamo([{type: 'success', text: 'さらに新しい英雄は{{char}}と%sを振るう。'}, {type: 'success', text: '新・悪役が待つ。\n暗闇の中。'}]);
    const afterSuccess = loreSnapshot(body);
    ok('lore PLaMo full retry protects edited row with keys while untouched row receives new translation',
      afterSuccess[0].content === before[0].content
      && afterSuccess[0].manual === '追加'
      && json(afterSuccess[0].chosen) === json(before[0].chosen)
      && afterSuccess[1].content === '新・悪役が待つ。\n暗闇の中。'
      && afterSuccess[1].manual === '',
      json({before, after: afterSuccess}));
    await closeLoreWindow(pane);
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 3. Body method / notes / target changes confirm and keep drafts on cancel.
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    const reply = () => q('[data-translation-reply]', host);
    // Create drafts through the manual external path.
    setInputValue(reply(), JSON.stringify({rows: [{index: 0, text: '月が昇る。'}, {index: 1, text: '雪が降る。'}]}));
    await sleep(40);
    click(q('[data-translation-check]', host));
    await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'body manual drafts');
    const before = bodySnapshot(host);

    // Notes change: confirm appears, background inert, Tab cycles, Escape returns focus.
    const notes = q('[data-translation-notes]', host);
    notes.focus();
    setInputValue(notes, 'トーン指定');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'notes confirm');
    await sleep(60);
    const dialog = dialogOf('[data-translation-confirm-dialog]');
    ok('body notes change with drafts opens a confirmation and focuses cancel',
      !!dialog && dialog.contains(document.activeElement)
      && document.activeElement?.hasAttribute('data-translation-confirm-cancel'),
      json({active: document.activeElement?.outerHTML?.slice(0, 120)}));
    ok('body confirmation makes the background fieldset and panel toggle inert',
      q('fieldset', host)?.inert === true && q('[data-translation-open]', host)?.inert === true,
      json({fieldset: q('fieldset', host)?.inert, toggle: q('[data-translation-open]', host)?.inert}));
    pressTab(false);
    await sleep(30);
    const afterTab1 = document.activeElement?.hasAttribute('data-translation-confirm-discard');
    pressTab(false);
    await sleep(30);
    const afterTab2 = isInside('[data-translation-confirm-dialog]');
    pressTab(true);
    await sleep(30);
    const afterShiftTab = isInside('[data-translation-confirm-dialog]');
    ok('body confirmation focus trap cycles Tab and Shift+Tab inside the dialog',
      afterTab1 && afterTab2 && afterShiftTab,
      json({afterTab1, afterTab2, afterShiftTab}));
    pressEscape(document.activeElement);
    await sleep(80);
    ok('Esc on body confirmation cancels, returns focus to notes input and keeps drafts/notes old',
      !q('[data-translation-confirm-dialog]', host)
      && document.activeElement === notes
      && q('[data-translation-notes]', host)?.value === ''
      && json(bodySnapshot(host)) === json(before),
      json({active: document.activeElement?.tagName, notes: q('[data-translation-notes]', host)?.value, body: bodySnapshot(host)}));

    // Confirm notes change: drafts are discarded and the new note applies.
    notes.focus();
    setInputValue(notes, 'トーン指定');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'notes confirm again');
    click(q('[data-translation-confirm-discard]', host));
    await sleep(80);
    ok('confirming body notes change discards old drafts and applies the note',
      !q('[data-translation-confirm-dialog]', host)
      && q('[data-translation-notes]', host)?.value === 'トーン指定'
      && qa('[data-translation-edit]', host).length === 0,
      json({notes: q('[data-translation-notes]', host)?.value, drafts: qa('[data-translation-edit]', host).length}));

    // Recreate drafts; method change confirms and cancel keeps method and drafts.
    setInputValue(reply(), JSON.stringify({rows: [{index: 0, text: '月が昇る。'}, {index: 1, text: '雪が降る。'}]}));
    await sleep(40);
    click(q('[data-translation-check]', host));
    await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'body drafts for method');
    const methodBefore = bodySnapshot(host);
    selectValue(q('[data-translation-method]', host), 'api');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'method confirm');
    await sleep(60);
    ok('body method change with drafts asks first and keeps method/drafts',
      q('[data-translation-method]', host)?.value === 'external'
      && json(bodySnapshot(host)) === json(methodBefore),
      json({method: q('[data-translation-method]', host)?.value, body: bodySnapshot(host)}));
    click(q('[data-translation-confirm-cancel]', host));
    await sleep(60);
    ok('canceling body method change restores the old method and keeps drafts',
      q('[data-translation-method]', host)?.value === 'external'
      && json(bodySnapshot(host)) === json(methodBefore),
      json({method: q('[data-translation-method]', host)?.value, before: methodBefore, after: bodySnapshot(host)}));
    selectValue(q('[data-translation-method]', host), 'api');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'method confirm again');
    click(q('[data-translation-confirm-discard]', host));
    await waitFor(() => q('[data-translation-api-send]', host), 'api method applied');
    await sleep(60);
    ok('confirming method change discards old body drafts',
      qa('[data-translation-edit]', host).length === 0 && q('[data-translation-method]', host)?.value === 'api',
      json({drafts: qa('[data-translation-edit]', host).length}));

    // Target change with body drafts: cancel keeps target and drafts.
    selectValue(q('[data-translation-method]', host), 'external');
    await waitFor(() => q('[data-translation-reply]', host), 'back to external');
    setInputValue(q('[data-translation-reply]', host), JSON.stringify({rows: [{index: 0, text: '月が昇る。'}, {index: 1, text: '雪が降る。'}]}));
    await sleep(40);
    click(q('[data-translation-check]', host));
    await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'body drafts for target');
    const targetBefore = bodySnapshot(host);
    selectValue(q('[data-translation-target]', host), 'en');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'target confirm');
    await sleep(60);
    click(q('[data-translation-confirm-cancel]', host));
    await sleep(60);
    ok('canceling body target change keeps ja target and drafts',
      q('[data-translation-target]', host)?.value === 'ja'
      && json(bodySnapshot(host)) === json(targetBefore),
      json({target: q('[data-translation-target]', host)?.value, after: bodySnapshot(host)}));
    selectValue(q('[data-translation-target]', host), 'en');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'target confirm again');
    click(q('[data-translation-confirm-discard]', host));
    await sleep(100);
    ok('confirming target change discards old body drafts and applies en',
      q('[data-translation-target]', host)?.value === 'en'
      && qa('[data-translation-edit]', host).length === 0,
      json({target: q('[data-translation-target]', host)?.value}));
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 4. Lore method/notes and language changes confirm; selection confirm trap.
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    const {pane, body} = await openLore();
    await createLoreDraftManual(body);
    await editLoreDraft(body);
    const before = loreSnapshot(body);

    // Notes change (lore external method) asks and preserves drafts on cancel.
    const notes = q('[data-lore-notes]', body);
    notes.focus();
    setInputValue(notes, 'ロア用トーン');
    await waitFor(() => q('[data-lore-change-confirm-dialog]', body), 'lore notes confirm');
    await sleep(50);
    ok('lore notes change with drafts opens change confirm and focuses cancel',
      q('[data-lore-change-confirm-dialog]', body)?.contains(document.activeElement)
      && document.activeElement?.hasAttribute('data-lore-change-cancel'),
      document.activeElement?.outerHTML?.slice(0, 140));
    pressEscape(document.activeElement);
    await sleep(80);
    ok('Esc cancels lore notes change, returns focus to notes and keeps drafts/keys',
      !q('[data-lore-change-confirm-dialog]', body)
      && document.activeElement === q('[data-lore-notes]', body)
      && q('[data-lore-notes]', body)?.value === ''
      && json(loreSnapshot(body)) === json(before),
      json({active: document.activeElement?.tagName, notes: q('[data-lore-notes]', body)?.value, after: loreSnapshot(body)}));

    // Method change asks; cancel keeps external and drafts, confirm applies api.
    selectValue(q('[data-lore-method]', body), 'api');
    await waitFor(() => q('[data-lore-change-confirm-dialog]', body), 'lore method confirm');
    await sleep(50);
    click(q('[data-lore-change-cancel]', body));
    await sleep(50);
    ok('canceling lore method change keeps external method and drafts/keys',
      q('[data-lore-method]', body)?.value === 'external' && json(loreSnapshot(body)) === json(before),
      json({method: q('[data-lore-method]', body)?.value, after: loreSnapshot(body)}));
    selectValue(q('[data-lore-method]', body), 'api');
    await waitFor(() => q('[data-lore-change-confirm-dialog]', body), 'lore method confirm again');
    click(q('[data-lore-change-confirm]', body));
    await sleep(80);
    ok('confirming lore method change discards drafts and switches to api',
      q('[data-lore-method]', body)?.value === 'api' && qa('[data-lore-draft]', body).length === 0,
      json({method: q('[data-lore-method]', body)?.value}));

    // Fresh drafts for selection confirm / focus trap / language change.
    await closeLoreWindow(pane);
    const fresh = await openLore();
    const body2 = fresh.body;
    const pane2 = fresh.pane;
    await createLoreDraftManual(body2);
    await editLoreDraft(body2);
    const beforeSel = loreSnapshot(body2);
    const dbBefore = await dbCounts();
    const checkbox = qa('[data-lore-select]', body2)[1];
    checkbox.focus();
    checkbox.click();
    await waitFor(() => q('[data-lore-selection-confirm-dialog]', body2), 'selection confirm');
    await sleep(60);
    ok('selection change confirm focuses cancel, makes background inert and Tab cycles',
      q('[data-lore-selection-confirm-dialog]', body2)?.contains(document.activeElement)
      && document.activeElement?.hasAttribute('data-lore-selection-cancel')
      && q('[data-lore-pane="work"]', body2)?.inert === true
      && q('[data-lore-pane="source"]', body2)?.inert === true,
      json({active: document.activeElement?.outerHTML?.slice(0, 140), workInert: q('[data-lore-pane="work"]', body2)?.inert}));
    const bg = q('[data-lore-pane="source"]', body2);
    const pd = new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerType: 'touch'});
    const notCancelled = bg.dispatchEvent(pd);
    await sleep(25);
    ok('selection confirm blocks background pointer/touch input and keeps focus inside',
      pd.defaultPrevented && !notCancelled && !!q('[data-lore-selection-confirm-dialog]', body2)?.contains(document.activeElement),
      json({prevented: pd.defaultPrevented, notCancelled, inside: q('[data-lore-selection-confirm-dialog]', body2)?.contains(document.activeElement)}));
    pressTab(false);
    await sleep(25);
    const selTab1 = document.activeElement?.hasAttribute('data-lore-selection-confirm');
    pressTab(false);
    await sleep(25);
    const selTab2 = document.activeElement?.hasAttribute('data-lore-selection-cancel');
    pressTab(true);
    await sleep(25);
    const selShiftTab = document.activeElement?.hasAttribute('data-lore-selection-confirm');
    ok('selection confirm Tab/Shift+Tab wraps inside and never reaches the shelf',
      selTab1 && selTab2 && selShiftTab
      && document.activeElement?.closest('[data-lore-selection-confirm-dialog]') !== null,
      json({selTab1, selTab2, selShiftTab}));
    pressEscape(document.activeElement);
    await sleep(80);
    ok('Esc cancels selection change, returns focus to the checkbox and keeps drafts/keys',
      !q('[data-lore-selection-confirm-dialog]', body2)
      && document.activeElement === checkbox
      && qa('[data-lore-select]', body2).filter(n => n.checked).length === 2
      && json(loreSnapshot(body2)) === json(beforeSel),
      json({active: document.activeElement?.tagName, checked: qa('[data-lore-select]', body2).map(n => n.checked), after: loreSnapshot(body2)}));
    ok('canceling selection confirm mutates no saved shelf data',
      json(await dbCounts()) === json(dbBefore), json({before: dbBefore, after: await dbCounts()}));

    // Language change with lore drafts only: cancel keeps ja + drafts, confirm changes language and clears.
    selectValue(q('[data-translation-target]', host), 'en');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'lore target confirm');
    await sleep(50);
    click(q('[data-translation-confirm-cancel]', host));
    await sleep(60);
    ok('canceling lore target change keeps ja, minimized state unrelated, drafts and keys',
      q('[data-translation-target]', host)?.value === 'ja'
      && json(loreSnapshot(body2)) === json(beforeSel),
      json({target: q('[data-translation-target]', host)?.value, after: loreSnapshot(body2)}));
    selectValue(q('[data-translation-target]', host), 'en');
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'lore target confirm again');
    click(q('[data-translation-confirm-discard]', host));
    await sleep(140);
    const newLoreBody = q('[data-lore-window]');
    ok('confirming lore target change discards drafts/keys and shows the new language empty window',
      q('[data-translation-target]', host)?.value === 'en'
      && !!newLoreBody
      && qa('[data-lore-draft]', newLoreBody).length === 0,
      json({target: q('[data-translation-target]', host)?.value, drafts: qa('[data-lore-draft]', newLoreBody || document).length}));
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 5. Parent fold / close / unmount / minimized / Esc with lore drafts.
  // -------------------------------------------------------------------------
  {
    const {script, pane, body} = await openScriptLoreDrafts();
    const before = loreSnapshot(body);
    const dbBefore = await dbCounts();

    // Panel fold asks, cancel keeps lore + drafts; confirm folds both.
    click(q('[data-translation-open]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'fold confirm');
    await sleep(60);
    const foldDialog = dialogOf('[data-translation-confirm-dialog]');
    ok('translation panel fold with lore drafts opens confirmation and keeps lore open',
      !!foldDialog && !!q('.lore-translate-window') && json(loreSnapshot(body)) === json(before),
      json({dialog: !!foldDialog, lore: !!q('.lore-translate-window')}));
    click(q('[data-translation-confirm-cancel]', script));
    await sleep(60);
    ok('canceling panel fold keeps panel, lore window, drafts and keys unchanged',
      !!q('[data-translation-target]', script) && !!q('.lore-translate-window')
      && json(loreSnapshot(body)) === json(before)
      && json(await dbCounts()) === json(dbBefore),
      json({after: loreSnapshot(body)}));
    click(q('[data-translation-open]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'fold confirm again');
    click(q('[data-translation-confirm-discard]', script));
    await sleep(120);
    ok('confirming panel fold discards drafts, closes lore window and keeps script open',
      !q('[data-translation-target]', script) && !q('.lore-translate-window')
      && q('dialog.script-editor', host)?.isConnected && useScriptNav.getState().open === true,
      json({form: !!q('[data-translation-target]', script), lore: !!q('.lore-translate-window')}));
    cleanupMount();

    // Clean script close: cancel keeps everything, explicit discard closes via panel confirm.
    const cleanOpen = await openScriptLoreDrafts();
    const beforeClose = loreSnapshot(cleanOpen.body);
    click(q('button[aria-label="台本編集を閉じる"]', cleanOpen.script));
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'script close child confirm');
    await sleep(60);
    ok('closing a clean script with lore drafts opens the shared child discard confirm',
      !!q('[data-translation-confirm-dialog]', host)
      && !!q('.lore-translate-window')
      && json(loreSnapshot(cleanOpen.body)) === json(beforeClose),
      json({dialog: !!q('[data-translation-confirm-dialog]', host)}));
    click(q('[data-translation-confirm-cancel]', host));
    await sleep(70);
    ok('canceling parent close keeps script mounted, lore window and drafts/keys intact',
      q('dialog.script-editor', host)?.isConnected === true
      && useScriptNav.getState().open === true
      && !!q('.lore-translate-window')
      && json(loreSnapshot(cleanOpen.body)) === json(beforeClose),
      json({script: useScriptNav.getState().open, after: loreSnapshot(cleanOpen.body)}));
    click(q('button[aria-label="台本編集を閉じる"]', cleanOpen.script));
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'script close child confirm again');
    click(q('[data-translation-confirm-discard]', host));
    await waitFor(() => !q('dialog.script-editor', host), 'script unmounted after discard');
    await sleep(80);
    ok('confirming child discard unmounts the parent script, lore window and clears unsaved drafts only',
      !q('dialog.script-editor', host) && !q('.lore-translate-window')
      && useScriptNav.getState().open === false
      && json(await dbCounts()) === json(dbBefore),
      json({script: useScriptNav.getState().open, lore: !!q('.lore-translate-window')}));
    cleanupMount();

    // Dirty script close with lore drafts: cancel at either stage keeps both; discard closes only explicitly.
    const dirtyOpen = await openScriptLoreDrafts();
    const beforeDirty = loreSnapshot(dirtyOpen.body);
    const ta = q('textarea[aria-label="本文"]', dirtyOpen.script);
    setInputValue(ta, ta.value + '★');
    await waitFor(() => dirtyOpen.script.getAttribute('data-dirty') === 'true', 'script dirty');
    await sleep(50);
    // Minimize the script editor; opening the close guard must make it visible then restore on cancel.
    click(q('.script-head [aria-label="最小化"]', dirtyOpen.script));
    await sleep(80);
    const wasMin = dirtyOpen.script.classList.contains('minimized');
    click(q('button[aria-label="台本編集を閉じる"]', dirtyOpen.script));
    await waitFor(() => q('.script-confirm[aria-label="未保存の変更"]', dirtyOpen.script), 'script dirty confirm');
    await sleep(60);
    ok('dirty script close from minimized state expands for confirmation and notes child drafts',
      wasMin
      && dirtyOpen.script.classList.contains('minimized') === false
      && !!q('[data-confirm-draft-note]', dirtyOpen.script),
      json({wasMin, minimizedNow: dirtyOpen.script.classList.contains('minimized'), note: !!q('[data-confirm-draft-note]', dirtyOpen.script)}));
    click(q('[data-confirm-cancel]', dirtyOpen.script));
    await sleep(80);
    ok('canceling dirty script close restores minimized state, dirty text and lore drafts',
      dirtyOpen.script.classList.contains('minimized') === true
      && dirtyOpen.script.getAttribute('data-dirty') === 'true'
      && q('textarea[aria-label="本文"]', dirtyOpen.script)?.value.endsWith('★')
      && json(loreSnapshot(dirtyOpen.body)) === json(beforeDirty),
      json({min: dirtyOpen.script.classList.contains('minimized'), dirty: dirtyOpen.script.getAttribute('data-dirty'), after: loreSnapshot(dirtyOpen.body)}));

    // Expand again, attempt discard: second-stage child confirm cancel must not lose script edits or drafts.
    click(q('.script-head [aria-label="元に戻す"]', dirtyOpen.script));
    await sleep(80);
    click(q('button[aria-label="台本編集を閉じる"]', dirtyOpen.script));
    await waitFor(() => q('.script-confirm[aria-label="未保存の変更"]', dirtyOpen.script), 'script dirty confirm again');
    click(q('[data-confirm-discard]', dirtyOpen.script));
    await waitFor(() => q('[data-translation-confirm-dialog]', dirtyOpen.script), 'child discard confirm after script discard');
    await sleep(50);
    click(q('[data-translation-confirm-cancel]', dirtyOpen.script));
    await sleep(80);
    ok('canceling child draft discard after script discard keeps script open, dirty edits and lore drafts',
      q('dialog.script-editor', host)?.isConnected === true
      && dirtyOpen.script.getAttribute('data-dirty') === 'true'
      && q('textarea[aria-label="本文"]', dirtyOpen.script)?.value.endsWith('★')
      && json(loreSnapshot(dirtyOpen.body)) === json(beforeDirty),
      json({script: q('dialog.script-editor', host)?.isConnected, dirty: dirtyOpen.script.getAttribute('data-dirty'), after: loreSnapshot(dirtyOpen.body)}));
    click(q('button[aria-label="台本編集を閉じる"]', dirtyOpen.script));
    await waitFor(() => q('.script-confirm[aria-label="未保存の変更"]', dirtyOpen.script), 'script dirty confirm third');
    click(q('[data-confirm-discard]', dirtyOpen.script));
    await waitFor(() => q('[data-translation-confirm-dialog]', dirtyOpen.script), 'child discard confirm final');
    click(q('[data-translation-confirm-discard]', dirtyOpen.script));
    await waitFor(() => !q('dialog.script-editor', host), 'dirty script unmounted');
    ok('explicit discard of script edits then child drafts closes and unmounts everything',
      !q('dialog.script-editor', host) && useScriptNav.getState().open === false && !q('.lore-translate-window'),
      json({open: useScriptNav.getState().open}));
    cleanupMount();

    // Minimized lore window + Esc: confirm becomes visible, cancel restores minimized state.
    const minOpen = await openScriptLoreDrafts({minimizeLore: true});
    const beforeMin = loreSnapshot(minOpen.body);
    ok('lore window starts minimized while keeping its editable drafts mounted',
      q('.byobu-floating-body', minOpen.pane)?.hidden === true
      && getComputedStyle(q('.byobu-floating-body', minOpen.pane)).display === 'none'
      && minOpen.pane.classList.contains('byobu-floating-pane--min')
      && json(loreSnapshot(minOpen.body)) === json(beforeMin));
    const minClose = q('.byobu-floating-actions [aria-label="閉じる"]', minOpen.pane);
    minClose.focus();
    pressEscape(minClose);
    await waitFor(() => q('[data-lore-close-confirm-dialog]', minOpen.pane), 'minimized lore close confirm');
    await sleep(120);
    ok('Esc on minimized lore window with drafts shows the confirmation and temporarily expands the body',
      q('.byobu-floating-body', minOpen.pane)?.hidden === false
      && getComputedStyle(q('.byobu-floating-body', minOpen.pane)).display === 'flex'
      && !minOpen.pane.classList.contains('byobu-floating-pane--min')
      && minOpen.pane.classList.contains('byobu-floating-pane--confirm')
      && q('[data-lore-close-confirm-dialog]', minOpen.pane)?.contains(document.activeElement)
      && json(loreSnapshot(minOpen.body)) === json(beforeMin),
      json({hidden: q('.byobu-floating-body', minOpen.pane)?.hidden, display: getComputedStyle(q('.byobu-floating-body', minOpen.pane)).display, minClass: minOpen.pane.classList.contains('byobu-floating-pane--min'), confirmClass: minOpen.pane.classList.contains('byobu-floating-pane--confirm'), active: document.activeElement?.outerHTML?.slice(0, 120)}));
    pressEscape(document.activeElement);
    await sleep(100);
    ok('canceling minimized lore close confirm restores minimized state and keeps drafts/keys',
      !q('[data-lore-close-confirm-dialog]', minOpen.pane)
      && q('.byobu-floating-body', minOpen.pane)?.hidden === true
      && getComputedStyle(q('.byobu-floating-body', minOpen.pane)).display === 'none'
      && minOpen.pane.classList.contains('byobu-floating-pane--min')
      && !minOpen.pane.classList.contains('byobu-floating-pane--confirm')
      && json(loreSnapshot(minOpen.body)) === json(beforeMin),
      json({hidden: q('.byobu-floating-body', minOpen.pane)?.hidden, after: loreSnapshot(minOpen.body)}));
    // Target change while lore is minimized still consults the guard; cancel keeps minimized state.
    selectValue(q('[data-translation-target]', minOpen.script), 'en');
    await waitFor(() => q('[data-translation-confirm-dialog]', minOpen.script), 'minimized lore target confirm');
    await sleep(60);
    click(q('[data-translation-confirm-cancel]', minOpen.script));
    await sleep(70);
    ok('target change with minimized lore drafts asks; cancel keeps ja, minimized window and drafts',
      q('[data-translation-target]', minOpen.script)?.value === 'ja'
      && minOpen.pane.classList.contains('byobu-floating-pane--min')
      && json(loreSnapshot(minOpen.body)) === json(beforeMin),
      json({target: q('[data-translation-target]', minOpen.script)?.value, min: minOpen.pane.classList.contains('byobu-floating-pane--min')}));
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 6. Lore close confirm focus trap and return focus to the originating input.
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    const {pane, body} = await openLore();
    await createLoreDraftManual(body);
    await editLoreDraft(body);
    const before = loreSnapshot(body);
    const editor = qa('[data-lore-content]', body)[0];
    editor.focus();
    click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
    await waitFor(() => q('[data-lore-close-confirm-dialog]', pane), 'lore close confirm');
    await sleep(70);
    ok('lore close confirm traps initial focus on cancel and makes background panes inert',
      q('[data-lore-close-confirm-dialog]', pane)?.contains(document.activeElement)
      && document.activeElement?.hasAttribute('data-lore-close-cancel')
      && q('[data-lore-pane="work"]', body)?.inert === true,
      json({active: document.activeElement?.outerHTML?.slice(0, 120), inert: q('[data-lore-pane="work"]', body)?.inert}));
    pressTab(false);
    await sleep(25);
    const closeTab1 = document.activeElement?.hasAttribute('data-lore-close-confirm');
    pressTab(false);
    await sleep(25);
    const closeTab2 = document.activeElement?.hasAttribute('data-lore-close-cancel');
    pressTab(true);
    await sleep(25);
    const closeShiftTab = document.activeElement?.hasAttribute('data-lore-close-confirm');
    ok('lore close confirm cycles Tab/Shift+Tab inside and cannot reach the shelf or script',
      closeTab1 && closeTab2 && closeShiftTab,
      json({closeTab1, closeTab2, closeShiftTab}));
    // Reverse order from the first control with Shift+Tab wraps to the last.
    click(q('[data-lore-close-cancel]', pane));
    await sleep(70);
    ok('canceling lore close confirm returns focus to the edited input and keeps drafts/keys',
      !q('[data-lore-close-confirm-dialog]', pane)
      && document.activeElement === editor
      && json(loreSnapshot(body)) === json(before),
      json({active: document.activeElement === editor, after: loreSnapshot(body)}));
    cleanupMount();
  }
}

let realKeyBody = null, realKeyPane = null, realKeyEditor = null, realKeyBefore = '';

export async function prepareRealKeyTrap() {
  await ensureModules();
  installFetch();
  await mountPanel('ja');
  const {pane, body} = await openLore();
  await createLoreDraftManual(body);
  await editLoreDraft(body);
  realKeyPane = pane;
  realKeyBody = body;
  realKeyEditor = qa('[data-lore-content]', body)[0];
  realKeyBefore = json(loreSnapshot(body));
  realKeyEditor.focus();
  click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
  await waitFor(() => q('[data-lore-close-confirm-dialog]', pane), 'real key close confirm');
  await sleep(140);
  return checkRealKeyTrap('prepared');
}

export function checkRealKeyTrap(stage) {
  const dialog = q('[data-lore-close-confirm-dialog]', realKeyPane || document);
  const active = document.activeElement;
  return {
    stage,
    dialog: !!dialog,
    activeCancel: !!active && active.hasAttribute('data-lore-close-cancel'),
    activeConfirm: !!active && active.hasAttribute('data-lore-close-confirm'),
    inside: !!dialog && !!active && dialog.contains(active),
    editorFocus: active === realKeyEditor,
    snapshotSame: !!realKeyBody && json(loreSnapshot(realKeyBody)) === realKeyBefore,
    pathname: location.pathname,
  };
}

export async function cleanupRealKeyTrap() {
  cleanupMount();
  return true;
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await ensureModules();
    await resetApp();
    installFetch();
    await runDraftSuite(ok);
    const external = window.__r3safeExternalFetches || [];
    ok('browser QA made no external network requests', external.length === 0, json(external));
    notes.push('r3safe draft protection browser QA with React ' + (React.version || 'unknown'));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    cleanupMount();
  }
  return {checks, failed, notes};
}

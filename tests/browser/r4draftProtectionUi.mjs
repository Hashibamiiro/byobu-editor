// Browser QA for r4 draft protections: line switch, info-only, save /
// save-and-close, minimized lore while switching body method to PLaMo,
// external-AI inspection re-press, change failure safety, kept-row notices.
// Synthetic fixtures only: PLaMo is served by an in-page fetch double and all
// other external network is rejected. No real APIs, TTS, LLM or PLaMo server.
let db, useViewerStore, useScriptNav, scriptNavMod, runtime;
let React = null, ReactDOM = null;
let root = null, host = null;
let realFetch = null;
let plamoCalls = [];
let plamoQueue = [];
let llmQueue = [];
const workId = 'work-r4safe-ui';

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
  if (!scriptNavMod) scriptNavMod = await appImport('/src/store/scriptNav.ts');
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

function plamoResponse(content) {
  return new Response(JSON.stringify({choices: [{finish_reason: 'stop', message: {content}}]}), {
    status: 200, headers: {'Content-Type': 'application/json'},
  });
}

const PLAMO_MAP = {
  'The Moon rises.': '月が昇る。',
  'Snow falls.': '雪が降る。',
  'A hero wields {{char}} and %s.': '英雄は{{char}}と%sを振るう。',
  'A villain waits.\\nIn the dark.': '悪役が待つ。\\n暗闇の中。',
};

function installFetch() {
  if (!realFetch) realFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input?.url ?? String(input));
    if (/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):8093\/v1\/chat\/completions$/.test(url)) {
      const body = JSON.parse(init.body || '{}');
      const source = body.messages?.at(-1)?.content ?? '';
      plamoCalls.push({source});
      const mode = plamoQueue.shift();
      if (mode && mode.error) return Promise.resolve(new Response('fail', {status: mode.error}));
      return Promise.resolve(plamoResponse(mode?.text ?? PLAMO_MAP[source] ?? source));
    }
    if (url.includes('/mock-llm/')) {
      const prompt = JSON.parse(init.body || '{}')?.messages?.[0]?.content ?? '';
      const data = prompt.match(/<<<TRANSLATION_DATA_BEGIN>>>\n([\s\S]*?)\n<<<TRANSLATION_DATA_END>>>/)?.[1];
      const texts = llmQueue.shift() ?? [];
      const rows = (JSON.parse(data ?? '{}').rows ?? []).map((r, i) => ({index: r.index, text: texts[i]}));
      return Promise.resolve(plamoResponse(JSON.stringify({rows})));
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
    name: 'R4 Safe UI検証',
    fileName: 'R4SafeUI.charx',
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
              content: 'A villain waits.\\nIn the dark.',
              enabled: true, constant: false, caseSensitive: false,
              position: 'before_history', depth: 2, order: 20,
            },
          ],
          byobuTerms: {
            ja: [
              {source: 'Hero', target: '勇者', reading: 'PRIVATE_HERO_READING'},
              {source: 'sword', target: '剣', reading: 'PRIVATE_SWORD_READING'},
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
  runtime.setLanguage('ja', {persist: false});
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
  host.id = 'r4safe-panel-host';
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
    {index: 1, text: '悪役が待つ。\\n暗闇の中。'},
  ],
});

function loreSnapshot(body = document) {
  return qa('[data-lore-draft]', body).map(row => ({
    content: q('[data-lore-content]', row)?.value ?? '',
    manual: q('[data-lore-key-add]', row)?.value ?? '',
    keys: q('[data-lore-additions]', row)?.textContent ?? '',
  }));
}

function bodySnapshot(scope) {
  return qa('[data-translation-edit]', scope).map(el => el.value);
}

async function createLoreDraftManual(body, edit = true) {
  setInputValue(q('[data-lore-reply]', body), LORE_VALID_REPLY);
  await sleep(40);
  click(q('[data-lore-check]', body));
  await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore drafts');
  await sleep(50);
  if (edit) {
    setInputValue(qa('[data-lore-content]', body)[0], '手修正は{{char}}と%sを振るう。');
    setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
    await sleep(60);
  }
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
  await sleep(80);
  useScriptNav.setState({open: true, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  host = document.createElement('div');
  host.id = 'r4safe-script-host';
  document.body.appendChild(host);
  const {ScriptEditor} = await appImport('/src/components/LeftPane/ScriptEditor.tsx');
  function Host() {
    const open = useScriptNav(s => s.open);
    const current = useViewerStore(s => s.activeCartridge);
    return open && current ? React.createElement(ScriptEditor, {work: current}) : null;
  }
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(Host));
  const script = await waitFor(() => q('dialog.script-editor', host), 'script editor');
  await waitFor(() => q('[data-translation-open]', script), 'translation launcher in script');
  return {script, work};
}

async function openTranslation(script) {
  click(q('[data-translation-open]', script));
  await waitFor(() => q('[data-translation-target]', script), 'translation form');
  const all = q('[data-translation-all]', script);
  if (all) {
    click(all);
    await sleep(70);
  }
}

async function addBodyDrafts(script, edit = true) {
  selectValue(q('[data-translation-method]', script), 'plamo');
  await waitFor(() => q('[data-plamo-run]', script), 'body plamo run');
  await sleep(60);
  click(q('[data-plamo-run]', script));
  await waitFor(() => qa('[data-translation-edit]', script).length === 2 && !q('[data-plamo-abort]', script), 'body drafts');
  await sleep(70);
  if (edit) {
    setInputValue(qa('[data-translation-edit]', script)[0], '手修正の月。');
    await sleep(60);
  }
}

function snapshot(script) {
  return {
    index: useScriptNav.getState().index,
    bodyDrafts: script ? bodySnapshot(script) : [],
    loreDrafts: loreSnapshot(),
    panelOpen: script ? q('[data-translation-open]', script)?.getAttribute('aria-expanded') : null,
    lorePane: !!q('.byobu-floating-pane.lore-translate-window'),
    confirm: !!q('[data-translation-confirm-dialog]'),
    confirmReason: q('[data-translation-confirm-dialog]')?.getAttribute('data-confirm-reason') ?? null,
    scriptOpen: !!q('dialog.script-editor'),
    infoOnly: q('[data-info-only-status]')?.getAttribute('data-info-only-status') ?? null,
    loreMin: q('.byobu-floating-pane.lore-translate-window')?.classList.contains('byobu-floating-pane--min') ?? null,
  };
}

async function openScriptWithDrafts({lore = true, body = true, minimizeLore = false} = {}) {
  const {script, work} = await mountScript();
  await openTranslation(script);
  if (body) await addBodyDrafts(script);
  let pane = null, bodyEl = null;
  if (lore) {
    ({pane, body: bodyEl} = await openLore(script));
    await createLoreDraftManual(bodyEl);
    if (minimizeLore) {
      click(q('.byobu-floating-actions [aria-label="最小化"]', pane));
      await waitFor(() => q('.byobu-floating-body', pane)?.hidden === true, 'lore minimized');
      await sleep(80);
    }
  }
  return {script, work, pane, body: bodyEl};
}

async function runDraftSuite(ok, notes) {
  // -------------------------------------------------------------------------
  // 1. Simple line switch keeps body + lore drafts without confirmation.
  // -------------------------------------------------------------------------
  {
    const {script} = await openScriptWithDrafts();
    const before = snapshot(script);
    scriptNavMod.selectScriptLine(1);
    await sleep(320);
    const moved = snapshot(host.querySelector('dialog.script-editor'));
    ok('line switch keeps body drafts, lore drafts and open panels without a confirmation',
      moved.index === 1 && !moved.confirm && moved.panelOpen === 'true' && moved.lorePane
      && json(moved.bodyDrafts) === json(before.bodyDrafts)
      && json(moved.loreDrafts) === json(before.loreDrafts),
      json({before, moved}));
    scriptNavMod.selectScriptLine(0);
    await sleep(200);
    const back = snapshot(host.querySelector('dialog.script-editor'));
    ok('switching back still preserves the same drafts (no remount)',
      json(back.bodyDrafts) === json(before.bodyDrafts)
      && json(back.loreDrafts) === json(before.loreDrafts) && !back.confirm,
      json({before, back}));
    notes.push(['scenario1', {before, moved, back}]);
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 1b. Structural line move asks first; cancel keeps, confirm discards + moves
  // -------------------------------------------------------------------------
  {
    const {script} = await openScriptWithDrafts({lore: false});
    const before = bodySnapshot(script);
    const linesBefore = ((await db.cartridges.get(workId))?.card?.data?.extensions?.byobu?.lines ?? []).map(l => l.lineId);
    click(q('[data-move-open]', script));
    await waitFor(() => q('[data-move-dialog]', script), 'move dialog');
    click(q('[data-move-down]', script));
    await sleep(120);
    const optin = q('[data-offstage-optin]', script);
    if (optin && !optin.checked) {
      optin.click();
      await sleep(80);
    }
    click(q('[data-move-confirm]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'structural move confirm');
    ok('structural line move with body drafts asks before changing the script',
      q('[data-translation-confirm-dialog]', script)?.getAttribute('data-confirm-reason') === 'structure'
      && q('[data-translation-confirm-dialog]', script)?.textContent.includes('行'),
      q('[data-translation-confirm-dialog]', script)?.textContent ?? '');
    click(q('[data-translation-confirm-cancel]', script));
    await sleep(120);
    const linesAfterCancel = ((await db.cartridges.get(workId))?.card?.data?.extensions?.byobu?.lines ?? []).map(l => l.lineId);
    ok('canceling structural move keeps line order, move dialog and body drafts',
      json(linesAfterCancel) === json(linesBefore)
      && !!q('[data-move-dialog]', script)
      && json(bodySnapshot(script)) === json(before),
      json({linesBefore, linesAfterCancel, drafts: bodySnapshot(script)}));
    click(q('[data-move-confirm]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'structural move confirm 2');
    click(q('[data-translation-confirm-discard]', script));
    await waitFor(() => useViewerStore.getState().notice === '行を移動しました。', 'move applied');
    await sleep(120);
    const linesAfter = ((await db.cartridges.get(workId))?.card?.data?.extensions?.byobu?.lines ?? []).map(l => l.lineId);
    ok('confirming structural move applies the new order, clears body drafts and closes the dialog',
      json(linesAfter) === json([...linesBefore].reverse())
      && bodySnapshot(script).length === 0
      && !q('[data-move-dialog]', script)
      && !!q('dialog.script-editor', host),
      json({linesBefore, linesAfter, drafts: bodySnapshot(script), moveDialog: !!q('[data-move-dialog]', script)}));
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 2. Info-only toggle confirms; cancel keeps; confirm discards; failure keeps
  // -------------------------------------------------------------------------
  {
    const {script} = await openScriptWithDrafts();
    const before = snapshot(script);
    click(q('[data-info-only-toggle]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'info-only confirm');
    await sleep(60);
    const dialog = q('[data-translation-confirm-dialog]', script);
    ok('info-only toggle with body drafts asks before changing the line',
      dialog?.getAttribute('data-confirm-reason') === 'info-only'
      && dialog.textContent.includes('情報のみ'),
      json({reason: dialog?.getAttribute('data-confirm-reason'), text: dialog?.textContent?.slice(0, 120)}));
    click(q('[data-translation-confirm-cancel]', script));
    await sleep(70);
    const canceled = snapshot(host.querySelector('dialog.script-editor'));
    ok('canceling info-only keeps drafts, lore and the original normal line',
      !canceled.confirm && canceled.infoOnly === 'normal'
      && json(canceled.bodyDrafts) === json(before.bodyDrafts)
      && json(canceled.loreDrafts) === json(before.loreDrafts),
      json({before, canceled}));

    click(q('[data-info-only-toggle]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'info-only confirm 2');
    click(q('[data-translation-confirm-discard]', script));
    await waitFor(() => q('[data-info-only-status]', script)?.getAttribute('data-info-only-status') === 'active', 'info-only applied');
    await sleep(120);
    const applied = snapshot(host.querySelector('dialog.script-editor'));
    ok('confirming info-only applies it, clears body drafts and keeps lore drafts',
      applied.infoOnly === 'active' && applied.bodyDrafts.length === 0
      && json(applied.loreDrafts) === json(before.loreDrafts) && applied.scriptOpen,
      json({applied}));
    notes.push(['scenario2', {before, canceled, applied}]);
    cleanupMount();
  }
  {
    const {script} = await openScriptWithDrafts({lore: false});
    const before = bodySnapshot(script);
    const original = useViewerStore.getState().setLineInfoOnly;
    useViewerStore.setState({setLineInfoOnly: async () => { throw Error('モック保存失敗'); }});
    try {
      click(q('[data-info-only-toggle]', script));
      await waitFor(() => q('[data-translation-confirm-dialog]', script), 'info-only confirm fail');
      click(q('[data-translation-confirm-discard]', script));
      await waitFor(() => /モック保存失敗/.test(script.textContent || ''), 'info-only failure error');
      await sleep(100);
      ok('failed info-only change keeps the body drafts and does not flip the line',
        json(bodySnapshot(script)) === json(before)
        && q('[data-info-only-status]', script)?.getAttribute('data-info-only-status') === 'normal'
        && !!q('dialog.script-editor', host) && !!q('[data-translation-edit]', script),
        json({before, after: bodySnapshot(script), status: q('[data-info-only-status]', script)?.getAttribute('data-info-only-status')}));
    } finally {
      useViewerStore.setState({setLineInfoOnly: original});
      cleanupMount();
    }
  }

  // -------------------------------------------------------------------------
  // 3. Save with drafts: confirm after saving, cancel keeps, failure keeps
  // -------------------------------------------------------------------------
  {
    const {script} = await openScriptWithDrafts({lore: false});
    const before = bodySnapshot(script);
    setInputValue(q('textarea[aria-label="本文"]', script), 'The Moon rises!!');
    await waitFor(() => script.getAttribute('data-dirty') === 'true', 'script dirty');
    click(q('[data-script-save]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'save draft confirm');
    await sleep(120);
    const saved = (await db.cartridges.get(workId))?.card?.data?.extensions?.byobu?.lines?.[0]?.text;
    ok('save with drafts persists the script first and then asks about discarding drafts',
      saved === 'The Moon rises!!'
      && q('[data-translation-confirm-dialog]', script)?.getAttribute('data-confirm-reason') === 'script-close'
      && json(bodySnapshot(script)) === json(before),
      json({saved, reason: q('[data-translation-confirm-dialog]', script)?.getAttribute('data-confirm-reason')}));
    click(q('[data-translation-confirm-cancel]', script));
    await sleep(120);
    const afterCancel = snapshot(host.querySelector('dialog.script-editor'));
    const stale = q('[data-translation-stale]', script);
    const saveBtn = q('[data-translation-save]', script);
    ok('canceling the post-save draft discard keeps the editor open and drafts intact',
      afterCancel.scriptOpen && afterCancel.panelOpen === 'true'
      && json(afterCancel.bodyDrafts) === json(before),
      json({afterCancel}));
    ok('a draft whose saved source text changed is marked stale and cannot be applied',
      !!stale && saveBtn?.disabled === true,
      json({stale: stale?.textContent ?? null, disabled: saveBtn?.disabled ?? null}));
    cleanupMount();
  }
  {
    const {script} = await openScriptWithDrafts({lore: false});
    setInputValue(q('textarea[aria-label="本文"]', script), 'The Moon rises!!');
    await waitFor(() => script.getAttribute('data-dirty') === 'true', 'script dirty 2');
    click(q('[data-script-save]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'save draft confirm 2');
    click(q('[data-translation-confirm-discard]', script));
    await waitFor(() => !q('dialog.script-editor', host), 'script closed after save discard');
    ok('confirming the post-save discard closes the saved editor',
      useScriptNav.getState().open === false && !q('[data-translation-edit]', host),
      json({open: useScriptNav.getState().open}));
    cleanupMount();
  }
  {
    const {script} = await openScriptWithDrafts({lore: false});
    const before = bodySnapshot(script);
    const original = useViewerStore.getState().saveScriptText;
    useViewerStore.setState({saveScriptText: async () => { throw Error('モック保存失敗'); }});
    try {
      setInputValue(q('textarea[aria-label="本文"]', script), 'The Moon rises!!');
      await waitFor(() => script.getAttribute('data-dirty') === 'true', 'script dirty fail');
      click(q('[data-script-save]', script));
      await waitFor(() => /モック保存失敗/.test(script.textContent || ''), 'save failure error');
      await sleep(100);
      const dbText = (await db.cartridges.get(workId))?.card?.data?.extensions?.byobu?.lines?.[0]?.text;
      ok('failed save keeps drafts, edits, the open editor and shows no discard prompt',
        json(bodySnapshot(script)) === json(before)
        && script.getAttribute('data-dirty') === 'true'
        && !q('[data-translation-confirm-dialog]', script)
        && dbText === 'The Moon rises.',
        json({drafts: bodySnapshot(script), dirty: script.getAttribute('data-dirty'), dbText}));
    } finally {
      useViewerStore.setState({saveScriptText: original});
      cleanupMount();
    }
  }

  // -------------------------------------------------------------------------
  // 4. Save-and-close from the dirty-script confirm
  // -------------------------------------------------------------------------
  {
    const {script} = await openScriptWithDrafts();
    const before = snapshot(script);
    setInputValue(q('textarea[aria-label="本文"]', script), 'The Moon rises!!');
    await waitFor(() => script.getAttribute('data-dirty') === 'true', 'dirty for save-close');
    click(q('button[aria-label="台本編集を閉じる"]', script));
    await waitFor(() => q('.script-confirm[aria-label="未保存の変更"]', script), 'dirty confirm');
    const note = q('[data-confirm-draft-note]', script);
    ok('dirty script close notes the unsaved translation drafts', !!note && note.textContent.includes('翻訳'), note?.textContent ?? '');
    click(q('[data-confirm-save]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'save-close child confirm');
    await sleep(120);
    const savedText = (await db.cartridges.get(workId))?.card?.data?.extensions?.byobu?.lines?.[0]?.text;
    ok('save-and-close persists the script and then asks about translation drafts',
      savedText === 'The Moon rises!!'
      && json(bodySnapshot(script)) === json(before.bodyDrafts)
      && json(loreSnapshot()) === json(before.loreDrafts),
      json({savedText, reason: q('[data-translation-confirm-dialog]', script)?.getAttribute('data-confirm-reason')}));
    click(q('[data-translation-confirm-cancel]', script));
    await sleep(120);
    const afterCancel = snapshot(host.querySelector('dialog.script-editor'));
    ok('canceling save-and-close keeps the saved editor open with drafts and lore',
      afterCancel.scriptOpen && afterCancel.panelOpen === 'true' && afterCancel.lorePane
      && json(afterCancel.bodyDrafts) === json(before.bodyDrafts)
      && json(afterCancel.loreDrafts) === json(before.loreDrafts),
      json({afterCancel}));
    cleanupMount();
  }
  {
    const {script} = await openScriptWithDrafts();
    setInputValue(q('textarea[aria-label="本文"]', script), 'The Moon rises!!');
    await waitFor(() => script.getAttribute('data-dirty') === 'true', 'dirty for save-close 2');
    click(q('button[aria-label="台本編集を閉じる"]', script));
    await waitFor(() => q('.script-confirm[aria-label="未保存の変更"]', script), 'dirty confirm 2');
    click(q('[data-confirm-save]', script));
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'save-close child confirm 2');
    click(q('[data-translation-confirm-discard]', script));
    await waitFor(() => !q('dialog.script-editor', host), 'script closed after save-close discard');
    ok('confirming save-and-close draft discard closes script and lore window',
      useScriptNav.getState().open === false && !q('.lore-translate-window'),
      json({open: useScriptNav.getState().open, lore: !!q('.lore-translate-window')}));
    cleanupMount();
  }
  {
    const {script} = await openScriptWithDrafts({lore: false});
    const before = bodySnapshot(script);
    const original = useViewerStore.getState().saveScriptText;
    useViewerStore.setState({saveScriptText: async () => { throw Error('モック保存失敗'); }});
    try {
      setInputValue(q('textarea[aria-label="本文"]', script), 'The Moon rises!!');
      await waitFor(() => script.getAttribute('data-dirty') === 'true', 'dirty fail save-close');
      click(q('button[aria-label="台本編集を閉じる"]', script));
      await waitFor(() => q('.script-confirm[aria-label="未保存の変更"]', script), 'dirty confirm fail');
      click(q('[data-confirm-save]', script));
      await waitFor(() => /モック保存失敗/.test(script.textContent || ''), 'save-close failure error');
      await sleep(100);
      ok('failed save-and-close keeps the confirm dialog, drafts and dirty edits',
        !!q('.script-confirm[aria-label="未保存の変更"]', script)
        && !!q('dialog.script-editor', host)
        && script.getAttribute('data-dirty') === 'true'
        && json(bodySnapshot(script)) === json(before),
        json({dirty: script.getAttribute('data-dirty'), drafts: bodySnapshot(script), confirm: !!q('.script-confirm[aria-label="未保存の変更"]', script)}));
    } finally {
      useViewerStore.setState({saveScriptText: original});
      cleanupMount();
    }
  }

  // -------------------------------------------------------------------------
  // 5. Minimized lore drafts while changing the body method to PLaMo
  // -------------------------------------------------------------------------
  {
    const {script, pane, body} = await openScriptWithDrafts({body: false, minimizeLore: true});
    const before = {lore: loreSnapshot(body), min: pane.classList.contains('byobu-floating-pane--min')};
    selectValue(q('[data-translation-method]', script), 'plamo');
    await waitFor(() => q('[data-plamo-run]', script), 'body plamo ready');
    await sleep(150);
    const after = {
      method: q('[data-translation-method]', script)?.value,
      target: q('[data-translation-target]', script)?.value,
      confirm: !!q('[data-translation-confirm-dialog]', script),
      lore: loreSnapshot(body),
      min: pane.classList.contains('byobu-floating-pane--min'),
    };
    ok('switching the body method to PLaMo with ja target keeps minimized lore drafts untouched',
      after.method === 'plamo' && after.target === 'ja' && !after.confirm
      && after.min && json(after.lore) === json(before.lore),
      json({before, after}));
    cleanupMount();
  }
  {
    const {script, pane, body} = await openScriptWithDrafts({body: false, lore: false, minimizeLore: false});
    selectValue(q('[data-translation-target]', script), 'en');
    await sleep(120);
    const opened = await openLore(script);
    await createLoreDraftManual(opened.body);
    click(q('.byobu-floating-actions [aria-label="最小化"]', opened.pane));
    await waitFor(() => q('.byobu-floating-body', opened.pane)?.hidden === true, 'lore minimized for target');
    await sleep(80);
    const before = {lore: loreSnapshot(opened.body), min: opened.pane.classList.contains('byobu-floating-pane--min')};
    selectValue(q('[data-translation-method]', script), 'plamo');
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'plamo target confirm');
    const dialog = q('[data-translation-confirm-dialog]', script);
    ok('PLaMo method that changes the target language asks first while lore is minimized',
      dialog?.getAttribute('data-confirm-reason') === 'method-target'
      && q('[data-translation-method]', script)?.value === 'external'
      && q('[data-translation-target]', script)?.value === 'en'
      && opened.pane.classList.contains('byobu-floating-pane--min')
      && json(loreSnapshot(opened.body)) === json(before.lore),
      json({reason: dialog?.getAttribute('data-confirm-reason'), method: q('[data-translation-method]', script)?.value, target: q('[data-translation-target]', script)?.value, before}));
    click(q('[data-translation-confirm-cancel]', script));
    await sleep(100);
    ok('canceling the PLaMo target change keeps method, target, minimized lore and drafts',
      q('[data-translation-method]', script)?.value === 'external'
      && q('[data-translation-target]', script)?.value === 'en'
      && opened.pane.classList.contains('byobu-floating-pane--min')
      && json(loreSnapshot(opened.body)) === json(before.lore)
      && !q('[data-translation-confirm-dialog]', script),
      json({method: q('[data-translation-method]', script)?.value, target: q('[data-translation-target]', script)?.value, lore: loreSnapshot(opened.body)}));
    selectValue(q('[data-translation-method]', script), 'plamo');
    await waitFor(() => q('[data-translation-confirm-dialog]', script), 'plamo target confirm 2');
    click(q('[data-translation-confirm-discard]', script));
    await waitFor(() => q('[data-translation-method]', script)?.value === 'plamo' && q('[data-translation-target]', script)?.value === 'ja', 'plamo applied');
    await waitFor(() => q('[data-lore-window]') && qa('[data-lore-draft]').length === 0, 'lore reset');
    ok('confirming the PLaMo target change applies ja and clears lore drafts',
      q('[data-translation-method]', script)?.value === 'plamo'
      && q('[data-translation-target]', script)?.value === 'ja'
      && qa('[data-lore-draft]').length === 0,
      json({method: q('[data-translation-method]', script)?.value, target: q('[data-translation-target]', script)?.value, drafts: qa('[data-lore-draft]').length}));
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 6. External AI inspection re-press asks; cancel keeps; invalid parse keeps
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    const reply = () => q('[data-translation-reply]', host);
    setInputValue(reply(), JSON.stringify({rows: [{index: 0, text: '月が昇る。'}, {index: 1, text: '雪が降る。'}]}));
    await sleep(40);
    click(q('[data-translation-check]', host));
    await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'body external drafts');
    setInputValue(qa('[data-translation-edit]', host)[0], '手修正X');
    await sleep(50);
    click(q('[data-translation-check]', host));
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'body inspect confirm');
    ok('re-pressing external-AI check with drafts asks before replacing them',
      q('[data-translation-confirm-dialog]', host)?.getAttribute('data-confirm-reason') === 'reply'
      && qa('[data-translation-edit]', host)[0]?.value === '手修正X',
      json({reason: q('[data-translation-confirm-dialog]', host)?.getAttribute('data-confirm-reason')}));
    click(q('[data-translation-confirm-cancel]', host));
    await sleep(70);
    ok('canceling the inspect re-press keeps the hand-edited draft',
      !q('[data-translation-confirm-dialog]', host)
      && qa('[data-translation-edit]', host)[0]?.value === '手修正X',
      json(bodySnapshot(host)));

    click(q('[data-translation-check]', host));
    await waitFor(() => q('[data-translation-confirm-dialog]', host), 'body inspect confirm 2');
    click(q('[data-translation-confirm-discard]', host));
    await waitFor(() => qa('[data-translation-edit]', host)[0]?.value === '月が昇る。', 'body inspect applied');
    ok('confirming the inspect re-press applies the new reply',
      json(bodySnapshot(host)) === json(['月が昇る。', '雪が降る。']),
      json(bodySnapshot(host)));

    // Invalid replacement reports an error directly and keeps the edited draft.
    setInputValue(qa('[data-translation-edit]', host)[0], '手修正Y');
    setInputValue(reply(), '{broken');
    await sleep(50);
    click(q('[data-translation-check]', host));
    await waitFor(() => /翻訳結果/.test(qa('[role="alert"]', host).map(e => e.textContent).join(' ')), 'invalid reply error');
    await sleep(120);
    ok('failed inspect replacement keeps the previous edited drafts, shows an error and opens no confirm',
      qa('[data-translation-edit]', host)[0]?.value === '手修正Y'
      && !q('[data-translation-confirm-dialog]', host)
      && !!q('[role="alert"]', host),
      json({drafts: bodySnapshot(host), alerts: qa('[role="alert"]', host).map(e => e.textContent)}));
    cleanupMount();
  }
  {
    await mountPanel('ja');
    const {pane, body} = await openLore();
    await createLoreDraftManual(body);
    const before = loreSnapshot(body);
    click(q('[data-lore-check]', body));
    await waitFor(() => q('[data-lore-change-confirm-dialog]', body), 'lore inspect confirm');
    ok('re-pressing lore check with drafts asks before replacing them',
      q('[data-lore-change-confirm-dialog]', body)?.textContent.includes('確認し直す'),
      q('[data-lore-change-confirm-dialog]', body)?.textContent ?? '');
    click(q('[data-lore-change-cancel]', body));
    await sleep(70);
    ok('canceling lore inspect re-press keeps edited drafts and keys',
      !q('[data-lore-change-confirm-dialog]', body) && json(loreSnapshot(body)) === json(before),
      json({before, after: loreSnapshot(body)}));
    click(q('[data-lore-check]', body));
    await waitFor(() => q('[data-lore-change-confirm-dialog]', body), 'lore inspect confirm 2');
    click(q('[data-lore-change-confirm]', body));
    await sleep(120);
    const after = loreSnapshot(body);
    ok('confirming lore inspect re-press applies the parsed reply',
      after[0].content === '英雄は{{char}}と%sを振るう。' && after[0].manual === '',
      json(after));
    await closeLoreWindow(pane);
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 7. Kept-row notices for body and lore retries in ja and en
  // -------------------------------------------------------------------------
  {
    await mountPanel('ja');
    selectValue(q('[data-translation-method]', host), 'plamo');
    await waitFor(() => q('[data-plamo-run]', host), 'body plamo run kept');
    plamoQueue = [{type: 'success'}, {type: 'success'}];
    click(q('[data-plamo-run]', host));
    await waitFor(() => qa('[data-translation-edit]', host).length === 2 && !q('[data-plamo-abort]', host), 'body run1 kept');
    await sleep(80);
    setInputValue(qa('[data-translation-edit]', host)[0], '手修正の月。');
    await sleep(50);
    plamoQueue = [{type: 'success', text: '新しい月。'}, {type: 'success', text: '新しい雪。'}];
    click(q('[data-plamo-run]', host));
    await waitFor(() => q('[data-plamo-run]', host) && qa('[data-translation-edit]', host)[1]?.value === '新しい雪。', 'body run2 kept');
    await sleep(80);
    const notice = q('[data-kept-rows]', host);
    ok('body PLaMo retry shows which rows were kept',
      !!notice && notice.textContent.includes('1') && notice.textContent.includes('更新しなかった行')
      && qa('[data-translation-edit]', host)[0]?.value === '手修正の月。',
      json({notice: notice?.textContent ?? null, drafts: bodySnapshot(host)}));
    runtime.setLanguage('en', {persist: false});
    await sleep(250);
    ok('body kept-row notice switches to English',
      /kept/i.test(q('[data-kept-rows]', host)?.textContent ?? '')
      && !/更新しなかった/.test(q('[data-kept-rows]', host)?.textContent ?? ''),
      q('[data-kept-rows]', host)?.textContent ?? '');
    cleanupMount();
  }
  {
    await mountPanel('ja');
    const {pane, body} = await openLore();
    selectValue(q('[data-lore-method]', body), 'plamo');
    await waitFor(() => q('[data-plamo-run]', body), 'lore plamo run kept');
    const runLore = async queue => {
      plamoQueue = queue;
      await waitFor(() => q('[data-plamo-run]', body), 'lore run ready');
      click(q('[data-plamo-run]', body));
      await sleep(60);
      await waitFor(() => q('[data-plamo-run]', body) && !q('[data-plamo-abort]', body), 'lore run settled');
      await sleep(100);
    };
    await runLore([{type: 'success'}, {type: 'success'}]);
    await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'lore kept drafts');
    setInputValue(qa('[data-lore-content]', body)[0], '手修正は{{char}}と%sを振るう。');
    setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
    await sleep(60);
    await runLore([{type: 'success', text: '新しい英雄は{{char}}と%sを振るう。'}, {type: 'success', text: '新・悪役が待つ。\\n暗闇の中。'}]);
    const notice = q('[data-lore-kept-rows]', body);
    ok('lore PLaMo retry shows which rows were kept',
      !!notice && notice.textContent.includes('1') && notice.textContent.includes('更新しなかった行')
      && qa('[data-lore-content]', body)[0]?.value === '手修正は{{char}}と%sを振るう。',
      json({notice: notice?.textContent ?? null, after: loreSnapshot(body)}));
    await closeLoreWindow(pane);
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 7b. r6: an API retry never erases hand edits without asking
  // -------------------------------------------------------------------------
  {
    localStorage.setItem('byobu:llm-config:v1', JSON.stringify({activePresetId: 'mock', autoSpeak: false, stageTagGuide: false,
      presets: [{id: 'mock', name: 'Mock', baseUrl: `${location.origin}/mock-llm/v1`, model: 'm', temperature: 0, maxTokens: 512, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: ''}]}));
    const sendApi = async scope => {
      click(await waitFor(() => q('[data-translation-api-send]', scope), 'api send'));
      click(await waitFor(() => q('[data-translation-api-confirm-send]', scope), 'api confirm'));
      await waitFor(() => !q('[data-translation-api-confirm-send]', scope), 'api confirm closed');
      await sleep(250);
    };
    await mountPanel('ja');
    selectValue(q('[data-translation-method]', host), 'api');
    llmQueue = [['月が昇る。', '雪が降る。'], ['新A。', '新B。'], ['三A。', '三B。'], ['四A。', '四B。']];
    await sendApi(host);
    await waitFor(() => qa('[data-translation-edit]', host).length === 2, 'api drafts');
    await sendApi(host);
    ok('untouched API drafts are refreshed without a prompt',
      !q('[data-translation-confirm-dialog]', host) && qa('[data-translation-edit]', host)[0].value === '新A。', json(bodySnapshot(host)));
    setInputValue(qa('[data-translation-edit]', host)[0], '手修正API。');
    await sleep(60);
    await sendApi(host);
    ok('API retry over a hand edit asks first and keeps it meanwhile',
      !!q('[data-translation-confirm-dialog]', host) && qa('[data-translation-edit]', host)[0].value === '手修正API。', json(bodySnapshot(host)));
    click(q('[data-translation-confirm-cancel]', host));
    await sleep(120);
    ok('cancelling keeps the hand edit and leaves the received reply in the reply box',
      qa('[data-translation-edit]', host)[0].value === '手修正API。' && q('[data-translation-reply]', host).value.includes('三A。'), q('[data-translation-reply]', host)?.value);
    await sendApi(host);
    click(await waitFor(() => q('[data-translation-confirm-discard]', host), 'api replace confirm'));
    await waitFor(() => qa('[data-translation-edit]', host)[0]?.value === '四A。', 'api replaced');
    ok('confirming replaces the drafts with the new reply', qa('[data-translation-edit]', host)[1].value === '四B。');
    cleanupMount();
    await mountPanel('ja');
    const {pane, body} = await openLore();
    selectValue(q('[data-lore-method]', body), 'api');
    llmQueue = [['英雄は{{char}}と%sを振るう。', '悪役が待つ。\\\\n暗闇の中。'], ['新英雄は{{char}}と%sを振るう。', '新悪役が待つ。\\\\n暗闇の中。']];
    await sendApi(body);
    await waitFor(() => qa('[data-lore-draft]', body).length === 2, 'api lore drafts');
    setInputValue(qa('[data-lore-key-add]', body)[0], '追加');
    await sleep(60);
    await sendApi(body);
    ok('API lore retry over an added key asks first', !!q('[data-lore-change-confirm-dialog]', body) && qa('[data-lore-key-add]', body)[0].value === '追加', json(loreSnapshot(body)));
    click(q('[data-lore-change-confirm-dialog] [data-draft-confirm-cancel]', body));
    await sleep(120);
    ok('cancelling the lore retry keeps the key and the received reply',
      qa('[data-lore-key-add]', body)[0].value === '追加' && q('[data-lore-reply]', body).value.includes('新英雄'), q('[data-lore-reply]', body)?.value);
    await closeLoreWindow(pane);
    cleanupMount();
  }

  // -------------------------------------------------------------------------
  // 8. New dictionary keys are translated in the live confirmation dialog
  // -------------------------------------------------------------------------
  {
    await mountPanel('en');
    const {body} = await openLore();
    await createLoreDraftManual(body);
    selectValue(q('[data-lore-method]', body), 'api');
    await waitFor(() => q('[data-lore-change-confirm-dialog]', body), 'en lore confirm');
    const text = q('[data-lore-change-confirm-dialog]', body)?.textContent ?? '';
    ok('confirmation dialogs use English when the UI language is English',
      /discard|unsaved|translation/i.test(text) && !/未保存|破棄|翻訳/.test(text),
      text.slice(0, 160));
    cleanupMount();
  }
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await ensureModules();
    await resetApp();
    installFetch();
    await runDraftSuite(ok, notes);
    const external = window.__r4draftExternalFetches || [];
    ok('browser QA made no external network requests', external.length === 0, json(external));
    notes.push('r4 draft protection browser QA with React ' + (React.version || 'unknown'));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    cleanupMount();
  }
  return {checks, failed, notes};
}

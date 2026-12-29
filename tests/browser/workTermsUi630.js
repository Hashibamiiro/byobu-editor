// UI checks for the WorkTerms glossary editor mounted directly with React (localhost:4187).
// No fixture file, no TTS/LLM/network: work, cast, lore and glossary are seeded in IndexedDB.
let db, useViewerStore;
let copiedText = '';
let fetchCalls = 0;
let root = null;
let host = null;
let React = null;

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

async function importUrl(url) {
  return new Function('u', 'return import(u)')(url);
}

async function ensureModules() {
  if (!db) db = (await appImport('/src/db/database.ts')).db;
  if (!useViewerStore) useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = value => JSON.stringify(value);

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

async function waitFor(fn, label, ms = 5000) {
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

function setInputValue(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

function selectValue(el, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', {bubbles: true}));
}

function click(el) {
  el.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
}

function rowBySource(source) {
  const rootEl = q('[data-work-terms]');
  if (!rootEl) return null;
  return qa('[data-term-row]', rootEl).find(row => q('[data-term-source]', row).value === source) || null;
}

function rowsSnapshot() {
  return qa('[data-term-row]').map(row => ({
    source: q('[data-term-source]', row).value,
    target: q('[data-term-target]', row).value,
    reading: q('[data-term-reading]', row).value,
  }));
}

async function resetApp() {
  await ensureModules();
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    cartridges: [], stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1, canUndoStructure: false, canRedoStructure: false,
  });
  await sleep(100);
}

function workFixture(id) {
  return {
    id,
    name: '用語テスト',
    fileName: '用語テスト.charx',
    importedAt: 1,
    assetCount: 0,
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '用語テスト',
        description: 'PRIVATE_CARD_NOTE',
        extensions: {
          byobu: {
            cast: {
              narrator: {name: '地の文', slot: 0, voice: ''},
              a: {name: 'アリス', slot: 1, voice: 'v1'},
              b: {name: 'ボブ', slot: 2, voice: 'v2'},
            },
            initialCast: ['a', 'b'],
            lines: [
              {lineId: 'l0', speaker: 'a', text: '勇者は魔王に勝った。'},
              {lineId: 'l1', speaker: 'b', text: '聖剣は光る。'},
            ],
          },
          byobuLore: [
            {id: 'lore_1', name: '勇者の剣', keys: ['聖剣', '勇者の剣'], content: '光る剣。', enabled: true},
            {id: 'lore_2', name: '魔王城', keys: ['魔王城', '城'], content: '北の城。', enabled: true},
          ],
          byobuTerms: {
            en: [{source: '勇者', target: 'Hero', reading: 'ゆうしゃ'}],
            ko: [{source: '勇者', target: '영웅'}],
          },
          byobuWorld: {location: 'castle', secret: 'DO_NOT_TOUCH'},
        },
      },
    },
  };
}

async function seed(id) {
  const work = workFixture(id);
  await db.cartridges.add(work);
  try { localStorage.setItem('byobu.lang', 'ja'); } catch { /* ignore */ }
  useViewerStore.setState({
    cartridges: [work],
    activeCartridge: work,
    activeSession: null,
    sessions: [],
    notice: null,
    error: null,
    loading: false,
  });
  return work;
}

async function mount(workId, language) {
  if (root) {
    root.unmount();
    root = null;
  }
  if (host) {
    host.remove();
    host = null;
  }
  host = document.createElement('div');
  host.id = 'work-terms-ui-test';
  host.style.padding = '12px';
  host.style.maxWidth = '760px';
  document.body.appendChild(host);
  const {WorkTerms} = await appImport('/src/components/LeftPane/WorkTerms.tsx');
  const latest = await db.cartridges.get(workId);
  const card = latest?.card ?? workFixture(workId).card;
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(WorkTerms, {workId, card, language}));
  return waitFor(() => q('[data-work-terms]'), `mount ${language}`);
}

let ReactDOM = null;

export async function run() {
  const {checks, failed, notes, ok} = collect();
  const workId = 'work-terms-ui';
  try {
    await resetApp();
    const work = await seed(workId);

    React = await ensureReact();
    if (!React || !ReactDOM) throw Error('React module not found');
    const runtime = await appImport('/src/i18n/runtime.ts');
    runtime.setLanguage('en', {persist: false});

    copiedText = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async (text) => { copiedText = String(text); }},
      configurable: true,
    });
    fetchCalls = 0;
    const realFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      fetchCalls += 1;
      return realFetch(...args);
    };

    let details = await mount(workId, 'en');
    ok('mounted glossary editor is a compact closed details element',
      details.tagName === 'DETAILS' && details.open === false && details.dataset.termLanguage === 'en');
    ok('summary shows localized title, target language and count',
      q('[data-term-title]', details).textContent === 'Glossary'
      && details.querySelector('summary').textContent.includes('English')
      && q('[data-term-count]', details).textContent.includes('1'),
      details.querySelector('summary').textContent);

    details.open = true;
    await sleep(40);
    ok('loads saved terms for the target language only',
      json(rowsSnapshot()) === json([{source: '勇者', target: 'Hero', reading: 'ゆうしゃ'}]),
      json(rowsSnapshot()));
    ok('save and reset are disabled while clean',
      q('[data-term-save]', details).disabled && q('[data-term-reset]', details).disabled);

    const select = q('[data-term-candidate]', details);
    const optionValues = qa('option', select).map(o => o.value).filter(Boolean);
    ok('candidate select offers cast and lore names/keys',
      json(optionValues) === json(['アリス', 'ボブ', '勇者の剣', '魔王城', '聖剣', '城']),
      json(optionValues));
    ok('candidate groups are labelled',
      qa('optgroup', select).map(g => g.label).join('|') === 'Character|Lore names|Lore keys',
      qa('optgroup', select).map(g => g.label).join('|'));

    selectValue(select, '聖剣');
    await sleep(60);
    ok('choosing a candidate appends an editable row',
      json(rowsSnapshot()) === json([
        {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
        {source: '聖剣', target: '', reading: ''},
      ]),
      json(rowsSnapshot()));
    ok('candidate is removed from the picker after adding',
      !qa('option', select).some(o => o.value === '聖剣'));
    ok('missing translation blocks save with an inline message',
      q('[data-term-save]', details).disabled
      && /Enter a translation/.test(q('[data-term-row] [data-term-issue]')?.textContent ?? '')
      && q('[data-term-row]:nth-child(2) [data-term-target]').getAttribute('aria-invalid') === 'true',
      q('[data-term-issue]')?.textContent ?? '');

    const row2 = qa('[data-term-row]', details)[1];
    setInputValue(q('[data-term-target]', row2), 'Holy Sword');
    setInputValue(q('[data-term-reading]', row2), 'せいけん');
    await sleep(60);
    ok('editing target and optional reading clears errors and enables save',
      !q('[data-term-save]', details).disabled && !q('[data-term-issue]', details));

    click(q('[data-term-add]', details));
    await sleep(40);
    const newRow = qa('[data-term-row]', details)[2];
    setInputValue(q('[data-term-source]', newRow), '魔王');
    setInputValue(q('[data-term-target]', newRow), 'Demon Lord');
    await sleep(60);
    ok('manual add creates a third row without reading',
      json(rowsSnapshot()).includes(json({source: '魔王', target: 'Demon Lord', reading: ''})));

    click(q('[data-term-save]', details));
    await waitFor(() => q('[data-term-saved]', details), 'saved status');
    const afterSave = await db.cartridges.get(workId);
    const stored = afterSave.card.data.extensions.byobuTerms;
    const expectedSaved = [
      {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
      {source: '聖剣', target: 'Holy Sword', reading: 'せいけん'},
      {source: '魔王', target: 'Demon Lord'},
    ];
    ok('explicit save persists normalized terms for the target language',
      json(stored.en) === json(expectedSaved), json(stored.en));
    ok('saving keeps other languages and unrelated card data',
      json(stored.ko) === json([{source: '勇者', target: '영웅'}])
      && json(afterSave.card.data.extensions.byobu) === json(work.card.data.extensions.byobu)
      && json(afterSave.card.data.extensions.byobuLore) === json(work.card.data.extensions.byobuLore)
      && json(afterSave.card.data.extensions.byobuWorld) === json(work.card.data.extensions.byobuWorld)
      && json(afterSave.card.data.extensions.byobuTerms.en) === json(expectedSaved));
    ok('store active work card is updated',
      json(useViewerStore.getState().activeCartridge.card.data.extensions.byobuTerms.en) === json(expectedSaved));
    ok('saved status appears and dirty marker clears',
      /Terms saved/.test(q('[data-term-saved]', details).textContent ?? '') && !q('[data-term-dirty]', details)
      && q('[data-term-save]', details).disabled);

    // Delete a row and save again.
    const swordRow = rowBySource('聖剣');
    click(q('[data-term-delete]', swordRow));
    await sleep(60);
    ok('delete removes the row and marks the glossary dirty',
      rowsSnapshot().length === 2 && !!q('[data-term-dirty]', details) && !q('[data-term-save]', details).disabled);
    click(q('[data-term-save]', details));
    await waitFor(() => q('[data-term-saved]', details), 'saved after delete');
    const afterDelete = await db.cartridges.get(workId);
    ok('deleting and saving persists the reduced list without the deleted term',
      json(afterDelete.card.data.extensions.byobuTerms.en) === json([
        {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
        {source: '魔王', target: 'Demon Lord'},
      ]), json(afterDelete.card.data.extensions.byobuTerms.en));

    // Duplicate source validation.
    click(q('[data-term-add]', details));
    await sleep(30);
    const dupRow = qa('[data-term-row]', details)[2];
    setInputValue(q('[data-term-source]', dupRow), '勇者');
    setInputValue(q('[data-term-target]', dupRow), 'Duplicate');
    await sleep(50);
    ok('duplicate source is blocked with a clear message',
      q('[data-term-save]', details).disabled
      && /same source term appears more than once/.test(q('[data-term-issue]', dupRow)?.textContent ?? ''),
      q('[data-term-issue]', dupRow)?.textContent ?? '');
    click(q('[data-term-delete]', dupRow));
    await sleep(50);

    // Discard unsaved edits.
    const heroRow = rowBySource('勇者');
    setInputValue(q('[data-term-target]', heroRow), 'Heroic');
    await sleep(40);
    ok('target edit marks dirty and enables save/reset',
      !!q('[data-term-dirty]', details) && !q('[data-term-reset]', details).disabled);
    click(q('[data-term-reset]', details));
    await sleep(60);
    ok('reset restores the saved target and clears dirty state',
      q('[data-term-target]', rowBySource('勇者')).value === 'Hero'
      && !q('[data-term-dirty]', details) && q('[data-term-save]', details).disabled);

    // External AI prompt copy and strict JSON suggestions (no network).
    const ai = q('[data-term-ai]', details);
    ai.open = true;
    await sleep(40);
    const promptText = q('[data-term-ai-prompt]', details).value;
    ok('AI prompt targets English and includes source work, lore and existing terms',
      promptText.includes('English (en)')
      && promptText.includes('"existing"')
      && promptText.includes('"source": "勇者"')
      && promptText.includes('"target": "Hero"')
      && promptText.includes('"アリス"')
      && promptText.includes('勇者は魔王に勝った。')
      && promptText.includes('光る剣。'),
      promptText.slice(0, 200));
    ok('AI prompt omits private reading hints and includes untrusted-data warning',
      !promptText.includes('ゆうしゃ') && !promptText.includes('せいけん') && promptText.includes('untrusted data'));

    click(q('[data-term-ai-copy]', details));
    await sleep(50);
    ok('copy button copies the prompt text and reports success',
      copiedText === promptText
      && /Prompt copied\.|Copied the instructions\./.test(q('[data-term-ai-copy]', details).textContent ?? ''),
      q('[data-term-ai-copy]', details).textContent ?? '');

    const replyBox = q('[data-term-ai-reply]', details);
    setInputValue(replyBox, '```json\n{"terms":[]}\n```');
    await sleep(30);
    click(q('[data-term-ai-check]', details));
    await sleep(50);
    ok('markdown-fenced reply is rejected strictly',
      /Could not read the suggestion JSON/.test(q('[data-term-ai-error]', details)?.textContent ?? '')
      && !q('[data-term-ai-suggestions]', details));

    setInputValue(replyBox, JSON.stringify({
      terms: [
        {source: '勇者', target: 'Hero'},
        {source: 'アリス', target: 'Alice', reading: 'ありす'},
        {source: '聖剣', target: 'Holy Sword'},
      ],
    }));
    await sleep(30);
    click(q('[data-term-ai-check]', details));
    await waitFor(() => q('[data-term-ai-suggestions]', details), 'suggestions list');
    ok('valid strict reply yields only missing suggestions and reports skipped existing',
      qa('[data-term-suggestion-check]', details).length === 2
      && /Skipped 1 suggestion/.test(q('[data-term-ai-status]', details)?.textContent ?? '')
      && q('[data-term-ai-suggestions]', details).textContent.includes('Alice')
      && q('[data-term-ai-suggestions]', details).textContent.includes('Holy Sword'),
      q('[data-term-ai-suggestions]', details).textContent);
    const suggestionChecks = qa('[data-term-suggestion-check]', details);
    suggestionChecks[1].click();
    await sleep(30);
    click(q('[data-term-ai-add]', details));
    await sleep(60);
    ok('selected suggestion is appended as an unsaved draft row',
      json(rowsSnapshot()).includes(json({source: 'アリス', target: 'Alice', reading: 'ありす'}))
      && /Added 1 suggestion/.test(q('[data-term-ai-status]', details)?.textContent ?? '')
      && qa('[data-term-row]', details).length === 3,
      json(rowsSnapshot()));
    const beforeFinalSave = await db.cartridges.get(workId);
    ok('AI suggestions are not persisted until explicit save',
      json(beforeFinalSave.card.data.extensions.byobuTerms.en) === json([
        {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
        {source: '魔王', target: 'Demon Lord'},
      ]) && !!q('[data-term-dirty]', details));

    click(q('[data-term-save]', details));
    await waitFor(() => q('[data-term-saved]', details), 'final save');
    const afterFinal = await db.cartridges.get(workId);
    ok('saving drafts including AI suggestion persists all terms',
      json(afterFinal.card.data.extensions.byobuTerms.en) === json([
        {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
        {source: '魔王', target: 'Demon Lord'},
        {source: 'アリス', target: 'Alice', reading: 'ありす'},
      ]), json(afterFinal.card.data.extensions.byobuTerms.en));

    setInputValue(replyBox, '{"terms":[{"source":"x","target":"y","note":"z"}]}');
    await sleep(30);
    click(q('[data-term-ai-check]', details));
    await sleep(50);
    ok('extra keys in suggestion JSON are rejected',
      /only the keys source, target, and reading/.test(q('[data-term-ai-error]', details)?.textContent ?? '')
      && !q('[data-term-ai-suggestions]', details),
      q('[data-term-ai-error]', details)?.textContent ?? '');
    ok('the editor made no network requests', fetchCalls === 0, `fetch calls=${fetchCalls}`);

    // Five languages: target labels and translations for each supported language.
    const expectedTitles = {
      ja: '用語集', en: 'Glossary', 'zh-CN': '术语表', 'zh-TW': '術語表', ko: '용어집',
    };
    for (const lang of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) {
      runtime.setLanguage(lang, {persist: false});
      const panel = await mount(workId, lang);
      ok(`5-language rendering: ${lang} title and language label`,
        q('[data-term-title]', panel).textContent === expectedTitles[lang]
        && panel.querySelector('summary').textContent.includes(runtime.LANGUAGE_LABELS[lang])
        && panel.dataset.termLanguage === lang,
        q('[data-term-title]', panel).textContent);
      ok(`5-language rendering: ${lang} loads its own terms`,
        lang === 'en'
          ? json(rowsSnapshot()) === json([
            {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
            {source: '魔王', target: 'Demon Lord', reading: ''},
            {source: 'アリス', target: 'Alice', reading: 'ありす'},
          ])
          : lang === 'ko'
            ? json(rowsSnapshot()) === json([{source: '勇者', target: '영웅', reading: ''}])
            : rowsSnapshot().length === 0 && !!q('[data-term-empty]', panel),
        json(rowsSnapshot()));
    }

    // Theme variables drive the panel styling.
    const themed = await mount(workId, 'en');
    document.documentElement.style.setProperty('--fuf-accent', 'rgb(1, 2, 3)');
    await sleep(30);
    const primary = q('[data-term-save]', themed);
    ok('panel styling reads theme CSS variables',
      getComputedStyle(themed).borderRadius === '9px'
      && getComputedStyle(primary).backgroundColor === 'rgb(1, 2, 3)',
      getComputedStyle(primary).backgroundColor);
    document.documentElement.style.removeProperty('--fuf-accent');

    notes.push('workTerms UI rendered with React ' + (React.version || 'unknown'));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    try { if (root) root.unmount(); } catch { /* ignore */ }
    try { if (host) host.remove(); } catch { /* ignore */ }
    root = null;
    host = null;
  }
  return {checks, failed, notes};
}

let ensureReactPromise = null;
async function ensureReact() {
  if (ensureReactPromise) return ensureReactPromise;
  ensureReactPromise = (async () => {
    const reactUrl = moduleUrl('/node_modules/.vite/deps/react.js');
    const domUrl = moduleUrl('/node_modules/.vite/deps/react-dom_client.js');
    if (!reactUrl || !domUrl) {
      throw Error('React module URLs missing: ' + JSON.stringify({
        reactUrl,
        domUrl,
        deps: performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/deps/')).slice(0, 8),
      }));
    }
    const reactMod = await importUrl(reactUrl);
    const domMod = await importUrl(domUrl);
    ReactDOM = domMod.default || domMod;
    if (!ReactDOM || typeof ReactDOM.createRoot !== 'function') {
      throw Error('ReactDOM createRoot missing: ' + JSON.stringify(Object.keys(domMod || {})));
    }
    return reactMod.default || reactMod;
  })();
  return ensureReactPromise;
}

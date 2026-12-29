// Browser checks for the large floating two-pane lore translation window.
// Mounts TranslationPanel with real React against a seeded IndexedDB work.
// No fixture files, no TTS/LLM calls, no external network (fetch is guarded in the runner).
let db, useViewerStore, runtime;
let React = null, ReactDOM = null;
let root = null, host = null;
let fetchCalls = 0;
let copiedText = '';
const workId = 'work-lore-window';
const LORE_COUNT = 24;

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

async function waitFor(fn, label, ms = 6000) {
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
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

function workFixture() {
  const lore = Array.from({length: LORE_COUNT}, (_, i) => ({
    id: 'lore_' + (i + 1),
    name: 'Original Entry ' + (i + 1),
    keys: ['key' + (i + 1), 'alias' + (i + 1)],
    secondaryKeys: [],
    content: `Original lore content ${i + 1}. A hero wields {{char}} and %s.\nSecond line for entry ${i + 1}.`,
    enabled: true,
    constant: false,
    caseSensitive: false,
    position: 'before_history',
    depth: 2,
    order: (i + 1) * 10,
  }));
  return {
    id: workId,
    name: 'ロア窓テスト',
    fileName: 'ロア窓テスト.charx',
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
            },
            initialCast: ['a'],
            lines: [
              {lineId: 'l0', speaker: 'a', text: '勇者は魔王に勝った。'},
            ],
          },
          byobuLore: lore,
          byobuTerms: {
            ja: [{source: 'Hero', target: '勇者', reading: 'ゆうしゃ'}],
            en: [{source: 'Hero', target: 'Hero'}],
            ko: [{source: 'Hero', target: '영웅'}],
          },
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
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1, canUndoStructure: false, canRedoStructure: false,
  });
  await sleep(80);
}

async function seed() {
  const work = workFixture();
  await db.cartridges.add(work);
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

async function mountPanel(language) {
  if (root) { try { root.unmount(); } catch { /* ignore */ } root = null; }
  if (host) { host.remove(); host = null; }
  await ensureModules();
  runtime.setLanguage(language, {persist: false});
  host = document.createElement('div');
  host.id = 'lore-window-ui-test';
  host.style.padding = '12px';
  host.style.maxWidth = '760px';
  document.body.appendChild(host);
  const {TranslationPanel} = await appImport('/src/components/LeftPane/TranslationPanel.tsx');
  const latest = await db.cartridges.get(workId);
  const card = latest?.card ?? workFixture().card;
  const lines = [{speaker: 'a', text: '勇者は魔王に勝った。'}];
  const cast = {a: {name: 'アリス'}};
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(TranslationPanel, {card, workId, lines, cast, index: 0, disabled: false}));
  await waitFor(() => q('[data-translation-open]', host), 'translation panel');
  click(q('[data-translation-open]', host));
  await waitFor(() => q('[data-lore-open]', host), 'lore launcher');
  return host;
}

async function openWindow() {
  click(q('[data-lore-open]', host));
  const pane = await waitFor(() => q('.byobu-floating-pane.lore-translate-window'), 'lore window');
  const body = await waitFor(() => q('[data-lore-window]', pane), 'lore window body');
  return {pane, body};
}

function rowsReply() {
  return JSON.stringify({
    rows: Array.from({length: LORE_COUNT}, (_, i) => ({
      index: i,
      text: `Original lore content ${i + 1}. A hero wields {{char}} and %s.\nSecond line for entry ${i + 1}.`,
    })),
  });
}

async function fillPreview(body) {
  const reply = q('[data-lore-reply]', body);
  setInputValue(reply, rowsReply());
  await sleep(60);
  click(q('[data-lore-check]', body));
  await waitFor(() => qa('[data-lore-draft]', body).length === LORE_COUNT, 'draft preview');
  await sleep(80);
}

function cleanupPanel() {
  try { if (root) root.unmount(); } catch { /* ignore */ }
  try { if (host) host.remove(); } catch { /* ignore */ }
  root = null;
  host = null;
}

const TITLES = {
  ja: 'ロア翻訳',
  en: 'Lore translation',
  'zh-CN': '世界设定翻译',
  'zh-TW': '世界設定翻譯',
  ko: '로어 번역',
};
const OPEN_LABELS = {
  ja: 'ロア翻訳を開く',
  en: 'Open lore translation',
  'zh-CN': '打开世界设定翻译',
  'zh-TW': '開啟世界設定翻譯',
  ko: '로어 번역 열기',
};

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    await seed();
    Object.defineProperty(navigator, 'clipboard', {
      value: {writeText: async (text) => { copiedText = String(text); }},
      configurable: true,
    });
    fetchCalls = 0;
    const baseFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      fetchCalls += 1;
      return baseFetch(...args);
    };

    // ---------- launcher + portal + two panes (ja desktop) ----------
    await mountPanel('ja');
    ok('TranslationPanel keeps a launch button and drops the inline details fold',
      !!q('[data-lore-open]', host) && !q('[data-lore-fold]', host) && !q('details[data-lore-fold]', host)
      && q('[data-lore-open]', host).getAttribute('aria-haspopup') === 'dialog');
    ok('the lore window is not rendered inline before launching',
      !q('[data-lore-window]') && !q('.lore-translate-window'));
    const {pane, body} = await openWindow();
    ok('launched window is portaled as a direct child of document.body',
      pane.parentElement === document.body && q('[data-floating-pane]') === pane
      && !host.contains(pane) && !pane.contains(host));
    ok('window uses the shared FloatingPane drag header, reset, minimize and close chrome',
      !!q('.byobu-floating-head', pane) && !!q('.byobu-floating-title', pane)
      && !!q('[aria-label="最小化"]', pane) && !!q('[aria-label="閉じる"]', pane)
      && q('.byobu-floating-title', pane).textContent === 'ロア翻訳');
    ok('launch button exposes expanded state after opening',
      q('[data-lore-open]', host).getAttribute('aria-expanded') === 'true');
    const left = q('[data-lore-left-pane]', body);
    const right = q('[data-lore-right-pane]', body);
    ok('window renders a left original-lore pane and a right controls/results pane',
      !!left && !!right && left.dataset.lorePane === 'source' && right.dataset.lorePane === 'work'
      && qa('[data-lore-entry]', left).length === LORE_COUNT
      && qa('[data-lore-select]', left).length === LORE_COUNT
      && !!q('[data-lore-method]', right) && !q('[data-lore-method]', left));
    ok('left pane holds the lore title, selection buttons and selected count',
      q('[data-lore-title]', left)?.textContent === 'ロア翻訳'
      && !!q('[data-lore-select-all]', left) && !!q('[data-lore-select-none]', left)
      && q('[data-lore-selected-count]', left)?.textContent.includes(String(LORE_COUNT)));
    ok('right pane starts with translation controls and the external prompt',
      !!q('[data-lore-notes]', right) && !!q('[data-lore-prompt]', right)
      && !!q('[data-lore-copy]', right) && !!q('[data-lore-reply]', right)
      && !!q('[data-lore-target]', right));

    // ---------- independent scroll ----------
    const desktopLayout = await (async () => {
      const l = left.getBoundingClientRect();
      const r = right.getBoundingClientRect();
      return {sideBySide: l.right <= r.left + 2 && Math.abs(l.top - r.top) < 2, l, r};
    })();
    ok('desktop layout places the two panes side by side', desktopLayout.sideBySide,
      json({l: desktopLayout.l, r: desktopLayout.r}));
    ok('left pane is scrollable with many lore entries',
      left.scrollHeight > left.clientHeight + 10 && getComputedStyle(left).overflowY === 'auto',
      `${left.scrollHeight}/${left.clientHeight}`);
    await fillPreview(body);
    ok('right pane grows with the editable review list and is scrollable',
      qa('[data-lore-draft]', right).length === LORE_COUNT
      && right.scrollHeight > right.clientHeight + 10 && getComputedStyle(right).overflowY === 'auto',
      `${right.scrollHeight}/${right.clientHeight}`);
    left.scrollTop = 140;
    right.scrollTop = 0;
    await sleep(60);
    const leftScrolled = left.scrollTop;
    const rightBefore = right.scrollTop;
    right.scrollTop = 220;
    await sleep(60);
    ok('scrolling the left pane does not move the right pane',
      leftScrolled > 0 && rightBefore === 0 && left.scrollTop === leftScrolled,
      json({leftScrolled, rightBefore, left: left.scrollTop, right: right.scrollTop}));
    const rightScrolled = right.scrollTop;
    left.scrollTop = 0;
    await sleep(60);
    ok('scrolling the right pane does not move the left pane',
      rightScrolled > 0 && left.scrollTop === 0 && right.scrollTop === rightScrolled,
      json({rightScrolled, left: left.scrollTop, right: right.scrollTop}));
    ok('window body itself does not scroll (each pane owns its scrollbar)',
      getComputedStyle(body.parentElement).overflowY === 'hidden'
      && body.parentElement.scrollHeight <= body.parentElement.clientHeight + 1,
      `${body.parentElement.scrollHeight}/${body.parentElement.clientHeight}`);

    // ---------- themed inputs, buttons, scrollbars ----------
    document.documentElement.style.setProperty('--fuf-bg', 'rgb(12, 34, 56)');
    document.documentElement.style.setProperty('--fuf-surface', 'rgb(22, 44, 66)');
    document.documentElement.style.setProperty('--fuf-surface2', 'rgb(32, 54, 76)');
    document.documentElement.style.setProperty('--fuf-border', 'rgb(42, 64, 86)');
    document.documentElement.style.setProperty('--fuf-text', 'rgb(210, 220, 230)');
    document.documentElement.style.setProperty('--fuf-accent', 'rgb(1, 2, 3)');
    document.documentElement.style.setProperty('--fuf-prose', 'rgb(150, 160, 170)');
    await sleep(260);
    const textareaStyle = getComputedStyle(q('[data-lore-notes]', body));
    const selectStyle = getComputedStyle(q('[data-lore-method]', body));
    const replyStyle = getComputedStyle(q('[data-lore-reply]', body));
    const buttonStyle = getComputedStyle(q('[data-lore-copy]', body));
    const keyInput = q('[data-lore-key-add]', body);
    const keyStyle = keyInput ? getComputedStyle(keyInput) : null;
    const leftStyle = getComputedStyle(left);
    ok('all text inputs, selects, textareas and buttons read theme variables',
      textareaStyle.backgroundColor === 'rgb(12, 34, 56)'
      && selectStyle.backgroundColor === 'rgb(12, 34, 56)'
      && replyStyle.backgroundColor === 'rgb(12, 34, 56)'
      && textareaStyle.color === 'rgb(210, 220, 230)'
      && selectStyle.color === 'rgb(210, 220, 230)'
      && textareaStyle.borderColor === 'rgb(42, 64, 86)'
      && selectStyle.borderColor === 'rgb(42, 64, 86)'
      && buttonStyle.backgroundColor === 'rgb(32, 54, 76)'
      && buttonStyle.color === 'rgb(210, 220, 230)'
      && buttonStyle.borderColor === 'rgb(42, 64, 86)'
      && (!keyStyle || keyStyle.backgroundColor === 'rgb(12, 34, 56)'),
      json({textarea: textareaStyle.backgroundColor, select: selectStyle.backgroundColor, button: buttonStyle.backgroundColor, key: keyStyle?.backgroundColor}));
    ok('themed panes use accent scrollbars from the theme',
      leftStyle.scrollbarColor.includes('rgb(1, 2, 3)') && leftStyle.scrollbarColor.includes('rgb(12, 34, 56)')
      && getComputedStyle(right).scrollbarColor.includes('rgb(1, 2, 3)'),
      json({left: leftStyle.scrollbarColor, right: getComputedStyle(right).scrollbarColor}));
    for (const name of ['--fuf-bg', '--fuf-surface', '--fuf-surface2', '--fuf-border', '--fuf-text', '--fuf-accent', '--fuf-prose']) {
      document.documentElement.style.removeProperty(name);
    }

    // ---------- drag, reset position, minimize preserves progress, close ----------
    const header = q('.byobu-floating-head', pane);
    const before = pane.getBoundingClientRect();
    header.setPointerCapture = () => {};
    header.releasePointerCapture = () => {};
    header.hasPointerCapture = () => false;
    header.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: before.left + 40, clientY: before.top + 16}));
    await sleep(30);
    header.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, cancelable: true, pointerId: 7, clientX: before.left - 60, clientY: before.top + 76}));
    await sleep(60);
    header.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, cancelable: true, pointerId: 7, clientX: before.left - 60, clientY: before.top + 76}));
    await sleep(60);
    const moved = pane.getBoundingClientRect();
    ok('dragging the header moves the window',
      Math.round(moved.left) !== Math.round(before.left) && Math.round(moved.top) !== Math.round(before.top),
      json({before: {left: before.left, top: before.top}, moved: {left: moved.left, top: moved.top}}));
    const reset = await waitFor(() => q('[aria-label="位置を戻す"]', pane), 'reset position button');
    click(reset);
    await sleep(80);
    ok('reset position clears the dragged offset and restores the centered position',
      !q('[aria-label="位置を戻す"]', pane) && pane.style.left === '' && pane.style.top === '',
      json({left: pane.style.left, top: pane.style.top, rect: pane.getBoundingClientRect()}));

    click(q('[aria-label="最小化"]', pane));
    await sleep(80);
    const hiddenBody = q('.byobu-floating-body', pane);
    ok('minimize hides the body while keeping the window mounted',
      hiddenBody.hidden === true && !!q('[data-lore-window]', pane) && pane.classList.contains('byobu-floating-pane--min'));
    ok('minimized window keeps selection, reply text and all editable drafts',
      q('[data-lore-selected-count]', pane)?.textContent.includes(String(LORE_COUNT))
      && q('[data-lore-reply]', pane)?.value === rowsReply()
      && qa('[data-lore-draft]', pane).length === LORE_COUNT
      && q('[data-lore-title]', pane)?.textContent === 'ロア翻訳');
    click(q('[aria-label="展開"]', pane));
    await sleep(80);
    const restored = pane.getBoundingClientRect();
    ok('expand restores the same two-pane progress and re-clamps inside the viewport',
      q('.byobu-floating-body', pane).hidden === false
      && qa('[data-lore-draft]', pane).length === LORE_COUNT
      && restored.left >= 0 && restored.top >= 0
      && restored.right <= window.innerWidth + 1 && restored.bottom <= window.innerHeight + 1,
      json({rect: {left: restored.left, top: restored.top, right: restored.right, bottom: restored.bottom}}));

    click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
    await sleep(100);
    if (q('[data-lore-close-confirm]', pane)) {
      click(q('[data-lore-close-confirm]', pane));
      await sleep(100);
    }
    ok('close removes the portaled window and resets the launcher state',
      !q('[data-lore-window]') && !q('.lore-translate-window')
      && q('[data-lore-open]', host).getAttribute('aria-expanded') === 'false');

    // ---------- five languages ----------
    const HEADINGS = {
      ja: '翻訳の設定と結果',
      en: 'Translation settings and results',
      'zh-CN': '翻译设置与结果',
      'zh-TW': '翻譯設定與結果',
      ko: '번역 설정 및 결과',
    };
    for (const lang of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) {
      await mountPanel(lang);
      const {pane: langPane, body: langBody} = await openWindow();
      const title = q('[data-lore-title]', langBody)?.textContent;
      const options = qa('[data-lore-method] option', langBody).map(o => o.value);
      ok(`five-language window: ${lang} localizes title, launcher, heading and aria label`,
        title === TITLES[lang]
        && q('.byobu-floating-title', langPane)?.textContent === TITLES[lang]
        && q('[data-lore-open]', host)?.textContent === TITLES[lang]
        && q('[data-lore-open]', host)?.getAttribute('aria-label') === OPEN_LABELS[lang]
        && langPane.getAttribute('aria-label') === TITLES[lang]
        && q('[data-lore-right-pane] h4', langBody)?.textContent === HEADINGS[lang],
        json({title, launcher: q('[data-lore-open]', host)?.textContent, aria: langPane.getAttribute('aria-label'), launcherAria: q('[data-lore-open]', host)?.getAttribute('aria-label'), heading: q('[data-lore-right-pane] h4', langBody)?.textContent}));
      ok(`five-language window: ${lang} offers PLaMo only for Japanese`,
        lang === 'ja' ? json(options) === json(['external', 'api', 'plamo']) : json(options) === json(['external', 'api']),
        json(options));
      if (lang !== 'ja') {
        ok(`five-language window: ${lang} hides PLaMo and shows the localized target`,
          !q('[data-lore-right-pane]', langBody).textContent.includes('PLaMo')
          && q('[data-lore-target]', langBody).textContent.includes(runtime.LANGUAGE_LABELS[lang]));
      }
      const closeBtn = q('.byobu-floating-actions .byobu-icon-button', langPane);
      if (!closeBtn) {
        failed.push(`close button missing for ${lang}: ${langPane.outerHTML.slice(0, 300)}`);
      } else {
        click(closeBtn);
      }
      await sleep(80);
    }

    ok('opening, previewing and closing the lore window performs no network requests',
      fetchCalls === 0, `fetch calls=${fetchCalls}`);
    notes.push('Lore window UI rendered with React ' + (React.version || 'unknown'));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    cleanupPanel();
  }
  return {checks, failed, notes};
}

export async function showcase() {
  await ensureModules();
  await mountPanel('ja');
  const {body} = await openWindow();
  await fillPreview(body);
  const left = q('[data-lore-left-pane]', body);
  if (left) left.scrollTop = 80;
  await sleep(120);
  return true;
}

export async function runWidth(width, height) {
  const {checks, failed, notes, ok} = collect();
  try {
    await ensureModules();
    await mountPanel('ja');
    const {pane, body} = await openWindow();
    await sleep(150);
    const rootEl = q('[data-lore-translate]', body);
    const left = q('[data-lore-left-pane]', body);
    const right = q('[data-lore-right-pane]', body);
    const colors = getComputedStyle(rootEl).gridTemplateColumns.split(' ').filter(Boolean);
    const l = left.getBoundingClientRect();
    const r = right.getBoundingClientRect();
    const p = pane.getBoundingClientRect();
    const narrow = width <= 720;
    if (narrow) {
      ok(`${width}px narrow fallback stacks panes into one column`, colors.length === 1 && l.bottom <= r.top + 2,
        json({colors, l, r}));
      ok(`${width}px narrow window fits the viewport`, p.left >= 0 && p.right <= window.innerWidth + 1 && p.bottom <= window.innerHeight + 1,
        json({p, inner: {w: window.innerWidth, h: window.innerHeight}}));
      await fillPreview(body);
      left.scrollTop = 100;
      right.scrollTop = 0;
      await sleep(60);
      const lTop = left.scrollTop;
      right.scrollTop = 160;
      await sleep(60);
      ok(`${width}px narrow stacked panes keep independent scroll`,
        lTop > 0 && right.scrollTop > 0 && left.scrollTop === lTop
        && left.scrollHeight > left.clientHeight + 5 && right.scrollHeight > right.clientHeight + 5,
        json({lTop, lNow: left.scrollTop, rNow: right.scrollTop, lh: [left.scrollHeight, left.clientHeight], rh: [right.scrollHeight, right.clientHeight]}));
    } else {
      ok(`${width}px tablet/desktop keeps side-by-side panes`, colors.length === 2 && l.right <= r.left + 2 && Math.abs(l.top - r.top) < 2,
        json({colors, l, r}));
      ok(`${width}px window fits the viewport`, p.left >= 0 && p.right <= window.innerWidth + 1 && p.bottom <= window.innerHeight + 1,
        json({p, inner: {w: window.innerWidth, h: window.innerHeight}}));
    }
    click(q('.byobu-floating-actions [aria-label="閉じる"]', pane));
    await sleep(80);
    const narrowConfirm = q('[data-lore-close-confirm]', pane);
    if (narrowConfirm) {
      click(narrowConfirm);
      await sleep(80);
    }
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    cleanupPanel();
  }
  return {checks, failed, notes};
}

// Synthetic two-tab browser QA for concurrent world board saves (P1).
// No real APIs / LLM / TTS: fixtures are seeded directly into IndexedDB.
let handlesCache = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const q = (sel, rootEl = document) => rootEl.querySelector(sel);
const qa = (sel, rootEl = document) => Array.from(rootEl.querySelectorAll(sel));

async function appImport(pathname) {
  const urls = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((name) => {
      try {
        const u = new URL(name);
        return u.origin === location.origin && u.pathname === pathname;
      } catch {
        return false;
      }
    });
  urls.sort((a, b) => Number(b.includes('?t=')) - Number(a.includes('?t=')));
  const pick = urls[0];
  const spec = pick ? new URL(pick).pathname + new URL(pick).search : pathname;
  return new Function('spec', 'return import(spec)')(spec);
}

async function getHandles() {
  if (!handlesCache) {
    const dbMod = await appImport('/src/db/database.ts');
    const storeMod = await appImport('/src/store/useViewerStore.ts');
    const runtime = await appImport('/src/i18n/runtime.ts');
    handlesCache = { db: dbMod.db, useViewerStore: storeMod.useViewerStore, runtime };
  }
  return handlesCache;
}

async function waitFor(fn, label, ms = 15000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const value = fn();
      if (value) return value;
    } catch {
      /* retry */
    }
    await sleep(40);
  }
  throw Error('timeout: ' + label);
}

function click(el) {
  if (!el) throw Error('click: element missing');
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function selectValue(el, value) {
  if (!el) throw Error('selectValue: element missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setInputValue(el, value) {
  if (!el) throw Error('setInputValue: element missing');
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function fieldControl(labelText, rootEl = document) {
  const spans = qa('.llm-settings-field > span', rootEl);
  const match = spans.find((s) => (s.textContent ?? '').trim() === labelText);
  if (!match) throw Error('field label missing: ' + labelText);
  const field = match.closest('.llm-settings-field');
  const ctrl = field?.querySelector('input,textarea,select');
  if (!ctrl) throw Error('field control missing: ' + labelText);
  return ctrl;
}

function board(id, extra = {}) {
  return {
    id,
    label: id === 'b1' ? '王都の地図' : '王宮の見取り図',
    backgroundImage: '',
    pins:
      id === 'b1'
        ? [{ id: 'tower', label: '時計塔', x: 30, y: 40, description: '古い塔。' }]
        : [{ id: 'gate', label: '正門', x: 70, y: 20 }],
    timeOptions: ['朝', '夜'],
    actionOptions: ['見る'],
    ...extra,
  };
}

function syntheticPins(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    label: `場所 ${i + 1}`,
    x: (i % 10) * 9 + 5,
    y: Math.floor(i / 10) * 12 + 8,
  }));
}

function syntheticBoards(count, firstPinCount) {
  return Array.from({ length: count }, (_, i) => {
    const id = `b${i + 1}`;
    const pins = i === 0 && typeof firstPinCount === 'number' ? syntheticPins(firstPinCount) : [];
    return board(id, { label: `ボード ${i + 1}`, pins });
  });
}

function syntheticAxes(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `ax${i + 1}`,
    label: `軸 ${i + 1}`,
    target: 'stage',
    applyMode: 'confirm',
    options: [{ id: `ax${i + 1}_opt`, label: '通常' }],
  }));
}

function syntheticStatusItems(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `st${i + 1}`,
    label: `項目 ${i + 1}`,
    value: `値 ${i + 1}`,
    kind: 'text',
  }));
}

function syntheticButtons(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `btn${i + 1}`,
    label: `ボタン ${i + 1}`,
    dock: 'bottom',
    actionText: '待つ。',
  }));
}

function workFixture(id, name, boards, worldOverrides = {}, scriptOverrides = {}) {
  return {
    id,
    name,
    fileName: `${name}.charx`,
    importedAt: 1000 + (id === 'work-a' ? 0 : 100),
    assetCount: 0,
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name,
        description: 'SYNTHETIC_WORK_MERGE',
        extensions: {
          byobu: {
            cast: scriptOverrides.cast ?? {
              narrator: { name: '地の文', slot: 0, voice: '' },
              a: { name: 'アリス', slot: 1, voice: 'v1' },
            },
            initialCast: scriptOverrides.initialCast ?? ['a'],
            lines: [{ lineId: 'l0', speaker: 'a', text: 'テストの台詞。' }],
          },
          byobuLore: [
            { id: 'lore1', name: '鍵の設定', keys: ['鍵'], content: '大事な設定。', enabled: true },
          ],
          byobuWorld: {
            version: 2,
            axes: [
              {
                id: 'outfit',
                label: '服装',
                target: 'character',
                applyMode: 'confirm',
                options: [{ id: 'robe', label: '法衣' }],
              },
            ],
            boards,
            statusItems: [{ id: 'day', label: '日時', value: '1日目 10:00' }],
            rosterNotes: { a: { role: '主人公', profile: 'テスト用の紹介' } },
            buttons: [{ id: 'btn1', label: '待機', dock: 'left', actionText: '待つ。' }],
            ...worldOverrides,
          },
        },
      },
    },
  };
}

function emptyStoreState() {
  return {
    overlayMode: '',
    activeCartridge: null,
    activeSession: null,
    sessions: [],
    error: null,
    notice: null,
    cartridges: [],
    stagePosition: undefined,
    castTurn: undefined,
    nativeStage: null,
    localVarOverrides: {},
    loading: false,
    chatMode: false,
    chatGenerating: false,
    chatStreamingText: '',
    chatStageSnapshot: null,
    fmIndex: -1,
    boardEditorOpen: false,
    boardEditorDirty: false,
    activeBoardId: null,
    openMenu: '',
    ready: false,
    composerText: '',
    pendingComposerDraft: null,
  };
}

export async function resetAndSeed(options = {}) {
  const { db, useViewerStore, runtime } = await getHandles();
  const opts = options && typeof options === 'object' ? options : {};
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
  useViewerStore.setState(emptyStoreState());
  try {
    localStorage.setItem('byobu.lang', 'ja');
  } catch {
    /* ignore */
  }
  runtime.setLanguage('ja', { persist: false });
  await sleep(100);

  let boards;
  if (typeof opts.boardCount === 'number') {
    boards = syntheticBoards(
      opts.boardCount,
      typeof opts.pinCount === 'number' ? opts.pinCount : undefined,
    );
  } else {
    boards = [board('b1'), board('b2')];
    if (typeof opts.pinCount === 'number') {
      boards[0] = board('b1', { label: '王都の地図', pins: syntheticPins(opts.pinCount) });
    }
  }
  const worldOverrides = {};
  if (typeof opts.axisCount === 'number') worldOverrides.axes = syntheticAxes(opts.axisCount);
  if (typeof opts.statusCount === 'number') worldOverrides.statusItems = syntheticStatusItems(opts.statusCount);
  if (typeof opts.buttonCount === 'number') worldOverrides.buttons = syntheticButtons(opts.buttonCount);

  let castOverride;
  let initialCast;
  let rosterNotes;
  if (opts.cast && typeof opts.cast === 'object') {
    castOverride = opts.cast;
    initialCast = opts.initialCast ?? Object.keys(opts.cast).filter((id) => id !== 'narrator');
  } else if (typeof opts.castCount === 'number' && opts.castCount >= 0) {
    castOverride = { narrator: { name: '地の文', slot: 0, voice: '' } };
    for (let i = 1; i <= opts.castCount; i += 1) {
      castOverride[`actor${i}`] = { name: `人物 ${i}`, slot: i, voice: `v${i}` };
    }
    initialCast = opts.castCount > 0 ? ['actor1'] : [];
  }
  if (typeof opts.rosterNoteCount === 'number' && opts.rosterNoteCount >= 0) {
    rosterNotes = {};
    for (let i = 1; i <= opts.rosterNoteCount; i += 1) {
      rosterNotes[`actor${i}`] = { role: `役 ${i}`, profile: `紹介 ${i}` };
    }
  }
  if (opts.rosterNotes && typeof opts.rosterNotes === 'object') {
    rosterNotes = { ...(rosterNotes ?? {}), ...opts.rosterNotes };
  }
  if (rosterNotes) worldOverrides.rosterNotes = rosterNotes;

  const workA = workFixture('work-a', '作品A', boards, worldOverrides, {cast: castOverride, initialCast});
  const workB = workFixture('work-b', '作品B', [
    board('b9', { id: 'b9', label: 'Bの地図', hotkey: 'M', pins: [{ id: 'bp', label: 'Bの場所', x: 10, y: 20 }] }),
  ]);
  await db.cartridges.add(workA);
  await db.cartridges.add(workB);
  await sleep(60);
  return { seeded: true };
}

export async function resetClientOnly() {
  const { useViewerStore, runtime } = await getHandles();
  useViewerStore.setState(emptyStoreState());
  runtime.setLanguage('ja', { persist: false });
  await sleep(120);
  return { reset: true };
}

export async function bootWork(workId) {
  const { useViewerStore } = await getHandles();
  useViewerStore.setState({
    overlayMode: '',
    activeCartridge: null,
    activeSession: null,
    sessions: [],
    error: null,
    notice: null,
  });
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(workId);
  await waitFor(
    () =>
      useViewerStore.getState().activeCartridge?.id === workId &&
      !useViewerStore.getState().loading &&
      !!q('.byobu-shell'),
    'boot ' + workId,
  );
  await sleep(150);
  return { activeId: useViewerStore.getState().activeCartridge?.id ?? null };
}

export async function openEditor() {
  const btn = q('[data-world-editor-open]');
  if (!btn) throw Error('world editor open button missing');
  click(btn);
  try {
    await waitFor(() => q('[data-world-editor-modal]'), 'world editor modal');
  } catch (e) {
    const { useViewerStore } = await getHandles();
    const lazyError = q('[data-lazy-error]')?.textContent ?? '';
    throw Error(
      `world editor did not open: lazy=${lazyError} open=${useViewerStore.getState().boardEditorOpen} body=${(document.body.innerText || '').slice(0, 300)}`,
    );
  }
  await sleep(100);
  return { open: true };
}

export async function closeEditor() {
  const { useViewerStore } = await getHandles();
  useViewerStore.getState().setBoardEditorOpen(false);
  await waitFor(() => !q('[data-world-editor-modal]'), 'world editor closed');
  await sleep(80);
  return { open: false };
}

export async function selectBoard(boardId) {
  const btn = q(`[data-world-board-select="${boardId}"]`);
  if (!btn) throw Error('board select missing: ' + boardId);
  click(btn);
  await sleep(80);
  return { selected: boardId };
}

export async function setBoardLabel(boardId, label) {
  await selectBoard(boardId);
  const input = fieldControl('ボード名（タブ表示名）', q('[data-world-editor-modal]'));
  setInputValue(input, label);
  await sleep(80);
  return { boardId, label };
}

export async function setBoardHotkey(boardId, key) {
  await selectBoard(boardId);
  const sel = q('[data-world-board-hotkey]');
  if (!sel) throw Error('hotkey select missing');
  selectValue(sel, key);
  await sleep(80);
  return { boardId, key };
}

export async function setBoardTimeOptions(boardId, raw) {
  await selectBoard(boardId);
  const input = fieldControl('時刻候補（カンマ区切り）', q('[data-world-editor-modal]'));
  setInputValue(input, raw);
  await sleep(80);
  return { boardId, raw };
}

export async function addBoardWith(options = {}) {
  await selectEditorTab('boards');
  click(q('[data-world-add-board]'));
  await sleep(120);
  const selected = q('[data-world-board-select][aria-pressed="true"]');
  const boardId = selected?.getAttribute('data-world-board-select') ?? '';
  if (!boardId) throw Error('new board id missing');
  if (options.label !== undefined) {
    const input = fieldControl('ボード名（タブ表示名）', q('[data-world-editor-modal]'));
    setInputValue(input, options.label);
    await sleep(80);
  }
  if (options.timeOptions !== undefined) {
    const input = fieldControl('時刻候補（カンマ区切り）', q('[data-world-editor-modal]'));
    setInputValue(input, options.timeOptions);
    await sleep(80);
  }
  if (options.hotkey) {
    const sel = q('[data-world-board-hotkey]');
    selectValue(sel, options.hotkey);
    await sleep(80);
  }
  return { boardId };
}

export async function selectEditorTab(tabName) {
  const labels = {
    boards: 'マップ・ボード',
    axes: '軸・切替バー',
    status: 'ステータスバー',
    roster: '名簿プロフィール',
    engine: 'エンジン（Lua）',
  };
  const label = labels[tabName] ?? tabName;
  const tab = qa('[data-world-editor-modal] [role="tab"]').find((el) =>
    (el.textContent ?? '').trim().startsWith(label),
  );
  if (!tab) throw Error('editor tab missing: ' + label);
  click(tab);
  await sleep(120);
  return { tab: tabName };
}

export async function addPinByClick() {
  await selectEditorTab('boards');
  const firstBoard = q('[data-world-board-select]');
  if (firstBoard) {
    click(firstBoard);
    await sleep(80);
  }
  const canvas = q('.byobu-board-map-canvas');
  if (!canvas) throw Error('pin map canvas missing');
  const beforeIds = qa('[data-world-editor-pin]').map((el) => el.getAttribute('data-world-editor-pin') ?? '');
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) throw Error('pin map canvas has no layout');
  canvas.dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width * 0.5,
      clientY: rect.top + rect.height * 0.5,
    }),
  );
  await sleep(120);
  const ids = qa('[data-world-editor-pin]').map((el) => el.getAttribute('data-world-editor-pin') ?? '');
  return {
    pinCount: ids.length,
    pinIds: ids,
    newPinId: ids.find((id) => !beforeIds.includes(id)) ?? '',
  };
}

export async function addAxisByButton() {
  await selectEditorTab('axes');
  click(q('[data-world-add-axis]'));
  await sleep(150);
  return { axes: qa('[data-world-axis-dock]').length };
}

export async function addStatusByButton() {
  await selectEditorTab('status');
  click(q('[data-world-add-status]'));
  await sleep(150);
  return { count: qa('[data-world-editor-modal] .llm-slot-head').length };
}

export async function addButtonByButton() {
  await selectEditorTab('axes');
  click(q('[data-world-add-button]'));
  await sleep(150);
  return { count: qa('[data-world-editor-modal] input[placeholder="ボタン名"]').length };
}

export async function setLuaSource(lua) {
  await selectEditorTab('engine');
  const enable = q('[data-engine-enable]');
  if (enable) {
    click(enable);
    await sleep(150);
  }
  const editor = q('[data-engine-lua-editor]');
  if (!editor) throw Error('Lua editor missing');
  setInputValue(editor, lua);
  await sleep(120);
  return { lua };
}

export async function clickSave() {
  const btn = q('[data-world-editor-save]');
  if (!btn) throw Error('save button missing');
  const prevError = q('[data-world-editor-error]')?.textContent ?? '';
  const prevStatus = q('.llm-settings-status')?.textContent ?? '';
  click(btn);
  await sleep(80);
  await waitFor(() => {
    const b = q('[data-world-editor-save]');
    if (!b || b.disabled) return false;
    const err = q('[data-world-editor-error]')?.textContent ?? '';
    const st = q('.llm-settings-status')?.textContent ?? '';
    return !!err || (!!st && (err !== prevError || st !== prevStatus));
  }, 'save settled', 20000);
  await sleep(120);
  const errEl = q('[data-world-editor-error]');
  const stEl = q('.llm-settings-status');
  return {
    error: errEl?.textContent ?? '',
    errorHead: errEl?.firstChild?.textContent ?? '',
    details: q('[data-world-editor-conflict-details]')?.textContent ?? '',
    status: stEl?.textContent ?? '',
    saveLabel: q('[data-world-editor-save]')?.textContent ?? '',
  };
}

export async function snapshot(options = {}) {
  const { db, useViewerStore } = await getHandles();
  const interactive = await appImport('/src/core/interactiveBoard.ts');
  const opts = options && typeof options === 'object' ? options : {};
  const skipDb = opts.skipDb === true;
  const recA = skipDb ? undefined : await db.cartridges.get('work-a');
  const recB = skipDb ? undefined : await db.cartridges.get('work-b');
  const state = useViewerStore.getState();
  const active = state.activeCartridge;
  const modal = q('[data-world-editor-modal]');
  const count = (name) => {
    const raw = modal?.getAttribute(`data-world-count-${name}`) ?? '';
    const value = Number(raw);
    return raw !== '' && Number.isFinite(value) ? value : null;
  };
  const boardIdsAttr = modal?.getAttribute('data-world-board-ids') ?? '';
  const editorIds = boardIdsAttr
    ? boardIdsAttr.split(',').filter(Boolean)
    : qa('[data-world-board-select]').map((el) => el.getAttribute('data-world-board-select'));
  const rosterRaw = modal?.getAttribute('data-world-count-roster') ?? '';
  const rosterCount = rosterRaw !== '' && Number.isFinite(Number(rosterRaw)) ? Number(rosterRaw) : null;
  const rosterLimitRaw = modal?.getAttribute('data-world-roster-limit') ?? '';
  const rosterIdsAttr = modal?.getAttribute('data-world-roster-note-ids') ?? '';
  const saveBtn = q('[data-world-editor-save]');
  const boardLabelInput = q('[data-world-board-label-input]');
  const addBoardBtn = q('[data-world-add-board]');
  const snap = {
    workA: recA?.card?.data?.extensions?.byobuWorld ?? null,
    workAArchive: recA?.card?.data?.extensions?.byobuCastArchive ?? null,
    workAEngine: recA?.card?.data?.extensions?.byobuEngine ?? null,
    workB: recB?.card?.data?.extensions?.byobuWorld ?? null,
    activeWorld: active ? interactive.extractWorldManifest(active.card) : null,
    activeEngine: active?.card?.data?.extensions?.byobuEngine ?? null,
    editorOpen: !!modal,
    editorIds,
    editorSelectedId:
      q('[data-world-board-select][aria-pressed="true"]')?.getAttribute('data-world-board-select') ?? null,
    editorHotkey: q('[data-world-board-hotkey]')?.value ?? null,
    editorCounts: {
      boards: count('boards'),
      axes: count('axes'),
      statusItems: count('status'),
      buttons: count('buttons'),
      pins: count('pins'),
    },
    rosterCount,
    rosterLimit: rosterLimitRaw !== '' && Number.isFinite(Number(rosterLimitRaw)) ? Number(rosterLimitRaw) : null,
    rosterNoteIds: rosterIdsAttr ? rosterIdsAttr.split(',').filter(Boolean) : [],
    editorSaving: modal?.getAttribute('data-world-editor-saving-state') === '1',
    saveDisabled: saveBtn?.disabled ?? null,
    saveText: saveBtn?.textContent ?? '',
    modalDisabled: modal?.disabled ?? null,
    modalBusy: modal?.getAttribute('aria-busy') ?? null,
    modalInert: modal?.inert ?? null,
    savingStatusVisible: !!q('[data-world-editor-saving]'),
    boardLabelValue: boardLabelInput?.value ?? '',
    boardLabelDisabled: boardLabelInput ? boardLabelInput.matches(':disabled') : null,
    addBoardDisabled: addBoardBtn ? addBoardBtn.matches(':disabled') : null,
    errorText: q('[data-world-editor-error]')?.textContent ?? '',
    conflictLines: qa('[data-world-editor-conflict-details] > div').map((el) => el.textContent ?? ''),
    statusText: q('.llm-settings-status')?.textContent ?? '',
    editorLua: q('[data-engine-lua-editor]')?.value ?? '',
    dirty: state.boardEditorDirty,
    activeBoardId: state.activeBoardId,
    docLang: document.documentElement.lang ?? '',
    navigatorLanguage: navigator.language ?? '',
    fetchCalls: (window.__mergeFetchCalls ?? []).slice(),
  };
  return JSON.parse(JSON.stringify(snap));
}

export async function readStoredWorld(workId) {
  const { db } = await getHandles();
  const rec = await db.cartridges.get(workId);
  return { world: rec?.card?.data?.extensions?.byobuWorld ?? null };
}

export async function listBoards() {
  const { db } = await getHandles();
  const rec = await db.cartridges.get('work-a');
  return { ids: rec?.card?.data?.extensions?.byobuWorld?.boards?.map((b) => b.id) ?? [] };
}

// ---------------- r5: DB save gate (real IndexedDB lock + failure injection) ----------------
function ensureDbSaveGate(db) {
  if (window.__worldMergeGateInstalled) return;
  window.__worldMergeGateInstalled = true;
  window.__worldMergePutCalls = 0;
  window.__worldMergeFailNext = false;
  const originalPut = db.cartridges.put.bind(db.cartridges);
  window.__worldMergeOriginalPut = originalPut;
  // Keep the original Dexie request synchronous so its transaction zone stays
  // intact; only count the write and allow a deterministic injected failure.
  db.cartridges.put = function patchedCartridgePut(...args) {
    window.__worldMergePutCalls += 1;
    if (window.__worldMergeFailNext) {
      window.__worldMergeFailNext = false;
      throw new Error(window.__worldMergeFailMessage || '模擬DB保存失敗');
    }
    return originalPut(...args);
  };
}

export async function installDbSaveGate() {
  const { db } = await getHandles();
  ensureDbSaveGate(db);
  return { installed: true };
}

// Hold a real readwrite IndexedDB transaction on the cartridges store. The
// save transaction queued behind it must wait, exactly like a slow DB write,
// while the UI stays responsive.
export async function holdDbPut() {
  const { db } = await getHandles();
  ensureDbSaveGate(db);
  const raw = db.backendDB();
  if (!raw) throw Error('IndexedDB backend unavailable');
  if (window.__worldMergeHold) throw Error('DB hold already active');
  const tx = raw.transaction(['cartridges'], 'readwrite');
  const store = tx.objectStore('cartridges');
  const lock = { tx, released: false, requests: 0, done: null, fail: null };
  lock.done = new Promise((resolve) => {
    tx.oncomplete = () => resolve({ aborted: false });
    tx.onabort = () => resolve({ aborted: true });
    tx.onerror = () => {};
  });
  window.__worldMergeHold = lock;
  const pump = () => {
    if (lock.released) return;
    lock.requests += 1;
    const req = store.get('__worldMergeLockProbe__');
    req.onsuccess = () => {
      if (lock.released) return;
      // Issue the next request in the same callback so the transaction stays active.
      pump();
    };
    req.onerror = () => {
      if (lock.released) return;
      pump();
    };
  };
  pump();
  return { held: true, putCalls: window.__worldMergePutCalls };
}

export async function releaseDbPut(options = {}) {
  const { db } = await getHandles();
  ensureDbSaveGate(db);
  const opts = options && typeof options === 'object' ? options : {};
  if (opts.fail) {
    window.__worldMergeFailNext = true;
    window.__worldMergeFailMessage = typeof opts.message === 'string' ? opts.message : '模擬DB保存失敗';
  }
  const lock = window.__worldMergeHold;
  if (!lock) return { released: false, fail: !!opts.fail };
  lock.released = true;
  await lock.done;
  if (window.__worldMergeHold === lock) window.__worldMergeHold = null;
  return { released: true, fail: !!opts.fail };
}

export async function dbPutCount() {
  return { calls: window.__worldMergePutCalls ?? 0 };
}

export async function startSave() {
  const btn = q('[data-world-editor-save]');
  if (!btn) throw Error('save button missing');
  click(btn);
  await sleep(150);
  return { started: true, putCalls: window.__worldMergePutCalls ?? 0 };
}

export async function waitSaveSettled(timeout = 15000) {
  await waitFor(() => {
    const modal = q('[data-world-editor-modal]');
    const btn = q('[data-world-editor-save]');
    return !!modal && modal.getAttribute('data-world-editor-saving-state') === '0'
      && !!btn && !btn.disabled;
  }, 'save settled', timeout);
  await sleep(180);
  return { settled: true, putCalls: window.__worldMergePutCalls ?? 0 };
}

// ---------------- r5: close/confirm helpers ----------------
export function installConfirmSpy(returnValue = false) {
  if (!window.__worldMergeRealConfirm) window.__worldMergeRealConfirm = window.confirm;
  window.__worldMergeConfirmCalls = [];
  window.__worldMergeConfirmReturn = !!returnValue;
  window.confirm = (message) => {
    window.__worldMergeConfirmCalls.push(String(message));
    return window.__worldMergeConfirmReturn;
  };
  return { installed: true };
}

export function setConfirmReturn(value) {
  window.__worldMergeConfirmReturn = !!value;
  return { value: !!value };
}

export function confirmState() {
  return {
    calls: (window.__worldMergeConfirmCalls ?? []).slice(),
    returnValue: window.__worldMergeConfirmReturn ?? null,
  };
}

export function resetConfirmSpy() {
  if (window.__worldMergeRealConfirm) {
    window.confirm = window.__worldMergeRealConfirm;
    delete window.__worldMergeRealConfirm;
  }
  delete window.__worldMergeConfirmCalls;
  delete window.__worldMergeConfirmReturn;
  return { reset: true };
}

export function pressEscape() {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return { pressed: true };
}

export function clickEditorCloseButton() {
  const modal = q('[data-world-editor-modal]');
  const pane = modal?.closest('[data-floating-pane]');
  const buttons = pane ? qa('.byobu-floating-actions button', pane) : [];
  const close = buttons[buttons.length - 1];
  if (!close) throw Error('editor close button missing');
  click(close);
  return { clicked: true };
}

// ---------------- r5: roster and language helpers ----------------
export async function selectEditorTabByData(tabName) {
  const tab = q(`[data-world-tab="${tabName}"]`);
  if (!tab) throw Error('editor tab missing: ' + tabName);
  click(tab);
  await sleep(110);
  return { tab: tabName };
}

export async function setRosterNote(actorId, role, profile) {
  click(q('[data-world-tab="roster"]'));
  await sleep(110);
  if (role !== undefined) {
    const input = q(`[data-world-roster-role="${actorId}"]`);
    if (!input) throw Error('roster role input missing: ' + actorId);
    setInputValue(input, role);
    await sleep(70);
  }
  if (profile !== undefined) {
    const ta = q(`[data-world-roster-profile="${actorId}"]`);
    if (!ta) throw Error('roster profile input missing: ' + actorId);
    setInputValue(ta, profile);
    await sleep(70);
  }
  return { actorId, role: role ?? null, profile: profile ?? null };
}

export async function clearRosterNote(actorId) {
  click(q('[data-world-tab="roster"]'));
  await sleep(110);
  const input = q(`[data-world-roster-role="${actorId}"]`);
  const ta = q(`[data-world-roster-profile="${actorId}"]`);
  if (!input) throw Error('roster role input missing: ' + actorId);
  setInputValue(input, '');
  await sleep(70);
  if (ta) {
    setInputValue(ta, '');
    await sleep(70);
  }
  return { actorId, cleared: true };
}

export async function rosterState() {
  const modal = q('[data-world-editor-modal]');
  const role = q('[data-world-roster-role="a"]');
  const actor1 = q('[data-world-roster-role="actor1"]');
  const actor65 = q('[data-world-roster-role="actor65"]');
  return {
    rosterCount: Number(modal?.getAttribute('data-world-count-roster') ?? 'NaN'),
    rosterIds: (modal?.getAttribute('data-world-roster-note-ids') ?? '').split(',').filter(Boolean),
    tabLabel: q('[data-world-tab="roster"]')?.textContent ?? '',
    sectionTitles: qa('[data-world-editor-modal] .llm-settings-section-title span').map((el) => el.textContent ?? ''),
    errorText: q('[data-world-editor-error]')?.textContent ?? '',
    statusText: q('.llm-settings-status')?.textContent ?? '',
    roleValue: role?.value ?? null,
    actor1Value: actor1?.value ?? null,
    actor65Value: actor65?.value ?? null,
    overLimitVisible: !!q('[data-world-roster-over-limit]'),
    actor65Present: !!actor65,
  };
}

export async function setEditorLanguage(lang) {
  const { runtime } = await getHandles();
  runtime.setLanguage(lang, { persist: false });
  await sleep(140);
  return { lang };
}

export async function conflictDisplayState() {
  return {
    errorText: q('[data-world-editor-error]')?.textContent ?? '',
    errorHead: q('[data-world-editor-error]')?.firstChild?.textContent ?? '',
    detailLines: qa('[data-world-editor-conflict-details] > div').map((el) => el.textContent ?? ''),
    statusText: q('.llm-settings-status')?.textContent ?? '',
    title: q('.llm-settings-section-title span')?.textContent ?? '',
    docLang: document.documentElement.lang ?? '',
  };
}

/** Pick a synthetic PNG in the board-background file input without waiting for it. */
export async function pickBoardBackground(name) {
  const input = q('[data-world-upload-bg]')?.parentElement?.querySelector('input[type="file"]');
  if (!input) throw Error('board background input missing');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  canvas.getContext('2d').fillRect(0, 0, 16, 16);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const files = new DataTransfer();
  files.items.add(new File([blob], name, { type: 'image/png' }));
  input.files = files.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(150);
  return { saveDisabled: q('[data-world-editor-save]')?.disabled ?? null };
}

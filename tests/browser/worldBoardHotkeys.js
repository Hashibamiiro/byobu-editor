// Synthetic browser QA for per-work world board I/M keyboard assignments.
// No real network/LLM/TTS: fixtures are seeded directly into IndexedDB.
let db, useViewerStore, runtime;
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

async function waitFor(fn, label, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const value = fn();
      if (value) return value;
    } catch { /* retry */ }
    await sleep(40);
  }
  throw Error('timeout: ' + label);
}

async function waitForAsync(fn, label, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const value = await fn();
      if (value) return value;
    } catch { /* retry */ }
    await sleep(60);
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

function pressKey(key, init = {}, target = document.body) {
  const ev = new KeyboardEvent('keydown', {
    key, code: `Key${key.toUpperCase()}`, bubbles: true, cancelable: true, ...init,
  });
  target.dispatchEvent(ev);
  return ev;
}

function assertFixture(id) {
  return id;
}

function board(id, extra = {}) {
  return {
    id,
    label: id === 'map' ? '地図' : id === 'inv' ? '持ち物' : id === 'app' ? 'アプリ' : id,
    backgroundImage: id === 'map' ? 'map.png' : '',
    pins: id === 'map' ? [{id: 'tower', label: '時計塔', x: 30, y: 40}] : [],
    ...extra,
  };
}

function workFixture(id, name, boards) {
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
        description: 'SYNTHETIC_WORK',
        extensions: {
          byobu: {
            cast: {
              narrator: {name: '地の文', slot: 0, voice: ''},
              a: {name: 'アリス', slot: 1, voice: 'v1'},
            },
            initialCast: ['a'],
            lines: [{lineId: 'l0', speaker: 'a', text: 'テストの台詞。'}],
          },
          byobuLore: [
            {id: 'lore1', name: '鍵の設定', keys: ['鍵'], content: '大事な設定。', enabled: true},
          ],
          byobuWorld: {
            version: 2,
            axes: [
              {
                id: 'outfit',
                label: '服装',
                target: 'character',
                applyMode: 'confirm',
                options: [{id: 'robe', label: '法衣'}],
              },
            ],
            boards,
            statusItems: [{id: 'day', label: '日時', value: '1日目 10:00'}],
            rosterNotes: {a: {role: '主人公', profile: 'テスト用の紹介'}},
            buttons: [{id: 'btn1', label: '待機', dock: 'left', actionText: '待つ。'}],
          },
        },
      },
    },
  };
}

async function resetApp() {
  if (!db) db = (await appImport('/src/db/database.ts')).db;
  if (!useViewerStore) useViewerStore = (await appImport('/src/store/useViewerStore.ts')).useViewerStore;
  if (!runtime) runtime = await appImport('/src/i18n/runtime.ts');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    cartridges: [], stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1,
    boardEditorOpen: false, boardEditorDirty: false, activeBoardId: null, openMenu: '',
    ready: false, composerText: '', pendingComposerDraft: null,
  });
  await sleep(100);
}

async function bootWithWorks(works) {
  for (const w of works) await db.cartridges.add(w);
  useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null});
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(works[0].id);
  await waitFor(() => q('.byobu-shell') && useViewerStore.getState().activeCartridge?.id === works[0].id, 'byobu shell');
  await sleep(120);
}

async function selectWork(id) {
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(() => useViewerStore.getState().activeCartridge?.id === id && !useViewerStore.getState().loading, `selected ${id}`);
  await sleep(120);
}

async function openEditor() {
  click(q('[data-world-editor-open]'));
  await waitFor(() => q('[data-world-editor-modal]'), 'world editor modal');
  await sleep(80);
}

async function closeEditor() {
  useViewerStore.getState().setBoardEditorOpen(false);
  await waitFor(() => !q('[data-world-editor-modal]'), 'world editor closed');
  await sleep(80);
}

async function selectEditorBoard(id) {
  click(q(`[data-world-board-select="${id}"]`));
  await sleep(80);
}

function storedBoard(workId, boardId) {
  return db.cartridges.get(workId).then(rec =>
    rec?.card?.data?.extensions?.byobuWorld?.boards?.find(b => b.id === boardId));
}

async function waitStoredHotkey(workId, boardId, expected) {
  await waitForAsync(async () => {
    const b = await storedBoard(workId, boardId);
    if (!b) return false;
    if (expected) return b.hotkey === expected;
    return !Object.hasOwn(b, 'hotkey');
  }, `saved hotkey ${workId}/${boardId}=${expected || 'unset'}`);
  await sleep(100);
}

async function chooseAndSaveHotkey(workId, boardId, value, expected) {
  await selectEditorBoard(boardId);
  const sel = q('[data-world-board-hotkey]');
  if (!sel) throw Error('hotkey selector missing');
  selectValue(sel, value);
  await sleep(80);
  click(q('[data-world-editor-save]'));
  await waitStoredHotkey(workId, boardId, expected);
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    try { localStorage.setItem('byobu.lang', 'ja'); } catch { /* ignore */ }
    runtime.setLanguage('ja', {persist: false});

    const workA = workFixture('work-a', '作品A', [
      board('map', {actionTemplate: '{pin}へ。', timeOptions: ['朝'], actionOptions: ['見る']}),
      board('inv', {
        kind: 'cards', defaultLayout: 'list', pins: [],
        cards: [{id: 'key', title: '星の鍵', badge: 'x1', actionText: '「{title}」を使う。'}],
      }),
      board('app', {kind: 'cards', pins: [], cards: []}),
    ]);
    const workB = workFixture('work-b', '作品B', [
      board('bmap', {id: 'bmap', label: 'Bの地図', hotkey: 'M'}),
      board('binv', {id: 'binv', label: 'Bの持ち物', kind: 'cards', pins: [], cards: [], hotkey: 'I'}),
    ]);
    await bootWithWorks([workA, workB]);
    await useViewerStore.getState().selectCartridge('work-a');
    await waitFor(() => q('[data-world-editor-open]'), 'world bar');
    await sleep(100);

    ok('initial state has no active board and no fuf_tab override',
      useViewerStore.getState().activeBoardId === null
      && !useViewerStore.getState().localVarOverrides.fuf_tab,
      json({activeBoardId: useViewerStore.getState().activeBoardId, vars: useViewerStore.getState().localVarOverrides}));

    const fetchBefore = window.__worldHotkeysFetchCalls.length;
    const beforeVars = json(useViewerStore.getState().localVarOverrides);

    // Old global L/A/I/M shortcuts must do nothing when no board is assigned.
    for (const key of ['i', 'm', 'l', 'a', 'I', 'M']) pressKey(key);
    await sleep(120);
    const afterOld = useViewerStore.getState();
    ok('unassigned/global I/M/L/A keys are complete no-ops (no activeBoardId, no fuf_tab)',
      afterOld.activeBoardId === null && json(afterOld.localVarOverrides) === beforeVars,
      json({activeBoardId: afterOld.activeBoardId, vars: afterOld.localVarOverrides}));

    // Editor selector defaults to unassigned and lists only empty/I/M.
    await openEditor();
    let hotkeySelect = q('[data-world-board-hotkey]');
    ok('world editor exposes an optional hotkey selector defaulting to unassigned',
      !!hotkeySelect && hotkeySelect.value === ''
      && json(qa('option', hotkeySelect).map(o => o.value)) === json(['', 'I', 'M']),
      json({value: hotkeySelect?.value, options: hotkeySelect ? qa('option', hotkeySelect).map(o => o.value) : []}));
    const fieldText = hotkeySelect?.closest('.llm-settings-field')?.textContent ?? '';
    ok('selector label is shown in the board settings', fieldText.includes('キーボード割当（任意）'), fieldText);

    // Assign I to the pin board "map" and save.
    await chooseAndSaveHotkey('work-a', 'map', 'I', 'I');
    const savedA = await db.cartridges.get('work-a');
    const savedWorld = savedA.card.data.extensions.byobuWorld;
    const savedBoards = savedWorld.boards;
    ok('saved manifest stores board hotkey I while keeping existing board data',
      savedBoards.find(b => b.id === 'map')?.hotkey === 'I'
      && savedBoards.find(b => b.id === 'map')?.pins?.[0]?.label === '時計塔'
      && savedBoards.find(b => b.id === 'map')?.actionTemplate === '{pin}へ。'
      && savedBoards.find(b => b.id === 'map')?.timeOptions?.[0] === '朝',
      json(savedBoards.find(b => b.id === 'map')));
    ok('existing card board data is preserved and unassigned boards gain no hotkey field',
      savedBoards.find(b => b.id === 'inv')?.kind === 'cards'
      && savedBoards.find(b => b.id === 'inv')?.defaultLayout === 'list'
      && savedBoards.find(b => b.id === 'inv')?.cards?.[0]?.title === '星の鍵'
      && !Object.hasOwn(savedBoards.find(b => b.id === 'inv') || {}, 'hotkey')
      && !Object.hasOwn(savedBoards.find(b => b.id === 'app') || {}, 'hotkey'),
      json(savedBoards.filter(b => b.id !== 'map')));
    ok('axes/status/roster/buttons and unrelated work data survive saving a hotkey',
      savedWorld.axes?.length === 1 && savedWorld.axes[0].options?.[0]?.label === '法衣'
      && savedWorld.statusItems?.[0]?.value === '1日目 10:00'
      && savedWorld.rosterNotes?.a?.role === '主人公'
      && savedWorld.buttons?.[0]?.label === '待機'
      && savedA.card.data.extensions.byobuLore?.[0]?.content === '大事な設定。'
      && savedA.card.data.extensions.byobu?.lines?.[0]?.text === 'テストの台詞。',
      json({axes: savedWorld.axes, status: savedWorld.statusItems, roster: savedWorld.rosterNotes, buttons: savedWorld.buttons}));

    // While the world editor modal is open, assigned keys must be blocked.
    pressKey('i');
    await sleep(80);
    ok('world editor modal guards assigned I key', useViewerStore.getState().activeBoardId === null,
      String(useViewerStore.getState().activeBoardId));
    await closeEditor();

    pressKey('i');
    await sleep(120);
    ok('assigned I key opens the work board in the right pane',
      useViewerStore.getState().activeBoardId === 'map' && !!q('[data-interactive-board="map"]'),
      json({activeBoardId: useViewerStore.getState().activeBoardId, hasView: !!q('[data-interactive-board="map"]')}));
    ok('opening a board does not send or insert any action text',
      useViewerStore.getState().pendingComposerDraft === null
      && useViewerStore.getState().composerText === ''
      && window.__worldHotkeysFetchCalls.length === fetchBefore,
      json({draft: useViewerStore.getState().pendingComposerDraft, text: useViewerStore.getState().composerText, fetch: window.__worldHotkeysFetchCalls}));

    pressKey('i');
    await sleep(80);
    ok('pressing assigned I key again toggles the board closed', useViewerStore.getState().activeBoardId === null);

    const beforeUnassigned = json(useViewerStore.getState().localVarOverrides);
    for (const key of ['m', 'l', 'a']) pressKey(key);
    await sleep(100);
    ok('unassigned M and removed global L/A do nothing even when I is assigned',
      useViewerStore.getState().activeBoardId === null
      && json(useViewerStore.getState().localVarOverrides) === beforeUnassigned,
      json({activeBoardId: useViewerStore.getState().activeBoardId, vars: useViewerStore.getState().localVarOverrides}));

    // Assign M to the card board "inv" and keep map's I assignment.
    await openEditor();
    await chooseAndSaveHotkey('work-a', 'inv', 'M', 'M');
    const savedInv = await storedBoard('work-a', 'inv');
    const savedMap = await storedBoard('work-a', 'map');
    ok('assigning M to a card board keeps its cards and the other board hotkey',
      savedInv?.hotkey === 'M' && savedInv?.cards?.[0]?.id === 'key' && savedMap?.hotkey === 'I',
      json({inv: savedInv, map: savedMap}));
    await closeEditor();

    pressKey('m');
    await sleep(120);
    ok('assigned M key opens the card board',
      useViewerStore.getState().activeBoardId === 'inv' && !!q('[data-interactive-board="inv"]') && !!q('[data-card-board-view]'),
      json({id: useViewerStore.getState().activeBoardId, cardView: !!q('[data-card-board-view]')}));
    ok('opening a card board via M does not execute a card action or send anything',
      useViewerStore.getState().pendingComposerDraft === null
      && window.__worldHotkeysFetchCalls.length === fetchBefore,
      json({draft: useViewerStore.getState().pendingComposerDraft, fetch: window.__worldHotkeysFetchCalls}));
    pressKey('m');
    await sleep(80);
    ok('assigned M key toggles the card board closed', useViewerStore.getState().activeBoardId === null);

    // I and M both resolve independently.
    pressKey('i'); await sleep(80);
    ok('I opens map independently of M assignment', useViewerStore.getState().activeBoardId === 'map');
    pressKey('i'); await sleep(60);

    // Conflict resolution: assigning I to inv clears I from map.
    await openEditor();
    await chooseAndSaveHotkey('work-a', 'inv', 'I', 'I');
    const conflictInv = await storedBoard('work-a', 'inv');
    const conflictMap = await storedBoard('work-a', 'map');
    ok('assigning an already-used key moves it: inv gets I and map loses I (M is also cleared from inv)',
      conflictInv?.hotkey === 'I' && conflictMap && !Object.hasOwn(conflictMap, 'hotkey'),
      json({inv: conflictInv, map: conflictMap}));
    await closeEditor();

    pressKey('i');
    await sleep(100);
    ok('moved I key now opens inv', useViewerStore.getState().activeBoardId === 'inv');
    pressKey('i'); await sleep(60);
    pressKey('m'); await sleep(80);
    ok('M is unassigned after inv moved to I', useViewerStore.getState().activeBoardId === null);

    // Per-work assignments: work B's I/M point at B's boards only.
    await selectWork('work-b');
    pressKey('m'); await sleep(100);
    const bM = useViewerStore.getState().activeBoardId;
    pressKey('m'); await sleep(60);
    pressKey('i'); await sleep(100);
    const bI = useViewerStore.getState().activeBoardId;
    ok('work B uses its own per-work M/I board assignments',
      bM === 'bmap' && bI === 'binv' && !!q('[data-interactive-board="binv"]'),
      json({m: bM, i: bI}));
    pressKey('i'); await sleep(60);

    await selectWork('work-a');
    pressKey('i'); await sleep(100);
    ok('switching back to work A restores A assignments without leaking B boards',
      useViewerStore.getState().activeBoardId === 'inv',
      String(useViewerStore.getState().activeBoardId));
    pressKey('i'); await sleep(60);
    pressKey('m'); await sleep(80);
    ok('A still has no M assignment after visiting B', useViewerStore.getState().activeBoardId === null);

    // Guard checks while A has inv assigned to I.
    const guardInput = document.createElement('input');
    guardInput.id = 'hotkey-guard-input';
    const guardTextarea = document.createElement('textarea');
    const guardSelect = document.createElement('select');
    guardSelect.innerHTML = '<option value="">x</option>';
    const guardEditable = document.createElement('div');
    guardEditable.contentEditable = 'true';
    guardEditable.textContent = '編集可能';
    document.body.append(guardInput, guardTextarea, guardSelect, guardEditable);
    await sleep(40);

    for (const [label, target] of [
      ['input', guardInput],
      ['textarea', guardTextarea],
      ['select', guardSelect],
      ['contenteditable', guardEditable],
    ]) {
      pressKey('i', {}, target);
      await sleep(60);
      ok(`editable target guard (${label}) blocks assigned I key`, useViewerStore.getState().activeBoardId === null,
        String(useViewerStore.getState().activeBoardId));
    }
    guardInput.focus();
    pressKey('i');
    await sleep(60);
    ok('focused editable guard blocks assigned I key even when dispatched on body',
      useViewerStore.getState().activeBoardId === null, String(useViewerStore.getState().activeBoardId));
    guardInput.blur();

    for (const [label, init] of [
      ['ctrl', {ctrlKey: true}],
      ['meta', {metaKey: true}],
      ['alt', {altKey: true}],
      ['shift', {shiftKey: true}],
    ]) {
      pressKey('i', init);
      await sleep(50);
      ok(`modifier guard (${label}) blocks assigned I key`, useViewerStore.getState().activeBoardId === null,
        String(useViewerStore.getState().activeBoardId));
    }
    const repeatEv = pressKey('i', {repeat: true});
    await sleep(50);
    ok('repeated keydown does not toggle an assigned board', useViewerStore.getState().activeBoardId === null && !repeatEv.defaultPrevented);

    for (const node of [guardInput, guardTextarea, guardSelect, guardEditable]) node.remove();
    await sleep(40);

    // Modal guards: floating world editor and settings overlay.
    await openEditor();
    pressKey('i'); await sleep(80);
    ok('floating world editor modal blocks assigned I key', useViewerStore.getState().activeBoardId === null);
    await closeEditor();

    useViewerStore.setState({overlayMode: 'settings'});
    await waitFor(() => q('[role="dialog"][aria-modal="true"]'), 'settings modal');
    await sleep(80);
    pressKey('i'); pressKey('m');
    await sleep(80);
    ok('settings modal blocks assigned hotkeys and does not close overlay',
      useViewerStore.getState().activeBoardId === null && useViewerStore.getState().overlayMode === 'settings',
      json({id: useViewerStore.getState().activeBoardId, overlay: useViewerStore.getState().overlayMode}));
    useViewerStore.setState({overlayMode: ''});
    await waitFor(() => !q('.settings-shade'), 'settings closed');
    await sleep(80);

    // Empty selection clears the assignment; key becomes a no-op again.
    await openEditor();
    await chooseAndSaveHotkey('work-a', 'inv', '', '');
    const clearedInv = await storedBoard('work-a', 'inv');
    ok('selecting empty hotkey removes the stored field without touching the board',
      clearedInv && !Object.hasOwn(clearedInv, 'hotkey') && clearedInv.cards?.[0]?.id === 'key',
      json(clearedInv));

    // Five-language UI coverage of the new strings.
    const labelByLang = {
      ja: 'キーボード割当（任意）',
      en: 'Keyboard assignment (optional)',
      'zh-CN': '键盘分配（可选）',
      'zh-TW': '鍵盤指派（選填）',
      ko: '키보드 할당(선택)',
    };
    const helpByLang = {
      ja: 'I / M はこの作品の割当ボードだけを開閉します',
      en: 'I / M only open or close the board assigned in this work',
      'zh-CN': 'I / M 仅打开或关闭本作品中已分配的面板',
      'zh-TW': 'I / M 僅開啟或關閉本作品中已指派的面板',
      ko: 'I / M은 이 작품에서 할당한 보드만 열고 닫습니다',
    };
    for (const lang of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) {
      runtime.setLanguage(lang, {persist: false});
      await sleep(120);
      hotkeySelect = q('[data-world-board-hotkey]');
      const labelText = hotkeySelect?.closest('.llm-settings-field')?.querySelector('span')?.textContent ?? '';
      const helpText = hotkeySelect?.closest('.llm-settings-grid')?.nextElementSibling?.textContent ?? '';
      ok(`selector label translates (${lang})`, labelText === labelByLang[lang],
        json({actual: labelText, expected: labelByLang[lang]}));
      ok(`selector help translates (${lang})`, helpText.includes(helpByLang[lang]),
        json({actual: helpText, expected: helpByLang[lang]}));
    }
    runtime.setLanguage('ja', {persist: false});
    await sleep(100);
    await closeEditor();

    pressKey('i'); await sleep(80);
    ok('cleared/unassigned I key is a no-op after save', useViewerStore.getState().activeBoardId === null,
      String(useViewerStore.getState().activeBoardId));
    ok('no external network calls were attempted during hotkey/UI checks',
      window.__worldHotkeysFetchCalls.length === 0,
      json(window.__worldHotkeysFetchCalls));

    notes.push(`checks: ${checks.length}, fetchCalls: ${window.__worldHotkeysFetchCalls.length}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack ?? e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

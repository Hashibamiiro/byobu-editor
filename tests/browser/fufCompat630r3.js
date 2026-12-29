// Synthetic isolated browser QA for legacy FUF UI gating on ordinary Risu logs.
// No real network/LLM/TTS/services: only synthetic IndexedDB works and logs.
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { buildNewWorkCard } from '/src/core/newWork.ts';
import { setLanguage } from '/src/i18n/runtime.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = (sel, root = document) => root.querySelector(sel);
const qa = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const json = (value) => JSON.stringify(value);

async function waitFor(fn, label, ms = 10000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    try {
      const value = fn();
      if (value) return value;
    } catch { /* retry */ }
    await sleep(50);
  }
  throw Error('timeout: ' + label);
}

function click(el) {
  if (!el) throw Error('click: element missing');
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
}

function findText(selector, root, matcher) {
  return qa(selector, root).find((el) => matcher(text(el)));
}

function cardBase(name, extensions) {
  return {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: { name, description: 'SYNTHETIC_FUF_COMPAT_QA', extensions },
  };
}

function nativeWorkCard(name) {
  return cardBase(name, {
    byobu: {
      cast: {
        narrator: { name: '地の文', slot: 0, voice: '' },
        hero: { name: 'アリス', slot: 1, voice: 'v1', expressions: { normal: 'hero_normal.png' } },
      },
      initialCast: ['hero'],
      lines: [
        { lineId: 'l0', speaker: 'hero', text: '雨が降っている。' },
        { lineId: 'l1', speaker: 'narrator', text: '街は静かだ。' },
      ],
    },
  });
}

function oldFufCard(name) {
  return cardBase(name, {
    risuai: {
      defaultVariables: [
        'fuf_rankname=年季会員',
        'fuf_eum=12',
        'fuf_bul=3',
        'fuf_house=月見荘',
        'fuf_markat=0',
        'fuf_time=09:30',
        'fuf_date=4月',
        'fuf_dow=金',
        'fuf_season=春',
        'fuf_locname=旧市街',
        'fuf_locarea=北区',
        'fuf_rank=2',
        'fuf_myoutfit=制服',
        'fuf_appbody=月夜の予定',
        'fuf_fold=closed',
      ].join('\n'),
    },
  });
}

function workRecord(id, name, card) {
  return {
    id,
    name,
    fileName: `${name}.charx`,
    importedAt: 1000,
    assetCount: 0,
    card,
  };
}

const ordinaryRisuLog = {
  name: '通常Risuログ',
  message: [
    { role: 'user', data: 'こんにちは' },
    { role: 'char', data: 'やあ' },
  ],
  scriptstate: { hp: '5', route: 'north' },
};

const explicitFufLog = {
  name: 'FUF互換ログ',
  message: [
    { role: 'user', data: '報告' },
    { role: 'char', data: '了解' },
  ],
  scriptstate: {
    fuf_tab: 'app',
    fuf_rankname: '上級会員',
    fuf_eum: '77',
    fuf_bul: '9',
    fuf_house: '星詠宮',
    fuf_locname: '聖都',
    fuf_locarea: '中央区',
    fuf_markat: '3',
    fuf_time: '08:00',
    fuf_date: '12月',
    fuf_dow: '月',
    fuf_season: '冬',
    fuf_rank: '3',
    fuf_myoutfit: '儀礼服',
    fuf_appbody: '特別予約',
  },
};

function collect() {
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  return { checks, failed, notes, ok };
}

export async function run(mobile) {
  const { checks, failed, notes, ok } = collect();
  try {
    // Fresh isolated database only.
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    try { localStorage.clear(); } catch { /* ignore */ }
    setLanguage('ja', { persist: false });

    const stCard = nativeWorkCard('ST作品');
    const newWork = buildNewWorkCard({ title: '新規作品', firstLineText: '雨が降る。', character: null }).card;
    const oldCard = oldFufCard('旧FUF作品');
    await db.cartridges.bulkAdd([
      workRecord('st-work', 'ST作品', stCard),
      workRecord('new-work', '新規作品', newWork),
      workRecord('old-fuf-work', '旧FUF作品', oldCard),
    ]);

    useViewerStore.setState({
      overlayMode: '', activeCartridge: null, activeSession: null, sessions: [],
      error: null, notice: null, cartridges: [], stagePosition: undefined,
      localVarOverrides: {}, mobDrawer: '', mobExpandSlot: 0, loading: false,
    });
    await useViewerStore.getState().bootstrap();
    await sleep(200);

    const selectWork = async (id) => {
      await useViewerStore.getState().selectCartridge(id);
      await waitFor(() => useViewerStore.getState().activeCartridge?.id === id && !useViewerStore.getState().loading, `selected ${id}`);
      await waitFor(() => q('.byobu-shell .fuf-pane'), `shell ${id}`);
      await sleep(180);
    };
    const importLog = async (workId, log) => {
      await selectWork(workId);
      const file = new File([JSON.stringify(log)], `${log.name}.json`, { type: 'application/json' });
      await useViewerStore.getState().importChatLog(file);
      await sleep(320);
    };
    const hasLegacySurface = () => !!q('.fufp') || !!q('[data-mobile-nav]') || !!q('.fuf-subview');
    const openPanel = async () => {
      if (mobile) {
        const nav = q('[data-mobile-nav]');
        if (!nav) return null;
        if (!q('.fufp')) {
          const panelBtn = findText('span', nav, (t) => t.startsWith('パネル'));
          if (!panelBtn) return null;
          click(panelBtn);
          await sleep(120);
        }
      }
      return q('.fufp');
    };
    const openLegacyApp = async () => {
      const existing = q('.fuf-subview');
      if (existing && /聖命教 会員アプリ/.test(text(existing))) return existing;
      const panel = await openPanel();
      if (!panel) return null;
      const appToggle = findText('.tog', panel, (t) => t === 'アプリ' || t.includes('アプリ'));
      if (!appToggle) return null;
      click(appToggle);
      await sleep(150);
      return q('.fuf-subview');
    };

    // ---------- A: ST work + ordinary Risu log with stored non-FUF vars ----------
    await selectWork('st-work');
    ok('A0 ST work starts in native mode', !!useViewerStore.getState().nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!useViewerStore.getState().nativeStage, legacy: hasLegacySurface() }));

    await importLog('st-work', ordinaryRisuLog);
    const aState = useViewerStore.getState();
    ok('A1 ordinary Risu log imports as risu session with stored vars', aState.activeSession?.kind === 'risu' && aState.activeSession?.scriptstate.hp === '5',
      json({ session: aState.activeSession?.kind, vars: aState.activeSession?.scriptstate }));
    ok('A2 nativeStage stays active after ordinary Risu log', !!aState.nativeStage,
      json({ nativeStage: aState.nativeStage }));
    ok('A3 no legacy FUF panel/subview/mobile nav after ordinary Risu log', !hasLegacySurface(),
      json({ fufp: !!q('.fufp'), nav: !!q('[data-mobile-nav]'), subview: !!q('.fuf-subview') }));
    ok('A4 old FUF labels are not exposed in the DOM', !/聖命教|主人公の外見|所持品 \(INVENTORY\)/.test(document.body.textContent ?? ''));

    const beforeHandlerA = JSON.stringify(useViewerStore.getState().localVarOverrides);
    useViewerStore.getState().toggleSubTab('app');
    useViewerStore.getState().toggleSubTab('inv');
    useViewerStore.getState().togglePanelFold();
    useViewerStore.getState().setMobDrawer('panel');
    await sleep(100);
    const afterHandlerA = useViewerStore.getState();
    ok('A5 legacy handlers (toggleSubTab/togglePanelFold/setMobDrawer) are no-ops on ordinary native work', JSON.stringify(afterHandlerA.localVarOverrides) === beforeHandlerA && afterHandlerA.mobDrawer === '',
      json({ before: beforeHandlerA, after: afterHandlerA.localVarOverrides, drawer: afterHandlerA.mobDrawer }));

    await useViewerStore.getState().selectSession(aState.activeSession.id);
    await sleep(180);
    ok('A6 reselecting the ordinary session keeps native mode', !!useViewerStore.getState().nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!useViewerStore.getState().nativeStage, legacy: hasLegacySurface() }));
    await useViewerStore.getState().selectSession('');
    await sleep(180);
    ok('A7 returning to main script keeps native mode', !!useViewerStore.getState().nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!useViewerStore.getState().nativeStage, legacy: hasLegacySurface() }));

    // ---------- B: new work + ordinary Risu log ----------
    await selectWork('new-work');
    ok('B0 new work starts in native mode', !!useViewerStore.getState().nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!useViewerStore.getState().nativeStage, legacy: hasLegacySurface() }));
    await importLog('new-work', { name: '新規通常ログ', message: [{ role: 'user', data: 'やあ' }, { role: 'char', data: 'どうも' }], scriptstate: {} });
    const bState = useViewerStore.getState();
    ok('B1 new work keeps nativeStage and hides legacy FUF UI after ordinary Risu log', !!bState.nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!bState.nativeStage, fufp: !!q('.fufp'), nav: !!q('[data-mobile-nav]'), subview: !!q('.fuf-subview') }));
    const beforeHandlerB = JSON.stringify(bState.localVarOverrides);
    useViewerStore.getState().toggleSubTab('look');
    useViewerStore.getState().togglePanelFold();
    useViewerStore.getState().setMobDrawer('panel');
    await sleep(100);
    const afterHandlerB = useViewerStore.getState();
    ok('B2 legacy handlers stay blocked on new work', JSON.stringify(afterHandlerB.localVarOverrides) === beforeHandlerB && afterHandlerB.mobDrawer === '',
      json({ before: beforeHandlerB, after: afterHandlerB.localVarOverrides, drawer: afterHandlerB.mobDrawer }));

    // ---------- C: old FUF work keeps explicit compatibility ----------
    await selectWork('old-fuf-work');
    const cState = useViewerStore.getState();
    ok('C0 old FUF work has no native stage and keeps legacy surface', !cState.nativeStage && hasLegacySurface(),
      json({ nativeStage: cState.nativeStage, legacy: hasLegacySurface() }));
    let panel = await openPanel();
    ok('C1 old FUF panel shows stored default FUF values', !!panel && /年季会員/.test(text(panel)) && /月見荘/.test(text(panel)) && /旧市街/.test(text(panel)),
      panel ? text(panel).slice(0, 300) : 'no panel');
    let sub = await openLegacyApp();
    ok('C2 old FUF app view remains reachable with stored values', !!sub && /聖命教 会員アプリ/.test(text(sub)) && /年季会員/.test(text(sub)) && /月夜の予定/.test(text(sub)),
      sub ? text(sub).slice(0, 300) : 'no subview');

    // Old FUF work + ordinary Risu log still stays legacy because the work is explicitly FUF.
    await importLog('old-fuf-work', ordinaryRisuLog);
    const c3 = useViewerStore.getState();
    ok('C3 old FUF work with ordinary Risu log still shows legacy surface', !c3.nativeStage && hasLegacySurface(),
      json({ nativeStage: c3.nativeStage, legacy: hasLegacySurface() }));
    panel = await openPanel();
    ok('C4 old FUF panel values survive ordinary Risu log', !!panel && /年季会員/.test(text(panel)) && /旧市街/.test(text(panel)),
      panel ? text(panel).slice(0, 300) : 'no panel');

    // ---------- D: explicit FUF-compatible log on an ST work ----------
    await selectWork('st-work');
    ok('D0 ST work resets to native before explicit FUF log', !!useViewerStore.getState().nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!useViewerStore.getState().nativeStage, legacy: hasLegacySurface() }));
    await importLog('st-work', explicitFufLog);
    const dState = useViewerStore.getState();
    ok('D1 explicit FUF scriptstate is recognized as legacy-compatible', dState.activeSession?.kind === 'risu'
      && dState.activeSession?.scriptstate.fuf_tab === 'app' && dState.nativeStage === null,
      json({ session: dState.activeSession?.kind, tab: dState.activeSession?.scriptstate.fuf_tab, nativeStage: dState.nativeStage }));
    ok('D2 explicit FUF log re-enables legacy surface', hasLegacySurface(),
      json({ fufp: !!q('.fufp'), nav: !!q('[data-mobile-nav]'), subview: !!q('.fuf-subview') }));
    panel = await openPanel();
    ok('D3 explicit FUF log shows stored FUF values in panel', !!panel && /上級会員/.test(text(panel)) && /聖都/.test(text(panel)) && /08:00/.test(text(panel)),
      panel ? text(panel).slice(0, 300) : 'no panel');
    sub = await openLegacyApp();
    ok('D4 explicit FUF app view shows stored member app values', !!sub && /聖命教 会員アプリ/.test(text(sub)) && /上級会員/.test(text(sub)) && /特別予約/.test(text(sub)),
      sub ? text(sub).slice(0, 300) : 'no subview');

    // Returning to the main script must restore native mode and remove legacy UI.
    await useViewerStore.getState().selectSession('');
    await sleep(220);
    const d5 = useViewerStore.getState();
    ok('D5 returning to main script restores native mode after explicit FUF log', !!d5.nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!d5.nativeStage, fufp: !!q('.fufp'), nav: !!q('[data-mobile-nav]'), subview: !!q('.fuf-subview') }));

    // Ordinary Risu log imported again after returning must still be blocked.
    await importLog('st-work', ordinaryRisuLog);
    ok('E1 ordinary Risu log re-import after explicit FUF remains blocked', !!useViewerStore.getState().nativeStage && !hasLegacySurface(),
      json({ nativeStage: !!useViewerStore.getState().nativeStage, legacy: hasLegacySurface() }));

    notes.push(`mode=${mobile ? 'mobile390x844' : 'desktop1366x850'} nativeStage=${!!useViewerStore.getState().nativeStage}`);
    const external = window.__fufCompatFetchCalls ?? [];
    ok('F1 external network requests = 0', external.length === 0, json(external));
    notes.push('externalRequests=' + external.length);
  } catch (error) {
    failed.push('exception: ' + (error?.stack ?? error?.message ?? String(error)));
  }
  return { checks, failed, notes };
}

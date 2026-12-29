// Browser checks for floating window stacking order (image630).
// Synthetic Chrome checks use elementFromPoint at the actual overlap in both
// directions: active window on top after open / click / drag / keyboard focus,
// including the minimized script editor and the portaled lore window, while
// blocking modals stay above and portal boundaries are preserved.
let db, useViewerStore, useScriptNav, runtime;
let React = null, ReactDOM = null;
let root = null, host = null;
let fetchCalls = 0;
const workId = 'work-floating-stack';
const LORE_COUNT = 3;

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
  el.click();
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
    keys: ['key' + (i + 1)],
    secondaryKeys: [],
    content: `Original lore content ${i + 1}. A hero wields {{char}}.`,
    enabled: true,
    constant: false,
    caseSensitive: false,
    position: 'before_history',
    depth: 2,
    order: (i + 1) * 10,
  }));
  return {
    id: workId,
    name: '重なり順テスト',
    fileName: '重なり順テスト.charx',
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
          byobuTerms: {ja: []},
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
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  await sleep(80);
}

function rectOf(el) {
  const r = el.getBoundingClientRect();
  return {left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height};
}

function overlapCenter(a, b) {
  const left = Math.max(a.left, b.left);
  const right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right <= left || bottom <= top) throw Error('no overlap: ' + json({a, b}));
  return {x: Math.round((left + right) / 2), y: Math.round((top + bottom) / 2)};
}

function exposedPoint(rect, other) {
  for (let fy = 0.15; fy <= 0.9; fy += 0.1) {
    for (let fx = 0.08; fx <= 0.95; fx += 0.08) {
      const x = Math.round(rect.left + rect.width * fx);
      const y = Math.round(rect.top + rect.height * fy);
      if (x <= other.left || x >= other.right || y <= other.top || y >= other.bottom) {
        return {x, y};
      }
    }
  }
  throw Error('no exposed point: ' + json({rect, other}));
}

function ownerAt(x, y) {
  const el = document.elementFromPoint(x, y);
  return {el, pane: el instanceof Element ? el.closest('[data-floating-pane]') : null, win: el instanceof Element ? el.closest('.byobu-floating-pane,dialog.script-editor') : null};
}

function setGeometry(el, left, top, width, height) {
  el.style.left = left + 'px';
  el.style.top = top + 'px';
  el.style.width = width + 'px';
  el.style.height = height + 'px';
  el.style.right = 'auto';
  el.style.bottom = 'auto';
  el.style.transform = 'none';
}

function firePointerAt(x, y, type, pointerId = 1, buttons = 1) {
  const target = document.elementFromPoint(x, y);
  if (!target) throw Error('no target at ' + json({x, y}));
  const ev = new PointerEvent(type, {
    bubbles: true, cancelable: true, composed: true,
    pointerId, button: type === 'pointermove' ? -1 : 0, buttons,
    clientX: x, clientY: y, isPrimary: true, pointerType: 'mouse',
  });
  target.dispatchEvent(ev);
  return target;
}

function clickAt(x, y) {
  const target = document.elementFromPoint(x, y);
  if (!target) throw Error('no target at ' + json({x, y}));
  const init = {bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1, clientX: x, clientY: y, detail: 1};
  target.dispatchEvent(new PointerEvent('pointerdown', {...init, pointerId: 1, isPrimary: true, pointerType: 'mouse'}));
  target.dispatchEvent(new MouseEvent('mousedown', init));
  target.dispatchEvent(new PointerEvent('pointerup', {...init, buttons: 0, pointerId: 1, isPrimary: true, pointerType: 'mouse'}));
  target.dispatchEvent(new MouseEvent('mouseup', {...init, buttons: 0}));
  target.dispatchEvent(new MouseEvent('click', {...init, buttons: 0}));
  return target;
}

async function unmountTestRoot() {
  if (root) { try { root.unmount(); } catch { /* ignore */ } root = null; }
  if (host) { try { host.remove(); } catch { /* ignore */ } host = null; }
  await sleep(60);
}

async function mountFloatingPair() {
  await ensureModules();
  host = document.createElement('div');
  host.id = 'floating-pair-stack-test';
  document.getElementById('root').appendChild(host);
  const {FloatingPane} = await appImport('/src/components/FloatingPane.tsx');
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(React.Fragment, null,
    React.createElement(FloatingPane, {title: 'Alpha', ariaLabel: 'Alpha', defaultSide: 'center', onClose: () => {}},
      React.createElement('div', {'data-pair-body': 'alpha'}, 'alpha body')),
    React.createElement(FloatingPane, {title: 'Beta', ariaLabel: 'Beta', defaultSide: 'center', onClose: () => {}},
      React.createElement('div', {'data-pair-body': 'beta'}, 'beta body')),
  ));
  await waitFor(() => qa('[data-floating-pane]', host).length === 2, 'two floating panes');
  await sleep(120);
  const panes = qa('[data-floating-pane]', host);
  const [a, b] = panes;
  setGeometry(a, 120, 120, 360, 260);
  setGeometry(b, 300, 200, 360, 260);
  await sleep(80);
  return {a, b};
}

async function mountScriptAndLore() {
  const work = workFixture();
  await db.cartridges.add(work);
  useViewerStore.setState({cartridges: [work], activeCartridge: work, activeSession: null, sessions: [], notice: null, error: null, loading: false});
  runtime.setLanguage('ja', {persist: false});
  useScriptNav.setState({open: true, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  host = document.createElement('div');
  host.id = 'script-lore-stack-test';
  document.getElementById('root').appendChild(host);
  const {ScriptEditor} = await appImport('/src/components/LeftPane/ScriptEditor.tsx');
  root = ReactDOM.createRoot(host);
  root.render(React.createElement(ScriptEditor, {work}));
  const script = await waitFor(() => q('dialog.script-editor', host), 'script editor dialog');
  await sleep(220);
  click(q('[data-translation-open]', script));
  await waitFor(() => q('[data-lore-open]', script), 'lore launcher');
  click(q('[data-lore-open]', script));
  const lore = await waitFor(() => q('.byobu-floating-pane.lore-translate-window'), 'lore window');
  await waitFor(() => q('[data-lore-window]', lore), 'lore window body');
  await sleep(200);
  return {script, lore};
}

function arrangeScriptLore(script, lore) {
  setGeometry(script, 620, 180, 520, 360);
  setGeometry(lore, 60, 60, 780, 420);
}

function addModal(className, z) {
  const modal = document.createElement('div');
  modal.className = className;
  modal.style.cssText = `position:fixed;inset:0;z-index:${z};background:rgba(0,0,0,.4);`;
  const dialog = document.createElement('div');
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.style.cssText = 'position:absolute;left:200px;top:200px;width:180px;height:120px;';
  modal.appendChild(dialog);
  document.body.appendChild(modal);
  return modal;
}

export async function run() {
  const {checks, failed, notes, ok} = collect();
  try {
    await ensureModules();
    await resetApp();
    fetchCalls = 0;
    const baseFetch = window.fetch.bind(window);
    window.fetch = (...args) => {
      fetchCalls += 1;
      return baseFetch(...args);
    };

    // ---------- 1. FloatingPane pair: open / click / drag / focus ----------
    {
      const {a, b} = await mountFloatingPair();
      const rectA = rectOf(a);
      const rectB = rectOf(b);
      const overlap = overlapCenter(rectA, rectB);
      const hit = ownerAt(overlap.x, overlap.y);
      ok('newly opened second floating pane is on top at the overlap', hit.pane === b,
        json({hit: hit.pane?.getAttribute('aria-label'), overlap}));

      const exposedA = exposedPoint(rectOf(a), rectB);
      clickAt(exposedA.x, exposedA.y);
      await sleep(60);
      ok('clicking the exposed lower pane brings it to the front', ownerAt(overlap.x, overlap.y).pane === a,
        json({after: ownerAt(overlap.x, overlap.y).pane?.getAttribute('aria-label'), exposedA}));

      const exposedB = exposedPoint(rectOf(b), rectOf(a));
      clickAt(exposedB.x, exposedB.y);
      await sleep(60);
      ok('clicking the other pane brings it back to the front in the reverse direction', ownerAt(overlap.x, overlap.y).pane === b,
        json({after: ownerAt(overlap.x, overlap.y).pane?.getAttribute('aria-label'), exposedB}));

      // Drag Alpha's header from its exposed area.
      const headerA = q('.byobu-floating-head', a);
      headerA.setPointerCapture = () => {};
      headerA.releasePointerCapture = () => {};
      headerA.hasPointerCapture = () => false;
      const beforeA = rectOf(a);
      const headerPoint = exposedPoint(rectOf(headerA), rectOf(b));
      firePointerAt(headerPoint.x, headerPoint.y, 'pointerdown', 11, 1);
      await sleep(40);
      firePointerAt(headerPoint.x, headerPoint.y, 'pointermove', 11, 1);
      // pointermove target may now differ; dispatch directly on header as capture would.
      headerA.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, cancelable: true, pointerId: 11, button: -1, buttons: 1, clientX: headerPoint.x + 30, clientY: headerPoint.y + 20, isPrimary: true, pointerType: 'mouse'}));
      await sleep(60);
      headerA.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, cancelable: true, pointerId: 11, button: 0, buttons: 0, clientX: headerPoint.x + 30, clientY: headerPoint.y + 20, isPrimary: true, pointerType: 'mouse'}));
      await sleep(60);
      const afterA = rectOf(a);
      const overlapAfterDrag = overlapCenter(afterA, rectOf(b));
      ok('dragging a lower pane header brings it to the front', ownerAt(overlapAfterDrag.x, overlapAfterDrag.y).pane === a,
        json({before: beforeA, after: afterA, hit: ownerAt(overlapAfterDrag.x, overlapAfterDrag.y).pane?.getAttribute('aria-label')}));

      const focusBtnB = q('.byobu-floating-actions [aria-label="閉じる"]', b);
      focusBtnB.focus();
      await sleep(60);
      const overlap2 = overlapCenter(rectOf(a), rectOf(b));
      ok('keyboard focus inside the lower pane brings it to the front', document.activeElement === focusBtnB && ownerAt(overlap2.x, overlap2.y).pane === b,
        json({activeEq: document.activeElement === focusBtnB, active: document.activeElement?.getAttribute('aria-label'), hit: ownerAt(overlap2.x, overlap2.y).pane?.getAttribute('aria-label'), zA: getComputedStyle(a).zIndex, zB: getComputedStyle(b).zIndex}));

      const focusBtnA = q('.byobu-floating-actions [aria-label="閉じる"]', a);
      focusBtnA.focus();
      await sleep(60);
      ok('keyboard focus back into the other pane reverses the stacking order', document.activeElement === focusBtnA && ownerAt(overlap2.x, overlap2.y).pane === a,
        json({activeEq: document.activeElement === focusBtnA, active: document.activeElement?.getAttribute('aria-label'), hit: ownerAt(overlap2.x, overlap2.y).pane?.getAttribute('aria-label'), zA: getComputedStyle(a).zIndex, zB: getComputedStyle(b).zIndex}));
      await unmountTestRoot();
    }

    // ---------- 2. Script editor + portaled lore window ----------
    {
      const {script, lore} = await mountScriptAndLore();
      ok('lore window stays a direct body portal while the script editor stays in the app root',
        lore.parentElement === document.body && host.contains(script) && !host.contains(lore) && !script.contains(lore));

      arrangeScriptLore(script, lore);
      await sleep(100);
      let overlap = overlapCenter(rectOf(script), rectOf(lore));
      ok('opening the lore window from the script editor puts lore above the script editor',
        ownerAt(overlap.x, overlap.y).win === lore,
        json({hit: ownerAt(overlap.x, overlap.y).win?.className, overlap}));

      const scriptExposed = exposedPoint(rectOf(script), rectOf(lore));
      clickAt(scriptExposed.x, scriptExposed.y);
      await sleep(80);
      ok('clicking the exposed script editor brings it above the lore window',
        ownerAt(overlap.x, overlap.y).win === script,
        json({hit: ownerAt(overlap.x, overlap.y).win?.className, scriptExposed}));

      const loreExposed = exposedPoint(rectOf(lore), rectOf(script));
      clickAt(loreExposed.x, loreExposed.y);
      await sleep(80);
      ok('clicking the exposed lore window brings it back above the script editor',
        ownerAt(overlap.x, overlap.y).win === lore,
        json({hit: ownerAt(overlap.x, overlap.y).win?.className, loreExposed}));

      // Drag the script header from an exposed slice while lore is on top.
      const scriptHeader = q('.script-head', script);
      const scriptHandle = q('.script-handle', script) ?? scriptHeader;
      scriptHandle.setPointerCapture = () => {};
      scriptHandle.releasePointerCapture = () => {};
      scriptHandle.hasPointerCapture = () => false;
      const headerPoint = exposedPoint(rectOf(scriptHandle), rectOf(lore));
      const before = rectOf(script);
      firePointerAt(headerPoint.x, headerPoint.y, 'pointerdown', 21, 1);
      await sleep(40);
      scriptHandle.dispatchEvent(new PointerEvent('pointermove', {bubbles: true, cancelable: true, pointerId: 21, button: -1, buttons: 1, clientX: headerPoint.x - 40, clientY: headerPoint.y + 20, isPrimary: true, pointerType: 'mouse'}));
      await sleep(60);
      scriptHandle.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, cancelable: true, pointerId: 21, button: 0, buttons: 0, clientX: headerPoint.x - 40, clientY: headerPoint.y + 20, isPrimary: true, pointerType: 'mouse'}));
      await sleep(80);
      const afterDrag = rectOf(script);
      const overlapDrag = overlapCenter(afterDrag, rectOf(lore));
      ok('dragging the script header brings the script editor above the lore window',
        ownerAt(overlapDrag.x, overlapDrag.y).win === script && Math.round(afterDrag.left) !== Math.round(before.left),
        json({before, afterDrag, hit: ownerAt(overlapDrag.x, overlapDrag.y).win?.className}));

      // Keyboard focus moves activation across the portal boundary both ways.
      const loreFocus = q('[data-lore-select-all]', lore);
      loreFocus.focus();
      await sleep(80);
      overlap = overlapCenter(rectOf(script), rectOf(lore));
      ok('keyboard focus inside the portaled lore window brings lore to the front',
        document.activeElement === loreFocus && ownerAt(overlap.x, overlap.y).win === lore,
        json({activeEq: document.activeElement === loreFocus, active: document.activeElement?.tagName, hit: ownerAt(overlap.x, overlap.y).win?.className, zScript: getComputedStyle(script).zIndex, zLore: getComputedStyle(lore).zIndex}));

      const scriptFocus = q('[aria-label="台本編集を閉じる"]', script);
      scriptFocus.focus();
      await sleep(80);
      ok('keyboard focus inside the script editor brings it to the front in reverse',
        document.activeElement === scriptFocus && ownerAt(overlap.x, overlap.y).win === script,
        json({activeEq: document.activeElement === scriptFocus, active: document.activeElement?.getAttribute('aria-label'), hit: ownerAt(overlap.x, overlap.y).win?.className, zScript: getComputedStyle(script).zIndex, zLore: getComputedStyle(lore).zIndex}));

      // Minimized script editor heading still participates in stacking.
      arrangeScriptLore(script, lore);
      await sleep(80);
      clickAt(...Object.values(exposedPoint(rectOf(script), rectOf(lore))));
      await sleep(60);
      click(q('[aria-label="最小化"]', script));
      await waitFor(() => script.classList.contains('minimized'), 'script minimized');
      await sleep(100);
      const minRect = rectOf(script);
      overlap = overlapCenter(minRect, rectOf(lore));
      ok('minimized script header stays on top after minimizing while active',
        ownerAt(overlap.x, overlap.y).win === script,
        json({minRect, hit: ownerAt(overlap.x, overlap.y).win?.className}));

      const lorePoint = exposedPoint(rectOf(lore), minRect);
      clickAt(lorePoint.x, lorePoint.y);
      await sleep(80);
      ok('clicking lore above the minimized script brings lore to the front',
        ownerAt(overlap.x, overlap.y).win === lore,
        json({hit: ownerAt(overlap.x, overlap.y).win?.className}));

      const minHeaderPoint = exposedPoint(rectOf(q('.script-head', script)), rectOf(lore));
      clickAt(minHeaderPoint.x, minHeaderPoint.y);
      await sleep(80);
      ok('clicking the exposed minimized script header brings the script editor back to the front',
        ownerAt(overlap.x, overlap.y).win === script && script.classList.contains('minimized'),
        json({hit: ownerAt(overlap.x, overlap.y).win?.className, minHeaderPoint}));

      click(q('[aria-label="元に戻す"]', script));
      await waitFor(() => !script.classList.contains('minimized'), 'script restored');
      await sleep(100);

      // ---------- 3. Blocking modals: app-level shades and script confirm ----------
      arrangeScriptLore(script, lore);
      await sleep(80);
      // Put lore on top first.
      const lp = exposedPoint(rectOf(lore), rectOf(script));
      clickAt(lp.x, lp.y);
      await sleep(60);
      overlap = overlapCenter(rectOf(script), rectOf(lore));
      ok('lore is active before blocking modals open', ownerAt(overlap.x, overlap.y).win === lore);

      // A blocking app modal with the low inline z-index (settings shade = 100)
      // must still cover both managed windows even if lore receives focus.
      const settingsShade = addModal('settings-shade', 100);
      await sleep(100);
      const shadeHit = document.elementFromPoint(overlap.x, overlap.y);
      q('[data-lore-select-all]', lore).focus();
      await sleep(100);
      ok('settings blocking modal stays above floating windows even after keyboard focus',
        !!shadeHit && settingsShade.contains(shadeHit) && Number(getComputedStyle(lore).zIndex) < 100
          && Number(getComputedStyle(script).zIndex) < 100,
        json({hit: shadeHit?.className, loreZ: getComputedStyle(lore).zIndex, scriptZ: getComputedStyle(script).zIndex}));
      settingsShade.remove();
      await sleep(120);
      ok('removing the settings modal restores floating windows above the app layers',
        Number(getComputedStyle(lore).zIndex) > 5010 && Number(getComputedStyle(script).zIndex) > 5010,
        json({loreZ: getComputedStyle(lore).zIndex, scriptZ: getComputedStyle(script).zIndex}));

      const highShade = addModal('settings-shade', 5050);
      await sleep(100);
      const highHit = document.elementFromPoint(overlap.x, overlap.y);
      ok('a blocking modal at 5050 stays above active floating windows',
        !!highHit && highShade.contains(highHit) && Number(getComputedStyle(lore).zIndex) < 5050,
        json({hit: highHit?.className, loreZ: getComputedStyle(lore).zIndex}));
      highShade.remove();
      await sleep(100);

      // Internal blocking confirmation raises its host script editor above lore.
      const textarea = q('textarea[aria-label="本文"]', script);
      const originalText = textarea.value;
      setInputValue(textarea, originalText + '★');
      await waitFor(() => script.getAttribute('data-dirty') === 'true', 'script dirty');
      click(q('[aria-label="台本編集を閉じる"]', script));
      const confirm = await waitFor(() => q('.script-confirm', script), 'script confirm');
      await sleep(120);
      const modalHit = document.elementFromPoint(overlap.x, overlap.y);
      ok('blocking script confirmation stays above the floating lore window and its host is raised',
        !!modalHit && confirm.contains(modalHit) && Number(getComputedStyle(script).zIndex) > Number(getComputedStyle(lore).zIndex),
        json({hit: modalHit?.className, scriptZ: getComputedStyle(script).zIndex, loreZ: getComputedStyle(lore).zIndex}));

      // Close confirm, revert edit.
      click(q('[data-confirm-cancel]', script));
      await waitFor(() => !q('.script-confirm', script), 'confirm closed');
      await sleep(80);
      setInputValue(textarea, originalText);
      await waitFor(() => script.getAttribute('data-dirty') === 'false', 'script clean');
      ok('portal boundary remains intact after modal and focus activations',
        lore.parentElement === document.body && host.contains(script) && !host.contains(lore));

      await unmountTestRoot();
    }

    ok('floating stacking checks perform no network requests', fetchCalls === 0, `fetch calls=${fetchCalls}`);
    notes.push('floating stack UI rendered with React ' + (React.version || 'unknown'));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  } finally {
    document.querySelectorAll('.settings-shade').forEach(el => {
      if (el.closest('#root') === null) el.remove();
    });
    await unmountTestRoot();
  }
  return {checks, failed, notes};
}

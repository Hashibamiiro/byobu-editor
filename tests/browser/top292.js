// Isolated browser checks for floating 台本編集 / 音響編集 titlebar geometry (top292, localhost:4185).
// Verifies flush-to-viewport-top dragging, horizontal clamps, safe-area insets, resize,
// minimize/restore, desktop/mobile breakpoints and mobile work-header visibility.
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const barBtn = label => document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const panel = () => document.querySelector('dialog.script-editor');
const soundDialog = () => document.querySelector('dialog.sound-editor');
const workHeader = () => document.querySelector('.work-header');
const rect = el => {
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return {left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height};
};
const round = r => r && Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Math.round(v * 10) / 10]));
const near = (a, b, tol = 0.75) => Math.abs(a - b) <= tol;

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

function setTextarea(el, value) {
  if (!el) throw Error('textarea missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(70);
}

function dragDelta(handle, dx, dy, pointerId = 41) {
  const r = handle.getBoundingClientRect();
  const x = r.left + Math.min(30, r.width / 2);
  const y = r.top + r.height / 2;
  const opts = (cx, cy, buttons = 1) => ({
    bubbles: true, cancelable: true, composed: true,
    pointerId, pointerType: 'mouse', isPrimary: true, button: 0, buttons,
    clientX: cx, clientY: cy,
  });
  handle.dispatchEvent(new PointerEvent('pointerdown', opts(x, y)));
  handle.dispatchEvent(new PointerEvent('pointermove', opts(x + dx, y + dy)));
  handle.dispatchEvent(new PointerEvent('pointerup', opts(x + dx, y + dy, 0)));
}
const scriptHandle = () => panel()?.querySelector('.script-handle');
const soundHandle = () => soundDialog()?.querySelector('.sound-handle');
const headerButton = label => document.querySelector(`.work-header .byobu-viewer-bar button[aria-label="${label}"]`);
const workHeaderRect = () => workHeader()?.getBoundingClientRect();

function hitHeaderTopmost(label) {
  const btn = headerButton(label) || document.querySelector('.work-header .byobu-viewer-bar button:not(:disabled)');
  if (!btn) return {ok: false, detail: 'no header button'};
  const r = btn.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  const hdr = workHeader();
  return {ok: !!hit && !!hdr && hdr.contains(hit), detail: hit ? `${hit.tagName}.${String(hit.className ?? '')}` : 'null'};
}
function titlebarTopmost(handle) {
  if (!handle) return {ok: false, detail: 'no handle'};
  const r = handle.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + Math.min(18, r.width / 3), r.top + Math.min(8, r.height / 2));
  const dlg = handle.closest('dialog');
  return {ok: !!hit && !!dlg && dlg.contains(hit), detail: hit ? `${hit.tagName}.${String(hit.className ?? '')}` : 'null'};
}
function resetEventCounter() {
  if (!window.__top292Events) {
    window.__top292Events = {count: 0};
    const bump = () => { window.__top292Events.count += 1; };
    window.addEventListener('byobu-preview-request', bump);
    window.addEventListener('byobu-preview-state', bump);
    window.addEventListener('byobu-preview-stop', bump);
  }
  window.__top292Events.count = 0;
}

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  await sleep(150);
}

async function importFixture(url, name = 'bell-287-qa.charx') {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 15000);
  const zone = input.parentElement;
  const res = await fetch(url);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], name, {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 30000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 15000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 15000);
  await sleep(300);
  return active;
}

async function openScript() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  const p = await waitFor(() => panel(), 'script panel opens');
  await sleep(220);
  return p;
}
async function openSound() {
  const btn = barBtn('音響');
  if (!btn) throw Error('音響 button missing');
  await click(btn, '音響 open');
  const d = await waitFor(() => soundDialog(), 'sound dialog opens');
  await waitFor(() => {
    const b = d.querySelector('button[aria-label="閉じる"]');
    return b && !b.disabled;
  }, 'sound dialog ready', 20000);
  await sleep(220);
  return d;
}
function expectedCenter(el) {
  const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
  const area = pane && pane.width > 0 && pane.height > 0 ? pane : {left: 0, top: 0, width: innerWidth, height: innerHeight};
  const r = el.getBoundingClientRect();
  return {
    left: area.left + (area.width - r.width) / 2,
    top: area.top + (area.height - r.height) / 2,
  };
}
function insideViewport(r, tol = 0.75) {
  return !!r && r.left >= -tol && r.top >= -tol && r.right <= innerWidth + tol && r.bottom <= innerHeight + tol;
}

/* ============================ desktop: script editor ============================ */
export async function desktopScript(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    await importFixture(bellUrl);
    const p = await openScript();
    resetEventCounter();

    const initial = rect(p);
    const ec = expectedCenter(p);
    ok('desktop script: default sits centered over the art pane', near(initial.left, ec.left, 3) && near(initial.top, ec.top, 3), JSON.stringify({initial: round(initial), expected: round(ec)}));
    ok('desktop script: default is inside the viewport', insideViewport(initial));
    const cs = getComputedStyle(p);
    ok('desktop script: --float-safe-top resolves from env()', cs.getPropertyValue('--float-safe-top').trim() === '0px', cs.getPropertyValue('--float-safe-top'));

    // full upward drag -> flush to viewport top (no 8px gap)
    dragDelta(scriptHandle(), 0, -innerHeight * 3);
    await sleep(90);
    let r = rect(p);
    ok('desktop script: drag reaches viewport top flush (top=0)', near(r.top, 0), `top=${r.top}`);
    ok('desktop script: flush top keeps panel horizontally inside', r.left >= -0.5 && r.right <= innerWidth + 0.5, JSON.stringify(round(r)));

    // drag to the left edge, at the top
    dragDelta(scriptHandle(), -innerWidth * 3, 0);
    await sleep(90);
    r = rect(p);
    ok('desktop script: drag reaches left edge flush (left=0)', near(r.left, 0), `left=${r.left}`);
    ok('desktop script: top stays flush after horizontal drag', near(r.top, 0), `top=${r.top}`);
    let hit = titlebarTopmost(scriptHandle());
    ok('desktop script: titlebar is topmost at top-left (above work header)', hit.ok, hit.detail);

    // right edge flush, then back off it (not horizontally stuck)
    dragDelta(scriptHandle(), innerWidth * 3, 0);
    await sleep(90);
    r = rect(p);
    ok('desktop script: drag reaches right edge flush', near(innerWidth - r.right, 0), `gap=${innerWidth - r.right}`);
    const rightLeft = r.left;
    dragDelta(scriptHandle(), -90, 0);
    await sleep(80);
    r = rect(p);
    ok('desktop script: can drag back from the right edge (not stuck)', near(r.left, rightLeft - 90, 1.5), `moved=${r.left - rightLeft}`);

    // bottom edge flush
    dragDelta(scriptHandle(), 0, innerHeight * 3);
    await sleep(90);
    r = rect(p);
    ok('desktop script: drag reaches bottom edge flush', near(innerHeight - r.bottom, 0), `gap=${innerHeight - r.bottom}`);

    // reset returns to art-pane center
    await click(p.querySelector('button[aria-label="位置を戻す"]'), 'script reset');
    await sleep(100);
    r = rect(p);
    ok('desktop script: reset re-centers over the art pane', near(r.left, initial.left, 2.5) && near(r.top, initial.top, 2.5), `${Math.round(r.left)},${Math.round(r.top)} vs ${Math.round(initial.left)},${Math.round(initial.top)}`);

    // safe-area simulation via the CSS variables JS reads
    p.style.setProperty('--float-safe-top', '24px');
    p.style.setProperty('--float-safe-left', '12px');
    p.style.setProperty('--float-safe-right', '16px');
    p.style.setProperty('--float-safe-bottom', '18px');
    await sleep(120);
    dragDelta(scriptHandle(), -innerWidth * 3, -innerHeight * 3);
    await sleep(90);
    r = rect(p);
    ok('desktop script: safe-area top inset respected on drag', near(r.top, 24), `top=${r.top}`);
    ok('desktop script: safe-area left inset respected on drag', near(r.left, 12), `left=${r.left}`);
    dragDelta(scriptHandle(), innerWidth * 3, innerHeight * 3);
    await sleep(90);
    r = rect(p);
    ok('desktop script: safe-area right inset respected on drag', near(innerWidth - r.right, 16), `gap=${innerWidth - r.right}`);
    ok('desktop script: safe-area bottom inset respected on drag', near(innerHeight - r.bottom, 18), `gap=${innerHeight - r.bottom}`);
    ok('desktop script: safe-area panel stays inside viewport', insideViewport(r));
    p.style.removeProperty('--float-safe-top');
    p.style.removeProperty('--float-safe-left');
    p.style.removeProperty('--float-safe-right');
    p.style.removeProperty('--float-safe-bottom');
    await sleep(90);

    // no safe area -> flush again, then minimize / restore at the top edge
    dragDelta(scriptHandle(), -innerWidth * 3, -innerHeight * 3);
    await sleep(90);
    r = rect(p);
    ok('desktop script: flush top after clearing safe-area override', near(r.top, 0) && near(r.left, 0), JSON.stringify(round(r)));
    await click(p.querySelector('button[aria-label="最小化"]'), 'script minimize');
    await waitFor(() => p.classList.contains('minimized'), 'script minimized');
    await sleep(90);
    r = rect(p);
    ok('desktop script: minimized at top edge keeps top=0', near(r.top, 0), `top=${r.top}`);
    ok('desktop script: minimized panel is header-sized', r.height > 20 && r.height <= 80, `h=${r.height}`);
    ok('desktop script: minimized panel stays inside viewport', insideViewport(r));
    hit = titlebarTopmost(scriptHandle());
    ok('desktop script: minimized titlebar is topmost', hit.ok, hit.detail);
    await click(p.querySelector('button[aria-label="元に戻す"]'), 'script restore');
    await waitFor(() => !p.classList.contains('minimized'), 'script restored');
    await sleep(110);
    r = rect(p);
    ok('desktop script: restore at top keeps top flush (top=0)', near(r.top, 0), `top=${r.top}`);
    ok('desktop script: restored panel re-expands fully inside viewport', insideViewport(r) && r.height > 200, JSON.stringify(round(r)));
    const restoredLeft = r.left;
    dragDelta(scriptHandle(), 60, 0);
    await sleep(80);
    r = rect(p);
    ok('desktop script: restored panel can still drag horizontally', near(r.left, restoredLeft + 60, 1.5), `moved=${r.left - restoredLeft}`);

    // draft + position retention across minimize/restore; geometry never starts playback
    const ta = p.querySelector('textarea[aria-label="本文"]');
    const originalText = ta.value;
    setTextarea(ta, originalText + '（位置確認）');
    await sleep(80);
    const draftValue = ta.value;
    await click(p.querySelector('button[aria-label="位置を戻す"]'), 'script reset before minimize');
    await sleep(90);
    await click(p.querySelector('button[aria-label="最小化"]'), 'script minimize with draft');
    await waitFor(() => p.classList.contains('minimized'), 'script minimized with draft');
    await click(p.querySelector('button[aria-label="元に戻す"]'), 'script restore with draft');
    await waitFor(() => !p.classList.contains('minimized'), 'script restored with draft');
    await sleep(100);
    ok('desktop script: draft survives minimize/restore', ta.value === draftValue && p.dataset.dirty === 'true', `dirty=${p.dataset.dirty}`);
    ok('desktop script: expanded panel fits inside viewport after restore', insideViewport(rect(p)));
    ok('desktop script: geometry actions never request audio playback', window.__top292Events.count === 0, `events=${window.__top292Events.count}`);
    setTextarea(ta, originalText);
    await sleep(80);
    await click(p.querySelector('button[aria-label="位置を戻す"]'), 'script reset final');
    await sleep(90);
    r = rect(p);
    ok('desktop script: final reset returns to default center', near(r.left, initial.left, 2.5) && near(r.top, initial.top, 2.5), `${Math.round(r.left)},${Math.round(r.top)}`);
    notes.push(`desktop script geometry ${Math.round(initial.width)}x${Math.round(initial.height)} centered at ${Math.round(initial.left)},${Math.round(initial.top)}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

export function realDragStart(kind) {
  const el = kind === 'script' ? panel() : soundDialog();
  if (!el) throw Error(kind + ' panel missing');
  const handle = kind === 'script' ? scriptHandle() : soundHandle();
  const r = handle.getBoundingClientRect();
  const start = {x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2};
  window.__top292Real = {kind, start};
  return {...start, before: round(rect(el))};
}

export function realDragEnd(kind) {
  const {checks, failed, ok} = collect();
  try {
    const el = kind === 'script' ? panel() : soundDialog();
    const handle = kind === 'script' ? scriptHandle() : soundHandle();
    const r = rect(el);
    ok(`desktop ${kind}: real pointer drag reaches viewport top flush (top=0)`, near(r.top, 0), `top=${r.top}`);
    ok(`desktop ${kind}: real pointer drag reaches left edge flush (left=0)`, near(r.left, 0), `left=${r.left}`);
    ok(`desktop ${kind}: real pointer drag stays inside viewport`, insideViewport(r), JSON.stringify(round(r)));
    const hit = titlebarTopmost(handle);
    ok(`desktop ${kind}: titlebar is topmost after real drag to top-left`, hit.ok, hit.detail);
    const beforeLeft = r.left;
    dragDelta(handle, 70, 0);
    // synthetic event sanity after real capture (should also not stick)
    const moved = rect(el);
    ok(`desktop ${kind}: synthetic drag still moves after real drag`, near(moved.left, beforeLeft + 70, 2) || moved.left > beforeLeft + 40, `moved=${moved.left - beforeLeft}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

export async function resetFloating(kind) {
  const {checks, failed, ok} = collect();
  try {
    const el = kind === 'script' ? panel() : soundDialog();
    await click(el.querySelector('button[aria-label="位置を戻す"]'), kind + ' reset');
    await sleep(110);
    const r = rect(el);
    const ec = expectedCenter(el);
    ok(`desktop ${kind}: reset re-centers over the art pane`, near(r.left, ec.left, 3) && near(r.top, ec.top, 3), JSON.stringify({r: round(r), ec: round(ec)}));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

export async function scriptResizeCheck(label) {
  const {checks, failed, notes, ok} = collect();
  try {
    await sleep(220);
    const p = panel();
    if (!p) throw Error('script panel missing for resize');
    let r = rect(p);
    ok(`${label}: script panel inside viewport after resize`, insideViewport(r), JSON.stringify({r: round(r), vw: innerWidth, vh: innerHeight}));
    const hdrBtns = [...p.querySelectorAll(':scope > header button')].filter(b => getComputedStyle(b).display !== 'none');
    ok(`${label}: script header controls inside viewport (no clipping)`, hdrBtns.length > 0 && hdrBtns.every(b => {
      const x = b.getBoundingClientRect();
      return x.left >= r.left - 0.5 && x.right <= r.right + 0.5 && x.left >= -0.5 && x.right <= innerWidth + 0.5;
    }), hdrBtns.map(b => Math.round(b.getBoundingClientRect().left) + '..' + Math.round(b.getBoundingClientRect().right)).join(','));
    dragDelta(scriptHandle(), innerWidth * 3, innerHeight * 3);
    await sleep(90);
    r = rect(p);
    ok(`${label}: script drag reaches right edge flush`, near(innerWidth - r.right, 0), `gap=${innerWidth - r.right}`);
    ok(`${label}: script drag reaches bottom edge flush`, near(innerHeight - r.bottom, 0), `gap=${innerHeight - r.bottom}`);
    const atRight = r.left;
    dragDelta(scriptHandle(), -120, 0);
    await sleep(80);
    r = rect(p);
    ok(`${label}: script can leave right edge (not stuck horizontally)`, near(r.left, atRight - 120, 1.5), `moved=${r.left - atRight}`);
    dragDelta(scriptHandle(), -innerWidth * 3, -innerHeight * 3);
    await sleep(90);
    r = rect(p);
    ok(`${label}: script drag reaches top-left flush`, near(r.top, 0) && near(r.left, 0), JSON.stringify(round(r)));
    notes.push(`${label}: viewport ${innerWidth}x${innerHeight}, panel ${Math.round(r.width)}x${Math.round(r.height)}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

export async function scriptMobileCrossCheck(label) {
  const {checks, failed, ok} = collect();
  try {
    await sleep(260);
    const p = panel();
    if (!p) throw Error('script panel missing for mobile cross');
    const r = rect(p);
    const hdr = workHeaderRect();
    ok(`${label}: script inline offsets cleared on mobile`, !p.style.left && !p.style.top, `left=${p.style.left} top=${p.style.top}`);
    ok(`${label}: mobile script sheet below work header`, !!hdr && r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr?.bottom}`);
    ok(`${label}: mobile script sheet inside viewport`, r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, JSON.stringify(round(r)));
    ok(`${label}: mobile script sheet has no horizontal overflow`, p.scrollWidth <= p.clientWidth + 1, `${p.scrollWidth}>${p.clientWidth}`);
    const hit = hitHeaderTopmost('台本');
    ok(`${label}: work header not obscured by mobile script sheet`, hit.ok, hit.detail);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

export async function scriptBackDesktopCheck(label) {
  const {checks, failed, ok} = collect();
  try {
    await sleep(320);
    const p = panel();
    if (!p) throw Error('script panel missing after returning desktop');
    let r = rect(p);
    const ec = expectedCenter(p);
    ok(`${label}: script re-centers when returning to desktop`, near(r.left, ec.left, 3) && near(r.top, ec.top, 3), JSON.stringify({r: round(r), ec: round(ec)}));
    ok(`${label}: script inside viewport when returning to desktop`, insideViewport(r), JSON.stringify(round(r)));
    dragDelta(scriptHandle(), -80, -40);
    await sleep(80);
    const moved = rect(p);
    ok(`${label}: script drags freely after returning to desktop`, near(moved.left, r.left - 80, 1.5) && near(moved.top, r.top - 40, 1.5), `${Math.round(moved.left - r.left)},${Math.round(moved.top - r.top)}`);
    await click(p.querySelector('button[aria-label="位置を戻す"]'), 'script reset after desktop return');
    await sleep(90);
    r = rect(p);
    ok(`${label}: script reset after return re-centers`, near(r.left, ec.left, 3) && near(r.top, ec.top, 3), JSON.stringify(round(r)));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

/* ============================ desktop: sound editor ============================ */
export async function desktopSound(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    await importFixture(bellUrl);
    const d = await openSound();
    resetEventCounter();

    const initial = rect(d);
    const ec = expectedCenter(d);
    ok('desktop sound: default sits centered over the art pane', near(initial.left, ec.left, 3) && near(initial.top, ec.top, 3), JSON.stringify({initial: round(initial), expected: round(ec)}));
    ok('desktop sound: default is inside the viewport', insideViewport(initial));
    const cs = getComputedStyle(d);
    ok('desktop sound: --float-safe-top resolves from env()', cs.getPropertyValue('--float-safe-top').trim() === '0px', cs.getPropertyValue('--float-safe-top'));

    dragDelta(soundHandle(), 0, -innerHeight * 3);
    await sleep(90);
    let r = rect(d);
    ok('desktop sound: drag reaches viewport top flush (top=0)', near(r.top, 0), `top=${r.top}`);
    ok('desktop sound: flush top keeps panel horizontally inside', r.left >= -0.5 && r.right <= innerWidth + 0.5, JSON.stringify(round(r)));

    dragDelta(soundHandle(), -innerWidth * 3, 0);
    await sleep(90);
    r = rect(d);
    ok('desktop sound: drag reaches left edge flush (left=0)', near(r.left, 0), `left=${r.left}`);
    ok('desktop sound: top stays flush after horizontal drag', near(r.top, 0), `top=${r.top}`);
    let hit = titlebarTopmost(soundHandle());
    ok('desktop sound: titlebar is topmost at top-left (above work header)', hit.ok, hit.detail);

    dragDelta(soundHandle(), innerWidth * 3, 0);
    await sleep(90);
    r = rect(d);
    ok('desktop sound: drag reaches right edge flush', near(innerWidth - r.right, 0), `gap=${innerWidth - r.right}`);
    const rightLeft = r.left;
    dragDelta(soundHandle(), -90, 0);
    await sleep(80);
    r = rect(d);
    ok('desktop sound: can drag back from the right edge (not stuck)', near(r.left, rightLeft - 90, 1.5), `moved=${r.left - rightLeft}`);

    dragDelta(soundHandle(), 0, innerHeight * 3);
    await sleep(90);
    r = rect(d);
    ok('desktop sound: drag reaches bottom edge flush', near(innerHeight - r.bottom, 0), `gap=${innerHeight - r.bottom}`);

    await click(d.querySelector('button[aria-label="位置を戻す"]'), 'sound reset');
    await sleep(100);
    r = rect(d);
    ok('desktop sound: reset re-centers over the art pane', near(r.left, initial.left, 2.5) && near(r.top, initial.top, 2.5), `${Math.round(r.left)},${Math.round(r.top)} vs ${Math.round(initial.left)},${Math.round(initial.top)}`);

    d.style.setProperty('--float-safe-top', '22px');
    d.style.setProperty('--float-safe-left', '10px');
    d.style.setProperty('--float-safe-right', '14px');
    d.style.setProperty('--float-safe-bottom', '16px');
    await sleep(120);
    dragDelta(soundHandle(), -innerWidth * 3, -innerHeight * 3);
    await sleep(90);
    r = rect(d);
    ok('desktop sound: safe-area top inset respected on drag', near(r.top, 22), `top=${r.top}`);
    ok('desktop sound: safe-area left inset respected on drag', near(r.left, 10), `left=${r.left}`);
    dragDelta(soundHandle(), innerWidth * 3, innerHeight * 3);
    await sleep(90);
    r = rect(d);
    ok('desktop sound: safe-area right inset respected on drag', near(innerWidth - r.right, 14), `gap=${innerWidth - r.right}`);
    ok('desktop sound: safe-area bottom inset respected on drag', near(innerHeight - r.bottom, 16), `gap=${innerHeight - r.bottom}`);
    ok('desktop sound: safe-area panel stays inside viewport', insideViewport(r));
    d.style.removeProperty('--float-safe-top');
    d.style.removeProperty('--float-safe-left');
    d.style.removeProperty('--float-safe-right');
    d.style.removeProperty('--float-safe-bottom');
    await sleep(90);

    dragDelta(soundHandle(), -innerWidth * 3, -innerHeight * 3);
    await sleep(90);
    r = rect(d);
    ok('desktop sound: flush top after clearing safe-area override', near(r.top, 0) && near(r.left, 0), JSON.stringify(round(r)));
    await click(d.querySelector('button[aria-label="最小化"]'), 'sound minimize');
    await waitFor(() => d.classList.contains('minimized'), 'sound minimized');
    await sleep(90);
    r = rect(d);
    ok('desktop sound: minimized at top edge keeps top=0', near(r.top, 0), `top=${r.top}`);
    ok('desktop sound: minimized panel is header-sized', r.height > 20 && r.height <= 80, `h=${r.height}`);
    ok('desktop sound: minimized panel stays inside viewport', insideViewport(r));
    hit = titlebarTopmost(soundHandle());
    ok('desktop sound: minimized titlebar is topmost', hit.ok, hit.detail);
    await click(d.querySelector('button[aria-label="元に戻す"]'), 'sound restore');
    await waitFor(() => !d.classList.contains('minimized'), 'sound restored');
    await sleep(110);
    r = rect(d);
    ok('desktop sound: restore at top keeps top flush (top=0)', near(r.top, 0), `top=${r.top}`);
    ok('desktop sound: restored panel re-expands fully inside viewport', insideViewport(r) && r.height > 200, JSON.stringify(round(r)));
    const restoredLeft = r.left;
    dragDelta(soundHandle(), 60, 0);
    await sleep(80);
    r = rect(d);
    ok('desktop sound: restored panel can still drag horizontally', near(r.left, restoredLeft + 60, 1.5), `moved=${r.left - restoredLeft}`);
    ok('desktop sound: geometry actions never request audio playback', window.__top292Events.count === 0, `events=${window.__top292Events.count}`);
    await click(d.querySelector('button[aria-label="位置を戻す"]'), 'sound reset final');
    await sleep(90);
    r = rect(d);
    ok('desktop sound: final reset returns to default center', near(r.left, initial.left, 2.5) && near(r.top, initial.top, 2.5), `${Math.round(r.left)},${Math.round(r.top)}`);
    notes.push(`desktop sound geometry ${Math.round(initial.width)}x${Math.round(initial.height)} centered at ${Math.round(initial.left)},${Math.round(initial.top)}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

export async function soundResizeCheck(label) {
  const {checks, failed, notes, ok} = collect();
  try {
    await sleep(220);
    const d = soundDialog();
    if (!d) throw Error('sound dialog missing for resize');
    let r = rect(d);
    ok(`${label}: sound panel inside viewport after resize`, insideViewport(r), JSON.stringify({r: round(r), vw: innerWidth, vh: innerHeight}));
    const hdrBtns = [...d.querySelectorAll(':scope > header button')].filter(b => getComputedStyle(b).display !== 'none');
    ok(`${label}: sound header controls inside viewport (no clipping)`, hdrBtns.length > 0 && hdrBtns.every(b => {
      const x = b.getBoundingClientRect();
      return x.left >= r.left - 0.5 && x.right <= r.right + 0.5 && x.left >= -0.5 && x.right <= innerWidth + 0.5;
    }), hdrBtns.map(b => Math.round(b.getBoundingClientRect().left) + '..' + Math.round(b.getBoundingClientRect().right)).join(','));
    dragDelta(soundHandle(), innerWidth * 3, innerHeight * 3);
    await sleep(90);
    r = rect(d);
    ok(`${label}: sound drag reaches right edge flush`, near(innerWidth - r.right, 0), `gap=${innerWidth - r.right}`);
    ok(`${label}: sound drag reaches bottom edge flush`, near(innerHeight - r.bottom, 0), `gap=${innerHeight - r.bottom}`);
    const atRight = r.left;
    dragDelta(soundHandle(), -120, 0);
    await sleep(80);
    r = rect(d);
    ok(`${label}: sound can leave right edge (not stuck horizontally)`, near(r.left, atRight - 120, 1.5), `moved=${r.left - atRight}`);
    dragDelta(soundHandle(), -innerWidth * 3, -innerHeight * 3);
    await sleep(90);
    r = rect(d);
    ok(`${label}: sound drag reaches top-left flush`, near(r.top, 0) && near(r.left, 0), JSON.stringify(round(r)));
    notes.push(`${label}: viewport ${innerWidth}x${innerHeight}, panel ${Math.round(r.width)}x${Math.round(r.height)}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

export async function soundMobileCrossCheck(label) {
  const {checks, failed, ok} = collect();
  try {
    await sleep(260);
    const d = soundDialog();
    if (!d) throw Error('sound dialog missing for mobile cross');
    d.style.removeProperty('left');
    d.style.removeProperty('top');
    await sleep(120);
    const r = rect(d);
    const hdr = workHeaderRect();
    ok(`${label}: mobile sound dialog below work header`, !!hdr && r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr?.bottom}`);
    ok(`${label}: mobile sound dialog top hugs header (not pushed far down)`, !!hdr && r.top <= hdr.bottom + 16, `top=${r.top} headerBottom=${hdr?.bottom}`);
    ok(`${label}: mobile sound dialog inside viewport`, r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, JSON.stringify(round(r)));
    ok(`${label}: mobile sound dialog has no horizontal overflow`, d.scrollWidth <= d.clientWidth + 1, `${d.scrollWidth}>${d.clientWidth}`);
    const hit = hitHeaderTopmost('台本');
    ok(`${label}: work header not obscured by mobile sound dialog`, hit.ok, hit.detail);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

export async function soundBackDesktopCheck(label) {
  const {checks, failed, ok} = collect();
  try {
    await sleep(320);
    const d = soundDialog();
    if (!d) throw Error('sound dialog missing after returning desktop');
    const r = rect(d);
    const ec = expectedCenter(d);
    ok(`${label}: sound re-centers when returning to desktop`, near(r.left, ec.left, 3) && near(r.top, ec.top, 3), JSON.stringify({r: round(r), ec: round(ec)}));
    ok(`${label}: sound inside viewport when returning to desktop`, insideViewport(r), JSON.stringify(round(r)));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

/* ============================ mobile: docked sheets ============================ */
export async function mobileScript(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    await importFixture(bellUrl);
    const p = await openScript();
    resetEventCounter();
    const hdr = workHeaderRect();
    ok('mobile script: work header is present', !!hdr && hdr.height > 0 && hdr.top >= -0.5, JSON.stringify(hdr && round(hdr)));
    let r = rect(p);
    ok('mobile script: expanded sheet sits below the work header', !!hdr && r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr?.bottom}`);
    ok('mobile script: expanded sheet inside viewport', insideViewport(r), JSON.stringify(round(r)));
    ok('mobile script: expanded sheet not horizontally clipped', p.scrollWidth <= p.clientWidth + 1, `${p.scrollWidth}>${p.clientWidth}`);
    let hit = hitHeaderTopmost('台本');
    ok('mobile script: work header is topmost above the expanded sheet', hit.ok, hit.detail);

    const before = rect(p);
    dragDelta(scriptHandle(), 0, -160);
    dragDelta(scriptHandle(), -120, -40);
    await sleep(80);
    r = rect(p);
    ok('mobile script: docked sheet does not move on drag attempt', near(r.left, before.left, 0.75) && near(r.top, before.top, 0.75), `${r.left - before.left},${r.top - before.top}`);

    p.style.setProperty('--float-safe-top', '24px');
    p.style.setProperty('--float-safe-bottom', '30px');
    p.style.setProperty('--float-safe-left', '10px');
    p.style.setProperty('--float-safe-right', '12px');
    await sleep(180);
    r = rect(p);
    ok('mobile script: safe-area top reserves notch below header', r.top >= hdr.bottom + 24 - 0.75, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile script: safe-area bottom lifts sheet', near(innerHeight - r.bottom, 6 + 30, 1), `gap=${innerHeight - r.bottom}`);
    ok('mobile script: safe-area left/right insets respected', r.left >= 6 + 10 - 0.75 && r.right <= innerWidth - 6 - 12 + 0.75, `${r.left}..${r.right}`);
    ok('mobile script: safe-area sheet still inside viewport', insideViewport(r), JSON.stringify(round(r)));
    p.style.removeProperty('--float-safe-top');
    p.style.removeProperty('--float-safe-bottom');
    p.style.removeProperty('--float-safe-left');
    p.style.removeProperty('--float-safe-right');
    await sleep(180);

    await click(p.querySelector('button[aria-label="最小化"]'), 'mobile script minimize');
    await waitFor(() => p.classList.contains('minimized'), 'mobile script minimized');
    await sleep(100);
    r = rect(p);
    ok('mobile script: minimized sheet stays below work header', r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile script: minimized sheet stays inside viewport', insideViewport(r), JSON.stringify(round(r)));
    hit = hitHeaderTopmost('台本');
    ok('mobile script: work header visible while minimized', hit.ok, hit.detail);
    await click(p.querySelector('button[aria-label="元に戻す"]'), 'mobile script restore');
    await waitFor(() => !p.classList.contains('minimized'), 'mobile script restored');
    await sleep(120);
    r = rect(p);
    ok('mobile script: restored sheet sits below work header', r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile script: restored sheet inside viewport', insideViewport(r), JSON.stringify(round(r)));
    ok('mobile script: geometry actions never request audio playback', window.__top292Events.count === 0, `events=${window.__top292Events.count}`);
    notes.push(`mobile script ${innerWidth}x${innerHeight}, header bottom ${Math.round(hdr.bottom)}, sheet top ${Math.round(r.top)}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

export async function mobileNarrowScriptCheck(label) {
  const {checks, failed, ok} = collect();
  try {
    await sleep(300);
    const p = panel();
    if (!p) throw Error('script panel missing for narrow check');
    const hdr = workHeaderRect();
    let r = rect(p);
    ok(`${label}: wrapped work header measured`, !!hdr && hdr.height > 0, JSON.stringify(hdr && round(hdr)));
    ok(`${label}: script sheet below wrapped header`, r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom} headerH=${hdr.height}`);
    ok(`${label}: script sheet inside viewport`, insideViewport(r), JSON.stringify(round(r)));
    ok(`${label}: script sheet not horizontally clipped`, p.scrollWidth <= p.clientWidth + 1, `${p.scrollWidth}>${p.clientWidth}`);
    let hit = hitHeaderTopmost('台本');
    ok(`${label}: wrapped work header not obscured`, hit.ok, hit.detail);
    await click(p.querySelector('button[aria-label="最小化"]'), label + ' minimize');
    await waitFor(() => p.classList.contains('minimized'), label + ' minimized');
    await sleep(100);
    r = rect(p);
    ok(`${label}: minimized sheet below wrapped header`, r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    hit = hitHeaderTopmost('台本');
    ok(`${label}: wrapped work header visible while minimized`, hit.ok, hit.detail);
    await click(p.querySelector('button[aria-label="元に戻す"]'), label + ' restore');
    await waitFor(() => !p.classList.contains('minimized'), label + ' restored');
    await sleep(120);
    r = rect(p);
    ok(`${label}: restored sheet below wrapped header`, r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok(`${label}: restored sheet inside viewport`, insideViewport(r), JSON.stringify(round(r)));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

export async function mobileSound(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    await importFixture(bellUrl);
    const d = await openSound();
    resetEventCounter();
    const hdr = workHeaderRect();
    ok('mobile sound: work header is present', !!hdr && hdr.height > 0 && hdr.top >= -0.5, JSON.stringify(hdr && round(hdr)));
    let r = rect(d);
    ok('mobile sound: dialog sits below the work header', !!hdr && r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr?.bottom}`);
    ok('mobile sound: dialog hugs the work header', !!hdr && r.top <= hdr.bottom + 16, `top=${r.top} headerBottom=${hdr?.bottom}`);
    ok('mobile sound: dialog inside viewport', insideViewport(r), JSON.stringify(round(r)));
    ok('mobile sound: dialog not horizontally clipped', d.scrollWidth <= d.clientWidth + 1, `${d.scrollWidth}>${d.clientWidth}`);
    let hit = hitHeaderTopmost('台本');
    ok('mobile sound: work header is topmost above the dialog', hit.ok, hit.detail);

    const before = rect(d);
    dragDelta(soundHandle(), -100, -300);
    await sleep(80);
    r = rect(d);
    ok('mobile sound: dialog does not move on drag attempt', near(r.left, before.left, 0.75) && near(r.top, before.top, 0.75), `${r.left - before.left},${r.top - before.top}`);

    d.style.setProperty('--float-safe-top', '24px');
    d.style.setProperty('--float-safe-bottom', '28px');
    d.style.setProperty('--float-safe-left', '10px');
    d.style.setProperty('--float-safe-right', '12px');
    await sleep(180);
    r = rect(d);
    ok('mobile sound: safe-area top shifts dialog below header+notch', r.top >= hdr.bottom + 24 - 0.75, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile sound: safe-area top not overshot', r.top <= hdr.bottom + 24 + 10, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile sound: safe-area bottom reserves space so dialog stays in viewport', r.bottom <= innerHeight - 28 - 6 + 0.75, `bottom=${r.bottom} limit=${innerHeight - 34}`);
    ok('mobile sound: safe-area left/right insets respected', r.left >= 10 - 0.75 && r.right <= innerWidth - 12 + 0.75, `${r.left}..${r.right}`);
    ok('mobile sound: safe-area dialog still inside viewport', insideViewport(r), JSON.stringify(round(r)));
    d.style.removeProperty('--float-safe-top');
    d.style.removeProperty('--float-safe-bottom');
    d.style.removeProperty('--float-safe-left');
    d.style.removeProperty('--float-safe-right');
    await sleep(180);

    await click(d.querySelector('button[aria-label="最小化"]'), 'mobile sound minimize');
    await waitFor(() => d.classList.contains('minimized'), 'mobile sound minimized');
    await sleep(100);
    r = rect(d);
    ok('mobile sound: minimized dialog below work header', r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile sound: minimized dialog inside viewport', insideViewport(r), JSON.stringify(round(r)));
    hit = hitHeaderTopmost('台本');
    ok('mobile sound: work header visible while minimized', hit.ok, hit.detail);
    await click(d.querySelector('button[aria-label="元に戻す"]'), 'mobile sound restore');
    await waitFor(() => !d.classList.contains('minimized'), 'mobile sound restored');
    await sleep(120);
    r = rect(d);
    ok('mobile sound: restored dialog below work header', r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok('mobile sound: restored dialog inside viewport', insideViewport(r), JSON.stringify(round(r)));
    ok('mobile sound: geometry actions never request audio playback', window.__top292Events.count === 0, `events=${window.__top292Events.count}`);
    notes.push(`mobile sound ${innerWidth}x${innerHeight}, header bottom ${Math.round(hdr.bottom)}, dialog top ${Math.round(r.top)}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed, notes};
}

export async function mobileNarrowSoundCheck(label) {
  const {checks, failed, ok} = collect();
  try {
    await sleep(300);
    const d = soundDialog();
    if (!d) throw Error('sound dialog missing for narrow check');
    const hdr = workHeaderRect();
    let r = rect(d);
    ok(`${label}: wrapped work header measured`, !!hdr && hdr.height > 0, JSON.stringify(hdr && round(hdr)));
    ok(`${label}: sound dialog below wrapped header`, r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom} headerH=${hdr.height}`);
    ok(`${label}: sound dialog hugs wrapped header`, r.top <= hdr.bottom + 16, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok(`${label}: sound dialog inside viewport`, insideViewport(r), JSON.stringify(round(r)));
    ok(`${label}: sound dialog not horizontally clipped`, d.scrollWidth <= d.clientWidth + 1, `${d.scrollWidth}>${d.clientWidth}`);
    const hit = hitHeaderTopmost('台本');
    ok(`${label}: wrapped work header not obscured`, hit.ok, hit.detail);
    await click(d.querySelector('button[aria-label="最小化"]'), label + ' minimize');
    await waitFor(() => d.classList.contains('minimized'), label + ' minimized');
    await sleep(100);
    r = rect(d);
    ok(`${label}: minimized dialog below wrapped header`, r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    await click(d.querySelector('button[aria-label="元に戻す"]'), label + ' restore');
    await waitFor(() => !d.classList.contains('minimized'), label + ' restored');
    await sleep(120);
    r = rect(d);
    ok(`${label}: restored dialog below wrapped header`, r.top >= hdr.bottom - 0.5, `top=${r.top} headerBottom=${hdr.bottom}`);
    ok(`${label}: restored dialog inside viewport`, insideViewport(r), JSON.stringify(round(r)));
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e?.message || String(e)));
  }
  return {checks, failed};
}

export async function closeFloating(kind) {
  const el = kind === 'script' ? panel() : soundDialog();
  if (!el) return true;
  const btn = el.querySelector(kind === 'script' ? 'button[aria-label="台本編集を閉じる"]' : 'button[aria-label="閉じる"]');
  if (btn && !btn.disabled) { btn.click(); await sleep(120); }
  return !(kind === 'script' ? panel() : soundDialog());
}

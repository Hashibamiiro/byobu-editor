// Isolated browser checks for look editor hover contrast, 顔 mode crop, PC top drag and mobile dock (look291, localhost:4185).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {useLookPreview} from '/src/store/lookPreview.ts';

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
const look = () => document.querySelector('dialog.look-editor');
const txt = (sel, root = document) => (root?.querySelector(sel)?.textContent ?? '').trim();
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
const exprTile = e => look()?.querySelector(`[data-look-kind="expression"][data-look-option="${e}"]`);
const actorChip = id => look()?.querySelector(`[data-look-actor="${id}"]`);
const viewBtn = mode => look()?.querySelector(`[data-look-view="${mode}"]`);

async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(70);
}

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useLookPreview.setState({preview: null});
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  await sleep(150);
}

async function importFixture(url, name) {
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
  await sleep(350);
  return active;
}

async function openEditor() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  await waitFor(() => panel(), 'script panel opens');
  await sleep(180);
  return panel();
}
async function selectLine(i) {
  if (!panel()) await openEditor();
  const span = await waitFor(() => lineSpan(i), 'transcript line ' + i);
  await click(span, 'line ' + i);
  await sleep(120);
}
async function openLook() {
  const btn = panel()?.querySelector('[data-look-open]');
  if (!btn) throw Error('表情・衣装 button missing');
  if (btn.disabled) throw Error('表情・衣装 button disabled');
  await click(btn, '表情・衣装 open');
  await waitFor(() => look(), 'look panel opens');
  await sleep(180);
  return look();
}

async function waitThumbs() {
  const lk = await waitFor(() => look(), 'look panel');
  const expected = lk.querySelectorAll('[data-look-kind]').length;
  await waitFor(() => Array.from(lk.querySelectorAll('img.look-thumb')).filter(img => img.complete && img.naturalWidth > 0).length === expected && expected > 0, 'all look thumbnails loaded', 9000).catch(() => null);
  await sleep(260);
}

export async function openAt(bellUrl, index = 1, opts = {}) {
  await resetApp();
  const active = await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(index);
  const lk = await openLook();
  if (opts.actor) { await click(actorChip(opts.actor), 'actor ' + opts.actor); await sleep(140); }
  await waitThumbs();
  return {id: active.id, line: lk.getAttribute('data-line'), actor: lk.getAttribute('data-actor'), cards: lk.querySelectorAll('[data-look-kind]').length};
}

/** Pick an expression so a thumbnail is pressed/selected and the primary button is enabled. */
export async function preparePressed() {
  const lk = look();
  const tile = exprTile('happy');
  if (!tile) throw Error('happy tile missing');
  await click(tile, 'happy tile');
  await sleep(240);
  return {
    pressedCard: !!lk.querySelector('.look-card[aria-pressed="true"]'),
    pressedActor: !!lk.querySelector('[data-look-actor][aria-pressed="true"]'),
    pressedView: !!lk.querySelector('.look-view-toggle button[aria-pressed="true"]'),
    primaryEnabled: lk.querySelector('[data-look-apply]')?.disabled === false,
  };
}

export async function clickMode(mode) {
  const btn = viewBtn(mode);
  if (!btn) throw Error('view button missing: ' + mode);
  await click(btn, 'view ' + mode);
  await sleep(140);
  return look()?.getAttribute('data-view');
}
export async function switchActor(id) {
  await click(actorChip(id), 'actor ' + id);
  await sleep(220);
  await waitThumbs();
  return look()?.getAttribute('data-actor');
}
export async function clickExpr(id) {
  await click(exprTile(id), 'expression ' + id);
  await sleep(140);
}

/* ---------- hover / contrast helpers ---------- */

export function contrastOf(selector, textSelector) {
  const el = document.querySelector(selector);
  if (!el) return {error: 'missing ' + selector};
  const textEl = textSelector ? el.querySelector(textSelector) : el;
  if (!textEl) return {error: 'missing text in ' + selector};
  const parse = s => {
    const m = /rgba?\(([^)]+)\)/.exec(s);
    if (!m) return null;
    const p = m[1].split(',').map(Number);
    return {r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1};
  };
  const lum = c => {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const fg = parse(getComputedStyle(textEl).color);
  let node = textEl, bg = null, bgNode = null;
  while (node) {
    const c = parse(getComputedStyle(node).backgroundColor);
    if (c && c.a > 0.01) { bg = c; bgNode = node; break; }
    node = node.parentElement;
  }
  if (!fg || !bg) return {error: 'no color', fg, bg};
  const l1 = lum(fg), l2 = lum(bg);
  return {
    fg: getComputedStyle(textEl).color,
    bg: getComputedStyle(bgNode).backgroundColor,
    bgOn: bgNode.className || bgNode.tagName,
    contrast: Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100,
    hovered: el.matches(':hover'),
    focused: el.matches(':focus'),
  };
}

export function targets() {
  const lk = look();
  const pressedCard = lk.querySelector('.look-card[aria-pressed="true"]');
  const pressedActor = lk.querySelector('[data-look-actor][aria-pressed="true"]');
  const pressedView = lk.querySelector('.look-view-toggle button[aria-pressed="true"]');
  const primary = lk.querySelector('[data-look-apply]');
  const idleCard = lk.querySelector('.look-card[aria-pressed="false"]');
  return {
    items: [
      {key: 'pressedCard', selector: pressedCard ? 'dialog.look-editor .look-card[aria-pressed="true"]' : '', text: '.look-card-label'},
      {key: 'pressedActor', selector: pressedActor ? 'dialog.look-editor [data-look-actor][aria-pressed="true"]' : '', text: ''},
      {key: 'pressedView', selector: pressedView ? 'dialog.look-editor .look-view-toggle button[aria-pressed="true"]' : '', text: ''},
      {key: 'primary', selector: primary ? 'dialog.look-editor [data-look-apply]' : '', text: ''},
      {key: 'idleCard', selector: idleCard ? 'dialog.look-editor .look-card[aria-pressed="false"]' : '', text: '.look-card-label'},
    ],
    pressedCard: pressedCard ? 'dialog.look-editor .look-card[aria-pressed="true"]' : '',
    pressedActor: pressedActor ? 'dialog.look-editor [data-look-actor][aria-pressed="true"]' : '',
    pressedView: pressedView ? 'dialog.look-editor .look-view-toggle button[aria-pressed="true"]' : '',
    primary: primary ? 'dialog.look-editor [data-look-apply]' : '',
    idleCard: idleCard ? 'dialog.look-editor .look-card[aria-pressed="false"]' : '',
  };
}

export function centerOf(selector) {
  const el = document.querySelector(selector);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), left: r.left, top: r.top, width: r.width, height: r.height};
}

export function panelRect() {
  const el = look();
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return {left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height};
}

export function applyTheme(name) {
  // Lazy import inside the page so tests exercise the real theme palette source.
  return import('/src/core/themes.ts').then(m => { m.applyThemeToDocument(name); return name; });
}

/* ---------- 顔 mode geometry ---------- */

function analyzeThumbPixels(img) {
  const W = img.naturalWidth, H = img.naturalHeight;
  const w = 96, h = Math.max(2, Math.round(w * H / W));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  const A = 48;
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] >= A) {
      if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y;
    }
  }
  if (right < left) return null;
  const obh = bottom - top + 1;
  const limit = Math.min(bottom, top + Math.max(1, Math.floor(obh * 0.30)));
  let sx = 0, sw = 0;
  for (let y = top; y <= limit; y++) for (let x = left; x <= right; x++) {
    const a = data[(y * w + x) * 4 + 3];
    if (a >= A) { sx += x * a; sw += a; }
  }
  const x = sw > 0 ? (sx / sw + 0.5) / w : ((left + right) / 2 + 0.5) / w;
  return {x, top: top / h, left: left / w, right: (right + 1) / w, bottom: (bottom + 1) / h};
}

export function faceGeometry(img) {
  const cs = getComputedStyle(img);
  // Computed width/height are the untransformed object-fit box; getBoundingClientRect is scaled by the crop transform.
  const W = parseFloat(cs.width), H = parseFloat(cs.height);
  const aspect = img.naturalWidth / img.naturalHeight;
  const fit = cs.objectFit;
  let sw, sh;
  if (fit === 'cover') {
    if (aspect <= W / H) { sw = W; sh = W / aspect; } else { sh = H; sw = H * aspect; }
  } else if (fit === 'contain') {
    if (aspect <= W / H) { sh = H; sw = H * aspect; } else { sw = W; sh = W / aspect; }
  } else { sw = img.naturalWidth; sh = img.naturalHeight; }
  const parts = cs.objectPosition.split(' ').map(v => parseFloat(v));
  const px = Number.isFinite(parts[0]) ? parts[0] : 50;
  const py = Number.isFinite(parts[1]) ? parts[1] : px;
  const ox = (W - sw) * px / 100;
  const oy = (H - sh) * py / 100;
  const m = cs.transform && cs.transform !== 'none' ? new DOMMatrixReadOnly(cs.transform) : new DOMMatrixReadOnly();
  const map = (sx, sy) => {
    const u = ox + sx * sw, v = oy + sy * sh;
    return {x: m.a * u + m.c * v + m.e, y: m.b * u + m.d * v + m.f};
  };
  const opaque = analyzeThumbPixels(img);
  const head = opaque ? map(opaque.x, opaque.top + 0.18) : null;
  return {
    W, H, fit, position: cs.objectPosition, origin: cs.transformOrigin,
    scaleX: m.a, scaleY: m.d, tx: m.e, ty: m.f,
    sw, sh, ox, oy, opaque, head,
    cover: {tl: map(0, 0), br: map(1, 1)},
    content: opaque ? {tl: map(opaque.left, opaque.top), br: map(opaque.right, opaque.bottom)} : null,
    center: opaque ? map(opaque.x, opaque.top + 0.18) : null,
  };
}

export function measureFace() {
  const lk = look();
  return Array.from(lk.querySelectorAll('[data-look-kind]')).map(card => {
    const img = card.querySelector('img.look-thumb');
    const asset = card.getAttribute('data-asset');
    const label = card.querySelector('.look-card-label')?.textContent ?? '';
    if (!img || !img.complete || !img.naturalWidth) return {asset, label, loaded: false};
    const g = faceGeometry(img);
    return {asset, label, loaded: true, ...g};
  });
}

function collect() {
  const checks = [];
  const failed = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  return {checks, failed, ok};
}

export async function executeFace(bellUrl) {
  const {checks, failed, ok} = collect();
  const notes = [];
  try {
    await openAt(bellUrl, 1);
    let lk = look();
    const buttons = Array.from(lk.querySelectorAll('.look-view-toggle button'));
    ok('view toggle offers 上半身・顔・全身', buttons.length === 3 && /上半身/.test(buttons[0]?.textContent ?? '') && /顔/.test(buttons[1]?.textContent ?? '') && /全身/.test(buttons[2]?.textContent ?? ''), buttons.map(b => b.textContent).join('/'));
    ok('上半身 remains the default view', lk.getAttribute('data-view') === 'upper' && viewBtn('upper')?.getAttribute('aria-pressed') === 'true');

    const upper = measureFace().filter(m => m.loaded);
    ok('upper view uses cover with 1.12 zoom and top anchor', upper.length > 0 && upper.every(m => m.fit === 'cover' && Math.abs(m.scaleX - 1.12) < 0.01), upper[0] ? `${upper[0].fit}/${upper[0].scaleX}` : 'no tiles');

    await click(viewBtn('face'), '顔 view');
    await sleep(220);
    ok('顔 button switches the panel to face view', lk.getAttribute('data-view') === 'face' && viewBtn('face')?.getAttribute('aria-pressed') === 'true' && viewBtn('upper')?.getAttribute('aria-pressed') === 'false' && viewBtn('full')?.getAttribute('aria-pressed') === 'false');

    const checkCards = (modeLabel, items) => {
      ok(`${modeLabel}: all thumbnails loaded`, items.length > 0 && items.every(m => m.loaded), `${items.filter(m => m.loaded).length}/${items.length}`);
      const loaded = items.filter(m => m.loaded);
      ok(`${modeLabel}: face view zooms in beyond 上半身 (>=1.5 vs 1.12)`, loaded.length > 0 && loaded.every(m => m.fit === 'cover' && m.scaleX >= 1.5), loaded[0] ? `fit=${loaded[0].fit} scale=${loaded[0].scaleX}` : 'none');
      ok(`${modeLabel}: transparent padding removed (opaque content top flush at y≈0)`, loaded.length > 0 && loaded.every(m => m.content && Math.abs(m.content.tl.y) <= m.H * 0.02), loaded.map(m => m.content ? Math.round(m.content.tl.y * 10) / 10 : 'x').join(','));
      ok(`${modeLabel}: opaque content covers the whole thumb (no transparent gap)`, loaded.length > 0 && loaded.every(m => m.cover.tl.x <= 0.5 && m.cover.tl.y <= 0.5 && m.cover.br.x >= m.W - 0.5 && m.cover.br.y >= m.H - 0.5 && m.content && m.content.tl.x <= 0.5 && m.content.tl.y <= 0.5 && m.content.br.x >= m.W - 0.5 && m.content.br.y >= m.H - 0.5),
        loaded.map(m => m.content ? `${Math.round(m.content.tl.x)},${Math.round(m.content.tl.y)}..${Math.round(m.content.br.x)},${Math.round(m.content.br.y)} (${Math.round(m.W)}x${Math.round(m.H)})` : 'x').join(' | '));
      ok(`${modeLabel}: off-center pose/head aligned to the horizontal center`, loaded.length > 0 && loaded.every(m => Math.abs(m.center.x / m.W - 0.5) <= 0.06), loaded.map(m => m.center ? (m.center.x / m.W).toFixed(2) : 'x').join(','));
      ok(`${modeLabel}: head band sits in the upper half of the thumb`, loaded.length > 0 && loaded.every(m => m.center.y / m.H >= 0.15 && m.center.y / m.H <= 0.6), loaded.map(m => (m.center.y / m.H).toFixed(2)).join(','));
    };

    checkCards('rubi', measureFace());
    await click(actorChip('saphir'), 'actor saphir');
    await sleep(260);
    await waitThumbs();
    checkCards('saphir', measureFace());
    await click(actorChip('ametista'), 'actor ametista');
    await sleep(260);
    await waitThumbs();
    checkCards('ametista', measureFace());
    await click(actorChip('shinju'), 'actor shinju');
    await sleep(260);
    await waitThumbs();
    checkCards('shinju', measureFace());

    await click(viewBtn('full'), 'full view');
    await sleep(160);
    const fullItems = measureFace().filter(m => m.loaded);
    ok('全身 keeps contain fit and no zoom', lk.getAttribute('data-view') === 'full' && fullItems.length > 0 && fullItems.every(m => m.fit === 'contain' && Math.abs(m.scaleX - 1) < 0.01), fullItems[0] ? `${fullItems[0].fit}/${fullItems[0].scaleX}` : 'none');
    await click(viewBtn('upper'), 'upper view');
    await sleep(120);
    ok('上半身 remains reachable after 顔', lk.getAttribute('data-view') === 'upper');
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

/** Face geometry for whichever line/actor is currently open (used for cuilu padded / onyx screenshots). */
export async function measureFaceHere() {
  await click(viewBtn('face'), '顔 view');
  await sleep(200);
  await waitThumbs();
  const items = measureFace();
  const lk = look();
  const loaded = items.filter(m => m.loaded);
  return {
    actor: lk.getAttribute('data-actor'),
    line: lk.getAttribute('data-line'),
    assets: loaded.map(m => m.asset),
    allLoaded: loaded.length === items.length && items.length > 0,
    zoomOk: loaded.length > 0 && loaded.every(m => m.scaleX >= 1.5 && m.fit === 'cover'),
    topFlush: loaded.length > 0 && loaded.every(m => m.content && Math.abs(m.content.tl.y) <= m.H * 0.02),
    covers: loaded.length > 0 && loaded.every(m => m.cover.tl.x <= 0.5 && m.cover.tl.y <= 0.5 && m.cover.br.x >= m.W - 0.5 && m.cover.br.y >= m.H - 0.5 && m.content && m.content.tl.x <= 0.5 && m.content.tl.y <= 0.5 && m.content.br.x >= m.W - 0.5 && m.content.br.y >= m.H - 0.5),
    centered: loaded.length > 0 && loaded.every(m => Math.abs(m.center.x / m.W - 0.5) <= 0.06),
    headY: loaded.map(m => m.center ? Math.round((m.center.y / m.H) * 100) / 100 : null),
    opaque: loaded.map(m => m.opaque ? {left: Math.round(m.opaque.left * 1000) / 1000, top: Math.round(m.opaque.top * 1000) / 1000, right: Math.round(m.opaque.right * 1000) / 1000} : null),
    geometry: loaded.map(m => ({asset: m.asset, fit: m.fit, scaleX: m.scaleX, center: {x: Math.round(m.center.x), y: Math.round(m.center.y)}, size: {w: Math.round(m.W), h: Math.round(m.H)}, content: {tlx: Math.round(m.content.tl.x), tly: Math.round(m.content.tl.y), brx: Math.round(m.content.br.x), bry: Math.round(m.content.br.y)}})),
  };
}

/* ---------- mobile / drag / controls ---------- */

export function measureDock() {
  const lk = look();
  const header = document.querySelector('.work-header')?.getBoundingClientRect();
  const bar = document.querySelector('.byobu-viewer-bar')?.getBoundingClientRect();
  const r = lk?.getBoundingClientRect();
  const cs = lk ? getComputedStyle(lk) : null;
  let safeTop = 0;
  try {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;padding-top:env(safe-area-inset-top,0px);';
    document.body.appendChild(probe);
    safeTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    probe.remove();
  } catch { /* ignore */ }
  return {
    viewport: {width: innerWidth, height: innerHeight},
    headerBottom: header ? Math.round(header.bottom * 100) / 100 : null,
    headerHeight: header ? Math.round(header.height * 100) / 100 : null,
    barBottom: bar ? Math.round(bar.bottom * 100) / 100 : null,
    panelTop: r ? Math.round(r.top * 100) / 100 : null,
    panelLeft: r ? Math.round(r.left * 100) / 100 : null,
    panelRight: r ? Math.round(r.right * 100) / 100 : null,
    panelBottom: r ? Math.round(r.bottom * 100) / 100 : null,
    gap: header && r ? Math.round((r.top - header.bottom) * 100) / 100 : null,
    safeTop,
    headerVar: getComputedStyle(document.documentElement).getPropertyValue('--byobu-main-header-h').trim(),
    cssTop: cs?.top ?? null,
    cssLeft: cs?.left ?? null,
    cssRight: cs?.right ?? null,
  };
}

export function panelHeadPoint() {
  const head = look()?.querySelector('.look-head');
  if (!head) return null;
  const r = head.getBoundingClientRect();
  return {x: Math.round(r.left + 40), y: Math.round(r.top + r.height / 2)};
}

export async function minimizeLook() {
  const lk = look();
  if (!lk) throw Error('look panel missing');
  const btn = Array.from(lk.querySelectorAll('.look-head button')).find(b => /最小化/.test(b.getAttribute('aria-label') ?? ''));
  await click(btn, 'minimize');
  await sleep(160);
  const r = lk.getBoundingClientRect();
  return {minimized: lk.classList.contains('minimized'), height: Math.round(r.height), preview: !!useLookPreview.getState().preview};
}
export async function restoreLook() {
  const lk = look();
  const btn = lk ? Array.from(lk.querySelectorAll('.look-head button')).find(b => /元に戻す/.test(b.getAttribute('aria-label') ?? '')) : null;
  if (btn) { await click(btn, 'restore'); await sleep(160); }
  const r = look()?.getBoundingClientRect();
  return {minimized: !!look()?.classList.contains('minimized'), height: r ? Math.round(r.height) : 0};
}
export async function clickReset() {
  const btn = look()?.querySelector('.look-reset');
  if (!btn || getComputedStyle(btn).display === 'none') throw Error('reset not visible');
  await click(btn, 'reset');
  await sleep(180);
  return panelRect();
}
export function resetVisible() {
  const btn = look()?.querySelector('.look-reset');
  return !!btn && getComputedStyle(btn).display !== 'none';
}
export async function setSafeProbe() {
  // Reports CSS-resolved safe area and header variable (works with Emulation.setSafeAreaInsetsOverride).
  return measureDock();
}
export function hoverState(selector) {
  const el = document.querySelector(selector);
  return !!el && el.matches(':hover');
}
export function computedStyleOf(selector) {
  const el = document.querySelector(selector);
  if (!el) return null;
  const cs = getComputedStyle(el);
  return {color: cs.color, background: cs.backgroundColor, borderColor: cs.borderColor, outline: cs.outlineStyle + ' ' + cs.outlineWidth, transform: cs.transform, objectFit: cs.objectFit, objectPosition: cs.objectPosition};
}
export function lookState() {
  const lk = look();
  if (!lk) return null;
  return {view: lk.getAttribute('data-view'), minimized: lk.classList.contains('minimized'), dialog: true};
}

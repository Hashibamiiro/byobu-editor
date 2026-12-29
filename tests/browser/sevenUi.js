// Synthetic seven-actor UI verification for isolated Chrome.
// No user data, services or network fixtures: portraits are generated in-page.
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitFor(fn, label, timeout = 20000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) { last = e; }
    await sleep(30);
  }
  throw Error(`timeout: ${label}${last ? ` (${last?.message ?? last})` : ''}`);
}

const until = (fn, label, timeout) => waitFor(fn, label, timeout);
const rectOf = el => {
  const r = el.getBoundingClientRect();
  return {left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, x: r.x, y: r.y};
};
const approx = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;
const near = (a, b, tolerance = 1) => Math.abs(a - b) <= tolerance;

function setNativeValue(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
}
function typeInto(el, value) {
  if (!el) throw Error('missing input');
  setNativeValue(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
  el.dispatchEvent(new Event('change', {bubbles: true}));
}
function selectValue(el, value) {
  if (!el) throw Error('missing select');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  if (setter) setter.call(el, value); else el.value = value;
  el.dispatchEvent(new Event('change', {bubbles: true}));
}
function key(k) {
  window.dispatchEvent(new KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}));
}

const ACTORS = [
  ['yantar', 'ヤンタリ', 1, '#b85c3c'],
  ['purpura', 'プルプラ', 2, '#7e3f8f'],
  ['cerulean', 'セリュレアン', 3, '#287a9b'],
  ['gofun', '胡粉', 4, '#c9b99a'],
  ['atrament', 'アトラメント', 5, '#3a3a48'],
  ['robbia', 'ロッビア', 6, '#a44a32'],
  ['shilu', 'シーリュ', 7, '#4d7b5b'],
];

function portraitBlob(label, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 360;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, canvas.width, canvas.height);
  // Simple transparent standing portrait: head + shoulders + torso.
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(120, 290, 86, 120, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(120, 193, 92, 40, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#f0c9a8';
  g.beginPath();
  g.arc(120, 88, 46, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#2c1d1a';
  g.beginPath();
  g.arc(120, 76, 48, Math.PI, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff6e9';
  g.font = 'bold 34px sans-serif';
  g.textAlign = 'center';
  g.fillText(label.slice(0, 1), 120, 100);
  g.fillStyle = 'rgba(255,255,255,0.88)';
  g.font = 'bold 28px sans-serif';
  g.fillText(label.slice(0, 4), 120, 320);
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob), 'image/png'));
}

function scriptFor(entries) {
  const cast = {};
  const lines = [];
  const initialCast = [];
  for (const [key, name, slot, color] of entries) {
    const asset = `${key}_standing_normal.png`;
    cast[key] = {name, voice: key, slot, expressions: {normal: asset}};
    lines.push({speaker: key, text: `${name}の台詞。7人舞台の検証用。`, __color: color});
    initialCast.push(key);
  }
  for (const line of lines) delete line.__color;
  return {cast, lines, initialCast};
}

async function storeBlobs(cartridgeId, entries) {
  for (const [key, name, , color] of entries) {
    const asset = `${key}_standing_normal.png`;
    const blob = await portraitBlob(name, color);
    await db.assets.put({cartridgeId, name: asset, blob, mime: 'image/png'});
  }
}

async function waitTheatre(actorCount, label = `stage with ${actorCount} actors`) {
  await until(() => {
    const root = document.querySelector('.theatre');
    return root && root.getAttribute('data-kind') === 'stage'
      && root.querySelectorAll(':scope > button[data-sprite]').length === actorCount;
  }, label, 20000);
  await until(() => [...document.querySelectorAll('.theatre > button[data-sprite] img')]
    .every(img => img.complete && img.naturalWidth > 0), 'stage portraits decoded', 10000);
  await sleep(180);
}

async function setStageMode(mode) {
  const select = await until(() => document.querySelector('select[aria-label="舞台表示"]'), 'stage mode select');
  selectValue(select, mode);
  await sleep(260);
}

function collectChecks() {
  const rows = [];
  return {
    ok(name, cond, detail = '') { rows.push({name, pass: !!cond, detail: typeof detail === 'string' ? detail : JSON.stringify(detail)}); return !!cond; },
    result(metrics = {}) {
      return {checks: rows, failed: rows.filter(r => !r.pass), metrics};
    },
  };
}

function measureStage(c, expectedNames) {
  const root = document.querySelector('.theatre');
  const stage = rectOf(root);
  const buttons = [...root.querySelectorAll(':scope > button[data-sprite]')];
  const actorCount = Number(root.getAttribute('data-actor-count'));
  c.ok('theatre marks seven actors', actorCount === 7 && buttons.length === 7, {actorCount, buttons: buttons.length});
  const sorted = [...buttons].sort((a, b) => Number(a.getAttribute('data-stage-slot')) - Number(b.getAttribute('data-stage-slot')));
  const slots = sorted.map(b => Number(b.getAttribute('data-stage-slot')));
  c.ok('stage slots are 1..7', slots.join(',') === '1,2,3,4,5,6,7', slots);
  const names = sorted.map(b => b.getAttribute('aria-label'));
  c.ok('stage keeps all seven names', expectedNames.every((n, i) => names[i] === n), names);
  const boxes = sorted.map(rectOf);
  const maxW = Math.max(...boxes.map(b => b.width));
  const minW = Math.min(...boxes.map(b => b.width));
  c.ok('stage buttons are equal seventh panels', approx(maxW, minW, 0.6) && approx(maxW, stage.width / 7, 1.3),
    {minW: +minW.toFixed(2), maxW: +maxW.toFixed(2), seventh: +(stage.width / 7).toFixed(2)});
  const centers = boxes.map(b => b.left + b.width / 2);
  const stageCenter = stage.left + stage.width / 2;
  c.ok('left/right actor centers are symmetric about the stage center',
    centers.every((x, i) => approx(x + centers[6 - i], stageCenter * 2, 1.4)),
    {stageCenter: +stageCenter.toFixed(2), centers: centers.map(x => +x.toFixed(2))});
  c.ok('all seven centers sit on equal seventh ticks',
    centers.every((x, i) => approx(x, stage.left + stage.width * (i + 0.5) / 7, 1.4)),
    centers.map((x, i) => ({actual: +x.toFixed(2), tick: +(stage.left + stage.width * (i + 0.5) / 7).toFixed(2)})));
  const imgs = sorted.map(b => {
    const img = b.querySelector('img');
    const r = rectOf(img);
    return {slot: Number(b.getAttribute('data-stage-slot')), name: b.getAttribute('aria-label'), left: r.left, right: r.right, width: r.width, height: r.height,
      top: r.top, bottom: r.bottom, focus: b.getAttribute('data-focus') === 'true', natural: [img.naturalWidth, img.naturalHeight]};
  });
  c.ok('all seven portraits are loaded', imgs.every(i => i.natural[0] > 0 && i.natural[1] > 0), imgs.map(i => ({slot: i.slot, src: i.natural})));
  const neighbors = [];
  for (let i = 1; i < imgs.length - 1; i += 1) {
    const a = imgs[i], b = imgs[i + 1];
    const overlap = a.right - b.left;
    neighbors.push({pair: `${a.slot}-${b.slot}`, overlap: +overlap.toFixed(2), overlapRatio: +(overlap / Math.min(a.width, b.width)).toFixed(3)});
  }
  c.ok('adjacent non-speaking actors overlap at the shoulders without covering faces',
    neighbors.every(n => n.overlap > 1 && n.overlapRatio > 0.1 && n.overlapRatio < 0.7), neighbors);
  c.ok('the speaking actor is focused and enlarged while others stay equal',
    imgs[0].focus && imgs[0].height > imgs[1].height && imgs.slice(1).every(i => approx(i.height, imgs[1].height, 1.2)),
    {heights: imgs.map(i => ({slot: i.slot, h: +i.height.toFixed(1), focus: i.focus}))});
  return {stage: {left: +stage.left.toFixed(1), width: +stage.width.toFixed(1), height: +stage.height.toFixed(1)}, slots, centers: centers.map(x => +x.toFixed(1)), imgSizes: imgs.map(i => ({slot: i.slot, w: +i.width.toFixed(1), h: +i.height.toFixed(1)})), neighbors};
}

function measureCut(c, expectedNames, expectedCount = 7) {
  const root = document.querySelector('.fuf-multi');
  const stage = document.querySelector('.theatre')?.getBoundingClientRect() ?? root?.getBoundingClientRect();
  const figures = [...(root?.querySelectorAll(':scope > figure') ?? [])];
  const rect = root ? rectOf(root) : null;
  c.ok('cut-in renders equal seventh panels', figures.length === expectedCount
    && root?.getAttribute('data-panels') === '7' && root?.getAttribute('data-actors') === String(expectedCount),
    {figures: figures.length, panels: root?.getAttribute('data-panels'), actors: root?.getAttribute('data-actors'), expectedCount});
  const boxes = figures.map(rectOf);
  const widths = boxes.map(b => b.width);
  const w = rect?.width ?? 0;
  c.ok('cut-in figures all have equal width',
    widths.length > 0 && Math.max(...widths) - Math.min(...widths) <= 1.4
      && approx(Math.max(...widths), w / expectedCount, 1.8),
    {widths: widths.map(x => +x.toFixed(2)), expected: +(w / expectedCount).toFixed(2)});
  c.ok('cut-in panels cover the stage left to right without gaps or overflow',
    boxes.length > 0 && approx(boxes[0].left, (rect?.left ?? 0), 1.5)
      && approx(boxes[boxes.length - 1].right, (rect?.right ?? 0), 1.8)
      && boxes.every((b, i) => i === 0 || approx(b.left, boxes[i - 1].right, 1.3)),
    boxes.map(b => ({l: +b.left.toFixed(1), r: +b.right.toFixed(1), w: +b.width.toFixed(1)})));
  c.ok('cut-in shows every actor with no hidden slot', figures.every(f => f.getAttribute('aria-hidden') !== 'true'),
    figures.map(f => f.getAttribute('aria-hidden')));
  const slots = figures.map(f => Number(f.getAttribute('data-slot')));
  c.ok('cut-in slot frames are 1..7', slots.join(',') === '1,2,3,4,5,6,7', slots);
  const captions = figures.map(f => f.querySelector('figcaption b')?.textContent?.trim() ?? f.querySelector('figcaption')?.textContent?.trim() ?? '');
  c.ok('cut-in captions name all seven actors', expectedNames.every((n, i) => captions[i] === n), captions);
  const imgs = figures.map(f => {
    const img = f.querySelector('img');
    return img ? {ok: img.complete && img.naturalWidth > 0, w: f.querySelector('img').getBoundingClientRect().width} : {ok: false};
  });
  c.ok('cut-in portraits are rendered in each panel', imgs.every(i => i.ok && i.w > 0), imgs);
  c.ok('cut-in has no horizontal page overflow', document.documentElement.scrollWidth <= window.innerWidth + 1,
    {scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth});
  return {container: rect ? {left: +rect.left.toFixed(1), width: +rect.width.toFixed(1)} : null, panelWidths: widths.map(x => +x.toFixed(2)), captions};
}

export async function seedAll() {
  for (const table of db.tables) await table.clear();
  try { localStorage.clear(); } catch { /* ignore */ }
  await db.cartridges.clear();

  const sevenId = 'seven-ui-synthetic';
  const legacyId = 'seven-ui-legacy-five';
  const sevenScript = scriptFor(ACTORS);
  const legacyScript = scriptFor(ACTORS.slice(0, 5));
  await storeBlobs(sevenId, ACTORS);
  await storeBlobs(legacyId, ACTORS.slice(0, 5));
  await db.cartridges.put({
    id: sevenId, name: '七人UI検証', fileName: 'seven-ui.charx', assetCount: 7, importedAt: Date.now() + 1,
    card: {data: {name: '七人UI検証', extensions: {byobu: sevenScript}}},
  });
  await db.cartridges.put({
    id: legacyId, name: '五人互換検証', fileName: 'seven-ui-legacy.charx', assetCount: 5, importedAt: Date.now(),
    card: {data: {name: '五人互換検証', extensions: {byobu: legacyScript}}},
  });

  const store = useViewerStore.getState();
  await store.bootstrap();
  await store.selectCartridge(sevenId);
  await waitTheatre(7, 'seven-actor synthetic stage');
  return {sevenId, legacyId};
}

export async function measureDesktopStage(names) {
  const c = collectChecks();
  const root = document.querySelector('.theatre');
  const buttons = [...root.querySelectorAll(':scope > button[data-sprite]')];
  const metrics = measureStage(c, names);
  c.ok('desktop stage has no document-level horizontal scroll', document.documentElement.scrollWidth <= window.innerWidth + 1,
    {scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth});
  return {...c.result(metrics), buttonCount: buttons.length};
}

export async function verifyShortcutControls() {
  const c = collectChecks();
  const state = () => useViewerStore.getState();
  const modal = document.createElement('div');
  modal.setAttribute('aria-modal','true');
  modal.setAttribute('role','dialog');
  modal.innerHTML='<button>OK</button>';
  document.body.append(modal);
  modal.firstChild.focus();
  const dock = document.querySelector('[data-cast-play]').parentElement;
  const clicks=[];
  const intercept=e=>{ clicks.push(e.target.outerHTML.slice(0,65)); e.preventDefault(); e.stopImmediatePropagation(); };
  dock.addEventListener('click',intercept,true);
  try {
    for(const k of ['j','k','Home','r',' ']) modal.firstChild.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));
    c.ok('modal blocks transport clicks',clicks.length===0,{clicks:[...clicks]});
    modal.removeAttribute('aria-modal');
    modal.setAttribute('role','alertdialog');
    key('k');
    c.ok('alertdialog blocks K',clicks.length===0,{clicks:[...clicks]});
    const before = state().viewMode;
    key('7');
    c.ok('alertdialog blocks portrait hotkey',state().viewMode===before);
    const nativeDialog=document.createElement('dialog');
    modal.remove();
    document.body.append(nativeDialog);
    nativeDialog.showModal();
    try {
      key('6');
      c.ok('native modal blocks portrait hotkey',state().viewMode===before);
    } finally { nativeDialog.close(); nativeDialog.remove(); }
    modal.remove();
    clicks.length=0;
    key('k');
    c.ok('K works after dismissal',clicks.length===1,{clicks});
  } finally { modal.remove(); dock.removeEventListener('click',intercept,true); }
  key('7');
  await until(() => state().viewMode === 'char_portrait' && state().activeCharSlot === 7, 'slot 7 shortcut');
  c.ok('key 7 opens the seventh actor portrait view', state().viewMode === 'char_portrait' && state().activeCharSlot === 7,
    {viewMode: state().viewMode, slot: state().activeCharSlot});
  key('Escape');
  await until(() => state().viewMode === 'multi' && !!document.querySelector('.theatre'), 'Escape back to stage');
  key('6');
  await until(() => state().viewMode === 'char_portrait' && state().activeCharSlot === 6, 'slot 6 shortcut');
  c.ok('key 6 opens the sixth actor portrait view', state().viewMode === 'char_portrait' && state().activeCharSlot === 6,
    {viewMode: state().viewMode, slot: state().activeCharSlot});
  key('Escape');
  await until(() => state().viewMode === 'multi' && !!document.querySelector('.theatre'), 'Escape back to stage');
  key('5');
  await until(() => state().viewMode === 'char_portrait' && state().activeCharSlot === 5, 'legacy slot 5 shortcut');
  c.ok('legacy key 5 still opens the fifth actor portrait view', state().viewMode === 'char_portrait' && state().activeCharSlot === 5,
    {viewMode: state().viewMode, slot: state().activeCharSlot});
  key('Escape');
  await until(() => state().viewMode === 'multi' && !!document.querySelector('.theatre'), 'Escape back to stage');
  return c.result();
}

export async function openTheatreEditorAndMeasure(names) {
  const c = collectChecks();
  const btn = document.querySelector('.byobu-viewer-bar button[aria-label="演出"]');
  if (!btn) throw Error('演出 button missing');
  btn.click();
  await until(() => document.querySelector('.theatre[data-editing="true"] .direction-panel'), 'TheatreStage editor panel', 25000);
  await sleep(220);
  const root = document.querySelector('.theatre');
  const stage = rectOf(root);
  const buttons = [...root.querySelectorAll(':scope > button[data-stage-slot]')];
  c.ok('TheatreStage editor renders seven actor buttons', buttons.length === 7, buttons.length);
  const sorted = [...buttons].sort((a, b) => Number(a.getAttribute('data-stage-slot')) - Number(b.getAttribute('data-stage-slot')));
  const boxes = sorted.map(rectOf);
  const widths = boxes.map(b => b.width);
  c.ok('TheatreStage actor buttons are equal seventh panels', widths.length === 7
    && Math.max(...widths) - Math.min(...widths) <= 0.8 && approx(widths[0], stage.width / 7, 1.3),
    {widths: widths.map(x => +x.toFixed(2)), seventh: +(stage.width / 7).toFixed(2)});
  const centers = boxes.map(b => b.left + b.width / 2);
  c.ok('TheatreStage centers all seven actors across the stage',
    centers.every((x, i) => approx(x, stage.left + stage.width * (i + 0.5) / 7, 1.4)),
    centers.map(x => +x.toFixed(1)));
  const panel = document.querySelector('.direction-panel');
  const p = rectOf(panel);
  c.ok('direction editor panel stays inside the viewport', p.left >= -1 && p.right <= window.innerWidth + 1 && p.top >= -1 && p.bottom <= window.innerHeight + 1,
    {left: +p.left.toFixed(1), right: +p.right.toFixed(1), top: +p.top.toFixed(1), bottom: +p.bottom.toFixed(1), vw: window.innerWidth});
  const target = panel.querySelector('select[aria-label="配置対象"]');
  const targetOptions = target ? [...target.options].map(o => o.textContent.trim()) : [];
  c.ok('direction editor target select lists seven actors plus background',
    targetOptions.length === 8 && names.every(n => targetOptions.includes(n)) && targetOptions.includes('背景'), targetOptions);
  c.ok('direction editor panel does not overflow horizontally', panel.scrollWidth <= panel.clientWidth + 1,
    {scrollWidth: panel.scrollWidth, clientWidth: panel.clientWidth});
  const metrics = {panel: {left: +p.left.toFixed(1), top: +p.top.toFixed(1), width: +p.width.toFixed(1), height: +p.height.toFixed(1)}, widths: widths.map(x => +x.toFixed(2)), targetOptions};
  const close = panel.parentElement?.querySelector('button.direction-close:not(.cg-fold)')
    ?? document.querySelector('button.direction-close:not(.cg-fold)');
  if (close) close.click(); else key('Escape');
  await until(() => !document.querySelector('.direction-panel') && !document.querySelector('.theatre[data-editing="true"]'), 'editor closed');
  return c.result(metrics);
}

export async function switchCutAndMeasure(names) {
  const c = collectChecks();
  await setStageMode('cut');
  await until(() => document.querySelectorAll('.fuf-multi > figure').length === 7, 'seven cut-in figures');
  await until(() => [...document.querySelectorAll('.fuf-multi > figure img')].every(i => i.complete && i.naturalWidth > 0), 'cut-in images decoded');
  await sleep(420);
  const metrics = measureCut(c, names, 7);
  return c.result(metrics);
}

export async function castEditorSaveFlow(names) {
  const c = collectChecks();
  await setStageMode('stage');
  const open = document.querySelector('.byobu-viewer-bar button[aria-label="人物"]');
  if (!open) throw Error('人物 button missing');
  open.click();
  await until(() => document.querySelector('[data-cast-manager][data-mode="list"]'), 'CastManager list', 20000);
  await sleep(160);
  const cards = () => [...document.querySelectorAll('[data-cast-actor]')];
  c.ok('CastManager opens with seven actors without crashing', cards().length === 7, cards().length);
  const badges = cards().map(card => card.querySelector('[data-cast-slot-badge]')?.textContent?.trim() ?? '');
  c.ok('CastManager list labels slots 1..7', names.every((n, i) => cards().find(card => card.textContent?.includes(n)))
    && badges.filter(b => /^枠[1-7]$/.test(b)).length === 7, badges);
  const editBtn = document.querySelector('[data-cast-edit="robbia"]');
  if (!editBtn) throw Error('edit button for robbia missing');
  editBtn.click();
  await until(() => document.querySelector('[data-cast-form]'), 'CastManager edit form');
  await sleep(140);
  const slotSelect = document.querySelector('[data-cast-select], [data-cast-slot-select]');
  const slotOptions = slotSelect ? [...slotSelect.options].map(o => ({value: o.value, label: o.textContent.trim()})) : [];
  c.ok('edit form offers slots 1..7 plus offstage and keeps slot 6 selected',
    slotSelect?.value === '6' && ['1', '2', '3', '4', '5', '6', '7', '0'].every(v => slotOptions.some(o => o.value === v)),
    {value: slotSelect?.value, options: slotOptions});
  const nameInput = document.querySelector('[data-cast-input-name]');
  typeInto(nameInput, 'ロッビア改');
  await sleep(80);
  const cform = document.querySelector('[data-cast-form]');
  const saveBtn = cform.querySelector('[data-cast-save]');
  c.ok('edit save button is enabled', !!saveBtn && !saveBtn.disabled, saveBtn?.textContent);
  saveBtn.click();
  await until(() => document.querySelector('[data-cast-saved]'), 'edit saved', 25000);
  document.querySelector('[data-cast-cancel]').click();
  await until(() => document.querySelector('[data-cast-manager][data-mode="list"]') && !document.querySelector('[data-cast-form]'), 'back to list');
  await until(() => cards().length === 7 && cards().some(card => card.textContent?.includes('ロッビア改')), 'renamed actor visible in list');
  c.ok('renaming a slot-7 actor succeeds in the editor', cards().find(card => card.getAttribute('data-cast-actor') === 'robbia')?.textContent?.includes('ロッビア改') ?? false,
    cards().find(card => card.textContent?.includes('ロッビア改'))?.textContent?.slice(0, 120));

  const addBtn = document.querySelector('[data-cast-add]');
  addBtn.click();
  await until(() => document.querySelector('[data-cast-form] [data-cast-slot-full-choices]'), 'full-seven add form');
  await sleep(140);
  const fullHint = document.querySelector('[data-cast-slot-full-choices]')?.textContent ?? '';
  c.ok('full-stage add form explains that slots 1..7 are occupied', /枠1〜枠7/.test(fullHint), fullHint.slice(0, 160));
  const offstage = document.querySelector('[data-cast-choice-offstage]');
  if (!offstage) throw Error('offstage radio missing');
  offstage.click();
  await sleep(120);
  typeInto(document.querySelector('[data-cast-input-name]'), '舞台外テスト');
  await sleep(80);
  const addSave = document.querySelector('[data-cast-form] [data-cast-save]');
  addSave.click();
  await until(() => document.querySelector('[data-cast-manager][data-mode="list"]') && cards().length === 8, 'offstage actor added', 25000);
  await sleep(160);
  const newCard = cards().find(card => card.textContent?.includes('舞台外テスト'));
  const newActorId = newCard?.getAttribute('data-cast-actor') ?? '';
  c.ok('adding an eighth actor lands offstage without touching the seven stage slots',
    !!newCard && newCard.querySelector('[data-cast-slot-badge]')?.textContent?.trim() === '舞台外・声のみ'
      && document.querySelectorAll('.theatre > button[data-sprite]').length === 7,
    {newActorId, badge: newCard?.querySelector('[data-cast-slot-badge]')?.textContent?.trim(), stageActors: document.querySelectorAll('.theatre > button[data-sprite]').length});
  const metrics = {newActorId, slotOptions: slotOptions.map(o => `${o.value}:${o.label}`), renamed: document.querySelector('[data-cast-actor="robbia"]')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 160)};
  return {...c.result(metrics), newActorId};
}

export async function verifyReload(names, newActorId) {
  const c = collectChecks();
  const id = 'seven-ui-synthetic';
  const rec = await db.cartridges.get(id);
  const script = rec?.card?.data?.extensions?.byobu;
  c.ok('saved seven-actor script is persisted in IndexedDB', !!script && Object.keys(script.cast).length === 8 && script.cast.robbia?.name === 'ロッビア改',
    {actors: script ? Object.keys(script.cast) : null, robbia: script?.cast?.robbia?.name, newActor: script?.cast?.[newActorId]?.slot});
  c.ok('saved offstage actor survives reload with slot 0', script?.cast?.[newActorId]?.slot === 0 && script?.cast?.[newActorId]?.name === '舞台外テスト',
    script?.cast?.[newActorId]);
  c.ok('legacy initialCast still lists only the seven stage actors', Array.isArray(script?.initialCast) && script.initialCast.length === 7 && !script.initialCast.includes(newActorId),
    script?.initialCast);
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await waitTheatre(7, 'seven actors after reload');
  const buttons = [...document.querySelectorAll('.theatre > button[data-sprite]')];
  const namesAfter = buttons.map(b => b.getAttribute('aria-label'));
  const expectedRenamed = names.map((n, i) => i === 5 ? 'ロッビア改' : n);
  c.ok('seven stage actors render after reload with the renamed slot-7 actor', namesAfter.length === 7 && expectedRenamed.every(n => namesAfter.includes(n)),
    namesAfter);
  const slotSix = buttons.find(b => b.getAttribute('data-stage-slot') === '6')?.getAttribute('aria-label');
  c.ok('renamed actor stays in slot 6 after reload', slotSix === 'ロッビア改', slotSix);
  const stageResult = measureStage(c, expectedRenamed);
  const open = document.querySelector('.byobu-viewer-bar button[aria-label="人物"]');
  if (open) {
    open.click();
    await until(() => document.querySelector('[data-cast-manager][data-mode="list"]'), 'CastManager after reload');
    await sleep(160);
    const cardsAfter = [...document.querySelectorAll('[data-cast-actor]')];
    c.ok('CastManager reloads all eight actors including the offstage one', cardsAfter.length === 8
      && !!cardsAfter.find(card => card.getAttribute('data-cast-actor') === newActorId), cardsAfter.length);
    c.ok('CastManager reloads renamed slot-7 actor', cardsAfter.find(card => card.getAttribute('data-cast-actor') === 'robbia')?.textContent?.includes('ロッビア改') ?? false);
    const newCard = cardsAfter.find(card => card.getAttribute('data-cast-actor') === newActorId);
    c.ok('reloaded offstage actor badge stays offstage', newCard?.querySelector('[data-cast-slot-badge]')?.textContent?.trim() === '舞台外・声のみ',
      newCard?.querySelector('[data-cast-slot-badge]')?.textContent?.trim());
  } else {
    c.ok('CastManager trigger present after reload', false);
  }
  return c.result({stage: stageResult.stage, imgSizes: stageResult.imgSizes});
}

export async function verifyLegacyFive() {
  const c = collectChecks();
  await useViewerStore.getState().selectCartridge('seven-ui-legacy-five');
  await waitTheatre(5, 'legacy five-actor stage');
  const root = document.querySelector('.theatre');
  const stage = rectOf(root);
  const buttons = [...root.querySelectorAll(':scope > button[data-sprite]')];
  c.ok('legacy 5-actor work still renders exactly five actors', buttons.length === 5 && root.getAttribute('data-actor-count') === '5',
    {count: buttons.length, attr: root.getAttribute('data-actor-count')});
  const widths = buttons.map(b => rectOf(b).width);
  c.ok('legacy actors keep equal fifth panels', Math.max(...widths) - Math.min(...widths) <= 0.8 && approx(widths[0], stage.width / 5, 1.3),
    widths.map(x => +x.toFixed(2)));
  const centers = buttons.sort((a, b) => Number(a.getAttribute('data-stage-slot')) - Number(b.getAttribute('data-stage-slot')))
    .map(b => { const r = rectOf(b); return r.left + r.width / 2; });
  c.ok('legacy five actor centers remain symmetric', centers.every((x, i) => approx(x + centers[4 - i], (stage.left + stage.width / 2) * 2, 1.4)),
    centers.map(x => +x.toFixed(1)));
  const expectedLegacy = ACTORS.slice(0, 5).map(a => a[1]);
  await setStageMode('cut');
  await until(() => document.querySelectorAll('.fuf-multi > figure').length === 5, 'legacy cut-in five figures');
  await sleep(320);
  const cutRoot = document.querySelector('.fuf-multi');
  const figs = [...cutRoot.querySelectorAll(':scope > figure')];
  const cutWidths = figs.map(f => rectOf(f).width);
  const cutContainer = rectOf(cutRoot);
  c.ok('legacy cut-in still renders five equal panels',
    figs.length === 5 && cutRoot.getAttribute('data-actors') === '5'
      && Math.max(...cutWidths) - Math.min(...cutWidths) <= 1.2 && approx(cutWidths[0], cutContainer.width / 5, 1.6),
    {count: figs.length, widths: cutWidths.map(x => +x.toFixed(2)), actors: cutRoot.getAttribute('data-actors')});
  const captions = figs.map(f => f.querySelector('figcaption b')?.textContent?.trim() ?? f.querySelector('figcaption')?.textContent?.trim() ?? '');
  c.ok('legacy cut-in captions still name all five actors', expectedLegacy.every((n, i) => captions[i] === n), captions);
  return c.result({fiveWidths: widths.map(x => +x.toFixed(2)), cutWidths: cutWidths.map(x => +x.toFixed(2))});
}

export async function mobileMeasure(names) {
  const c = collectChecks();
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge('seven-ui-synthetic');
  await waitTheatre(7, 'mobile seven-actor stage');
  await sleep(260);
  c.ok('mobile viewport is 390px wide', window.innerWidth === 390, window.innerWidth);
  const root = document.querySelector('.theatre');
  const tabs = document.querySelector('.fuf-tabs2');
  const tabItems = [...tabs.querySelectorAll(':scope > span, :scope > select')];
  const tabRects = tabItems.map(rectOf);
  c.ok('mobile controls stay inside the viewport', tabs.scrollWidth <= tabs.clientWidth + 1
    && tabRects.every(r => r.left >= -1 && r.right <= window.innerWidth + 1),
    {scrollWidth: tabs.scrollWidth, clientWidth: tabs.clientWidth, rows: new Set(tabRects.map(r => Math.round(r.top))).size, widestRight: Math.max(...tabRects.map(r => +r.right.toFixed(1)))});
  c.ok('mobile page has no horizontal overflow', document.documentElement.scrollWidth <= window.innerWidth + 1,
    {scrollWidth: document.documentElement.scrollWidth});
  const stageMetrics = measureStage(c, names);
  const tabsStyle = getComputedStyle(tabs);
  c.ok('mobile actor tabs wrap instead of clipping', tabsStyle.flexWrap === 'wrap', {flexWrap: tabsStyle.flexWrap, rows: new Set(tabRects.map(r => Math.round(r.top))).size});

  await setStageMode('cut');
  await until(() => document.querySelectorAll('.fuf-multi > figure').length === 7, 'mobile cut-in figures');
  await until(() => [...document.querySelectorAll('.fuf-multi > figure img')].every(i => i.complete && i.naturalWidth > 0), 'mobile cut-in images decoded');
  await sleep(360);
  const cutMetrics = measureCut(c, names, 7);
  const cutTabs = document.querySelector('.fuf-tabs2');
  c.ok('mobile controls still fit after switching to cut-in', cutTabs.scrollWidth <= cutTabs.clientWidth + 1
    && [...cutTabs.querySelectorAll(':scope > span, :scope > select')].every(el => { const r = rectOf(el); return r.left >= -1 && r.right <= window.innerWidth + 1; }),
    {scrollWidth: cutTabs.scrollWidth, clientWidth: cutTabs.clientWidth});

  document.querySelector('.byobu-viewer-bar button[aria-label="人物"]')?.click();
  await until(() => document.querySelector('[data-cast-manager][data-mode="list"]'), 'mobile CastManager', 20000);
  await sleep(220);
  const pane = document.querySelector('.byobu-floating-pane');
  const p = pane ? rectOf(pane) : null;
  c.ok('mobile CastManager stays inside the viewport', !!p && p.left >= -1 && p.right <= window.innerWidth + 1 && p.width > 240 && p.height > 200,
    p ? {left: +p.left.toFixed(1), right: +p.right.toFixed(1), top: +p.top.toFixed(1), bottom: +p.bottom.toFixed(1), width: +p.width.toFixed(1), height: +p.height.toFixed(1)} : null);
  document.querySelector('[data-cast-add]')?.click();
  await until(() => document.querySelector('[data-cast-form] [data-cast-slot-full-choices]'), 'mobile full-stage add form');
  await sleep(180);
  const fullChoices = document.querySelector('[data-cast-slot-full-choices]');
  const fullText = fullChoices?.textContent ?? '';
  c.ok('mobile add form explains the seven occupied slots', /枠1〜枠7/.test(fullText), fullText.slice(0, 140));
  const slotSel = document.querySelector('[data-cast-replace-slot-select]');
  const s = rectOf(slotSel);
  c.ok('mobile replacement-slot selector lists seven slots and fits its panel', !!slotSel && slotSel.options.length === 7 && s.right <= window.innerWidth + 1 && s.width > 100,
    {options: slotSel ? [...slotSel.options].map(o => o.value) : [], width: +s.width.toFixed(1), right: +s.right.toFixed(1)});
  const form = document.querySelector('[data-cast-form]');
  c.ok('mobile editor form has no horizontal overflow', form.scrollWidth <= form.clientWidth + 1,
    {scrollWidth: form.scrollWidth, clientWidth: form.clientWidth});
  return c.result({tabs: {rows: new Set(tabRects.map(r => Math.round(r.top))).size, scrollWidth: tabs.scrollWidth, clientWidth: tabs.clientWidth}, stage: stageMetrics.stage, imgSizes: stageMetrics.imgSizes, cut: cutMetrics});
}

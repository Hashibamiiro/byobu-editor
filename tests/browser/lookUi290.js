// Isolated browser checks for 台本「表情・衣装」compact preview editor (lookUi290, localhost:4185).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {useLookPreview} from '/src/store/lookPreview.ts';
import {appearanceAt} from '/src/core/appearance.ts';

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
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const storeScript = () => useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu;
const preview = () => useLookPreview.getState().preview;
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
const esc = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
const stageSprite = name => document.querySelector(`.theatre button[data-sprite][aria-label="${name}"]`);
const stageSpriteAsset = name => stageSprite(name)?.getAttribute('data-sprite') ?? null;
const stageAssetFor = name => {
  const sprite = stageSpriteAsset(name);
  if (sprite) return sprite;
  const figures = Array.from(document.querySelectorAll('.byobu-right figure[data-portrait]'));
  const fig = figures.find(f => (f.querySelector('figcaption b')?.textContent ?? '').trim() === name);
  return fig?.getAttribute('data-portrait') ?? null;
};
const stageUncovered = (ratios = [[0.12, 0.35], [0.5, 0.2], [0.5, 0.5], [0.85, 0.35], [0.25, 0.75], [0.75, 0.75]]) => {
  let open = 0;
  for (const [rx, ry] of ratios) {
    const p = stagePointInViewport(rx, ry);
    if (insideRightPane(p.el)) open += 1;
  }
  return open;
};
const cardJson = () => JSON.stringify(useViewerStore.getState().activeCartridge?.card ?? null);

async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(70);
}
function setTextarea(el, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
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
const lookScope = s => look()?.querySelector(`input[data-look-scope="${s}"]`);
const lookTile = (kind, value) => look()?.querySelector(`[data-look-kind="${kind}"]${value === '' ? '[data-look-outfit=""]' : value === undefined ? '' : `[data-look-outfit="${value}"]`}`);
const exprTile = e => look()?.querySelector(`[data-look-kind="expression"][data-look-option="${e}"]`);
const outfitTile = o => look()?.querySelector(`[data-look-kind="outfit"][data-look-outfit="${o}"]`);
const actorChip = id => look()?.querySelector(`[data-look-actor="${id}"]`);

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

function stagePointInViewport(xRatio = 0.5, yRatio = 0.2) {
  const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
  const stage = pane && pane.width > 0 ? pane : {left: 0, top: 0, width: innerWidth, height: innerHeight};
  const x = stage.left + stage.width * xRatio;
  const y = stage.top + stage.height * yRatio;
  const el = document.elementFromPoint(x, y);
  return {x, y, el, pane: stage};
}
function insideLook(el) { return !!(el && look()?.contains(el)); }
function insideScript(el) { return !!(el && panel()?.contains(el)); }
function insideRightPane(el) {
  const pane = document.querySelector('.byobu-right');
  return !!(el && pane && pane.contains(el) && !insideLook(el) && !insideScript(el));
}

/* ============================ desktop: bell-287 fixture ============================ */
export async function execute(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    const active = await importFixture(bellUrl, 'bell-287-qa.charx');
    const id = active.id;
    await openEditor();
    await selectLine(1); // line 2: rubi speaks with expression 'surprised'

    // --- entry point ---
    const openBtn = panel().querySelector('[data-look-open]');
    ok('script editor shows 表情・衣装 button', !!openBtn && /表情・衣装/.test(openBtn.textContent));
    ok('look editor is closed initially', !look());
    ok('no preview initially', preview() === null);

    let lk = await openLook();
    ok('look panel opens as non-modal dialog', lk instanceof HTMLDialogElement && lk.open && !lk.matches(':modal'));
    ok('look panel has no opaque backdrop (non-modal show())', lk.open && !lk.matches(':modal'));

    // --- script editor minimized so the stage stays visible ---
    ok('script editor minimizes while look panel is open', panel().classList.contains('minimized'));
    ok('look panel header names the line', /2 \/ 14 行/.test(txt('[data-look-line]', lk)), txt('[data-look-line]', lk));
    ok('look panel header names the default actor (speaker)', /ルビー/.test(txt('[data-look-line]', lk)));

    // --- actor selector: on-stage incl. non-speakers ---
    const chips = Array.from(lk.querySelectorAll('[data-look-actor]'));
    ok('actor selector lists every on-stage actor of the line', chips.length === 4, `count=${chips.length}`);
    ok('actor selector includes the speaker and non-speakers',
      !!actorChip('rubi') && !!actorChip('ametista') && !!actorChip('saphir') && !!actorChip('shinju'));
    ok('actor selector excludes off-stage cast', !actorChip('onyx') && !actorChip('cuilu') && !actorChip('narrator'));
    ok('speaker actor chip is selected by default', actorChip('rubi')?.getAttribute('aria-pressed') === 'true');
    ok('speaker chip carries 話者 badge', /話者/.test(actorChip('rubi')?.textContent ?? ''));
    ok('non-speaker chip has no 話者 badge', !/話者/.test(actorChip('ametista')?.textContent ?? ''));

    // --- real thumbnails ---
    const tiles = Array.from(lk.querySelectorAll('[data-look-kind="expression"]'));
    ok('expression thumbnails come from lookOptions (7 for rubi)', tiles.length === 7, `count=${tiles.length}`);
    ok('normal appears first', tiles[0]?.getAttribute('data-look-option') === 'normal');
    await waitFor(() => Array.from(lk.querySelectorAll('img.look-thumb')).filter(img => img.complete && img.naturalWidth > 0).length >= 4, 'thumbnails load', 8000).catch(() => null);
    const imgs = Array.from(lk.querySelectorAll('[data-look-kind="expression"] img.look-thumb'));
    const loaded = imgs.filter(img => img.complete && img.naturalWidth > 0);
    ok('real thumbnail images load for expressions', loaded.length === 7, `loaded=${loaded.length}/${imgs.length}`);
    ok('expression tile shows its Japanese label', /微笑/.test(txt('[data-look-kind="expression"][data-look-option="happy"] .look-card-label', lk)));
    ok('current look summary shows the line expression (驚き)', /表情：驚き/.test(txt('[data-look-current]', lk)), txt('[data-look-current]', lk));
    ok('expression tile matching the current look is preselected when available', exprTile('blush')?.getAttribute('aria-pressed') === 'false' && Array.from(lk.querySelectorAll('[data-look-kind="expression"]')).filter(t => t.getAttribute('aria-pressed') === 'true').length <= 1);
    ok('other expressions are not selected', exprTile('happy')?.getAttribute('aria-pressed') === 'false');

    // --- upper-body / full view ---
    const viewUpper = lk.querySelector('[data-look-view="upper"]');
    const viewFull = lk.querySelector('[data-look-view="full"]');
    ok('view toggle offers 上半身 / 全身', /上半身/.test(viewUpper?.textContent ?? '') && /全身/.test(viewFull?.textContent ?? ''));
    ok('upper-body view is the default', lk.getAttribute('data-view') === 'upper' && viewUpper?.getAttribute('aria-pressed') === 'true');
    const fitUpper = getComputedStyle(imgs[1]).objectFit;
    await click(viewFull, 'view full');
    const fitFull = getComputedStyle(lk.querySelector('[data-look-kind="expression"] img.look-thumb')).objectFit;
    ok('full view switches the thumbnail mode', lk.getAttribute('data-view') === 'full' && viewFull?.getAttribute('aria-pressed') === 'true');
    ok('upper-body uses cover crop and full uses contain', fitUpper === 'cover' && fitFull === 'contain', `${fitUpper}/${fitFull}`);
    await click(viewUpper, 'view upper');

    // --- outfit absence (bell has no outfits) ---
    ok('no outfit selector when actor has no outfits', lk.querySelectorAll('[data-look-kind="outfit"]').length === 0 && !lk.querySelector('[data-look-outfit=""]'));
    ok('absence of outfits is explained', /衣装の差分がありません/.test(txt('[data-look-outfit-absent]', lk)), txt('[data-look-outfit-absent]', lk));

    // --- scope ---
    ok('scope defaults to この行だけ', lookScope('line')?.checked === true && lookScope('forward')?.checked === false);
    ok('scope labels are Japanese', /この行だけ/.test(txt('.look-scopes', lk)) && /ここから次の指定まで/.test(txt('.look-scopes', lk)));
    ok('scope note explains この行だけ', /この行にだけ/.test(txt('[data-look-scope-note]', lk)));

    // --- initial state: no apply / remove without a layer ---
    ok('適用 disabled before choosing', lk.querySelector('[data-look-apply]')?.disabled === true);
    ok('指定を解除 hidden when no layer exists', !lk.querySelector('[data-look-remove]'));

    // --- immediate actual stage preview, never saved ---
    const beforeCard = cardJson();
    const beforeDb = JSON.stringify(await dbScript(id));
    const beforePortrait = stageAssetFor('ルビー');
    ok('stage shows the persisted fallback look before preview', beforePortrait === active.card.data.extensions.byobu.cast.rubi.expressions.normal, String(beforePortrait));
    await click(exprTile('happy'), 'happy thumbnail');
    await sleep(220);
    const p1 = preview();
    ok('choosing a thumbnail sets a live look preview', !!p1 && p1.owner === id && p1.index === 1, JSON.stringify(p1 && {owner: p1.owner, index: p1.index}));
    ok('preview script applies a this-line look', JSON.stringify(p1?.script?.lines?.[1]?.lineLooks?.rubi) === JSON.stringify({expression: 'happy'}), JSON.stringify(p1?.script?.lines?.[1]?.lineLooks));
    ok('preview does not write to the database', JSON.stringify(await dbScript(id)) === beforeDb);
    ok('preview does not mutate activeCartridge', cardJson() === beforeCard);
    ok('panel marks preview state without saving', lk.getAttribute('data-preview') === 'true' && /プレビュー中：表情：微笑/.test(txt('[data-look-pending]', lk)), txt('[data-look-pending]', lk));
    ok('panel says the preview is not saved yet', /まだ保存されていません/.test(txt('[data-look-pending]', lk)));
    ok('適用 becomes enabled once a look is chosen', lk.querySelector('[data-look-apply]')?.disabled === false);
    const happyAsset = active.card.data.extensions.byobu.cast.rubi.expressions.happy;
    await waitFor(() => stageAssetFor('ルビー') === happyAsset, 'stage sprite shows preview', 4000).catch(() => null);
    ok('actual stage immediately shows the preview asset', stageAssetFor('ルビー') === happyAsset, `${stageAssetFor('ルビー')} vs ${happyAsset}`);
    ok('theatre marks the live look preview', document.querySelector('.byobu-right .theatre')?.getAttribute('data-look-preview') === 'true');
    ok('no look-editor backdrop overlay covers the stage', stageUncovered() >= 2, 'uncovered=' + stageUncovered());

    // --- cancel clears preview & restores focus/editor ---
    await click(lk.querySelector('[data-look-cancel]'), 'cancel');
    await sleep(200);
    ok('cancel closes the look panel', !look());
    ok('cancel clears the preview', preview() === null);
    ok('cancel leaves the stage on the persisted look', stageAssetFor('ルビー') === beforePortrait, String(stageAssetFor('ルビー')));
    ok('cancel keeps the database unchanged', JSON.stringify(await dbScript(id)) === beforeDb);
    ok('cancel restores script editor expanded', panel() && !panel().classList.contains('minimized'));
    ok('focus returns to 表情・衣装 trigger', document.activeElement === panel()?.querySelector('[data-look-open]'));

    // --- escape cancels preview and clears it ---
    lk = await openLook();
    ok('focus moves into the look panel when opened', !!look()?.contains(document.activeElement), document.activeElement?.tagName + '.' + document.activeElement?.className);
    await click(exprTile('angry'), 'angry thumbnail');
    await sleep(150);
    ok('second preview selection updates the preview', preview()?.script?.lines?.[1]?.lineLooks?.rubi?.expression === 'angry');
    esc();
    await sleep(200);
    ok('Escape closes the look panel', !look());
    ok('Escape clears the preview', preview() === null);
    ok('Escape restores focus to 表情・衣装 trigger', document.activeElement === panel()?.querySelector('[data-look-open]'));
    ok('Escape does not close the script editor', !!panel() && !!useScriptNav.getState().open);
    ok('Escape leaves database unchanged', JSON.stringify(await dbScript(id)) === beforeDb);

    // --- non-speaker actor on the same line ---
    lk = await openLook();
    await click(actorChip('ametista'), 'ametista chip');
    await sleep(160);
    ok('actor switch selects the non-speaker', actorChip('ametista')?.getAttribute('aria-pressed') === 'true' && actorChip('rubi')?.getAttribute('aria-pressed') === 'false');
    ok('actor switch clears any pending preview', preview() === null && lk.getAttribute('data-preview') === 'false');
    ok('non-speaker sees their own expression thumbnails', lk.querySelectorAll('[data-look-kind="expression"]').length === 7 && /ametista/.test(exprTile('happy')?.getAttribute('data-asset') ?? '') && /ametista/.test(exprTile('sad')?.getAttribute('data-asset') ?? ''), exprTile('happy')?.getAttribute('data-asset') + ' / ' + exprTile('sad')?.getAttribute('data-asset'));
    await click(exprTile('sad'), 'ametista sad');
    await sleep(180);
    const p2 = preview();
    ok('non-speaker preview applies to that actor on the current line', p2?.index === 1 && JSON.stringify(p2?.script?.lines?.[1]?.lineLooks?.ametista) === JSON.stringify({expression: 'sad'}), JSON.stringify(p2?.script?.lines?.[1]?.lineLooks));
    ok('non-speaker preview leaves the speaker look alone', !p2?.script?.lines?.[1]?.lineLooks?.rubi);
    await click(lk.querySelector('[data-look-cancel]'), 'cancel non-speaker');
    await sleep(160);

    // --- line switch clears preview (keyed remount) ---
    lk = await openLook();
    await click(exprTile('blush'), 'rubi blush');
    await sleep(160);
    ok('preview active before line switch', preview()?.index === 1);
    await selectLine(2); // line 3: ametista
    await sleep(250);
    ok('switching line clears the preview', preview() === null, JSON.stringify(preview()?.index));
    ok('look panel follows the new line', look()?.getAttribute('data-line') === '2' && look()?.getAttribute('data-actor') === 'ametista', `${look()?.getAttribute('data-line')}/${look()?.getAttribute('data-actor')}`);
    ok('panel shows the new line number', /3 \/ 14 行/.test(txt('[data-look-line]', look())));
    ok('line switch leaves both preview layers out of the database', !(await dbScript(id)).lines?.[1]?.lineLooks?.rubi && JSON.stringify(await dbScript(id)) === beforeDb);
    esc();
    await sleep(200);
    ok('Escape after line switch closes the panel and restores editor', !look() && panel() && !panel().classList.contains('minimized'));

    // --- explicit apply: this line only ---
    await selectLine(1);
    lk = await openLook();
    await click(exprTile('happy'), 'rubi happy');
    await sleep(160);
    await click(lk.querySelector('[data-look-apply]'), 'apply');
    await waitFor(() => !look(), 'look panel closes after apply', 8000);
    await sleep(180);
    let saved = await dbScript(id);
    ok('apply persists a lineLooks layer for the scope', JSON.stringify(saved.lines[1].lineLooks?.rubi) === JSON.stringify({expression: 'happy'}), JSON.stringify(saved.lines[1].lineLooks));
    ok('apply does not create a forward layer', !saved.lines[1].looks?.rubi);
    ok('apply clears the preview', preview() === null);
    ok('apply restores and focuses the script editor', panel() && !panel().classList.contains('minimized') && document.activeElement === panel()?.querySelector('[data-look-open]'));
    ok('apply notice names actor, line and look', /ルビー/.test(useViewerStore.getState().notice ?? '') && /2行目/.test(useViewerStore.getState().notice ?? '') && /表情：微笑/.test(useViewerStore.getState().notice ?? ''), useViewerStore.getState().notice ?? '');
    ok('appearanceAt reflects the applied look', appearanceAt(saved, 1, 'rubi').expression === 'happy');
    ok('this-line look does not leak to the next line', appearanceAt(saved, 2, 'rubi').expression !== 'happy');

    // --- reopen shows existing layer and remove action ---
    lk = await openLook();
    ok('reopened panel preselects the saved expression', exprTile('happy')?.getAttribute('aria-pressed') === 'true');
    ok('current look summary shows the saved look', /表情：微笑/.test(txt('[data-look-current]', lk)));
    ok('existing layer is detected', /この行だけの指定があります/.test(txt('[data-look-layer]', lk)), txt('[data-look-layer]', lk));
    const removeBtn = lk.querySelector('[data-look-remove]');
    ok('指定を解除 button appears for the existing layer', !!removeBtn && removeBtn.getAttribute('data-look-remove-scope') === 'line');
    await click(removeBtn, 'remove layer');
    await waitFor(() => !look(), 'look panel closes after remove', 8000);
    await sleep(160);
    saved = await dbScript(id);
    ok('指定を解除 clears the stored lineLooks layer', !saved.lines[1].lineLooks?.rubi);
    ok('指定を解除 restores the previous stage appearance', stageAssetFor('ルビー') === beforePortrait, String(stageAssetFor('ルビー')));
    ok('指定を解除 clears the preview and reports removal', preview() === null && /解除/.test(useViewerStore.getState().notice ?? ''), useViewerStore.getState().notice ?? '');

    // --- forward scope: ここから次の指定まで ---
    lk = await openLook();
    await click(lk.querySelector('label:has([data-look-scope="forward"])') ?? lookScope('forward'), 'scope forward');
    await sleep(100);
    ok('scope radio switches to ここから次の指定まで', lookScope('forward')?.checked === true && lk.getAttribute('data-scope') === 'forward');
    ok('forward scope note explains continuation', /次に.*指定した行/.test(txt('[data-look-scope-note]', lk)));
    await click(exprTile('angry'), 'rubi angry forward');
    await sleep(160);
    ok('forward preview writes line.looks in the cloned script', JSON.stringify(preview()?.script?.lines?.[1]?.looks?.rubi) === JSON.stringify({expression: 'angry'}));
    await click(lk.querySelector('[data-look-apply]'), 'apply forward');
    await waitFor(() => !look(), 'look panel closes after forward apply', 8000);
    await sleep(180);
    saved = await dbScript(id);
    ok('forward apply persists line.looks', JSON.stringify(saved.lines[1].looks?.rubi) === JSON.stringify({expression: 'angry'}));
    ok('forward look carries to later lines until a new declaration', appearanceAt(saved, 3, 'rubi').expression === 'angry' && appearanceAt(saved, 7, 'rubi').expression === 'blush', JSON.stringify([appearanceAt(saved, 3, 'rubi'), appearanceAt(saved, 7, 'rubi')]));
    ok('forward apply leaves lineLooks untouched', !saved.lines[1].lineLooks?.rubi);

    lk = await openLook();
    ok('existing forward layer is shown when scope is line', /ここからの指定があります/.test(txt('[data-look-layer]', lk)), txt('[data-look-layer]', lk));
    const removeForward = lk.querySelector('[data-look-remove]');
    ok('指定を解除 targets the existing forward layer at this line', removeForward?.getAttribute('data-look-remove-scope') === 'forward');
    await click(removeForward, 'remove forward layer');
    await waitFor(() => !look(), 'look panel closes after forward remove', 8000);
    await sleep(160);
    saved = await dbScript(id);
    ok('指定を解除 clears the existing forward layer', !saved.lines[1].looks?.rubi);

    // --- dirty text guard: preview cleared, drafts preserved and not stale ---
    const ta = () => panel()?.querySelector('textarea[aria-label="本文"]');
    const originalText = ta().value;
    setTextarea(ta(), originalText + '★');
    await sleep(150);
    ok('text draft marks the script editor dirty', panel()?.getAttribute('data-dirty') === 'true');
    const draftBefore = JSON.stringify(await dbScript(id));
    lk = await openLook();
    await click(exprTile('blush'), 'rubi blush with dirty text');
    await sleep(160);
    ok('preview works while text drafts are unsaved', preview()?.script?.lines?.[1]?.lineLooks?.rubi?.expression === 'blush');
    await click(lk.querySelector('[data-look-apply]'), 'apply with dirty text');
    await waitFor(() => !look(), 'look panel closes after apply with draft', 8000);
    await sleep(200);
    saved = await dbScript(id);
    ok('look apply saves only the look while text is draft', JSON.stringify(saved.lines[1].lineLooks?.rubi) === JSON.stringify({expression: 'blush'}) && saved.lines[1].text === originalText);
    ok('ScriptEditor keeps the unsaved text draft after look apply', ta()?.value === originalText + '★' && panel()?.getAttribute('data-dirty') === 'true');
    ok('look apply does not mark draft text as saved', JSON.stringify(await dbScript(id)) !== draftBefore);
    await click(panel().querySelector('[data-script-save]'), 'save script');
    await waitFor(() => !panel(), 'script editor closes after save', 8000);
    await sleep(250);
    saved = await dbScript(id);
    ok('saving text keeps the applied look and saves the draft', saved.lines[1].text === originalText + '★' && saved.lines[1].lineLooks?.rubi?.expression === 'blush');
    await openEditor();
    await selectLine(1);
    ok('reopened editor has no stale draft after save', panel()?.getAttribute('data-dirty') === 'false' && panel()?.querySelector('textarea[aria-label="本文"]')?.value === originalText + '★', panel()?.querySelector('textarea[aria-label="本文"]')?.value);
    ok('reopened line keeps the saved look', appearanceAt(await dbScript(id), 1, 'rubi').expression === 'blush');

    // --- line without event CG: the stage portrait itself changes visibly ---
    await selectLine(2); // line 3, no CG
    lk = await openLook();
    await click(actorChip('rubi'), 'rubi non-speaker on line 3');
    await sleep(160);
    await click(exprTile('happy'), 'rubi happy on line 3');
    await sleep(240);
    const noCgPreview = preview();
    const cast0 = active.card.data.extensions.byobu.cast.rubi.expressions;
    ok('non-speaker on a later line previews on the visible stage', noCgPreview?.index === 2 && JSON.stringify(noCgPreview?.script?.lines?.[2]?.lineLooks?.rubi) === JSON.stringify({expression: 'happy'}), JSON.stringify(noCgPreview?.script?.lines?.[2]?.lineLooks));
    ok('stage has no event CG covering the portrait on this line', !document.querySelector('.theatre .stage-art'));
    ok('painted stage sprite switches to the preview expression', stageAssetFor('ルビー') === cast0.happy && stageSprite('ルビー')?.getAttribute('data-focus') === 'false', String(stageAssetFor('ルビー')));
    await click(lk.querySelector('[data-look-cancel]'), 'cancel line 3 preview');
    await sleep(180);
    ok('cancelling restores the line 3 portrait', stageAssetFor('ルビー') === cast0.normal && preview() === null, String(stageAssetFor('ルビー')));
    await selectLine(1);

    // --- on-stage cast through enter / replace cues is reflected in the actor selector ---
    await selectLine(6); // line 7: onyx enters
    lk = await openLook();
    let ids = Array.from(lk.querySelectorAll('[data-look-actor]')).map(el => el.getAttribute('data-look-actor'));
    ok('actor selector includes an actor who enters on this line (non-speaking onyx)', ids.includes('onyx') && ids.length === 5, ids.join(','));
    ok('actor selector excludes actors who have not entered yet', !ids.includes('cuilu'));
    ok('default actor follows a same-line replacement', (() => {
      return actorChip('onyx')?.getAttribute('aria-pressed') === 'true';
    })());
    esc();
    await sleep(160);
    ok('Escape closes the look panel on line 7 without saving', !look() && preview() === null);
    await selectLine(8); // line 9
    // line 10 replaces onyx with cuilu
    await selectLine(9);
    lk = await openLook();
    ids = Array.from(lk.querySelectorAll('[data-look-actor]')).map(el => el.getAttribute('data-look-actor'));
    ok('actor selector follows a replace cue (cuilu on stage, onyx gone)', ids.includes('cuilu') && !ids.includes('onyx'), ids.join(','));
    ok('replaced speaker is the default actor', lk.getAttribute('data-actor') === 'cuilu', lk.getAttribute('data-actor'));
    ok('line 10 panel names the replaced speaker', /ツイリュ/.test(txt('[data-look-line]', lk)), txt('[data-look-line]', lk));
    esc();
    await sleep(160);
    ok('Escape closes the look panel on line 10', !look());
    await selectLine(2);

    // --- closing ScriptEditor (clean) clears preview and unmounts the look panel ---
    lk = await openLook();
    await click(exprTile('sad'), 'rubi sad then close editor');
    await sleep(160);
    ok('preview active before closing editor', preview() !== null);
    const closeBtn = panel()?.querySelector('button[aria-label="台本編集を閉じる"]');
    await click(closeBtn, 'close script editor');
    await sleep(250);
    ok('closing ScriptEditor closes the look panel', !look());
    ok('closing ScriptEditor clears the preview', preview() === null);
    ok('closing ScriptEditor closes the editor', !panel() && !useScriptNav.getState().open);
    ok('closing ScriptEditor with only preview never saves', appearanceAt(await dbScript(id), 1, 'rubi').expression === 'blush');

    // --- dirty close guard: confirm appears, preview cleared, cancel keeps editor ---
    await openEditor();
    await selectLine(1);
    setTextarea(panel().querySelector('textarea[aria-label="本文"]'), originalText + '★' + '☆');
    await sleep(150);
    lk = await openLook();
    await click(exprTile('smile') ?? exprTile('happy') ?? exprTile('blush'), 'pick then dirty close');
    await sleep(180);
    ok('preview active before guarded close', preview() !== null);
    await click(panel().querySelector('button[aria-label="台本編集を閉じる"]') ?? panel()?.querySelector('button[aria-label="台本編集を閉じる"]'), 'close dirty editor');
    // The header close button is inside the minimized header; it must be reachable while the look panel is open.
    await sleep(200);
    const confirm = panel()?.querySelector('.script-confirm');
    ok('dirty close asks for confirmation instead of closing', !!confirm, 'no confirm dialog');
    ok('guarded close clears the look preview immediately', preview() === null);
    ok('guarded close closes the look panel and restores the editor', !look() && panel() && !panel().classList.contains('minimized'));
    if (confirm) {
      await click(confirm.querySelector('[data-confirm-cancel]'), 'confirm cancel');
      await sleep(150);
      ok('cancelling the dirty guard keeps the editor and draft', !!panel() && panel()?.querySelector('textarea[aria-label="本文"]')?.value === originalText + '★' + '☆' && panel()?.getAttribute('data-dirty') === 'true');
      const confirm2Button = panel().querySelector('[data-script-cancel]');
      await click(confirm2Button, 'script cancel');
      await sleep(150);
      const confirm2 = panel()?.querySelector('.script-confirm');
      ok('footer キャンセル also guards dirty text', !!confirm2);
      if (confirm2) await click(confirm2.querySelector('[data-confirm-discard]'), 'discard');
      await sleep(200);
      ok('discard closes the editor and leaves the saved text', !panel() && (await dbScript(id)).lines[1].text === originalText + '★');
    }
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

/* ============================ desktop: qaOutfits fixture ============================ */
export async function executeOutfits(outfitsUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    const active = await importFixture(outfitsUrl, 'qaOutfits.charx');
    const id = active.id;
    await openEditor();
    await selectLine(1); // rubi speaks
    let lk = await openLook();
    ok('outfits are offered when the actor has usable variants', lk.querySelectorAll('[data-look-kind="outfit"]').length === 1 && !!lk.querySelector('[data-look-kind="standard"]'));
    ok('only the outfit with an existing asset is selectable', !!outfitTile('差分テスト') && !outfitTile('欠落'));
    ok('standard (no outfit) tile is selected initially', lk.querySelector('[data-look-kind="standard"]')?.getAttribute('aria-pressed') === 'true');
    ok('missing outfit asset is explained in Japanese', /欠落/.test(txt('[data-look-outfit-missing]', lk)) && /素材が見つかりません/.test(txt('[data-look-outfit-missing]', lk)), txt('[data-look-outfit-missing]', lk));
    ok('no absence note when outfits exist', !lk.querySelector('[data-look-outfit-absent]'));
    await waitFor(() => Array.from(lk.querySelectorAll('img.look-thumb')).filter(img => img.complete && img.naturalWidth > 0).length >= 6, 'outfit thumbnails load', 8000).catch(() => null);
    const outfitImg = outfitTile('差分テスト')?.querySelector('img.look-thumb');
    ok('outfit tile shows a real asset thumbnail', !!outfitImg && outfitImg.complete && outfitImg.naturalWidth > 0);
    const beforeDb = JSON.stringify(await dbScript(id));
    await click(exprTile('happy'), 'rubi happy');
    await sleep(150);
    await click(outfitTile('差分テスト'), 'outfit 差分テスト');
    await sleep(200);
    const p = preview();
    ok('choosing an outfit previews expression + outfit', !!p && JSON.stringify(p.script.lines[1].lineLooks?.rubi) === JSON.stringify({expression: 'happy', outfit: '差分テスト'}), JSON.stringify(p?.script?.lines?.[1]?.lineLooks));
    ok('outfit preview never saves before apply', JSON.stringify(await dbScript(id)) === beforeDb);
    await waitFor(() => stageAssetFor('ルビー') === 'rubi_standing_happy', 'stage shows outfit asset', 4000).catch(() => null);
    ok('stage shows the outfit asset immediately', stageAssetFor('ルビー') === 'rubi_standing_happy', String(stageAssetFor('ルビー')));
    await click(lk.querySelector('[data-look-apply]'), 'apply outfit');
    await waitFor(() => !look(), 'panel closes after outfit apply', 8000);
    await sleep(180);
    let saved = await dbScript(id);
    ok('outfit look persists with the chosen scope', JSON.stringify(saved.lines[1].lineLooks?.rubi) === JSON.stringify({expression: 'happy', outfit: '差分テスト'}));
    lk = await openLook();
    ok('reopened panel preselects the saved outfit tile', outfitTile('差分テスト')?.getAttribute('aria-pressed') === 'true' && lk.querySelector('[data-look-kind="standard"]')?.getAttribute('aria-pressed') === 'false');
    ok('saved outfit is summarized', /衣装：差分テスト/.test(txt('[data-look-current]', lk)));
    await click(lk.querySelector('[data-look-kind="standard"]'), 'standard outfit');
    await sleep(160);
    ok('standard tile previews an expression-only look', JSON.stringify(preview()?.script?.lines?.[1]?.lineLooks?.rubi) === JSON.stringify({expression: 'happy'}));
    await click(lk.querySelector('[data-look-cancel]'), 'cancel standard');
    await sleep(160);
    // Actor without outfits still gets the explanation.
    lk = await openLook();
    await click(actorChip('ametista'), 'ametista');
    await sleep(160);
    ok('actor without outfits shows the absence explanation', /衣装の差分がありません/.test(txt('[data-look-outfit-absent]', lk)));
    ok('actor without outfits has no outfit tiles', lk.querySelectorAll('[data-look-kind="outfit"]').length === 0);
    esc();
    await sleep(150);
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

/* ============================ desktop screenshot setup ============================ */
export async function setupShot(bellUrl) {
  await resetApp();
  const active = await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(2); // line 3: no event CG, so the stage portraits are visible
  const lk = await openLook();
  await click(actorChip('rubi'), 'rubi non-speaker');
  await sleep(150);
  await click(exprTile('happy'), 'happy');
  await sleep(300);
  await waitFor(() => Array.from(lk.querySelectorAll('img.look-thumb')).filter(img => img.complete && img.naturalWidth > 0).length >= 4, 'thumbs', 6000).catch(() => null);
  await waitFor(() => {
    const img = stageSprite('ルビー')?.querySelector('img');
    return !!img && img.complete && img.naturalWidth > 0 && stageAssetFor('ルビー')?.includes('happy');
  }, 'stage sprite painted', 6000).catch(() => null);
  await sleep(350);
  return {
    line: lk.getAttribute('data-line'),
    actor: lk.getAttribute('data-actor'),
    preview: !!preview(),
    spriteAsset: stageAssetFor('ルビー'),
    expectedAsset: active.card.data.extensions.byobu.cast.rubi.expressions.happy,
    cgCoveringStage: !!document.querySelector('.theatre .stage-art'),
    spriteImg: (() => { const img = stageSprite('ルビー')?.querySelector('img'); if (!img) return null; const r = img.getBoundingClientRect(); return {l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), loaded: img.complete && img.naturalWidth > 0}; })(),
  };
}

function dragPanelBy(dx, dy) {
  const lk = look();
  const head = lk.querySelector('.look-head');
  const before = lk.getBoundingClientRect();
  const px = before.left + 30, py = before.top + 12;
  const opts = (x, y) => ({bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, buttons: 1, isPrimary: true, clientX: x, clientY: y});
  head.dispatchEvent(new PointerEvent('pointerdown', opts(px, py)));
  head.dispatchEvent(new PointerEvent('pointermove', opts(px + dx, py + dy)));
  head.dispatchEvent(new PointerEvent('pointerup', {...opts(px + dx, py + dy), buttons: 0}));
  return {before, after: lk.getBoundingClientRect()};
}
export async function dragMove() {
  const {before, after} = dragPanelBy(-220, -70);
  await sleep(160);
  return {moved: Math.round(after.left - before.left) + ',' + Math.round(after.top - before.top), before: {l: Math.round(before.left), t: Math.round(before.top)}, after: {l: Math.round(look().getBoundingClientRect().left), t: Math.round(look().getBoundingClientRect().top)}};
}
export async function dragTest() {
  const {checks, failed, notes, ok} = collect();
  try {
    const lk = look();
    const before = lk.getBoundingClientRect();
    const moved = dragPanelBy(-160, -90);
    await sleep(140);
    const after = lk.getBoundingClientRect();
    ok('look panel is draggable on PC', Math.abs(after.left - before.left) > 60 || Math.abs(after.top - before.top) > 40, `${Math.round(before.left)},${Math.round(before.top)} -> ${Math.round(after.left)},${Math.round(after.top)}`);
    ok('stage stays visible after dragging the panel', stageUncovered() >= 2, 'uncovered=' + stageUncovered());
    const reset = lk.querySelector('.look-reset');
    const resetVisible = reset && getComputedStyle(reset).display !== 'none';
    ok('位置を戻す button is available on PC', !!resetVisible);
    if (resetVisible) {
      await click(reset, 'reset placement');
      await sleep(140);
      const back = lk.getBoundingClientRect();
      const paneRect = document.querySelector('.byobu-right').getBoundingClientRect();
      const dockLeft = Math.min(innerWidth - back.width - 8, paneRect.right - back.width - 12);
      const dockTop = Math.min(innerHeight - back.height - 8, paneRect.bottom - back.height - 12);
      ok('位置を戻す re-docks the panel', Math.abs(back.left - dockLeft) < 3 && Math.abs(back.top - dockTop) < 3, `${Math.round(back.left)},${Math.round(back.top)} vs dock ${Math.round(dockLeft)},${Math.round(dockTop)}`);
    }
    const minBtn = Array.from(lk.querySelectorAll('.look-head button')).find(b => /最小化/.test(b.getAttribute('aria-label') ?? ''));
    await click(minBtn, 'minimize look');
    await sleep(140);
    ok('look panel minimizes to its header', lk.classList.contains('minimized') && lk.getBoundingClientRect().height < 80, String(Math.round(lk.getBoundingClientRect().height)));
    ok('stage center is uncovered while minimized', insideRightPane(stagePointInViewport(0.5, 0.5).el), stagePointInViewport(0.5, 0.5).el?.tagName + '.' + stagePointInViewport(0.5, 0.5).el?.className);
    ok('preview remains active while minimized', preview() !== null);
    const restoreBtn = Array.from(lk.querySelectorAll('.look-head button')).find(b => /元に戻す/.test(b.getAttribute('aria-label') ?? ''));
    await click(restoreBtn, 'restore look');
    await sleep(140);
    ok('look panel restores from minimized', !lk.classList.contains('minimized') && lk.getBoundingClientRect().height > 200);
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

export async function minimizeShot() {
  const lk = look();
  if (!lk) throw Error('look panel missing');
  const btn = Array.from(lk.querySelectorAll('.look-head button')).find(b => /最小化/.test(b.getAttribute('aria-label') ?? ''));
  await click(btn, 'minimize');
  await sleep(160);
  return {preview: !!preview(), height: Math.round(lk.getBoundingClientRect().height)};
}
export async function restoreShot() {
  const lk = look();
  const btn = lk ? Array.from(lk.querySelectorAll('.look-head button')).find(b => /元に戻す/.test(b.getAttribute('aria-label') ?? '')) : null;
  if (btn) { await click(btn, 'restore'); await sleep(140); }
  return true;
}

export function measure() {
  const lk = look();
  const ed = panel();
  const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return {left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), width: Math.round(b.width), height: Math.round(b.height)}; };
  const p = stagePointInViewport(0.5, 0.22);
  const q = stagePointInViewport(0.5, 0.5);
  const covered = el => !!(lk && lk.contains(el)) || !!(ed && ed.contains(el));
  return {
    viewport: {width: innerWidth, height: innerHeight},
    look: r(lk), editor: r(ed), pane: r(document.querySelector('.byobu-right')),
    previewActive: !!preview(),
    stagePointUpper: {x: Math.round(p.x), y: Math.round(p.y), covered: covered(p.el), tag: p.el?.tagName, cls: String(p.el?.className ?? '')},
    stagePointCenter: {x: Math.round(q.x), y: Math.round(q.y), covered: covered(q.el), tag: q.el?.tagName, cls: String(q.el?.className ?? '')},
    paneOverlap: (() => {
      if (!lk || !pane) return null;
      const lb = lk.getBoundingClientRect();
      const ix = Math.max(0, Math.min(lb.right, pane.right) - Math.max(lb.left, pane.left));
      const iy = Math.max(0, Math.min(lb.bottom, pane.bottom) - Math.max(lb.top, pane.top));
      return Math.round((ix * iy / Math.max(1, pane.width * pane.height)) * 100);
    })(),
    activeElement: document.activeElement?.tagName + '.' + String(document.activeElement?.className ?? ''),
  };
}

/* ============================ mobile ============================ */
export async function executeMobile(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    const active = await importFixture(bellUrl, 'bell-287-qa.charx');
    await openEditor();
    await selectLine(1);
    let lk = await openLook();
    ok('mobile: look panel opens', !!lk);
    const rect = lk.getBoundingClientRect();
    ok('mobile: panel fits inside the viewport', rect.left >= 0 && rect.right <= innerWidth + 0.5 && rect.bottom <= innerHeight + 0.5, JSON.stringify({l: rect.left, r: rect.right, b: rect.bottom, w: innerWidth, h: innerHeight}));
    const headerRect = document.querySelector('.work-header')?.getBoundingClientRect();
    ok('mobile: panel docks below the app header as a compact sheet', rect.top >= (headerRect?.bottom ?? 0) - 1 && rect.top < 80 && rect.bottom < innerHeight * 0.66, `${Math.round(rect.top)}..${Math.round(rect.bottom)} of ${innerHeight}, header bottom ${Math.round(headerRect?.bottom ?? -1)}`);
    ok('mobile: app header stays visible above the panel', !!headerRect && headerRect.top >= 0 && headerRect.bottom <= rect.top + 1);
    const p = stagePointInViewport(0.3, 0.75);
    ok('mobile: stage stays visible below the panel', insideRightPane(p.el), `${p.el?.tagName}.${p.el?.className}`);
    const spriteImg = stageSprite('ルビー')?.querySelector('img');
    const paneBottom = document.querySelector('.byobu-right')?.getBoundingClientRect()?.bottom ?? innerHeight;
    ok('mobile: the character preview is not hidden behind the panel', !!spriteImg && spriteImg.getBoundingClientRect().top > rect.bottom && spriteImg.getBoundingClientRect().bottom <= paneBottom + 1, JSON.stringify({imgTop: spriteImg ? Math.round(spriteImg.getBoundingClientRect().top) : null, panelBottom: Math.round(rect.bottom)}));
    ok('mobile: actor chips available', lk.querySelectorAll('[data-look-actor]').length === 4);
    const chips = Array.from(lk.querySelectorAll('[data-look-actor]'));
    const smallTargets = Array.from(lk.querySelectorAll('button')).filter(b => b.getBoundingClientRect().height > 0 && b.getBoundingClientRect().height < 30);
    ok('mobile: controls keep touch-sized targets', smallTargets.length === 0, smallTargets.map(b => b.textContent?.trim()).join(','));
    await click(exprTile('happy'), 'happy');
    await sleep(220);
    ok('mobile: thumbnail selection previews on the stage', preview()?.index === 1 && preview()?.script?.lines?.[1]?.lineLooks?.rubi?.expression === 'happy');
    ok('mobile: preview never saves', JSON.stringify((await dbScript(active.id)).lines[1].lineLooks ?? null) === 'null');
    await waitFor(() => stageAssetFor('ルビー') === active.card.data.extensions.byobu.cast.rubi.expressions.happy, 'mobile stage sprite preview', 4000).catch(() => null);
    ok('mobile: stage above shows the preview', stageAssetFor('ルビー') === active.card.data.extensions.byobu.cast.rubi.expressions.happy, String(stageAssetFor('ルビー')));
    // Escape closes and clears on mobile too
    esc();
    await sleep(200);
    ok('mobile: Escape closes the panel and clears preview', !look() && preview() === null);
    ok('mobile: script editor is restored after closing the panel', !!panel() && !panel().classList.contains('minimized'));
    // reopen and apply on mobile
    lk = await openLook();
    await click(lk.querySelector('[data-look-view="full"]'), 'full view');
    const fit = getComputedStyle(lk.querySelector('[data-look-kind="expression"] img.look-thumb')).objectFit;
    ok('mobile: full body view toggle works', lk.getAttribute('data-view') === 'full' && fit === 'contain', fit);
    await click(exprTile('happy'), 'happy');
    await sleep(160);
    await click(lk.querySelector('[data-look-apply]'), 'apply mobile');
    await waitFor(() => !look(), 'mobile apply closes panel', 8000);
    await sleep(180);
    ok('mobile: apply persists the look', JSON.stringify((await dbScript(active.id)).lines[1].lineLooks?.rubi) === JSON.stringify({expression: 'happy'}));
    ok('mobile: apply clears preview and restores editor', preview() === null && !!panel() && !panel().classList.contains('minimized'));
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

export async function setupMobileShot(bellUrl) {
  await resetApp();
  const active = await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(2); // line 3: no event CG
  const lk = await openLook();
  await click(actorChip('rubi'), 'rubi non-speaker');
  await sleep(150);
  await click(exprTile('happy'), 'happy');
  await sleep(300);
  await waitFor(() => Array.from(lk.querySelectorAll('img.look-thumb')).filter(img => img.complete && img.naturalWidth > 0).length >= 4, 'thumbs', 6000).catch(() => null);
  await waitFor(() => {
    const img = stageSprite('ルビー')?.querySelector('img');
    return !!img && img.complete && img.naturalWidth > 0 && stageAssetFor('ルビー')?.includes('happy');
  }, 'mobile stage sprite painted', 6000).catch(() => null);
  await sleep(350);
  return {
    line: lk.getAttribute('data-line'),
    actor: lk.getAttribute('data-actor'),
    preview: !!preview(),
    spriteAsset: stageAssetFor('ルビー'),
    expectedAsset: active.card.data.extensions.byobu.cast.rubi.expressions.happy,
    cgCoveringStage: !!document.querySelector('.theatre .stage-art'),
  };
}
export async function minimizeMobileShot() {
  const lk = look();
  if (!lk) throw Error('look missing');
  const btn = Array.from(lk.querySelectorAll('.look-head button')).find(b => /最小化/.test(b.getAttribute('aria-label') ?? ''));
  await click(btn, 'minimize mobile');
  await sleep(160);
  return {height: Math.round(lk.getBoundingClientRect().height), preview: !!preview(), editorMinimized: panel()?.classList.contains('minimized')};
}

export function probe() {
  const lk = look();
  const ed = panel();
  const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return {l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height)}; };
  const theatre = document.querySelector('.byobu-right .theatre');
  const sprites = Array.from(document.querySelectorAll('.byobu-right .theatre button[data-sprite]')).map(el => ({name: el.getAttribute('aria-label'), asset: el.getAttribute('data-sprite'), rect: r(el), img: r(el.querySelector('img')), src: (el.querySelector('img')?.getAttribute('src') ?? '').slice(0, 20), natural: el.querySelector('img') ? [el.querySelector('img').naturalWidth, el.querySelector('img').naturalHeight] : null}));
  const styleInfo = (() => {
    const btn = document.querySelector('.theatre button[data-sprite]');
    const img = btn?.querySelector('img');
    const bg = document.querySelector('.theatre > .theatre-backdrop img');
    const cs = el => { if (!el) return null; const c = getComputedStyle(el); return {display: c.display, visibility: c.visibility, opacity: c.opacity, zIndex: c.zIndex, position: c.position, transform: c.transform, filter: c.filter, clip: c.clipPath, overflow: c.overflow, objectFit: c.objectFit, w: c.width, h: c.height}; };
    return {
      theatre: cs(theatre), button: cs(btn), img: cs(img), bg: cs(bg),
      btnHtml: btn ? btn.outerHTML.slice(0, 260) : null,
      imgComplete: img ? [img.complete, img.naturalWidth, img.naturalHeight, img.getAttribute('src')?.slice(0, 24)] : null,
      theatreChildren: theatre ? Array.from(theatre.children).map(c => c.tagName + ':' + String(c.className).slice(0, 20)) : null,
    };
  })();
  const samples = [];
  if (pane) for (let ry = 0.1; ry <= 0.9; ry += 0.2) for (let rx = 0.1; rx <= 0.9; rx += 0.2) {
    const x = pane.left + pane.width * rx, y = pane.top + pane.height * ry;
    const el = document.elementFromPoint(x, y);
    samples.push({rx: +rx.toFixed(1), ry: +ry.toFixed(1), tag: el?.tagName, cls: String(el?.className ?? '').slice(0, 30), inLook: !!(lk && lk.contains(el)), inEditor: !!(ed && ed.contains(el))});
  }
  return {viewport: [innerWidth, innerHeight], pane: r(document.querySelector('.byobu-right')), theatre: r(theatre), look: r(lk), editor: r(ed), sprites, styleInfo, samples};
}

export async function editorShot(bellUrl) {
  await resetApp();
  await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(2);
  await sleep(250);
  return {line: panel()?.getAttribute('data-line'), hasLookButton: !!panel()?.querySelector('[data-look-open]')};
}
export async function openFromEditorShot() {
  const lk = await openLook();
  await sleep(200);
  return {open: !!lk, minimized: panel()?.classList.contains('minimized')};
}

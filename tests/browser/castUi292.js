// Isolated browser checks for 台本「登退場」cast cue editor (castUi292, localhost:4185).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {useCastPreview} from '/src/store/castPreview.ts';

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
const cast = () => document.querySelector('dialog.cast-editor');
const txt = (sel, root = document) => (root?.querySelector(sel)?.textContent ?? '').trim();
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const storeScript = () => useViewerStore.getState().activeCartridge?.card.data.extensions?.byobu;
const preview = () => useCastPreview.getState().preview;
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
const esc = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
const stageSprite = name => document.querySelector(`.theatre button[data-sprite][aria-label="${name}"]`);
const stageSpriteAsset = name => stageSprite(name)?.getAttribute('data-sprite') ?? null;
const stageSpriteCount = () => document.querySelectorAll('.theatre button[data-sprite]').length;
const cardJson = () => JSON.stringify(useViewerStore.getState().activeCartridge?.card ?? null);

async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  if (el.disabled) throw Error('disabled: ' + label);
  el.click();
  await sleep(70);
}
function setTextarea(el, value) {
  if (!el) throw Error('missing textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useCastPreview.setState({preview: null});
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
async function openCast() {
  const btn = panel()?.querySelector('[data-cast-open]');
  if (!btn) throw Error('登退場 button missing');
  if (btn.disabled) throw Error('登退場 button disabled');
  await click(btn, '登退場 open');
  await waitFor(() => cast(), 'cast panel opens');
  await sleep(180);
  return cast();
}
const enterBtn = id => cast()?.querySelector(`[data-cast-enter="${id}"]`);
const exitBtn = id => cast()?.querySelector(`[data-cast-exit="${id}"]`);
const timingRadio = t => cast()?.querySelector(`[data-cast-timing="${t}"]`);
const replaceSelect = from => cast()?.querySelector(`[data-cast-replace="${from}"]`);
const optIn = (root = cast()) => root?.querySelector('[data-offstage-optin]');
const applyBtn = () => cast()?.querySelector('[data-cast-apply]');
const clearBtn = () => cast()?.querySelector('[data-cast-clear]');
const clearConfirmBox = () => cast()?.querySelector('[data-cast-clear-confirm-box]');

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
function insideCast(el) { return !!(el && cast()?.contains(el)); }
function insideScript(el) { return !!(el && panel()?.contains(el)); }
function insideRightPane(el) {
  const pane = document.querySelector('.byobu-right');
  return !!(el && pane && pane.contains(el) && !insideCast(el) && !insideScript(el));
}
function stageUncovered(ratios = [[0.12, 0.35], [0.5, 0.2], [0.5, 0.5], [0.85, 0.35], [0.25, 0.75], [0.75, 0.75]]) {
  let open = 0;
  for (const [rx, ry] of ratios) {
    const p = stagePointInViewport(rx, ry);
    if (insideRightPane(p.el)) open += 1;
  }
  return open;
}

/* ============================ desktop: bell-287 fixture ============================ */
export async function execute(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    const active = await importFixture(bellUrl, 'bell-287-qa.charx');
    const id = active.id;
    const initial = await dbScript(id);
    ok('fixture starts with onyx entering on line 7 and replaced on line 10',
      JSON.stringify(initial.lines[6].enter) === JSON.stringify(['onyx'])
      && JSON.stringify(initial.lines[9].replace) === JSON.stringify({onyx: 'cuilu'}));
    await openEditor();
    await selectLine(6); // line 7: onyx enters at start

    // --- entry point + default start timing ---
    const openBtn = panel().querySelector('[data-cast-open]');
    ok('script editor shows 登退場 button', !!openBtn && /登退場/.test(openBtn.textContent ?? ''));
    ok('cast editor is closed initially', !cast());
    ok('no cast preview initially', preview() === null);

    let lk = await openCast();
    ok('cast panel opens as a non-modal dialog', lk instanceof HTMLDialogElement && lk.open && !lk.matches(':modal'));
    ok('script editor minimizes while cast panel is open', panel().classList.contains('minimized'));
    ok('cast panel header names the line and speaker', /7 \/ 14 行/.test(txt('[data-cast-line]', lk)) && /オニキス/.test(txt('[data-cast-line]', lk)), txt('[data-cast-line]', lk));
    ok('timing defaults to start', lk.getAttribute('data-timing') === 'start' && timingRadio('start')?.checked === true && timingRadio('end')?.checked === false);
    ok('start timing labels are Japanese', /開始時/.test(txt('.cast-timings', lk)) && /終了時/.test(txt('.cast-timings', lk)));
    ok('current start cue summary names onyx', /登場：オニキス/.test(txt('[data-cast-current]', lk)), txt('[data-cast-current]', lk));
    ok('existing start enter is preselected', enterBtn('onyx')?.getAttribute('aria-pressed') === 'true');
    ok('enter candidates list every real cast member and exclude narrator', lk.querySelectorAll('[data-cast-enter]').length === 6 && !enterBtn('narrator'));
    ok('invalid enter options are disabled with a reason (cuilu same slot / onstage actors)',
      enterBtn('cuilu')?.disabled === true && /(枠5|既に舞台)/.test(enterBtn('cuilu')?.getAttribute('data-reason') ?? '')
      && enterBtn('rubi')?.disabled === true,
      `${enterBtn('cuilu')?.disabled}/${enterBtn('cuilu')?.getAttribute('data-reason')}`);
    ok('offstage actors cannot exit', exitBtn('cuilu')?.disabled === true && exitBtn('onyx')?.disabled === true);
    ok('onstage actor can exit at start', exitBtn('rubi')?.disabled === false);

    // --- live explicit preview on the real stage ---
    const beforeDb = JSON.stringify(await dbScript(id));
    const beforeCard = cardJson();
    const pInitial = preview();
    ok('opening shows a preview for the saved start cue', !!pInitial && pInitial.owner === id && pInitial.index === 6 && pInitial.timing === 'start'
      && JSON.stringify(pInitial.script?.lines?.[6]?.enter) === JSON.stringify(['onyx']), JSON.stringify(pInitial && {owner: pInitial.owner, index: pInitial.index, timing: pInitial.timing}));
    ok('preview does not write to the database or activeCartridge', JSON.stringify(await dbScript(id)) === beforeDb && cardJson() === beforeCard);
    ok('panel marks preview state and says it is not saved', lk.getAttribute('data-preview') === 'true' && /まだ保存されていません/.test(txt('[data-cast-preview-info]', lk)));
    ok('theatre marks the cast preview timing', document.querySelector('.byobu-right .theatre')?.getAttribute('data-cast-preview') === 'start');
    ok('stage stays visible beside the panel (no backdrop overlay)', stageUncovered() >= 2, 'uncovered=' + stageUncovered());
    ok('適用 disabled with no change', applyBtn()?.disabled === true);
    ok('指定を解除 is disabled when clearing would break a later cue or has no cue',
      lk.getAttribute('data-timing') === 'start' && (clearBtn()?.disabled === true || clearBtn()?.title?.length > 0));

    // --- cancel ---
    await click(lk.querySelector('[data-cast-cancel]'), 'cancel');
    await sleep(200);
    ok('cancel closes the cast panel', !cast());
    ok('cancel clears the preview', preview() === null);
    ok('cancel restores and focuses the script editor', !!panel() && !panel().classList.contains('minimized') && document.activeElement === panel().querySelector('[data-cast-open]'));
    ok('cancel leaves database and card unchanged', JSON.stringify(await dbScript(id)) === beforeDb && cardJson() === beforeCard);

    // --- start edit preserves unrelated start field (enter onyx stays) ---
    lk = await openCast();
    ok('focus moves into the cast panel', !!cast()?.contains(document.activeElement));
    await click(exitBtn('rubi'), 'exit rubi');
    await sleep(180);
    ok('adding exit keeps existing enter in preview', JSON.stringify(preview()?.script?.lines?.[6]?.enter) === JSON.stringify(['onyx'])
      && JSON.stringify(preview()?.script?.lines?.[6]?.exit) === JSON.stringify(['rubi']), JSON.stringify(preview()?.script?.lines?.[6]));
    ok('preview shows the pending cue summary', /退場：ルビー/.test(txt('[data-cast-pending]', lk)) && lk.getAttribute('data-dirty') === 'true');
    const warn = await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'offstage warning');
    ok('newly offstage rubi lines are warned (lines 8 and 12)', warn.getAttribute('data-count') === '2'
      && Array.from(warn.querySelectorAll('[data-offstage-item]')).map(n => n.getAttribute('data-speaker')).every(s => s === 'rubi'),
      `${warn.getAttribute('data-count')}: ${Array.from(warn.querySelectorAll('[data-offstage-item]')).map(n => n.getAttribute('data-line') + ':' + n.getAttribute('data-speaker')).join(',')}`);
    ok('offstage warning blocks 適用 until explicit checkbox', applyBtn()?.disabled === true && optIn()?.checked === false);
    await click(optIn(), 'offstage opt in');
    ok('opt-in enables 適用', applyBtn()?.disabled === false);
    await click(applyBtn(), 'apply start exit');
    await waitFor(() => !cast(), 'cast panel closes after apply', 8000);
    await sleep(200);
    let saved = await dbScript(id);
    ok('apply persists exit while preserving enter on the same start cue', JSON.stringify(saved.lines[6].enter) === JSON.stringify(['onyx'])
      && JSON.stringify(saved.lines[6].exit) === JSON.stringify(['rubi']) && saved.lines[6].afterCast === undefined, JSON.stringify(saved.lines[6]));
    ok('apply clears preview, restores editor and focuses trigger', preview() === null && !!panel() && !panel().classList.contains('minimized') && document.activeElement === panel().querySelector('[data-cast-open]'));
    ok('apply notice names line and start timing', /7行目/.test(useViewerStore.getState().notice ?? '') && /開始時/.test(useViewerStore.getState().notice ?? ''), useViewerStore.getState().notice ?? '');

    // remove the added exit again: enter must remain
    lk = await openCast();
    ok('reopened panel shows saved enter and exit', enterBtn('onyx')?.getAttribute('aria-pressed') === 'true' && exitBtn('rubi')?.getAttribute('aria-pressed') === 'true');
    await click(exitBtn('rubi'), 'remove exit rubi');
    await sleep(150);
    ok('removing exit does not remove enter', JSON.stringify(preview()?.script?.lines?.[6]?.enter) === JSON.stringify(['onyx']) && preview()?.script?.lines?.[6]?.exit === undefined);
    await click(applyBtn(), 'apply removal');
    await waitFor(() => !cast(), 'panel closes after remove', 8000);
    await sleep(180);
    saved = await dbScript(id);
    ok('removing exit persists enter only', JSON.stringify(saved.lines[6].enter) === JSON.stringify(['onyx']) && saved.lines[6].exit === undefined);

    // --- end timing on line 10: exit + offstage warning + start replace preserved ---
    await selectLine(9); // line 10: cuilu replaces onyx at start
    lk = await openCast();
    ok('line 10 start cue is a same-slot replacement', /交代：オニキス→ツイリュ/.test(txt('[data-cast-current]', lk)), txt('[data-cast-current]', lk));
    ok('start replacement row offers cuilu as the selected target', replaceSelect('onyx')?.value === 'cuilu');
    await click(timingRadio('end'), 'switch to end timing');
    await sleep(200);
    ok('switching timing resets to the saved end cue (none)', lk.getAttribute('data-timing') === 'end'
      && /指定なし/.test(txt('[data-cast-current]', lk)) && lk.querySelector('[data-cast-current-note]')?.textContent?.includes('開始時にも指定があります'));
    ok('end timing note explains after-speech timing', /終わった後/.test(txt('[data-cast-timing-note]', lk)));
    ok('end preview uses timing=end on line 10', preview()?.timing === 'end' && preview()?.index === 9);
    const endReplace = replaceSelect('cuilu');
    ok('end timing offers same-slot replacement row for cuilu', !!endReplace && endReplace.value === '');
    ok('end exit cuilu is enabled', exitBtn('cuilu')?.disabled === false);
    await click(exitBtn('cuilu'), 'exit cuilu at end');
    await sleep(180);
    ok('end draft previews afterCast exit while keeping start replace', JSON.stringify(preview()?.script?.lines?.[9]?.afterCast) === JSON.stringify({exit: ['cuilu']})
      && JSON.stringify(preview()?.script?.lines?.[9]?.replace) === JSON.stringify({onyx: 'cuilu'}), JSON.stringify(preview()?.script?.lines?.[9]));
    // Entering onyx while exiting cuilu is an invalid slot collision; replacement while exiting source is also invalid.
    ok('invalid enter collision disabled at end timing', enterBtn('onyx')?.disabled === true && !!enterBtn('onyx')?.getAttribute('data-reason'));
    const rowAfterExit = replaceSelect('cuilu');
    const onyxOption = rowAfterExit ? Array.from(rowAfterExit.options).find(o => o.value === 'onyx') : null;
    ok('replacement target conflicting with the exit is disabled', !!onyxOption && onyxOption.disabled === true && !!onyxOption.title, String(onyxOption?.title ?? ''));
    const warnEnd = await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'end offstage warning');
    ok('end exit warns the newly offstage line 13 cuilu', warnEnd.getAttribute('data-count') === '1'
      && warnEnd.querySelector('[data-offstage-item]')?.getAttribute('data-line') === '13'
      && warnEnd.querySelector('[data-offstage-item]')?.getAttribute('data-speaker') === 'cuilu',
      `${warnEnd.getAttribute('data-count')}: ${warnEnd.querySelector('[data-offstage-item]')?.getAttribute('data-line')}`);
    ok('end warning blocks 適用 until checkbox', applyBtn()?.disabled === true);
    await click(optIn(), 'opt in end warning');
    ok('end 適用 enabled after opt-in', applyBtn()?.disabled === false);
    // Real stage preview: cuilu disappears at the end timing of line 10.
    await waitFor(() => stageSpriteAsset('ツイリュ') === null, 'stage preview hides cuilu at end timing', 4000).catch(() => null);
    ok('actual stage preview reflects end exit cuilu', stageSpriteAsset('ツイリュ') === null && stageSpriteCount() === 4, `cuilu=${stageSpriteAsset('ツイリュ')} count=${stageSpriteCount()}`);
    await click(applyBtn(), 'apply end exit');
    await waitFor(() => !cast(), 'panel closes after end apply', 8000);
    await sleep(220);
    saved = await dbScript(id);
    ok('end apply persists afterCast and preserves start replace', JSON.stringify(saved.lines[9].afterCast) === JSON.stringify({exit: ['cuilu']})
      && JSON.stringify(saved.lines[9].replace) === JSON.stringify({onyx: 'cuilu'}) && saved.lines[9].enter === undefined && saved.lines[9].exit === undefined,
      JSON.stringify(saved.lines[9]));
    ok('end apply notice names end timing', /10行目/.test(useViewerStore.getState().notice ?? '') && /終了時/.test(useViewerStore.getState().notice ?? ''), useViewerStore.getState().notice ?? '');

    // --- reopen: default start again, existing start and end editable separately ---
    lk = await openCast();
    ok('reopened panel defaults to start timing again', lk.getAttribute('data-timing') === 'start' && timingRadio('start')?.checked === true);
    ok('start replace is shown after end edit', replaceSelect('onyx')?.value === 'cuilu');
    await click(timingRadio('end'), 'switch to end again');
    await sleep(180);
    ok('saved end cue is preselected separately', exitBtn('cuilu')?.getAttribute('aria-pressed') === 'true' && /退場：ツイリュ/.test(txt('[data-cast-current]', lk)));
    ok('end has no replace row selected while exit exists', replaceSelect('cuilu')?.value === '');

    // --- clear with confirmation; Escape closes only the confirmation ---
    const dbBeforeClear = JSON.stringify(await dbScript(id));
    await click(clearBtn(), 'open clear confirm');
    await waitFor(() => clearConfirmBox(), 'clear confirmation appears');
    ok('指定を解除 opens a confirmation naming 終了時 and the preserved start cue',
      /終了時/.test(txt('.cast-clear-confirm > strong', lk)) && /開始時の指定は残ります/.test(txt('.cast-clear-confirm', lk)), txt('.cast-clear-confirm > strong', lk));
    ok('confirmation does not save yet', JSON.stringify(await dbScript(id)) === dbBeforeClear);
    esc();
    await sleep(160);
    ok('Escape closes only the clear confirmation', !!cast() && !clearConfirmBox());
    await click(clearBtn(), 'reopen clear confirm');
    await waitFor(() => clearConfirmBox(), 'clear confirmation appears again');
    await click(clearConfirmBox().querySelector('[data-cast-clear-confirm]'), 'confirm clear');
    await waitFor(() => !cast(), 'panel closes after clear', 8000);
    await sleep(200);
    saved = await dbScript(id);
    ok('clear removes afterCast and keeps start replace', saved.lines[9].afterCast === undefined
      && JSON.stringify(saved.lines[9].replace) === JSON.stringify({onyx: 'cuilu'}), JSON.stringify(saved.lines[9]));
    ok('clear notice names 解除', /解除/.test(useViewerStore.getState().notice ?? ''), useViewerStore.getState().notice ?? '');

    // --- end timing same-slot replacement cuilu -> onyx ---
    lk = await openCast();
    await click(timingRadio('end'), 'end for replacement');
    await sleep(160);
    const swap = replaceSelect('cuilu');
    ok('end replacement row exists after clear', !!swap && swap.value === '');
    swap.value = 'onyx';
    swap.dispatchEvent(new Event('change', {bubbles: true}));
    await sleep(180);
    ok('choosing same-slot replacement previews afterCast replace', JSON.stringify(preview()?.script?.lines?.[9]?.afterCast) === JSON.stringify({replace: {cuilu: 'onyx'}})
      && JSON.stringify(preview()?.script?.lines?.[9]?.replace) === JSON.stringify({onyx: 'cuilu'}), JSON.stringify(preview()?.script?.lines?.[9]));
    ok('end replace warns line 13 cuilu offstage', /cuilu/.test(lk.querySelector('[data-offstage-item]')?.getAttribute('data-speaker') ?? '') && applyBtn()?.disabled === true);
    await click(optIn(), 'opt in replace warning');
    await click(applyBtn(), 'apply end replace');
    await waitFor(() => !cast(), 'panel closes after replace apply', 8000);
    await sleep(200);
    saved = await dbScript(id);
    ok('end same-slot replacement persists and start replace remains', JSON.stringify(saved.lines[9].afterCast) === JSON.stringify({replace: {cuilu: 'onyx'}})
      && JSON.stringify(saved.lines[9].replace) === JSON.stringify({onyx: 'cuilu'}), JSON.stringify(saved.lines[9]));

    // --- keyboard: tab trap + Escape closes panel and clears preview ---
    lk = await openCast();
    ok('focus starts inside the cast panel', !!lk.contains(document.activeElement));
    const focusables = Array.from(lk.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled])')).filter(n => n.getClientRects().length > 0);
    const last = focusables[focusables.length - 1];
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true}));
    await sleep(50);
    ok('Tab from the last control wraps inside the cast panel', lk.contains(document.activeElement) && document.activeElement === focusables[0]);
    ok('preview active before Escape', preview() !== null);
    esc();
    await sleep(200);
    ok('Escape closes the cast panel and clears preview', !cast() && preview() === null);
    ok('Escape keeps the script editor open and restored', !!panel() && !panel().classList.contains('minimized') && !!useScriptNav.getState().open);
    ok('Escape restores focus to 登退場 trigger', document.activeElement === panel()?.querySelector('[data-cast-open]'));

    // --- unsaved text draft: preserved across cast apply; delete impact lists afterCast ---
    await selectLine(9); // line 10 (text draft must stay local)
    const ta = panel().querySelector('textarea[aria-label="本文"]');
    const originalText = ta.value;
    const draftText = originalText + '［下書き］';
    setTextarea(ta, draftText);
    await sleep(160);
    ok('text draft marks the script editor dirty', panel().getAttribute('data-dirty') === 'true');
    lk = await openCast();
    await sleep(120);
    await click(exitBtn('rubi'), 'exit rubi with dirty draft');
    await sleep(140);
    const warnDraft = await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'draft offstage warning');
    ok('draft edit at start keeps saved end replacement separate', /交代：オニキス→ツイリュ/.test(txt('[data-cast-current]', lk)));
    await click(optIn(warnDraft), 'opt in draft warning');
    await click(applyBtn(), 'apply with dirty draft');
    await waitFor(() => !cast(), 'panel closes after draft apply', 8000);
    await sleep(220);
    const taAfter = panel()?.querySelector('textarea[aria-label="本文"]');
    ok('unsaved text draft is preserved after cast apply', taAfter?.value === draftText && panel()?.getAttribute('data-dirty') === 'true', taAfter?.value?.slice(0, 20));
    saved = await dbScript(id);
    ok('cast apply saves the start cue without saving the text draft', JSON.stringify(saved.lines[9].exit) === JSON.stringify(['rubi'])
      && saved.lines[9].text === originalText && JSON.stringify(saved.lines[9].replace) === JSON.stringify({onyx: 'cuilu'})
      && JSON.stringify(saved.lines[9].afterCast) === JSON.stringify({replace: {cuilu: 'onyx'}}), JSON.stringify(saved.lines[9]));

    // discard the text draft at the end (guarded close), then verify delete impact on a clean editor
    await click(panel().querySelector('[data-script-cancel]'), 'script cancel with dirty draft');
    await sleep(160);
    const confirm = await waitFor(() => panel()?.querySelector('.script-confirm [data-confirm-discard]'), 'discard confirm');
    await click(confirm, 'discard draft');
    await waitFor(() => !panel(), 'script editor closes after discard', 5000);
    await sleep(180);
    ok('discarding the text draft closes the script editor with cast cue saved', !panel() && (await dbScript(id)).lines[9].text === originalText);

    // delete impact UI for afterCast + start cue (clean editor, no save-needed stage)
    await openEditor();
    await selectLine(9);
    await click(panel().querySelector('[data-delete-open]'), 'open delete impact');
    const del = await waitFor(() => panel()?.querySelector('[data-structure-dialog]'), 'delete dialog');
    const impactCast = del.querySelector('[data-impact="cast"]');
    ok('delete impact UI lists afterCast cue detail', !!impactCast && /終了時/.test(impactCast.textContent ?? '') && /入れ替え：ツイリュ→オニキス/.test(impactCast.textContent ?? ''), impactCast?.textContent?.replace(/\s+/g, ' ').slice(0, 160));
    ok('delete impact UI lists the start exit cue as well', /退場：ルビー/.test(impactCast?.textContent ?? ''));
    ok('delete impact UI label covers start and end cues', /開始時・終了時/.test(txt('.script-impact-head span', impactCast)) || /終了時/.test(txt('.script-impact-head', impactCast)), txt('.script-impact-head span', impactCast));
    await click(del.querySelector('[data-structure-cancel]'), 'cancel delete dialog');
    await sleep(120);
    // close the clean script editor
    await click(panel()?.querySelector('button[aria-label="台本編集を閉じる"]'), 'close script editor');
    await waitFor(() => !panel(), 'script editor closes cleanly', 5000);
    await sleep(120);
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

/* ============================ screenshots setup ============================ */
export async function shotStart(bellUrl) {
  await resetApp();
  await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(6);
  const lk = await openCast();
  await sleep(350);
  return {timing: lk.getAttribute('data-timing'), current: txt('[data-cast-current-value]', lk), preview: !!preview()};
}

export async function shotEndWarning(bellUrl) {
  await resetApp();
  await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(9);
  const lk = await openCast();
  await click(timingRadio('end'), 'end');
  await sleep(120);
  await click(exitBtn('cuilu'), 'exit cuilu');
  await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'warning');
  await sleep(300);
  return {timing: lk.getAttribute('data-timing'), warning: lk.querySelector('[data-offstage-warning]')?.getAttribute('data-count'), preview: preview()?.timing};
}

// From the delete-impact dialog (after shotDeleteAfterCast applied an end cue):
// cancel delete, reopen 登退場 on the same line, switch to end, open clear confirmation.
export async function shotClearSaved() {
  const del = panel()?.querySelector('[data-structure-dialog]');
  if (del) {
    await click(del.querySelector('[data-structure-cancel]'), 'cancel delete');
    await sleep(140);
  }
  const lk = await openCast();
  await click(timingRadio('end'), 'end timing');
  await sleep(160);
  const btn = clearBtn();
  if (btn && !btn.disabled) {
    await click(btn, 'open clear confirm');
    await waitFor(() => clearConfirmBox(), 'clear confirm box');
    await sleep(300);
    return {clearing: lk.getAttribute('data-clearing'), text: txt('.cast-clear-confirm > strong', lk), summary: txt('[data-cast-current-value]', lk)};
  }
  return {clearing: null, disabled: btn?.disabled, title: btn?.title};
}

export async function shotDeleteAfterCast(bellUrl) {
  await resetApp();
  await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(9);
  let lk = await openCast();
  await click(timingRadio('end'), 'end');
  await sleep(120);
  await click(exitBtn('cuilu'), 'exit cuilu');
  const warn = await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'warning');
  await click(optIn(warn), 'opt in');
  await click(applyBtn(), 'apply end');
  await waitFor(() => !cast(), 'closed');
  await sleep(200);
  await click(panel().querySelector('[data-delete-open]'), 'open delete');
  const del = await waitFor(() => panel()?.querySelector('[data-structure-dialog]'), 'delete dialog');
  await sleep(300);
  return {detail: txt('[data-impact="cast"] .script-impact-head small', del), label: txt('[data-impact="cast"] .script-impact-head span', del)};
}

export async function setupMobileShot(bellUrl) {
  await resetApp();
  await importFixture(bellUrl, 'bell-287-qa.charx');
  await openEditor();
  await selectLine(9);
  const lk = await openCast();
  await click(timingRadio('end'), 'end');
  await sleep(120);
  await click(exitBtn('cuilu'), 'exit cuilu');
  await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'mobile warning');
  await sleep(300);
  const body = lk.querySelector('[data-cast-body]');
  if (body) body.scrollTop = 0;
  await sleep(150);
  return {timing: lk.getAttribute('data-timing'), warning: lk.querySelector('[data-offstage-warning]')?.getAttribute('data-count')};
}

export async function minimizeShot() {
  const btn = cast()?.querySelector('button[aria-label="最小化"]');
  if (btn) { await click(btn, 'minimize'); await sleep(200); }
  return {minimized: cast()?.getAttribute('data-minimized')};
}
export async function restoreShot() {
  const btn = cast()?.querySelector('button[aria-label="元に戻す"]');
  if (btn) { await click(btn, 'restore'); await sleep(200); }
  return {minimized: cast()?.getAttribute('data-minimized')};
}

export function measure() {
  const lk = cast();
  const ed = panel();
  const pane = document.querySelector('.byobu-right')?.getBoundingClientRect();
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return {left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), width: Math.round(b.width), height: Math.round(b.height)}; };
  const p = stagePointInViewport(0.5, 0.22);
  const q = stagePointInViewport(0.5, 0.5);
  const covered = el => !!(lk && lk.contains(el)) || !!(ed && ed.contains(el));
  return {
    viewport: {width: innerWidth, height: innerHeight},
    cast: r(lk), editor: r(ed), pane: r(document.querySelector('.byobu-right')),
    previewActive: !!preview(),
    previewTiming: preview()?.timing ?? null,
    stagePointUpper: {x: Math.round(p.x), y: Math.round(p.y), covered: covered(p.el), tag: p.el?.tagName, cls: String(p.el?.className ?? '')},
    stagePointCenter: {x: Math.round(q.x), y: Math.round(q.y), covered: covered(q.el), tag: q.el?.tagName, cls: String(q.el?.className ?? '')},
    paneOverlap: (() => {
      if (!lk || !pane) return null;
      const lb = lk.getBoundingClientRect();
      const ix = Math.max(0, Math.min(lb.right, pane.right) - Math.max(lb.left, pane.left));
      const iy = Math.max(0, Math.min(lb.bottom, pane.bottom) - Math.max(lb.top, pane.top));
      return Math.round((ix * iy / Math.max(1, pane.width * pane.height)) * 100);
    })(),
    overflow: lk ? {scrollWidth: lk.scrollWidth, clientWidth: lk.clientWidth} : null,
    activeElement: document.activeElement?.tagName + '.' + String(document.activeElement?.className ?? ''),
  };
}

export function probe() {
  const lk = cast();
  if (!lk) return null;
  return {
    rect: (() => { const b = lk.getBoundingClientRect(); return {left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom), width: Math.round(b.width), height: Math.round(b.height)}; })(),
    timing: lk.getAttribute('data-timing'),
    dirty: lk.getAttribute('data-dirty'),
    preview: lk.getAttribute('data-preview'),
    sprites: Array.from(document.querySelectorAll('.theatre button[data-sprite]')).map(n => n.getAttribute('aria-label')),
  };
}

/* ============================ mobile ============================ */
export async function executeMobile(bellUrl) {
  const {checks, failed, notes, ok} = collect();
  try {
    await resetApp();
    const active = await importFixture(bellUrl, 'bell-287-qa.charx');
    const id = active.id;
    await openEditor();
    await selectLine(9); // line 10
    let lk = await openCast();
    ok('mobile: cast panel opens', !!lk);
    const rect = lk.getBoundingClientRect();
    ok('mobile: panel fits inside the viewport', rect.left >= 0 && rect.right <= innerWidth + 0.5 && rect.bottom <= innerHeight + 0.5,
      JSON.stringify({l: rect.left, r: rect.right, b: rect.bottom, w: innerWidth, h: innerHeight}));
    const headerRect = document.querySelector('.work-header')?.getBoundingClientRect();
    ok('mobile: panel docks below the app header as a compact sheet',
      rect.top >= (headerRect?.bottom ?? 0) - 1 && rect.top < 80 && rect.bottom < innerHeight * 0.68,
      `${Math.round(rect.top)}..${Math.round(rect.bottom)} of ${innerHeight}, header bottom ${Math.round(headerRect?.bottom ?? -1)}`);
    ok('mobile: app header stays visible above the panel', !!headerRect && headerRect.top >= 0 && headerRect.bottom <= rect.top + 1);
    const p = stagePointInViewport(0.3, 0.78);
    ok('mobile: stage stays visible below the panel', insideRightPane(p.el), `${p.el?.tagName}.${p.el?.className}`);
    const spriteImg = stageSprite('ツイリュ')?.querySelector('img');
    const paneBottom = document.querySelector('.byobu-right')?.getBoundingClientRect()?.bottom ?? innerHeight;
    if (spriteImg) {
      ok('mobile: the character preview is not hidden behind the panel',
        spriteImg.getBoundingClientRect().top > rect.bottom && spriteImg.getBoundingClientRect().bottom <= paneBottom + 1,
        JSON.stringify({imgTop: Math.round(spriteImg.getBoundingClientRect().top), panelBottom: Math.round(rect.bottom)}));
    }
    ok('mobile: no horizontal overflow in the panel', lk.scrollWidth <= lk.clientWidth + 1, `${lk.scrollWidth}/${lk.clientWidth}`);
    ok('mobile: body has no horizontal overflow', document.documentElement.scrollWidth <= innerWidth + 1, `${document.documentElement.scrollWidth}/${innerWidth}`);
    const smallTargets = Array.from(lk.querySelectorAll('button, select, .cast-timings label')).filter(el => el.getBoundingClientRect().height > 0 && el.getBoundingClientRect().height < 34);
    ok('mobile: controls keep touch-sized targets', smallTargets.length === 0, smallTargets.map(el => el.textContent?.trim()).join(','));
    ok('mobile: script editor is minimized so the stage is visible', panel()?.classList.contains('minimized') === true);

    // preview & end cue flow on mobile
    await click(timingRadio('end'), 'end mobile');
    await sleep(140);
    await click(exitBtn('cuilu'), 'exit cuilu mobile');
    await sleep(180);
    ok('mobile: draft previews on the real stage store with timing end', preview()?.timing === 'end' && JSON.stringify(preview()?.script?.lines?.[9]?.afterCast) === JSON.stringify({exit: ['cuilu']}));
    const warn = await waitFor(() => lk.querySelector('[data-offstage-warning]'), 'mobile warning');
    ok('mobile: offstage warning requires opt-in', warn.getAttribute('data-count') === '1' && applyBtn()?.disabled === true);
    ok('mobile: preview never saves before apply', (await dbScript(id)).lines[9].afterCast === undefined);
    await click(optIn(warn), 'mobile opt in');
    await click(applyBtn(), 'mobile apply');
    await waitFor(() => !cast(), 'mobile panel closes after apply', 8000);
    await sleep(220);
    const saved = await dbScript(id);
    ok('mobile: apply persists afterCast and preserves start replace', JSON.stringify(saved.lines[9].afterCast) === JSON.stringify({exit: ['cuilu']})
      && JSON.stringify(saved.lines[9].replace) === JSON.stringify({onyx: 'cuilu'}));
    ok('mobile: apply clears preview and restores editor', preview() === null && !!panel() && !panel().classList.contains('minimized'));

    // Escape closes on mobile too
    await selectLine(6);
    lk = await openCast();
    esc();
    await sleep(200);
    ok('mobile: Escape closes the panel and clears preview', !cast() && preview() === null && !!panel() && !panel().classList.contains('minimized'));
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
  }
  return {checks, failed, notes};
}

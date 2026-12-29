// Isolated real-backend browser checks for stage288: offstage warnings + modal keyboard lifecycle.
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ttsClient} from '/src/core/ttsClient.ts';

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
const txt = (sel, root = document) => (root.querySelector(sel)?.textContent ?? '').trim();
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const moveDialog = () => panel()?.querySelector('[data-move-dialog]');
const trashDialog = () => panel()?.querySelector('[data-line-trash-dialog]');
const purgeDialog = () => panel()?.querySelector('[data-trash-purge-dialog]');
const structureDialog = () => panel()?.querySelector('[data-structure-dialog]:not([data-move-dialog])');
const speakerDialog = () => panel()?.querySelector('[data-speaker-dialog]');
const dupDialog = () => panel()?.querySelector('[data-dup-dialog]');
const confirmDialog = () => panel()?.querySelector('.script-confirm:not([data-move-dialog]):not([data-structure-dialog]):not([data-dup-dialog]):not([data-speaker-dialog]):not([data-line-trash-dialog]):not([data-trash-purge-dialog])');
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
const shell = () => document.querySelector('.byobu-shell');
const header = () => document.querySelector('.byobu-viewer-bar');

function setControl(el, value) {
  if (!el) throw Error('control missing');
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(70);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
const tabKey = shiftKey => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', shiftKey, bubbles: true, cancelable: true}));

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(200);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 30000);
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], 'bell-287-qa.charx', {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 45000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 30000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 30000);
  await sleep(250);
  return active;
}

async function openEditor() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  const p = await waitFor(() => panel(), 'script panel opens');
  await sleep(160);
  return p;
}

async function selectLine(i) {
  if (!panel()) await openEditor();
  lineSpan(i).click();
  await sleep(90);
}

export async function desktopMoveWarning(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated stage288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('stage288 fixture is 14 lines before edit', true);
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const before = await dbScript(id);
    ok('fixture starts with 14 lines including target cuilu', before.lines.length === 14 && before.lines[9].speaker === 'cuilu' && before.lines[8].speaker === 'onyx', String(before.lines.length));
    await openEditor();
    await selectLine(9);
    await click(panel().querySelector('[data-move-open]'), 'open move line 10');
    const m = await waitFor(() => moveDialog(), 'move dialog');
    setControl(m.querySelector('[data-move-target]'), '13');
    await sleep(150);
    ok('move 10 -> end preview remains valid (not blanket-forbidden)', m.querySelector('[data-move-preview]')?.dataset.valid === 'true' && m.querySelector('[data-move-confirm]')?.disabled === true, JSON.stringify({valid: m.querySelector('[data-move-preview]')?.dataset.valid, disabled: m.querySelector('[data-move-confirm]')?.disabled}));
    const warn = await waitFor(() => m.querySelector('[data-offstage-warning]'), 'offstage warning');
    ok('warns one newly offstage speaker', warn.dataset.count === '1' && txt('[data-offstage-heading]', warn).includes('1件'), JSON.stringify({count: warn.dataset.count, heading: txt('[data-offstage-heading]', warn)}));
    const item = warn.querySelector('[data-offstage-item]');
    ok('warning names new line 12 from old line 13 with speaker and voice message', item?.dataset.line === '12' && item?.dataset.beforeLine === '13' && item?.dataset.speaker === 'cuilu' && item?.dataset.voice === 'true'
      && txt('[data-offstage-item-label]', item).includes('12行目') && txt('[data-offstage-item-label]', item).includes('元13行目') && txt('[data-offstage-item-label]', item).includes('ツイリュ')
      && txt('[data-offstage-item-label]', item).includes('音声') && !!item?.querySelector('[data-offstage-voice]'),
      JSON.stringify({line: item?.dataset.line, before: item?.dataset.beforeLine, speaker: item?.dataset.speaker, label: txt('[data-offstage-item-label]', item)}));
    ok('confirm is blocked until explicit opt-in', m.querySelector('[data-move-confirm]')?.disabled === true && !warn.querySelector('[data-offstage-optin]')?.checked);
    await click(warn.querySelector('[data-offstage-optin]'), 'opt in offstage warning');
    ok('explicit opt-in enables confirm', m.querySelector('[data-move-confirm]')?.disabled === false);
    // Changing destination resets the opt-in.
    setControl(m.querySelector('[data-move-target]'), '12');
    await sleep(120);
    ok('changing destination clears opt-in', m.querySelector('[data-offstage-optin]')?.checked === false);
    setControl(m.querySelector('[data-move-target]'), '13');
    await sleep(120);
    const warn2 = await waitFor(() => m.querySelector('[data-offstage-warning]'), 'warning after restoring destination');
    await click(warn2.querySelector('[data-offstage-optin]'), 'opt in again');
    await click(m.querySelector('[data-move-confirm]'), 'confirm move 10 -> end');
    await waitFor(() => !moveDialog(), 'move dialog closes', 15000);
    const after = await waitFor(async () => { const s = await dbScript(id); return s.lines.length === 14 && s.lines[11].speaker === 'cuilu' ? s : null; }, 'move persisted', 15000);
    ok('move 10 -> end saved line 12 cuilu with embedded voice reference intact', after.lines[11].speaker === 'cuilu' && Array.isArray(after.lines[11].audioParts) && after.lines[11].audioParts.length === 1, JSON.stringify({speaker: after.lines[11].speaker, audioParts: after.lines[11].audioParts}));
    ok('narrator and already-onstage speakers are not falsely warned', warn.querySelectorAll('[data-offstage-item]').length === 1);
    notes.push('desktop move warning + explicit opt-in persisted');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

function resolveDropAll(d) {
  for (const item of d.querySelectorAll('[data-impact]')) {
    const drop = item.querySelector('[data-impact-drop]');
    if (drop && !drop.checked) drop.click();
  }
}

export async function desktopDeleteWarning(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated stage288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    await openEditor();
    await selectLine(9);
    await click(panel().querySelector('[data-delete-open]'), 'open delete line 10');
    const d = await waitFor(() => structureDialog(), 'delete dialog');
    ok('delete dialog defaults to transfer without warning', d.querySelector('[data-impact="cast"] [data-impact-next]')?.checked === true && !d.querySelector('[data-offstage-warning]'));
    await sleep(80);
    resolveDropAll(d);
    await sleep(160);
    const warn = await waitFor(() => d.querySelector('[data-offstage-warning]'), 'delete offstage warning');
    const item = warn.querySelector('[data-offstage-item]');
    ok('delete with drop warns new line 12 from old 13 cuilu (voice message included)', warn.dataset.count === '1' && item?.dataset.line === '12' && item?.dataset.beforeLine === '13' && item?.dataset.speaker === 'cuilu' && item?.dataset.voice === 'true', JSON.stringify({count: warn.dataset.count, line: item?.dataset.line, before: item?.dataset.beforeLine, speaker: item?.dataset.speaker}));
    ok('delete confirm requires explicit opt-in', d.querySelector('[data-structure-confirm]')?.disabled === true);
    await click(warn.querySelector('[data-offstage-optin]'), 'delete opt in');
    ok('delete opt-in enables confirm', d.querySelector('[data-structure-confirm]')?.disabled === false);
    await click(d.querySelector('[data-structure-confirm]'), 'confirm delete');
    await waitFor(() => !structureDialog(), 'delete dialog closes', 15000);
    const after = await waitFor(async () => { const s = await dbScript(id); return s.lines.length === 13 ? s : null; }, 'delete persisted', 15000);
    ok('delete persisted with new line 12 cuilu', after.lines[11].speaker === 'cuilu');
    notes.push('desktop delete warning + explicit opt-in persisted');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function desktopRestoreWarning(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated stage288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    await openEditor();
    await selectLine(9);
    await click(panel().querySelector('[data-delete-open]'), 'open delete line 10 for trash');
    let d = await waitFor(() => structureDialog(), 'delete dialog');
    resolveDropAll(d);
    await sleep(140);
    const warn = await waitFor(() => d.querySelector('[data-offstage-warning]'), 'delete warning before restore test');
    await click(warn.querySelector('[data-offstage-optin]'), 'delete opt in');
    await click(d.querySelector('[data-structure-confirm]'), 'confirm delete for trash');
    await waitFor(() => !structureDialog(), 'delete closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 13, 'delete persisted', 15000);

    await click(panel().querySelector('[data-line-trash-open]'), 'open trash');
    const t = await waitFor(() => trashDialog(), 'trash dialog');
    await waitFor(() => t.dataset.loading === 'false' && !!t.querySelector('[data-trash-item]'), 'trash item loads', 15000);
    await sleep(160);
    const noExport = txt('[data-trash-no-export]', t);
    ok('trash backup note is corrected and distinguishes ZIP opt-in vs .byobu/viewer/light', noExport.includes('制作バックアップ') && noExport.includes('削除した台詞を含める') && noExport.includes('既定') && noExport.includes('軽量版') && noExport.includes('.byobu') && noExport.includes('鑑賞版') && noExport.includes('含まれません') && !noExport.includes('書き出しには対応していません'), noExport);
    // Suggested position restores original order with no warning.
    await waitFor(() => t.querySelector('[data-trash-restore]')?.disabled === false, 'suggested restore ready', 10000);
    await sleep(120);
    ok('suggested restore does not warn', !t.querySelector('[data-offstage-warning]'));
    // Custom slot 8 puts the replace line before old line 9 => onyx newly offstage at new line 10.
    await click(t.querySelector('[data-trash-insert-custom]'), 'choose custom restore slot');
    const slotSelect = await waitFor(() => t.querySelector('[data-trash-slot]'), 'custom slot select');
    setControl(slotSelect, '8');
    await sleep(250);
    const rw = await waitFor(() => t.querySelector('[data-offstage-warning]'), 'custom restore offstage warning');
    const item = rw.querySelector('[data-offstage-item]');
    ok('custom restore warns new line 10 from old 9 onyx with voice', rw.dataset.count === '1' && item?.dataset.line === '10' && item?.dataset.beforeLine === '9' && item?.dataset.speaker === 'onyx' && item?.dataset.voice === 'true'
      && txt('[data-offstage-item-label]', item).includes('10行目') && txt('[data-offstage-item-label]', item).includes('オニキス'),
      JSON.stringify({count: rw.dataset.count, line: item?.dataset.line, before: item?.dataset.beforeLine, speaker: item?.dataset.speaker, label: txt('[data-offstage-item-label]', item)}));
    ok('restore confirm requires explicit opt-in', t.querySelector('[data-trash-restore]')?.disabled === true);
    await click(rw.querySelector('[data-offstage-optin]'), 'restore opt in');
    ok('restore opt-in enables confirm', t.querySelector('[data-trash-restore]')?.disabled === false);
    const preClick = {dirty: panel()?.dataset.dirty, restoreDisabled: t.querySelector('[data-trash-restore]')?.disabled};
    await click(t.querySelector('[data-trash-restore]'), 'restore at custom slot');
    await sleep(500);
    const postClick = {dirty: panel()?.dataset.dirty, guard: !!t.querySelector('[data-trash-guard]'), error: txt('[data-trash-error]', t), restoreExists: !!t.querySelector('[data-trash-restore]'), pending: txt('[data-trash-guard]', t)};
    await waitFor(() => !trashDialog() || !!trashDialog()?.querySelector('[data-trash-error]') || !!trashDialog()?.querySelector('[data-trash-guard]'), 'trash closes after restore or shows an error', 15000);
    if (trashDialog()) {
      failed.push('restore failed: ' + txt('[data-trash-error]', trashDialog()) + ' pre=' + JSON.stringify(preClick) + ' post=' + JSON.stringify(postClick));
      return {failed, notes};
    }
    const after = await waitFor(async () => { const s = await dbScript(id); return s.lines.length === 14 ? s : null; }, 'restore persisted', 15000);
    ok('custom restore saved line 10 onyx with audio', after.lines[9].speaker === 'onyx' && Array.isArray(after.lines[9].audioParts) && after.lines[9].audioParts.length === 1, JSON.stringify({speaker: after.lines[9].speaker}));
    notes.push('desktop custom restore warning + backup note verified');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

async function checkModalLifecycle(openSel, dialogSel, label, closeSel, ok) {
  const trigger = panel()?.querySelector(openSel);
  if (!trigger) throw Error('trigger missing: ' + label);
  trigger.focus();
  await click(trigger, 'open ' + label);
  const d = await waitFor(() => panel()?.querySelector(dialogSel), label + ' dialog opens');
  await sleep(120);
  ok(`${label}: initial focus is inside modal`, d.contains(document.activeElement), String(document.activeElement?.outerHTML?.slice(0, 100)));
  ok(`${label}: background shell is inert`, shell()?.inert === true, String(shell()?.inert));
  const items = [...d.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled),textarea:not(:disabled)')]
    .filter(el => el.getClientRects().length > 0);
  const first = items[0];
  const last = items[items.length - 1];
  last.focus();
  tabKey(false);
  await sleep(30);
  ok(`${label}: Tab from last stays in modal (wraps)`, d.contains(document.activeElement), String(document.activeElement?.textContent ?? document.activeElement?.tagName));
  first.focus();
  tabKey(true);
  await sleep(30);
  ok(`${label}: Shift+Tab from first stays in modal (wraps)`, d.contains(document.activeElement), String(document.activeElement?.textContent ?? document.activeElement?.tagName));
  const play = document.querySelector('.byobu-chat-scroll button[aria-label*="再生"]');
  if (play) {
    play.focus();
    ok(`${label}: background play button cannot take focus`, d.contains(document.activeElement), String(document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName));
  }
  escape();
  await waitFor(() => !panel()?.querySelector(dialogSel), label + ' closes', 8000);
  await sleep(120);
  ok(`${label}: focus restored to trigger`, document.activeElement === trigger || trigger.contains(document.activeElement), String(document.activeElement?.outerHTML?.slice(0, 120)));
  ok(`${label}: background inert released`, shell()?.inert === false);
}

export async function desktopModalCycle(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated stage288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    await importFixture(fixtureUrl);
    await openEditor();
    await selectLine(6);
    await checkModalLifecycle('[data-move-open]', '[data-move-dialog]', 'move', '', ok);
    await checkModalLifecycle('[data-delete-open]', '[data-structure-dialog]:not([data-move-dialog])', 'delete', '', ok);
    await checkModalLifecycle('[data-duplicate-open]', '[data-dup-dialog]', 'duplicate', '', ok);
    await checkModalLifecycle('[data-speaker-change-open]', '[data-speaker-dialog]', 'speaker', '', ok);
    await checkModalLifecycle('[data-line-trash-open]', '[data-line-trash-dialog]', 'trash', '', ok);
    // Unsaved 3-choice confirm dialog (dirty text draft then request close).
    const ta = panel().querySelector('textarea[aria-label="本文"]');
    setControl(ta, ta.value + '（下書き）');
    await sleep(160);
    ok('draft marks editor dirty for confirm test', panel()?.dataset.dirty === 'true');
    const closeBtn = panel().querySelector('header button[aria-label="台本編集を閉じる"]');
    closeBtn.focus();
    await click(closeBtn, 'close dirty editor');
    const c = await waitFor(() => confirmDialog(), 'unsaved confirm dialog');
    await sleep(120);
    ok('confirm: initial focus is cancel inside modal', c.contains(document.activeElement) && document.activeElement?.hasAttribute('data-confirm-cancel'));
    ok('confirm: background shell is inert', shell()?.inert === true);
    const cItems = [...c.querySelectorAll('button:not(:disabled)')].filter(el => el.getClientRects().length > 0);
    cItems[cItems.length - 1].focus();
    tabKey(false);
    await sleep(30);
    ok('confirm: Tab from last wraps inside', c.contains(document.activeElement));
    cItems[0].focus();
    tabKey(true);
    await sleep(30);
    ok('confirm: Shift+Tab from first wraps inside', c.contains(document.activeElement));
    escape();
    await waitFor(() => !confirmDialog(), 'unsaved confirm closes', 8000);
    await sleep(120);
    ok('confirm: focus restored to close trigger and editor stays open', document.activeElement === closeBtn && panel()?.open === true);
    ok('confirm: background inert released', shell()?.inert === false);
    notes.push('desktop modal Tab/Shift+Tab/inert/focus lifecycle verified for all script child dialogs');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function desktopTrashNested(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated stage288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    await openEditor();
    await selectLine(9);
    await click(panel().querySelector('[data-delete-open]'), 'open delete');
    const d = await waitFor(() => structureDialog(), 'delete dialog');
    resolveDropAll(d);
    await sleep(140);
    const w = await waitFor(() => d.querySelector('[data-offstage-warning]'), 'delete warning');
    await click(w.querySelector('[data-offstage-optin]'), 'opt in delete');
    await click(d.querySelector('[data-structure-confirm]'), 'confirm delete');
    await waitFor(() => !structureDialog(), 'delete closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 13, 'delete persisted', 15000);

    await click(panel().querySelector('[data-line-trash-open]'), 'open trash');
    const t = await waitFor(() => trashDialog(), 'trash dialog');
    await waitFor(() => t.dataset.loading === 'false' && !!t.querySelector('[data-trash-item]'), 'trash item', 15000);
    await sleep(120);
    const purgeBtn = t.querySelector('[data-trash-purge]');
    purgeBtn.focus();
    await click(purgeBtn, 'open nested purge');
    const p = await waitFor(() => purgeDialog(), 'nested purge dialog');
    await sleep(120);
    ok('nested purge opens above trash with both present', !!purgeDialog() && !!trashDialog());
    ok('nested purge traps initial focus inside itself', p.contains(document.activeElement), String(document.activeElement?.tagName));
    ok('nested purge keeps shell inert and marks parent trash inert', shell()?.inert === true && trashDialog()?.inert === true, JSON.stringify({shell: shell()?.inert, trash: trashDialog()?.inert}));
    const pItems = [...p.querySelectorAll('button:not(:disabled)')].filter(el => el.getClientRects().length > 0);
    pItems[pItems.length - 1].focus();
    tabKey(false);
    await sleep(30);
    ok('nested purge Tab wraps inside purge only', p.contains(document.activeElement));
    escape();
    await waitFor(() => !purgeDialog(), 'Esc closes nested purge first', 8000);
    await sleep(140);
    ok('Esc closed only nested purge; trash stays open', !!trashDialog() && !purgeDialog());
    ok('focus restored to purge trigger inside trash', document.activeElement === purgeBtn, String(document.activeElement?.textContent));
    ok('parent trash is no longer inert and shell remains inert', trashDialog()?.inert === false && shell()?.inert === true);
    escape();
    await waitFor(() => !trashDialog(), 'second Esc closes trash', 8000);
    await sleep(140);
    ok('second Esc closes trash only; editor and shell active again', panel()?.open === true && shell()?.inert === false);
    ok('focus restored to trash open button', document.activeElement === panel()?.querySelector('[data-line-trash-open]'));
    notes.push('nested purge Esc order and focus restoration verified');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function mobileLayout(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated stage288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    await importFixture(fixtureUrl);
    await openEditor();
    await selectLine(9);
    for (const [label, openSel, dialogSel] of [
      ['move', '[data-move-open]', '[data-move-dialog]'],
      ['delete', '[data-delete-open]', '[data-structure-dialog]:not([data-move-dialog])'],
      ['trash', '[data-line-trash-open]', '[data-line-trash-dialog]'],
    ]) {
      await click(panel().querySelector(openSel), 'open mobile ' + label);
      const d = await waitFor(() => panel().querySelector(dialogSel), label + ' dialog mobile');
      await sleep(150);
      const inner = d.querySelector(':scope > div');
      const rect = inner?.getBoundingClientRect();
      const h = header()?.getBoundingClientRect();
      ok(`${innerWidth}x${innerHeight} ${label}: heading sits below app header`, !!rect && !!h && rect.top >= h.bottom - 1, JSON.stringify({innerTop: rect?.top, headerBottom: h?.bottom}));
      ok(`${innerWidth}x${innerHeight} ${label}: dialog stays inside viewport`, !!rect && rect.left >= -1 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1, JSON.stringify(rect));
      ok(`${innerWidth}x${innerHeight} ${label}: no horizontal overflow`, d.scrollWidth <= d.clientWidth + 1 && inner.scrollWidth <= inner.clientWidth + 1, JSON.stringify({sw: d.scrollWidth, cw: d.clientWidth}));
      const topEl = rect ? document.elementFromPoint(Math.max(8, rect.left + 12), Math.max(8, rect.top + 12)) : null;
      ok(`${innerWidth}x${innerHeight} ${label}: modal header is topmost (not covered)`, !!topEl && (inner.contains(topEl) || d.contains(topEl)), topEl?.className || topEl?.tagName);
      ok(`${innerWidth}x${innerHeight} ${label}: editor stacking is above app header`, Number(getComputedStyle(panel()).zIndex) > Number(getComputedStyle(document.querySelector('.work-header')).zIndex), JSON.stringify({editor: getComputedStyle(panel()).zIndex, header: getComputedStyle(document.querySelector('.work-header')).zIndex}));
      if (label === 'move') {
        setControl(d.querySelector('[data-move-target]'), '13');
        await sleep(180);
        const mw = await waitFor(() => d.querySelector('[data-offstage-warning]'), 'mobile move offstage warning');
        const mwi = d.querySelector(':scope > div');
        const mrect = mwi?.getBoundingClientRect();
        const mh = header()?.getBoundingClientRect();
        const optin = mw.querySelector('[data-offstage-optin]');
        const mwItem = mw.querySelector('[data-offstage-item]');
        ok(`${innerWidth}x${innerHeight} move warning names new line 12 from old 13 cuilu with voice`, mw.dataset.count === '1' && mwItem?.dataset.line === '12' && mwItem?.dataset.beforeLine === '13' && mwItem?.dataset.speaker === 'cuilu' && mwItem?.dataset.voice === 'true' && txt('[data-offstage-heading]', mw).includes('1件'),
          JSON.stringify({count: mw.dataset.count, line: mwItem?.dataset.line, before: mwItem?.dataset.beforeLine, speaker: mwItem?.dataset.speaker}));
        ok(`${innerWidth}x${innerHeight} move warning: dialog remains below header and inside viewport`, !!mrect && !!mh && mrect.top >= mh.bottom - 1 && mrect.left >= -1 && mrect.right <= innerWidth + 1 && mrect.bottom <= innerHeight + 1, JSON.stringify({innerTop: mrect?.top, headerBottom: mh?.bottom, innerBottom: mrect?.bottom}));
        ok(`${innerWidth}x${innerHeight} move warning: no horizontal overflow and opt-in is touch sized`, d.scrollWidth <= d.clientWidth + 1 && mwi.scrollWidth <= mwi.clientWidth + 1 && !!optin && optin.closest('label')?.getBoundingClientRect().height >= 44, JSON.stringify({sw: d.scrollWidth, cw: d.clientWidth, optinH: optin?.closest('label')?.getBoundingClientRect().height}));
        ok(`${innerWidth}x${innerHeight} move warning: confirm disabled until opt-in`, d.querySelector('[data-move-confirm]')?.disabled === true);
        await click(optin, 'mobile opt in');
        ok(`${innerWidth}x${innerHeight} move warning: opt-in enables confirm`, d.querySelector('[data-move-confirm]')?.disabled === false);
      }
      escape();
      await waitFor(() => !panel().querySelector(dialogSel), label + ' mobile closes', 8000);
      await sleep(100);
    }
    notes.push(`mobile layout verified at ${innerWidth}x${innerHeight}`);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

/* ---------- real keyboard runner hooks (driven by CDP Input.dispatchKeyEvent) ---------- */
export async function keyboardSetup(fixtureUrl) {
  await resetApp();
  await importFixture(fixtureUrl);
  await openEditor();
  await selectLine(9);
  const trigger = panel().querySelector('[data-move-open]');
  trigger.focus();
  trigger.click();
  await waitFor(() => moveDialog(), 'keyboard move dialog');
  await sleep(160);
  return true;
}
export function keyboardSnapshot() {
  const m = moveDialog();
  const active = document.activeElement;
  return {
    modalOpen: !!m,
    activeInside: !!m && !!active && m.contains(active),
    activeTag: active?.tagName ?? '',
    activeAttr: active ? [...active.attributes].map(a => `${a.name}=${a.value}`).join(' ') : '',
    activeText: (active?.textContent ?? '').trim().slice(0, 40),
    shellInert: shell()?.inert === true,
    castTurn: useViewerStore.getState().castTurn ?? null,
    focusRestoredToMove: active === panel()?.querySelector('[data-move-open]'),
    editorOpen: !!panel()?.open,
  };
}
export function keyboardFocusSelect() {
  const m = moveDialog();
  const up = m?.querySelector('[data-move-up]');
  up?.focus();
  return !!up && document.activeElement === up;
}
export function keyboardTryBackgroundPlay() {
  const play = document.querySelector('.byobu-chat-scroll button[aria-label*="再生"]');
  if (!play) return {attempted: false, activeInside: !!moveDialog()?.contains(document.activeElement)};
  play.focus();
  return {
    attempted: true,
    activeInside: !!moveDialog()?.contains(document.activeElement),
    activeLabel: document.activeElement?.getAttribute('aria-label') ?? '',
  };
}

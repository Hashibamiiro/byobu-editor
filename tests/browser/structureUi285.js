// Isolated real-backend browser checks for 台本 行追加/行削除 (structureUi285, localhost:4184).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {availableSpeakers} from '/src/core/structurePlan.ts';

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
const structureDialog = (p = panel()) => p?.querySelector('[data-structure-dialog]');
const txt = (sel, root = document) => (root.querySelector(sel)?.textContent ?? '').trim();
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const dbLine = async (id, i) => (await dbScript(id)).lines[i];
function setTextarea(el, value) {
  if (!el) throw Error('textarea missing');
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(45);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));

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
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 15000);
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], 'bell-278f-qa.charx', {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 30000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 15000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 15000);
  await sleep(250);
  return active;
}

async function openEditor() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  const p = await waitFor(() => panel(), 'script panel opens');
  await sleep(140);
  return p;
}

async function addBook(id) {
  await db.transaction('rw', db.cartridges, async () => {
    const row = await db.cartridges.get(id);
    row.card.data.extensions.byobu.book = {
      base: {},
      scenes: {6: {changes: {actors: {onyx: {x: 20}}}}},
      lines: {6: {changes: {actors: {onyx: {x: 30}}}}},
    };
    await db.cartridges.put(row);
  });
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(() => useViewerStore.getState().activeCartridge?.card.data.extensions.byobu.book?.lines?.[6], 'cartridge reloaded with book');
  await sleep(220);
}

function impactChoices(d) {
  const out = {};
  for (const item of d.querySelectorAll('[data-impact]')) {
    const next = item.querySelector('[data-impact-next]');
    const drop = item.querySelector('[data-impact-drop]');
    out[item.dataset.impact] = next?.checked ? 'next' : drop?.checked ? 'drop' : undefined;
  }
  return out;
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated structureUi285 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    await addBook(id);
    const script0 = await dbScript(id);
    const lines0 = structuredClone(script0.lines);
    const cast = script0.cast;
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);

    let p = await openEditor();
    const insertOpen = () => panel()?.querySelector('[data-insert-open]');
    const deleteOpen = () => panel()?.querySelector('[data-delete-open]');
    const su = () => panel()?.querySelector('[data-structure-undo]');
    const sr = () => panel()?.querySelector('[data-structure-redo]');

    // ---------- controls are present and separate from text history ----------
    ok('footer offers insert and delete', !!insertOpen() && insertOpen().textContent.includes('追加') && !!deleteOpen() && deleteOpen().textContent.includes('削除'));
    ok('text and structure histories are separate controls', !!p.querySelector('[data-undo]') && !!su() && !!sr());
    ok('structure undo distinct label', su().textContent.includes('構造') && su().textContent.includes('元に戻す'), su()?.textContent);
    ok('structure redo distinct label', sr().textContent.includes('構造') && sr().textContent.includes('やり直す'), sr()?.textContent);
    ok('structure history starts empty', su().disabled === true && sr().disabled === true);
    ok('text history starts empty', p.querySelector('[data-undo]').disabled === true && p.querySelector('[data-redo]').disabled === true);
    ok('scope note no longer claims text-only editing', !txt('[data-scope-note]', p).includes('行の追加は「行を複製」から') && txt('[data-scope-note]', p).includes('本文のみ'));
    ok('editor still opens on clean line', p.dataset.line === '0' && p.dataset.lines === '14');

    // ---------- insert defaults, only availableSpeakers, preview, cancel/Escape ----------
    lineSpan(1).click();
    await sleep(70);
    await click(insertOpen(), 'open insert line 2');
    let d = await waitFor(() => structureDialog(), 'insert dialog');
    ok('insert dialog is modal alertdialog', d.getAttribute('role') === 'alertdialog' && d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '行を追加');
    ok('insert dialog kind/stage', d.dataset.kind === 'insert' && d.dataset.stage === 'form');
    ok('insert defaults to after', d.querySelector('[data-insert-after]')?.checked === true && d.querySelector('[data-insert-before]')?.checked === false);
    const expectedAfter = availableSpeakers(script0, 1, false);
    const select = d.querySelector('[data-insert-speaker]');
    const optionValues = [...select.options].map(o => o.value);
    ok('speaker options are exactly availableSpeakers(after)', optionValues.length === expectedAfter.length && optionValues.every(v => expectedAfter.includes(v)), JSON.stringify({optionValues, expectedAfter}));
    ok('speaker options only contain cast ids', optionValues.every(v => Object.hasOwn(cast, v)), JSON.stringify(optionValues));
    const expectedDefault = expectedAfter.includes(lines0[1].speaker) ? lines0[1].speaker : (expectedAfter.includes('narrator') ? 'narrator' : expectedAfter[0]);
    ok('speaker default is same speaker else narrator', select.value === expectedDefault, `${select.value} vs ${expectedDefault}`);
    ok('empty text preview is validated', d.querySelector('[data-structure-preview]') !== null);
    setTextarea(d.querySelector('[data-insert-text]'), '追加する本文');
    await sleep(70);
    ok('insert preview validates with planStructure', d.querySelector('[data-structure-preview]')?.dataset.valid === 'true' && txt('[data-structure-preview-text]', d).includes('14行 → 15行'), txt('[data-structure-preview]', d));
    await click(d.querySelector('[data-structure-cancel]'), 'cancel insert');
    await sleep(60);
    ok('cancel closes insert dialog only', !structureDialog() && panel()?.open === true && (await dbScript(id)).lines.length === 14);

    await click(insertOpen(), 'reopen insert for escape');
    await waitFor(() => structureDialog(), 'insert dialog reopen');
    escape();
    await sleep(60);
    ok('Escape closes insert dialog only', !structureDialog() && panel()?.open === true && !panel()?.querySelector('[role="alertdialog"][aria-label="未保存の変更"]'));
    ok('Escape leaves DB unchanged', (await dbScript(id)).lines.length === 14);

    // ---------- insert before real operation + target selection + reset ----------
    await click(insertOpen(), 'open insert for before');
    d = await waitFor(() => structureDialog(), 'insert dialog before');
    await click(d.querySelector('[data-insert-before]'), 'choose before');
    await sleep(60);
    const expectedBefore = availableSpeakers(script0, 1, true);
    const optionBefore = [...d.querySelector('[data-insert-speaker]').options].map(o => o.value);
    ok('before options follow availableSpeakers(before)', optionBefore.length === expectedBefore.length && optionBefore.every(v => expectedBefore.includes(v)), JSON.stringify({optionBefore, expectedBefore}));
    ok('before keeps same speaker when available', !expectedBefore.includes(lines0[1].speaker) || d.querySelector('[data-insert-speaker]').value === lines0[1].speaker);
    setTextarea(d.querySelector('[data-insert-speaker]'), d.querySelector('[data-insert-speaker]').value);
    setTextarea(d.querySelector('[data-insert-text]'), '前に追加した行');
    await sleep(70);
    ok('before preview valid and positioned', d.querySelector('[data-structure-preview]')?.dataset.valid === 'true' && txt('[data-structure-preview-text]', d).includes('2行目の前'), txt('[data-structure-preview]', d));
    await click(d.querySelector('[data-structure-confirm]'), 'confirm insert');
    await waitFor(() => !structureDialog() || structureDialog()?.querySelector('[data-structure-error]'), 'insert response', 15000);
    if (structureDialog()) throw Error('insert failed: ' + txt('[data-structure-error]', structureDialog()) + ' | dialog=' + structureDialog().textContent.slice(0, 300));
    await waitFor(() => !structureDialog(), 'insert dialog closes after success', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 15, '15 lines persisted', 15000);
    await waitFor(() => panel()?.dataset.line === '1' && panel()?.dataset.lines === '15', 'insert selects target', 5000);
    const script1 = await dbScript(id);
    const added = script1.lines[1];
    ok('insert placed before selected line with chosen speaker', script1.lines.length === 15 && added.speaker === lines0[1].speaker && added.text === '前に追加した行', JSON.stringify(added));
    ok('insert target selected in editor and transcript', panel()?.dataset.line === '1' && useScriptNav.getState().index === 1 && document.querySelector('.byobu-chat-scroll [data-line="1"]')?.dataset.scriptSelected === 'true');
    ok('inserted line has unique lineId', typeof added.lineId === 'string' && added.lineId.length > 0 && new Set(script1.lines.map(l => l.lineId)).size === 15);
    ok('old line moved after inserted row', script1.lines[2].text === lines0[1].text && script1.lines[0].text === lines0[0].text);
    ok('draft state and text history reset after insert', panel()?.dataset.dirty === 'false' && panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-redo]')?.disabled === true);
    ok('structural undo enabled, redo disabled after insert', su().disabled === false && sr().disabled === true);
    ok('insert notice shown', (useViewerStore.getState().notice ?? '').includes('追加'), useViewerStore.getState().notice ?? '');
    ok('sounds remain valid after insert', (script1.sounds ?? []).every(s => s.start >= 1 && s.end >= s.start && s.end <= 15), JSON.stringify(script1.sounds));

    // ---------- text undo remains distinct from structural undo ----------
    const insertedText = added.text;
    setTextarea(ta(), insertedText + '（本文下書き）');
    await sleep(70);
    ok('text draft makes editor dirty', panel()?.dataset.dirty === 'true' && panel()?.querySelector('[data-undo]')?.disabled === false);
    await click(panel()?.querySelector('[data-undo]'), 'text undo');
    await sleep(60);
    ok('text undo restores text without touching structure history', ta().value === insertedText && panel()?.dataset.dirty === 'false' && su().disabled === false && (await dbScript(id)).lines.length === 15, `${ta().value} / ${su()?.disabled}`);

    // ---------- structural undo/redo distinct from text ----------
    await click(su(), 'structural undo');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'structural undo restores 14 lines', 15000);
    await sleep(120);
    const scriptUndone = await dbScript(id);
    ok('structural undo restores original line order', scriptUndone.lines[1].text === lines0[1].text && scriptUndone.lines[1].speaker === lines0[1].speaker && !scriptUndone.lines.some(l => l.text === '前に追加した行'));
    ok('structural undo resets text history and enables redo', panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-redo]')?.disabled === true && su().disabled === true && sr().disabled === false, JSON.stringify({undo: panel()?.querySelector('[data-undo]')?.disabled, redo: panel()?.querySelector('[data-redo]')?.disabled, su: su().disabled, sr: sr().disabled}));
    ok('structural undo clamps selection to target', panel()?.dataset.line === '1' && panel()?.dataset.lines === '14');
    ok('structural undo notice shown', (useViewerStore.getState().notice ?? '').includes('元に戻'), useViewerStore.getState().notice ?? '');

    await click(sr(), 'structural redo');
    await waitFor(async () => (await dbScript(id)).lines.length === 15, 'structural redo restores inserted line', 15000);
    await sleep(100);
    const scriptRedone = await dbScript(id);
    ok('structural redo restores the inserted row', scriptRedone.lines[1].text === '前に追加した行' && panel()?.dataset.line === '1' && panel()?.dataset.lines === '15');
    ok('structural redo disables redo and keeps text history reset', sr().disabled === true && su().disabled === false && panel()?.querySelector('[data-undo]')?.disabled === true);

    // ---------- dirty structural undo guard while insert history exists ----------
    setTextarea(ta(), '前に追加した行（未保存）');
    await sleep(70);
    ok('draft dirty before structural undo guard', panel()?.dataset.dirty === 'true' && su().disabled === false);
    await click(su(), 'structural undo while dirty');
    d = await waitFor(() => structureDialog(), 'dirty undo dialog');
    ok('dirty structural undo requires save first', d.dataset.kind === 'undo' && d.dataset.stage === 'save-needed' && !d.querySelector('[data-insert-text]') && d.textContent.includes('未保存'));
    await click(d.querySelector('[data-structure-cancel]'), 'cancel dirty undo');
    await sleep(60);
    ok('cancel dirty structural undo keeps draft and structure', ta().value === '前に追加した行（未保存）' && panel()?.dataset.dirty === 'true' && (await dbScript(id)).lines.length === 15 && su().disabled === false);
    await click(panel()?.querySelector('[data-undo]'), 'text undo after dirty structural undo');
    await sleep(60);
    ok('text undo restores text before structural undo', panel()?.dataset.dirty === 'false' && ta().value === '前に追加した行');

    await click(su(), 'structural undo back to fixture');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'back to 14 lines for delete checks', 15000);
    await sleep(120);
    ok('undo after redo returns to fixture and clears undo', panel()?.dataset.lines === '14' && sr().disabled === false && su().disabled === true);

    // ---------- dirty guards: insert requires saving text first ----------
    lineSpan(1).click();
    await sleep(60);
    const savedDraft = lines0[1].text + '（保存してから追加）';
    setTextarea(ta(), savedDraft);
    await sleep(70);
    ok('draft dirty before guard', panel()?.dataset.dirty === 'true');
    await click(insertOpen(), 'open insert while dirty');
    d = await waitFor(() => structureDialog(), 'dirty insert dialog');
    ok('dirty insert requires save first', d.dataset.stage === 'save-needed' && !d.querySelector('[data-insert-text]') && d.textContent.includes('未保存') && d.textContent.includes('保存'));
    await click(d.querySelector('[data-structure-cancel]'), 'cancel dirty insert');
    await sleep(60);
    ok('cancel dirty insert keeps draft', !structureDialog() && ta().value === savedDraft && panel()?.dataset.dirty === 'true' && (await dbScript(id)).lines.length === 14);
    await click(insertOpen(), 'open insert dirty again');
    await waitFor(() => structureDialog(), 'dirty insert dialog again');
    escape();
    await sleep(60);
    ok('Escape dirty insert keeps draft', !structureDialog() && ta().value === savedDraft && panel()?.dataset.dirty === 'true');
    await click(insertOpen(), 'open insert dirty third');
    d = await waitFor(() => structureDialog(), 'dirty insert dialog third');
    await click(d.querySelector('[data-structure-save]'), 'save then insert form');
    d = await waitFor(() => structureDialog()?.dataset.stage === 'form' ? structureDialog() : null, 'insert form after save', 15000);
    ok('save before insert persists draft and continues', (await dbLine(id, 1)).text === savedDraft && panel()?.dataset.dirty === 'false' && d.querySelector('[data-insert-text]') !== null);
    await click(d.querySelector('[data-structure-cancel]'), 'cancel insert after save');
    await sleep(60);
    ok('saved draft persisted once, no structure op yet', (await dbScript(id)).lines.length === 14 && su().disabled === true);

    // ---------- delete rich line: explicit anchors incl each sound; no destructive default ----------
    lineSpan(6).click();
    await sleep(70);
    ok('select rich line 7', panel()?.dataset.line === '6' && txt('[data-line-info]', panel()).includes('オニキス'));
    await click(deleteOpen(), 'open delete rich line');
    d = await waitFor(() => structureDialog(), 'delete dialog rich line');
    ok('delete dialog is modal alertdialog', d.getAttribute('role') === 'alertdialog' && d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '行を削除' && d.dataset.kind === 'delete');
    const keys = [...d.querySelectorAll('[data-impact]')].map(el => el.dataset.impact);
    ok('impact list includes cast, cg, scene, direction and each anchored sound', ['cast', 'cg', 'scene', 'direction', 'sound:sound3'].every(k => keys.includes(k)), JSON.stringify(keys));
    ok('unanchored sounds are not listed as impacts', !keys.includes('sound:sound2') && !keys.includes('sound:sound0'), JSON.stringify(keys));
    const initialChoices = impactChoices(d);
    ok('no impact defaults to destructive drop', Object.values(initialChoices).every(v => v !== 'drop'), JSON.stringify(initialChoices));
    // Resolve any conflict explicitly by choosing drop only where next was unavailable.
    for (const item of d.querySelectorAll('[data-impact]')) {
      const next = item.querySelector('[data-impact-next]');
      const drop = item.querySelector('[data-impact-drop]');
      if (!next.checked) {
        ok('conflicting anchor leaves next unchecked and explains', next.disabled === true && !!item.querySelector('[data-impact-conflict]'), item.dataset.impact);
        await click(drop, `explicit drop ${item.dataset.impact}`);
      }
    }
    await sleep(100);
    const deleteChoices = impactChoices(d);
    ok('all delete anchors explicitly chosen', Object.values(deleteChoices).every(v => v === 'next' || v === 'drop'), JSON.stringify(deleteChoices));
    ok('delete preview validates via planStructure', d.querySelector('[data-structure-preview]')?.dataset.valid === 'true' && txt('[data-structure-preview-text]', d).includes('14行 → 13行'), txt('[data-structure-preview]', d));
    const note = txt('[data-structure-delete-note]', d);
    ok('delete note explains session-only undo and device trash', note.includes('セッション') && note.includes('元に戻す') && note.includes('ごみ箱') && note.includes('端末'), note);
    ok('delete note mentions takes/memos to trash and no transfer/export', note.includes('テイク') && note.includes('メモ') && note.includes('ごみ箱') && note.includes('へ移動') && note.includes('一緒には戻りません') && note.includes('.byobu') && note.includes('含まれません'), note);
    ok('delete confirm enabled with explicit choices', d.querySelector('[data-structure-confirm]')?.disabled === false);
    await click(d.querySelector('[data-structure-confirm]'), 'confirm delete rich line');
    await waitFor(() => !structureDialog(), 'delete dialog closes after success', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 13, '13 lines persisted', 15000);
    await waitFor(() => panel()?.dataset.line === '6' && panel()?.dataset.lines === '13', 'delete selects target', 5000);
    const scriptDeleted = await dbScript(id);
    ok('deleted line removed and next line took its place', scriptDeleted.lines.length === 13 && scriptDeleted.lines.every(l => l.text !== lines0[6].text) && scriptDeleted.lines[6].text === lines0[7].text);
    ok('delete resets drafts and text history', panel()?.dataset.dirty === 'false' && panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-redo]')?.disabled === true);
    ok('delete enables structural undo and disables redo', su().disabled === false && sr().disabled === true);
    ok('delete notice mentions session undo', (useViewerStore.getState().notice ?? '').includes('削除') && (useViewerStore.getState().notice ?? '').includes('セッション'), useViewerStore.getState().notice ?? '');
    const newLine6 = scriptDeleted.lines[6];
    ok('cast anchor follows choice', deleteChoices.cast === 'next' ? (newLine6.enter ?? []).includes('onyx') : !(newLine6.enter ?? []).includes('onyx'), JSON.stringify({choice: deleteChoices.cast, enter: newLine6.enter}));
    ok('cg anchor follows choice', deleteChoices.cg === 'next' ? newLine6.art?.asset === 'entrance' : newLine6.art === undefined, JSON.stringify({choice: deleteChoices.cg, art: newLine6.art}));
    ok('scene anchor follows choice', deleteChoices.scene === 'next' ? scriptDeleted.book?.scenes?.[6] !== undefined : scriptDeleted.book?.scenes?.[6] === undefined, JSON.stringify({choice: deleteChoices.scene, scenes: Object.keys(scriptDeleted.book?.scenes ?? {})}));
    ok('direction anchor follows choice', deleteChoices.direction === 'next' ? scriptDeleted.book?.lines?.[6] !== undefined : scriptDeleted.book?.lines?.[6] === undefined, JSON.stringify({choice: deleteChoices.direction, lines: Object.keys(scriptDeleted.book?.lines ?? {})}));
    const sound3 = (scriptDeleted.sounds ?? []).find(s => s.id === 'sound3');
    ok('sound anchor follows choice', deleteChoices['sound:sound3'] === 'next' ? !!sound3 && sound3.start >= 7 && sound3.end <= 13 : !sound3, JSON.stringify({choice: deleteChoices['sound:sound3'], sound3}));
    ok('remaining sounds valid for 13 lines', (scriptDeleted.sounds ?? []).every(s => s.start >= 1 && s.end >= s.start && s.end <= 13), JSON.stringify(scriptDeleted.sounds));

    // ---------- structural undo restores deleted line + anchors; redo reapplies ----------
    await click(su(), 'undo delete');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'undo restores 14 lines', 15000);
    await sleep(140);
    const restored = await dbScript(id);
    const restoredLine = restored.lines[6];
    ok('undo restores deleted line text and anchors', restoredLine.text === lines0[6].text && (restoredLine.enter ?? []).includes('onyx') && restoredLine.art?.asset === 'entrance', JSON.stringify({text: restoredLine.text, enter: restoredLine.enter, art: restoredLine.art?.asset}));
    ok('undo restores scene/direction/sound anchors', restored.book?.scenes?.[6] !== undefined && restored.book?.lines?.[6] !== undefined && (restored.sounds ?? []).some(s => s.id === 'sound3' && s.start === 7 && s.end === 8), JSON.stringify({scenes: Object.keys(restored.book?.scenes ?? {}), lines: Object.keys(restored.book?.lines ?? {}), sound3: (restored.sounds ?? []).find(s => s.id === 'sound3')}));
    ok('undo delete selects restored line and enables redo', panel()?.dataset.line === '6' && panel()?.dataset.lines === '14' && su().disabled === true && sr().disabled === false, JSON.stringify({line: panel()?.dataset.line, lines: panel()?.dataset.lines, su: su().disabled, sr: sr().disabled}));

    await click(sr(), 'redo delete');
    await waitFor(async () => (await dbScript(id)).lines.length === 13, 'redo deletes again', 15000);
    await sleep(120);
    ok('redo reapplies deletion with target selection', panel()?.dataset.line === '6' && panel()?.dataset.lines === '13' && (await dbScript(id)).lines.every(l => l.text !== lines0[6].text));
    await click(su(), 'undo delete again for last-line check');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'restore 14 lines for last line', 15000);
    await sleep(120);

    // ---------- last line conflict: no destructive default; explicit drop enables delete ----------
    lineSpan(13).click();
    await sleep(70);
    await click(deleteOpen(), 'open delete last line');
    d = await waitFor(() => structureDialog(), 'delete last line dialog');
    const lastItem = d.querySelector('[data-impact="sound:sound4"]');
    ok('last line lists each grounded sound anchor', !!lastItem);
    ok('last line transfer is disabled and nothing is preselected', lastItem?.querySelector('[data-impact-next]')?.disabled === true && lastItem?.querySelector('[data-impact-next]')?.checked === false && lastItem?.querySelector('[data-impact-drop]')?.checked === false, JSON.stringify(impactChoices(d)));
    ok('conflict explanation and unselected hint shown', !!lastItem?.querySelector('[data-impact-conflict]') && !!lastItem?.querySelector('[data-impact-unselected]'));
    ok('delete confirm disabled until explicit choice', d.querySelector('[data-structure-confirm]')?.disabled === true && !!d.querySelector('[data-impact-missing]'));
    await click(lastItem.querySelector('[data-impact-drop]'), 'explicit drop last line sound');
    await sleep(80);
    ok('explicit drop resolves conflict and validates preview', lastItem.querySelector('[data-impact-drop]')?.checked === true && d.querySelector('[data-structure-preview]')?.dataset.valid === 'true' && d.querySelector('[data-structure-confirm]')?.disabled === false, txt('[data-structure-preview]', d));
    await click(d.querySelector('[data-structure-cancel]'), 'cancel last line delete');
    await sleep(60);
    ok('last line cancel leaves script intact', !structureDialog() && (await dbScript(id)).lines.length === 14);

    // Replace anchor on line 10 is described explicitly.
    lineSpan(9).click();
    await sleep(70);
    await click(deleteOpen(), 'open delete replace line');
    d = await waitFor(() => structureDialog(), 'delete replace dialog');
    const castItem = d.querySelector('[data-impact="cast"]');
    ok('replace cast marker is listed with both actor names', castItem?.textContent.includes('入れ替え') && castItem.textContent.includes('オニキス') && castItem.textContent.includes('ツイリュ'), castItem?.textContent ?? '');
    ok('replace line has no destructive default', castItem?.querySelector('[data-impact-drop]')?.checked === false);
    escape();
    await sleep(60);
    ok('Escape closes delete dialog only', !structureDialog() && panel()?.open === true && (await dbScript(id)).lines.length === 14);

    notes.push('desktop real-backend flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated structureUi285 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = active.card.data.extensions.byobu.lines;
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    let p = await openEditor();
    const insertOpen = () => panel()?.querySelector('[data-insert-open]');
    const deleteOpen = () => panel()?.querySelector('[data-delete-open]');
    const dupOpen = () => panel()?.querySelector('[data-duplicate-open]');
    for (const [name, btn] of [['insert', insertOpen()], ['delete', deleteOpen()], ['duplicate', dupOpen()]]) {
      const r = btn?.getBoundingClientRect();
      ok(`mobile footer exposes ${name} inside viewport`, !!btn && r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1, JSON.stringify(r));
    }

    lineSpan(1).click();
    await sleep(70);
    await click(insertOpen(), 'mobile open insert');
    let d = await waitFor(() => structureDialog(), 'mobile insert dialog');
    const rect = d.querySelector('div')?.getBoundingClientRect();
    ok('mobile insert dialog fits viewport', rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1, JSON.stringify({l: rect.left, r: rect.right, t: rect.top, b: rect.bottom, w: innerWidth, h: innerHeight}));
    const inner = d.querySelector('div');
    ok('mobile insert dialog has no horizontal overflow', inner.scrollWidth <= inner.clientWidth + 1, `${inner.scrollWidth}/${inner.clientWidth}`);
    const posLabels = [...d.querySelectorAll('.script-structure-choices label')];
    ok('mobile position choices are touch sized', posLabels.length === 2 && posLabels.every(l => l.getBoundingClientRect().height >= 44), JSON.stringify(posLabels.map(l => l.getBoundingClientRect().height)));
    const cancelBtn = d.querySelector('[data-structure-cancel]');
    const confirmBtn = d.querySelector('[data-structure-confirm]');
    for (const [name, b] of [['cancel', cancelBtn], ['confirm', confirmBtn]]) {
      const r = b.getBoundingClientRect();
      ok(`mobile insert ${name} button reachable`, r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1, JSON.stringify(r));
    }
    escape();
    await sleep(60);
    ok('mobile Escape closes insert dialog only', !structureDialog() && panel()?.open === true);

    // Real insert on mobile.
    await click(insertOpen(), 'mobile open insert real');
    d = await waitFor(() => structureDialog(), 'mobile insert dialog real');
    setTextarea(d.querySelector('[data-insert-text]'), '携帯から追加');
    await sleep(70);
    ok('mobile preview valid', d.querySelector('[data-structure-preview]')?.dataset.valid === 'true' && txt('[data-structure-preview-text]', d).includes('14行 → 15行'));
    await click(d.querySelector('[data-structure-confirm]'), 'mobile confirm insert');
    await waitFor(() => !structureDialog() || structureDialog()?.querySelector('[data-structure-error]'), 'mobile insert response', 15000);
    if (structureDialog()) throw Error('mobile insert failed: ' + txt('[data-structure-error]', structureDialog()) + ' | dialog=' + structureDialog().textContent.slice(0, 300));
    await waitFor(() => !structureDialog(), 'mobile insert closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 15, 'mobile insert persisted', 15000);
    await waitFor(() => panel()?.dataset.line === '2' && panel()?.dataset.lines === '15', 'mobile selects inserted line', 5000);
    ok('mobile insert target selected and state reset', panel()?.dataset.dirty === 'false' && ta().value === '携帯から追加' && panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-structure-undo]')?.disabled === false, JSON.stringify({line: panel()?.dataset.line, value: ta().value}));

    // Mobile delete dialog impact touch sizing and conflict behavior on last line.
    await click(panel()?.querySelector('[data-structure-undo]'), 'mobile structural undo');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'mobile undo restores 14', 15000);
    await sleep(120);
    lineSpan(13).click();
    await sleep(70);
    await click(deleteOpen(), 'mobile open delete last');
    d = await waitFor(() => structureDialog(), 'mobile delete dialog');
    const dRect = d.querySelector('div').getBoundingClientRect();
    ok('mobile delete dialog fits viewport', dRect.left >= -1 && dRect.right <= innerWidth + 1 && dRect.top >= -1 && dRect.bottom <= innerHeight + 1, JSON.stringify({l: dRect.left, r: dRect.right, t: dRect.top, b: dRect.bottom}));
    const dInner = d.querySelector('div');
    ok('mobile delete dialog has no horizontal overflow', dInner.scrollWidth <= dInner.clientWidth + 1, `${dInner.scrollWidth}/${dInner.clientWidth}`);
    const impactLabels = [...d.querySelectorAll('.script-impact-choices label')];
    ok('mobile impact choices are touch sized', impactLabels.length > 0 && impactLabels.every(l => l.getBoundingClientRect().height >= 44), JSON.stringify(impactLabels.map(l => l.getBoundingClientRect().height)));
    const lastItem = d.querySelector('[data-impact="sound:sound4"]');
    ok('mobile last-line conflict has no destructive default', lastItem?.querySelector('[data-impact-next]')?.disabled === true && lastItem?.querySelector('[data-impact-drop]')?.checked === false);
    await click(lastItem.querySelector('[data-impact-drop]'), 'mobile explicit drop');
    await sleep(80);
    ok('mobile conflict resolves after explicit choice', lastItem.querySelector('[data-impact-drop]')?.checked === true && d.querySelector('[data-structure-confirm]')?.disabled === false);
    await click(d.querySelector('[data-structure-cancel]'), 'mobile cancel delete');
    await sleep(60);
    ok('mobile cancel delete keeps editor open', !structureDialog() && panel()?.open === true && (await dbScript(id)).lines.length === lines0.length);

    // Mobile dirty guard.
    setTextarea(ta(), lines0[1].text + '（携帯下書き）');
    await sleep(60);
    await click(deleteOpen(), 'mobile open delete dirty');
    d = await waitFor(() => structureDialog(), 'mobile dirty delete dialog');
    ok('mobile dirty delete requires save first', d.dataset.stage === 'save-needed');
    const dirtyRect = d.querySelector('div').getBoundingClientRect();
    ok('mobile save-needed dialog fits viewport', dirtyRect.left >= -1 && dirtyRect.right <= innerWidth + 1 && dirtyRect.top >= -1 && dirtyRect.bottom <= innerHeight + 1);
    await click(d.querySelector('[data-structure-cancel]'), 'mobile cancel dirty delete');
    await sleep(60);
    ok('mobile cancel dirty delete keeps draft', !structureDialog() && ta().value === lines0[1].text + '（携帯下書き）' && panel()?.dataset.dirty === 'true');
    notes.push('mobile flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

// Isolated real-backend browser checks for 台本 行移動 + 削除した行 (moveTrash278g, localhost:4184).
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
const purgeDialog = () => document.querySelector('[data-trash-purge-dialog]');
const structureDialog = () => panel()?.querySelector('[data-structure-dialog]:not([data-move-dialog])');
function setControl(el, value) {
  if (!el) throw Error('control missing');
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', {bubbles: true}));
}
function setChecked(el, checked) {
  if (!el) throw Error('radio missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked').set;
  setter.call(el, !!checked);
  el.dispatchEvent(new Event('change', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(55);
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
  await sleep(160);
  return p;
}

const takeRow = (owner, take, bytes) => ({owner, key: 'take:' + JSON.stringify(take), data: new Uint8Array(bytes).buffer});
const textBuf = value => new TextEncoder().encode(value).buffer;

async function seedLineAudio(owner, line, text) {
  const take = {id: 'tk-line' + line, line, voice: 'rubi', text, seed: 7, seconds: 0.5, createdAt: 100};
  await db.audio.bulkPut([
    takeRow(owner, take, [1, 2, 3, 4]),
    {owner, key: 'choice:' + line, data: textBuf(take.id)},
    {owner, key: 'note:' + take.id, data: textBuf('メモ：' + line)},
  ]);
  // Keep the live TTS line state in sync, as the real generation flow would.
  const snap = ttsClient.snapshotLineState();
  snap.takes.push({...take});
  snap.choices.set(line, take.id);
  snap.notes.set(take.id, 'メモ：' + line);
  snap.saved.add('take:' + JSON.stringify(take));
  snap.saved.add('choice:' + line);
  snap.saved.add('note:' + take.id);
  ttsClient.restoreLineState(snap);
  return take;
}

async function resolveDeleteChoices(d, ok) {
  for (const item of d.querySelectorAll('[data-impact]')) {
    const next = item.querySelector('[data-impact-next]');
    const drop = item.querySelector('[data-impact-drop]');
    if (!next.checked && !drop.checked) {
      await click(drop, `drop ${item.dataset.impact}`);
    } else if (!next.checked) {
      await click(drop, `drop ${item.dataset.impact}`);
    }
  }
  await sleep(90);
  ok('delete choices resolved', [...d.querySelectorAll('[data-impact]')].every(item =>
    item.querySelector('[data-impact-next]')?.checked || item.querySelector('[data-impact-drop]')?.checked));
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated moveTrash278g origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const script0 = await dbScript(id);
    const lines0 = structuredClone(script0.lines);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    const moveOpen = () => panel()?.querySelector('[data-move-open]');
    const trashOpen = () => panel()?.querySelector('[data-line-trash-open]');
    const su = () => panel()?.querySelector('[data-structure-undo]');
    const sr = () => panel()?.querySelector('[data-structure-redo]');
    const lineText = async i => (await dbScript(id)).lines[i]?.text;

    let p = await openEditor();
    ok('footer offers move and deleted-lines buttons', !!moveOpen() && moveOpen().textContent.includes('移動') && !!trashOpen() && trashOpen().textContent.includes('削除した行'));
    ok('structure history starts empty', su().disabled === true && sr().disabled === true);

    // ---------- trash opens empty, lazily, closes independently ----------
    await click(trashOpen(), 'open empty trash');
    let t = await waitFor(() => trashDialog(), 'trash dialog');
    ok('trash dialog is modal alertdialog', t.getAttribute('role') === 'alertdialog' && t.getAttribute('aria-modal') === 'true' && t.getAttribute('aria-label') === '削除した行');
    await waitFor(() => trashDialog()?.dataset.loading === 'false', 'trash loaded', 8000);
    ok('empty trash explains where deleted lines go', !!t.querySelector('[data-trash-empty]') && txt('[data-trash-empty]', t).includes('削除した行はありません') && txt('[data-trash-empty]', t).includes('ごみ箱'));
    ok('trash lists nothing before any delete', (await db.lineTrash.where('owner').equals(id).count()) === 0);
    escape();
    await sleep(70);
    ok('Escape closes trash dialog only', !trashDialog() && panel()?.open === true);

    // ---------- move dialog: default down one, rich impact preview ----------
    lineSpan(5).click();
    await sleep(70);
    await click(moveOpen(), 'open move line 6');
    let m = await waitFor(() => moveDialog(), 'move dialog');
    ok('move dialog is modal alertdialog with kind move', m.getAttribute('role') === 'alertdialog' && m.getAttribute('aria-modal') === 'true' && m.getAttribute('aria-label') === '行を移動' && m.dataset.kind === 'move' && m.dataset.stage === 'form');
    ok('move defaults to one line down', m.querySelector('[data-move-after]')?.checked === true && m.querySelector('[data-move-target]')?.value === '6');
    ok('move preview validates with planStructure', m.querySelector('[data-move-preview]')?.dataset.valid === 'true' && m.querySelector('[data-move-preview]')?.dataset.to === '6', JSON.stringify({valid: m.querySelector('[data-move-preview]')?.dataset.valid, to: m.querySelector('[data-move-preview]')?.dataset.to, text: txt('[data-move-preview]', m)}));
    ok('move preview text names destination and same line count', txt('[data-move-preview-text]', m).includes('7行目へ移動') && txt('[data-move-preview-text]', m).includes('14行のまま'), txt('[data-move-preview-text]', m));
    const impactTexts = [...m.querySelectorAll('[data-move-impact-item]')].map(el => el.textContent);
    ok('move impact lists CG, both sound spans and entrance timing', impactTexts.length === 4 && impactTexts.some(s => s.includes('CG「entrance」')) && impactTexts.some(s => s.includes('sound2')) && impactTexts.some(s => s.includes('sound3')) && impactTexts.some(s => s.includes('登場: onyx')), JSON.stringify(impactTexts));
    ok('move confirm enabled for valid destination', m.querySelector('[data-move-confirm]')?.disabled === false);

    // ---------- quick up/down, same-position invalid, planner-invalid ----------
    escape();
    await sleep(70);
    ok('Escape closes move dialog only', !moveDialog() && panel()?.open === true);
    lineSpan(2).click();
    await sleep(70);
    await click(moveOpen(), 'open move line 3');
    m = await waitFor(() => moveDialog(), 'move dialog line 3');
    ok('move line 3 default down is valid', m.querySelector('[data-move-preview]')?.dataset.to === '3' && m.querySelector('[data-move-preview]')?.dataset.valid === 'true' && !!m.querySelector('[data-move-no-impact]'), txt('[data-move-preview]', m));
    await click(m.querySelector('[data-move-up]'), 'quick up');
    await sleep(80);
    ok('quick up moves preview one line up', m.querySelector('[data-move-preview]')?.dataset.to === '1' && m.querySelector('[data-move-preview]')?.dataset.valid === 'true', txt('[data-move-preview]', m));
    await click(m.querySelector('[data-move-down]'), 'quick down');
    await sleep(80);
    ok('quick down returns preview one line down', m.querySelector('[data-move-preview]')?.dataset.to === '3' && m.querySelector('[data-move-preview]')?.dataset.valid === 'true');

    setControl(m.querySelector('[data-move-target]'), '2');
    await sleep(80);
    ok('self target is marked in options', [...m.querySelector('[data-move-target]').options].some(o => o.value === '2' && o.textContent.includes('現在の行')));
    ok('same position is invalid and disables confirm', m.querySelector('[data-move-preview]')?.dataset.valid === 'false' && !!m.querySelector('[data-move-error]') && txt('[data-move-error]', m).includes('同じ位置') && m.querySelector('[data-move-confirm]')?.disabled === true, txt('[data-move-preview]', m));
    escape();
    await sleep(60);

    // Planner-rejected move: line 2 before line 1 breaks the CG span.
    lineSpan(1).click();
    await sleep(70);
    await click(moveOpen(), 'open move line 2');
    m = await waitFor(() => moveDialog(), 'move dialog line 2');
    setControl(m.querySelector('[data-move-target]'), '0');
    await sleep(60);
    await click(m.querySelector('[data-move-before]'), 'choose before line 1');
    await sleep(90);
    ok('planner-invalid destination shows error and disables confirm', m.querySelector('[data-move-preview]')?.dataset.valid === 'false' && txt('[data-move-error]', m).includes('CG表示範囲') && m.querySelector('[data-move-confirm]')?.disabled === true, txt('[data-move-preview]', m));
    escape();
    await sleep(60);

    // Boundary buttons.
    lineSpan(0).click();
    await sleep(70);
    await click(moveOpen(), 'open move first line');
    m = await waitFor(() => moveDialog(), 'move dialog first line');
    ok('first line cannot move up', m.querySelector('[data-move-up]')?.disabled === true && m.querySelector('[data-move-down]')?.disabled === false && txt('[data-move-boundary]', m).includes('先頭'));
    escape();
    await sleep(60);
    lineSpan(13).click();
    await sleep(70);
    await click(moveOpen(), 'open move last line');
    m = await waitFor(() => moveDialog(), 'move dialog last line');
    ok('last line cannot move down but can move up', m.querySelector('[data-move-down]')?.disabled === true && m.querySelector('[data-move-up]')?.disabled === false && txt('[data-move-boundary]', m).includes('最後'));
    escape();
    await sleep(60);

    // ---------- real move + structural undo/redo ----------
    lineSpan(5).click();
    await sleep(70);
    await click(moveOpen(), 'open move real');
    m = await waitFor(() => moveDialog(), 'move dialog real');
    await click(m.querySelector('[data-move-confirm]'), 'confirm move');
    await waitFor(() => !moveDialog() || moveDialog()?.querySelector('[data-move-error]'), 'move response', 15000);
    if (moveDialog()) throw Error('move failed: ' + txt('[data-move-error]', moveDialog()));
    await waitFor(() => !moveDialog(), 'move dialog closes', 15000);
    await waitFor(async () => (await lineText(6)) === lines0[5].text, 'move persisted', 15000);
    await sleep(100);
    const movedScript = await dbScript(id);
    ok('move reorders the line to final index', movedScript.lines.length === 14 && movedScript.lines[6].text === lines0[5].text && movedScript.lines[5].text === lines0[6].text && movedScript.lines[6].speaker === lines0[5].speaker);
    ok('move selects the new position and resets drafts', panel()?.dataset.line === '6' && panel()?.dataset.lines === '14' && panel()?.dataset.dirty === 'false' && panel()?.querySelector('[data-undo]')?.disabled === true);
    ok('move notice and structure history state', (useViewerStore.getState().notice ?? '').includes('移動') && su().disabled === false && sr().disabled === true, useViewerStore.getState().notice ?? '');
    ok('sounds and CG remain valid after move', (movedScript.sounds ?? []).every(s => s.start >= 1 && s.end >= s.start && s.end <= 14), JSON.stringify(movedScript.sounds));

    await click(su(), 'undo move');
    await waitFor(async () => (await lineText(5)) === lines0[5].text && (await lineText(6)) === lines0[6].text, 'undo restores order', 15000);
    await sleep(120);
    ok('undo restores original line order and target', panel()?.dataset.line === '5' && (useViewerStore.getState().notice ?? '').includes('元に戻'));
    await click(sr(), 'redo move');
    await waitFor(async () => (await lineText(6)) === lines0[5].text, 'redo reapplies move', 15000);
    await sleep(120);
    ok('redo reapplies move and selects target', panel()?.dataset.line === '6' && (await lineText(6)) === lines0[5].text);
    await click(su(), 'undo move again');
    await waitFor(async () => (await lineText(5)) === lines0[5].text, 'fixture order restored', 15000);
    await sleep(120);

    // ---------- dirty move guard ----------
    lineSpan(2).click();
    await sleep(70);
    const draft2 = lines0[2].text + '（移動前の下書き）';
    setControl(ta(), draft2);
    await sleep(80);
    ok('text draft makes editor dirty', panel()?.dataset.dirty === 'true');
    await click(moveOpen(), 'open move dirty');
    m = await waitFor(() => moveDialog(), 'dirty move dialog');
    ok('dirty move requires saving first', m.dataset.stage === 'save-needed' && !m.querySelector('[data-move-target]') && m.textContent.includes('未保存') && txt('[data-move-error]', m) === '');
    await click(m.querySelector('[data-move-cancel]'), 'cancel dirty move');
    await sleep(70);
    ok('cancel dirty move keeps draft and structure', !moveDialog() && ta().value === draft2 && panel()?.dataset.dirty === 'true' && (await dbScript(id)).lines[2].text === lines0[2].text);
    await click(moveOpen(), 'open move dirty again');
    m = await waitFor(() => moveDialog(), 'dirty move dialog again');
    await click(m.querySelector('[data-move-save]'), 'save then move form');
    m = await waitFor(() => moveDialog()?.dataset.stage === 'form' ? moveDialog() : null, 'move form after save', 15000);
    ok('save before move persists text and continues', (await dbScript(id)).lines[2].text === draft2 && panel()?.dataset.dirty === 'false' && m.querySelector('[data-move-target]') !== null);
    await click(m.querySelector('[data-move-cancel]'), 'cancel move after save');
    await sleep(70);
    ok('saved draft only, structure untouched', (await dbScript(id)).lines.length === 14 && (await dbScript(id)).lines[2].text === draft2);

    // ---------- delete rich line archives line + persisted takes/memos ----------
    const old6 = lines0[6];
    await seedLineAudio(id, 6, old6.text);
    ok('seeded persisted take, choice and memo rows', (await db.audio.where('owner').equals(id).count()) >= 3);
    lineSpan(6).click();
    await sleep(70);
    await click(panel()?.querySelector('[data-delete-open]'), 'open delete rich line');
    let d = await waitFor(() => structureDialog(), 'delete dialog');
    await resolveDeleteChoices(d, ok);
    const note = txt('[data-structure-delete-note]', d);
    ok('delete warning names device trash, takes/memos, session undo, no transfer, no export/backup', note.includes('端末のごみ箱') && note.includes('テイク') && note.includes('メモ') && note.includes('セッション') && note.includes('元に戻す') && note.includes('一緒には戻りません') && note.includes('.byobu') && note.includes('バックアップ') && note.includes('まだ含まれません'), note);
    await click(d.querySelector('[data-structure-confirm]'), 'confirm delete rich line');
    await waitFor(() => !structureDialog() || structureDialog()?.querySelector('[data-structure-error]'), 'delete response', 15000);
    if (structureDialog()) throw Error('delete failed: ' + txt('[data-structure-error]', structureDialog()) + ' | preview=' + txt('[data-structure-preview]', structureDialog()));
    await waitFor(() => !structureDialog(), 'delete closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 13, '13 lines persisted', 15000);
    await sleep(120);
    const trashRows = await db.lineTrash.where('owner').equals(id).toArray();
    ok('deleted line stored in device trash with original index and text', trashRows.length === 1 && trashRows[0].text === old6.text && trashRows[0].index === 6 && trashRows[0].speaker === old6.speaker, JSON.stringify(trashRows.map(r => ({index: r.index, text: r.text, speaker: r.speaker}))));
    ok('trash counts persisted takes and memos', trashRows.length === 1 && trashRows[0].takeCount === 1 && trashRows[0].memoCount === 1, JSON.stringify(trashRows.map(r => ({t: r.takeCount, m: r.memoCount}))));
    const trashAudioRows = trashRows.length ? await db.lineTrashAudio.where('trashId').equals(trashRows[0].id).toArray() : [];
    ok('trash keeps take, choice and memo bytes', trashAudioRows.length === 3 && trashAudioRows.some(r => r.key.startsWith('take:')) && trashAudioRows.some(r => r.key === 'choice:6') && trashAudioRows.some(r => r.key === 'note:tk-line6'), JSON.stringify(trashAudioRows.map(r => r.key)));
    const audioAfterDelete = await db.audio.where('owner').equals(id).toArray();
    ok('deleted line audio removed from live storage', !audioAfterDelete.some(r => r.key === 'choice:6' || r.key === 'note:tk-line6' || (r.key.startsWith('take:') && JSON.parse(r.key.slice(5)).line === 6)), JSON.stringify(audioAfterDelete.map(r => r.key).slice(0, 20)));

    // ---------- trash list, preview, neighbour suggestion, custom slot, restore ----------
    await click(trashOpen(), 'open trash with deleted line');
    t = await waitFor(() => trashDialog(), 'trash dialog with item');
    await waitFor(() => trashDialog()?.dataset.loading === 'false' && trashDialog()?.querySelector('[data-trash-item]'), 'trash list loaded', 8000);
    ok('trash lists the deleted line lazily', (await trashDialog()?.dataset.items) === '1' && !!t.querySelector('[data-trash-list]'));
    ok('trash item identifies speaker and snippet', txt('[data-trash-item]', t).includes('オニキス') && txt('[data-trash-item]', t).includes('百年分のほこり'));
    await waitFor(() => t.querySelector('[data-trash-preview]'), 'trash preview');
    ok('trash preview shows the full deleted text', txt('[data-trash-preview-text]', t) === old6.text, txt('[data-trash-preview-text]', t));
    ok('trash preview shows counts', txt('[data-trash-preview]', t).includes('テイク 1件') && txt('[data-trash-preview]', t).includes('メモ 1件'));
    ok('neighbour suggestion is selected by default', t.querySelector('[data-trash-insert-suggested]')?.checked === true && txt('[data-trash-slot-note]', t).includes('7行目の前'), txt('[data-trash-slot-note]', t));
    ok('restore note denies transferred effects', txt('[data-trash-restore-note]', t).includes('一緒には戻りません') && txt('[data-trash-restore-note]', t).includes('テイク') && txt('[data-trash-restore-note]', t).includes('メモ'));
    ok('trash note says no export/backup', txt('[data-trash-no-export]', t).includes('.byobu') && txt('[data-trash-no-export]', t).includes('バックアップ') && txt('[data-trash-no-export]', t).includes('含まれません'));

    await click(t.querySelector('[data-trash-insert-custom]'), 'choose custom slot');
    await sleep(70);
    const slotSelect = t.querySelector('[data-trash-slot]');
    ok('custom slot offers every insertion slot including head and tail', slotSelect?.options.length === 14 && slotSelect.options[0].value === '0' && slotSelect.options[13].value === '13' && slotSelect.options[13].textContent.includes('末尾'), JSON.stringify([...slotSelect.options].map(o => [o.value, o.textContent])));
    setControl(slotSelect, '2');
    await sleep(80);
    ok('custom slot updates the insertion label', txt('[data-trash-slot-note]', t).includes('3行目の前'), txt('[data-trash-slot-note]', t));
    await click(t.querySelector('[data-trash-restore]'), 'restore at custom slot');
    await waitFor(() => !trashDialog(), 'trash closes after restore', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'restore adds the line back', 15000);
    await sleep(150);
    const restoredScript = await dbScript(id);
    const restoreAt = restoredScript.lines.findIndex(l => l.text === old6.text);
    ok('restored line inserted at the chosen zero-based slot', restoreAt === 2 && restoredScript.lines[2].speaker === old6.speaker, String(restoreAt));
    ok('restored line keeps its own content and identity', restoredScript.lines[2]?.reaction?.ametista === 'annoyed' && Array.isArray(restoredScript.lines[2]?.audioParts) && typeof restoredScript.lines[2]?.lineId === 'string', JSON.stringify(restoredScript.lines[2]));
    ok('effects transferred to the next line are not copied back with the restored line', restoredScript.lines[2]?.enter === undefined && restoredScript.lines[2]?.art === undefined, JSON.stringify(restoredScript.lines[2]));
    ok('restore selects the inserted line and resets drafts', panel()?.dataset.line === '2' && panel()?.dataset.lines === '14' && panel()?.dataset.dirty === 'false' && (useViewerStore.getState().notice ?? '').includes('復元'), JSON.stringify({line: panel()?.dataset.line, notice: useViewerStore.getState().notice}));
    const audioAfterRestore = await db.audio.where('owner').equals(id).toArray();
    ok('restored takes/choice/memo follow the line to its new index', audioAfterRestore.some(r => r.key === 'choice:2') && audioAfterRestore.some(r => r.key === 'note:tk-line6') && audioAfterRestore.some(r => r.key.startsWith('take:') && JSON.parse(r.key.slice(5)).line === 2), JSON.stringify(audioAfterRestore.map(r => r.key).slice(0, 20)));
    ok('restored take bytes are unchanged', audioAfterRestore.some(r => r.key.startsWith('take:') && JSON.parse(r.key.slice(5)).id === 'tk-line6' && new Uint8Array(r.data).join(',') === '1,2,3,4'));
    ok('restore removes the item from trash', (await db.lineTrash.where('owner').equals(id).count()) === 0 && (await db.lineTrashAudio.where('owner').equals(id).count()) === 0);

    // Restoring invalidates the ephemeral structural history, so the restored line cannot be undone into a duplicate.
    ok('restore clears session structure history', su().disabled === true && sr().disabled === true);

    // ---------- dirty restore guard + explicit purge confirmation ----------
    lineSpan(0).click();
    await sleep(70);
    await click(panel()?.querySelector('[data-delete-open]'), 'open delete first line');
    d = await waitFor(() => structureDialog(), 'delete first line dialog');
    await resolveDeleteChoices(d, ok);
    const old0 = (await dbScript(id)).lines[0];
    await click(d.querySelector('[data-structure-confirm]'), 'confirm delete first line');
    await waitFor(() => !structureDialog(), 'delete first line closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 13, '13 lines after second delete', 15000);
    await sleep(120);
    ok('second delete adds another trash item', (await db.lineTrash.where('owner').equals(id).count()) === 1);

    setControl(ta(), '未保存の下書き（復元ガード）');
    await sleep(80);
    await click(trashOpen(), 'open trash while dirty');
    t = await waitFor(() => trashDialog(), 'trash dirty dialog');
    await waitFor(() => trashDialog()?.dataset.loading === 'false' && trashDialog()?.querySelector('[data-trash-item]'), 'trash dirty list loaded', 8000);
    await click(t.querySelector('[data-trash-restore]'), 'restore while dirty');
    await sleep(90);
    ok('dirty restore shows save-first guard instead of restoring', !!t.querySelector('[data-trash-guard]') && txt('[data-trash-guard]', t).includes('未保存') && (await dbScript(id)).lines.length === 13);
    await click(t.querySelector('[data-trash-guard-cancel]'), 'cancel dirty restore guard');
    await sleep(70);
    ok('cancelling guard keeps dialog and draft', !!trashDialog() && ta().value === '未保存の下書き（復元ガード）' && panel()?.dataset.dirty === 'true');
    await click(t.querySelector('[data-trash-close]'), 'close trash dirty');
    await sleep(70);
    await click(panel()?.querySelector('[data-undo]'), 'text undo to clean');
    await sleep(70);
    ok('text undo clears dirty before purge checks', panel()?.dataset.dirty === 'false' && !trashDialog());

    await click(trashOpen(), 'open trash for purge');
    t = await waitFor(() => trashDialog(), 'trash purge dialog');
    await waitFor(() => trashDialog()?.dataset.loading === 'false' && trashDialog()?.querySelector('[data-trash-item]'), 'trash purge list loaded', 8000);
    await click(t.querySelector('[data-trash-purge]'), 'open purge confirmation');
    let pd = await waitFor(() => purgeDialog(), 'purge dialog');
    ok('purge requires explicit confirmation', pd.getAttribute('role') === 'alertdialog' && pd.getAttribute('aria-modal') === 'true' && txt('[data-trash-purge-warning]', pd).includes('完全に削除') && txt('[data-trash-purge-warning]', pd).includes('元に戻せません') && txt('[data-trash-purge-warning]', pd).includes('テイク') && txt('[data-trash-purge-warning]', pd).includes('メモ'), txt('[data-trash-purge-warning]', pd));
    await click(pd.querySelector('[data-trash-purge-cancel]'), 'cancel purge');
    await sleep(80);
    ok('purge cancel keeps the item', !purgeDialog() && (await db.lineTrash.where('owner').equals(id).count()) === 1 && !!t.querySelector('[data-trash-item]'));
    await click(t.querySelector('[data-trash-purge]'), 'open purge again');
    pd = await waitFor(() => purgeDialog(), 'purge dialog again');
    await click(pd.querySelector('[data-trash-purge-confirm]'), 'confirm purge');
    await waitFor(async () => (await db.lineTrash.where('owner').equals(id).count()) === 0, 'trash record purged', 15000);
    await sleep(200);
    ok('purge removes trash audio bytes too', (await db.lineTrashAudio.where('owner').equals(id).count()) === 0);
    ok('purge returns trash list to empty state', !!trashDialog()?.querySelector('[data-trash-empty]') && (useViewerStore.getState().notice ?? '').includes('完全に削除'), JSON.stringify({empty: !!trashDialog()?.querySelector('[data-trash-empty]'), notice: useViewerStore.getState().notice}));
    ok('purged line stays deleted from the script', (await dbScript(id)).lines.every(l => l.text !== old0.text));
    await click(trashDialog()?.querySelector('[data-trash-close]'), 'close trash after purge');
    await sleep(70);

    notes.push('desktop move + trash flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated moveTrash278g origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = structuredClone(active.card.data.extensions.byobu.lines);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    let p = await openEditor();
    const moveOpen = () => panel()?.querySelector('[data-move-open]');
    const trashOpen = () => panel()?.querySelector('[data-line-trash-open]');
    for (const [name, btn] of [['insert', panel()?.querySelector('[data-insert-open]')], ['move', moveOpen()], ['delete', panel()?.querySelector('[data-delete-open]')], ['duplicate', panel()?.querySelector('[data-duplicate-open]')], ['trash', trashOpen()]]) {
      const r = btn?.getBoundingClientRect();
      ok(`mobile footer exposes ${name} inside viewport`, !!btn && r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, JSON.stringify(r));
    }

    // Move dialog on mobile.
    lineSpan(2).click();
    await sleep(80);
    await click(moveOpen(), 'mobile open move');
    let m = await waitFor(() => moveDialog(), 'mobile move dialog');
    const mRect = m.querySelector('div').getBoundingClientRect();
    ok('mobile move dialog fits viewport', mRect.left >= -1 && mRect.right <= innerWidth + 1 && mRect.top >= -1 && mRect.bottom <= innerHeight + 1, JSON.stringify({l: mRect.left, r: mRect.right, t: mRect.top, b: mRect.bottom, w: innerWidth, h: innerHeight}));
    const mInner = m.querySelector('div');
    ok('mobile move dialog has no horizontal overflow', mInner.scrollWidth <= mInner.clientWidth + 1, `${mInner.scrollWidth}/${mInner.clientWidth}`);
    ok('mobile quick move buttons are touch sized', [m.querySelector('[data-move-up]'), m.querySelector('[data-move-down]')].every(b => b.getBoundingClientRect().height >= 44), JSON.stringify([m.querySelector('[data-move-up]').getBoundingClientRect().height, m.querySelector('[data-move-down]').getBoundingClientRect().height]));
    const posLabels = [...m.querySelectorAll('.script-move-positions label')];
    ok('mobile destination choices are touch sized', posLabels.length === 2 && posLabels.every(l => l.getBoundingClientRect().height >= 44), JSON.stringify(posLabels.map(l => l.getBoundingClientRect().height)));
    for (const [name, b] of [['cancel', m.querySelector('[data-move-cancel]')], ['confirm', m.querySelector('[data-move-confirm]')], ['target', m.querySelector('[data-move-target]')]]) {
      const r = b.getBoundingClientRect();
      ok(`mobile move ${name} reachable`, r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, JSON.stringify(r));
    }
    setControl(m.querySelector('[data-move-target]'), '2');
    await sleep(80);
    ok('mobile invalid destination preview is visible and blocks confirm', m.querySelector('[data-move-preview]')?.dataset.valid === 'false' && m.querySelector('[data-move-confirm]')?.disabled === true && !!m.querySelector('[data-move-error]'));
    await click(m.querySelector('[data-move-cancel]'), 'mobile cancel invalid move');
    await sleep(80);

    await click(moveOpen(), 'mobile open move real');
    m = await waitFor(() => moveDialog(), 'mobile move dialog real');
    ok('mobile move preview valid before confirm', m.querySelector('[data-move-preview]')?.dataset.valid === 'true' && m.querySelector('[data-move-preview]')?.dataset.to === '3');
    await click(m.querySelector('[data-move-confirm]'), 'mobile confirm move');
    await waitFor(() => !moveDialog() || moveDialog()?.querySelector('[data-move-error]'), 'mobile move response', 15000);
    if (moveDialog()) throw Error('mobile move failed: ' + txt('[data-move-error]', moveDialog()));
    await waitFor(async () => (await dbScript(id)).lines[3]?.text === lines0[2].text, 'mobile move persisted', 15000);
    await waitFor(() => panel()?.dataset.line === '3' && panel()?.dataset.lines === '14', 'mobile move selects target', 5000);
    ok('mobile move works and resets drafts', panel()?.dataset.dirty === 'false' && ta().value === lines0[2].text && panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-structure-undo]')?.disabled === false);
    await click(panel()?.querySelector('[data-structure-undo]'), 'mobile undo move');
    await waitFor(async () => (await dbScript(id)).lines[2]?.text === lines0[2].text, 'mobile move undone', 15000);
    await sleep(130);

    // Delete a plain line then open trash on mobile.
    lineSpan(3).click();
    await sleep(80);
    await click(panel()?.querySelector('[data-delete-open]'), 'mobile open delete line 4');
    let d = await waitFor(() => structureDialog(), 'mobile delete dialog');
    ok('mobile delete preview valid without impacts', d.querySelector('[data-structure-preview]')?.dataset.valid === 'true' && d.querySelector('[data-structure-confirm]')?.disabled === false);
    await click(d.querySelector('[data-structure-confirm]'), 'mobile confirm delete');
    await waitFor(async () => (await dbScript(id)).lines.length === 13, 'mobile delete persisted', 15000);
    await sleep(150);

    await click(trashOpen(), 'mobile open trash');
    let t = await waitFor(() => trashDialog(), 'mobile trash dialog');
    await waitFor(() => trashDialog()?.dataset.loading === 'false' && trashDialog()?.querySelector('[data-trash-item]'), 'mobile trash loaded', 8000);
    const tRect = t.querySelector('div').getBoundingClientRect();
    ok('mobile trash dialog fits viewport', tRect.left >= -1 && tRect.right <= innerWidth + 1 && tRect.top >= -1 && tRect.bottom <= innerHeight + 1, JSON.stringify({l: tRect.left, r: tRect.right, t: tRect.top, b: tRect.bottom, w: innerWidth, h: innerHeight}));
    const tInner = t.querySelector('div');
    ok('mobile trash dialog has no horizontal overflow', tInner.scrollWidth <= tInner.clientWidth + 1, `${tInner.scrollWidth}/${tInner.clientWidth}`);
    ok('mobile trash item is touch sized', t.querySelector('[data-trash-item]').getBoundingClientRect().height >= 56);
    ok('mobile trash preview and suggested slot shown', !!t.querySelector('[data-trash-preview]') && t.querySelector('[data-trash-insert-suggested]')?.checked === true);
    await click(t.querySelector('[data-trash-insert-custom]'), 'mobile custom slot');
    await sleep(80);
    ok('mobile custom slot select is touch sized', t.querySelector('[data-trash-slot]')?.getBoundingClientRect().height >= 40, String(t.querySelector('[data-trash-slot]')?.getBoundingClientRect().height));
    await click(t.querySelector('[data-trash-insert-suggested]'), 'mobile suggested slot');
    await sleep(80);
    for (const [name, b] of [['restore', t.querySelector('[data-trash-restore]')], ['purge', t.querySelector('[data-trash-purge]')]]) {
      const r = b.getBoundingClientRect();
      ok(`mobile trash ${name} reachable`, r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 && r.height >= 44, JSON.stringify(r));
    }
    await click(t.querySelector('[data-trash-restore]'), 'mobile restore suggested');
    await waitFor(() => !trashDialog(), 'mobile trash closes after restore', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'mobile restore persisted', 15000);
    await sleep(150);
    const restored = await dbScript(id);
    ok('mobile restore returns the line to the neighbour-suggested slot', restored.lines[3].text === lines0[3].text && panel()?.dataset.line === '3' && panel()?.dataset.dirty === 'false', JSON.stringify({at: restored.lines.findIndex(l => l.text === lines0[3].text), line: panel()?.dataset.line}));
    notes.push('mobile move + trash flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

// Isolated real-browser checks for 音声を再採用 selection dialog (readopt288, localhost:4185).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {unzipSync, strFromU8} from '/node_modules/fflate/esm/browser.js';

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
const dbLine = async (id, i) => (await dbScript(id)).lines[i];
const readoptDialog = () => panel()?.querySelector('[data-readopt-dialog]');
const readoptOpen = () => panel()?.querySelector('[data-voice-readopt]');
const readoptOption = (kind, takeId) => [...(readoptDialog()?.querySelectorAll('[data-readopt-option]') ?? [])]
  .find(o => o.dataset.readoptOption === kind && (kind !== 'take' || o.dataset.takeId === takeId));
const textBuf = value => new TextEncoder().encode(value).buffer;
const sortedEntries = map => [...map.entries()].map(([k, v]) => [k, v]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
function makeWav(ms = 80, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  return new Uint8Array(buf);
}
async function hashBytes(data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = 2166136261;
  for (let i = 0; i < b.length; i += 1) { h ^= b[i]; h = Math.imul(h, 16777619); }
  return `${b.length}:${(h >>> 0).toString(16)}`;
}
async function snapshot(id) {
  const [cartridges, audio] = await Promise.all([
    db.cartridges.toArray(), db.audio.where('owner').equals(id).toArray(),
  ]);
  const store = useViewerStore.getState();
  return JSON.stringify({
    card: cartridges.map(c => c.card).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
    audio: await Promise.all(audio.map(async a => `${a.key}|${await hashBytes(a.data)}`)).then(rows => rows.sort()),
    storeCard: store.activeCartridge?.card ?? null,
    storeId: store.activeCartridge?.id ?? null,
  });
}
function setControl(el, value) {
  if (!el) throw Error('control missing');
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLTextAreaElement ? 'input' : 'change', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(55);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);

async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.removeItem('readopt288-id'); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(180);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 15000);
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
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 30000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 15000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 15000);
  await sleep(220);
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

async function selectLine(i) {
  if (!panel()) await openEditor();
  const span = await waitFor(() => lineSpan(i), 'transcript line ' + i);
  span.click();
  await waitFor(() => panel()?.dataset.line === String(i), 'editor line ' + i);
  await sleep(70);
}

async function seedTakes(owner, line, takes) {
  const rows = [];
  for (const take of takes) {
    rows.push({
      owner,
      key: 'take:' + JSON.stringify(take),
      data: makeWav(Math.round((take.seconds || 0.5) * 1000), 8000, 500 + line * 30 + take.seed).buffer,
    });
    rows.push({owner, key: 'note:' + take.id, data: textBuf('メモ：' + take.id)});
  }
  rows.push({owner, key: 'choice:' + line, data: textBuf(takes[0].id)});
  rows.push({owner, key: 'enabled', data: new ArrayBuffer(0)});
  await db.audio.bulkPut(rows);
  await ttsClient.openAudio(owner);
  await sleep(100);
  return takes[0];
}

function addEphemeralTake(line, text, id) {
  const take = {id, line, voice: 'rubi', text, seed: 3, seconds: 0.44, createdAt: 300};
  const snap = ttsClient.snapshotLineState();
  snap.takes.push({...take});
  snap.notes.set(take.id, '一時メモ：' + line);
  snap.temporary.set(take.id, makeWav(100, 8000, 770).buffer.slice(0));
  ttsClient.restoreLineState(snap);
  return take;
}

async function detachViaUi(id, line, draftSuffix) {
  await openEditor();
  await selectLine(line);
  const before = await dbLine(id, line);
  const draft = before.text + draftSuffix;
  setControl(panel()?.querySelector('textarea[aria-label="本文"]'), draft);
  await waitFor(() => panel()?.querySelector('[data-review][data-status="pending"]'), 'pending review line ' + line);
  await click(panel()?.querySelector('[data-voice-detach]'), 'detach decision line ' + line);
  await sleep(70);
  await click(panel()?.querySelector('[data-script-save]'), 'save detach line ' + line);
  await waitFor(() => !panel(), 'panel closes after detach line ' + line, 15000);
  await waitFor(async () => {
    const l = await dbLine(id, line);
    return l.voiceReview?.status === 'detach' && !l.audioParts
      && (Array.isArray(l.detachedAudioParts) || typeof l.voiceReview?.detachedTakeId === 'string');
  }, 'detach persisted line ' + line, 15000);
  await sleep(100);
  return before;
}

function takeFor(line, id, text, seconds, seed) {
  return {id, line, voice: 'rubi', text, seed, seconds, createdAt: 100 + seed};
}

const TAKES = {
  1: [
    takeFor(1, 'tk-readopt-former-1', '以前の読み上げ', 0.61, 7),
    takeFor(1, 'tk-readopt-other-1', '別の読み上げ', 0.32, 9),
  ],
  2: [takeFor(2, 'tk-readopt-saved-2', '二行目の読み', 0.48, 5)],
  3: [takeFor(3, 'tk-readopt-saved-3', '三行目の読み', 0.52, 6)],
  4: [takeFor(4, 'tk-readopt-saved-4', '四行目の読み', 0.40, 4)],
};

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated readopt288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    ok('fixture: 14 lines and expected assets', active.card.data.extensions.byobu.lines.length === 14, String(active.card.data.extensions.byobu.lines.length));

    for (const line of [1, 2, 3, 4]) {
      await seedTakes(id, line, TAKES[line]);
      const chosen = ttsClient.chosen(line);
      ok(`seed line ${line}: persisted take chosen`, chosen?.id === TAKES[line][0].id && ttsClient.saveEnabled === true, JSON.stringify(chosen));
    }
    // Line 5 (index 4) is a take-only line: no embedded audioParts.
    {
      const rec = await db.cartridges.get(id);
      delete rec.card.data.extensions.byobu.lines[4].audioParts;
      await db.cartridges.put(rec);
      await useViewerStore.getState().selectCartridge(id);
      await sleep(180);
      await ttsClient.openAudio(id);
      await sleep(100);
      ok('take-only line setup: embedded parts removed', (await dbLine(id, 4)).audioParts === undefined
        && ttsClient.chosen(4)?.id === TAKES[4][0].id, JSON.stringify({line: await dbLine(id, 4), chosen: ttsClient.chosen(4)}));
    }
    const detachBefore = {};
    for (const line of [1, 2, 3, 4]) {
      if (line === 1) {
        detachBefore[line] = await dbLine(id,line);
        await useViewerStore.getState().changeScriptSpeaker(line, detachBefore[line].speaker === 'saphir' ? 'rubi' : 'saphir', 'detach');
      } else detachBefore[line] = await detachViaUi(id, line, `（再採用${line + 1}）`);
      const stored = await dbLine(id, line);
      const lineRows = await db.audio.where('owner').equals(id).toArray();
      ok(`detach line ${line}: production metadata names former saved take`,
        stored.voiceReview?.status === 'detach' && stored.voiceReview?.detachedTakeId === TAKES[line][0].id,
        JSON.stringify(stored.voiceReview));
      ok(`detach line ${line}: embedded parts moved, choice removed, take and memo preserved`,
        stored.audioParts === undefined
        && JSON.stringify(stored.detachedAudioParts) === JSON.stringify(detachBefore[line].audioParts)
        && !lineRows.some(r => r.key === 'choice:' + line)
        && lineRows.some(r => r.key === 'note:' + TAKES[line][0].id)
        && ttsClient.getDetachedChoice(line) === TAKES[line][0].id,
        JSON.stringify({parts: stored.detachedAudioParts, detached: ttsClient.getDetachedChoice(line)}));
    }
    localStorage.setItem('readopt288-id', id);
    localStorage.setItem('readopt288-before', JSON.stringify(detachBefore));
    notes.push('desktop detach metadata flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

async function exportPublic(work) {
  const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL, origClick = HTMLAnchorElement.prototype.click;
  const origConfirm = window.confirm;
  let captured = null;
  URL.createObjectURL = obj => {
    if (obj instanceof Blob && obj.type === 'application/zip') captured = obj;
    return origCreate.call(URL, obj);
  };
  HTMLAnchorElement.prototype.click = function () { /* no download side effect */ };
  window.confirm = () => true;
  let dialog;
  try {
    let pendingError = '';
    const pending = packAudio(work, () => {});
    pending.catch(e => { pendingError = e?.message ?? String(e); });
    dialog = await waitFor(() => {
      if (pendingError) throw Error('export failed: ' + pendingError);
      return document.querySelector('dialog[aria-label="鑑賞版の収録確認"]');
    }, 'export confirm dialog', 20000);
    const exportBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === '鑑賞版を書き出す');
    if (!exportBtn) throw Error('export button missing');
    exportBtn.click();
    await pending;
    return {ok: true, blob: captured};
  } catch (e) {
    return {ok: false, error: e?.message ?? String(e)};
  } finally {
    URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke; HTMLAnchorElement.prototype.click = origClick;
    window.confirm = origConfirm;
    if (dialog?.isConnected) {
      const cancel = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'キャンセル');
      cancel?.click();
    }
  }
}

export async function exerciseReload(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated readopt288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const ttsFetches = [];
  let realFetch;
  try {
    const id = localStorage.getItem('readopt288-id');
    if (!id) throw Error('missing persisted id after reload');
    const detachBefore = JSON.parse(localStorage.getItem('readopt288-before') || '{}');
    realFetch = window.fetch;
    window.fetch = (...args) => {
      const u = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
      if (u.includes('/v1/audio/speech')) ttsFetches.push(u);
      return realFetch(...args);
    };
    await ttsClient.openAudio('');
    await ttsClient.openAudio(id);
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(id);
    await sleep(180);
    await ttsClient.openAudio(id);
    await sleep(120);
    await waitFor(() => barBtn('台本'), 'viewer bar after reload');

    for (const line of [1, 2, 3, 4]) {
      const stored = await dbLine(id, line);
      ok(`reload line ${line}: detached metadata, parts and saved takes survive`,
        stored.voiceReview?.status === 'detach'
        && stored.voiceReview?.detachedTakeId === TAKES[line][0].id
        && JSON.stringify(stored.detachedAudioParts) === JSON.stringify(detachBefore[line]?.audioParts)
        && stored.audioParts === undefined
        && ttsClient.findTake(TAKES[line][0].id)?.line === line
        && ttsClient.notes.get(TAKES[line][0].id) === 'メモ：' + TAKES[line][0].id
        && ttsClient.getChoiceId(line) === undefined && ttsClient.saveEnabled === true,
        JSON.stringify({review: stored.voiceReview, take: ttsClient.findTake(TAKES[line][0].id), choice: ttsClient.getChoiceId(line)}));
    }

    // ---------- line 2: dialog contents, preview, cancel, Escape, guards ----------
    await openEditor();
    await selectLine(1);
    ok('detached UI exposes 音声を再採用 in Japanese', !!readoptOpen() && readoptOpen().textContent.includes('音声を再採用'));
    const ephemeral = addEphemeralTake(1, '一時テイクの読み', 'eph-readopt-1');
    await click(readoptOpen(), 'open readopt dialog');
    let d = await waitFor(() => readoptDialog(), 'readopt dialog');
    ok('readopt dialog uses .script-confirm and alertdialog semantics',
      d.classList.contains('script-confirm') && d.getAttribute('role') === 'alertdialog'
      && d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '音声を再採用',
      JSON.stringify({cls: d.className, role: d.getAttribute('role'), label: d.getAttribute('aria-label')}));
    ok('focus starts inside readopt dialog', d.contains(document.activeElement), String(document.activeElement?.tagName));

    const opts = [...d.querySelectorAll('[data-readopt-option]')];
    const former = readoptOption('take', TAKES[1][0].id);
    const embedded = readoptOption('embedded');
    const other = readoptOption('take', TAKES[1][1].id);
    const eph = readoptOption('take', ephemeral.id);
    ok('dialog lists explicit former saved take, embedded audio, other saved take and ephemeral take',
      opts.length === 4 && !!former && !!embedded && !!other && !!eph
      && former.dataset.readoptFormer === 'true' && other.dataset.readoptFormer !== 'true' && eph.dataset.readoptFormer !== 'true',
      JSON.stringify(opts.map(o => ({kind: o.dataset.readoptOption, id: o.dataset.takeId, former: o.dataset.readoptFormer}))));
    ok('former option is labelled from persisted metadata, shows its reading and memo',
      (former?.textContent ?? '').includes('以前') && (former?.textContent ?? '').includes(TAKES[1][0].text)
      && (former?.textContent ?? '').includes('メモ：' + TAKES[1][0].id) && (former?.textContent ?? '').includes('0.61'),
      former?.textContent);
    ok('embedded and other take options are labelled for what they are',
      (embedded?.textContent ?? '').includes('同梱') && (other?.textContent ?? '').includes(TAKES[1][1].text)
      && (eph?.textContent ?? '').includes('一時'), JSON.stringify({embedded: embedded?.textContent, other: other?.textContent, eph: eph?.textContent}));
    ok('explicit adoption is disabled until a source is selected', d.querySelector('[data-readopt-confirm]')?.disabled === true);
    ok('parent and sibling modal controls are disabled while readopt dialog is open',
      [readoptOpen(), panel()?.querySelector('[data-insert-open]'), panel()?.querySelector('[data-move-open]'),
       panel()?.querySelector('[data-delete-open]'), panel()?.querySelector('[data-duplicate-open]'),
       panel()?.querySelector('[data-line-trash-open]'), panel()?.querySelector('[data-speaker-change-open]'),
       panel()?.querySelector('[data-script-save]'), panel()?.querySelector('[data-script-cancel]')]
        .every(el => !el || el.disabled === true),
      JSON.stringify([...d.ownerDocument.querySelectorAll('dialog.script-editor > footer button')].map(b => [b.textContent, b.disabled])));

    // Preview must use existing playback only: no TTS request, no data/draft mutation.
    const previewCalls = [];
    const origPlayTake = ttsClient.playTake;
    const origPlayPacked = ttsClient.playPacked;
    ttsClient.playTake = async t => { previewCalls.push({kind: 'take', id: t.id}); };
    ttsClient.playPacked = async (line, keys) => { previewCalls.push({kind: 'embedded', line, keys: [...keys]}); };
    const beforePreview = await snapshot(id);
    await click(former.querySelector('[data-readopt-preview]'), 'preview former');
    await click(embedded.querySelector('[data-readopt-preview]'), 'preview embedded');
    await click(other.querySelector('[data-readopt-preview]'), 'preview other');
    await click(eph.querySelector('[data-readopt-preview]'), 'preview ephemeral');
    await sleep(100);
    ok('preview routes each source to existing take/embedded playback without generation',
      previewCalls.some(c => c.kind === 'take' && c.id === TAKES[1][0].id)
      && previewCalls.some(c => c.kind === 'embedded' && c.line === 1 && JSON.stringify(c.keys) === JSON.stringify(detachBefore[1].audioParts))
      && previewCalls.some(c => c.kind === 'take' && c.id === TAKES[1][1].id)
      && previewCalls.some(c => c.kind === 'take' && c.id === ephemeral.id)
      && ttsFetches.length === 0 && ttsClient.generating === false,
      JSON.stringify({previewCalls, fetches: ttsFetches.length}));
    ok('preview does not change DB, store, choice, selection or dirty state',
      (await snapshot(id)) === beforePreview && d.querySelector('[data-readopt-confirm]')?.disabled === true
      && panel()?.dataset.dirty === 'false', JSON.stringify({dirty: panel()?.dataset.dirty}));

    // Preview failure is reported inline and keeps the dialog open.
    ttsClient.playTake = async () => { throw Error('試聴テストエラー'); };
    await click(former.querySelector('[data-readopt-preview]'), 'preview failure');
    await waitFor(() => txt('[data-readopt-error]', readoptDialog()).includes('試聴テストエラー'), 'preview error shown', 5000);
    ok('preview error stays inside the dialog and leaves selection untouched',
      !!readoptDialog() && txt('[data-readopt-error]', readoptDialog()).includes('試聴テストエラー')
      && readoptDialog().querySelector('[data-readopt-confirm]')?.disabled === true, txt('[data-readopt-error]', readoptDialog()));
    ttsClient.playTake = origPlayTake;
    ttsClient.playPacked = origPlayPacked;

    // Select then cancel leaves everything untouched and returns focus.
    await click(former.querySelector('input[type=radio]'), 'select former');
    await sleep(60);
    ok('selecting a source enables explicit adoption', readoptDialog()?.querySelector('[data-readopt-confirm]')?.disabled === false);
    await click(readoptDialog()?.querySelector('[data-readopt-cancel]'), 'cancel readopt');
    await sleep(90);
    ok('cancel closes only the dialog, keeps draft clean and restores focus to opener',
      !readoptDialog() && panel()?.open === true && panel()?.dataset.dirty === 'false'
      && document.activeElement === readoptOpen() && ttsClient.getChoiceId(1) === undefined,
      JSON.stringify({open: panel()?.open, dirty: panel()?.dataset.dirty, active: document.activeElement === readoptOpen()}));
    ok('cancel leaves DB and tts memory unchanged', (await snapshot(id)) === beforePreview
      && ttsClient.getDetachedChoice(1) === undefined);

    // Escape closes only this child dialog.
    await click(readoptOpen(), 'reopen readopt for Escape');
    d = await waitFor(() => readoptDialog(), 'readopt dialog Escape');
    escape();
    await waitFor(() => !readoptDialog(), 'Escape closes readopt dialog', 5000);
    await sleep(90);
    ok('Escape closes readopt dialog only and leaves editor open/unmodified',
      panel()?.open === true && !readoptDialog() && !panel()?.querySelector('[data-confirm-save]')
      && panel()?.dataset.dirty === 'false', JSON.stringify({open: panel()?.open, dirty: panel()?.dataset.dirty}));

    // ---------- explicit former saved take adoption after reload + error rollback ----------
    const beforeChoice = await dbLine(id, 1);
    await click(readoptOpen(), 'open readopt for adoption');
    d = await waitFor(() => readoptDialog(), 'readopt dialog adoption');
    await click(readoptOption('take', TAKES[1][0].id)?.querySelector('input[type=radio]'), 'select former for adoption');
    await sleep(60);
    await click(d.querySelector('[data-readopt-confirm]'), 'confirm former adoption');
    await sleep(80);
    ok('explicit adoption closes dialog and marks only the draft dirty',
      !readoptDialog() && panel()?.dataset.dirty === 'true'
      && readoptOpen()?.getAttribute('aria-pressed') === 'true'
      && ttsClient.getChoiceId(1) === undefined,
      JSON.stringify({dirty: panel()?.dataset.dirty, pressed: readoptOpen()?.getAttribute('aria-pressed'), choice: ttsClient.getChoiceId(1)}));
    const beforeError = await snapshot(id);
    const realSave = useViewerStore.getState().saveScriptText;
    useViewerStore.setState({saveScriptText: async () => { throw Error('再採用の保存テストエラー'); }});
    await click(panel()?.querySelector('[data-script-save]'), 'save failing readopt');
    await waitFor(() => (panel()?.querySelector('.script-error')?.textContent ?? '').includes('再採用の保存テストエラー'), 'save error shown', 5000);
    ok('failed adoption save stays in editor with Japanese error, line still detached and unchanged',
      !!panel() && panel()?.dataset.dirty === 'true'
      && (await snapshot(id)) === beforeError
      && (await dbLine(id, 1)).voiceReview?.status === 'detach'
      && ttsClient.getChoiceId(1) === undefined && ttsClient.getDetachedChoice(1) === undefined
      && (await db.audio.get([id, 'choice:1'])) === undefined,
      JSON.stringify({error: txt('.script-error', panel()), state: (await dbLine(id, 1)).voiceReview}));
    useViewerStore.setState({saveScriptText: realSave});
    await click(panel()?.querySelector('[data-script-save]'), 'retry save readopt');
    await waitFor(() => !panel(), 'panel closes after readopt save', 15000);
    await waitFor(async () => (await dbLine(id, 1)).voiceReview?.status === 'keep', 'readopt applied', 15000);
    await sleep(140);
    const line1 = await dbLine(id, 1);
    const choice1 = await db.audio.get([id, 'choice:1']);
    const rowsAfter1 = await db.audio.where('owner').equals(id).toArray();
    ok('retry adopts the former saved take across reload, restoring embedded parts and choice',
      line1.voiceReview?.status === 'keep' && line1.voiceReview?.detachedTakeId === undefined
      && JSON.stringify(line1.audioParts) === JSON.stringify(beforeChoice.detachedAudioParts)
      && line1.detachedAudioParts === undefined
      && !!choice1 && new TextDecoder().decode(choice1.data) === TAKES[1][0].id
      && ttsClient.getChoiceId(1) === TAKES[1][0].id && ttsClient.chosen(1)?.id === TAKES[1][0].id
      && ttsClient.notes.get(TAKES[1][0].id) === 'メモ：' + TAKES[1][0].id
      && rowsAfter1.some(r => r.key.startsWith('take:') && r.key.includes(TAKES[1][1].id)),
      JSON.stringify({line: line1, choice: choice1 ? new TextDecoder().decode(choice1.data) : null, chosen: ttsClient.getChoiceId(1)}));
    ok('adoption preview/save performed no TTS generation', ttsFetches.length === 0 && ttsClient.generating === false, JSON.stringify(ttsFetches));

    // ---------- line 3 (index 2): embedded selection restores only embedded, no take adoption ----------
    await openEditor();
    await selectLine(2);
    await click(readoptOpen(), 'open readopt line 3');
    d = await waitFor(() => readoptDialog(), 'readopt dialog line 3');
    const emb2 = readoptOption('embedded');
    ok('dialog line 3 again identifies former saved take from metadata',
      readoptOption('take', TAKES[2][0].id)?.dataset.readoptFormer === 'true', JSON.stringify([...(d.querySelectorAll('[data-readopt-option]') ?? [])].map(o => o.dataset)));
    await click(emb2?.querySelector('input[type=radio]'), 'select embedded line 3');
    await sleep(50);
    await click(d.querySelector('[data-readopt-confirm]'), 'confirm embedded line 3');
    await sleep(60);
    await click(panel()?.querySelector('[data-script-save]'), 'save embedded line 3');
    await waitFor(() => !panel(), 'panel closes after embedded save', 15000);
    await waitFor(async () => (await dbLine(id, 2)).voiceReview?.status === 'keep', 'embedded readopt applied', 15000);
    await sleep(120);
    const line2 = await dbLine(id, 2);
    const rows2 = await db.audio.where('owner').equals(id).toArray();
    ok('embedded selection restores only embedded audio and does not adopt the saved take',
      line2.voiceReview?.status === 'keep' && line2.voiceReview?.detachedTakeId === undefined
      && JSON.stringify(line2.audioParts) === JSON.stringify(detachBefore[2].audioParts)
      && line2.detachedAudioParts === undefined
      && !rows2.some(r => r.key === 'choice:2')
      && ttsClient.getChoiceId(2) === undefined && ttsClient.chosen(2) === undefined
      && rows2.some(r => r.key === 'note:' + TAKES[2][0].id)
      && ttsClient.notes.get(TAKES[2][0].id) === 'メモ：' + TAKES[2][0].id,
      JSON.stringify({line: line2, choice: ttsClient.getChoiceId(2), rows: rows2.map(r => r.key)}));

    // ---------- line 4 saved take adopts after reload (sets up a clean public export) ----------
    await openEditor();
    await selectLine(3);
    await click(readoptOpen(), 'open readopt line 4 for export setup');
    d = await waitFor(() => readoptDialog(), 'readopt dialog line 4 export setup');
    await click(readoptOption('take', TAKES[3][0].id)?.querySelector('input[type=radio]'), 'select former line 4 export setup');
    await sleep(50);
    await click(d.querySelector('[data-readopt-confirm]'), 'confirm former line 4 export setup');
    await sleep(60);
    await click(panel()?.querySelector('[data-script-save]'), 'save former line 4 export setup');
    await waitFor(() => !panel(), 'panel closes after line 4 export setup save', 15000);
    await waitFor(async () => (await dbLine(id, 3)).voiceReview?.status === 'keep', 'line 4 export setup applied', 15000);
    await sleep(100);
    ok('line 4 saved take adopts after reload for clean public export',
      ttsClient.getChoiceId(3) === TAKES[3][0].id
      && JSON.stringify((await dbLine(id, 3)).audioParts) === JSON.stringify(detachBefore[3].audioParts),
      JSON.stringify({line: await dbLine(id, 3), choice: ttsClient.getChoiceId(3)}));

    // ---------- line 5 (index 4): take-only detached line adopts its saved take ----------
    await openEditor();
    await selectLine(4);
    await click(readoptOpen(), 'open readopt take-only line');
    d = await waitFor(() => readoptDialog(), 'readopt dialog take-only line');
    ok('take-only dialog identifies former saved take and offers no embedded option',
      readoptOption('take', TAKES[4][0].id)?.dataset.readoptFormer === 'true'
      && !readoptOption('embedded'),
      JSON.stringify([...(d.querySelectorAll('[data-readopt-option]') ?? [])].map(o => o.dataset)));
    await click(readoptOption('take', TAKES[4][0].id)?.querySelector('input[type=radio]'), 'select former take-only');
    await sleep(50);
    await click(d.querySelector('[data-readopt-confirm]'), 'confirm take-only');
    await sleep(60);
    await click(panel()?.querySelector('[data-script-save]'), 'save take-only');
    await waitFor(() => !panel(), 'panel closes after take-only save', 15000);
    await waitFor(async () => (await dbLine(id, 4)).voiceReview?.status === 'keep', 'take-only readopt applied', 15000);
    await sleep(120);
    const line4 = await dbLine(id, 4);
    const choice4 = await db.audio.get([id, 'choice:4']);
    ok('take-only explicit adoption restores saved choice and clears metadata without embedded audio',
      line4.voiceReview?.status === 'keep' && line4.voiceReview?.detachedTakeId === undefined
      && line4.audioParts === undefined && line4.detachedAudioParts === undefined
      && !!choice4 && new TextDecoder().decode(choice4.data) === TAKES[4][0].id
      && ttsClient.getChoiceId(4) === TAKES[4][0].id && ttsClient.chosen(4)?.id === TAKES[4][0].id,
      JSON.stringify({line: line4, choice: choice4 ? new TextDecoder().decode(choice4.data) : null}));

    // ---------- public export strips metadata with every line adopted ----------
    const work = await db.cartridges.get(id);
    const exported = await exportPublic(work);
    ok('public export succeeds without generation', exported.ok && ttsFetches.length === 0, exported.error || '');
    if (exported.ok) {
      const files = unzipSync(new Uint8Array(await exported.blob.arrayBuffer()));
      const card = JSON.parse(strFromU8(files['card.json']));
      const raw = JSON.stringify(card);
      ok('public card strips voiceReview/detachedTakeId and saved take ids',
        card.data.extensions.byobu.lines.every(l => l.voiceReview === undefined && l.detachedAudioParts === undefined)
        && !raw.includes('detachedTakeId') && !raw.includes(TAKES[1][0].id) && !raw.includes(TAKES[1][1].id),
        raw.slice(0, 200));
    }

    // ---------- line 4 re-detach for ephemeral take adoption ----------
    await detachViaUi(id, 3, '（一時テイク確認）');
    const redetached3 = await dbLine(id, 3);
    ok('line 4 re-detach records former saved take metadata again',
      redetached3.voiceReview?.status === 'detach'
      && redetached3.voiceReview?.detachedTakeId === TAKES[3][0].id
      && ttsClient.getDetachedChoice(3) === TAKES[3][0].id,
      JSON.stringify(redetached3.voiceReview));

    // ---------- line 4: ephemeral take adoption never persists ephemeral choice/take/note ----------
    await openEditor();
    await selectLine(3);
    const eph3 = addEphemeralTake(3, '三行目の一時テイク', 'eph-readopt-3');
    await click(readoptOpen(), 'open readopt line 4');
    d = await waitFor(() => readoptDialog(), 'readopt dialog line 4');
    const ephOpt = readoptOption('take', eph3.id);
    ok('ephemeral take appears as an in-memory candidate only',
      !!ephOpt && (ephOpt.textContent ?? '').includes('一時') && !ttsClient.saved.has('choice:3'),
      ephOpt?.textContent);
    await click(ephOpt.querySelector('input[type=radio]'), 'select ephemeral line 4');
    await sleep(50);
    await click(d.querySelector('[data-readopt-confirm]'), 'confirm ephemeral line 4');
    await sleep(60);
    await click(panel()?.querySelector('[data-script-save]'), 'save ephemeral line 4');
    await waitFor(() => !panel(), 'panel closes after ephemeral save', 15000);
    await waitFor(async () => (await dbLine(id, 3)).voiceReview?.status === 'keep', 'ephemeral readopt applied', 15000);
    await sleep(120);
    const line3 = await dbLine(id, 3);
    const rows3 = await db.audio.where('owner').equals(id).toArray();
    ok('ephemeral selection restores in-memory choice without persisting any ephemeral data or metadata',
      line3.voiceReview?.status === 'keep' && line3.voiceReview?.detachedTakeId === undefined
      && JSON.stringify(line3.audioParts) === JSON.stringify(detachBefore[3].audioParts)
      && line3.detachedAudioParts === undefined
      && ttsClient.getChoiceId(3) === eph3.id && ttsClient.chosen(3)?.id === eph3.id
      && ttsClient.temporary.has(eph3.id)
      && !rows3.some(r => r.key === 'choice:3')
      && !rows3.some(r => r.key.includes(eph3.id))
      && rows3.some(r => r.key === 'note:' + TAKES[3][0].id)
      && JSON.stringify(line3).includes(eph3.id) === false,
      JSON.stringify({line: line3, choice: ttsClient.getChoiceId(3), keys: rows3.map(r => r.key)}));

    ok('reload flow performed no TTS generation', ttsFetches.length === 0 && ttsClient.generating === false, JSON.stringify(ttsFetches));
    window.fetch = realFetch;
    notes.push('desktop readopt reload flow complete');
  } catch (e) {
    if (realFetch) window.fetch = realFetch;
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated readopt288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    await seedTakes(id, 1, TAKES[1]);
    const before = await detachViaUi(id, 1, '（モバイル再採用）');
    await openEditor();
    await selectLine(1);
    await click(readoptOpen(), 'open readopt dialog on mobile');
    const d = await waitFor(() => readoptDialog(), 'mobile readopt dialog');
    await sleep(120);
    const rect = d.getBoundingClientRect();
    const inner = d.querySelector(':scope > div');
    const innerRect = inner?.getBoundingClientRect();
    const header = document.querySelector('.byobu-viewer-bar')?.getBoundingClientRect();
    ok('mobile readopt dialog stays inside viewport', rect.left >= -1 && rect.right <= innerWidth + 1
      && rect.top >= -1 && rect.bottom <= innerHeight + 1, JSON.stringify(rect));
    ok('mobile readopt dialog avoids horizontal overflow', d.scrollWidth <= d.clientWidth + 1, JSON.stringify({sw: d.scrollWidth, cw: d.clientWidth}));
    ok('mobile dialog heading sits below app header', !!innerRect && !!header && innerRect.top >= header.bottom, JSON.stringify({innerTop: innerRect?.top, headerBottom: header?.bottom}));
    const options = [...d.querySelectorAll('[data-readopt-option]')];
    const labels = options.map(o => o.querySelector('label')?.getBoundingClientRect() ?? null);
    ok('mobile source options are stacked and touch sized',
      options.length === 3 && labels.every(r => r && r.left >= rect.left - 1 && r.right <= rect.right + 1 && r.height >= 44)
      && labels.every((r, i) => i === 0 || labels[i - 1].top < r.top), JSON.stringify(labels));
    const preview = options[0]?.querySelector('[data-readopt-preview]');
    const confirm = d.querySelector('[data-readopt-confirm]');
    const cancel = d.querySelector('[data-readopt-cancel]');
    ok('mobile preview, confirm and cancel are touch sized and inside dialog',
      preview && confirm && cancel && preview.getBoundingClientRect().height >= 44
      && confirm.getBoundingClientRect().height >= 44 && cancel.getBoundingClientRect().height >= 44
      && confirm.getBoundingClientRect().right <= rect.right + 1 && cancel.getBoundingClientRect().right <= rect.right + 1,
      JSON.stringify({preview: preview?.getBoundingClientRect(), confirm: confirm?.getBoundingClientRect(), cancel: cancel?.getBoundingClientRect()}));
    ok('mobile focus starts inside dialog', d.contains(document.activeElement), String(document.activeElement?.tagName));
    await click(options[0].querySelector('input[type=radio]'), 'select former mobile');
    await sleep(50);
    await click(confirm, 'confirm former mobile');
    await sleep(60);
    await click(panel()?.querySelector('[data-script-save]'), 'save mobile readopt');
    await waitFor(() => !panel(), 'panel closes after mobile readopt save', 15000);
    await waitFor(async () => (await dbLine(id, 1)).voiceReview?.status === 'keep', 'mobile readopt applied', 15000);
    await sleep(120);
    const line = await dbLine(id, 1);
    ok('mobile readopt adopts the former saved take',
      line.voiceReview?.status === 'keep'
      && JSON.stringify(line.audioParts) === JSON.stringify(before.audioParts)
      && line.detachedAudioParts === undefined
      && (await db.audio.get([id, 'choice:1'])) !== undefined
      && ttsClient.getChoiceId(1) === TAKES[1][0].id,
      JSON.stringify({line, choice: ttsClient.getChoiceId(1)}));
    notes.push('mobile readopt flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

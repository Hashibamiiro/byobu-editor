// Isolated browser checks for folder batch replacement (localhost:4183 only, fixture bell-277c-qa.charx).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {assetResolver} from '/src/core/assetResolver.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const failures = [];
const ok = (name, cond, detail = '') => { if (!cond) failures.push(name + (detail ? `: ${detail}` : '')); };
async function waitFor(fn, label, timeout = 12000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    let value;
    try { value = await fn(); } catch { value = null; }
    if (value) return value;
    await sleep(40);
  }
  throw Error('timeout: ' + label);
}
const barButton = label => document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const pane = () => document.querySelector('aside.sound-editor.material-pane');
const byLabel = (root, label) => [...(root?.querySelectorAll('button') ?? [])].find(b => b.getAttribute('aria-label') === label);
const batchEl = () => pane()?.querySelector('.sound-batch') ?? null;
const rowByName = name => [...(batchEl()?.querySelectorAll('.sound-batch-row') ?? [])].filter(r => r.dataset.file === name);
const alerts = root => [...(root?.querySelectorAll('[role=alert]') ?? [])].map(el => el.textContent ?? '');
const statuses = root => [...(root?.querySelectorAll('[role=status]') ?? [])].map(el => el.textContent ?? '');
const notes = root => [...(root?.querySelectorAll('[role=note]') ?? [])].map(el => el.textContent ?? '');
const folderInput = () => batchEl()?.querySelector('input[type=file][aria-label="一括差し替えフォルダ"]') ?? null;
const filesInput = () => batchEl()?.querySelector('input[type=file][aria-label="一括差し替えファイル"]') ?? null;
async function digest(blob) {
  const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function setSelect(el, value) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('change', {bubbles: true}));
}
function pickFiles(input, entries) {
  const dt = new DataTransfer();
  for (const e of entries) dt.items.add(new File([e.data], e.name, {type: e.type ?? ''}));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
}
function pickFolder(dir) {
  if (typeof window.__byobuPickFolder !== 'function') throw Error('folder pick binding missing');
  window.__byobuPickFolder(JSON.stringify({dir}));
}
async function makePng(width = 64, height = 48, color = '#cc3344') {
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, width, height);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 8, 8);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  return {bytes: new Uint8Array(await blob.arrayBuffer()), blob};
}
function makeWav(ms, {rate = 8000, freq = 440} = {}) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2); const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 12000), true);
  return new Uint8Array(buf);
}
async function waitFolderRows(batch, count, label, timeout = 25000) {
  return waitFor(() => {
    const rows = [...batch.querySelectorAll('.sound-batch-row')];
    return rows.length === count && rows.every(r => r.dataset.state !== 'pending') ? rows : null;
  }, label, timeout);
}

export async function setup(fixtureUrl) {
  if (location.origin !== 'http://localhost:4183') throw Error('Use isolated origin http://localhost:4183');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null});
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const fixtureBytes = new Uint8Array(await res.arrayBuffer());
  const {id} = await parseAndStoreCharx(new File([fixtureBytes], 'bell-277c-qa.charx'));
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar');
  await sleep(150);
  return {ok: true, id};
}

const TARGETS = ['evening', 'clocktower', 'ametista_standing_normal', 'A_Gentle_Relay', '二つの音'];

export async function run(expected) {
  const id = useViewerStore.getState().activeCartridge.id;
  const cardBefore = JSON.stringify(useViewerStore.getState().activeCartridge.card);
  const probe = {};
  ok('65 assets imported', await db.assets.where('cartridgeId').equals(id).count() === 65);

  const old = {};
  for (const name of TARGETS) {
    const rec = await db.assets.get([id, name]);
    ok(`fixture asset present: ${name}`, !!rec);
    if (!rec) return {failed: failures, probe};
    old[name] = {mime: rec.mime, hash: await digest(rec.blob), size: rec.blob.size};
  }
  const oldUrls = {};
  for (const name of TARGETS) oldUrls[name] = await assetResolver.loadUrl(name);

  barButton('素材').click();
  const paneEl = await waitFor(() => pane(), 'material pane');
  await waitFor(() => paneEl.querySelector('.sound-asset-list > div'), 'asset rows');
  const openBtn = byLabel(paneEl, '一括差し替えを開く');
  ok('batch open button exists', !!openBtn);
  if (!openBtn) return {failed: failures, probe};
  openBtn.click();
  const batch = await waitFor(() => batchEl(), 'batch panel');

  // Existing files picker is preserved alongside the optional folder picker.
  ok('existing files picker kept (multiple, no webkitdirectory)',
    !!filesInput() && filesInput().multiple === true && !filesInput().hasAttribute('webkitdirectory'));
  ok('desktop folder picker rendered with webkitdirectory',
    !!folderInput() && folderInput().hasAttribute('webkitdirectory'));
  ok('folder picker is separate from the files picker', folderInput() && filesInput() && folderInput() !== filesInput());
  ok('desktop shows no unsupported-environment note', notes(batch).length === 0, JSON.stringify(notes(batch)));

  // --- Actual browser folder selection ---
  pickFolder(expected.selectedDir);
  await waitFolderRows(batch, 5, 'folder selection prepared rows');

  ok('folder picker value cleared after selection (no fakepath exposure)', folderInput()?.value === '', folderInput()?.value);

  const notice = statuses(batch).join('\n');
  ok('hidden and unsupported files are reported as ignored', notice.includes('隠しファイル3件') && notice.includes('対象外2件') && notice.includes('無視'), notice);
  ok('hidden/unsupported files add no rows', ['notes.txt', 'Thumbs.db', '.hidden.png', '.DS_Store'].every(n => rowByName(n).length === 0));

  const eveningRows = rowByName('evening.png');
  ok('same-basename files from different folders stay separate rows', eveningRows.length === 2, String(eveningRows.length));
  ok('ambiguous duplicate basenames are not auto-assigned',
    eveningRows.every(r => r.querySelector('select')?.value === '' && r.dataset.auto === 'false' && r.dataset.state === 'idle'),
    JSON.stringify(eveningRows.map(r => ({t: r.dataset.target, a: r.dataset.auto, s: r.dataset.state}))));
  ok('ambiguous rows offer exact candidates for manual selection',
    eveningRows.every(r => !!byLabel(r, '候補として選ぶ：evening.png → evening')));
  ok('ambiguous rows explain manual requirement',
    eveningRows.every(r => r.textContent.includes('自動では選びません') && r.textContent.includes('手動')),
    eveningRows.map(r => r.textContent.slice(0, 160)).join(' | '));
  ok('unresolved ambiguous rows keep confirm disabled', byLabel(batch, '一括差し替えの確認へ')?.disabled === true);

  const standingRow = rowByName('standing_normal.png')[0];
  ok('parent folder + "_" + basename auto-maps image',
    standingRow?.dataset.target === 'ametista_standing_normal' && standingRow?.dataset.auto === 'true' &&
    standingRow?.dataset.mapping === 'parent' && standingRow?.dataset.state === 'ready',
    JSON.stringify({t: standingRow?.dataset.target, a: standingRow?.dataset.auto, m: standingRow?.dataset.mapping, s: standingRow?.dataset.state}));
  ok('parent-mapped row is labelled with folder naming rule', standingRow?.textContent.includes('フォルダ名'));

  const relayRow = rowByName('Gentle_Relay.wav')[0];
  ok('parent folder + "_" + basename auto-maps audio',
    relayRow?.dataset.target === 'A_Gentle_Relay' && relayRow?.dataset.auto === 'true' &&
    relayRow?.dataset.mapping === 'parent' && relayRow?.dataset.state === 'ready',
    JSON.stringify({t: relayRow?.dataset.target, a: relayRow?.dataset.auto, m: relayRow?.dataset.mapping, s: relayRow?.dataset.state}));

  const twoRow = rowByName('二つの音.wav')[0];
  ok('basename auto-maps audio',
    twoRow?.dataset.target === '二つの音' && twoRow?.dataset.auto === 'true' &&
    twoRow?.dataset.mapping === 'base' && twoRow?.dataset.state === 'ready',
    JSON.stringify({t: twoRow?.dataset.target, a: twoRow?.dataset.auto, m: twoRow?.dataset.mapping, s: twoRow?.dataset.state}));

  // --- Privacy: no relative/absolute paths in app DOM or storage (ignore Vite dev-injected style/script tags) ---
  const domDump = document.documentElement.outerHTML
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    + '\n' + document.body.innerText;
  for (const leak of expected.privateFragments) {
    const at = domDump.indexOf(leak);
    if (at >= 0) probe[`leak:${leak}`] = domDump.slice(Math.max(0, at - 160), at + 160);
    ok(`DOM does not expose path fragment: ${leak}`, at < 0);
  }
  const fileAttrs = [...batch.querySelectorAll('.sound-batch-row')].map(r => r.dataset.file ?? '').join('|');
  ok('row data-file contains basenames only', fileAttrs.length > 0 && !/[/\\]/.test(fileAttrs) && !fileAttrs.includes('selected281'), fileAttrs);
  const storageDump = JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
  ok('web storage contains no path fragments', !expected.privateFragments.some(f => storageDump.includes(f)));
  probe.rows = [...batch.querySelectorAll('.sound-batch-row')].map(r => ({file: r.dataset.file, target: r.dataset.target, auto: r.dataset.auto, mapping: r.dataset.mapping, state: r.dataset.state, text: r.textContent.slice(0, 200)}));
  probe.notice = notice;

  // --- Manual assignment resolves ambiguity ---
  byLabel(eveningRows[0], '候補として選ぶ：evening.png → evening').click();
  await waitFor(() => rowByName('evening.png')[0]?.querySelector('select')?.value === 'evening', 'manual candidate applied');
  ok('manual candidate assignment marks row manual', rowByName('evening.png')[0]?.dataset.auto === 'false');
  ok('unresolved second row still blocks confirm', byLabel(batch, '一括差し替えの確認へ')?.disabled === true);
  setSelect(rowByName('evening.png')[1].querySelector('select'), 'clocktower');
  await waitFor(() => rowByName('evening.png')[1]?.dataset.state === 'ready', 'manual clocktower row prepared');
  ok('manual select targets clocktower', rowByName('evening.png')[1]?.dataset.target === 'clocktower' && rowByName('evening.png')[1]?.dataset.auto === 'false');
  await waitFor(() => byLabel(batch, '一括差し替えの確認へ')?.disabled === false, 'confirm enabled after manual resolution');
  ok('all five rows are ready before confirm', [...batch.querySelectorAll('.sound-batch-row')].every(r => r.dataset.state === 'ready'));
  ok('no per-row errors remain', alerts(batch).length === 0, JSON.stringify(alerts(batch)));

  // --- Confirm and execute ---
  byLabel(batch, '一括差し替えの確認へ').click();
  const confirmView = await waitFor(() => batch.querySelector('.sound-batch-confirm'), 'confirm step');
  const confirmText = confirmView.textContent ?? '';
  for (const name of TARGETS) ok(`confirm lists target: ${name}`, confirmText.includes(name));
  ok('confirm lists picked basenames', ['evening.png', 'standing_normal.png', 'Gentle_Relay.wav', '二つの音.wav'].every(n => confirmText.includes(n)));
  ok('confirm mentions trash/undo', confirmText.includes('ごみ箱'));
  ok('confirm exposes no path fragments', !expected.privateFragments.some(f => confirmView.outerHTML.includes(f)));
  byLabel(batch, '一括差し替えを実行').click();
  await waitFor(() => !batchEl(), 'batch panel closed after execution', 20000);

  await waitFor(async () => {
    for (const name of TARGETS) {
      const rec = await db.assets.get([id, name]);
      const exp = expected.targets[name];
      if (!rec || rec.mime !== exp.mime || rec.blob.size !== exp.size || await digest(rec.blob) !== exp.hash) return false;
    }
    return true;
  }, 'folder batch written to db', 20000);
  for (const name of TARGETS) {
    const rec = await db.assets.get([id, name]);
    const exp = expected.targets[name];
    ok(`replaced mime: ${name}`, rec?.mime === exp.mime, `${rec?.mime} vs ${exp.mime}`);
    ok(`replaced size: ${name}`, rec?.blob.size === exp.size, `${rec?.blob.size} vs ${exp.size}`);
    ok(`replaced bytes hash: ${name}`, (await digest(rec.blob)) === exp.hash);
    ok(`logical asset name preserved: ${name}`, rec?.name === name);
    ok(`asset record has no path fields: ${name}`, !Object.keys(rec ?? {}).some(k => /path|dir/i.test(k)), JSON.stringify(Object.keys(rec ?? {})));
  }
  ok('batch keeps card untouched', JSON.stringify(useViewerStore.getState().activeCartridge.card) === cardBefore);
  ok('asset count unchanged after batch', (await db.cartridges.get(id)).assetCount === 65);
  ok('batch notice mentions 5 replacements', statuses(pane()).some(t => t.includes('一括') && t.includes('5件')), JSON.stringify(statuses(pane())));

  // Trash group metadata + archived originals.
  const trashRows = (await db.assetTrash.where('owner').equals(id).toArray()).filter(r => TARGETS.includes(r.name));
  ok('five trash rows created', trashRows.length === 5, String(trashRows.length));
  const groupIds = new Set(trashRows.map(r => r.groupId).filter(Boolean));
  ok('trash rows share one group', groupIds.size === 1, JSON.stringify([...groupIds]));
  const groupId = [...groupIds][0];
  ok('group metadata is complete',
    trashRows.every(r => r.groupId === groupId && r.groupSize === 5 && Number.isInteger(r.groupIndex)) &&
    new Set(trashRows.map(r => r.groupIndex)).size === 5,
    JSON.stringify(trashRows.map(r => [r.name, r.groupSize, r.groupIndex])));
  for (const name of TARGETS) {
    const row = trashRows.find(r => r.name === name);
    ok(`trash archives original bytes: ${name}`, row?.reason === 'replace' && (await digest(row.blob)) === old[name].hash && row.blob.size === old[name].size);
    ok(`trash keeps original mime: ${name}`, row?.blob.type === old[name].mime, `${row?.blob.type} vs ${old[name].mime}`);
    ok(`trash record has no path fields: ${name}`, !Object.keys(row ?? {}).some(k => /path|dir/i.test(k)), JSON.stringify(Object.keys(row ?? {})));
  }
  ok('picked relative path never reaches trash records', !JSON.stringify(trashRows.map(r => Object.keys(r))).includes('path'));

  // Resolver refreshed for all replaced names; old URLs revoked.
  for (const name of TARGETS) {
    const prevUrl = oldUrls[name];
    let revoked = false;
    try { await fetch(prevUrl); } catch { revoked = true; }
    ok(`old resolver url revoked: ${name}`, revoked);
    const url = await assetResolver.loadUrl(name);
    const exp = expected.targets[name];
    ok(`resolver url refreshed: ${name}`, !!url && url !== prevUrl && assetResolver.getCachedUrl(name) === url);
    ok(`resolver serves new bytes: ${name}`, !!url && (await digest(await (await fetch(url)).blob())) === exp.hash);
  }

  // --- Group undo restores originals ---
  const groupEl = await waitFor(() => pane().querySelector(`.sound-trash-group[data-group-id="${CSS.escape(groupId)}"]`), 'trash group ui');
  const headText = groupEl.querySelector('.sound-trash-group-head')?.textContent ?? '';
  ok('trash group header states batch + 5 items', headText.includes('一括差し替え') && headText.includes('5件'), headText);
  ok('trash group renders five rows', groupEl.querySelectorAll('.sound-trash-row').length === 5);
  const groupUndo = groupEl.querySelector('button[aria-label^="まとめて元に戻す："]');
  ok('group undo button exists', !!groupUndo);
  if (!groupUndo) return {failed: failures, probe};
  groupUndo.click();
  await waitFor(async () => {
    for (const name of TARGETS) {
      const rec = await db.assets.get([id, name]);
      if (!rec || rec.mime !== old[name].mime || rec.blob.size !== old[name].size || await digest(rec.blob) !== old[name].hash) return false;
    }
    return true;
  }, 'group undo restored live originals', 20000);
  for (const name of TARGETS) {
    const rec = await db.assets.get([id, name]);
    ok(`undo restores mime: ${name}`, rec.mime === old[name].mime, `${rec.mime} vs ${old[name].mime}`);
  }
  ok('undo notice shown', statuses(pane()).some(t => t.includes('まとめて') && t.includes('5件')), JSON.stringify(statuses(pane())));
  ok('undo clears errors', alerts(pane()).length === 0, JSON.stringify(alerts(pane())));
  for (const name of TARGETS) {
    const url = await assetResolver.loadUrl(name);
    ok(`undo resolver serves original bytes: ${name}`, !!url && (await digest(await (await fetch(url)).blob())) === old[name].hash);
  }
  const swapped = (await db.assetTrash.where('owner').equals(id).toArray()).filter(r => TARGETS.includes(r.name));
  for (const row of swapped) {
    const exp = expected.targets[row.name];
    ok(`swapped trash holds replaced bytes: ${row.name}`, row?.blob && row.blob.size === exp.size && (await digest(row.blob)) === exp.hash);
  }
  ok('live assets are original after undo', await Promise.all(TARGETS.map(async n => (await digest((await db.assets.get([id, n])).blob)) === old[n].hash)).then(a => a.every(Boolean)));

  // --- Limits and clearing errors ---
  byLabel(pane(), '一括差し替えを開く').click();
  const batch2 = await waitFor(() => batchEl(), 'batch panel for limits');
  pickFolder(expected.tooLargeDir);
  await waitFor(() => alerts(batch2).some(t => t.includes('20件')), 'folder over-limit error');
  ok('over-limit folder adds no rows', batch2.querySelectorAll('.sound-batch-row').length === 0);
  ok('over-limit error states the limit', alerts(batch2).some(t => t.includes('一度に差し替えできるのは20件までです')), JSON.stringify(alerts(batch2)));
  ok('over-limit folder value cleared', folderInput()?.value === '');

  pickFolder(expected.onlyJunkDir);
  await waitFor(() => alerts(batch2).some(t => t.includes('見つかりません')), 'folder with no usable media error');
  ok('new folder selection replaces previous limit error', !alerts(batch2).some(t => t.includes('20件')), JSON.stringify(alerts(batch2)));
  ok('junk-only folder adds no rows', batch2.querySelectorAll('.sound-batch-row').length === 0);
  const junkStatus = statuses(batch2).join('\n');
  ok('junk-only folder reports ignored hidden/unsupported counts', junkStatus.includes('隠しファイル1件') && junkStatus.includes('対象外1件') && junkStatus.includes('無視'), junkStatus);

  pickFolder(expected.selectedDir);
  await waitFolderRows(batch2, 5, 'valid folder recovers after errors');
  ok('valid selection clears previous selection error', !alerts(batch2).some(t => t.includes('見つかりません') || t.includes('20件')), JSON.stringify(alerts(batch2)));
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  await waitFor(() => !batchEl(), 'close batch after error checks');
  ok('material pane stays open after folder error checks', !!pane());

  // --- Unsupported desktop environment: fallback note, files picker still works ---
  const proto = HTMLInputElement.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'webkitdirectory');
  let patched = false;
  if (desc?.configurable) {
    Object.defineProperty(proto, 'webkitdirectory', {configurable: true, get() { return undefined; }});
    patched = true;
  }
  try {
    byLabel(pane(), '一括差し替えを開く').click();
    const batch3 = await waitFor(() => batchEl(), 'batch panel for unsupported env');
    ok('unsupported env hides folder picker', !folderInput());
    ok('unsupported env keeps files picker', !!filesInput() && filesInput().multiple === true);
    ok('unsupported env shows clear fallback note', notes(batch3).some(t => t.includes('フォルダ選択') && t.includes('利用できません') && t.includes('ファイル選択')), JSON.stringify(notes(batch3)));
    const png = await makePng(32, 32, '#336699');
    pickFiles(filesInput(), [{data: png.bytes, name: 'evening.png', type: 'image/png'}]);
    await waitFor(() => {
      const r = batch3.querySelector('.sound-batch-row');
      return r && r.dataset.state === 'ready';
    }, 'files picker fallback prepared');
    ok('fallback files picker still auto-maps basename', batch3.querySelector('.sound-batch-row')?.dataset.target === 'evening');
    document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
    await waitFor(() => !batchEl(), 'close unsupported env batch');
  } finally {
    if (patched && desc) Object.defineProperty(proto, 'webkitdirectory', desc);
  }
  ok('folder support probe restored after unsupported-env test', patched && !!Object.getOwnPropertyDescriptor(proto, 'webkitdirectory')?.get);

  ok('final card untouched', JSON.stringify(useViewerStore.getState().activeCartridge.card) === cardBefore);
  return {failed: failures, probe};
}

export async function mobile() {
  const probe = {};
  const paneEl = await waitFor(() => pane(), 'mobile material pane');
  const openBtn = byLabel(paneEl, '一括差し替えを開く');
  ok('mobile: batch open button exists', !!openBtn);
  if (!openBtn) return {failed: failures, probe};
  openBtn.click();
  const batch = await waitFor(() => batchEl(), 'mobile batch panel');
  ok('mobile: folder picker is hidden', !folderInput());
  ok('mobile: folder fallback note is shown', notes(batch).some(t => t.includes('フォルダ選択') && t.includes('利用できません') && t.includes('ファイル選択')), JSON.stringify(notes(batch)));
  const input = filesInput();
  ok('mobile: files picker remains available', !!input && input.multiple === true);
  const png = await makePng(64, 48, '#2277cc');
  const wav = makeWav(2200, {freq: 520});
  pickFiles(input, [
    {data: png.bytes, name: 'evening.png', type: 'image/png'},
    {data: wav, name: '二つの音.wav', type: 'audio/wav'},
  ]);
  await waitFolderRows(batch, 2, 'mobile rows prepared');
  await waitFor(() => byLabel(batch, '一括差し替えの確認へ')?.disabled === false, 'mobile confirm enabled');
  await sleep(100);
  const paneRect = paneEl.getBoundingClientRect();
  ok('mobile: pane fits viewport width', paneRect.left >= -1 && paneRect.right <= innerWidth + 1, JSON.stringify({left: paneRect.left, right: paneRect.right, innerWidth}));
  ok('mobile: pane does not scroll horizontally', paneEl.scrollWidth <= paneEl.clientWidth + 1, `${paneEl.scrollWidth} > ${paneEl.clientWidth}`);
  const batchRect = batch.getBoundingClientRect();
  ok('mobile: batch fits viewport', batchRect.left >= -1 && batchRect.right <= innerWidth + 1, JSON.stringify({left: batchRect.left, right: batchRect.right}));
  const select = batch.querySelector('.sound-batch-row[data-file="evening.png"] select');
  ok('mobile: touch target height for select', select.getBoundingClientRect().height >= 38, select.getBoundingClientRect().height);
  const confirmBtn = byLabel(batch, '一括差し替えの確認へ');
  ok('mobile: touch target height for confirm', confirmBtn.getBoundingClientRect().height >= 38, confirmBtn.getBoundingClientRect().height);
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  await waitFor(() => !batchEl(), 'mobile Escape closes batch');
  ok('mobile: Escape keeps material pane', !!pane());
  return {failed: failures, probe};
}

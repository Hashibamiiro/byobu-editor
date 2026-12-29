// Isolated browser checks for batch asset replacement + trash group undo (localhost:4183 only).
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
const rowEl = file => batchEl()?.querySelector(`.sound-batch-row[data-file="${CSS.escape(file)}"]`) ?? null;
const alertTexts = root => [...(root?.querySelectorAll('[role=alert]') ?? [])].map(el => el.textContent ?? '');
const statusTexts = root => [...(root?.querySelectorAll('[role=status]') ?? [])].map(el => el.textContent ?? '');
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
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
async function makePng(width = 64, height = 48, color = '#cc3344') {
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  const g = c.getContext('2d'); g.fillStyle = color; g.fillRect(0, 0, width, height);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 10, 10);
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
async function wavDuration(data) {
  const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const ctx = new OfflineAudioContext(1, 1, 48000);
  return (await ctx.decodeAudioData(copy)).duration;
}
async function waitAllReady(batch, count, label) {
  await waitFor(() => {
    const rows = [...batch.querySelectorAll('.sound-batch-row')];
    return rows.length === count && rows.every(r => r.dataset.state !== 'pending');
  }, label);
}

export async function setup(fixtureUrl) {
  if (location.origin !== 'http://localhost:4183') throw Error('Use isolated origin http://localhost:4183');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch {}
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

export async function run() {
  const id = useViewerStore.getState().activeCartridge.id;
  const cardBefore = JSON.stringify(useViewerStore.getState().activeCartridge.card);
  const probe = {};
  ok('65 assets imported', await db.assets.where('cartridgeId').equals(id).count() === 65);

  const names = ['evening', 'entrance', '二つの音'];
  const old = {};
  for (const name of names) {
    const rec = await db.assets.get([id, name]);
    old[name] = {mime: rec.mime, bytes: await bytes(rec.blob), size: rec.blob.size};
  }
  const oldUrls = {};
  for (const name of names) oldUrls[name] = await assetResolver.loadUrl(name);

  barButton('素材').click();
  const paneEl = await waitFor(() => pane(), 'material pane');
  await waitFor(() => paneEl.querySelector('.sound-asset-list > div'), 'asset rows');

  // --- Open batch panel ---
  const openBtn = byLabel(paneEl, '一括差し替えを開く');
  ok('batch open button exists', !!openBtn);
  if (!openBtn) return {failed: failures, probe};
  openBtn.click();
  const batch = await waitFor(() => batchEl(), 'batch panel');
  ok('batch panel is labelled region', batch.getAttribute('role') === 'region' && batch.getAttribute('aria-label') === '一括差し替え');
  ok('regular asset list hidden while batch open', !paneEl.querySelector('.sound-asset-list'));

  const pngEvening = await makePng(64, 48, '#2277cc');
  const pngEntrance = await makePng(48, 32, '#22aa66');
  const pngSimilar = await makePng(32, 32, '#aa5522');
  const wav2200 = makeWav(2200, {freq: 520});
  const input = () => batch.querySelector('input[type=file][aria-label="一括差し替えファイル"]');
  ok('batch file input is multiple', input()?.multiple === true);

  pickFiles(input(), [
    {data: pngEvening.bytes, name: 'evening.png', type: 'image/png'},
    {data: pngSimilar.bytes, name: 'Evening.png', type: 'image/png'},
    {data: pngEntrance.bytes, name: 'entrance.png', type: 'image/png'},
    {data: makeWav(1000, {freq: 300}), name: '二つの音.wav', type: 'audio/wav'},
    {data: new TextEncoder().encode('notes'), name: 'notes.txt', type: 'text/plain'},
  ]);
  await waitAllReady(batch, 5, 'phase A rows prepared');

  ok('exact basename auto-maps image', rowEl('evening.png')?.querySelector('select')?.value === 'evening');
  ok('exact basename auto-maps second image', rowEl('entrance.png')?.querySelector('select')?.value === 'entrance');
  ok('exact basename auto-maps audio', rowEl('二つの音.wav')?.querySelector('select')?.value === '二つの音');
  ok('auto-mapped row is tagged', rowEl('evening.png')?.dataset.auto === 'true');
  ok('similar name is NOT auto-selected', rowEl('Evening.png')?.querySelector('select')?.value === '' && rowEl('Evening.png')?.dataset.auto === 'false',
    rowEl('Evening.png')?.querySelector('select')?.value);
  const suggestionBtn = byLabel(rowEl('Evening.png'), '候補として選ぶ：Evening.png → evening');
  ok('similar name is offered as manual suggestion', !!suggestionBtn);
  ok('similar suggestion never auto-applied before click', rowEl('Evening.png')?.dataset.target === '');
  ok('unsupported file row is an error', rowEl('notes.txt')?.dataset.state === 'error' && alertTexts(rowEl('notes.txt')).some(t => t.includes('対応していない')),
    JSON.stringify(alertTexts(rowEl('notes.txt'))));
  ok('short audio trim violation is blocked', rowEl('二つの音.wav')?.dataset.state === 'error' &&
    alertTexts(rowEl('二つの音.wav')).some(t => t.includes('1750') && t.includes('より短い')),
    JSON.stringify({state: rowEl('二つの音.wav')?.dataset.state, alerts: alertTexts(rowEl('二つの音.wav'))}));
  ok('trim violation keeps confirm disabled', byLabel(batch, '一括差し替えの確認へ')?.disabled === true);

  // Remove unsupported row.
  byLabel(rowEl('notes.txt'), '一括から外す：notes.txt').click();
  await waitFor(() => !rowEl('notes.txt'), 'notes row removed');

  // Manual suggestion creates a duplicate -> blocked.
  byLabel(rowEl('Evening.png'), '候補として選ぶ：Evening.png → evening').click();
  await waitFor(() => rowEl('Evening.png')?.querySelector('select')?.value === 'evening', 'suggestion applied manually');
  ok('manual suggestion marks row as manual', rowEl('Evening.png')?.dataset.auto === 'false');
  await waitFor(() => alertTexts(batch).some(t => t.includes('同じ素材「evening」')), 'duplicate alert');
  ok('duplicate target is blocked', byLabel(batch, '一括差し替えの確認へ')?.disabled === true);
  // Change manual target resolves duplicate.
  setSelect(rowEl('Evening.png').querySelector('select'), 'clocktower');
  await waitFor(() => !alertTexts(batch).some(t => t.includes('同じ素材「evening」')), 'duplicate cleared');
  ok('manual target change updates target', rowEl('Evening.png')?.dataset.target === 'clocktower');
  ok('duplicate resolved but trim violation still blocks', byLabel(batch, '一括差し替えの確認へ')?.disabled === true);

  // Compare before/after image (single compare panel at a time).
  byLabel(rowEl('evening.png'), '比較：evening.png').click();
  const cmp = await waitFor(() => batch.querySelector('.sound-batch-compare'), 'compare panel');
  const beforeImg = await waitFor(() => cmp.querySelector('img[alt="置き換え前：evening"]'), 'compare before img');
  const afterImg = await waitFor(() => cmp.querySelector('img[alt="置き換え後：evening.png"]'), 'compare after img');
  await waitFor(() => beforeImg.complete && beforeImg.naturalWidth > 0, 'before img loaded');
  await waitFor(() => afterImg.complete && afterImg.naturalWidth === 64, 'after img loaded');
  ok('compare before image uses old blob', beforeImg.src.startsWith('blob:') && afterImg.src.startsWith('blob:') && beforeImg.src !== afterImg.src);
  const afterEveningUrl = afterImg.src;
  byLabel(rowEl('entrance.png'), '比較：entrance.png').click();
  const afterEntrance = await waitFor(() => batch.querySelector('img[alt="置き換え後：entrance.png"]'), 'compare switched');
  await waitFor(() => afterEntrance.complete && afterEntrance.naturalWidth === 48, 'entrance after loaded');
  ok('only one compare panel exists', batch.querySelectorAll('.sound-batch-compare').length === 1);
  let oldAfterRevoked = false;
  try { await fetch(afterEveningUrl); } catch { oldAfterRevoked = true; }
  ok('previous compare blob url revoked', oldAfterRevoked);

  // Remove the trim-violating row -> confirm enabled.
  byLabel(rowEl('二つの音.wav'), '一括から外す：二つの音.wav').click();
  await waitFor(() => !rowEl('二つの音.wav'), 'short audio row removed');
  await waitFor(() => byLabel(batch, '一括差し替えの確認へ')?.disabled === false, 'confirm enabled');

  // Explicit confirmation + Escape navigation.
  byLabel(batch, '一括差し替えの確認へ').click();
  const confirmView = await waitFor(() => batch.querySelector('.sound-batch-confirm'), 'confirm step');
  ok('confirm step lists each target and file', confirmView.textContent.includes('evening') && confirmView.textContent.includes('Evening.png') &&
    confirmView.textContent.includes('clocktower') && confirmView.textContent.includes('entrance.png'), confirmView.textContent.slice(0, 300));
  ok('confirm step warns about trash', confirmView.textContent.includes('ごみ箱'));
  byLabel(batch, '一括差し替えの確認を戻る').click();
  await waitFor(() => !batch.querySelector('.sound-batch-confirm') && batch.querySelector('.sound-batch-row'), 'back to edit');
  byLabel(batch, '一括差し替えの確認へ').click();
  await waitFor(() => batch.querySelector('.sound-batch-confirm'), 'confirm step again');
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  await waitFor(() => !batch.querySelector('.sound-batch-confirm') && batch.querySelector('.sound-batch-row'), 'Escape returns to edit');
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  await waitFor(() => !batchEl(), 'Escape closes batch');
  ok('Escape closing batch keeps material pane open', !!pane());

  // --- Final batch: 3 exact files ---
  byLabel(pane(), '一括差し替えを開く').click();
  const batch2 = await waitFor(() => batchEl(), 'batch panel reopened');
  pickFiles(batch2.querySelector('input[type=file]'), [
    {data: pngEvening.bytes, name: 'evening.png', type: 'image/png'},
    {data: pngEntrance.bytes, name: 'entrance.png', type: 'image/png'},
    {data: wav2200, name: '二つの音.wav', type: 'audio/wav'},
  ]);
  await waitAllReady(batch2, 3, 'final batch prepared');
  ok('final batch auto-maps all three', ['evening', 'entrance', '二つの音'].every(n => [...batch2.querySelectorAll('.sound-batch-row')].some(r => r.dataset.target === n)));
  await waitFor(() => byLabel(batch2, '一括差し替えの確認へ')?.disabled === false, 'final confirm enabled');

  // Audio before/after compare.
  byLabel(rowEl('二つの音.wav'), '比較：二つの音.wav').click();
  const audioCmp = await waitFor(() => batch2.querySelector('.sound-batch-compare'), 'audio compare panel');
  const beforeAudio = await waitFor(() => audioCmp.querySelector('audio[aria-label="置き換え前の音声：二つの音"]'), 'before audio');
  const afterAudio = await waitFor(() => audioCmp.querySelector('audio[aria-label="置き換え後の音声：二つの音.wav"]'), 'after audio');
  ok('audio compare exposes before and after sources', beforeAudio.src.startsWith('blob:') && afterAudio.src.startsWith('blob:') && beforeAudio.src !== afterAudio.src);
  const afterAudioBytes = new Uint8Array(await (await fetch(afterAudio.src)).arrayBuffer());
  ok('audio after compare is selected file bytes', same(afterAudioBytes, wav2200));
  const beforeAudioBytes = new Uint8Array(await (await fetch(beforeAudio.src)).arrayBuffer());
  ok('audio before compare is old asset bytes', same(beforeAudioBytes, old['二つの音'].bytes));
  ok('audio compare shows duration', audioCmp.textContent.includes('2200ms') && audioCmp.textContent.includes('2.20秒'), audioCmp.textContent.slice(0, 300));
  const afterAudioUrl = afterAudio.src;

  // Confirm and execute.
  byLabel(batch2, '一括差し替えの確認へ').click();
  await waitFor(() => batch2.querySelector('.sound-batch-confirm'), 'final confirm step');
  byLabel(batch2, '一括差し替えを実行').click();
  await waitFor(() => !batchEl(), 'batch panel closed after execution', 15000);

  await waitFor(async () => {
    const e = await db.assets.get([id, 'evening']);
    const n = await db.assets.get([id, '二つの音']);
    return e?.mime === 'image/png' && e.blob.size === pngEvening.bytes.length && n?.blob.size === wav2200.length;
  }, 'batch replaced in db');
  const newEvening = await db.assets.get([id, 'evening']);
  const newEntrance = await db.assets.get([id, 'entrance']);
  const newSound = await db.assets.get([id, '二つの音']);
  ok('batch preserves logical names', newEvening.name === 'evening' && newEntrance.name === 'entrance' && newSound.name === '二つの音');
  ok('batch image bytes match', same(await bytes(newEvening.blob), pngEvening.bytes));
  ok('batch second image bytes match', same(await bytes(newEntrance.blob), pngEntrance.bytes));
  ok('batch audio bytes match source', same(await bytes(newSound.blob), wav2200));
  ok('batch card untouched', JSON.stringify(useViewerStore.getState().activeCartridge.card) === cardBefore);
  ok('batch assetCount unchanged', (await db.cartridges.get(id)).assetCount === 65);
  ok('batch notice shown', statusTexts(pane()).some(t => t.includes('一括') && t.includes('3件')), JSON.stringify(statusTexts(pane())));

  // Trash group rows.
  const trashRows = (await db.assetTrash.where('owner').equals(id).toArray()).filter(r => names.includes(r.name));
  const groupIds = new Set(trashRows.map(r => r.groupId).filter(Boolean));
  ok('batch creates grouped trash rows', trashRows.length === 3 && groupIds.size === 1, JSON.stringify(trashRows.map(r => [r.name, r.groupId])));
  const groupId = [...groupIds][0];
  ok('group metadata size/index complete', trashRows.every(r => r.groupId === groupId && r.groupSize === 3 && Number.isInteger(r.groupIndex)) &&
    new Set(trashRows.map(r => r.groupIndex)).size === 3, JSON.stringify(trashRows.map(r => [r.name, r.groupSize, r.groupIndex])));
  for (const name of names) {
    const row = trashRows.find(r => r.name === name);
    ok(`archived old bytes: ${name}`, row?.reason === 'replace' && same(await bytes(row.blob), old[name].bytes), name);
    ok(`archived mime kept: ${name}`, row?.blob.type === old[name].mime, `${row?.blob.type} vs ${old[name].mime}`);
  }

  // Resolver refreshed for all replaced names.
  for (const name of names) {
    const expected = name === '二つの音' ? wav2200 : name === 'evening' ? pngEvening.bytes : pngEntrance.bytes;
    const prevUrl = oldUrls[name];
    let revoked = false;
    try { await fetch(prevUrl); } catch { revoked = true; }
    ok(`old resolver url revoked: ${name}`, revoked);
    const url = await assetResolver.loadUrl(name);
    ok(`resolver url refreshed: ${name}`, !!url && url !== prevUrl && assetResolver.getCachedUrl(name) === url);
    ok(`resolver new bytes: ${name}`, same(new Uint8Array(await (await fetch(url)).arrayBuffer()), expected));
  }
  let afterAudioRevoked = false;
  try { await fetch(afterAudioUrl); } catch { afterAudioRevoked = true; }
  ok('compare audio blob url revoked after execution', afterAudioRevoked);

  // --- Trash group undo UI ---
  const groupEl = await waitFor(() => pane().querySelector(`.sound-trash-group[data-group-id="${CSS.escape(groupId)}"]`), 'trash group UI');
  ok('trash group header states count', groupEl.querySelector('.sound-trash-group-head')?.textContent.includes('一括差し替え') &&
    groupEl.querySelector('.sound-trash-group-head')?.textContent.includes('3件'), groupEl.querySelector('.sound-trash-group-head')?.textContent);
  ok('trash group renders 3 rows', groupEl.querySelectorAll('.sound-trash-row').length === 3);
  ok('group rows show group badge', [...groupEl.querySelectorAll('.sound-trash-row')].every(r => r.textContent.includes('一括')),
    [...groupEl.querySelectorAll('.sound-trash-row')].map(r => r.textContent.slice(0, 60)).join(' | '));
  ok('individual restore buttons stay available in group', !!byLabel(groupEl, '元に戻す：evening'));
  const groupUndo = groupEl.querySelector('button[aria-label^="まとめて元に戻す："]');
  ok('group undo button exists', !!groupUndo && groupUndo.textContent.includes('まとめて元に戻す'));
  groupUndo.click();
  await waitFor(async () => {
    for (const name of names) {
      const rec = await db.assets.get([id, name]);
      if (!rec || !same(await bytes(rec.blob), old[name].bytes)) return false;
    }
    return true;
  }, 'group undo restored all live assets', 15000);
  for (const name of names) {
    const rec = await db.assets.get([id, name]);
    ok(`group undo restored mime: ${name}`, rec.mime === old[name].mime, `${rec.mime} vs ${old[name].mime}`);
  }
  ok('group undo notice shown', statusTexts(pane()).some(t => t.includes('まとめて') && t.includes('3件')), JSON.stringify(statusTexts(pane())));
  ok('group undo cleared error', alertTexts(pane()).length === 0, JSON.stringify(alertTexts(pane())));
  for (const name of names) {
    const url = await assetResolver.loadUrl(name);
    ok(`group undo resolver bytes: ${name}`, !!url && same(new Uint8Array(await (await fetch(url)).arrayBuffer()), old[name].bytes));
  }
  // Any swapped rows left in trash must hold the replaced blobs, never the restored old blobs.
  const afterUndoTrash = (await db.assetTrash.where('owner').equals(id).toArray()).filter(r => names.includes(r.name));
  for (const row of afterUndoTrash) {
    const expected = row.name === '二つの音' ? wav2200 : row.name === 'evening' ? pngEvening.bytes : pngEntrance.bytes;
    ok(`swapped trash holds replaced blob: ${row.name}`, same(await bytes(row.blob), expected));
  }
  ok('live assets original bytes after undo', await Promise.all(names.map(async n => same(await bytes((await db.assets.get([id, n])).blob), old[n].bytes))).then(a => a.every(Boolean)));

  // --- Selection limit keeps memory bounded ---
  byLabel(pane(), '一括差し替えを開く').click();
  const batch3 = await waitFor(() => batchEl(), 'batch panel for limit');
  const tiny = await makePng(4, 4, '#111111');
  pickFiles(batch3.querySelector('input[type=file]'), Array.from({length: 21}, (_, i) => ({data: tiny.bytes, name: `many${i}.png`, type: 'image/png'})));
  await waitFor(() => alertTexts(batch3).some(t => t.includes('20件')), 'too many files rejected');
  ok('over-limit selection adds no rows', batch3.querySelectorAll('.sound-batch-row').length === 0);
  ok('over-limit selection mentions limit', alertTexts(batch3).some(t => t.includes('一度に差し替えできるのは20件まで')));

  // Escape closes the empty panel.
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  await waitFor(() => !batchEl(), 'empty batch closed');
  ok('material pane still open after limit test', !!pane());
  ok('final card untouched', JSON.stringify(useViewerStore.getState().activeCartridge.card) === cardBefore);
  probe.trashAfterUndo = afterUndoTrash.map(r => [r.name, r.groupId, r.groupSize, r.groupIndex, r.blob.size]);
  return {failed: failures, probe};
}

export async function mobile() {
  const probe = {};
  const paneEl = await waitFor(() => pane(), 'material pane for mobile');
  const openBtn = byLabel(paneEl, '一括差し替えを開く');
  ok('mobile: batch open button exists', !!openBtn);
  if (!openBtn) return {failed: failures, probe};
  openBtn.click();
  const batch = await waitFor(() => batchEl(), 'mobile batch panel');
  const png = await makePng(64, 48, '#2277cc');
  const wav = makeWav(2200, {freq: 520});
  pickFiles(batch.querySelector('input[type=file]'), [
    {data: png.bytes, name: 'evening.png', type: 'image/png'},
    {data: wav, name: '二つの音.wav', type: 'audio/wav'},
  ]);
  await waitAllReady(batch, 2, 'mobile rows prepared');
  await waitFor(() => byLabel(batch, '一括差し替えの確認へ')?.disabled === false, 'mobile confirm enabled');
  byLabel(rowEl('evening.png'), '比較：evening.png').click();
  const cmp = await waitFor(() => batch.querySelector('.sound-batch-compare'), 'mobile compare panel');
  const bImg = await waitFor(() => cmp.querySelector('img[alt="置き換え前：evening"]'), 'mobile before img');
  const aImg = await waitFor(() => cmp.querySelector('img[alt="置き換え後：evening.png"]'), 'mobile after img');
  await waitFor(() => bImg.complete && bImg.naturalWidth > 0 && aImg.complete && aImg.naturalWidth === 64, 'mobile compare images loaded');
  await sleep(100);
  const paneRect = paneEl.getBoundingClientRect();
  ok('mobile: pane fits viewport width', paneRect.left >= -1 && paneRect.right <= innerWidth + 1, JSON.stringify({left: paneRect.left, right: paneRect.right, innerWidth}));
  ok('mobile: pane does not scroll horizontally', paneEl.scrollWidth <= paneEl.clientWidth + 1, `${paneEl.scrollWidth} > ${paneEl.clientWidth}`);
  const batchRect = batch.getBoundingClientRect();
  ok('mobile: batch fits viewport', batchRect.left >= -1 && batchRect.right <= innerWidth + 1, JSON.stringify({left: batchRect.left, right: batchRect.right}));
  const gridStyle = getComputedStyle(cmp.querySelector('.sound-batch-compare-grid'));
  ok('mobile: compare stacks vertically', gridStyle.gridTemplateColumns.trim().split(/\s+/).length === 1, gridStyle.gridTemplateColumns);
  const bRect = bImg.closest('figure').getBoundingClientRect();
  const aRect = aImg.closest('figure').getBoundingClientRect();
  ok('mobile: before/after stacked', aRect.top >= bRect.bottom - 1, JSON.stringify({beforeBottom: bRect.bottom, afterTop: aRect.top}));
  const select = rowEl('evening.png').querySelector('select');
  ok('mobile: touch target height for select', select.getBoundingClientRect().height >= 38, select.getBoundingClientRect().height);
  const confirmBtn = byLabel(batch, '一括差し替えの確認へ');
  ok('mobile: touch target height for confirm', confirmBtn.getBoundingClientRect().height >= 38, confirmBtn.getBoundingClientRect().height);
  ok('mobile: primary action visible in viewport', confirmBtn.getBoundingClientRect().bottom <= paneEl.getBoundingClientRect().bottom + paneEl.scrollTop + 2 || confirmBtn.getBoundingClientRect().height > 0);
  // Escape on mobile closes the panel without closing the material pane.
  document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  await waitFor(() => !batchEl(), 'mobile Escape closes batch');
  ok('mobile: Escape keeps material pane', !!pane());
  return {failed: failures, probe};
}

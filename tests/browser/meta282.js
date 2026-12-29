// Isolated browser checks for phase 2.7.8g (localhost:4184 only, fixture bell-278f-qa.charx).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {saveProject,openProject} from '/src/core/project.ts';
import {assetMeta} from '/src/core/assetMeta.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync,unzipSync,strToU8,strFromU8} from '/node_modules/fflate/esm/browser.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const META_PREFIX = 'byobu:asset-meta:v1:';

async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    let value;
    try { value = await fn(); } catch { value = null; }
    if (value) return value;
    await sleep(40);
  }
  throw Error('timeout: ' + label);
}
const pane = () => document.querySelector('aside.sound-editor.material-pane');
const byLabel = (root, label) => [...(root?.querySelectorAll('[aria-label]') ?? [])]
  .find(el => el.getAttribute('aria-label') === label);
const batchEl = () => pane()?.querySelector('.sound-batch') ?? null;
const alerts = root => [...(root?.querySelectorAll('[role=alert]') ?? [])].map(el => el.textContent ?? '');
const rows = () => [...(pane()?.querySelectorAll('.sound-asset-list > div') ?? [])];
const rowButtons = root => [...(root?.querySelectorAll('button') ?? [])];
function setValue(el, value) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}
function keyEscape(el) {
  el.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
}
function pickFiles(input, files) {
  const dt = new DataTransfer();
  for (const file of files) dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
}
function makeWav(totalBytes = 64) {
  const size = Math.max(44, totalBytes);
  const buffer = new ArrayBuffer(size);
  const view = new DataView(buffer);
  const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  write(0, 'RIFF'); view.setUint32(4, size - 8, true); write(8, 'WAVE');
  write(12, 'fmt '); view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, 'data'); view.setUint32(40, size - 44, true);
  return new Uint8Array(buffer);
}
async function clearAll() {
  useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null});
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch {}
}
async function projectJson(blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return {files, text: strFromUtf8(files['project.json']), json: JSON.parse(strFromUtf8(files['project.json']))};
}
const strFromUtf8 = bytes => new TextDecoder().decode(bytes);

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated meta282 origin http://localhost:4184');
  const initial = await Promise.all(db.tables.map(t => t.count()));
  if (initial.some(Boolean)) throw Error('meta282 requires an empty isolated DB');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const pageErrors = [];
  const onError = e => pageErrors.push(String(e.message ?? e.error ?? e));
  window.addEventListener('error', onError);
  const origDecode = OfflineAudioContext.prototype.decodeAudioData;
  const origCreate = URL.createObjectURL;
  const origSetItem = Storage.prototype.setItem;
  try {
    // ---------- Real fixture ----------
    const response = await fetch(fixtureUrl);
    if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
    const fixtureBytes = new Uint8Array(await response.arrayBuffer());
    const {id} = await parseAndStoreCharx(new File([fixtureBytes], 'bell-278f-qa.charx'));
    const fixtureAssets = await db.assets.where('cartridgeId').equals(id).toArray();
    ok('fixture imported', fixtureAssets.length > 5, String(fixtureAssets.length));
    await db.assets.bulkAdd([
      {cartridgeId: id, name: 'meta282a', mime: 'audio/wav', blob: new Blob([new Uint8Array(2)], {type: 'audio/wav'})},
      {cartridgeId: id, name: 'meta282b', mime: 'audio/wav', blob: new Blob([new Uint8Array(2)], {type: 'audio/wav'})},
    ]);
    const fixtureWork = await db.cartridges.get(id);
    fixtureWork.assetCount = await db.assets.where('cartridgeId').equals(id).count();
    await db.cartridges.put(fixtureWork);
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar');
    const materialButton = document.querySelector('.byobu-viewer-bar button[aria-label="素材"]');
    materialButton.click();
    await waitFor(() => pane(), 'material pane');
    await waitFor(() => rows().length > 0, 'asset rows');

    // ---------- Annotation limits, legacy oversize, errors, Esc focus ----------
    const firstRow = rows()[0];
    const editBtn = rowButtons(firstRow).find(b => (b.getAttribute('aria-label') ?? '').startsWith('表示名・メモを編集：'));
    ok('edit button found on first asset row', !!editBtn);
    const assetName = editBtn.getAttribute('aria-label').slice('表示名・メモを編集：'.length);
    editBtn.click();
    let annotation = await waitFor(() => rows()[0].querySelector('.sound-annotation'), 'annotation open');
    const aliasInput = annotation.querySelector('input');
    const memoInput = annotation.querySelector('textarea');
    ok('annotation alias input maxLength is 200', aliasInput.maxLength === 200, String(aliasInput.maxLength));
    ok('annotation memo textarea maxLength is 4000', memoInput.maxLength === 4000, String(memoInput.maxLength));
    ok('annotation save button label stays generic 保存',
      [...annotation.querySelectorAll('button')].some(b => b.textContent === '保存'));
    // Legacy oversized annotation already in storage must stay visible, not truncated.
    const metaKey = META_PREFIX + JSON.stringify(id) + ':' + assetName;
    const legacyAlias = 'あ'.repeat(201);
    const legacyMemo = 'め'.repeat(4001);
    localStorage.setItem(metaKey, JSON.stringify({alias: legacyAlias, memo: legacyMemo}));
    [...annotation.querySelectorAll('button')].find(b => b.textContent === 'キャンセル').click();
    await waitFor(() => !rows()[0]?.querySelector('.sound-annotation'), 'annotation canceled');
    byLabel(rows()[0], `表示名・メモを編集：${assetName}`).click();
    annotation = await waitFor(() => rows()[0].querySelector('.sound-annotation'), 'annotation reopened');
    ok('legacy oversize alias is shown intact', annotation.querySelector('input').value.length === 201, String(annotation.querySelector('input').value.length));
    ok('legacy oversize memo is shown intact', annotation.querySelector('textarea').value.length === 4001, String(annotation.querySelector('textarea').value.length));
    [...annotation.querySelectorAll('button')].find(b => b.textContent === '保存').click();
    await waitFor(() => alerts(annotation).some(t => t.includes(assetName)), 'legacy oversize named error');
    const limitMessage = alerts(annotation).join('\n');
    ok('oversize save error names asset and limit',
      limitMessage.includes(assetName) && limitMessage.includes('表示名') && limitMessage.includes('200') && limitMessage.includes('201') && limitMessage.includes('短く'),
      limitMessage);
    ok('oversize save did not truncate stored legacy value', localStorage.getItem(metaKey) === JSON.stringify({alias: legacyAlias, memo: legacyMemo}));
    ok('annotation stays open after validation error', !!rows()[0]?.querySelector('.sound-annotation'));

    // Shorten to valid values, then force a quota failure: generic 保存 error label is kept.
    setValue(annotation.querySelector('input'), '短い表示名');
    setValue(annotation.querySelector('textarea'), '短いメモ');
    await sleep(40);
    let quotaBlocked = 0;
    Storage.prototype.setItem = function (key, value) {
      if (key === metaKey) {
        quotaBlocked++;
        throw new DOMException('quota exceeded', 'QuotaExceededError');
      }
      return origSetItem.call(this, key, value);
    };
    try {
      [...annotation.querySelectorAll('button')].find(b => b.textContent === '保存').click();
      await waitFor(() => alerts(annotation).length > 0, 'quota alert');
      ok('storage failure keeps generic 保存 error label',
        alerts(annotation).includes('保存できませんでした。ブラウザの空き容量と保存設定を確認してください。'),
        JSON.stringify(alerts(annotation)));
      ok('quota failure was exercised', quotaBlocked === 1, String(quotaBlocked));
    } finally {
      Storage.prototype.setItem = origSetItem;
    }

    // Esc while focus is outside the annotation cancels only the annotation.
    const search = pane().querySelector('input[type="search"]');
    search.focus();
    keyEscape(search);
    await waitFor(() => !rows()[0]?.querySelector('.sound-annotation'), 'annotation closed by Escape from search focus');
    ok('Escape from outside annotation keeps material pane open', !!pane());

    // Valid save clears annotation and stores trimmed value.
    localStorage.removeItem(metaKey);
    byLabel(rows()[0], `表示名・メモを編集：${assetName}`).click();
    annotation = await waitFor(() => rows()[0].querySelector('.sound-annotation'), 'annotation reopened for save');
    setValue(annotation.querySelector('input'), '境界表示名');
    await sleep(30);
    [...annotation.querySelectorAll('button')].find(b => b.textContent === '保存').click();
    await waitFor(() => !rows()[0]?.querySelector('.sound-annotation'), 'annotation saved');
    ok('valid annotation saved and readable', assetMeta(id, assetName).alias === '境界表示名');
    localStorage.removeItem(metaKey);

    // ---------- Single replacement: stale probe after Esc/cancel is discarded ----------
    const audioAsset = fixtureAssets.find(a => a.name === 'heavy')
      ?? fixtureAssets.find(a => a.mime.startsWith('audio/') && !a.name.startsWith('meta282'));
    ok('fixture audio asset found', !!audioAsset);
    byLabel(pane(), `置き換え：${audioAsset.name}`).click();
    const replacePanel = await waitFor(() => pane().querySelector('.sound-replace'), 'replace panel');
    let decodeCalls = 0;
    OfflineAudioContext.prototype.decodeAudioData = function () {
      decodeCalls++;
      return new Promise(resolve => setTimeout(() => resolve({duration: 600}), 450));
    };
    const replaceInput = replacePanel.querySelector('input[type=file]');
    pickFiles(replaceInput, [new File([makeWav(64)], 'probe.wav', {type: 'audio/wav'})]);
    await waitFor(() => replacePanel.textContent.includes('ファイルを確認中'), 'probing started');
    let createdUrls = 0;
    URL.createObjectURL = function (blob) {
      createdUrls++;
      return origCreate.call(URL, blob);
    };
    try {
      const search2 = pane().querySelector('input[type="search"]');
      search2.focus();
      keyEscape(search2);
      await waitFor(() => !pane().querySelector('.sound-replace'), 'replace closed by Escape from outside focus');
      ok('Escape during probe keeps material pane open', !!pane());
      await sleep(650);
      ok('stale probe did not create preview URL after cancel', createdUrls === 0, String(createdUrls));
      ok('stale probe resolution was exercised', decodeCalls === 1, String(decodeCalls));
    } finally {
      URL.createObjectURL = origCreate;
      OfflineAudioContext.prototype.decodeAudioData = origDecode;
    }

    // ---------- Batch replacement: 10 minute budget boundary + stuck recovery ----------
    byLabel(pane(), '一括差し替えを開く').click();
    let batch = await waitFor(() => batchEl(), 'batch panel');
    const durations = new Map([[1000, 600000], [999, 600000], [500, 1000]]);
    OfflineAudioContext.prototype.decodeAudioData = async function (buffer) {
      return {duration: (durations.get(buffer.byteLength) ?? 1000) / 1000};
    };
    try {
      const filesInput = batch.querySelector('input[type=file][aria-label="一括差し替えファイル"]');
      pickFiles(filesInput, [
        new File([makeWav(1000)], 'meta282a.wav', {type: 'audio/wav'}),
        new File([makeWav(500)], 'meta282b.wav', {type: 'audio/wav'}),
      ]);
      await waitFor(() => {
        const list = [...batch.querySelectorAll('.sound-batch-row')];
        return list.length === 2 && list.every(r => r.dataset.state === 'ready');
      }, 'two audio rows ready');
      const rowA = () => batch.querySelector('.sound-batch-row[data-file="meta282a.wav"]');
      const rowB = () => batch.querySelector('.sound-batch-row[data-file="meta282b.wav"]');
      ok('10 minute first file stays ready (not row error)', rowA()?.dataset.state === 'ready', rowA()?.dataset.state);
      ok('second file is prepared instead of sticky row error', rowB()?.dataset.state === 'ready', rowB()?.dataset.state);
      const budgetText = alerts(batch).join('\n');
      ok('over-budget total is reported as budget error', budgetText.includes('10分を超えます'), budgetText);
      ok('over-budget keeps confirm disabled', byLabel(batch, '一括差し替えの確認へ')?.disabled === true);
      byLabel(batch, '一括から外す：meta282a.wav').click();
      await waitFor(() => alerts(batch).length === 0 && byLabel(batch, '一括差し替えの確認へ')?.disabled === false, 'budget recovered after removing long file');
      ok('removal recovers confirm without stuck row error', rowB()?.dataset.state === 'ready', rowB()?.dataset.state);
      // Exactly 600000ms is allowed.
      byLabel(batch, '一括から外す：meta282b.wav').click();
      await waitFor(() => batch.querySelectorAll('.sound-batch-row').length === 0, 'rows cleared');
      pickFiles(batch.querySelector('input[type=file][aria-label="一括差し替えファイル"]'), [
        new File([makeWav(999)], 'meta282a.wav', {type: 'audio/wav'}),
      ]);
      await waitFor(() => batch.querySelector('.sound-batch-row[data-file="meta282a.wav"]')?.dataset.state === 'ready', 'exact 600000ms ready');
      ok('600000ms exactly is within the 10 minute budget',
        alerts(batch).length === 0 && byLabel(batch, '一括差し替えの確認へ')?.disabled === false,
        JSON.stringify(alerts(batch)));
      byLabel(batch, '一括差し替えパネルを閉じる').click();
      await waitFor(() => !batchEl(), 'batch closed');
      byLabel(pane(), '一括差し替えを開く').click();
      batch = await waitFor(() => batchEl(), 'batch reopened for folder check');
    } finally {
      OfflineAudioContext.prototype.decodeAudioData = origDecode;
    }

    // ---------- Project import warnings + legacy oversize save rejection ----------
    const smallId = 'meta282-small';
    await db.cartridges.add({
      id: smallId, name: 'Small', fileName: 'small.charx', importedAt: 1, assetCount: 1,
      card: {data: {name: 'Small'}},
    });
    await db.assets.add({
      cartridgeId: smallId, name: 'pic', mime: 'image/png',
      blob: new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], {type: 'image/png'}),
    });
    const smallKey = META_PREFIX + JSON.stringify(smallId) + ':pic';
    localStorage.setItem(smallKey, JSON.stringify({alias: 'あ'.repeat(201), memo: 'め'.repeat(4001)}));
    let saveErr = '';
    try { await saveProject(smallId, false, {aliases: true, memos: true}); }
    catch (e) { saveErr = String(e?.message ?? e); }
    ok('saveProject legacy oversize rejects with asset name and limit',
      saveErr.includes('pic') && saveErr.includes('表示名') && saveErr.includes('200') && saveErr.includes('201') && saveErr.includes('短く'),
      saveErr);
    ok('saveProject rejection did not truncate legacy storage',
      localStorage.getItem(smallKey) === JSON.stringify({alias: 'あ'.repeat(201), memo: 'め'.repeat(4001)}));
    localStorage.removeItem(smallKey);

    const baseBlob = await saveProject(smallId, false, {aliases: false, memos: false});
    const baseInfo = await projectJson(baseBlob);
    const tamperedJson = {
      ...baseInfo.json,
      meta: {
        aliases: {pic: 'G'.repeat(201), ghost: 'H'.repeat(201)},
        memos: {pic: 'M'.repeat(4001)},
      },
    };
    const tamperedZip = {...baseInfo.files, 'project.json': strToU8(JSON.stringify(tamperedJson))};
    const tamperedOpened = await openProject(new File([zipSync(tamperedZip)], 'tampered.byobu'));
    const warning = String(tamperedOpened.warning ?? '');
    ok('project import returns a warning for skipped oversize annotations',
      warning.includes('pic') && warning.includes('表示名') && warning.includes('200') && warning.includes('201') &&
      warning.includes('メモ') && warning.includes('4000') && warning.includes('4001') && warning.includes('取り込ま'),
      warning);
    ok('project import warning does not leak oversized values or ghost names',
      !warning.includes('G'.repeat(20)) && !warning.includes('M'.repeat(20)) && !warning.includes('ghost'));
    ok('oversize legacy project annotation is dropped, not truncated',
      assetMeta(tamperedOpened.id, 'pic').alias === '' && assetMeta(tamperedOpened.id, 'pic').memo === '');

    ok('no page errors', pageErrors.length === 0, pageErrors.join('; '));
  } catch (e) {
    failed.push('unexpected: ' + String(e?.message ?? e));
  } finally {
    OfflineAudioContext.prototype.decodeAudioData = origDecode;
    URL.createObjectURL = origCreate;
    Storage.prototype.setItem = origSetItem;
    window.removeEventListener('error', onError);
    localStorage.removeItem(META_PREFIX + JSON.stringify('meta282-small') + ':pic');
  }
  return {failed};
}

export async function folderPick() {
  const batch = await waitFor(() => batchEl(), 'batch panel for folder pick');
  const input = await waitFor(() => batch.querySelector('input[type=file][aria-label="一括差し替えフォルダ"]'), 'folder input');
  const files = ['meta282folder/dirA/se.wav', 'meta282folder/dirB/se.wav'].map(rel => {
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'se.wav', {type: 'audio/wav'});
    Object.defineProperty(file, 'webkitRelativePath', {value: rel, configurable: true});
    return file;
  });
  const dt = new DataTransfer();
  for (const file of files) dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
  return {ok: true};
}

export async function folderCheck(fragments = []) {
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    const batch = await waitFor(() => batchEl(), 'batch panel for folder check');
    await waitFor(() => batch.querySelectorAll('.sound-batch-row').length === 2, 'two same-name folder rows');
    const list = [...batch.querySelectorAll('.sound-batch-row')];
    const orders = list.map(r => r.dataset.sameName).sort();
    ok('duplicate file names are identified by ordinal', JSON.stringify(orders) === JSON.stringify(['1/2', '2/2']), JSON.stringify(orders));
    ok('visible ordinal labels distinguish rows',
      list.every((r, i) => r.textContent.includes(`同名ファイル ${i + 1}/2`)),
      list.map(r => r.textContent.slice(0, 120)).join(' | '));
    ok('row aria-labels include the ordinal',
      list.every((r, i) => (r.getAttribute('aria-label') ?? '').includes(`同名ファイル ${i + 1}/2`)),
      list.map(r => r.getAttribute('aria-label')).join(' | '));
    ok('ordinal note explains that paths are not shown',
      (batch.textContent ?? '').includes('フォルダ名やパスを表示せず'));
    ok('duplicate rows stay unresolved without auto assignment',
      list.every(r => r.dataset.state === 'idle' && r.dataset.target === ''));
    const dump = document.documentElement.outerHTML.replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      + '\n' + document.body.innerText + '\n' + JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
    for (const fragment of fragments) {
      ok(`DOM/storage does not expose path fragment: ${fragment}`, !dump.includes(fragment));
    }
  } catch (e) {
    failed.push('unexpected: ' + String(e?.message ?? e));
  }
  return {failed};
}

export async function cleanup() {
  await clearAll();
  return {ok: true};
}

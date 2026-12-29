// Isolated real-UI browser checks for deleted-line asset reference protection (localhost:4185).
// Fixture: bell-287-qa.charx (row 7 CG art asset "entrance").
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {deleteUnusedAsset} from '/src/core/assetTrash.ts';

const ORIGIN = 'http://localhost:4185';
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
const scriptPanel = () => document.querySelector('dialog.script-editor');
const materialPane = () => document.querySelector('aside.sound-editor.material-pane');
const byLabel = (root, label) => [...(root?.querySelectorAll('button') ?? [])]
  .find(b => b.getAttribute('aria-label') === label);
const rowFor = name => {
  const el = materialPane();
  if (!el) return null;
  const b = byLabel(el, `置き換え：${name}`) || byLabel(el, `削除：${name}`);
  return b?.closest('.sound-asset-list > div') ?? null;
};
const trashRow = name => {
  const el = materialPane();
  if (!el) return null;
  return byLabel(el, `元に戻す：${name}`)?.closest('.sound-trash-row') ?? null;
};
const replacePanel = name => [...(materialPane()?.querySelectorAll('.sound-replace') ?? [])]
  .find(el => byLabel(el, `置き換えを実行：${name}`));
const structureDialog = () => scriptPanel()?.querySelector('[data-structure-dialog][data-kind="delete"]');
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const text = (el) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
function pickFile(input, data, name, type) {
  const dt = new DataTransfer();
  dt.items.add(new File([data], name, {type}));
  input.files = dt.files;
  input.dispatchEvent(new Event('change', {bubbles: true}));
}
async function makePng(width = 64, height = 48, color = '#cc3344') {
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, width, height);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 10, 10);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  return {bytes: new Uint8Array(await blob.arrayBuffer()), blob};
}
async function rejectMessage(fn) {
  try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
}

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [],
    error: null, notice: null, loading: false,
  });
  await sleep(200);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input');
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const data = new Uint8Array(await res.arrayBuffer());
  const dt = new DataTransfer();
  dt.items.add(new File([data], 'bell-287-qa.charx', {type: 'application/octet-stream'}));
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 30000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge');
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines');
  await sleep(250);
  return active;
}

async function openMaterials() {
  const btn = barBtn('素材');
  if (!btn) throw Error('素材 button missing');
  btn.click();
  const pane = await waitFor(() => materialPane(), 'material pane');
  await waitFor(() => pane.querySelector('.sound-asset-list > div'), 'asset rows');
  return pane;
}

async function deleteBellRow7CgDrop() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  btn.click();
  const panel = await waitFor(() => scriptPanel(), 'script panel');
  await sleep(160);
  const lineSpan = document.querySelector('.byobu-chat-scroll [data-line="6"] .audio-line');
  if (!lineSpan) throw Error('row 7 span missing');
  lineSpan.click();
  await sleep(120);
  const open = panel.querySelector('[data-delete-open]');
  if (!open) throw Error('delete open missing');
  open.click();
  const d = await waitFor(() => structureDialog(), 'delete dialog');
  const impacts = [...d.querySelectorAll('[data-impact]')];
  const cg = impacts.find(el => el.dataset.impactKind === 'cg');
  if (!cg) throw Error('CG impact missing');
  // Explicitly choose drop for CG; every other anchor also drops for determinism.
  for (const item of impacts) {
    const drop = item.querySelector('[data-impact-drop]');
    if (drop && !drop.checked) { drop.click(); await sleep(40); }
  }
  const cgDrop = cg.querySelector('[data-impact-drop]');
  if (!cgDrop?.checked) throw Error('CG drop was not selected');
  await sleep(160);
  // Concurrent offstage-speaker warning (row 7 enters onyx) requires explicit opt-in before confirming.
  const optin = d.querySelector('[data-offstage-optin]');
  if (optin && !optin.checked) { optin.click(); await sleep(160); }
  const confirmBtn = d.querySelector('[data-structure-confirm]');
  if (confirmBtn?.disabled) {
    const state = [...d.querySelectorAll('[data-impact]')].map(item => ({
      key: item.dataset.impact,
      kind: item.dataset.impactKind,
      next: item.querySelector('[data-impact-next]')?.checked,
      drop: item.querySelector('[data-impact-drop]')?.checked,
      nextDisabled: item.querySelector('[data-impact-next]')?.disabled,
    }));
    throw Error('delete confirm disabled: ' + JSON.stringify({state, preview: d.querySelector('[data-structure-preview]')?.textContent, error: d.querySelector('[data-structure-error]')?.textContent, optin: !!optin}));
  }
  d.querySelector('[data-structure-confirm]').click();
  await waitFor(() => !structureDialog() || !!structureDialog()?.querySelector('[data-structure-error]'), 'delete response', 15000);
  if (structureDialog()) {
    const d2 = structureDialog();
    throw Error('delete failed: ' + (d2.querySelector('[data-structure-error]')?.textContent ?? '') + ' | preview=' + (d2.querySelector('[data-structure-preview]')?.textContent ?? ''));
  }
  await waitFor(async () => ((await db.cartridges.get(useViewerStore.getState().activeCartridge.id))
    .card.data.extensions.byobu.lines.length === 13), '13 lines persisted');
  await sleep(120);
  return {cgDrop};
}

export async function exercise(fixtureUrl) {
  if (location.origin !== ORIGIN) throw Error('Use isolated origin ' + ORIGIN);
  const failed = [];
  const checks = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(name + (detail ? `: ${detail}` : ''));
  };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const original = structuredClone((await db.cartridges.get(id)).card.data.extensions.byobu);
    const oldLine7 = original.lines[6];
    const voice7 = oldLine7.audioParts?.[0];
    ok('fixture row 7 has CG art asset entrance', oldLine7.art?.asset === 'entrance', JSON.stringify(oldLine7.art));
    ok('fixture row 7 has embedded audioParts ref', typeof voice7 === 'string' && voice7.length > 0);
    ok('fixture asset entrance exists', !!(await db.assets.get([id, 'entrance'])));

    // ---------- actual UI: delete Bell row 7 with CG drop ----------
    await deleteBellRow7CgDrop();
    const archived = await db.lineTrash.where('owner').equals(id).toArray();
    ok('one deleted line archived', archived.length === 1, JSON.stringify(archived.map(r => r.id)));
    const meta = archived[0];
    ok('archived metadata keeps CG art.asset after cg drop', meta?.line?.art?.asset === 'entrance', JSON.stringify(meta?.line?.art));
    ok('archived metadata keeps audioParts ref', Array.isArray(meta?.line?.audioParts) && meta.line.audioParts.includes(voice7));
    const liveAfterDelete = (await db.cartridges.get(id)).card.data.extensions.byobu;
    ok('live script CG dropped', !JSON.stringify(liveAfterDelete.lines).includes('"entrance"'), JSON.stringify(liveAfterDelete.lines.map(l => l.art?.asset ?? null)));
    ok('card no longer references entrance live', !JSON.stringify(liveAfterDelete).includes('"entrance"'));
    const metaText = String(meta?.text ?? '');
    if (!meta) throw Error('archived record missing; cannot continue');

    // Close script editor, open real 素材管理 UI.
    byLabel(scriptPanel(), '台本編集を閉じる').click();
    await waitFor(() => !scriptPanel(), 'script panel closed');
    await openMaterials();
    await waitFor(() => rowFor('entrance'), 'entrance row in inventory');
    await waitFor(() => rowFor(voice7), 'voice7 row in inventory');

    // Archived-only CG asset (entrance) and archived audioParts asset (voice7).
    let entRow = rowFor('entrance');
    ok('entrance live count is 0', entRow.dataset.liveRefs === '0', entRow.dataset.liveRefs);
    ok('entrance deleted-line count is 1', entRow.dataset.deletedRefs === '1', entRow.dataset.deletedRefs);
    ok('entrance not marked shared', entRow.dataset.sharedRefs === 'false', entRow.dataset.sharedRefs);
    const countsText = text(entRow.querySelector('[data-ref-counts]'));
    ok('inventory shows live + deleted counts for CG asset',
      countsText.includes('使用中 0件') && countsText.includes('台本 0行') && countsText.includes('削除した行 1件') && countsText.includes('一枚絵'), countsText);
    const entDel = byLabel(entRow, '削除：entrance');
    ok('archived-referenced CG delete disabled', entDel?.disabled === true);
    ok('CG delete title explains deleted-line count and kind',
      (entDel?.title ?? '').includes('削除した行') && (entDel?.title ?? '').includes('1件') && (entDel?.title ?? '').includes('一枚絵'),
      entDel?.title);
    ok('inventory row does not expose deleted line body', !metaText || !text(entRow).includes(metaText), metaText.slice(0, 20));
    const voiceRow = rowFor(voice7);
    ok('archived audioParts ref counted for voice asset', voiceRow.dataset.deletedRefs === '1' && voiceRow.dataset.liveRefs === '0',
      JSON.stringify({live: voiceRow.dataset.liveRefs, deleted: voiceRow.dataset.deletedRefs}));
    ok('archived audioParts ref shows kind', text(voiceRow.querySelector('[data-ref-counts]')).includes('台詞音声'),
      text(voiceRow.querySelector('[data-ref-counts]')));
    ok('archived audioParts delete disabled', byLabel(voiceRow, `削除：${voice7}`)?.disabled === true);

    // Core guard rejects both with metadata counts, without DB side effects.
    const trashBefore = await db.assetTrash.where('owner').equals(id).count();
    const coreEntErr = await rejectMessage(() => deleteUnusedAsset(id, 'entrance', []));
    ok('core rejects archived CG deletion', coreEntErr.includes('削除した行') && coreEntErr.includes('1件') && coreEntErr.includes('一枚絵'), coreEntErr);
    const coreVoiceErr = await rejectMessage(() => deleteUnusedAsset(id, voice7, []));
    ok('core rejects archived audioParts deletion', coreVoiceErr.includes('削除した行') && coreVoiceErr.includes('台詞音声'), coreVoiceErr);
    ok('rejected deletes keep assets', !!(await db.assets.get([id, 'entrance'])) && !!(await db.assets.get([id, voice7])));
    ok('rejected deletes keep asset trash count', await db.assetTrash.where('owner').equals(id).count() === trashBefore);

    // ---------- single replacement (option C): explicit warning, allowed, original preserved, restore swaps ----------
    const oldEntrance = await db.assets.get([id, 'entrance']);
    const oldEntranceBytes = await bytes(oldEntrance.blob);
    byLabel(entRow, '置き換え：entrance').click();
    const panel = await waitFor(() => replacePanel('entrance'), 'single replace panel');
    const warn = panel.querySelector('[data-ref-warning="single"]');
    ok('single replace warning visible before file pick', !!warn);
    ok('single warning attributes carry counts',
      warn?.dataset.deletedRefs === '1' && warn?.dataset.liveRefs === '0' && warn?.dataset.sharedRefs === 'false',
      JSON.stringify(warn?.dataset));
    const warnText = text(warn);
    ok('single warning states deleted count and kind', warnText.includes('削除した行 1件（一枚絵）'), warnText);
    ok('single warning states rename-free effect on deleted line restore', warnText.includes('素材名') && warnText.includes('新しい素材'), warnText);
    ok('single warning states originals preserved in trash + swap restore',
      warnText.includes('元の素材') && warnText.includes('ごみ箱') && warnText.includes('入れ替わ') && warnText.includes('元に戻す') && warnText.includes('復元'), warnText);
    const fileInput = panel.querySelector('input[type=file]');
    const confirmBtn = byLabel(panel, '置き換えを実行：entrance');
    ok('single warning appears before file input and confirm',
      !!warn && !!(warn.compareDocumentPosition(fileInput) & Node.DOCUMENT_POSITION_FOLLOWING)
      && !!(warn.compareDocumentPosition(confirmBtn) & Node.DOCUMENT_POSITION_FOLLOWING));
    const png1 = await makePng(64, 48, '#cc3344');
    pickFile(fileInput, png1.bytes, 'entrance.png', 'image/png');
    await waitFor(() => !confirmBtn.disabled, 'single confirm enabled');
    confirmBtn.click();
    await waitFor(() => !replacePanel('entrance'), 'single replace panel closed');
    await waitFor(async () => {
      const rec = await db.assets.get([id, 'entrance']);
      return rec && rec.mime === 'image/png' && same(await bytes(rec.blob), png1.bytes);
    }, 'entrance replaced in DB');
    const trashAfterSingle = await db.assetTrash.where('owner').equals(id).toArray();
    const singleTrash = trashAfterSingle.find(r => r.name === 'entrance');
    ok('single replace preserves original in trash', singleTrash?.reason === 'replace' && same(await bytes(singleTrash.blob), oldEntranceBytes)
      && singleTrash.blob.type === oldEntrance.mime, JSON.stringify({reason: singleTrash?.reason, type: singleTrash?.blob?.type}));
    ok('single replace keeps archived line reference intact', (await db.lineTrash.get(meta.id))?.line?.art?.asset === 'entrance');
    await waitFor(() => rowFor('entrance'), 'entrance row after single replace');
    entRow = rowFor('entrance');
    ok('delete still disabled after single replace', byLabel(entRow, '削除：entrance')?.disabled === true);
    ok('deleted count still shown after single replace', entRow.dataset.deletedRefs === '1' && text(entRow.querySelector('[data-ref-counts]')).includes('削除した行 1件'));

    // Restore single original through the real trash UI: original comes back, replaced current swaps into trash.
    await waitFor(() => trashRow('entrance'), 'trash row entrance');
    byLabel(trashRow('entrance'), '元に戻す：entrance').click();
    await waitFor(async () => {
      const rec = await db.assets.get([id, 'entrance']);
      return rec && same(await bytes(rec.blob), oldEntranceBytes) && rec.mime === oldEntrance.mime;
    }, 'entrance original restored');
    await waitFor(async () => {
      const row = await db.assetTrash.get(singleTrash.id);
      return row && same(await bytes(row.blob), png1.bytes) && row.blob.type === 'image/png';
    }, 'replaced current swapped into trash');
    ok('single restore keeps trash count (no data loss)', await db.assetTrash.where('owner').equals(id).count() === trashAfterSingle.length);
    ok('restore keeps archived line reference intact', (await db.lineTrash.get(meta.id))?.line?.art?.asset === 'entrance');

    // ---------- batch replacement (option C): row tag + explicit warning before confirm, allowed, swap restore ----------
    const png2 = await makePng(48, 40, '#2277cc');
    byLabel(materialPane(), '一括差し替えを開く').click();
    const batch = await waitFor(() => materialPane().querySelector('section.sound-batch'), 'batch panel');
    const batchInput = batch.querySelector('input[aria-label="一括差し替えファイル"]');
    pickFile(batchInput, png2.bytes, 'entrance.png', 'image/png');
    const batchRow = await waitFor(() => materialPane().querySelector('.sound-batch-row[data-target="entrance"][data-state="ready"]'), 'batch row ready');
    const tag = batchRow.querySelector('[data-batch-ref-tag="entrance"]');
    ok('batch edit row marks archived reference', !!tag && tag.dataset.deletedRefs === '1' && tag.dataset.sharedRefs === 'false', text(batchRow));
    ok('batch row tag states count and kind', text(tag).includes('削除した行 1件') && text(tag).includes('一枚絵'), text(tag));
    byLabel(materialPane(), '一括差し替えの確認へ').click();
    const confirm = await waitFor(() => materialPane().querySelector('.sound-batch-confirm'), 'batch confirm step');
    const batchWarn = confirm.querySelector('[data-ref-warning="batch"]');
    ok('batch confirm shows explicit reference warning', !!batchWarn);
    ok('batch warning attributes carry affected/deleted counts',
      batchWarn?.dataset.affectedCount === '1' && batchWarn?.dataset.deletedRefs === '1' && batchWarn?.dataset.sharedRefs === 'false',
      JSON.stringify(batchWarn?.dataset));
    const batchWarnText = text(batchWarn);
    ok('batch warning states affected asset, count and kind',
      batchWarnText.includes('削除した行が参照している素材 1件') && batchWarnText.includes('合計 1件') && batchWarnText.includes('entrance') && batchWarnText.includes('一枚絵'),
      batchWarnText);
    ok('batch warning states effects + preserved originals + swap restore',
      batchWarnText.includes('素材名') && batchWarnText.includes('新しい素材') && batchWarnText.includes('元の素材 1件')
      && batchWarnText.includes('ごみ箱') && batchWarnText.includes('まとめて元に戻す') && batchWarnText.includes('入れ替わ') && batchWarnText.includes('現在の素材') && batchWarnText.includes('復元'),
      batchWarnText);
    const batchConfirmBtn = byLabel(materialPane(), '一括差し替えを実行');
    ok('batch replacement stays allowed (option C)', batchConfirmBtn?.disabled === false);
    ok('batch warning appears before execute button',
      !!batchWarn && !!(batchWarn.compareDocumentPosition(batchConfirmBtn) & Node.DOCUMENT_POSITION_FOLLOWING));
    batchConfirmBtn.click();
    await waitFor(async () => {
      const rec = await db.assets.get([id, 'entrance']);
      return rec && same(await bytes(rec.blob), png2.bytes);
    }, 'entrance batch replaced in DB');
    const trashAfterBatch = await db.assetTrash.where('owner').equals(id).toArray();
    const batchTrash = trashAfterBatch.find(r => r.name === 'entrance' && !!r.groupId);
    ok('batch replace preserves original in grouped trash', !!batchTrash?.groupId && batchTrash.groupSize === 1
      && batchTrash.reason === 'replace' && same(await bytes(batchTrash.blob), oldEntranceBytes), JSON.stringify({groupId: batchTrash?.groupId, reason: batchTrash?.reason}));
    ok('batch replace keeps archived line reference intact', (await db.lineTrash.get(meta.id))?.line?.art?.asset === 'entrance');
    // Restore group: original returns, batch blob swaps into trash.
    const groupBtn = await waitFor(() => materialPane().querySelector('.sound-trash-group button[aria-label^="まとめて元に戻す"]'), 'group restore button');
    ok('batch trash group restore button available', !!groupBtn);
    groupBtn.click();
    await waitFor(async () => {
      const rec = await db.assets.get([id, 'entrance']);
      return rec && same(await bytes(rec.blob), oldEntranceBytes);
    }, 'batch original restored');
    await waitFor(async () => {
      const row = await db.assetTrash.get(batchTrash.id);
      return row && same(await bytes(row.blob), png2.bytes);
    }, 'batch current swapped into trash');
    ok('batch restore keeps archived line reference intact', (await db.lineTrash.get(meta.id))?.line?.art?.asset === 'entrance');

    // ---------- shared reference: live + archived line reference the same CG asset ----------
    byLabel(materialPane(), '閉じる').click();
    await waitFor(() => !materialPane(), 'material pane closed for shared setup');
    const rec = await db.cartridges.get(id);
    const sharedScript = rec.card.data.extensions.byobu;
    sharedScript.lines[0].art = {...(sharedScript.lines[0].art ?? {}), asset: 'entrance'};
    await db.cartridges.put(rec);
    useViewerStore.setState({activeCartridge: rec});
    await sleep(60);
    await openMaterials();
    await waitFor(() => rowFor('entrance')?.dataset.liveRefs !== '0' && rowFor('entrance')?.dataset.deletedRefs === '1', 'shared entrance row');
    const sharedRow = rowFor('entrance');
    ok('shared row marked shared', sharedRow.dataset.sharedRefs === 'true', sharedRow.dataset.sharedRefs);
    const sharedCounts = text(sharedRow.querySelector('[data-ref-counts]'));
    ok('shared row shows live + deleted counts', sharedCounts.includes('使用中 ') && !sharedCounts.includes('使用中 0件')
      && sharedCounts.includes('台本 1行')
      && sharedCounts.includes('削除した行 1件（一枚絵）') && sharedCounts.includes('共有参照'), sharedCounts);
    ok('shared row data attributes include live line count', sharedRow.dataset.liveLines === '1' && sharedRow.dataset.sharedRefs === 'true', JSON.stringify(sharedRow.dataset));
    const sharedDel = byLabel(sharedRow, '削除：entrance');
    ok('shared deletion disabled', sharedDel?.disabled === true);
    ok('shared delete title names both live and deleted refs',
      (sharedDel?.title ?? '').includes('使用中') && (sharedDel?.title ?? '').includes('削除した行') && (sharedDel?.title ?? '').includes('1件'),
      sharedDel?.title);
    const sharedCoreErr = await rejectMessage(() => deleteUnusedAsset(id, 'entrance', []));
    ok('core rejects shared live+archived deletion with both reasons',
      sharedCoreErr.includes('使用中') && sharedCoreErr.includes('削除した行') && sharedCoreErr.includes('1件'), sharedCoreErr);

    // Shared single replace warning.
    byLabel(sharedRow, '置き換え：entrance').click();
    const sharedPanel = await waitFor(() => replacePanel('entrance'), 'shared single replace panel');
    const sharedWarn = sharedPanel.querySelector('[data-ref-warning="single"]');
    ok('shared single warning marked shared and live refs',
      sharedWarn?.dataset.sharedRefs === 'true' && sharedWarn?.dataset.deletedRefs === '1' && sharedWarn?.dataset.liveRefs !== '0',
      JSON.stringify(sharedWarn?.dataset));
    ok('shared single warning states shared live count + deleted count',
      text(sharedWarn).includes('削除した行 1件（一枚絵）') && text(sharedWarn).includes('使用中') && text(sharedWarn).includes('共有'), text(sharedWarn));
    byLabel(sharedPanel, '置き換えをキャンセル：entrance').click();
    await waitFor(() => !replacePanel('entrance'), 'shared single panel closed');

    // Shared batch warning.
    byLabel(materialPane(), '一括差し替えを開く').click();
    const sharedBatch = await waitFor(() => materialPane().querySelector('section.sound-batch'), 'shared batch panel');
    const sharedBatchInput = sharedBatch.querySelector('input[aria-label="一括差し替えファイル"]');
    const png3 = await makePng(40, 32, '#aa7711');
    pickFile(sharedBatchInput, png3.bytes, 'entrance.png', 'image/png');
    const sharedBatchRow = await waitFor(() => materialPane().querySelector('.sound-batch-row[data-target="entrance"][data-state="ready"]'), 'shared batch row ready');
    const sharedTag = sharedBatchRow.querySelector('[data-batch-ref-tag="entrance"]');
    ok('shared batch row tag marks shared', !!sharedTag && sharedTag.dataset.sharedRefs === 'true' && text(sharedTag).includes('使用中と共有'), text(sharedTag));
    byLabel(materialPane(), '一括差し替えの確認へ').click();
    const sharedConfirm = await waitFor(() => materialPane().querySelector('.sound-batch-confirm'), 'shared batch confirm');
    const sharedBatchWarn = sharedConfirm.querySelector('[data-ref-warning="batch"]');
    ok('shared batch warning marked shared', sharedBatchWarn?.dataset.sharedRefs === 'true' && sharedBatchWarn?.dataset.affectedCount === '1',
      JSON.stringify(sharedBatchWarn?.dataset));
    ok('shared batch warning names shared live refs',
      text(sharedBatchWarn).includes('削除した行 1件（一枚絵）') && text(sharedBatchWarn).includes('使用中') && text(sharedBatchWarn).includes('共有'), text(sharedBatchWarn));
    ok('shared batch replacement stays allowed', byLabel(materialPane(), '一括差し替えを実行')?.disabled === false);
    byLabel(materialPane(), '一括差し替えパネルを閉じる').click();
    await waitFor(() => !materialPane().querySelector('section.sound-batch'), 'shared batch panel closed');

    // ---------- metadata-only archived refs: detachedAudioParts + image ----------
    byLabel(materialPane(), '閉じる').click();
    await waitFor(() => !materialPane(), 'material pane closed for metadata-only refs');
    await db.lineTrash.add({
      id: 'qa-metadata-refs-288',
      owner: id,
      index: 1,
      created: Date.now(),
      speaker: 'narrator',
      text: 'QA metadata row',
      line: {
        speaker: 'narrator',
        text: 'QA metadata row',
        detachedAudioParts: ['扉のきしみ'],
        image: 'clocktower',
      },
      takeCount: 0,
      memoCount: 0,
    });
    // No lineTrashAudio rows are created for this metadata-only row; the inventory must still protect them.
    ok('metadata-only archived row has no archived audio bytes',
      (await db.lineTrashAudio.where('trashId').equals('qa-metadata-refs-288').count()) === 0);
    await openMaterials();
    await waitFor(() => rowFor('clocktower')?.dataset.deletedRefs === '1', 'clocktower metadata ref row');
    await waitFor(() => rowFor('扉のきしみ')?.dataset.deletedRefs === '1', 'detached metadata ref row');
    const clockRow = rowFor('clocktower');
    ok('archived image reference counted and delete disabled',
      clockRow.dataset.deletedRefs === '1' && byLabel(clockRow, '削除：clocktower')?.disabled === true
      && text(clockRow.querySelector('[data-ref-counts]')).includes('削除した行 1件（画像）'),
      text(clockRow.querySelector('[data-ref-counts]')));
    ok('archived image delete title names kind',
      (byLabel(clockRow, '削除：clocktower')?.title ?? '').includes('削除した行') && (byLabel(clockRow, '削除：clocktower')?.title ?? '').includes('画像'),
      byLabel(clockRow, '削除：clocktower')?.title);
    const detachedRow = rowFor('扉のきしみ');
    ok('archived detachedAudioParts reference counted and delete disabled',
      detachedRow.dataset.deletedRefs === '1' && byLabel(detachedRow, '削除：扉のきしみ')?.disabled === true
      && text(detachedRow.querySelector('[data-ref-counts]')).includes('削除した行 1件（保留音声）'),
      text(detachedRow.querySelector('[data-ref-counts]')));
    const clockErr = await rejectMessage(() => deleteUnusedAsset(id, 'clocktower', []));
    ok('core rejects archived image ref deletion', clockErr.includes('削除した行') && clockErr.includes('画像'), clockErr);
    const detachedErr = await rejectMessage(() => deleteUnusedAsset(id, '扉のきしみ', []));
    ok('core rejects archived detached audio ref deletion', detachedErr.includes('削除した行') && detachedErr.includes('保留音声'), detachedErr);
    ok('metadata-only refs keep assets present',
      !!(await db.assets.get([id, 'clocktower'])) && !!(await db.assets.get([id, '扉のきしみ'])));

    return {failed, checks: checks.length};
  } catch (e) {
    failed.push('exception: ' + (e?.message ?? String(e)));
    return {failed, checks: checks.length};
  }
}

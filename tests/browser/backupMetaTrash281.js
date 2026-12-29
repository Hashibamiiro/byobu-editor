// Isolated browser checks for optional backup metadata/trash (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {
  exportBackup, exportLightBackup, openBackup, restoreOpenedBackup,
} from '/src/core/backup.ts';
import {assetMeta, saveAssetMeta} from '/src/core/assetMeta.ts';
import {restoreBatch} from '/src/core/batchAssets.ts';
import {groupTrashRows} from '/src/core/trashGroups.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync, unzipSync, strToU8, strFromU8} from 'fflate';

const PREFIX = 'byobu:asset-meta:v1:';
const ENC = new TextEncoder();
const DEC = new TextDecoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const imgBlob = (values) => new Blob([Uint8Array.of(...values)], {type: 'image/png'});
const makeWork = (id, extra = {}) => ({
  id, name: 'W' + id, fileName: id + '.charx', importedAt: 1, assetCount: 0,
  card: {data: {name: 'W' + id}}, ...extra,
});
const metaSnapshot = () => Object.fromEntries(
  Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).sort().map((k) => [k, localStorage.getItem(k)]),
);
const metaKeysFor = (id) => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX + JSON.stringify(id) + ':'));
const manifestOf = (u8) => JSON.parse(strFromU8(unzipSync(u8)['manifest.json']));
const fileOf = (u8, name = 'backup.zip', type = 'application/zip') => new File([u8], name, {type});

async function snapshot() {
  const [cartridges, assets, sessions, audio, prefs, trash] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.sessions.toArray(),
    db.audio.toArray(), db.prefs.toArray(), db.assetTrash.toArray(),
  ]);
  return {
    cartridges: cartridges.map((c) => ({
      id: c.id, name: c.name, fileName: c.fileName, importedAt: c.importedAt,
      assetCount: c.assetCount, card: c.card, sceneManifest: c.sceneManifest ?? null,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    assets: assets.map((a) => ({
      cartridgeId: a.cartridgeId, name: a.name, mime: a.mime, size: a.blob.size, type: a.blob.type,
    })).sort((a, b) => (a.cartridgeId + '\0' + a.name).localeCompare(b.cartridgeId + '\0' + b.name)),
    sessions: sessions.map((s) => ({
      id: s.id, cartridgeId: s.cartridgeId, title: s.title, updatedAt: s.updatedAt,
      fmIndex: s.fmIndex, messages: s.messages, scriptstate: s.scriptstate,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    audio: audio.map((r) => ({
      owner: r.owner, key: r.key, size: r.data.byteLength,
      head: [...new Uint8Array(r.data).slice(0, 8)],
    })).sort((a, b) => (a.owner + '\0' + a.key).localeCompare(b.owner + '\0' + b.key)),
    prefs: prefs.map((p) => ({key: p.key, value: p.value})).sort((a, b) => a.key.localeCompare(b.key)),
    trash: await Promise.all(trash.map(async (r) => ({
      id: r.id, owner: r.owner, name: r.name, created: r.created, reason: r.reason,
      alias: r.alias ?? null, memo: r.memo ?? null,
      groupId: r.groupId ?? null, groupSize: r.groupSize ?? null, groupIndex: r.groupIndex ?? null,
      size: r.blob.size, type: r.blob.type, bytes: [...await bytes(r.blob)],
    }))).then((rows) => rows.sort((a, b) => a.id.localeCompare(b.id))),
  };
}

async function clearAll() {
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [],
    error: null, notice: null, loading: false,
  });
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  await useViewerStore.getState().bootstrap();
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4183') throw Error('Use isolated backupMetaTrash281 origin http://localhost:4183');
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('backupMetaTrash281 requires an empty isolated DB');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(name + `: wrong error: ${msg}`);
    }
  };
  const sameState = async (snap, meta) =>
    JSON.stringify(await snapshot()) === JSON.stringify(snap) &&
    JSON.stringify(metaSnapshot()) === JSON.stringify(meta);

  try {
    // ================= Section 1: real fixture round-trip =================
    const response = await fetch(fixtureUrl);
    if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
    const fixtureBytes = new Uint8Array(await response.arrayBuffer());
    const {id: fixtureId} = await parseAndStoreCharx(new File([fixtureBytes], 'bell-277c-qa.charx'));
    const fixture = await db.cartridges.get(fixtureId);
    const fixtureAssets = await db.assets.where('cartridgeId').equals(fixtureId).toArray();
    ok('fixture imported with 65 assets', !!fixture && fixture.assetCount === 65 && fixtureAssets.length === 65, `${fixture?.assetCount}/${fixtureAssets.length}`);
    const [assetA, assetB, assetC] = fixtureAssets.map((a) => a.name);
    const originalAssetABytes = await bytes(fixtureAssets[0].blob);
    saveAssetMeta(fixtureId, assetA, {alias: 'FIX_ALIAS_281', memo: 'FIX_MEMO_281'});
    saveAssetMeta(fixtureId, assetB, {alias: '', memo: 'B_MEMO_ONLY_281'});
    saveAssetMeta(fixtureId, 'ghost-orphan-281', {alias: 'GHOST_ALIAS_281', memo: 'GHOST_MEMO_281'});

    const fixTrashRows = [
      {id: 'fix-trash-1', owner: fixtureId, name: assetA, blob: imgBlob([1, 2, 3, 4]), created: 1000, reason: 'replace', alias: 'TRASH_ALIAS_281', memo: 'TRASH_MEMO_281', groupId: 'fixture-group-orig-281', groupSize: 2, groupIndex: 0},
      {id: 'fix-trash-2', owner: fixtureId, name: assetB, blob: imgBlob([5, 6, 7, 8]), created: 1000, reason: 'replace', groupId: 'fixture-group-orig-281', groupSize: 2, groupIndex: 1},
      {id: 'fix-trash-3', owner: fixtureId, name: 'loose-281.png', blob: imgBlob([9, 10]), created: 900, reason: 'delete'},
    ];
    await db.assetTrash.bulkAdd(fixTrashRows);

    const workBId = 'work-b-281';
    await db.cartridges.add(makeWork(workBId, {name: 'Work B', assetCount: 1}));
    await db.assets.add({cartridgeId: workBId, name: 'pic.png', mime: 'image/png', blob: imgBlob([21, 22, 23])});
    saveAssetMeta(workBId, 'pic.png', {alias: 'B_ALIAS_281', memo: 'B_MEMO_281'});
    saveAssetMeta(workBId, 'ghost-b-281', {alias: 'GHOST_B_281', memo: ''});
    await db.assetTrash.add({id: 'b-trash-1', owner: workBId, name: 'pic.png', blob: imgBlob([31, 32, 33]), created: 1100, reason: 'delete', alias: 'B_TRASH_ALIAS_281', memo: 'B_TRASH_MEMO_281', groupId: 'b-group-orig-281', groupSize: 1, groupIndex: 0});

    // Default export: no metadata/trash, old fields only.
    const defRes = await exportBackup('full', {mode: 'single'});
    const defBytes = await bytes(defRes.parts[0].blob);
    const defM = manifestOf(defBytes);
    const trashOnly = await exportBackup('full',{includeTrash:true,includeMeta:false});
    const onlyText=JSON.stringify(manifestOf(await bytes(trashOnly.parts[0].blob)));
    ok('trash only excludes archived labels and memos',!onlyText.includes('TRASH_ALIAS_281')&&!onlyText.includes('TRASH_MEMO_281'));
    const defEntries = unzipSync(defBytes);
    const defText = strFromU8(defEntries['manifest.json']);
    ok('default manifest omits meta/trash fields', defM.includeMeta === undefined && defM.includeTrash === undefined && defM.meta === undefined && defM.trash === undefined, defText.slice(0, 200));
    ok('default zip has no trash entries', !Object.keys(defEntries).some((k) => k.startsWith('trash/')));
    for (const token of ['FIX_ALIAS_281', 'FIX_MEMO_281', 'B_MEMO_ONLY_281', 'TRASH_ALIAS_281', 'B_ALIAS_281', 'GHOST_ALIAS_281']) {
      ok(`default export leaks no ${token}`, !defText.includes(token));
    }
    const defOpened = await openBackup(fileOf(defBytes, defRes.parts[0].fileName));
    ok('default opened info flags false', defOpened.info.includeMeta === false && defOpened.info.includeTrash === false);
    ok('default opened counts zero', defOpened.info.metaCount === 0 && defOpened.info.trashCount === 0);

    const lightBlob = await exportLightBackup();
    const lightText = await lightBlob.text();
    const lightM = JSON.parse(lightText);
    ok('light export omits meta/trash', lightM.includeMeta === undefined && lightM.includeTrash === undefined && lightM.meta === undefined && lightM.trash === undefined);
    for (const token of ['FIX_ALIAS_281', 'TRASH_ALIAS_281', 'B_ALIAS_281']) ok(`light export leaks no ${token}`, !lightText.includes(token));
    const lightOpened = await openBackup(new File([lightText], 'light.json', {type: 'application/json'}));
    ok('light opened info flags false', lightOpened.info.includeMeta === false && lightOpened.info.includeTrash === false && lightOpened.info.metaCount === 0 && lightOpened.info.trashCount === 0);
    await reject('light rejects includeMeta', () => exportBackup('light', {mode: 'single', includeMeta: true}), /軽量/);
    await reject('light rejects includeTrash', () => exportBackup('light', {mode: 'single', includeTrash: true}), /軽量/);
    await reject('non-boolean includeMeta rejected', () => exportBackup('full', {mode: 'single', includeMeta: 'yes'}), /書き出し/);
    await reject('non-boolean includeTrash rejected', () => exportBackup('full', {mode: 'single', includeTrash: 1}), /書き出し/);

    // Full opt-in export includes both.
    const optRes = await exportBackup('full', {mode: 'single', includeMeta: true, includeTrash: true});
    const optBytes = await bytes(optRes.parts[0].blob);
    const optM = manifestOf(optBytes);
    const optEntries = unzipSync(optBytes);
    const optText = strFromU8(optEntries['manifest.json']);
    ok('opt-in manifest flags true', optM.includeMeta === true && optM.includeTrash === true && Array.isArray(optM.meta) && Array.isArray(optM.trash));
    ok('opt-in meta has only real asset annotations', optM.meta.length === 3 && optM.meta.every((e) => e.cartridgeId === fixtureId || e.cartridgeId === workBId), JSON.stringify(optM.meta));
    const metaA = optM.meta.find((e) => e.cartridgeId === fixtureId && e.name === assetA);
    const metaB = optM.meta.find((e) => e.cartridgeId === fixtureId && e.name === assetB);
    ok('opt-in meta preserves alias and memo', metaA?.alias === 'FIX_ALIAS_281' && metaA?.memo === 'FIX_MEMO_281');
    ok('opt-in meta preserves memo-only entry', metaB?.memo === 'B_MEMO_ONLY_281' && metaB?.alias === undefined);
    ok('opt-in meta excludes ghost/orphan annotations', !optText.includes('GHOST_ALIAS_281') && !optText.includes('GHOST_MEMO_281') && !optText.includes('GHOST_B_281'));
    ok('opt-in trash has all included rows', optM.trash.length === 4 && optM.trash.every((r) => r.owner === fixtureId || r.owner === workBId), String(optM.trash.length));
    const trash1 = optM.trash.find((r) => r.id === 'fix-trash-1');
    const trash2 = optM.trash.find((r) => r.id === 'fix-trash-2');
    ok('opt-in trash preserves group fields', trash1?.groupId === 'fixture-group-orig-281' && trash1?.groupSize === 2 && trash1?.groupIndex === 0 && trash2?.groupId === 'fixture-group-orig-281' && trash2?.groupIndex === 1);
    ok('opt-in trash preserves annotation/mime/size', trash1?.alias === 'TRASH_ALIAS_281' && trash1?.memo === 'TRASH_MEMO_281' && trash1?.mime === 'image/png' && trash1?.size === 4);
    ok('opt-in zip entry count matches assets+trash', Object.keys(optEntries).length === 1 + 66 + optM.trash.length, String(Object.keys(optEntries).length));
    for (const [i, row] of optM.trash.entries()) {
      ok(`opt-in trash ${i} has path and bytes`, row.path === `trash/${i}` && !!optEntries[`trash/${i}`] && optEntries[`trash/${i}`].length === row.size);
    }
    const optOpened = await openBackup(fileOf(optBytes, optRes.parts[0].fileName));
    ok('opt-in opened info flags/counts', optOpened.info.includeMeta === true && optOpened.info.includeTrash === true && optOpened.info.metaCount === 3 && optOpened.info.trashCount === 4 && optOpened.info.complete === true);
    ok('opt-in opened works include both', optOpened.info.works.length === 2);

    // Selected export: no unselected meta/trash leaks.
    const selRes = await exportBackup('full', {mode: 'single', workIds: [fixtureId], includeMeta: true, includeTrash: true});
    const selBytes = await bytes(selRes.parts[0].blob);
    const selM = manifestOf(selBytes);
    const selEntries = unzipSync(selBytes);
    const selText = strFromU8(selEntries['manifest.json']);
    ok('selected opt-in meta only chosen work', selM.meta.length === 2 && selM.meta.every((e) => e.cartridgeId === fixtureId) && !selText.includes('B_ALIAS_281') && !selText.includes('B_MEMO_281'));
    ok('selected opt-in trash only chosen work', selM.trash.length === 3 && selM.trash.every((r) => r.owner === fixtureId) && !selText.includes('b-trash-1') && !selText.includes('B_TRASH_ALIAS_281') && !selText.includes('b-group-orig-281'));
    ok('selected zip excludes unselected trash bytes', Object.keys(selEntries).length === 1 + 65 + 3 && !Object.values(selEntries).some((v) => sameBytes(v, Uint8Array.of(31, 32, 33))));
    const selFile = fileOf(selBytes, selRes.parts[0].fileName);
    const selOpened = await openBackup(selFile);
    ok('selected opt-in opened info', selOpened.info.includeMeta === true && selOpened.info.includeTrash === true && selOpened.info.metaCount === 2 && selOpened.info.trashCount === 3 && selOpened.info.scope === 'selected');
    for (const token of ['work-b-281', 'Work B', 'B_ALIAS_281', 'B_TRASH_281', 'B_MEMO_281']) {
      ok(`selected export leaks no ${token}`, !selText.includes(token));
    }

    const baselineSnap = await snapshot();
    const beforeAddMeta = metaSnapshot();

    // Add-new from selected opt-in backup remaps owner/trash/group IDs.
    const added = await restoreOpenedBackup(await openBackup(selFile), {});
    const newId = added.ids[0];
    ok('add-new returns meta/trash counts', added.mode === 'new' && added.cartridges === 1 && added.assets === 65 && added.trash === 3 && added.meta === 2 && added.sessions === 0 && added.audio === 0, JSON.stringify(added));
    ok('add-new fresh work ID/name', newId !== fixtureId && !!newId && (await db.cartridges.get(newId))?.name === fixture.name + '（復元）');
    const newMetaA = assetMeta(newId, assetA);
    const newMetaB = assetMeta(newId, assetB);
    const newMetaC = assetMeta(newId, assetC);
    ok('add-new imports alias+memo', newMetaA.alias === 'FIX_ALIAS_281' && newMetaA.memo === 'FIX_MEMO_281');
    ok('add-new imports memo-only entry', newMetaB.alias === '' && newMetaB.memo === 'B_MEMO_ONLY_281');
    ok('add-new leaves unannotated asset empty', newMetaC.alias === '' && newMetaC.memo === '');
    ok('add-new leaves old owner annotations intact', assetMeta(fixtureId, assetA).alias === 'FIX_ALIAS_281' && assetMeta(fixtureId, 'ghost-orphan-281').alias === 'GHOST_ALIAS_281' && assetMeta(workBId, 'pic.png').alias === 'B_ALIAS_281');
    const newTrash = await db.assetTrash.where('owner').equals(newId).toArray();
    ok('add-new restores work trash rows', newTrash.length === 3);
    const oldIds = new Set(fixTrashRows.map((r) => r.id));
    ok('add-new remaps trash row IDs', newTrash.every((r) => !oldIds.has(r.id)));
    const newGroupRows = newTrash.filter((r) => r.groupId).sort((a, b) => (a.groupIndex ?? 0) - (b.groupIndex ?? 0));
    ok('add-new preserves group relationship with fresh group ID', newGroupRows.length === 2 && newGroupRows[0].groupId === newGroupRows[1].groupId && newGroupRows[0].groupId !== 'fixture-group-orig-281' && newGroupRows.every((r) => r.groupSize === 2 && r.groupId !== 'fixture-group-orig-281' && r.groupId !== 'b-group-orig-281'));
    ok('add-new keeps group index and names/bytes', newGroupRows[0].groupIndex === 0 && newGroupRows[1].groupIndex === 1 && newGroupRows[0].name === assetA && sameBytes(await bytes(newGroupRows[0].blob), Uint8Array.of(1, 2, 3, 4)) && newGroupRows[1].name === assetB && sameBytes(await bytes(newGroupRows[1].blob), Uint8Array.of(5, 6, 7, 8)));
    const loose = newTrash.find((r) => r.name === 'loose-281.png');
    ok('add-new preserves ungrouped trash and annotation', !!loose && loose.groupId === undefined && loose.reason === 'delete' && loose.created === 900 && sameBytes(await bytes(loose.blob), Uint8Array.of(9, 10)));
    ok('add-new preserves trash annotations', newGroupRows[0].alias === 'TRASH_ALIAS_281' && newGroupRows[0].memo === 'TRASH_MEMO_281');
    const buckets = groupTrashRows(newTrash);
    ok('restored trash groups bucket correctly', buckets.some((b) => b.groupId && b.groupSize === 2 && b.rows.length === 2) && buckets.filter((b) => !b.groupId).length === 1);
    const oldTrashRows = await db.assetTrash.toArray();
    ok('add-new does not touch existing trash', oldTrashRows.filter((r) => r.id.startsWith('fix-') || r.id === 'b-trash-1').length === 4);
    ok('add-new leaves work B meta/trash intact', assetMeta(workBId, 'pic.png').alias === 'B_ALIAS_281' && (await db.assetTrash.get('b-trash-1'))?.groupId === 'b-group-orig-281');

    // Second add-new gets distinct row/group IDs.
    const added2 = await restoreOpenedBackup(await openBackup(selFile), {});
    const newId2 = added2.ids[0];
    const newTrash2 = await db.assetTrash.where('owner').equals(newId2).toArray();
    const newGroup2 = newTrash2.find((r) => r.groupId)?.groupId;
    ok('second add-new gets fresh IDs and group', newId2 !== newId && newGroup2 && newGroup2 !== newGroupRows[0].groupId && newGroup2 !== 'fixture-group-orig-281');

    // Partial add-new from complete opt-in backup restores only selected work B.
    const addedB = await restoreOpenedBackup(await openBackup(fileOf(optBytes, optRes.parts[0].fileName)), {workIds: [workBId]});
    const addedBId = addedB.ids[0];
    ok('partial add-new counts scoped', addedB.cartridges === 1 && addedB.assets === 1 && addedB.trash === 1 && addedB.meta === 1, JSON.stringify(addedB));
    ok('partial add-new imports work B meta', assetMeta(addedBId, 'pic.png').alias === 'B_ALIAS_281' && assetMeta(addedBId, 'pic.png').memo === 'B_MEMO_281');
    const addedBTrash = await db.assetTrash.where('owner').equals(addedBId).toArray();
    ok('partial add-new remaps work B trash group', addedBTrash.length === 1 && addedBTrash[0].name === 'pic.png' && addedBTrash[0].groupId !== 'b-group-orig-281' && addedBTrash[0].groupSize === 1 && addedBTrash[0].alias === 'B_TRASH_ALIAS_281' && sameBytes(await bytes(addedBTrash[0].blob), Uint8Array.of(31, 32, 33)));
    ok('partial add-new does not leak fixture trash', !(await db.assetTrash.where('owner').equals(addedBId).toArray()).some((r) => r.id.startsWith('fix-')));

    // Replace-all: mutate local state, cancel leaves everything, confirm replaces incl meta/trash.
    saveAssetMeta(fixtureId, assetC, {alias: 'MUT_C_ALIAS_281', memo: 'MUT_C_MEMO_281'});
    saveAssetMeta(fixtureId, assetA, {alias: 'MUT_A_ALIAS_281', memo: ''});
    await db.cartridges.add(makeWork('tmp-281', {name: 'Tmp', assetCount: 0}));
    saveAssetMeta('tmp-281', 'x.png', {alias: 'TMP_ALIAS_281', memo: ''});
    await db.assetTrash.add({id: 'tmp-trash-281', owner: 'tmp-281', name: 'tmp.png', blob: imgBlob([41]), created: 1200, reason: 'delete', groupId: 'tmp-group', groupSize: 1, groupIndex: 0});
    await db.assetTrash.delete('fix-trash-3');
    await db.prefs.put({key: 'p', value: 'CHANGED'});
    const mutatedSnap = await snapshot();
    const mutatedMeta = metaSnapshot();
    await reject('replace cancel keeps DB/meta/trash', () => restoreOpenedBackup(optOpened, {mode: 'replace', confirm: () => false}), /取り消し/);
    ok('replace cancel leaves exact state', await sameState(mutatedSnap, mutatedMeta));

    let confirmMsg = '';
    const replaced = await restoreOpenedBackup(optOpened, {mode: 'replace', confirm: (m) => { confirmMsg = m; return true; }});
    ok('replace confirm warns about loss, trash and metadata', /置換/.test(confirmMsg) && /現在/.test(confirmMsg) && /復元後/.test(confirmMsg) && /設定も置換/.test(confirmMsg) && /ごみ箱 .* → 4 件/.test(confirmMsg) && /表示名・メモ/.test(confirmMsg) && /現在のごみ箱/.test(confirmMsg) && /グループ/.test(confirmMsg), confirmMsg);
    ok('replace result includes counts', replaced.mode === 'replace' && replaced.cartridges === 2 && replaced.assets === 66 && replaced.trash === 4 && replaced.meta === 3 && replaced.prefs === 0, JSON.stringify(replaced));
    ok('replace restores original work IDs', JSON.stringify(replaced.ids.slice().sort()) === JSON.stringify([fixtureId, workBId].sort()));
    const afterReplaceSnap = await snapshot();
    ok('replace restores exact DB snapshot incl trash', JSON.stringify(afterReplaceSnap) === JSON.stringify(baselineSnap), JSON.stringify({after: afterReplaceSnap.trash, base: baselineSnap.trash}));
    const expectedMeta = {};
    for (const e of optM.meta) {
      expectedMeta[PREFIX + JSON.stringify(e.cartridgeId) + ':' + e.name] = JSON.stringify({alias: e.alias ?? '', memo: e.memo ?? ''});
    }
    const afterMeta = metaSnapshot();
    ok('replace restores exact annotations and clears extras', JSON.stringify(afterMeta) === JSON.stringify(expectedMeta), JSON.stringify(afterMeta));
    ok('replace clears temp metadata and absent asset metadata', assetMeta(fixtureId, assetC).alias === '' && assetMeta('tmp-281', 'x.png').alias === '' && assetMeta(fixtureId, 'ghost-orphan-281').alias === '');
    const restoredAssetA = await db.assets.get([fixtureId, assetA]);
    ok('replace restores asset bytes', !!restoredAssetA && sameBytes(await bytes(restoredAssetA.blob), originalAssetABytes));
    const restoredTrash = await db.assetTrash.get('fix-trash-1');
    ok('replace restores trash group/annotations/blobs', restoredTrash?.groupId === 'fixture-group-orig-281' && restoredTrash?.groupSize === 2 && restoredTrash?.alias === 'TRASH_ALIAS_281' && sameBytes(await bytes(restoredTrash.blob), Uint8Array.of(1, 2, 3, 4)));
    ok('replace restores deleted trash row', !!(await db.assetTrash.get('fix-trash-3')));

    // ================= Section 2: synthetic edge cases =================
    await clearAll();
    const smallId = 'small-281';
    const alphaBytes = Uint8Array.of(1, 1, 1);
    const betaBytes = Uint8Array.of(2, 2, 2);
    await db.cartridges.add(makeWork(smallId, {name: 'Small', assetCount: 2}));
    await db.assets.bulkAdd([
      {cartridgeId: smallId, name: 'alpha', mime: 'image/png', blob: imgBlob([...alphaBytes])},
      {cartridgeId: smallId, name: 'beta', mime: 'image/png', blob: imgBlob([...betaBytes])},
    ]);
    saveAssetMeta(smallId, 'alpha', {alias: 'ALPHA_ALIAS_281', memo: 'ALPHA_MEMO_281'});
    saveAssetMeta(smallId, 'beta', {alias: '', memo: 'BETA_MEMO_281'});
    saveAssetMeta(smallId, 'ghost-small-281', {alias: 'GHOST_SMALL_281', memo: 'GHOST_SMALL_MEMO_281'});
    await db.assetTrash.bulkAdd([
      {id: 'small-t1', owner: smallId, name: 'alpha', blob: imgBlob([11, 12]), created: 100, reason: 'replace', alias: 'OLD_ALPHA_ALIAS', memo: 'OLD_ALPHA_MEMO', groupId: 'small-group-orig', groupSize: 2, groupIndex: 0},
      {id: 'small-t2', owner: smallId, name: 'beta', blob: imgBlob([13, 14]), created: 100, reason: 'replace', groupId: 'small-group-orig', groupSize: 2, groupIndex: 1},
      {id: 'small-t3', owner: smallId, name: 'loose.png', blob: imgBlob([15, 16]), created: 90, reason: 'delete', alias: 'LOOSE_ALIAS_281'},
    ]);
    const otherId = 'other-281';
    await db.cartridges.add(makeWork(otherId, {name: 'Other', assetCount: 1}));
    await db.assets.add({cartridgeId: otherId, name: 'pic', mime: 'image/png', blob: imgBlob([51])});
    saveAssetMeta(otherId, 'pic', {alias: 'OTHER_ALIAS_281', memo: 'OTHER_MEMO_281'});
    await db.assetTrash.add({id: 'other-t1', owner: otherId, name: 'pic', blob: imgBlob([52]), created: 95, reason: 'delete', alias: 'OTHER_TRASH_ALIAS', memo: 'OTHER_TRASH_MEMO'});

    const smallRes = await exportBackup('full', {mode: 'single', workIds: [smallId], includeMeta: true, includeTrash: true});
    const smallBytes = await bytes(smallRes.parts[0].blob);
    const smallM = manifestOf(smallBytes);
    const smallText = strFromU8(unzipSync(smallBytes)['manifest.json']);
    ok('small selected meta/trash scoped', smallM.meta.length === 2 && smallM.trash.length === 3 && !smallText.includes('GHOST_SMALL') && !smallText.includes('OTHER_ALIAS') && !smallText.includes('other-t1') && !smallText.includes('OTHER_TRASH'));
    const smallFile = fileOf(smallBytes, 'small.zip');
    const smallOpened = await openBackup(smallFile);

    // Store createBackup passes options through.
    const storeRes = await useViewerStore.getState().createBackup('full', {mode: 'single', workIds: [smallId], includeMeta: true, includeTrash: false});
    ok('store createBackup returns result', !!storeRes && storeRes.parts.length === 1);
    if (storeRes) {
      const storeM = manifestOf(await bytes(storeRes.parts[0].blob));
      ok('store createBackup meta on/trash off', storeM.includeMeta === true && Array.isArray(storeM.meta) && storeM.includeTrash === undefined && storeM.trash === undefined);
    }

    // Add-new synthetic: meta + trash/groups, then restoreBatch works on remapped group.
    const smallAdded = await restoreOpenedBackup(smallOpened, {});
    const sid2 = smallAdded.ids[0];
    ok('small add-new counts', smallAdded.meta === 2 && smallAdded.trash === 3 && smallAdded.assets === 2 && smallAdded.cartridges === 1);
    ok('small add-new meta applied', assetMeta(sid2, 'alpha').alias === 'ALPHA_ALIAS_281' && assetMeta(sid2, 'alpha').memo === 'ALPHA_MEMO_281' && assetMeta(sid2, 'beta').alias === '' && assetMeta(sid2, 'beta').memo === 'BETA_MEMO_281');
    const sid2Trash = await db.assetTrash.where('owner').equals(sid2).toArray();
    const sid2Group = sid2Trash.find((r) => r.groupId)?.groupId;
    ok('small add-new group remapped', sid2Trash.length === 3 && !!sid2Group && sid2Group !== 'small-group-orig' && sid2Trash.filter((r) => r.groupId === sid2Group).length === 2);
    ok('small add-new leaves other work meta/trash', assetMeta(otherId, 'pic').alias === 'OTHER_ALIAS_281' && assetMeta(smallId, 'alpha').alias === 'ALPHA_ALIAS_281' && (await db.assetTrash.get('other-t1'))?.alias === 'OTHER_TRASH_ALIAS');
    await restoreBatch(sid2, sid2Group);
    const sid2Alpha = await db.assets.get([sid2, 'alpha']);
    const sid2Beta = await db.assets.get([sid2, 'beta']);
    ok('restored group restores archived bytes', sameBytes(await bytes(sid2Alpha.blob), Uint8Array.of(11, 12)) && sameBytes(await bytes(sid2Beta.blob), Uint8Array.of(13, 14)));
    const sid2TrashAfter = await db.assetTrash.where('owner').equals(sid2).toArray();
    ok('restored group swaps live bytes into grouped trash', sid2TrashAfter.filter((r) => r.groupId === sid2Group).length === 2 && sid2TrashAfter.filter((r) => r.groupId === sid2Group).every((r) => r.groupSize === 2) && sameBytes(await bytes(sid2TrashAfter.find((r) => r.name === 'alpha' && r.groupId === sid2Group).blob), alphaBytes));

    // Default export (no options) add-new imports no meta/trash, leaves old intact.
    const smallDefault = await exportBackup('full', {mode: 'single', workIds: [smallId]});
    const smallDefaultM = manifestOf(await bytes(smallDefault.parts[0].blob));
    ok('small default manifest has no meta/trash', smallDefaultM.includeMeta === undefined && smallDefaultM.includeTrash === undefined && smallDefaultM.meta === undefined && smallDefaultM.trash === undefined);
    const preDefaultSnap = await snapshot();
    const preDefaultMeta = metaSnapshot();
    const defCopy = await restoreOpenedBackup(await openBackup(fileOf(await bytes(smallDefault.parts[0].blob), 'small-default.zip')), {});
    const defCopyId = defCopy.ids[0];
    ok('default add-new copies no meta/trash', defCopy.meta === 0 && defCopy.trash === 0 && metaKeysFor(defCopyId).length === 0 && (await db.assetTrash.where('owner').equals(defCopyId).count()) === 0);
    ok('default add-new leaves old meta/trash unchanged', assetMeta(smallId, 'alpha').alias === 'ALPHA_ALIAS_281' && (await db.assetTrash.where('owner').equals(smallId).count()) === 3);
    const afterDefaultSnap = await snapshot();
    ok('default add-new only adds one work/assets', afterDefaultSnap.cartridges.length === preDefaultSnap.cartridges.length + 1 && afterDefaultSnap.trash.length === preDefaultSnap.trash.length);
    ok('default add-new leaves meta keys for old owners', Object.keys(preDefaultMeta).every((k) => metaSnapshot()[k] === preDefaultMeta[k]));

    // Explicit opt-in with empty metadata/trash still records flags and arrays.
    await db.assetTrash.where('owner').equals(otherId).delete();
    try { localStorage.removeItem(PREFIX + JSON.stringify(otherId) + ':pic'); } catch { /* ignore */ }
    const emptyRes = await exportBackup('full', {mode: 'single', workIds: [otherId], includeMeta: true, includeTrash: true});
    const emptyM = manifestOf(await bytes(emptyRes.parts[0].blob));
    ok('empty opt-in keeps flags and empty arrays', emptyM.includeMeta === true && emptyM.includeTrash === true && JSON.stringify(emptyM.meta) === '[]' && JSON.stringify(emptyM.trash) === '[]');
    const emptyOpened = await openBackup(fileOf(await bytes(emptyRes.parts[0].blob), 'empty.zip'));
    ok('empty opt-in info booleans true counts zero', emptyOpened.info.includeMeta === true && emptyOpened.info.includeTrash === true && emptyOpened.info.metaCount === 0 && emptyOpened.info.trashCount === 0);

    // -------- Annotation rollback on write failure (add-new) --------
    const failId = 'fail-281';
    await clearAll();
    await db.cartridges.add(makeWork(failId, {name: 'Fail', assetCount: 2}));
    await db.assets.bulkAdd([
      {cartridgeId: failId, name: 'alpha', mime: 'image/png', blob: imgBlob([61])},
      {cartridgeId: failId, name: 'beta', mime: 'image/png', blob: imgBlob([62])},
    ]);
    saveAssetMeta(failId, 'alpha', {alias: 'ROLLBACK_OK_281', memo: 'M1'});
    saveAssetMeta(failId, 'beta', {alias: 'ROLLBACK_FAIL_281', memo: 'M2'});
    await db.assetTrash.add({id: 'fail-trash', owner: failId, name: 'alpha', blob: imgBlob([63]), created: 50, reason: 'replace', groupId: 'fail-group', groupSize: 1, groupIndex: 0});
    const failRes = await exportBackup('full', {mode: 'single', includeMeta: true, includeTrash: true});
    const failBytes = await bytes(failRes.parts[0].blob);
    const failFile = fileOf(failBytes, 'fail.zip');
    const failOpened = await openBackup(failFile);
    const failSnap = await snapshot();
    const failMeta = metaSnapshot();

    const proto = Storage.prototype;
    const origSetItem = proto.setItem;
    proto.setItem = function (key, value) {
      if (String(value).includes('ROLLBACK_FAIL_281')) throw new DOMException('quota', 'QuotaExceededError');
      return origSetItem.call(this, key, value);
    };
    try {
      await reject('add-new annotation quota error rejects Japanese', () => restoreOpenedBackup(failOpened, {}), /保存できません|容量|QuotaExceeded/);
    } finally {
      proto.setItem = origSetItem;
    }
    ok('add-new annotation failure leaves DB/meta unchanged', await sameState(failSnap, failMeta));

    // DB failure after annotations applied rolls back annotations too.
    const origBulkPut = db.assets.bulkPut;
    let threwAsset = false;
    db.assets.bulkPut = async function (...args) {
      db.assets.bulkPut = origBulkPut;
      threwAsset = true;
      throw new Error('simulated asset write failure');
    };
    try {
      await reject('add-new DB failure after annotation rejects', () => restoreOpenedBackup(failOpened, {}), /simulated asset/);
    } finally {
      db.assets.bulkPut = origBulkPut;
    }
    ok('simulated DB failure actually fired', threwAsset);
    ok('add-new DB failure rollback keeps DB/meta unchanged', await sameState(failSnap, failMeta));

    // -------- Annotation rollback on replace --------
    // Mutate local state away from the backup.
    saveAssetMeta(failId, 'alpha', {alias: 'CURRENT_ALPHA_281', memo: 'CURRENT_MEMO_281'});
    saveAssetMeta(failId, 'extra', {alias: 'CURRENT_EXTRA_281', memo: ''});
    await db.assetTrash.add({id: 'current-trash', owner: failId, name: 'current.png', blob: imgBlob([64]), created: 60, reason: 'delete'});
    await db.assetTrash.delete('fail-trash');
    await db.prefs.put({key: 'p', value: 'CURRENT'});
    const curSnap = await snapshot();
    const curMeta = metaSnapshot();

    // LocalStorage write fails while applying backup meta after clearing current meta.
    proto.setItem = function (key, value) {
      if (String(value).includes('ROLLBACK_OK_281')) throw new DOMException('quota', 'QuotaExceededError');
      return origSetItem.call(this, key, value);
    };
    try {
      await reject('replace annotation quota error rejects', () => restoreOpenedBackup(failOpened, {mode: 'replace', confirm: () => true}), /保存できません|容量|QuotaExceeded/);
    } finally {
      proto.setItem = origSetItem;
    }
    ok('replace annotation failure restores DB/trash/meta', await sameState(curSnap, curMeta));
    ok('replace annotation failure restored current meta values', assetMeta(failId, 'alpha').alias === 'CURRENT_ALPHA_281' && assetMeta(failId, 'alpha').memo === 'CURRENT_MEMO_281' && assetMeta(failId, 'extra').alias === 'CURRENT_EXTRA_281');

    // DB write fails after backup meta applied; transaction aborts and annotations roll back.
    const origCartBulkPut = db.cartridges.bulkPut;
    let threwCart = false;
    db.cartridges.bulkPut = async function (...args) {
      db.cartridges.bulkPut = origCartBulkPut;
      threwCart = true;
      throw new Error('simulated cartridge write failure');
    };
    try {
      await reject('replace DB failure after annotation rejects', () => restoreOpenedBackup(failOpened, {mode: 'replace', confirm: () => true}), /simulated cartridge/);
    } finally {
      db.cartridges.bulkPut = origCartBulkPut;
    }
    ok('simulated cartridge failure fired', threwCart);
    ok('replace DB failure restores DB/trash/meta', await sameState(curSnap, curMeta));
    ok('replace DB failure restored current meta not backup', assetMeta(failId, 'alpha').alias === 'CURRENT_ALPHA_281' && assetMeta(failId, 'alpha').memo === 'CURRENT_MEMO_281' && assetMeta(failId, 'extra').alias === 'CURRENT_EXTRA_281');

    // Default replace warning mentions trash loss and metadata not included; cancel keeps state.
    const defFailRes = await exportBackup('full', {mode: 'single'});
    const defFailOpened = await openBackup(fileOf(await bytes(defFailRes.parts[0].blob), 'fail-default.zip'));
    let defMsg = '';
    await reject('default replace cancel keeps state', () => restoreOpenedBackup(defFailOpened, {mode: 'replace', confirm: (m) => { defMsg = m; return false; }}), /取り消し/);
    ok('default replace warns loss and absent meta', /ごみ箱 .* → 0 件/.test(defMsg) && /含まれていません/.test(defMsg) && /表示名・メモ/.test(defMsg) && /設定も置換/.test(defMsg), defMsg);
    ok('default replace cancel leaves exact state', await sameState(curSnap, curMeta));

    // Include meta false / trash true backup: trash replaces, annotations are preserved (not included).
    const trashOnlyRes = await exportBackup('full', {mode: 'single', includeMeta: false, includeTrash: true});
    const trashOnlyBytes = await bytes(trashOnlyRes.parts[0].blob);
    const trashOnlyM = manifestOf(trashOnlyBytes);
    ok('trash-only export has no meta fields', trashOnlyM.includeTrash === true && trashOnlyM.meta === undefined && trashOnlyM.includeMeta === undefined);
    const trashOnlyReplaced = await restoreOpenedBackup(await openBackup(fileOf(trashOnlyBytes, 'trash-only.zip')), {mode: 'replace', confirm: () => true});
    ok('trash-only replace restores trash and not meta', trashOnlyReplaced.trash === 1 && trashOnlyReplaced.meta === 0 && (await db.assetTrash.get('current-trash'))?.owner === failId && assetMeta(failId, 'alpha').alias === 'CURRENT_ALPHA_281' && assetMeta(failId, 'extra').alias === 'CURRENT_EXTRA_281');

    // -------- Defensive validation (tampered manifests) --------
    // Base valid small opt-in backup again.
    await clearAll();
    await db.cartridges.add(makeWork(smallId, {name: 'Small', assetCount: 2}));
    await db.cartridges.add(makeWork('other-tamper-281', {name: 'Other Tamper', assetCount: 0}));
    await db.assets.bulkAdd([
      {cartridgeId: smallId, name: 'alpha', mime: 'image/png', blob: imgBlob([71])},
      {cartridgeId: smallId, name: 'beta', mime: 'image/png', blob: imgBlob([72])},
    ]);
    saveAssetMeta(smallId, 'alpha', {alias: 'TAMPER_ALIAS_281', memo: 'TAMPER_MEMO_281'});
    await db.assetTrash.bulkAdd([
      {id: 'tamper-t1', owner: smallId, name: 'alpha', blob: imgBlob([73]), created: 10, reason: 'replace', groupId: 'tg', groupSize: 2, groupIndex: 0},
      {id: 'tamper-t2', owner: smallId, name: 'beta', blob: imgBlob([74]), created: 10, reason: 'replace', groupId: 'tg', groupSize: 2, groupIndex: 1},
    ]);
    const baseRes = await exportBackup('full', {mode: 'single', workIds: [smallId], includeMeta: true, includeTrash: true});
    const baseBytes = await bytes(baseRes.parts[0].blob);
    const baseEntries = unzipSync(baseBytes);
    const baseM = JSON.parse(strFromU8(baseEntries['manifest.json']));
    const guardSnap = await snapshot();
    const guardMeta = metaSnapshot();
    const checkUnchanged = async (label) => {
      if (!(await sameState(guardSnap, guardMeta))) failed.push('tampered input changed state: ' + label);
    };
    const withManifest = (mutate, entriesChange) => {
      const next = structuredClone(baseM);
      mutate(next);
      const entries = {...baseEntries, 'manifest.json': strToU8(JSON.stringify(next))};
      if (entriesChange) entriesChange(entries, next);
      return fileOf(zipSync(entries), 'tampered.zip');
    };
    const badCases = [
      ['meta without includeMeta', (m) => { delete m.includeMeta; }, /対応|壊れ/],
      ['includeMeta true without meta', (m) => { delete m.meta; }, /対応|壊れ|不正/],
      ['includeMeta non-boolean', (m) => { m.includeMeta = 'yes'; }, /対応|壊れ/],
      ['meta entry unknown asset', (m) => { m.meta[0].name = 'missing'; }, /素材の表示名・メモの情報が不正/],
      ['meta entry unknown work', (m) => { m.meta[0].cartridgeId = 'missing'; }, /素材の表示名・メモの情報が不正/],
      ['meta duplicate entry', (m) => { m.meta.push({...m.meta[0]}); }, /素材の表示名・メモの情報が不正/],
      ['meta alias too long', (m) => { m.meta[0].alias = 'x'.repeat(201); }, /素材の表示名・メモの情報が不正/],
      ['meta memo too long', (m) => { m.meta[0].memo = 'x'.repeat(4001); }, /素材の表示名・メモの情報が不正/],
      ['meta empty entry', (m) => { delete m.meta[0].alias; delete m.meta[0].memo; }, /素材の表示名・メモの情報が不正/],
      ['trash without includeTrash', (m) => { delete m.includeTrash; }, /対応|壊れ/],
      ['includeTrash true without trash', (m) => { delete m.trash; }, /対応|壊れ|不正/],
      ['trash unknown owner', (m) => { m.trash[0].owner = 'missing'; }, /ごみ箱の情報が不正/],
      ['trash duplicate id', (m) => { m.trash[1].id = m.trash[0].id; }, /ごみ箱の情報が不正/],
      ['trash bad reason', (m) => { m.trash[0].reason = 'purge'; }, /ごみ箱の情報が不正/],
      ['trash wrong path', (m) => { m.trash[0].path = 'trash/9'; }, /ごみ箱の情報が不正/],
      ['trash bad group index', (m) => { m.trash[0].groupIndex = 2; }, /ごみ箱の情報が不正/],
      ['trash missing group size', (m) => { delete m.trash[0].groupId; }, /ごみ箱の情報が不正/],
      ['trash size mismatch', (m) => { m.trash[0].size += 1; }, /ごみ箱素材|ごみ箱の情報/],
    ];
    for (const [label, mutate, re] of badCases) {
      await reject('tampered ' + label, () => openBackup(withManifest(mutate)), re);
      await checkUnchanged(label);
    }
    await reject('missing trash blob', () => openBackup(withManifest(() => {}, (entries) => { delete entries['trash/0']; })), /ごみ箱素材/);
    await checkUnchanged('missing trash blob');
    await reject('extra zip entry with trash', () => openBackup(withManifest(() => {}, (entries) => { entries['junk.txt'] = strToU8('x'); })), /ファイル数/);
    await checkUnchanged('extra zip entry');
    await reject('over-limit meta count', () => openBackup(withManifest((m) => {
      m.meta = Array.from({length: 10001}, () => null);
    })), /件数が上限/);
    await checkUnchanged('over-limit meta count');

    const oldWithMeta = {
      format: 'byobu-viewer-backup', version: 1, exportedAt: 'x', kind: 'light',
      cartridges: [{id: 'a', name: 'A', fileName: 'a', importedAt: 1, assetCount: 0, card: {data: {name: 'A'}}}],
      assets: [], sessions: [], prefs: [], includeMeta: true, meta: [],
    };
    await reject('v1 with meta rejected', () => openBackup(new File([JSON.stringify(oldWithMeta)], 'oldmeta.json')), /対応していないバックアップ形式/);
    const lightWithMeta = {
      format: 'byobu-viewer-backup', version: 3, exportedAt: 'x', kind: 'light', scope: 'complete',
      cartridges: [{id: 'a', name: 'A', fileName: 'a', importedAt: 1, assetCount: 0, card: {data: {name: 'A'}}}],
      assets: [], sessions: [], prefs: [], includeMeta: true, meta: [],
    };
    await reject('light with meta rejected', () => openBackup(new File([JSON.stringify(lightWithMeta)], 'lightmeta.json')), /対応していないバックアップ形式/);
    await checkUnchanged('light with meta');
    const baseOpened = await openBackup(fileOf(baseBytes, 'base.zip'));
    await reject('selected opt-in replace rejected', () => restoreOpenedBackup(baseOpened, {mode: 'replace', workIds: [smallId], confirm: () => true}), /選択/);
    await checkUnchanged('selected replace rejection');

    // -------- Split with metadata/trash --------
    await clearAll();
    const splitWorks = Array.from({length: 1001}, (_, i) => {
      const id = 'w' + String(i).padStart(4, '0');
      const first = i === 0;
      const last = i === 1000;
      return makeWork(id, {
        name: 'W' + i, fileName: id + '.charx', importedAt: 10 + i,
        assetCount: first || last ? 1 : 0,
      });
    });
    await db.cartridges.bulkAdd(splitWorks);
    await db.assets.bulkAdd([
      {cartridgeId: 'w0000', name: 'pic', mime: 'image/png', blob: imgBlob([81])},
      {cartridgeId: 'w1000', name: 'pic', mime: 'image/png', blob: imgBlob([82])},
    ]);
    saveAssetMeta('w0000', 'pic', {alias: 'SPLIT_A_ALIAS_281', memo: 'SPLIT_A_MEMO_281'});
    saveAssetMeta('w1000', 'pic', {alias: 'SPLIT_Z_ALIAS_281', memo: 'SPLIT_Z_MEMO_281'});
    await db.assetTrash.bulkAdd([
      {id: 'split-a-t1', owner: 'w0000', name: 'pic', blob: imgBlob([83]), created: 20, reason: 'replace', groupId: 'split-a-group', groupSize: 2, groupIndex: 0},
      {id: 'split-a-t2', owner: 'w0000', name: 'old', blob: imgBlob([84]), created: 20, reason: 'replace', groupId: 'split-a-group', groupSize: 2, groupIndex: 1},
      {id: 'split-z-t1', owner: 'w1000', name: 'pic', blob: imgBlob([85]), created: 21, reason: 'delete', alias: 'SPLIT_Z_TRASH_ALIAS'},
    ]);
    await db.prefs.put({key: 'p', value: 'SPLIT_PREF'});
    const splitRes = await exportBackup('full', {mode: 'auto', includeMeta: true, includeTrash: true});
    ok('split opt-in yields 2 parts', splitRes.mode === 'split' && splitRes.parts.length === 2 && splitRes.complete === false, JSON.stringify({mode: splitRes.mode, n: splitRes.parts?.length}));
    const partInfos = [];
    for (const [i, part] of splitRes.parts.entries()) {
      const pb = await bytes(part.blob);
      const pm = manifestOf(pb);
      const entries = unzipSync(pb);
      const text = strFromU8(entries['manifest.json']);
      ok(`split part ${i + 1} flags/scope/limits`, pm.scope === 'split' && pm.includeMeta === true && pm.includeTrash === true && pm.cartridges.length <= 1000 && pm.prefs.length === 0 && pm.audio.length === 0, JSON.stringify({scope: pm.scope, n: pm.cartridges.length}));
      const ids = new Set(pm.cartridges.map((c) => c.id));
      ok(`split part ${i + 1} meta/trash scoped to its works`, pm.meta.every((e) => ids.has(e.cartridgeId)) && pm.trash.every((r) => ids.has(r.owner)));
      ok(`split part ${i + 1} zip entries bounded/matching`, Object.keys(entries).length === 1 + pm.assets.length + pm.trash.length);
      ok(`split part ${i + 1} no prefs leak`, !text.includes('SPLIT_PREF'));
      const openedPart = await openBackup(fileOf(pb, part.fileName));
      ok(`split part ${i + 1} preview info`, openedPart.info.includeMeta === true && openedPart.info.includeTrash === true && openedPart.info.metaCount === pm.meta.length && openedPart.info.trashCount === pm.trash.length);
      partInfos.push({pm, ids, text, fileName: part.fileName, workIds: part.workIds, bytes: pb});
    }
    const partWithFirst = partInfos.find((p) => p.ids.has('w0000'));
    const partWithLast = partInfos.find((p) => p.ids.has('w1000'));
    ok('split has distinct parts for first/last works', !!partWithFirst && !!partWithLast && partWithFirst !== partWithLast);
    ok('split first work meta/trash in its part', partWithFirst.pm.meta.some((e) => e.cartridgeId === 'w0000' && e.alias === 'SPLIT_A_ALIAS_281') && partWithFirst.pm.trash.filter((r) => r.owner === 'w0000').length === 2);
    ok('split last work meta/trash in its part', partWithLast.pm.meta.some((e) => e.cartridgeId === 'w1000' && e.alias === 'SPLIT_Z_ALIAS_281') && partWithLast.pm.trash.filter((r) => r.owner === 'w1000').length === 1);
    ok('split first part has no last work tokens', !partWithFirst.text.includes('SPLIT_Z_ALIAS_281') && !partWithFirst.text.includes('split-z-t1') && !partWithFirst.pm.trash.some((r) => r.owner === 'w1000'));
    ok('split last part has no first work tokens', !partWithLast.text.includes('SPLIT_A_ALIAS_281') && !partWithLast.text.includes('split-a-t1') && !partWithLast.text.includes('SPLIT_A_MEMO_281'));
    const lastOpened = await openBackup(fileOf(partWithLast.bytes, partWithLast.fileName));
    const lastRestored = await restoreOpenedBackup(lastOpened, {});
    const lastNewId = lastRestored.ids[0];
    ok('split part add-new restores meta/trash scoped', lastRestored.meta === 1 && lastRestored.trash === 1 && lastRestored.cartridges === 1 && assetMeta(lastNewId, 'pic').alias === 'SPLIT_Z_ALIAS_281' && assetMeta(lastNewId, 'pic').memo === 'SPLIT_Z_MEMO_281');
    const lastTrash = await db.assetTrash.where('owner').equals(lastNewId).toArray();
    ok('split part add-new trash remapped', lastTrash.length === 1 && lastTrash[0].id !== 'split-z-t1' && lastTrash[0].alias === 'SPLIT_Z_TRASH_ALIAS' && sameBytes(await bytes(lastTrash[0].blob), Uint8Array.of(85)));
    ok('split add-new leaves originals/prefs', !!(await db.cartridges.get('w0000')) && !!(await db.cartridges.get('w1000')) && (await db.prefs.get('p'))?.value === 'SPLIT_PREF');
    ok('split add-new does not restore unselected work metadata/trash', assetMeta(lastNewId, 'pic').alias !== 'SPLIT_A_ALIAS_281' && (await db.assetTrash.where('owner').equals(lastNewId).count()) === 1);

    return failed;
  } finally {
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    try { localStorage.clear(); } catch { /* ignore */ }
  }
}

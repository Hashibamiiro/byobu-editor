// Run in an empty disposable origin (localhost:4181) only.
import {db} from '/src/db/database.ts';
import {
  openBackup, exportBackup, exportFullBackup, exportLightBackup,
  importBackup, restoreOpenedBackup, isAbortError,
} from '/src/core/backup.ts';
import {verifyProduction} from '/src/core/projectFormat.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {assetMeta, saveAssetMeta} from '/src/core/assetMeta.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync, unzipSync, strToU8, strFromU8, Zip, ZipPassThrough} from 'fflate';

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const enc = (s) => ENC.encode(s);
const toBytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const makeFile = (data, name, type) => new File([data], name, type ? {type} : undefined);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeWav(seconds = 0.08, rate = 8000) {
  const samples = Math.max(1, Math.floor(seconds * rate));
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) v.setInt16(44 + i * 2, Math.round(Math.sin(i * 0.25) * 1500), true);
  return buf;
}

const makeWork = (id, extra = {}) => ({
  id,
  name: 'W' + id,
  fileName: id + '.charx',
  importedAt: 1,
  assetCount: 0,
  card: {data: {name: 'W' + id}},
  ...extra,
});
const imageBlob = (bytes = [137, 80, 78, 71, 1, 2, 3]) =>
  new Blob([new Uint8Array(bytes)], {type: 'image/png'});

async function snapshot() {
  const [cartridges, assets, sessions, audio, prefs] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.sessions.toArray(), db.audio.toArray(), db.prefs.toArray(),
  ]);
  return {
    cartridges: cartridges.length,
    assets: assets.length,
    sessions: sessions.length,
    audio: audio.length,
    prefs: prefs.length,
    ids: cartridges.map((c) => c.id).sort(),
    audioKeys: audio.map((r) => r.owner + '\u0000' + r.key).sort(),
    prefJson: JSON.stringify(prefs.sort((a, b) => a.key.localeCompare(b.key))),
    storage: Object.keys(localStorage).sort().map((k) => k + '=' + localStorage.getItem(k)),
  };
}

async function zipFromEntries(entries) {
  return zipSync(entries);
}
function manifestOf(bytes) {
  return JSON.parse(strFromU8(unzipSync(bytes)['manifest.json']));
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4181') throw Error('Use isolated backupC origin http://localhost:4181');
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('backupC requires an empty isolated DB');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(name + `: wrong error: ${msg}`);
    }
  };
  const reset = async () => {
    useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null});
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    try { localStorage.clear(); } catch {}
    await useViewerStore.getState().bootstrap();
  };
  const sameSnapshot = async (snap) => JSON.stringify(await snapshot()) === JSON.stringify(snap);
  const waitFor = async (fn, ms = 6000) => {
    const start = Date.now();
    while (Date.now() - start < ms) { if (fn()) return true; await sleep(40); }
    return false;
  };

  try {
    // ---------- Seed with the real fixture + second work + production data ----------
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed ' + res.status);
    const fixtureBytes = new Uint8Array(await res.arrayBuffer());
    const {id: fixtureId} = await parseAndStoreCharx(new File([fixtureBytes], 'bell-276e.charx'));
    const fixture = await db.cartridges.get(fixtureId);
    ok('fixture imported', !!fixture && fixture.assetCount > 0, fixture ? String(fixture.assetCount) : 'missing');
    const lines = fixture.card.data.extensions?.byobu?.lines?.length ?? 0;
    ok('fixture has script lines', lines > 0, String(lines));
    const fixtureAssets = await db.assets.where('cartridgeId').equals(fixtureId).toArray();
    ok('fixture assets present', fixtureAssets.length === fixture.assetCount);
    saveAssetMeta(fixtureId, fixtureAssets[0].name, {alias: 'FIXALIAS', memo: 'FIXMEMO'});

    const take = {id: 'take-1', createdAt: Date.now(), line: 0, voice: 'test-voice', text: 'テスト読み上げ', seed: 1, seconds: 0.08};
    const takeKey = 'take:' + JSON.stringify(take);
    const cacheKey = JSON.stringify(['http://cache.local/v1', 'model', 'test-voice', null, 'period', 'テキスト']);
    const audioSeed = [
      {owner: fixtureId, key: takeKey, data: makeWav()},
      {owner: fixtureId, key: 'choice:0', data: enc('take-1').buffer},
      {owner: fixtureId, key: 'note:take-1', data: enc('メモ').buffer},
      {owner: fixtureId, key: 'enabled', data: new ArrayBuffer(0)},
      {owner: fixtureId, key: cacheKey, data: makeWav()},
    ];
    await db.audio.bulkAdd(audioSeed);
    const sessionsSeed = [
      {id: 'sess-fix-1', cartridgeId: fixtureId, title: 'Fix log 1', updatedAt: 10, fmIndex: 0, messages: [{role: 'char', data: 'a'}], scriptstate: {}},
      {id: 'sess-fix-2', cartridgeId: fixtureId, title: 'Fix log 2', updatedAt: 11, fmIndex: 0, messages: [], scriptstate: {}},
    ];
    const workB = {id: 'work-b', name: 'Work B', fileName: 'b.charx', importedAt: 2, assetCount: 1, card: {data: {name: 'Work B'}}};
    await db.cartridges.add(workB);
    await db.assets.add({cartridgeId: 'work-b', name: 'pic.png', mime: 'image/png', blob: imageBlob()});
    saveAssetMeta('work-b', 'pic.png', {alias: 'BALIAS', memo: 'BMEMO'});
    sessionsSeed.push({id: 'sess-b', cartridgeId: 'work-b', title: 'B log', updatedAt: 12, fmIndex: 0, messages: [{role: 'user', data: 'b'}], scriptstate: {}});
    await db.sessions.bulkAdd(sessionsSeed);
    const prefsSeed = [
      {key: 'fuf_ui_prefs_v1', value: {theme: 'Tankin', bundleActTabs: true, cropX: {}, ttsEndpoint: 'http://prefs-private.invalid/v1', ttsModel: 'private-model'}},
      {key: 'other-pref', value: {secret: 'PREFPRIVATE'}},
    ];
    await db.prefs.bulkPut(prefsSeed);
    const seeded = await snapshot();
    ok('seed counts', seeded.cartridges === 2 && seeded.assets === fixture.assetCount + 1 && seeded.sessions === 3 && seeded.audio === 5 && seeded.prefs === 2, JSON.stringify(seeded && {c: seeded.cartridges, a: seeded.assets, s: seeded.sessions, au: seeded.audio, p: seeded.prefs}));

    // ---------- Selected export: privacy + production links preserved ----------
    const selectedRes = await exportBackup('full', {mode: 'auto', workIds: [fixtureId]});
    ok('selected export is single', selectedRes.mode === 'single' && selectedRes.parts.length === 1);
    ok('selected export is incomplete', selectedRes.complete === false);
    ok('selected file name', /selected/.test(selectedRes.parts[0].fileName) && /\.zip$/.test(selectedRes.parts[0].fileName), selectedRes.parts[0].fileName);
    const selFile = makeFile(await toBytes(selectedRes.parts[0].blob), selectedRes.parts[0].fileName);
    const selBytes = await toBytes(selFile);
    const selManifest = manifestOf(selBytes);
    const selText = strFromU8(unzipSync(selBytes)['manifest.json']);
    ok('selected manifest scope', selManifest.version === 3 && selManifest.scope === 'selected' && selManifest.prefs.length === 0);
    ok('selected manifest only chosen work', selManifest.cartridges.length === 1 && selManifest.cartridges[0].id === fixtureId);
    ok('selected manifest assets scoped', selManifest.assets.length === fixture.assetCount && selManifest.assets.every((a) => a.cartridgeId === fixtureId));
    ok('selected manifest audio scoped', selManifest.audio.length === 5 && selManifest.audio.every((a) => a.owner === fixtureId));
    ok('selected manifest sessions scoped', selManifest.sessions.length === 2 && selManifest.sessions.every((s) => s.cartridgeId === fixtureId));
    for (const leak of ['work-b', 'Work B', 'BALIAS', 'BMEMO', 'PREFPRIVATE', 'prefs-private.invalid', 'FIXALIAS', 'FIXMEMO']) {
      ok(`selected export does not leak ${leak}`, !selText.includes(leak));
    }
    const selEntries = unzipSync(selBytes);
    ok('selected zip entry count', Object.keys(selEntries).length === 1 + fixture.assetCount + 5, String(Object.keys(selEntries).length));
    const selOpened = await openBackup(selFile);
    ok('selected preview incomplete', selOpened.info.complete === false && selOpened.info.scope === 'selected' && selOpened.info.works.length === 1);
    ok('selected preview counts', selOpened.info.works[0].audio === 5 && selOpened.info.works[0].projectAudio === 3 && selOpened.info.works[0].sessions === 2, JSON.stringify(selOpened.info.works[0]));

    // Complete v3 single backup for replace tests (taken before adding copies).
    const allRes = await exportBackup('full', {mode: 'auto'});
    ok('all export complete single', allRes.mode === 'single' && allRes.complete === true && allRes.parts.length === 1);
    const allFile = makeFile(await toBytes(allRes.parts[0].blob), allRes.parts[0].fileName);
    const allBytes = await toBytes(allFile);
    const allManifest = manifestOf(allBytes);
    ok('complete full manifest is v3 complete', allManifest.version === 3 && allManifest.kind === 'full' && allManifest.scope === 'complete');
    ok('complete full includes both works and settings', allManifest.cartridges.length === 2 && allManifest.assets.length === fixture.assetCount + 1 && allManifest.sessions.length === 3 && allManifest.audio.length === 5 && allManifest.prefs.length === 2);
    ok('complete full carries prefs data', strFromU8(unzipSync(allBytes)['manifest.json']).includes('PREFPRIVATE'));
    const allOpened = await openBackup(allFile);
    ok('all preview complete', allOpened.info.complete === true && allOpened.info.scope === 'complete' && allOpened.info.works.length === 2);

    // Default restore: new IDs, new assets, remapped sessions/audio keys preserved.
    const restored = await restoreOpenedBackup(await openBackup(selFile), {});
    ok('default restore mode is new', restored.mode === 'new' && restored.cartridges === 1 && restored.assets === fixture.assetCount && restored.sessions === 2 && restored.audio === 5, JSON.stringify(restored));
    const newId = restored.ids[0];
    ok('restored work has fresh ID', typeof newId === 'string' && newId && newId !== fixtureId);
    const newWork = await db.cartridges.get(newId);
    const oldWork = await db.cartridges.get(fixtureId);
    ok('restored work exists with suffix name', !!newWork && newWork.name === fixture.name + '（復元）' && newWork.id === newId, newWork?.name);
    ok('restored card matches source', JSON.stringify(newWork.card) === JSON.stringify(fixture.card));
    ok('source work unchanged', JSON.stringify(oldWork) === JSON.stringify(fixture));
    const newAssets = await db.assets.where('cartridgeId').equals(newId).toArray();
    const newAssetNames = newAssets.map((a) => a.name).sort();
    const oldAssetNames = fixtureAssets.map((a) => a.name).sort();
    ok('restored assets complete', newAssets.length === fixture.assetCount && JSON.stringify(newAssetNames) === JSON.stringify(oldAssetNames) && newAssets.every((a) => a.blob.size > 0 && a.mime));
    const oldAudio = await db.audio.where('owner').equals(fixtureId).toArray();
    const newAudio = await db.audio.where('owner').equals(newId).toArray();
    const keySet = (rows) => JSON.stringify(rows.map((r) => r.key).sort());
    ok('restored audio keys identical', newAudio.length === 5 && keySet(newAudio) === keySet(oldAudio));
    const newChoice = newAudio.find((r) => r.key === 'choice:0');
    const newTake = newAudio.find((r) => r.key.startsWith('take:'));
    ok('choice still links take id', newChoice && new TextDecoder().decode(newChoice.data) === 'take-1' && !!newTake);
    ok('note preserved', newAudio.some((r) => r.key === 'note:take-1' && new TextDecoder().decode(r.data) === 'メモ'));
    let prodOk = true;
    let prodErr = '';
    try { await verifyProduction(newAudio.filter((r) => /^(take|note|choice):/.test(r.key)), lines); } catch (e) { prodOk = false; prodErr = String(e?.message ?? e); }
    ok('restored production audio valid', prodOk, prodErr);
    const newSessions = await db.sessions.where('cartridgeId').equals(newId).toArray();
    ok('sessions remapped to new work', newSessions.length === 2 && newSessions.every((s) => s.cartridgeId === newId && !s.id.startsWith('sess-fix')) && newSessions.map((s) => s.title).sort().join('|') === 'Fix log 1|Fix log 2');
    const prefsAfter = JSON.stringify((await db.prefs.toArray()).sort((a, b) => a.key.localeCompare(b.key)));
    ok('prefs untouched by new restore', prefsAfter === JSON.stringify(prefsSeed.slice().sort((a, b) => a.key.localeCompare(b.key))));
    ok('old metadata kept, new metadata absent', assetMeta(fixtureId, fixtureAssets[0].name).alias === 'FIXALIAS' && assetMeta(newId, fixtureAssets[0].name).alias === '' && assetMeta('work-b', 'pic.png').alias === 'BALIAS');
    const snapAfterNew = await snapshot();
    ok('new restore adds without deleting', snapAfterNew.cartridges === 3 && snapAfterNew.assets === fixture.assetCount * 2 + 1 && snapAfterNew.sessions === 5 && snapAfterNew.audio === 10 && snapAfterNew.prefs === 2);

    const restored2 = await restoreOpenedBackup(await openBackup(selFile), {});
    const newId2 = restored2.ids[0];
    const work2 = await db.cartridges.get(newId2);
    ok('second new restore gets another unique ID/name', newId2 !== newId && newId2 !== fixtureId && work2?.name === fixture.name + '（復元2）' && (await db.cartridges.count()) === 4, work2?.name);
    ok('second copy audio intact', (await db.audio.where('owner').equals(newId2).count()) === 5);

    // Restoring one selected work out of a complete multi-work backup adds only that work.
    const partial = await restoreOpenedBackup(await openBackup(allFile), {workIds: ['work-b']});
    const partialCopy = await db.cartridges.get(partial.ids[0]);
    ok('partial restore from complete backup adds only selected work', partial.mode === 'new' && partial.cartridges === 1 && partial.assets === 1 && partial.sessions === 1 && partial.audio === 0 && partialCopy?.name === 'Work B（復元）' && (await db.cartridges.count()) === 5, JSON.stringify(partial));
    const partialAssets = await db.assets.where('cartridgeId').equals(partial.ids[0]).toArray();
    const partialSessions = await db.sessions.where('cartridgeId').equals(partial.ids[0]).toArray();
    ok('partial restore scopes assets/sessions/audio to selected work', partialAssets.length === 1 && partialAssets[0].name === 'pic.png' && partialSessions.length === 1 && partialSessions[0].title === 'B log' && (await db.audio.where('owner').equals(partial.ids[0]).count()) === 0 && (await db.sessions.where('cartridgeId').equals(fixtureId).count()) === 2);
    ok('partial restore leaves other works unchanged', (await db.audio.where('owner').equals(fixtureId).count()) === 5 && (await db.cartridges.get('work-b'))?.name === 'Work B');

    // Selected backup cannot replace all even with every work in that backup selected.
    const beforeSelReplace = await snapshot();
    await reject(
      'selected backup rejects replace-all',
      async () => restoreOpenedBackup(await openBackup(selFile), {mode: 'replace', workIds: [fixtureId], confirm: () => true}),
      /選択/,
    );
    ok('selected replace rejection leaves DB unchanged', await sameSnapshot(beforeSelReplace));

    // Complete backup replace requires all works selected, supports cancel, and replaces transactionally.
    const beforeReplaceAttempt = await snapshot();
    await reject(
      'replace-all requires selecting every work',
      async () => restoreOpenedBackup(await openBackup(allFile), {mode: 'replace', workIds: [fixtureId], confirm: () => true}),
      /すべての作品/,
    );
    await reject(
      'replace-all confirm cancel keeps data',
      async () => restoreOpenedBackup(await openBackup(allFile), {mode: 'replace', confirm: () => false}),
      /取り消し/,
    );
    ok('replace gate/cancel leave DB unchanged', await sameSnapshot(beforeReplaceAttempt));

    // Mutate local data, then replace with the complete backup.
    await db.cartridges.add(makeWork('tmp', {assetCount: 1}));
    await db.assets.add({cartridgeId: 'tmp', name: 'pic.png', mime: 'image/png', blob: imageBlob([1, 2, 3, 4])});
    saveAssetMeta('tmp', 'pic.png', {alias: 'TMPALIAS', memo: 'TMPMEMO'});
    await db.sessions.add({id: 'sess-tmp', cartridgeId: 'tmp', title: 'tmp', updatedAt: 99, fmIndex: 0, messages: [], scriptstate: {}});
    await db.prefs.put({key: 'other-pref', value: {secret: 'CHANGED'}});
    let confirmMsg = '';
    const replaced = await useViewerStore.getState().restoreBackup(await openBackup(allFile), {
      mode: 'replace',
      confirm: (msg) => { confirmMsg = msg; return true; },
    });
    ok('replace returns replace mode and counts', !!replaced && replaced.mode === 'replace' && replaced.cartridges === 2 && replaced.assets === fixture.assetCount + 1 && replaced.sessions === 3 && replaced.audio === 5 && replaced.prefs === 2, JSON.stringify(replaced));
    ok('replace confirm explains loss', /置換/.test(confirmMsg) && /現在/.test(confirmMsg) && /復元後/.test(confirmMsg) && /設定も置換/.test(confirmMsg));
    ok('replace restores original IDs', JSON.stringify(replaced.ids.slice().sort()) === JSON.stringify([fixtureId, 'work-b'].sort()));
    ok('replace prunes temp metadata and keeps restored metadata', assetMeta('tmp', 'pic.png').alias === '' && assetMeta(fixtureId, fixtureAssets[0].name).alias === 'FIXALIAS' && assetMeta('work-b', 'pic.png').alias === 'BALIAS');
    const afterReplace = await snapshot();
    ok('replace restores exact snapshot', JSON.stringify(afterReplace) === JSON.stringify(seeded), JSON.stringify({afterReplace, seeded}));

    // ---------- Old formats ----------
    await reset();
    const legacyWork = {id: 'old-a', name: 'Old A', fileName: 'old.charx', importedAt: 123, assetCount: 1, card: {data: {name: 'Old A', extensions: {byobu: {cast: {a: {}}, lines: [{speaker: 'a', text: 'ok'}]}}}}};
    await db.cartridges.add(legacyWork);
    await db.assets.add({cartridgeId: 'old-a', name: 'pic.png', mime: 'image/png', blob: imageBlob([1, 2, 3, 4])});
    await db.prefs.put({key: 'p', value: 'KEEP'});
    const oldTake = {id: 'old-take', createdAt: Date.now(), line: 0, voice: 'v', text: 'ok', seed: 1, seconds: 0.08};
    await db.audio.bulkAdd([
      {owner: 'old-a', key: 'take:' + JSON.stringify(oldTake), data: makeWav()},
      {owner: 'old-a', key: 'choice:0', data: enc('old-take').buffer},
      {owner: 'old-a', key: 'note:old-take', data: enc('メモ').buffer},
      {owner: 'old-a', key: 'enabled', data: new ArrayBuffer(0)},
    ]);
    const oldLight = {
      format: 'byobu-viewer-backup', version: 1, exportedAt: new Date().toISOString(), kind: 'light',
      cartridges: [legacyWork], assets: [{cartridgeId: 'old-a', name: 'pic.png', mime: 'image/png'}], sessions: [], prefs: [],
    };
    const oldLightFile = makeFile(JSON.stringify(oldLight), 'old-light.json');
    const oldLightOpened = await openBackup(oldLightFile);
    ok('old v1 light opens as complete', oldLightOpened.info.complete === true && oldLightOpened.info.oldFormat === true && oldLightOpened.info.works.length === 1);
    const oldLightReplace = await restoreOpenedBackup(oldLightOpened, {mode: 'replace', confirm: () => true});
    ok('old v1 light replace works', oldLightReplace.mode === 'replace' && oldLightReplace.cartridges === 1 && oldLightReplace.assets === 1 && (await db.cartridges.get('old-a'))?.name === 'Old A' && (await db.prefs.count()) === 0);
    // Old light add-new clones local work/assets/audio under a new ID and leaves prefs alone.
    await db.prefs.put({key: 'p', value: 'KEEP2'});
    const oldLightNew = await importBackup(makeFile(JSON.stringify(oldLight), 'old-light.json'));
    const oldCopyId = oldLightNew.ids[0];
    ok('old v1 light default add-new', oldLightNew.mode === 'new' && oldCopyId !== 'old-a' && oldLightNew.cartridges === 1 && oldLightNew.assets === 1);
    const oldCopy = await db.cartridges.get(oldCopyId);
    ok('old light copy name and asset', oldCopy?.name === 'Old A（復元）' && (await db.assets.where('cartridgeId').equals(oldCopyId).count()) === 1 && (await db.cartridges.count()) === 2);
    const oldCopyAudio = await db.audio.where('owner').equals(oldCopyId).toArray();
    ok('old light add-new clones production audio links', oldCopyAudio.length === 4 && JSON.stringify(oldCopyAudio.map((r) => r.key).sort()) === JSON.stringify(['choice:0', 'enabled', 'note:old-take', 'take:' + JSON.stringify(oldTake)].sort()) && new TextDecoder().decode(oldCopyAudio.find((r) => r.key === 'choice:0').data) === 'old-take');
    let oldLightProdOk = true;
    try { await verifyProduction(oldCopyAudio.filter((r) => /^(take|choice|note):/.test(r.key)), 1); } catch { oldLightProdOk = false; }
    ok('old light cloned production audio validates', oldLightProdOk);
    ok('old light add-new keeps prefs', (await db.prefs.get('p'))?.value === 'KEEP2');
    // Missing local source rejects light restore without changes.
    await reset();
    const beforeMissingLight = await snapshot();
    await reject('light add-new requires matching local work', () => importBackup(makeFile(JSON.stringify(oldLight), 'old-light.json')), /軽量版と現在の作品が一致/);
    await reject('old light replace requires matching local work', () => importBackup(makeFile(JSON.stringify(oldLight), 'old-light.json'), {mode: 'replace', confirm: () => true}), /軽量版と現在の作品が一致/);
    ok('missing light source leaves DB unchanged', await sameSnapshot(beforeMissingLight));
    await reject('v1 with audio rejected as unsupported', () => openBackup(makeFile(JSON.stringify({...oldLight, audio: []}), 'bad.json')), /^対応していないバックアップ形式です。$/);
    // Old v1 full (no audio) zip can be added as new and replaced.
    const oldFull = {
      format: 'byobu-viewer-backup', version: 1, exportedAt: new Date().toISOString(), kind: 'full',
      cartridges: [legacyWork], assets: [{cartridgeId: 'old-a', name: 'pic.png', mime: 'image/png', path: 'assets/0'}], sessions: [], prefs: [],
    };
    const oldFullZip = zipSync({'manifest.json': strToU8(JSON.stringify(oldFull)), 'assets/0': new Uint8Array([9, 8, 7])});
    await db.prefs.put({key: 'p', value: 'OLDKEEP'});
    const oldFullNew = await importBackup(makeFile(oldFullZip, 'old-full.zip'));
    const oldFullCopyId = oldFullNew.ids[0];
    const oldFullAsset = await db.assets.get([oldFullCopyId, 'pic.png']);
    ok('old v1 full add-new clones asset bytes', oldFullNew.mode === 'new' && oldFullCopyId !== 'old-a' && oldFullAsset && (await toBytes(oldFullAsset.blob)).join(',') === '9,8,7' && (await db.prefs.get('p'))?.value === 'OLDKEEP');
    const oldFullReplace = await restoreOpenedBackup(await openBackup(makeFile(oldFullZip, 'old-full.zip')), {mode: 'replace', confirm: () => true});
    ok('old v1 full replace works and replaces settings', oldFullReplace.mode === 'replace' && oldFullReplace.cartridges === 1 && (await db.cartridges.count()) === 1 && (await db.cartridges.get('old-a')) !== undefined && (await db.prefs.count()) === 0);

    // ---------- Corrupt inputs rejected before any change ----------
    await reset();
    await db.cartridges.add(makeWork('safe', {assetCount: 1}));
    await db.assets.add({cartridgeId: 'safe', name: 'pic.png', mime: 'image/png', blob: imageBlob()});
    saveAssetMeta('safe', 'pic.png', {alias: 'SAFE', memo: 'MEMO'});
    await db.prefs.put({key: 'p', value: 'SAFE'});
    const safeSnap = await snapshot();
    const expectUnchanged = async (name) => { ok(name + ' leaves DB unchanged', await sameSnapshot(safeSnap)); };

    await reject('truncated zip rejected', () => openBackup(makeFile(allBytes.slice(0, Math.max(4, allBytes.length - 40)), 'trunc.zip')));
    await expectUnchanged('truncated zip');
    await reject('missing manifest rejected', () => openBackup(makeFile(zipSync({'assets/0': new Uint8Array([1])}), 'nomani.zip')), /manifest\.json/);
    await expectUnchanged('missing manifest');

    const allEntries = unzipSync(allBytes);
    const withJunk = {...allEntries, 'junk.txt': strToU8('x')};
    await reject('extra zip entry rejected', () => openBackup(makeFile(zipSync(withJunk), 'junk.zip')), /ファイル数/);
    await expectUnchanged('extra zip entry');
    const noAsset = {...allEntries};
    delete noAsset['assets/0'];
    await reject('missing asset rejected', () => openBackup(makeFile(zipSync(noAsset), 'noasset.zip')), /アセット/);
    await expectUnchanged('missing asset');

    const badSize = JSON.parse(strFromU8(allEntries['manifest.json']));
    badSize.audio[0].size += 5;
    await reject('tampered audio size rejected', () => openBackup(makeFile(zipSync({...allEntries, 'manifest.json': strToU8(JSON.stringify(badSize))}), 'badsize.zip')), /参照またはサイズ/);
    await expectUnchanged('tampered audio size');

    const badWav = JSON.parse(strFromU8(allEntries['manifest.json']));
    const takeIdx = badWav.audio.findIndex((r) => r.key.startsWith('take:'));
    const badWavEntries = {...allEntries};
    const takeLen = allEntries[`audio/${takeIdx}`].length;
    badWavEntries[`audio/${takeIdx}`] = new Uint8Array(takeLen).fill(0);
    await reject('invalid adopted take audio rejected', () => openBackup(makeFile(zipSync(badWavEntries), 'badwav.zip')), /採用テイクを再生/);
    await expectUnchanged('invalid adopted take audio');

    const badChoice = JSON.parse(strFromU8(allEntries['manifest.json']));
    const choiceIdx = badChoice.audio.findIndex((r) => r.key === 'choice:0');
    const choiceBytes = enc('missing-take');
    badChoice.audio[choiceIdx].size = choiceBytes.length;
    await reject('choice pointing to missing take rejected', () => openBackup(makeFile(zipSync({...allEntries, 'manifest.json': strToU8(JSON.stringify(badChoice)), [`audio/${choiceIdx}`]: choiceBytes}), 'badchoice.zip')), /採用テイク/);
    await expectUnchanged('choice pointing to missing take');

    const badCount = JSON.parse(strFromU8(allEntries['manifest.json']));
    badCount.cartridges[0].assetCount += 1;
    await reject('asset count mismatch rejected', () => openBackup(makeFile(zipSync({...allEntries, 'manifest.json': strToU8(JSON.stringify(badCount))}), 'badcount.zip')), /素材数が一致/);
    await expectUnchanged('asset count mismatch');

    const tooMany = {
      format: 'byobu-viewer-backup', version: 1, exportedAt: new Date().toISOString(), kind: 'light',
      cartridges: Array.from({length: 1001}, (_, i) => makeWork('m' + i)), assets: [], sessions: [], prefs: [],
    };
    await reject('over-limit manifest rejected', () => openBackup(makeFile(JSON.stringify(tooMany), 'many.json')), /件数が上限/);
    await expectUnchanged('over-limit manifest');

    const dupZipBytes = await new Promise((resolve, rejectZip) => {
      const chunks = [];
      const z = new Zip((err, data, last) => {
        if (err) { rejectZip(err); return; }
        if (data.length) chunks.push(data);
        if (last) {
          const total = chunks.reduce((n, c) => n + c.length, 0);
          const out = new Uint8Array(total);
          let at = 0;
          for (const c of chunks) { out.set(c, at); at += c.length; }
          resolve(out);
        }
      });
      const add = () => {
        const entry = new ZipPassThrough('manifest.json');
        z.add(entry);
        entry.push(strToU8(JSON.stringify({...oldLight, kind: 'full', version: 2, audio: []})), true);
      };
      add(); add(); z.end();
    });
    await reject('duplicate zip entry rejected', () => openBackup(makeFile(dupZipBytes, 'dup.zip')), /重複/);
    try { await openBackup(makeFile(dupZipBytes, 'dup.zip')); } catch (e) { ok('duplicate error is not a limit error', !/上限/.test(String(e?.message))); }
    await expectUnchanged('duplicate zip entry');

    const validSel = await openBackup(selFile);
    await reject('restore rejects unknown selected work', () => restoreOpenedBackup(validSel, {workIds: ['not-in-backup']}), /指定が不正/);
    await reject('restore rejects empty selection', () => restoreOpenedBackup(validSel, {workIds: []}), /選択/);
    await reject('restore rejects duplicate selection', () => restoreOpenedBackup(validSel, {workIds: [fixtureId, fixtureId]}), /重複/);
    await reject('restore rejects bad mode', () => restoreOpenedBackup(validSel, {mode: 'replace-all'}), /復元方法/);
    await expectUnchanged('invalid restore selections');

    // ---------- Split / auto / single and bounded groups ----------
    await reset();
    const manyWorks = Array.from({length: 1001}, (_, i) => ({
      id: 's' + i, name: 'S' + i, fileName: 's' + i + '.charx', importedAt: 10 + i, assetCount: 0, card: {data: {name: 'S' + i}},
    }));
    await db.cartridges.bulkAdd(manyWorks);
    await db.prefs.put({key: 'p', value: 'SPLITPREF'});
    const splitSnap = await snapshot();
    const splitRes = await exportBackup('full', {mode: 'auto'});
    ok('auto split yields 2 independent files', splitRes.mode === 'split' && splitRes.complete === false && splitRes.parts.length === 2, JSON.stringify({mode: splitRes.mode, n: splitRes.parts?.length}));
    const partFiles = [];
    let splitWorks = 0;
    const groupIds = new Set();
    for (let i = 0; i < splitRes.parts.length; i++) {
      const part = splitRes.parts[i];
      const bytes = await toBytes(part.blob);
      const m = manifestOf(bytes);
      const entries = unzipSync(bytes);
      const text = strFromU8(entries['manifest.json']);
      ok(`split part ${i + 1} manifest`, m.version === 3 && m.scope === 'split' && m.kind === 'full' && m.part.index === i + 1 && m.part.total === 2 && m.cartridges.length <= 1000 && m.prefs.length === 0 && m.audio.length === 0 && Object.keys(entries).length === 1, JSON.stringify({scope: m.scope, part: m.part, n: m.cartridges.length}));
      ok(`split part ${i + 1} file name and works`, new RegExp(`${i + 1}of2`).test(part.fileName) && part.workIds.length === m.cartridges.length && part.workNames.length === m.cartridges.length, part.fileName);
      ok(`split part ${i + 1} has no settings leak`, !text.includes('SPLITPREF'));
      groupIds.add(m.part.groupId);
      splitWorks += m.cartridges.length;
      partFiles.push(makeFile(bytes, part.fileName));
      const openedPart = await openBackup(partFiles[i]);
      ok(`split part ${i + 1} preview`, openedPart.info.complete === false && openedPart.info.scope === 'split' && openedPart.info.part.index === i + 1);
    }
    ok('split covers every work once', splitWorks === 1001 && String(splitRes.parts.map((p) => p.workIds.length)) === '1000,1', String(splitWorks));
    ok('split parts share group id', groupIds.size === 1);

    await reject('single mode rejects over-limit full export', () => exportBackup('full', {mode: 'single'}), /単一ファイル/);
    await reject('legacy exportFullBackup rejects over-limit with .byobu hint', exportFullBackup, /制作保存.*\.byobu/);
    await reject('legacy exportLightBackup rejects over-limit with .byobu hint', exportLightBackup, /制作保存.*\.byobu/);

    const openedSplit = await openBackup(partFiles[0]);
    await reject('split part rejects replace-all', () => restoreOpenedBackup(openedSplit, {mode: 'replace', workIds: openedSplit.manifest.cartridges.map((c) => c.id), confirm: () => true}), /分割/);
    ok('split replace rejection leaves DB unchanged', await sameSnapshot(splitSnap));

    // Abort during export: no changes, AbortError surfaced.
    const controller = new AbortController();
    const exportPromise = exportBackup('full', {mode: 'auto', signal: controller.signal});
    controller.abort();
    let abortOk = false;
    try { await exportPromise; } catch (e) { abortOk = isAbortError(e); }
    ok('aborted export rejects with AbortError', abortOk);
    ok('aborted export leaves DB unchanged', await sameSnapshot(splitSnap));

    // Restore one split part as new IDs.
    const splitRestore = await restoreOpenedBackup(openedSplit, {});
    const names = (await db.cartridges.toArray()).map((c) => c.name);
    ok('split part restores as new IDs', splitRestore.mode === 'new' && splitRestore.cartridges === 1000 && splitRestore.ids.every((id) => !id.startsWith('s') || id.length > 4) && (await db.cartridges.count()) === 2001);
    ok('split restore keeps unique names', new Set(names).size === names.length, `${new Set(names).size}/${names.length}`);
    ok('split restore leaves prefs alone', (await db.prefs.get('p'))?.value === 'SPLITPREF');
    ok('split restore keeps originals', !!(await db.cartridges.get('s0')) && !!(await db.cartridges.get('s1000')));
    const splitNewIds = new Set(splitRestore.ids);
    ok('split restore new works have fresh IDs', splitNewIds.size === 1000 && !splitNewIds.has('s0') && !splitNewIds.has('s999'));

    // Light split part + default add-new using local matching works.
    await reset();
    await db.cartridges.bulkAdd(manyWorks);
    await db.prefs.put({key: 'p', value: 'LIGHTSPLIT'});
    const lightSplit = await exportBackup('light', {mode: 'split'});
    ok('light split yields 2 JSON parts', lightSplit.mode === 'split' && lightSplit.kind === 'light' && lightSplit.parts.length === 2 && lightSplit.parts.every((p) => p.fileName.endsWith('.json')));
    const lightPart2 = makeFile(await toBytes(lightSplit.parts[1].blob), lightSplit.parts[1].fileName);
    const lightPart2Opened = await openBackup(lightPart2);
    ok('light split part is incomplete', lightPart2Opened.info.complete === false && lightPart2Opened.info.kind === 'light' && lightPart2Opened.info.works.every((w) => w.localMatch === true) && lightPart2Opened.info.works.length === 1, String(lightPart2Opened.info.works.length));
    const lightRestore = await restoreOpenedBackup(lightPart2Opened, {});
    ok('light split part adds new copy', lightRestore.mode === 'new' && lightRestore.cartridges === 1 && (await db.cartridges.count()) === 1002 && (await db.prefs.get('p'))?.value === 'LIGHTSPLIT');

    // ---------- UI: selection, export list/download, preview-first restore ----------
    await reset();
    const uiWorkA = {
      id: 'ui-a', name: 'UI A', fileName: 'ui-a.charx', importedAt: 21, assetCount: 1,
      card: {data: {name: 'UI A', extensions: {byobu: {cast: {a: {}}, lines: [{speaker: 'a', text: 'ok'}]}}}},
    };
    const uiWorkB = {id: 'ui-b', name: 'UI B', fileName: 'ui-b.charx', importedAt: 22, assetCount: 1, card: {data: {name: 'UI B'}}};
    await db.cartridges.bulkAdd([uiWorkA, uiWorkB]);
    await db.assets.bulkAdd([
      {cartridgeId: 'ui-a', name: 'pic.png', mime: 'image/png', blob: imageBlob([1, 1, 1])},
      {cartridgeId: 'ui-b', name: 'pic.png', mime: 'image/png', blob: imageBlob([2, 2, 2])},
    ]);
    await db.prefs.put({key: 'p', value: 'UIKEEP'});
    await useViewerStore.getState().bootstrap();
    await sleep(100);
    ok('shelf UI renders backup section', await waitFor(() => !!document.body.textContent?.includes('バックアップ書き出し')));
    ok('shelf UI selects all works by default', await waitFor(() => document.body.textContent?.includes('2/2') ?? false, 4000));
    ok('shelf UI renders restore section', !!document.body.textContent?.includes('バックアップ復元'));
    const exportSelect = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'auto'));
    ok('export mode selector has auto/single/split', !!exportSelect && [...exportSelect.options].map((o) => o.value).join(',') === 'auto,single,split');
    const exportButton = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('選択した作品を書き出す'));
    ok('export button present', !!exportButton);

    const completeExport = await exportBackup('full', {mode: 'auto'});
    const completeFile = makeFile(await toBytes(completeExport.parts[0].blob), completeExport.parts[0].fileName);
    const selectedExport = await exportBackup('full', {mode: 'auto', workIds: ['ui-a']});
    const selectedUiFile = makeFile(await toBytes(selectedExport.parts[0].blob), selectedExport.parts[0].fileName);

    // Intercept anchor downloads from the UI.
    const clicks = [];
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { clicks.push({download: this.download, href: this.href}); };
    try {
      exportButton.click();
      ok('UI export shows result list', await waitFor(() => !!document.querySelector('[aria-label="書き出したバックアップ"]')));
      const resultRegion = document.querySelector('[aria-label="書き出したバックアップ"]');
      ok('UI single export auto-downloads once', clicks.length === 1 && /^byobu-backup-full-.*\.zip$/.test(clicks[0].download), JSON.stringify(clicks));
      ok('UI result lists file and works', !!resultRegion && resultRegion.textContent.includes('単一ファイル') && resultRegion.textContent.includes('UI A') && resultRegion.textContent.includes('UI B'));
      ok('UI result has individual save button', !!resultRegion && [...resultRegion.querySelectorAll('button')].some((b) => b.textContent?.includes('このファイルを保存')));
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
    }

    // Preview selected backup through the real file input.
    const backupInput = document.querySelector('input[type=file][accept*="application/json"]');
    ok('backup file input present', !!backupInput);
    const chooseFile = async (file) => {
      const dt = new DataTransfer();
      dt.items.add(file);
      backupInput.files = dt.files;
      backupInput.dispatchEvent(new Event('change', {bubbles: true}));
    };
    await chooseFile(selectedUiFile);
    ok('selected preview UI opens', await waitFor(() => !!document.querySelector('[aria-label="バックアップ復元の確認"]')));
    const previewRegion = () => document.querySelector('[aria-label="バックアップ復元の確認"]');
    ok('selected preview marks incomplete', !!previewRegion() && previewRegion().textContent.includes('選択作品バックアップ'));
    const restoreRadios = () => [...document.querySelectorAll('input[name="restore-mode"]')];
    ok('default restore mode is new', restoreRadios().length === 2 && restoreRadios()[0].checked === true && restoreRadios()[1].checked === false);
    ok('replace disabled for selected backup', restoreRadios()[1].disabled === true);
    const uiSnapBefore = await snapshot();
    const cancelButton = [...previewRegion().querySelectorAll('button')].find((b) => b.textContent?.includes('取り消す'));
    ok('preview has cancel button', !!cancelButton);
    cancelButton.click();
    ok('cancel closes preview without changes', await waitFor(() => !previewRegion()) && await sameSnapshot(uiSnapBefore));

    // Complete backup preview: replace enabled only while all works are selected.
    await chooseFile(completeFile);
    ok('complete preview UI opens', await waitFor(() => !!previewRegion()));
    ok('complete preview marks complete single', previewRegion().textContent.includes('完全な単一バックアップ'));
    ok('complete preview keeps new as default', restoreRadios()[0].checked === true && restoreRadios()[1].checked === false);
    ok('replace radio enabled for complete all-selected', restoreRadios()[1].disabled === false);
    const workChecks = () => [...previewRegion().querySelectorAll('input[type=checkbox]')];
    ok('preview lists both works', workChecks().length === 2 && workChecks().every((c) => c.checked));
    workChecks()[0].click();
    ok('replace disabled when a work is unselected', await waitFor(() => restoreRadios()[1].disabled === true));
    workChecks()[0].click();
    ok('replace re-enabled when all selected', await waitFor(() => restoreRadios()[1].disabled === false));
    restoreRadios()[1].click();
    ok('replace radio can be explicitly selected', await waitFor(() => restoreRadios()[1].checked === true));
    previewRegion().querySelectorAll('button');
    const cancel2 = [...previewRegion().querySelectorAll('button')].find((b) => b.textContent?.includes('取り消す'));
    cancel2.click();
    ok('cancel complete preview leaves DB unchanged', await waitFor(() => !previewRegion()) && await sameSnapshot(uiSnapBefore));

    // UI default restore adds a new-ID copy.
    await chooseFile(selectedUiFile);
    ok('preview reopens for add-new', await waitFor(() => !!previewRegion()));
    const addButton = [...previewRegion().querySelectorAll('button')].find((b) => b.textContent?.includes('新しいIDで追加して復元'));
    ok('add-new restore button present', !!addButton);
    addButton.click();
    ok('UI add-new restore completes and closes preview', await waitFor(() => !previewRegion() && (document.body.textContent?.includes('新しいIDで追加') ?? false), 8000));
    const uiWorks = await db.cartridges.toArray();
    const uiCopy = uiWorks.find((c) => c.id !== 'ui-a' && c.id !== 'ui-b');
    ok('UI add-new adds copy with new ID/name', uiWorks.length === 3 && !!uiCopy && uiCopy.name === 'UI A（復元）' && (await db.assets.where('cartridgeId').equals(uiCopy.id).count()) === 1);
    ok('UI add-new leaves prefs and originals', (await db.prefs.get('p'))?.value === 'UIKEEP' && !!(await db.cartridges.get('ui-a')) && !!(await db.cartridges.get('ui-b')));

    // UI split list: two files, no auto-download burst, individual download works.
    await reset();
    await db.cartridges.bulkAdd(manyWorks);
    await useViewerStore.getState().bootstrap();
    ok('split UI renders works', await waitFor(() => !!document.querySelector('select') && document.body.textContent.includes('1001/1001'), 8000));
    const splitSelect = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'split'));
    const selectSetter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    selectSetter.call(splitSelect, 'split');
    splitSelect.dispatchEvent(new Event('change', {bubbles: true}));
    await waitFor(() => splitSelect.value === 'split');
    const clicks2 = [];
    const origClick2 = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { clicks2.push({download: this.download}); };
    try {
      const exportButton2 = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('選択した作品を書き出す'));
      exportButton2.click();
      const splitShown = await waitFor(() => !!document.querySelector('[aria-label="書き出したバックアップ"]'), 20000);
      if (!splitShown) {
        const st = useViewerStore.getState();
        failed.push('debug split UI: ' + JSON.stringify({error: st.error, notice: st.notice, loading: st.loading, disabled: exportButton2.disabled, hasButton: !!exportButton2, text: document.body.textContent?.slice(0, 300)}));
      }
      ok('UI split export shows result list', splitShown);
      const region2 = document.querySelector('[aria-label="書き出したバックアップ"]');
      if (region2) {
        const saveButtons = [...region2.querySelectorAll('button')].filter((b) => b.textContent?.includes('このファイルを保存'));
        ok('UI split lists 2 files with individual save', saveButtons.length === 2 && region2.textContent.includes('2ファイルに分割') && region2.textContent.includes('パート 1/2') && region2.textContent.includes('パート 2/2'), String(saveButtons.length));
        ok('UI split does not auto-download', clicks2.length === 0, JSON.stringify(clicks2));
        saveButtons[0]?.click();
        ok('UI individual download starts one file', clicks2.length === 1 && /split-.*1of2\.zip$/.test(clicks2[0].download), JSON.stringify(clicks2));
      }
    } finally {
      HTMLAnchorElement.prototype.click = origClick2;
    }

    return failed;
  } finally {
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    try { localStorage.clear(); } catch {}
  }
}

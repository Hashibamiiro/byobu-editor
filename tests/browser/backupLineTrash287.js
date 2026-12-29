// Isolated browser checks for backup line-trash archive (localhost:4184, fresh profile).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {
  exportBackup, exportLightBackup, openBackup, restoreOpenedBackup,
} from '/src/core/backup.ts';
import {archiveDeletedLine, restoreDeletedLine} from '/src/core/lineTrash.ts';
import {planStructure} from '/src/core/structurePlan.ts';
import {planStructureAudioRows, validateStructureAudioRows} from '/src/core/structureAudio.ts';
import {saveAssetMeta} from '/src/core/assetMeta.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync, unzipSync, strToU8, strFromU8} from 'fflate';

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const checks = [];
const failed = [];
function ok(name, cond, detail = '') {
  if (cond) checks.push(name);
  else failed.push(detail ? `${name}: ${detail}` : name);
}
const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const bytesOf = (buffer) => new Uint8Array(buffer);
const toArray = (buffer) => [...new Uint8Array(buffer)];
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const imgBlob = (values) => new Blob([Uint8Array.of(...values)], {type: 'image/png'});
const fileOf = (data, name = 'backup.zip', type = 'application/zip') => new File([data], name, {type});
const manifestOf = (u8) => JSON.parse(strFromU8(unzipSync(u8)['manifest.json']));
const takeKey = (take) => 'take:' + JSON.stringify(take);
const makeWork = (id, extra = {}) => ({
  id, name: 'W' + id, fileName: id + '.charx', importedAt: 1, assetCount: 0,
  card: {data: {name: 'W' + id}}, ...extra,
});

function makeWav(seconds = 0.05, rate = 8000, amp = 1500) {
  const samples = Math.max(1, Math.floor(seconds * rate));
  const buf = new ArrayBuffer(44 + samples * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(i * 0.25) * amp), true);
  return buf;
}

async function snapshot() {
  const [cartridges, assets, sessions, audio, prefs, assetTrash, lineTrash, lineTrashAudio] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.sessions.toArray(), db.audio.toArray(),
    db.prefs.toArray(), db.assetTrash.toArray(), db.lineTrash.toArray(), db.lineTrashAudio.toArray(),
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
      owner: r.owner, key: r.key, bytes: toArray(r.data),
    })).sort((a, b) => (a.owner + '\0' + a.key).localeCompare(b.owner + '\0' + b.key)),
    prefs: prefs.map((p) => ({key: p.key, value: p.value})).sort((a, b) => a.key.localeCompare(b.key)),
    assetTrash: await Promise.all(assetTrash.map(async (r) => ({
      id: r.id, owner: r.owner, name: r.name, created: r.created, reason: r.reason,
      alias: r.alias ?? null, memo: r.memo ?? null,
      groupId: r.groupId ?? null, groupSize: r.groupSize ?? null, groupIndex: r.groupIndex ?? null,
      size: r.blob.size, type: r.blob.type, bytes: [...await bytes(r.blob)],
    }))).then((rows) => rows.sort((a, b) => a.id.localeCompare(b.id))),
    lineTrash: lineTrash.map((r) => ({
      id: r.id, owner: r.owner, index: r.index, created: r.created, speaker: r.speaker,
      text: r.text, line: r.line, lineId: r.lineId ?? null, prevLineId: r.prevLineId ?? null,
      nextLineId: r.nextLineId ?? null, takeCount: r.takeCount, memoCount: r.memoCount,
    })).sort((a, b) => a.id.localeCompare(b.id)),
    lineTrashAudio: lineTrashAudio.map((r) => ({
      trashId: r.trashId, owner: r.owner, key: r.key, bytes: toArray(r.data),
    })).sort((a, b) => (a.trashId + '\0' + a.key).localeCompare(b.trashId + '\0' + b.key)),
    storage: Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]),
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

const DROP = {
  kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
};

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') {
    throw Error('Use isolated backupLineTrash287 origin http://localhost:4184');
  }
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('backupLineTrash287 requires an empty isolated DB');
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(name + `: wrong error: ${msg}`);
    }
  };

  try {
    // ================= Section 1: real fixture archive roundtrip =================
    const response = await fetch(fixtureUrl);
    if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
    const fixtureBytes = new Uint8Array(await response.arrayBuffer());
    const {id: fixtureId} = await parseAndStoreCharx(new File([fixtureBytes], 'bell-278f-qa.charx'));
    const fixture = await db.cartridges.get(fixtureId);
    const originalScript = structuredClone(fixture.card.data.extensions.byobu);
    const originalLines = structuredClone(originalScript.lines);
    ok('fixture imported with 65 assets and script', fixture.assetCount === 65
      && (await db.assets.where('cartridgeId').equals(fixtureId).count()) === 65
      && originalLines.length === 14, `${fixture.assetCount}/${originalLines.length}`);
    const fixtureAssets = await db.assets.where('cartridgeId').equals(fixtureId).toArray();
    const assetA = fixtureAssets[0].name;
    saveAssetMeta(fixtureId, assetA, {alias: 'META_LINE287', memo: 'META_MEMO_287'});
    await db.assetTrash.add({
      id: 'line287-asset-trash', owner: fixtureId, name: 'old-line287.png',
      blob: imgBlob([31, 32]), created: 300, reason: 'replace',
      alias: 'ATRASH_ALIAS_287', memo: 'ATRASH_MEMO_287',
    });

    const idx = 1;
    const t1 = {id: 'lt-take-1', line: idx, voice: 'ruby-v', text: '削除行1テイク1', seed: 11, seconds: 0.05, createdAt: 101};
    const t2 = {id: 'lt-take-2', line: idx, voice: 'ruby-v', text: '削除行1テイク2', seed: 12, seconds: 0.05, createdAt: 102};
    const rows1 = [
      {owner: fixtureId, key: 'enabled', data: new ArrayBuffer(0)},
      {owner: fixtureId, key: takeKey(t1), data: makeWav(0.05, 8000, 1500)},
      {owner: fixtureId, key: takeKey(t2), data: makeWav(0.05, 16000, 1200)},
      {owner: fixtureId, key: 'choice:1', data: ENC.encode('lt-take-1').buffer},
      {owner: fixtureId, key: 'note:lt-take-1', data: ENC.encode('memo-1-α').buffer},
      {owner: fixtureId, key: 'note:lt-take-2', data: ENC.encode('memo-1-β').buffer},
    ];
    const rows1Bytes = new Map(rows1.filter((r) => r.key !== 'enabled').map((r) => [r.key, bytesOf(r.data)]));
    const script1 = planStructure(originalScript, idx, DROP);
    const rowsAfter1 = planStructureAudioRows(rows1, originalScript.lines.length, {kind: 'delete', index: idx}, fixtureId).afterRows;

    const t3 = {id: 'lt-take-3', line: 1, voice: 'ametista-v', text: '削除行2テイク1', seed: 21, seconds: 0.05, createdAt: 201};
    const t4 = {id: 'lt-take-4', line: 1, voice: 'ametista-v', text: '削除行2テイク2', seed: 22, seconds: 0.05, createdAt: 202};
    const rows2Only = [
      {owner: fixtureId, key: takeKey(t3), data: makeWav(0.05, 12000, 1700)},
      {owner: fixtureId, key: takeKey(t4), data: makeWav(0.05, 11000, 1400)},
      {owner: fixtureId, key: 'choice:1', data: ENC.encode('lt-take-3').buffer},
      {owner: fixtureId, key: 'note:lt-take-3', data: ENC.encode('memo-2-γ').buffer},
      {owner: fixtureId, key: 'note:lt-take-4', data: ENC.encode('memo-2-δ').buffer},
    ];
    const rows2Bytes = new Map(rows2Only.map((r) => [r.key, bytesOf(r.data)]));
    const script2 = planStructure(script1, 1, DROP);
    const rowsAfter2 = planStructureAudioRows(
      [...rowsAfter1, ...rows2Only], script1.lines.length, {kind: 'delete', index: 1}, fixtureId,
    ).afterRows;

    let trash1Id = '';
    let trash2Id = '';
    await db.transaction(
      'rw', [db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio],
      async () => {
        trash1Id = await archiveDeletedLine(fixtureId, originalScript, idx, rows1);
        trash2Id = await archiveDeletedLine(fixtureId, script1, 1, [...rowsAfter1, ...rows2Only]);
        await db.audio.where('owner').equals(fixtureId).delete();
        if (rowsAfter2.length) {
          await db.audio.bulkPut(rowsAfter2.map((r) => ({owner: fixtureId, key: r.key, data: r.data})));
        }
        await db.cartridges.put({
          ...fixture,
          card: {
            ...fixture.card,
            data: {
              ...fixture.card.data,
              extensions: {...fixture.card.data.extensions, byobu: script2},
            },
          },
        });
      },
    );
    const archived1 = await db.lineTrash.get(trash1Id);
    const archived2 = await db.lineTrash.get(trash2Id);
    ok('two deleted lines archived with takes and memos', !!trash1Id && !!trash2Id
      && archived1?.text === originalLines[1].text && archived1?.takeCount === 2 && archived1?.memoCount === 2
      && archived2?.text === originalLines[2].text && archived2?.takeCount === 2 && archived2?.memoCount === 2
      && (await db.lineTrashAudio.where('trashId').equals(trash1Id).count()) === 5
      && (await db.lineTrashAudio.where('trashId').equals(trash2Id).count()) === 5,
      JSON.stringify({a: archived1?.text, b: archived2?.text}));
    const afterDelete = structuredClone((await db.cartridges.get(fixtureId)).card.data.extensions.byobu);
    ok('fixture script shortened by two archived lines', afterDelete.lines.length === 12
      && !afterDelete.lines.some((l) => l.text === originalLines[1].text || l.text === originalLines[2].text));

    // Second work with its own archived line, used for selected/split scoping.
    const workBId = 'work-b-287';
    const bScript = {
      cast: {narrator: {name: '語り', slot: 0}, b: {name: 'B', slot: 1}},
      lines: [
        {speaker: 'narrator', text: 'B first line'},
        {speaker: 'b', text: 'B archived line'},
      ],
    };
    const bAfter = planStructure(bScript, 1, DROP);
    const bTake = {id: 'b-take-1', line: 1, voice: 'vb', text: 'B archived take', seed: 1, seconds: 0.05, createdAt: 301};
    const bRows = [
      {owner: workBId, key: takeKey(bTake), data: makeWav(0.05, 9000, 1300)},
      {owner: workBId, key: 'choice:1', data: ENC.encode('b-take-1').buffer},
      {owner: workBId, key: 'note:b-take-1', data: ENC.encode('B archived memo').buffer},
    ];
    const bBytes = new Map(bRows.map((r) => [r.key, bytesOf(r.data)]));
    await db.cartridges.add(makeWork(workBId, {
      name: 'Work B', assetCount: 1,
      card: {data: {name: 'Work B', extensions: {byobu: bAfter}}},
    }));
    await db.assets.add({cartridgeId: workBId, name: 'pic.png', mime: 'image/png', blob: imgBlob([21, 22, 23])});
    saveAssetMeta(workBId, 'pic.png', {alias: 'B_META_287', memo: 'B_META_MEMO_287'});
    await db.assetTrash.add({
      id: 'b-asset-trash', owner: workBId, name: 'b-old.png',
      blob: imgBlob([41]), created: 310, reason: 'delete', alias: 'B_ATRASH_287', memo: 'B_ATRASH_MEMO_287',
    });
    const bTrashId = await archiveDeletedLine(workBId, bScript, 1, bRows);
    ok('work B archive stored', typeof bTrashId === 'string' && !!(await db.lineTrash.get(bTrashId)));

    // Default full export excludes line trash.
    const defRes = await exportBackup('full', {mode: 'single'});
    const defBytes = await bytes(defRes.parts[0].blob);
    const defEntries = unzipSync(defBytes);
    const defM = JSON.parse(strFromU8(defEntries['manifest.json']));
    const defText = strFromU8(defEntries['manifest.json']);
    ok('default manifest omits line trash fields', defM.includeLineTrash === undefined
      && defM.lineTrash === undefined && defM.lineTrashAudio === undefined);
    ok('default zip has no lineTrashAudio entries', !Object.keys(defEntries).some((k) => k.startsWith('lineTrashAudio/')));
    for (const token of [originalLines[1].text, originalLines[2].text, 'memo-1-α', 'B archived line', 'B archived memo', 'lt-take-1', 'b-take-1']) {
      ok(`default export leaks no ${token}`, !defText.includes(token));
    }
    const defOpened = await openBackup(fileOf(defBytes, defRes.parts[0].fileName));
    ok('default opened info has no lineTrash flag/count', defOpened.info.includeLineTrash === false && defOpened.info.lineTrash === 0);

    // Light export always excludes line trash and rejects the option.
    const lightBlob = await exportLightBackup();
    const lightText = await lightBlob.text();
    const lightM = JSON.parse(lightText);
    ok('light export omits line trash fields', lightM.includeLineTrash === undefined
      && lightM.lineTrash === undefined && lightM.lineTrashAudio === undefined);
    for (const token of [originalLines[1].text, 'memo-1-α', 'B archived line', 'B archived memo']) {
      ok(`light export leaks no ${token}`, !lightText.includes(token));
    }
    const lightOpened = await openBackup(new File([lightText], 'light.json', {type: 'application/json'}));
    ok('light opened info has no lineTrash flag/count', lightOpened.info.includeLineTrash === false && lightOpened.info.lineTrash === 0);
    await reject('light rejects includeLineTrash', () => exportBackup('light', {mode: 'single', includeLineTrash: true}), /軽量/);
    await reject('non-boolean includeLineTrash rejected', () => exportBackup('full', {mode: 'single', includeLineTrash: 'yes'}), /書き出し/);

    // Full opt-in without includeTrash is independent and includes archived bytes.
    const ltOnlyRes = await exportBackup('full', {mode: 'single', includeLineTrash: true});
    const ltOnlyBytes = await bytes(ltOnlyRes.parts[0].blob);
    const ltOnlyEntries = unzipSync(ltOnlyBytes);
    const ltOnlyM = JSON.parse(strFromU8(ltOnlyEntries['manifest.json']));
    const ltOnlyText = strFromU8(ltOnlyEntries['manifest.json']);
    ok('line-trash-only manifest flags/counts', ltOnlyM.includeLineTrash === true
      && Array.isArray(ltOnlyM.lineTrash) && ltOnlyM.lineTrash.length === 3
      && Array.isArray(ltOnlyM.lineTrashAudio) && ltOnlyM.lineTrashAudio.length === 13,
      JSON.stringify({lt: ltOnlyM.lineTrash?.length, audio: ltOnlyM.lineTrashAudio?.length}));
    ok('line-trash-only independent from includeTrash/meta', ltOnlyM.includeTrash === undefined
      && ltOnlyM.trash === undefined && ltOnlyM.includeMeta === undefined && ltOnlyM.meta === undefined);
    ok('line-trash-only zip has no trash entries', !Object.keys(ltOnlyEntries).some((k) => k.startsWith('trash/')));
    ok('line-trash-only zip has line trash audio entries', ltOnlyM.lineTrashAudio.every((row, i) =>
      row.path === `lineTrashAudio/${i}` && !!ltOnlyEntries[row.path]
      && ltOnlyEntries[row.path].length === row.size));
    for (const token of ['ATRASH_ALIAS_287', 'ATRASH_MEMO_287', 'META_LINE287', 'META_MEMO_287', 'B_META_287', 'B_ATRASH_287']) {
      ok(`line-trash-only leaks no asset annotation/trash ${token}`, !ltOnlyText.includes(token));
    }
    const ltOnlyOpened = await openBackup(fileOf(ltOnlyBytes, ltOnlyRes.parts[0].fileName));
    ok('line-trash-only opened info', ltOnlyOpened.info.includeLineTrash === true
      && ltOnlyOpened.info.lineTrash === 3 && ltOnlyOpened.info.includeTrash === false
      && ltOnlyOpened.info.includeMeta === false && ltOnlyOpened.info.metaCount === 0 && ltOnlyOpened.info.trashCount === 0);

    // Asset trash only is independent and excludes line trash.
    const trashOnlyRes = await exportBackup('full', {mode: 'single', includeTrash: true});
    const trashOnlyBytes = await bytes(trashOnlyRes.parts[0].blob);
    const trashOnlyEntries = unzipSync(trashOnlyBytes);
    const trashOnlyM = JSON.parse(strFromU8(trashOnlyEntries['manifest.json']));
    const trashOnlyText = strFromU8(trashOnlyEntries['manifest.json']);
    ok('trash-only manifest omits line trash', trashOnlyM.includeTrash === true && trashOnlyM.trash.length === 2
      && trashOnlyM.includeLineTrash === undefined && trashOnlyM.lineTrash === undefined && trashOnlyM.lineTrashAudio === undefined);
    ok('trash-only zip has no lineTrashAudio entries', !Object.keys(trashOnlyEntries).some((k) => k.startsWith('lineTrashAudio/')));
    for (const token of [originalLines[1].text, 'memo-1-α', 'B archived line', 'B archived memo']) {
      ok(`trash-only leaks no ${token}`, !trashOnlyText.includes(token));
    }
    const trashOnlyOpened = await openBackup(fileOf(trashOnlyBytes, trashOnlyRes.parts[0].fileName));
    ok('trash-only opened info', trashOnlyOpened.info.includeTrash === true && trashOnlyOpened.info.trashCount === 2
      && trashOnlyOpened.info.includeLineTrash === false && trashOnlyOpened.info.lineTrash === 0);

    // Selected export filters line trash and audio by owner.
    const selRes = await exportBackup('full', {mode: 'single', workIds: [fixtureId], includeLineTrash: true});
    const selBytes = await bytes(selRes.parts[0].blob);
    const selEntries = unzipSync(selBytes);
    const selM = JSON.parse(strFromU8(selEntries['manifest.json']));
    const selText = strFromU8(selEntries['manifest.json']);
    ok('selected line trash scoped to chosen work', selM.scope === 'selected' && selM.includeLineTrash === true
      && selM.lineTrash.length === 2 && selM.lineTrash.every((r) => r.owner === fixtureId)
      && selM.lineTrashAudio.length === 10 && selM.lineTrashAudio.every((r) => r.owner === fixtureId));
    ok('selected export excludes work B line trash and annotations', !selText.includes('work-b-287')
      && !selText.includes('B archived line') && !selText.includes('B archived take') && !selText.includes('B archived memo')
      && !selM.lineTrash.some((r) => r.text === 'B archived line'));
    const selOpened = await openBackup(fileOf(selBytes, selRes.parts[0].fileName));
    ok('selected opened info lineTrash count is archived lines', selOpened.info.includeLineTrash === true
      && selOpened.info.lineTrash === 2 && selOpened.info.includeMeta === false && selOpened.info.trashCount === 0);
    const selTrashAudioEntries = Object.keys(selEntries).filter((k) => k.startsWith('lineTrashAudio/'));
    ok('selected zip has only selected line trash audio', selTrashAudioEntries.length === 10);

    const selBRes = await exportBackup('full', {mode: 'single', workIds: [workBId], includeLineTrash: true});
    const selBBytes = await bytes(selBRes.parts[0].blob);
    const selBM = manifestOf(selBBytes);
    const selBText = strFromU8(unzipSync(selBBytes)['manifest.json']);
    ok('selected work B line trash', selBM.lineTrash.length === 1 && selBM.lineTrash[0].owner === workBId
      && selBM.lineTrash[0].text === 'B archived line' && selBM.lineTrashAudio.length === 3
      && !selBText.includes(originalLines[1].text) && !selBText.includes(originalLines[2].text));
    const selBOpened = await openBackup(fileOf(selBBytes, selBRes.parts[0].fileName));
    ok('selected work B opened info', selBOpened.info.includeLineTrash === true && selBOpened.info.lineTrash === 1);

    // Complete backup with all optional fields for replace tests.
    const completeRes = await exportBackup('full', {
      mode: 'single', includeMeta: true, includeTrash: true, includeLineTrash: true,
    });
    const completeBytes = await bytes(completeRes.parts[0].blob);
    const completeM = manifestOf(completeBytes);
    ok('complete opt-in manifest', completeM.scope === 'complete' && completeM.includeMeta === true
      && completeM.includeTrash === true && completeM.includeLineTrash === true
      && completeM.lineTrash.length === 3 && completeM.trash.length === 2 && completeM.meta.length === 2);

    // Add-new from selected fixture backup: remap IDs, keep bytes, restore to script.
    const beforeAddSnap = await snapshot();
    const added = await restoreOpenedBackup(await openBackup(fileOf(selBytes, selRes.parts[0].fileName)), {});
    const newId = added.ids[0];
    ok('add-new result counts include lineTrash', added.mode === 'new' && added.cartridges === 1
      && added.assets === 65 && added.lineTrash === 2 && added.trash === 0 && added.meta === 0
      && added.audio === 1, JSON.stringify(added));
    ok('add-new assigns fresh work id/name', newId !== fixtureId && (await db.cartridges.get(newId))?.name === fixture.name + '（復元）');
    const newTrash = await db.lineTrash.where('owner').equals(newId).toArray();
    const oldTrashIds = new Set([trash1Id, trash2Id, bTrashId]);
    ok('add-new line trash records fresh ids remapped owner', newTrash.length === 2
      && newTrash.every((r) => !oldTrashIds.has(r.id) && r.owner === newId),
      JSON.stringify(newTrash.map((r) => r.id)));
    const newTrashAudio = await db.lineTrashAudio.where('owner').equals(newId).toArray();
    ok('add-new line trash audio fresh trash ids/owner', newTrashAudio.length === 10
      && newTrashAudio.every((r) => newTrash.some((rec) => rec.id === r.trashId) && r.owner === newId));
    const recFor = (text) => newTrash.find((r) => r.text === text);
    const rec1 = recFor(originalLines[1].text);
    const rec2 = recFor(originalLines[2].text);
    ok('add-new preserves archived line metadata', !!rec1 && !!rec2
      && rec1.index === idx && rec1.takeCount === 2 && rec1.memoCount === 2
      && rec1.line?.audioParts?.[0] === originalLines[1].audioParts?.[0]
      && rec2.takeCount === 2 && rec2.memoCount === 2);
    const audioFor = (trashId) => newTrashAudio.filter((r) => r.trashId === trashId);
    const checkArchivedBytes = (rows, expected, label) => {
      for (const row of rows) {
        const exp = expected.get(row.key);
        if (!exp || !sameBytes(bytesOf(row.data), exp)) return false;
      }
      return rows.length === expected.size;
    };
    ok('add-new preserves archived take/choice/note bytes', checkArchivedBytes(audioFor(rec1.id), rows1Bytes, 'rec1')
      && checkArchivedBytes(audioFor(rec2.id), rows2Bytes, 'rec2'));
    const oldOwnerStill = await db.lineTrash.where('owner').equals(fixtureId).toArray();
    ok('add-new leaves existing archive untouched', oldOwnerStill.length === 2
      && oldOwnerStill.some((r) => r.id === trash1Id) && oldOwnerStill.some((r) => r.id === trash2Id));
    const newWork = await db.cartridges.get(newId);
    const newScript = structuredClone(newWork.card.data.extensions.byobu);
    ok('add-new copies current script without archived lines', newScript.lines.length === 12);

    // Restore archived lines back into the restored work's script in order.
    const currentAudio = (await db.audio.where('owner').equals(newId).toArray()).map((r) => ({
      owner: r.owner, key: r.key, data: r.data,
    }));
    const restored2 = await restoreDeletedLine(newId, rec2.id, newScript, 1, currentAudio);
    ok('restoreDeletedLine rec2 returns script/audio', restored2.script.lines.length === 13
      && restored2.script.lines[1].text === originalLines[2].text
      && restored2.script.lines[1].speaker === originalLines[2].speaker
      && restored2.script.lines[1].audioParts?.[0] === originalLines[2].audioParts?.[0]);
    const restored1 = await restoreDeletedLine(newId, rec1.id, restored2.script, 1, restored2.audioRows);
    ok('restoreDeletedLine rec1 restores full script', restored1.script.lines.length === 14
      && restored1.script.lines[1].text === originalLines[1].text
      && restored1.script.lines[2].text === originalLines[2].text
      && originalLines.every((line, i) => restored1.script.lines[i].speaker === line.speaker
        && restored1.script.lines[i].text === line.text
        && JSON.stringify(restored1.script.lines[i].audioParts ?? null) === JSON.stringify(line.audioParts ?? null)),
      JSON.stringify(restored1.script.lines.slice(0, 3)));
    const parsedRestored = validateStructureAudioRows(restored1.audioRows, restored1.script.lines.length);
    ok('restored takes/choices/memos linked to script lines', parsedRestored.takes.get('lt-take-3')?.line === 2
      && parsedRestored.takes.get('lt-take-1')?.line === 1
      && parsedRestored.choices.get(1) === 'lt-take-1' && parsedRestored.choices.get(2) === 'lt-take-3'
      && parsedRestored.notes.get('lt-take-1') === 'memo-1-α' && parsedRestored.notes.get('lt-take-3') === 'memo-2-γ');
    const finalByKey = new Map(restored1.audioRows.map((r) => [r.key, r]));
    const takeDataById = new Map(restored1.audioRows
      .filter((r) => r.key.startsWith('take:'))
      .map((r) => [JSON.parse(r.key.slice(5)).id, r.data]));
    ok('restored takes/memos keep archived bytes', sameBytes(bytesOf(takeDataById.get('lt-take-1')), rows1Bytes.get(takeKey(t1)))
      && sameBytes(bytesOf(takeDataById.get('lt-take-3')), rows2Bytes.get(takeKey(t3)))
      && sameBytes(bytesOf(finalByKey.get('note:lt-take-2').data), rows1Bytes.get('note:lt-take-2'))
      && sameBytes(bytesOf(finalByKey.get('note:lt-take-4').data), rows2Bytes.get('note:lt-take-4')));
    ok('restoring consumed new archive only', (await db.lineTrash.where('owner').equals(newId).count()) === 0
      && (await db.lineTrashAudio.where('owner').equals(newId).count()) === 0
      && (await db.lineTrash.where('owner').equals(fixtureId).count()) === 2);

    // Add-new from work B selected backup keeps its own archived line and bytes.
    const addedB = await restoreOpenedBackup(await openBackup(fileOf(selBBytes, selBRes.parts[0].fileName)), {});
    const newBId = addedB.ids[0];
    const newBTrash = await db.lineTrash.where('owner').equals(newBId).toArray();
    const newBAudio = await db.lineTrashAudio.where('owner').equals(newBId).toArray();
    ok('work B add-new remaps archive and bytes', addedB.lineTrash === 1 && newBTrash.length === 1
      && newBTrash[0].text === 'B archived line' && newBTrash[0].id !== bTrashId
      && newBAudio.length === 3 && newBAudio.every((r) => r.trashId === newBTrash[0].id)
      && checkArchivedBytes(newBAudio, bBytes, 'B'));

    // ================= Section 2: replace guard and replace restore =================
    const guardSnap = await snapshot();
    let guardConfirmCalled = false;
    await reject('replace refuses while local line archive exists', async () => restoreOpenedBackup(
      await openBackup(fileOf(completeBytes, completeRes.parts[0].fileName)),
      {mode: 'replace', confirm: () => { guardConfirmCalled = true; return true; }},
    ), /削除した台詞の保管分があるため全置換/);
    ok('replace guard rejected before confirmation and left state unchanged',
      !guardConfirmCalled && JSON.stringify(await snapshot()) === JSON.stringify(guardSnap));

    await clearAll();
    const replaced = await restoreOpenedBackup(
      await openBackup(fileOf(completeBytes, completeRes.parts[0].fileName)),
      {mode: 'replace', confirm: () => true},
    );
    ok('replace restores line archive counts', replaced.mode === 'replace' && replaced.cartridges === 2
      && replaced.lineTrash === 3 && replaced.trash === 2 && replaced.meta === 2, JSON.stringify(replaced));
    const replacedFixtureTrash = await db.lineTrash.where('owner').equals(fixtureId).toArray();
    const replacedWorkBTrash = await db.lineTrash.where('owner').equals(workBId).toArray();
    ok('replace restores original archive ids/owners', replacedFixtureTrash.length === 2
      && replacedFixtureTrash.some((r) => r.id === trash1Id) && replacedFixtureTrash.some((r) => r.id === trash2Id)
      && replacedWorkBTrash.length === 1 && replacedWorkBTrash[0].id === bTrashId);
    const replacedAudio1 = await db.lineTrashAudio.where('trashId').equals(trash1Id).toArray();
    const replacedAudio1Map = new Map(replacedAudio1.map((r) => [r.key, bytesOf(r.data)]));
    ok('replace restores archived audio bytes/keys', replacedAudio1.length === 5
      && everyKeyBytes(replacedAudio1Map, rows1Bytes));
    await reject('replace guard applies after restoring archive', async () => restoreOpenedBackup(
      await openBackup(fileOf(completeBytes, completeRes.parts[0].fileName)),
      {mode: 'replace', confirm: () => true},
    ), /削除した台詞の保管分があるため全置換/);

    // ================= Section 3: rollback on write failure =================
    const rollbackSnap = await snapshot();
    const origBulkPut = db.lineTrashAudio.bulkPut;
    let lineTrashWriteFired = false;
    db.lineTrashAudio.bulkPut = async function (...args) {
      db.lineTrashAudio.bulkPut = origBulkPut;
      lineTrashWriteFired = true;
      throw new Error('simulated line trash write failure');
    };
    try {
      await reject('add-new line archive write failure rejects', async () => restoreOpenedBackup(
        await openBackup(fileOf(selBytes, selRes.parts[0].fileName)), {},
      ), /simulated line trash write failure/);
    } finally {
      db.lineTrashAudio.bulkPut = origBulkPut;
    }
    ok('line archive failure actually fired', lineTrashWriteFired);
    ok('add-new line archive failure rolls back DB/archive/meta',
      JSON.stringify(await snapshot()) === JSON.stringify(rollbackSnap));

    // ================= Section 4: small synthetic tamper/legacy checks =================
    const tamperId = 'tamper-287';
    await db.cartridges.add(makeWork(tamperId, {
      name: 'Tamper', assetCount: 1,
      card: {data: {name: 'Tamper', extensions: {byobu: {
        cast: {narrator: {name: 'N', slot: 0}},
        lines: [{speaker: 'narrator', text: 'kept line'}],
      }}}},
    }));
    await db.assets.add({cartridgeId: tamperId, name: 'pic.png', mime: 'image/png', blob: imgBlob([71])});
    const tamperTrashId = 'tamper-trash-287';
    const tamperTake = {id: 'tamper-take', line: 1, voice: 'v', text: 'tamper take', seed: 1, seconds: 0.05};
    await db.lineTrash.add({
      id: tamperTrashId, owner: tamperId, index: 1, created: 400, speaker: 'narrator',
      text: 'tamper archived line', line: {speaker: 'narrator', text: 'tamper archived line'},
      takeCount: 1, memoCount: 1,
    });
    await db.lineTrashAudio.bulkPut([
      {trashId: tamperTrashId, owner: tamperId, key: takeKey(tamperTake), data: makeWav(0.05, 8000, 900)},
      {trashId: tamperTrashId, owner: tamperId, key: 'choice:1', data: ENC.encode('tamper-take').buffer},
      {trashId: tamperTrashId, owner: tamperId, key: 'note:tamper-take', data: ENC.encode('tamper memo').buffer},
    ]);
    const tamperRes = await exportBackup('full', {mode: 'single', workIds: [tamperId], includeLineTrash: true});
    const tamperBytes = await bytes(tamperRes.parts[0].blob);
    const tamperEntries = unzipSync(tamperBytes);
    const baseM = JSON.parse(strFromU8(tamperEntries['manifest.json']));
    const tamperOpened = await openBackup(fileOf(tamperBytes, 'tamper.zip'));
    ok('small synthetic archive opens with count', tamperOpened.info.includeLineTrash === true
      && tamperOpened.info.lineTrash === 1 && tamperOpened.manifest.lineTrashAudio.length === 3);
    const tamperSnap = await snapshot();
    const withManifest = (mutate, entriesChange) => {
      const next = structuredClone(baseM);
      mutate(next);
      const entries = {...tamperEntries, 'manifest.json': strToU8(JSON.stringify(next))};
      if (entriesChange) entriesChange(entries, next);
      return fileOf(zipSync(entries), 'tampered-287.zip');
    };
    const checkUnchanged = async (label) => {
      if (JSON.stringify(await snapshot()) !== JSON.stringify(tamperSnap)) {
        failed.push('tampered input changed state: ' + label);
      }
    };
    const badCases = [
      ['lineTrash without includeLineTrash', (m) => { delete m.includeLineTrash; }, /対応|壊れ/],
      ['includeLineTrash true without lineTrash', (m) => { delete m.lineTrash; }, /対応|壊れ/],
      ['includeLineTrash true without lineTrashAudio', (m) => { delete m.lineTrashAudio; }, /対応|壊れ/],
      ['includeLineTrash non-boolean', (m) => { m.includeLineTrash = 'yes'; }, /対応|壊れ/],
      ['lineTrash false with arrays', (m) => { m.includeLineTrash = false; }, /壊れ/],
      ['lineTrash unknown owner', (m) => { m.lineTrash[0].owner = 'missing'; }, /削除した行の情報が不正/],
      ['lineTrash duplicate id', (m) => { m.lineTrash.push({...m.lineTrash[0]}); }, /削除した行の情報が不正/],
      ['lineTrash takeCount mismatch', (m) => { m.lineTrash[0].takeCount = 9; }, /削除した行の情報が不正/],
      ['lineTrash memoCount mismatch', (m) => { m.lineTrash[0].memoCount = 0; }, /削除した行の情報が不正/],
      ['lineTrash line text mismatch', (m) => { m.lineTrash[0].line.text = 'different'; }, /削除した行の情報が不正/],
      ['lineTrash bad index', (m) => { m.lineTrash[0].index = -1; }, /削除した行の情報が不正/],
      ['lineTrashAudio unknown trashId', (m) => { m.lineTrashAudio[0].trashId = 'missing'; }, /削除した行の音声情報が不正/],
      ['lineTrashAudio owner mismatch', (m) => { m.lineTrashAudio[0].owner = 'missing'; }, /削除した行の音声情報が不正/],
      ['lineTrashAudio wrong path', (m) => { m.lineTrashAudio[0].path = 'lineTrashAudio/9'; }, /削除した行の音声情報が不正/],
      ['lineTrashAudio bad key', (m) => { m.lineTrashAudio[0].key = 'enabled'; }, /削除した行の音声情報が不正/],
      ['lineTrashAudio bad take line', (m) => {
        const row = m.lineTrashAudio.find((r) => r.key.startsWith('take:'));
        const take = JSON.parse(row.key.slice(5));
        take.line = 5;
        row.key = takeKey(take);
      }, /削除した行の音声情報が不正/],
      ['lineTrashAudio bad size', (m) => { m.lineTrashAudio[0].size = m.lineTrashAudio[0].size + 1; }, /削除した行の音声情報が不正|削除した行の音声/],
      ['lineTrashAudio duplicate key', (m) => {
        m.lineTrashAudio.push({...m.lineTrashAudio[0], path: `lineTrashAudio/${m.lineTrashAudio.length}`});
      }, /削除した行の音声情報が不正/],
      ['lineTrash over limit', (m) => {
        m.lineTrash = Array.from({length: 10001}, () => null);
        m.lineTrashAudio = [];
      }, /削除した行の件数が上限/],
    ];
    for (const [label, mutate, re] of badCases) {
      await reject('tampered ' + label, () => openBackup(withManifest(mutate)), re);
      await checkUnchanged(label);
    }
    await reject('missing line trash audio entry', () => openBackup(withManifest(() => {}, (entries) => {
      delete entries['lineTrashAudio/0'];
    })), /削除した行の音声/);
    await checkUnchanged('missing line trash audio entry');
    await reject('extra unclaimed lineTrashAudio entry', () => openBackup(withManifest(() => {}, (entries) => {
      entries['lineTrashAudio/99'] = strToU8('unclaimed');
    })), /ファイル数/);
    await checkUnchanged('extra unclaimed line trash entry');
    await reject('extra unclaimed plain entry', () => openBackup(withManifest(() => {}, (entries) => {
      entries['junk.txt'] = strToU8('junk');
    })), /ファイル数/);
    await checkUnchanged('extra unclaimed plain entry');
    await reject('choice bytes point at missing take', () => openBackup(withManifest(() => {}, (entries, manifest) => {
      const row = manifest.lineTrashAudio.find((r) => r.key.startsWith('choice:'));
      entries[row.path] = ENC.encode('x'.repeat(row.size));
    })), /削除した行の音声情報が不正/);
    await checkUnchanged('choice missing take');
    await reject('note bytes invalid utf8', () => openBackup(withManifest(() => {}, (entries, manifest) => {
      const row = manifest.lineTrashAudio.find((r) => r.key.startsWith('note:'));
      entries[row.path] = new Uint8Array(row.size).fill(0xff);
    })), /削除した行の音声情報が不正/);
    await checkUnchanged('note invalid utf8');
    await reject('v1 manifest with lineTrash rejected', () => openBackup(fileOf(
      JSON.stringify({
        format: 'byobu-viewer-backup', version: 1, exportedAt: 'x', kind: 'light',
        cartridges: [makeWork('old')], assets: [], sessions: [], prefs: [],
        includeLineTrash: true, lineTrash: [], lineTrashAudio: [],
      }), 'old-linetrash.json',
    )), /対応していないバックアップ形式/);

    // Legacy v1 full archive opens and restores without touching line trash.
    const legacyWork = makeWork('legacy-287', {name: 'Legacy', assetCount: 1});
    const legacyManifest = {
      format: 'byobu-viewer-backup', version: 1, exportedAt: 'x', kind: 'full',
      cartridges: [legacyWork],
      assets: [{cartridgeId: legacyWork.id, name: 'pic.png', mime: 'image/png', path: 'assets/0'}],
      sessions: [], prefs: [],
    };
    const legacyZip = zipSync({
      'manifest.json': strToU8(JSON.stringify(legacyManifest)),
      'assets/0': new Uint8Array([9, 8, 7]),
    });
    const legacyOpened = await openBackup(fileOf(legacyZip, 'legacy.zip'));
    ok('legacy v1 full opens with zero line trash info', legacyOpened.info.version === 1
      && legacyOpened.info.includeLineTrash === false && legacyOpened.info.lineTrash === 0
      && legacyOpened.media.lineTrash.length === 0);
    const legacyAdded = await restoreOpenedBackup(legacyOpened, {});
    ok('legacy v1 full add-new restores no line trash and keeps existing', legacyAdded.lineTrash === 0
      && legacyAdded.cartridges === 1 && (await db.lineTrash.get(tamperTrashId)) !== undefined
      && (await db.assets.get([legacyAdded.ids[0], 'pic.png'])) !== undefined);

    // ================= Section 5: split archive with selected works and restore =================
    await clearAll();
    await db.cartridges.add(makeWork('empty-287', {name: 'Empty'}));
    const emptyRes = await exportBackup('full', {mode: 'single', includeLineTrash: true});
    const emptyBytes = await bytes(emptyRes.parts[0].blob);
    const emptyM = manifestOf(emptyBytes);
    const emptyOpened = await openBackup(fileOf(emptyBytes, emptyRes.parts[0].fileName));
    ok('empty opt-in keeps line trash flags and empty arrays', emptyM.includeLineTrash === true
      && Array.isArray(emptyM.lineTrash) && emptyM.lineTrash.length === 0
      && Array.isArray(emptyM.lineTrashAudio) && emptyM.lineTrashAudio.length === 0
      && emptyOpened.info.includeLineTrash === true && emptyOpened.info.lineTrash === 0
      && !Object.keys(unzipSync(emptyBytes)).some((k) => k.startsWith('lineTrashAudio/')));
    await clearAll();
    const splitWorks = Array.from({length: 1001}, (_, i) => {
      const id = 'w' + String(i).padStart(4, '0');
      if (i === 1000) {
        return makeWork(id, {
          name: 'W1000', fileName: id + '.charx', importedAt: 10 + i, assetCount: 0,
          card: {data: {name: 'W1000', extensions: {byobu: {
            cast: {narrator: {name: 'N', slot: 0}},
            lines: [{speaker: 'narrator', text: 'SPLIT_Z_KEEP'}],
          }}}},
        });
      }
      return makeWork(id, {name: 'W' + i, fileName: id + '.charx', importedAt: 10 + i, assetCount: 0});
    });
    await db.cartridges.bulkAdd(splitWorks);
    const splitTrash = (id, owner, text, take) => ({
      id,
      owner,
      index: 1,
      created: 20,
      speaker: 'narrator',
      text,
      line: {speaker: 'narrator', text},
      takeCount: 1,
      memoCount: 1,
    });
    const splitTakeA = {id: 'split-a-take', line: 1, voice: 'v', text: 'SPLIT_A_TAKE', seed: 1, seconds: 0.05};
    const splitTakeZ = {id: 'split-z-take', line: 1, voice: 'v', text: 'SPLIT_Z_TAKE', seed: 1, seconds: 0.05};
    await db.lineTrash.bulkAdd([
      splitTrash('split-a-trash', 'w0000', 'SPLIT_A_LINE', splitTakeA),
      splitTrash('split-z-trash', 'w1000', 'SPLIT_Z_LINE', splitTakeZ),
    ]);
    await db.lineTrashAudio.bulkPut([
      {trashId: 'split-a-trash', owner: 'w0000', key: takeKey(splitTakeA), data: makeWav(0.05, 8000, 1000)},
      {trashId: 'split-a-trash', owner: 'w0000', key: 'choice:1', data: ENC.encode('split-a-take').buffer},
      {trashId: 'split-a-trash', owner: 'w0000', key: 'note:split-a-take', data: ENC.encode('SPLIT_A_MEMO').buffer},
      {trashId: 'split-z-trash', owner: 'w1000', key: takeKey(splitTakeZ), data: makeWav(0.05, 9000, 1100)},
      {trashId: 'split-z-trash', owner: 'w1000', key: 'choice:1', data: ENC.encode('split-z-take').buffer},
      {trashId: 'split-z-trash', owner: 'w1000', key: 'note:split-z-take', data: ENC.encode('SPLIT_Z_MEMO').buffer},
    ]);
    await db.prefs.put({key: 'p', value: 'SPLIT_PREF_287'});
    const splitRes = await exportBackup('full', {mode: 'auto', includeLineTrash: true});
    ok('split line-trash export yields 2 parts', splitRes.mode === 'split' && splitRes.parts.length === 2
      && splitRes.complete === false, JSON.stringify({mode: splitRes.mode, n: splitRes.parts?.length}));
    const partInfo = [];
    for (const [i, part] of splitRes.parts.entries()) {
      const pb = await bytes(part.blob);
      const entries = unzipSync(pb);
      const pm = JSON.parse(strFromU8(entries['manifest.json']));
      const text = strFromU8(entries['manifest.json']);
      ok(`split part ${i + 1} flags/scope`, pm.scope === 'split' && pm.includeLineTrash === true
        && pm.includeTrash === undefined && pm.includeMeta === undefined && pm.prefs.length === 0
        && pm.cartridges.length <= 1000 && pm.lineTrash.every((r) => r.owner !== undefined));
      const ids = new Set(pm.cartridges.map((c) => c.id));
      ok(`split part ${i + 1} archive owners scoped`, pm.lineTrash.every((r) => ids.has(r.owner))
        && pm.lineTrashAudio.every((r) => ids.has(r.owner)));
      ok(`split part ${i + 1} zip entries bounded/matching`, Object.keys(entries).length === 1
        + pm.assets.length + (pm.audio?.length ?? 0) + pm.lineTrashAudio.length);
      ok(`split part ${i + 1} no prefs leak`, !text.includes('SPLIT_PREF_287'));
      const opened = await openBackup(fileOf(pb, part.fileName));
      ok(`split part ${i + 1} preview info`, opened.info.includeLineTrash === true
        && opened.info.lineTrash === pm.lineTrash.length && opened.info.includeTrash === false);
      partInfo.push({pm, ids, text, bytes: pb, fileName: part.fileName});
    }
    const partA = partInfo.find((p) => p.ids.has('w0000'));
    const partZ = partInfo.find((p) => p.ids.has('w1000'));
    ok('split puts first/last archive in distinct parts', !!partA && !!partZ && partA !== partZ
      && partA.pm.lineTrash.length === 1 && partA.pm.lineTrash[0].owner === 'w0000'
      && partZ.pm.lineTrash.length === 1 && partZ.pm.lineTrash[0].owner === 'w1000');
    ok('split part A has no Z tokens', !partA.text.includes('SPLIT_Z_LINE') && !partA.text.includes('SPLIT_Z_TAKE')
      && !partA.text.includes('split-z-take'));
    ok('split part Z has no A tokens', !partZ.text.includes('SPLIT_A_LINE') && !partZ.text.includes('SPLIT_A_TAKE')
      && !partZ.text.includes('split-a-take'));
    const zOpened = await openBackup(fileOf(partZ.bytes, partZ.fileName));
    const zAdded = await restoreOpenedBackup(zOpened, {});
    const zNewId = zAdded.ids[0];
    ok('split part add-new remaps archive ids/owner', zAdded.lineTrash === 1 && zAdded.cartridges === 1
      && zAdded.assets === 0 && zAdded.audio === 0);
    const zRecs = await db.lineTrash.where('owner').equals(zNewId).toArray();
    const zRec = zRecs[0];
    const zAudio = zRec ? await db.lineTrashAudio.where('trashId').equals(zRec.id).toArray() : [];
    ok('split part archive restored under fresh ids', !!zRec && zRec.id !== 'split-z-trash'
      && zRec.text === 'SPLIT_Z_LINE' && zRec.takeCount === 1 && zRec.memoCount === 1
      && zAudio.length === 3 && zAudio.every((r) => r.owner === zNewId && r.trashId === zRec.id));
    const zByKey = new Map(zAudio.map((r) => [r.key, r]));
    ok('split part archive bytes exact', DEC.decode(zByKey.get('choice:1')?.data) === 'split-z-take'
      && DEC.decode(zByKey.get('note:split-z-take')?.data) === 'SPLIT_Z_MEMO'
      && sameBytes(bytesOf(zByKey.get(takeKey(splitTakeZ))?.data ?? new ArrayBuffer(0)), bytesOf(makeWav(0.05, 9000, 1100))));
    const zWork = await db.cartridges.get(zNewId);
    const zRestored = await restoreDeletedLine(
      zNewId, zRec.id, zWork.card.data.extensions.byobu, 1, [],
    );
    const zParsed = validateStructureAudioRows(zRestored.audioRows, zRestored.script.lines.length);
    ok('split part archived line restores to script', zRestored.script.lines.length === 2
      && zRestored.script.lines[1].text === 'SPLIT_Z_LINE'
      && zParsed.choices.get(1) === 'split-z-take'
      && zParsed.notes.get('split-z-take') === 'SPLIT_Z_MEMO'
      && zParsed.takes.get('split-z-take')?.line === 1);
    ok('split part originals/prefs untouched', !!(await db.cartridges.get('w0000'))
      && (await db.prefs.get('p'))?.value === 'SPLIT_PREF_287');

    return {ok: failed.length === 0, checks: checks.length, failed};
  } finally {
    try {
      await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    } catch { /* best-effort */ }
    try { localStorage.clear(); } catch { /* ignore */ }
  }
}

function everyKeyBytes(map, expected) {
  if (map.size !== expected.size) return false;
  for (const [key, value] of expected) {
    const actual = map.get(key);
    if (!actual || !sameBytes(actual, value)) return false;
  }
  return true;
}

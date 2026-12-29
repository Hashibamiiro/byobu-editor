// Isolated browser checks for atomic batch asset replacement and group restore (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {saveAssetMeta} from '/src/core/assetMeta.ts';
import {replaceBatch, restoreBatch} from '/src/core/batchAssets.ts';
import {restoreTrash, purgeTrash} from '/src/core/assetTrash.ts';
import {prepareReplacement} from '/src/core/assetReplace.ts';
import {ASSET_LIMITS} from '/src/core/assetTrashModel.ts';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const failures = [];
const ok = (name, cond, detail = '') => {
  if (!cond) failures.push(name + (detail ? `: ${detail}` : ''));
};
const bytes = async blob => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
let fixtureUrl = '';
let fixtureBytes;

async function loadFixture() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch {}
  useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null});
  if (!fixtureBytes) {
    const response = await fetch(fixtureUrl);
    if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
    fixtureBytes = new Uint8Array(await response.arrayBuffer());
  }
  const {id} = await parseAndStoreCharx(new File([fixtureBytes.slice()], 'bell-277c-qa.charx'));
  return id;
}

function makeWav(ms, {rate = 8000, freq = 440} = {}) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 12000), true);
  return new Uint8Array(buf);
}

async function makePng(width = 64, height = 48, color = '#2277cc') {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const g = canvas.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, width, height);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 8, 8);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  return {bytes: new Uint8Array(await blob.arrayBuffer()), blob};
}

async function requireAsset(id, name) {
  const asset = await db.assets.get([id, name]);
  if (!asset) throw Error('missing fixture asset: ' + name);
  return asset;
}

async function prepareImage(id, name, color) {
  const current = await requireAsset(id, name);
  const png = await makePng(48, 32, color);
  const prepared = await prepareReplacement(current, new File([png.bytes], name + '.png', {type: 'image/png'}), []);
  return {prepared, bytes: png.bytes};
}

async function prepareAudio(id, name, ms, freq = 440) {
  const current = await requireAsset(id, name);
  const wav = makeWav(ms, {freq});
  const prepared = await prepareReplacement(current, new File([wav], name + '.wav', {type: 'audio/wav'}), []);
  return {prepared, bytes: wav};
}

async function rejectMessage(fn) {
  try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
}

async function scenarioUndoRedo() {
  const id = await loadFixture();
  const cardBefore = JSON.stringify((await db.cartridges.get(id)).card);
  const oldEvening = await requireAsset(id, 'evening');
  const oldSound = await requireAsset(id, '二つの音');
  ok('fixture has required batch assets', !!(await db.assets.get([id, 'clocktower'])) && !!(await db.assets.get([id, 'entrance'])));
  const oldEveningBytes = await bytes(oldEvening.blob);
  const oldSoundBytes = await bytes(oldSound.blob);
  saveAssetMeta(id, 'evening', {alias: '夕景B', memo: '一括メモ'});
  const img = await prepareImage(id, 'evening', '#3366aa');
  const aud = await prepareAudio(id, '二つの音', 2200, 440);

  const returned = await replaceBatch(id, [
    {name: 'evening', prepared: img.prepared},
    {name: '二つの音', prepared: aud.prepared},
  ]);
  ok('replaceBatch resolves void', returned === undefined, String(returned));
  const liveEvening = await db.assets.get([id, 'evening']);
  const liveSound = await db.assets.get([id, '二つの音']);
  ok('batch replace evening bytes', same(await bytes(liveEvening.blob), img.bytes));
  ok('batch replace evening mime', liveEvening.mime === 'image/png' && liveEvening.blob.type === 'image/png');
  ok('batch replace sound bytes', same(await bytes(liveSound.blob), aud.bytes));
  ok('batch replace sound mime', liveSound.mime === 'audio/wav' && liveSound.blob.type === 'audio/wav');
  ok('batch replace preserves card', JSON.stringify((await db.cartridges.get(id)).card) === cardBefore);
  ok('batch replace preserves assetCount', (await db.cartridges.get(id)).assetCount === 65);

  let trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('batch creates one trash row per item', trash.length === 2, JSON.stringify(trash.map(r => [r.name, r.reason])));
  const groupId = trash[0]?.groupId;
  ok('batch assigns non-empty groupId', typeof groupId === 'string' && groupId.length > 0, groupId);
  ok('all batch rows share groupId', trash.every(r => r.groupId === groupId));
  ok('all batch rows share groupSize', trash.every(r => r.groupSize === 2));
  const byIndex = [...trash].sort((a, b) => a.groupIndex - b.groupIndex);
  ok('group indices complete', byIndex.length === 2 && byIndex[0]?.groupIndex === 0 && byIndex[1]?.groupIndex === 1);
  ok('group index follows item order', byIndex[0]?.name === 'evening' && byIndex[1]?.name === '二つの音');
  ok('archived evening old bytes', byIndex[0]?.reason === 'replace' && same(await bytes(byIndex[0].blob), oldEveningBytes));
  ok('archived evening keeps old mime', byIndex[0]?.blob.type === oldEvening.mime);
  ok('archived sound old bytes', byIndex[1]?.reason === 'replace' && same(await bytes(byIndex[1].blob), oldSoundBytes));
  ok('archived sound keeps old mime', byIndex[1]?.blob.type === oldSound.mime);
  ok('archived annotation carried', byIndex[0]?.alias === '夕景B' && byIndex[0]?.memo === '一括メモ');
  const rowIds = trash.map(r => r.id).sort();

  await restoreBatch(id, groupId);
  const undoEvening = await db.assets.get([id, 'evening']);
  const undoRedSound = await db.assets.get([id, '二つの音']);
  ok('undo restores evening old bytes', same(await bytes(undoEvening.blob), oldEveningBytes));
  ok('undo restores evening old mime', undoEvening.mime === oldEvening.mime);
  ok('undo restores sound old bytes', same(await bytes(undoRedSound.blob), oldSoundBytes));
  ok('undo restores sound old mime', undoRedSound.mime === oldSound.mime);
  ok('undo preserves card', JSON.stringify((await db.cartridges.get(id)).card) === cardBefore);
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('undo keeps trash count', trash.length === 2, String(trash.length));
  ok('undo keeps trash row ids', JSON.stringify(trash.map(r => r.id).sort()) === JSON.stringify(rowIds));
  ok('undo keeps group metadata', trash.every(r => r.groupId === groupId && r.groupSize === 2));
  const trEvening = trash.find(r => r.name === 'evening');
  const trSound = trash.find(r => r.name === '二つの音');
  ok('undo swaps new evening into trash', same(await bytes(trEvening.blob), img.bytes) && trEvening.blob.type === 'image/png');
  ok('undo swaps new sound into trash', same(await bytes(trSound.blob), aud.bytes) && trSound.blob.type === 'audio/wav');

  await restoreBatch(id, groupId);
  const redoEvening = await db.assets.get([id, 'evening']);
  const redoSound = await db.assets.get([id, '二つの音']);
  ok('redo restores new evening bytes', same(await bytes(redoEvening.blob), img.bytes) && redoEvening.mime === 'image/png');
  ok('redo restores new sound bytes', same(await bytes(redoSound.blob), aud.bytes));
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('redo keeps group intact', trash.length === 2 && trash.every(r => r.groupId === groupId && r.groupSize === 2));
  ok('redo swaps old evening back to trash', same(await bytes(trash.find(r => r.name === 'evening').blob), oldEveningBytes));

  await restoreBatch(id, groupId);
  ok('undo after redo works again', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
}

async function scenarioBreakGroup() {
  let id = await loadFixture();
  const oldEveningBytes = await bytes((await requireAsset(id, 'evening')).blob);
  const oldClockBytes = await bytes((await requireAsset(id, 'clocktower')).blob);
  const imgEvening = await prepareImage(id, 'evening', '#1177aa');
  const imgClock = await prepareImage(id, 'clocktower', '#aa7711');
  await replaceBatch(id, [
    {name: 'evening', prepared: imgEvening.prepared},
    {name: 'clocktower', prepared: imgClock.prepared},
  ]);
  let trash = await db.assetTrash.where('owner').equals(id).toArray();
  const groupId = trash[0]?.groupId;
  const rowEvening = trash.find(r => r.name === 'evening');
  const rowClock = trash.find(r => r.name === 'clocktower');
  ok('break-group fixture batch has group', !!groupId && trash.length === 2);

  await restoreTrash(id, rowEvening.id);
  const liveEvening = await db.assets.get([id, 'evening']);
  const liveClock = await db.assets.get([id, 'clocktower']);
  ok('individual restore reverts only chosen asset', same(await bytes(liveEvening.blob), oldEveningBytes));
  ok('individual restore leaves sibling new', same(await bytes(liveClock.blob), imgClock.bytes));
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('individual restore keeps trash count', trash.length === 2);
  const trEvening = trash.find(r => r.name === 'evening');
  const trClock = trash.find(r => r.name === 'clocktower');
  ok('individual restore swaps chosen new blob', same(await bytes(trEvening.blob), imgEvening.bytes));
  ok('individual restore clears group fields on chosen row',
    trEvening.groupId === undefined && trEvening.groupSize === undefined && trEvening.groupIndex === undefined,
    JSON.stringify({groupId: trEvening.groupId, groupSize: trEvening.groupSize, groupIndex: trEvening.groupIndex}));
  ok('individual restore clears group fields on sibling',
    trClock.groupId === undefined && trClock.groupSize === undefined && trClock.groupIndex === undefined,
    JSON.stringify({groupId: trClock.groupId, groupSize: trClock.groupSize, groupIndex: trClock.groupIndex}));

  const clockLiveBefore = await bytes((await db.assets.get([id, 'clocktower'])).blob);
  const clockTrashBefore = await bytes((await db.assetTrash.get(rowClock.id)).blob);
  const err = await rejectMessage(() => restoreBatch(id, groupId));
  ok('group restore rejects after individual restore', err.length > 0, err);
  ok('rejected group restore leaves sibling live unchanged', same(await bytes((await db.assets.get([id, 'clocktower'])).blob), clockLiveBefore));
  ok('rejected group restore leaves sibling trash unchanged', same(await bytes((await db.assetTrash.get(rowClock.id)).blob), clockTrashBefore));

  // Purging one group member also dissolves the group.
  id = await loadFixture();
  const imgE2 = await prepareImage(id, 'evening', '#2255aa');
  const imgC2 = await prepareImage(id, 'clocktower', '#aa5522');
  await replaceBatch(id, [
    {name: 'evening', prepared: imgE2.prepared},
    {name: 'clocktower', prepared: imgC2.prepared},
  ]);
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  const groupId2 = trash[0]?.groupId;
  await purgeTrash(id, trash.find(r => r.name === 'evening').id);
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('purge leaves one sibling row', trash.length === 1, String(trash.length));
  ok('purge clears group fields on remaining sibling',
    trash[0]?.groupId === undefined && trash[0]?.groupSize === undefined && trash[0]?.groupIndex === undefined,
    JSON.stringify(trash[0] && {groupId: trash[0].groupId, groupSize: trash[0].groupSize, groupIndex: trash[0].groupIndex}));
  const err2 = await rejectMessage(() => restoreBatch(id, groupId2));
  ok('group restore rejects after purge', err2.length > 0, err2);
}

async function scenarioReplaceValidation() {
  const id = await loadFixture();
  const oldEveningBytes = await bytes((await requireAsset(id, 'evening')).blob);
  const oldSoundBytes = await bytes((await requireAsset(id, '二つの音')).blob);
  const oldClockBytes = await bytes((await requireAsset(id, 'clocktower')).blob);
  const imgEvening = await prepareImage(id, 'evening', '#aa3366');
  const imgClock = await prepareImage(id, 'clocktower', '#22aa66');
  const shortAud = await prepareAudio(id, '二つの音', 1000, 330);
  const validAud = await prepareAudio(id, '二つの音', 2200, 440);

  // Saved trim: short audio must reject the whole batch, even though the image item is valid.
  let err = await rejectMessage(() => replaceBatch(id, [
    {name: 'evening', prepared: imgEvening.prepared},
    {name: '二つの音', prepared: shortAud.prepared},
  ]));
  ok('batch rejects audio shorter than saved trim', err.includes('1750'), err);
  ok('trim reject leaves evening unchanged', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
  ok('trim reject leaves sound unchanged', same(await bytes((await db.assets.get([id, '二つの音'])).blob), oldSoundBytes));
  ok('trim reject leaves trash empty', await db.assetTrash.where('owner').equals(id).count() === 0);

  // Cross-kind prepared replacement must be rejected.
  err = await rejectMessage(() => replaceBatch(id, [
    {name: 'clocktower', prepared: imgClock.prepared},
    {name: 'evening', prepared: validAud.prepared},
  ]));
  ok('batch rejects kind mismatch', err.includes('画像素材') || err.includes('音声ファイル'), err);
  ok('kind reject leaves clocktower unchanged', same(await bytes((await db.assets.get([id, 'clocktower'])).blob), oldClockBytes));
  ok('kind reject leaves trash empty', await db.assetTrash.where('owner').equals(id).count() === 0);

  // Empty prepared blob rejects with no writes.
  err = await rejectMessage(() => replaceBatch(id, [
    {name: 'evening', prepared: {kind: 'image', blob: new Blob([]), mime: 'image/png', size: 0, width: 10, height: 10, fileName: 'empty.png'}},
    {name: 'clocktower', prepared: imgClock.prepared},
  ]));
  ok('batch rejects empty prepared blob', err.includes('空'), err);
  ok('empty reject leaves evening unchanged', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
  ok('empty reject leaves trash empty', await db.assetTrash.where('owner').equals(id).count() === 0);

  const png = await makePng(10, 10);
  err = await rejectMessage(() => replaceBatch(id, [
    {name: 'evening', prepared: {kind: 'image', blob: new Blob([png.bytes], {type: 'image/png'}), mime: 'image/png', size: png.bytes.length, width: 8000, height: 6001, fileName: 'big.png'}},
    {name: 'clocktower', prepared: imgClock.prepared},
  ]));
  ok('batch rejects pixel overflow', err.includes('4800万画素'), err);

  err = await rejectMessage(() => replaceBatch(id, [
    {name: 'evening', prepared: imgEvening.prepared},
    {name: 'evening', prepared: imgEvening.prepared},
  ]));
  ok('batch rejects duplicate names', err.length > 0, err);
  ok('duplicate reject leaves evening unchanged', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
  ok('duplicate reject leaves trash empty', await db.assetTrash.where('owner').equals(id).count() === 0);

  // Aggregate work size guard across the whole batch.
  await db.assets.add({
    cartridgeId: id,
    name: '__huge_batch_test__',
    mime: 'image/png',
    blob: {size: ASSET_LIMITS.workBytes, type: 'image/png'},
  });
  try {
    err = await rejectMessage(() => replaceBatch(id, [
      {name: 'evening', prepared: imgEvening.prepared},
      {name: 'clocktower', prepared: imgClock.prepared},
    ]));
    ok('batch rejects aggregate size overflow', err.includes('512MB'), err);
    ok('size reject leaves evening unchanged', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
    ok('size reject leaves clocktower unchanged', same(await bytes((await db.assets.get([id, 'clocktower'])).blob), oldClockBytes));
    ok('size reject leaves trash empty', await db.assetTrash.where('owner').equals(id).count() === 0);
  } finally {
    await db.assets.delete([id, '__huge_batch_test__']);
  }

  // Stale/missing item: an asset disappearing after preparation aborts the whole batch.
  await db.assets.delete([id, 'clocktower']);
  err = await rejectMessage(() => replaceBatch(id, [
    {name: 'evening', prepared: imgEvening.prepared},
    {name: 'clocktower', prepared: imgClock.prepared},
  ]));
  ok('batch aborts when an item is missing', err.includes('見つかりません'), err);
  ok('missing item abort leaves evening unchanged', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
  ok('missing item abort leaves sound unchanged', same(await bytes((await db.assets.get([id, '二つの音'])).blob), oldSoundBytes));
  ok('missing item abort leaves trash empty', await db.assetTrash.where('owner').equals(id).count() === 0);
}

async function scenarioRollback() {
  const id = await loadFixture();
  const cardBefore = JSON.stringify((await db.cartridges.get(id)).card);
  const oldEveningBytes = await bytes((await requireAsset(id, 'evening')).blob);
  const oldClockBytes = await bytes((await requireAsset(id, 'clocktower')).blob);
  const imgEvening = await prepareImage(id, 'evening', '#1188cc');
  const imgClock = await prepareImage(id, 'clocktower', '#cc8811');
  const origPut = db.assets.put.bind(db.assets);

  let calls = 0;
  db.assets.put = async function (...args) {
    calls += 1;
    if (calls === 2) throw new Error('simulated batch write failure');
    return origPut(...args);
  };
  let err = '';
  try {
    await replaceBatch(id, [
      {name: 'evening', prepared: imgEvening.prepared},
      {name: 'clocktower', prepared: imgClock.prepared},
    ]);
  } catch (e) {
    err = String(e?.message ?? e);
  } finally {
    db.assets.put = origPut;
  }
  ok('replaceBatch rejects on mid-batch write failure', err.includes('simulated'), err);
  ok('rollback attempted second asset write', calls === 2, String(calls));
  ok('rollback keeps evening unchanged', same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes));
  ok('rollback keeps clocktower unchanged', same(await bytes((await db.assets.get([id, 'clocktower'])).blob), oldClockBytes));
  ok('rollback removes all trash rows', await db.assetTrash.where('owner').equals(id).count() === 0);
  ok('rollback keeps card unchanged', JSON.stringify((await db.cartridges.get(id)).card) === cardBefore);

  await replaceBatch(id, [
    {name: 'evening', prepared: imgEvening.prepared},
    {name: 'clocktower', prepared: imgClock.prepared},
  ]);
  let trash = await db.assetTrash.where('owner').equals(id).toArray();
  const groupId = trash[0]?.groupId;
  ok('batch succeeds after rollback', trash.length === 2 && same(await bytes((await db.assets.get([id, 'evening'])).blob), imgEvening.bytes));
  const trashOldEvening = await bytes(trash.find(r => r.name === 'evening').blob);
  const trashOldClock = await bytes(trash.find(r => r.name === 'clocktower').blob);

  let restoreCalls = 0;
  db.assets.put = async function (...args) {
    restoreCalls += 1;
    if (restoreCalls === 2) throw new Error('simulated restore write failure');
    return origPut(...args);
  };
  err = '';
  try {
    await restoreBatch(id, groupId);
  } catch (e) {
    err = String(e?.message ?? e);
  } finally {
    db.assets.put = origPut;
  }
  ok('restoreBatch rejects on mid-group write failure', err.includes('simulated'), err);
  ok('restore rollback attempted second asset write', restoreCalls === 2, String(restoreCalls));
  ok('restore rollback keeps evening new', same(await bytes((await db.assets.get([id, 'evening'])).blob), imgEvening.bytes));
  ok('restore rollback keeps clocktower new', same(await bytes((await db.assets.get([id, 'clocktower'])).blob), imgClock.bytes));
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('restore rollback keeps trash count', trash.length === 2);
  ok('restore rollback keeps old evening in trash', same(await bytes(trash.find(r => r.name === 'evening').blob), trashOldEvening));
  ok('restore rollback keeps old clocktower in trash', same(await bytes(trash.find(r => r.name === 'clocktower').blob), trashOldClock));
  ok('restore rollback keeps group metadata', trash.every(r => r.groupId === groupId && r.groupSize === 2));

  await restoreBatch(id, groupId);
  ok('group restore works after rollback',
    same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes) &&
    same(await bytes((await db.assets.get([id, 'clocktower'])).blob), oldClockBytes));
}

async function scenarioRestoreValidation() {
  const id = await loadFixture();
  const oldEveningBytes = await bytes((await requireAsset(id, 'evening')).blob);
  const oldSoundBytes = await bytes((await requireAsset(id, '二つの音')).blob);
  const img = await prepareImage(id, 'evening', '#2299aa');
  const aud = await prepareAudio(id, '二つの音', 2200, 550);
  await replaceBatch(id, [
    {name: 'evening', prepared: img.prepared},
    {name: '二つの音', prepared: aud.prepared},
  ]);
  let trash = await db.assetTrash.where('owner').equals(id).toArray();
  const groupId = trash[0]?.groupId;
  const rowIds = trash.map(r => r.id).sort();

  // Saved trim on restore: a newer saved trim beyond the archived audio duration rejects the whole group.
  const savedCard = await db.cartridges.get(id);
  const changed = structuredClone(savedCard);
  changed.card.data.extensions.byobu.sounds.find(t => t.asset === '二つの音').trimEndMs = 999999;
  await db.cartridges.put(changed);
  let err = '';
  try {
    await restoreBatch(id, groupId);
  } catch (e) {
    err = String(e?.message ?? e);
  } finally {
    await db.cartridges.put(savedCard);
  }
  ok('group undo rejects newer saved trim', err.includes('復元できません'), err);
  ok('trim reject leaves evening new', same(await bytes((await db.assets.get([id, 'evening'])).blob), img.bytes));
  ok('trim reject leaves sound new', same(await bytes((await db.assets.get([id, '二つの音'])).blob), aud.bytes));
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('trim reject leaves group trash old',
    trash.length === 2 && trash.every(r => r.groupId === groupId) &&
    same(await bytes(trash.find(r => r.name === 'evening').blob), oldEveningBytes));

  // Aggregate size guard on restore.
  await db.assets.add({
    cartridgeId: id,
    name: '__huge_batch_test__',
    mime: 'image/png',
    blob: {size: ASSET_LIMITS.workBytes, type: 'image/png'},
  });
  try {
    err = await rejectMessage(() => restoreBatch(id, groupId));
    ok('group undo rejects aggregate size overflow', err.includes('512MB'), err);
    ok('size reject leaves evening new', same(await bytes((await db.assets.get([id, 'evening'])).blob), img.bytes));
    ok('size reject leaves sound new', same(await bytes((await db.assets.get([id, '二つの音'])).blob), aud.bytes));
    trash = await db.assetTrash.where('owner').equals(id).toArray();
    ok('size reject leaves trash old',
      trash.length === 2 && same(await bytes(trash.find(r => r.name === 'evening').blob), oldEveningBytes));
  } finally {
    await db.assets.delete([id, '__huge_batch_test__']);
  }

  // Stale trash row: mutate a group row while restoreBatch is decoding audio before its transaction.
  const proto = BaseAudioContext.prototype;
  const origDecode = proto.decodeAudioData;
  let mutated = false;
  proto.decodeAudioData = async function (...args) {
    const decoded = await origDecode.apply(this, args);
    if (!mutated) {
      mutated = true;
      const row = await db.assetTrash.where('owner').equals(id).first();
      await db.assetTrash.put({...row, alias: 'stale-marker', memo: 'changed-during-decode'});
    }
    return decoded;
  };
  try {
    err = await rejectMessage(() => restoreBatch(id, groupId));
  } finally {
    proto.decodeAudioData = origDecode;
  }
  ok('group undo aborts when trash changes during validation', mutated && err.includes('更新されました'), `${mutated}/${err}`);
  ok('stale abort leaves evening new', same(await bytes((await db.assets.get([id, 'evening'])).blob), img.bytes));
  ok('stale abort leaves sound new', same(await bytes((await db.assets.get([id, '二つの音'])).blob), aud.bytes));
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  ok('stale abort leaves trash blobs old',
    trash.length === 2 &&
    same(await bytes(trash.find(r => r.name === 'evening').blob), oldEveningBytes) &&
    same(await bytes(trash.find(r => r.name === '二つの音').blob), oldSoundBytes));
  ok('stale abort keeps group metadata', trash.every(r => r.groupId === groupId && r.groupSize === 2 && rowIds.includes(r.id)));

  await restoreBatch(id, groupId);
  ok('undo succeeds after stale abort',
    same(await bytes((await db.assets.get([id, 'evening'])).blob), oldEveningBytes) &&
    same(await bytes((await db.assets.get([id, '二つの音'])).blob), oldSoundBytes));

  await restoreBatch(id, groupId);
  trash = await db.assetTrash.where('owner').equals(id).toArray();
  const soundLiveBefore = await bytes((await db.assets.get([id, '二つの音'])).blob);
  await db.assetTrash.delete(trash.find(r => r.name === 'evening').id);
  err = await rejectMessage(() => restoreBatch(id, groupId));
  ok('incomplete group aborts', err.length > 0, err);
  ok('incomplete group leaves live sound unchanged', same(await bytes((await db.assets.get([id, '二つの音'])).blob), soundLiveBefore));
  const remaining = await db.assetTrash.where('owner').equals(id).toArray();
  ok('incomplete group leaves remaining trash intact', remaining.length === 1 && same(await bytes(remaining[0].blob), oldSoundBytes));

  err = await rejectMessage(() => restoreBatch(id, 'missing-group-id'));
  ok('missing group rejects', err.length > 0, err);
}

export async function setup(url) {
  if (location.origin !== 'http://localhost:4183') throw Error('Use isolated origin http://localhost:4183');
  fixtureUrl = url;
  await loadFixture();
  return {ok: true};
}

export async function run() {
  const scenarios = [
    ['undo/redo', scenarioUndoRedo],
    ['break group', scenarioBreakGroup],
    ['replace validation', scenarioReplaceValidation],
    ['rollback', scenarioRollback],
    ['restore validation', scenarioRestoreValidation],
  ];
  for (const [name, fn] of scenarios) {
    try {
      await fn();
    } catch (e) {
      failures.push(`scenario ${name} threw: ${String(e?.message ?? e)}`);
    }
    await sleep(20);
  }
  return {failed: failures};
}

// Isolated browser checks for D2/D3/D5 (localhost:4185, fresh profile, archive288 fixture).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {
  exportBackup, openBackup, restoreOpenedBackup,
} from '/src/core/backup.ts';
import {archiveDeletedLine, restoreDeletedLine, previewLineTrashTransfers} from '/src/core/lineTrash.ts';
import {planStructure} from '/src/core/structurePlan.ts';
import {planStructureAudioRows} from '/src/core/structureAudio.ts';
import {unzipSync, zipSync, strFromU8, strToU8} from 'fflate';

const ENC = new TextEncoder();
const checks = [];
const failed = [];
function ok(name, cond, detail = '') {
  if (cond) checks.push(name);
  else failed.push(detail ? `${name}: ${detail}` : name);
}
const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());
const toArray = (buffer) => [...new Uint8Array(buffer)];
const takeKey = (take) => 'take:' + JSON.stringify(take);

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

const makeScript = () => ({
  cast: {
    narrator: {name: '語り', slot: 0, voice: 'vn'},
    a: {name: 'A', slot: 1, voice: 'va', expressions: {normal: 'a_normal', smile: 'a_smile'}},
    b: {name: 'B', slot: 2, voice: 'vb', expressions: {normal: 'b_normal'}},
    b2: {name: 'B2', slot: 2, voice: 'vb2', expressions: {normal: 'b2_normal'}},
  },
  initialCast: ['a', 'b'],
  lines: [
    {lineId: 'l0', speaker: 'narrator', text: 'zero'},
    {
      lineId: 'l1', speaker: 'a', text: 'one',
      audioParts: ['voice'], detachedAudioParts: ['detached'], image: 'pic',
      enter: ['b'], exit: ['b'], replace: {b: 'b2'}, reaction: {a: 'normal'},
      art: {asset: 'cg', endLine: 3},
    },
    {lineId: 'l2', speaker: 'b', text: 'two'},
  ],
});

const ASSET_DEFS = [
  ['voice', 'audio/wav'], ['detached', 'audio/wav'],
  ['pic', 'image/png'], ['cg', 'image/png'],
  ['a_normal', 'image/png'], ['a_smile', 'image/png'],
  ['b_normal', 'image/png'], ['b2_normal', 'image/png'],
];

async function putWork(owner, script = makeScript()) {
  const work = {
    id: owner, name: 'W-' + owner, fileName: owner + '.charx', importedAt: 1,
    assetCount: ASSET_DEFS.length,
    card: {data: {name: 'W-' + owner, extensions: {byobu: script}}},
  };
  await db.cartridges.put(work);
  for (const [name, mime] of ASSET_DEFS) {
    await db.assets.put({
      cartridgeId: owner, name, mime,
      blob: new Blob([Uint8Array.of(1, 2, 3, 4)], {type: mime}),
    });
  }
  return work;
}

function rowsFor(owner, index = 1) {
  const take = {id: 't1', line: index, voice: 'va', text: 't-t1', seed: 1, seconds: 0.05, createdAt: 100};
  return [
    {owner, key: 'enabled', data: new ArrayBuffer(0)},
    {owner, key: takeKey(take), data: makeWav(0.05, 8000, 1200)},
    {owner, key: `choice:${index}`, data: ENC.encode('t1').buffer},
    {owner, key: 'note:t1', data: ENC.encode('メモ').buffer},
  ];
}

async function putRows(rows) {
  if (rows.length) {
    await db.audio.bulkPut(rows.map((r) => ({owner: r.owner, key: r.key, data: r.data})));
  }
}

async function clearAll() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
}

async function sig() {
  const [cartridges, assets, audio, lineTrash, lineTrashAudio] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.audio.toArray(),
    db.lineTrash.toArray(), db.lineTrashAudio.toArray(),
  ]);
  return JSON.stringify({
    cartridges: cartridges.map((c) => [c.id, c.name]).sort(),
    assets: assets.map((a) => [a.cartridgeId, a.name, a.mime, a.blob.size]).sort(),
    audio: audio.map((a) => [a.owner, a.key, a.data.byteLength]).sort(),
    lineTrash: lineTrash.map((r) => [r.id, r.owner, r.index, r.transferredCast ?? null, r.transferredCg ?? null]).sort(),
    lineTrashAudio: lineTrashAudio.map((r) => [r.trashId, r.key, r.data.byteLength]).sort(),
  });
}

const DELETE_NEXT = {
  kind: 'delete', cast: 'next', cg: 'next', scene: 'next', direction: 'next', sounds: {},
};
const DELETE_DROP = {
  kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
};

async function restoreInStoreTx(owner, id, script, index, rows) {
  return db.transaction(
    'rw',
    [db.cartridges, db.audio, db.lineTrash, db.lineTrashAudio, db.assets],
    () => restoreDeletedLine(owner, id, script, index, rows),
  );
}

async function expectReject(fn, re, label) {
  try {
    await fn();
    failed.push(label + ': accepted');
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (re && !re.test(msg)) failed.push(`${label}: wrong error: ${msg}`);
  }
}

function manifestAndFiles(blobBytes) {
  const files = unzipSync(blobBytes);
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  return {files, manifest};
}

function repack(manifest, files) {
  const out = {...files};
  out['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(out);
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') {
    throw Error('Use isolated D2/D3/D5 origin http://localhost:4185');
  }
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('lineTrash287b requires an empty isolated DB');

  try {
    /* ---------- D2: recorded transferred keys survive holder removal ---------- */
    await clearAll();
    {
      const owner = 'd2-owner';
      const script = makeScript();
      const rows = rowsFor(owner, 1);
      await putWork(owner, script);
      await putRows(rows);
      const preview = previewLineTrashTransfers(script.lines[1], DELETE_NEXT);
      ok('D2 preview helper lists transferred cast and CG keys',
        JSON.stringify(preview?.transferredCast) === '["enter","exit","replace"]' && preview?.transferredCg === true,
        JSON.stringify(preview));
      const id = await archiveDeletedLine(owner, script, 1, rows, DELETE_NEXT);
      const archived = await db.lineTrash.get(id);
      ok('D2 archive stores normalized transferred keys and retains dropped/transferred refs',
        JSON.stringify(archived?.transferredCast) === '["enter","exit","replace"]'
          && archived?.transferredCg === true && archived?.line?.art?.asset === 'cg'
          && archived?.line?.enter?.[0] === 'b', JSON.stringify(archived));

      const after = planStructure(script, 1, DELETE_NEXT);
      // Holder later loses every transferred effect.
      delete after.lines[1].enter; delete after.lines[1].exit;
      delete after.lines[1].replace; delete after.lines[1].art;
      const afterRows = planStructureAudioRows(rows, 3, {kind: 'delete', index: 1}, owner).afterRows;
      await db.audio.where('owner').equals(owner).delete();
      await putRows(afterRows);

      const restored = await restoreInStoreTx(owner, id, after, 1, afterRows);
      const line = restored.script.lines[1];
      ok('D2 restore does not clone transferred cast/CG after holder effects removed',
        line.enter === undefined && line.exit === undefined && line.replace === undefined
          && line.art === undefined && line.reaction?.a === 'normal'
          && (await db.lineTrash.get(id)) === undefined, JSON.stringify(line));
    }

    /* ---------- D3: direct restore validates DB assets/cast and decodes adopted takes ---------- */
    await clearAll();
    {
      const owner = 'd3-owner';
      const script = makeScript();
      const rows = rowsFor(owner, 1);
      await putWork(owner, script);
      await putRows(rows);
      const id = await archiveDeletedLine(owner, script, 1, rows, DELETE_DROP);
      const after = planStructure(script, 1, DELETE_DROP);
      const afterRows = planStructureAudioRows(rows, 3, {kind: 'delete', index: 1}, owner).afterRows;
      await db.audio.where('owner').equals(owner).delete();
      await putRows(afterRows);
      const cgAsset = await db.assets.get([owner, 'cg']);
      await db.assets.delete([owner, 'cg']);
      const missingState = await sig();
      await expectReject(() => restoreInStoreTx(owner, id, after, 1, afterRows), /削除した行のCG/, 'D3 direct restore missing CG asset');
      const missingAfter = await sig();
      ok('D3 missing CG refuses without consuming trash record',
        missingAfter === missingState && (await db.lineTrash.get(id)) !== undefined
          && (await db.lineTrashAudio.where('trashId').equals(id).count()) === 3,
        `same=${missingAfter === missingState} rec=${!!(await db.lineTrash.get(id))} aud=${await db.lineTrashAudio.where('trashId').equals(id).count()} before=${missingState.slice(0,300)} after=${missingAfter.slice(0,300)}`);
      await db.assets.put(cgAsset);

      const wrongMimeAsset = {...cgAsset, mime: 'audio/wav'};
      await db.assets.put(wrongMimeAsset);
      const wrongMimeState = await sig();
      await expectReject(() => restoreInStoreTx(owner, id, after, 1, afterRows), /画像素材ではありません/, 'D3 direct restore wrong CG MIME');
      const wrongMimeAfter = await sig();
      ok('D3 wrong CG MIME refused without consuming', wrongMimeAfter === wrongMimeState,
        `same=${wrongMimeAfter === wrongMimeState} before=${wrongMimeState.slice(0,200)} after=${wrongMimeAfter.slice(0,200)}`);
      await db.assets.put(cgAsset);

      const takeRow = (await db.lineTrashAudio.where('trashId').equals(id).toArray())
        .find((row) => row.key.startsWith('take:'));
      const goodTakeBytes = new Uint8Array(takeRow.data);
      const badTakeBytes = new Uint8Array(goodTakeBytes.length).fill(0xff);
      await db.lineTrashAudio.put({...takeRow, data: badTakeBytes.buffer});
      const badTakeState = await sig();
      await expectReject(() => restoreInStoreTx(owner, id, after, 1, afterRows), /採用テイク|再生できません/, 'D3 direct restore bad adopted take');
      const badTakeAfter = await sig();
      ok('D3 bad adopted take refused without consuming',
        badTakeAfter === badTakeState
          && (await db.lineTrash.get(id)) !== undefined
          && (await db.lineTrashAudio.where('trashId').equals(id).count()) === 3,
        `same=${badTakeAfter === badTakeState} rec=${!!(await db.lineTrash.get(id))} aud=${await db.lineTrashAudio.where('trashId').equals(id).count()} before=${badTakeState.slice(0,200)} after=${badTakeAfter.slice(0,200)}`);
      await db.lineTrashAudio.put({...takeRow, data: goodTakeBytes.buffer});

      const badCastScript = structuredClone(after);
      delete badCastScript.cast.a;
      await expectReject(() => restoreInStoreTx(owner, id, badCastScript, 1, afterRows), /話者|配役|不正/, 'D3 direct restore missing cast');
      ok('D3 missing cast refused without consuming', (await db.lineTrash.get(id)) !== undefined);

      const restored = await restoreInStoreTx(owner, id, after, 1, afterRows);
      ok('D3 valid direct restore succeeds in store transaction with assets and consumes trash',
        restored.script.lines.length === 3 && restored.script.lines[1].lineId === 'l1'
          && restored.script.lines[1].art?.asset === 'cg'
          && (await db.lineTrash.get(id)) === undefined
          && (await db.lineTrashAudio.where('trashId').equals(id).count()) === 0);
    }

    /* ---------- D3: backup validation, adopted take decode, and field roundtrip ---------- */
    await clearAll();
    {
      const owner = 'd3-backup-owner';
      const script = makeScript();
      const rows = rowsFor(owner, 1);
      await putWork(owner, script);
      await putRows(rows);
      const id = await archiveDeletedLine(owner, script, 1, rows, DELETE_NEXT);
      // Remove the live structural rows so the backup has only archived audio for this line.
      await db.audio.where('owner').equals(owner).delete();
      const exported = await exportBackup('full', {mode: 'single', workIds: [owner], includeLineTrash: true});
      const blobBytes = await bytes(exported.parts[0].blob);
      const opened = await openBackup(new File([blobBytes], exported.parts[0].fileName));
      const metaRow = opened.manifest.lineTrash?.[0];
      ok('D3 backup exports transferred keys and openBackup accepts valid archived refs/takes',
        JSON.stringify(metaRow?.transferredCast) === '["enter","exit","replace"]'
          && metaRow?.transferredCg === true && opened.media.lineTrash.length === 1,
        JSON.stringify(metaRow));
      const added = await restoreOpenedBackup(opened, {mode: 'new', workIds: [owner]});
      const copied = await db.lineTrash.where('owner').equals(added.ids[0]).toArray();
      ok('D3 backup restore copies transferred keys to new owner record',
        copied.length === 1 && JSON.stringify(copied[0].transferredCast) === '["enter","exit","replace"]'
          && copied[0].transferredCg === true, JSON.stringify(copied));

      const before = await sig();
      const {files, manifest} = manifestAndFiles(blobBytes);
      const cases = [
        ['missing audioParts', (m) => { m.lineTrash[0].line.audioParts = ['missing']; }, /同梱音声/],
        ['missing art', (m) => { m.lineTrash[0].line.art = {asset: 'missing'}; }, /CG/],
        ['unknown enter cast', (m) => { m.lineTrash[0].line.enter = ['ghost']; }, /登場/],
        ['reaction expression missing', (m) => { m.lineTrash[0].line.reaction = {a: 'ghost'}; }, /リアクション/],
        ['bad transferredCast', (m) => { m.lineTrash[0].transferredCast = ['speaker']; }, /削除した行/],
        ['index beyond script', (m) => { m.lineTrash[0].index = 99; }, /削除した行/],
      ];
      for (const [label, mutate, re] of cases) {
        const m2 = structuredClone(manifest);
        mutate(m2);
        const bad = repack(m2, files);
        await expectReject(() => openBackup(new File([bad], 'bad.zip')), re, 'D3 backup ' + label);
      }
      // Corrupt adopted take WAV bytes (same size) in the archived audio ZIP entry.
      const mTake = structuredClone(manifest);
      const takeMeta = mTake.lineTrashAudio.find((r) => r.key.startsWith('take:'));
      const badFiles = {...files};
      badFiles[takeMeta.path] = new Uint8Array(takeMeta.size).fill(0xff);
      const badTakeZip = repack(mTake, badFiles);
      await expectReject(() => openBackup(new File([badTakeZip], 'bad-take.zip')), /採用テイク|再生できません/, 'D3 backup decode adopted take');
      const afterTamper = await sig();
      ok('D3 rejected backups leave DB unchanged', afterTamper === before,
        `same=${afterTamper === before} before=${before.slice(0,250)} after=${afterTamper.slice(0,250)}`);
    }

    /* ---------- D5: light add same-size content change during planning is rejected ---------- */
    await clearAll();
    {
      const mk = async (id) => {
        const script = {
          cast: {narrator: {name: 'N', slot: 0, voice: 'vn'}},
          lines: [{lineId: 'l-' + id, speaker: 'narrator', text: 'line ' + id}],
        };
        const work = {
          id, name: 'Light ' + id, fileName: id + '.charx', importedAt: 10,
          assetCount: 1, card: {data: {name: 'Light ' + id, extensions: {byobu: script}}},
        };
        await db.cartridges.put(work);
        await db.assets.put({
          cartridgeId: id, name: 'pic', mime: 'image/png',
          blob: new Blob([Uint8Array.of(11, 22, 33, 44)], {type: 'image/png'}),
        });
      };
      await mk('light-a');
      await mk('light-b');
      const exported = await exportBackup('light', {mode: 'single'});
      const lightBytes = await bytes(exported.parts[0].blob);
      const opened = await openBackup(new File([lightBytes], exported.parts[0].fileName));
      const origGet = db.cartridges.get.bind(db.cartridges);
      let mutated = false;
      db.cartridges.get = async function patchedGet(key) {
        const row = await origGet(key);
        if (!mutated && key === 'light-b') {
          mutated = true;
          const asset = await db.assets.get(['light-a', 'pic']);
          await db.assets.put({
            ...asset,
            blob: new Blob([Uint8Array.of(55, 66, 77, 88)], {type: 'image/png'}),
          });
        }
        return row;
      };
      try {
        await expectReject(
          () => restoreOpenedBackup(opened, {mode: 'new'}),
          /確認中にデータが変化|中止/,
          'D5 light add same-size asset mutation',
        );
      } finally {
        db.cartridges.get = origGet;
      }
      const afterReject = await db.cartridges.toArray();
      const mutatedBytes = await bytes((await db.assets.get(['light-a', 'pic'])).blob);
      ok('D5 light add detects same-size content swap and adds nothing',
        mutated === true && afterReject.length === 2
          && mutatedBytes.join(',') === '55,66,77,88'
          && !(await db.cartridges.get('light-a'))?.name?.includes('復元'),
        JSON.stringify({mutated, count: afterReject.length}));
      // Restore original bytes and verify normal light add still works with the content signature.
      await db.assets.put({
        cartridgeId: 'light-a', name: 'pic', mime: 'image/png',
        blob: new Blob([Uint8Array.of(11, 22, 33, 44)], {type: 'image/png'}),
      });
      const restoredLight = await restoreOpenedBackup(opened, {mode: 'new'});
      ok('D5 light add succeeds when local content is unchanged',
        restoredLight.cartridges === 2 && restoredLight.mode === 'new'
          && (await db.cartridges.count()) === 4, JSON.stringify(restoredLight));
    }

    /* ---------- Real archive288 fixture: archive + full backup accepts real refs ---------- */
    await clearAll();
    {
      const response = await fetch(fixtureUrl);
      if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
      const fixtureBytes = new Uint8Array(await response.arrayBuffer());
      const {id: fixtureId} = await parseAndStoreCharx(new File([fixtureBytes], 'bell-287-qa.charx'));
      const work = await db.cartridges.get(fixtureId);
      const script = work.card.data.extensions.byobu;
      const idx = script.lines.findIndex((l) => l?.art?.asset && l.speaker && Object.hasOwn(script.cast, l.speaker));
      ok('D fixture line with CG found', idx >= 0, 'idx=' + idx);
      if (idx >= 0) {
        const rows = rowsFor(fixtureId, idx);
        await putRows(rows);
        const id = await archiveDeletedLine(fixtureId, script, idx, rows, DELETE_DROP);
        const exported = await exportBackup('full', {mode: 'single', workIds: [fixtureId], includeLineTrash: true});
        const blobBytes = await bytes(exported.parts[0].blob);
        const opened = await openBackup(new File([blobBytes], exported.parts[0].fileName));
        ok('D fixture archive backup opens with real cast/assets and dropped CG ref',
          opened.info.includeLineTrash === true && opened.info.lineTrash === 1
            && opened.media.lineTrash[0].meta.id === id
            && opened.media.lineTrash[0].meta.line.art?.asset === script.lines[idx].art.asset,
          JSON.stringify({info: opened.info.lineTrash, id}));
      }
    }
  } finally {
    await clearAll();
  }
  return {checks, failed};
}

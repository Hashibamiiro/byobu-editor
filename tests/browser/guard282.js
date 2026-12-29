// Isolated browser checks for guard282 (localhost:4184, fresh profile only).
import {db, ByobuDatabase} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {
  exportBackup, openBackup, restoreOpenedBackup, materializeFull,
} from '/src/core/backup.ts';
import {saveAssetMeta} from '/src/core/assetMeta.ts';
import {zipSync, unzipSync, strToU8, strFromU8} from 'fflate';

const ENC = new TextEncoder();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const fileOf = (data, name, type) => new File([data], name, type ? {type} : undefined);

function makeWav(seconds = 0.02, rate = 8000) {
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

const imageBlob = (values) => new Blob([Uint8Array.of(...values)], {type: 'image/png'});
const hexOf = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function digestBytes(buffer) {
  return hexOf(await crypto.subtle.digest('SHA-256', buffer));
}
async function blobDigest(blob) {
  const bytes = await blob.arrayBuffer();
  return `${blob.type}|${blob.size}|${await digestBytes(bytes)}`;
}
function canonical(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return '[' + value.map((item) => (item === undefined ? 'null' : canonical(item))).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  const encoded = JSON.stringify(value);
  return encoded === undefined ? 'null' : encoded;
}

async function stateParts() {
  const [cartridges, assets, sessions, audio, prefs, trash] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.sessions.toArray(),
    db.audio.toArray(), db.prefs.toArray(), db.assetTrash.toArray(),
  ]);
  const assetRows = await Promise.all(assets.map(async (a) => ({
    cartridgeId: a.cartridgeId, name: a.name, mime: a.mime,
    blob: await blobDigest(a.blob),
  })));
  const audioRows = audio.map((r) => ({
    owner: r.owner, key: r.key, size: r.data.byteLength,
    digest: hexOf(new Uint8Array(r.data)),
  }));
  const trashRows = await Promise.all(trash.map(async (r) => ({
    id: r.id, owner: r.owner, name: r.name, created: r.created, reason: r.reason,
    alias: r.alias ?? null, memo: r.memo ?? null,
    groupId: r.groupId ?? null, groupSize: r.groupSize ?? null, groupIndex: r.groupIndex ?? null,
    blob: await blobDigest(r.blob),
  })));
  return {
    cartridges: cartridges.sort((a, b) => a.id.localeCompare(b.id)),
    assets: assetRows.sort((a, b) => (a.cartridgeId + '\0' + a.name).localeCompare(b.cartridgeId + '\0' + b.name)),
    sessions: sessions.sort((a, b) => a.id.localeCompare(b.id)),
    audio: audioRows.sort((a, b) => (a.owner + '\0' + a.key).localeCompare(b.owner + '\0' + b.key)),
    prefs: prefs.sort((a, b) => a.key.localeCompare(b.key)),
    trash: trashRows.sort((a, b) => a.id.localeCompare(b.id)),
    storage: Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]),
  };
}

async function stateSignature() {
  return canonical(await stateParts());
}

async function stateDiff(expected, actual) {
  const a = expected;
  const b = actual;
  const diffs = [];
  for (const key of Object.keys(b)) {
    if (canonical(a[key]) !== canonical(b[key])) {
      let detail = '';
      if (Array.isArray(a[key]) && Array.isArray(b[key]) && a[key].length === b[key].length) {
        for (let i = 0; i < a[key].length; i += 1) {
          if (canonical(a[key][i]) === canonical(b[key][i])) continue;
          detail = canonDiff(a[key][i], b[key][i], `[${i}]`);
          break;
        }
      }
      diffs.push(key + detail);
    }
  }
  return diffs.join(',');
}

function canonDiff(a, b, path) {
  if (canonical(a) === canonical(b)) return `${path}: equal`;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return `${path}: ${typeof a}:${JSON.stringify(a)}=>${typeof b}:${JSON.stringify(b)}`;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array/object mismatch`;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return `${path}: length ${a.length}=>${b.length}`;
    for (let i = 0; i < a.length; i += 1) {
      if (canonical(a[i]) !== canonical(b[i])) return canonDiff(a[i], b[i], `${path}[${i}]`);
    }
    return `${path}: array canonical mismatch`;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (canonical(a[key]) === canonical(b[key])) continue;
    if (!(key in a)) return `${path}.${key}: missing=>${JSON.stringify(b[key])}`;
    if (!(key in b)) return `${path}.${key}: ${JSON.stringify(a[key])}=>missing`;
    return canonDiff(a[key], b[key], `${path}.${key}`);
  }
  return `${path}: object canonical mismatch :: ${canonical(a).slice(0, 300)} VS ${canonical(b).slice(0, 300)}`;
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated guard282 origin http://localhost:4184');
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('guard282 requires an empty isolated DB');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(name + `: wrong error: ${msg}`);
    }
  };

  const db2 = new ByobuDatabase();
  let db2Open = false;
  try {
    const response = await fetch(fixtureUrl);
    if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
    const fixtureBytes = new Uint8Array(await response.arrayBuffer());
    const {id: fixtureId} = await parseAndStoreCharx(fileOf(fixtureBytes, 'bell-278f-qa.charx'));
    const fixture = await db.cartridges.get(fixtureId);
    const fixtureAssets = await db.assets.where('cartridgeId').equals(fixtureId).toArray();
    ok('fixture imported', !!fixture && fixtureAssets.length === fixture.assetCount && fixtureAssets.length > 0, `${fixture?.assetCount}/${fixtureAssets.length}`);
    const firstAsset = fixtureAssets.slice().sort((a, b) => a.name.localeCompare(b.name))[0];
    const metaKey = 'byobu:asset-meta:v1:' + JSON.stringify(fixtureId) + ':' + firstAsset.name;
    saveAssetMeta(fixtureId, firstAsset.name, {alias: 'FIXALIAS', memo: 'FIXMEMO'});
    localStorage.setItem('guard282:keep', 'KEEP');

    const cacheKey = JSON.stringify(['http://cache.local/v1', 'model', 'guard-voice', null, 'period', 'guard text']);
    await db.audio.bulkAdd([
      {owner: fixtureId, key: cacheKey, data: makeWav()},
      {owner: fixtureId, key: 'enabled', data: new ArrayBuffer(0)},
    ]);
    await db.sessions.bulkAdd([
      {id: 'guard-s1', cartridgeId: fixtureId, title: 'Guard log 1', updatedAt: 101, fmIndex: 0, messages: [{role: 'char', data: 'a'}], scriptstate: {}},
      {id: 'guard-s2', cartridgeId: fixtureId, title: 'Guard log 2', updatedAt: 102, fmIndex: 0, messages: [{role: 'user', data: 'b'}], scriptstate: {}},
    ]);
    await db.assetTrash.bulkAdd([
      {id: 'guard-trash-1', owner: fixtureId, name: 'old-a.png', blob: imageBlob([1, 2, 3, 4]), created: 200, reason: 'replace', alias: 'TALIAS1', memo: 'TMEMO1', groupId: 'guard-g1', groupSize: 2, groupIndex: 0},
      {id: 'guard-trash-2', owner: fixtureId, name: 'old-b.png', blob: imageBlob([5, 6, 7, 8]), created: 201, reason: 'replace', groupId: 'guard-g1', groupSize: 2, groupIndex: 1},
      {id: 'guard-trash-3', owner: fixtureId, name: 'old-c.png', blob: imageBlob([9, 10, 11]), created: 202, reason: 'delete'},
    ]);
    await db.prefs.bulkPut([
      {key: 'guard-pref-1', value: {mode: 'A'}},
      {key: 'guard-pref-2', value: 'PREFKEEP'},
    ]);

    const exported = await exportBackup('full', {mode: 'single', includeMeta: true, includeTrash: true});
    ok('baseline export is complete single', exported.complete === true && exported.mode === 'single' && exported.parts.length === 1 && exported.parts[0].scope === 'complete');
    const backupBytes = new Uint8Array(await exported.parts[0].blob.arrayBuffer());
    const backupFile = fileOf(backupBytes, exported.parts[0].fileName, 'application/zip');
    const opened = await openBackup(backupFile);
    ok('baseline backup opens with metadata and trash', opened.manifest.meta.length > 0 && opened.manifest.trash.length === 3 && opened.manifest.includeMeta === true && opened.manifest.includeTrash === true, JSON.stringify({meta: opened.manifest.meta.length, trash: opened.manifest.trash.length}));

    const baseline = {
      cartridges: await db.cartridges.toArray(),
      assets: await db.assets.toArray(),
      sessions: await db.sessions.toArray(),
      audio: await db.audio.toArray(),
      prefs: await db.prefs.toArray(),
      trash: await db.assetTrash.toArray(),
      storage: Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]),
    };
    const baselineSig = await stateSignature();
    const baselineParts = await stateParts();

    const resetToBaseline = async () => {
      await db.transaction('rw', db.tables, async () => {
        await Promise.all([
          db.assetTrash.clear(), db.audio.clear(), db.cartridges.clear(),
          db.assets.clear(), db.sessions.clear(), db.prefs.clear(),
        ]);
        if (baseline.cartridges.length) await db.cartridges.bulkPut(baseline.cartridges);
        if (baseline.assets.length) await db.assets.bulkPut(baseline.assets);
        if (baseline.sessions.length) await db.sessions.bulkPut(baseline.sessions);
        if (baseline.audio.length) await db.audio.bulkAdd(baseline.audio);
        if (baseline.prefs.length) await db.prefs.bulkPut(baseline.prefs);
        if (baseline.trash.length) await db.assetTrash.bulkPut(baseline.trash);
      });
      try { localStorage.clear(); } catch { /* ignore */ }
      for (const [key, value] of baseline.storage) {
        if (value !== null) localStorage.setItem(key, value);
      }
    };

    // ---------- Success path still works and replaces exactly ----------
    await resetToBaseline();
    ok('reset reproduces baseline', (await stateSignature()) === baselineSig);
    await db.cartridges.add({id: 'tmp-work', name: 'Tmp', fileName: 'tmp.charx', importedAt: 9, assetCount: 1, card: {data: {name: 'Tmp'}}});
    await db.assets.add({cartridgeId: 'tmp-work', name: 'tmp.png', mime: 'image/png', blob: imageBlob([99, 98, 97])});
    await db.audio.add({owner: 'tmp-work', key: 'enabled', data: new ArrayBuffer(0)});
    await db.sessions.add({id: 'tmp-session', cartridgeId: 'tmp-work', title: 'Tmp log', updatedAt: 999, fmIndex: 0, messages: [], scriptstate: {}});
    await db.prefs.put({key: 'guard-pref-3', value: 'TMP'});
    await db.assetTrash.add({id: 'tmp-trash', owner: 'tmp-work', name: 'tmp.png', blob: imageBlob([1, 1]), created: 999, reason: 'delete'});
    saveAssetMeta('tmp-work', 'tmp.png', {alias: 'TMPALIAS', memo: 'TMPMEMO'});
    const replaced = await restoreOpenedBackup(opened, {mode: 'replace', confirm: (message) => {
      ok('confirm message keeps counts and warning', /確認中にデータが変化した場合は中止します/.test(message) && /作品 2 → 1 件/.test(message));
      return true;
    }});
    ok('successful replace returns counts', replaced.mode === 'replace' && replaced.cartridges === 1 && replaced.trash === 3 && replaced.prefs === 2 && replaced.audio === 2, JSON.stringify(replaced));
    const afterSuccessParts = await stateParts();
    const successSig = canonical(afterSuccessParts);
    ok('successful replace restores exact baseline', successSig === baselineSig,
      successSig === baselineSig ? '' : await stateDiff(baselineParts, afterSuccessParts));

    // ---------- Cancel leaves data untouched ----------
    await resetToBaseline();
    await db.prefs.put({key: 'guard-pref-3', value: 'CANCEL_MUTATION'});
    const cancelSig = await stateSignature();
    await reject('confirm cancel leaves data unchanged', () => restoreOpenedBackup(opened, {mode: 'replace', confirm: () => false}), /取り消し/);
    ok('cancel keeps DB and localStorage', (await stateSignature()) === cancelSig);

    // ---------- Actual concurrent mutation from a second connection during confirm ----------
    await db2.open();
    db2Open = true;
    const tx2 = (tables, fn) => db2.transaction('rw', tables, fn);
    const mutations = [
      ['cartridges content', async () => tx2(db2.cartridges, async () => {
        const row = await db2.cartridges.get(fixtureId);
        const card = structuredClone(row.card);
        const line = card.data.extensions.byobu.lines[0];
        line.text = line.text.slice(0, -1) + (line.text.endsWith('X') ? 'Y' : 'X');
        await db2.cartridges.put({...row, card});
      })],
      ['assets same-size bytes', async () => {
        const row = await db2.assets.get([fixtureId, firstAsset.name]);
        const bytes = new Uint8Array(await row.blob.arrayBuffer());
        bytes[bytes.length - 1] ^= 1;
        await tx2(db2.assets, async () => {
          await db2.assets.put({...row, blob: new Blob([bytes], {type: row.blob.type})});
        });
      }],
      ['sessions content', async () => tx2(db2.sessions, async () => {
        const row = await db2.sessions.get('guard-s1');
        const title = row.title;
        const changed = title.slice(0, -1) + (title.endsWith('X') ? 'Y' : 'X');
        await db2.sessions.put({...row, title: changed});
      })],
      ['audio same-size bytes', async () => tx2(db2.audio, async () => {
        const row = await db2.audio.get([fixtureId, cacheKey]);
        const bytes = new Uint8Array(row.data).slice();
        bytes[bytes.length - 1] ^= 0x55;
        await db2.audio.put({owner: row.owner, key: row.key, data: bytes.buffer});
      })],
      ['prefs value', async () => {
        await tx2(db2.prefs, async () => {
          const row = await db2.prefs.get('guard-pref-1');
          await db2.prefs.put({key: row.key, value: {mode: 'B'}});
        });
      }],
      ['assetTrash same-size bytes', async () => {
        const row = await db2.assetTrash.get('guard-trash-1');
        const bytes = new Uint8Array(await row.blob.arrayBuffer());
        bytes[bytes.length - 1] ^= 1;
        await tx2(db2.assetTrash, async () => {
          await db2.assetTrash.put({...row, blob: new Blob([bytes], {type: row.blob.type})});
        });
      }],
      ['localStorage annotation same-size value', async () => {
        const raw = localStorage.getItem(metaKey);
        if (!raw) throw Error('metadata key missing');
        const value = JSON.parse(raw);
        const alias = value.alias.slice(0, -1) + (value.alias.endsWith('Z') ? 'Y' : 'Z');
        localStorage.setItem(metaKey, JSON.stringify({alias, memo: value.memo}));
      }],
    ];
    for (const [name, mutate] of mutations) {
      await resetToBaseline();
      const beforeSig = await stateSignature();
      let mutatedSig = '';
      let failure = null;
      const result = await restoreOpenedBackup(opened, {
        mode: 'replace',
        confirm: async () => {
          await mutate();
          mutatedSig = await stateSignature();
          return true;
        },
      }).catch((e) => { failure = e; return null; });
      ok(`${name}: concurrent change aborts`, !!failure && /確認中にデータが変化/.test(String(failure.message)), failure ? String(failure.message) : 'accepted ' + JSON.stringify(result));
      ok(`${name}: mutation actually happened`, !!mutatedSig && mutatedSig !== beforeSig);
      const afterSig = await stateSignature();
      ok(`${name}: failed restore leaves mutated state unchanged`, afterSig === mutatedSig);
    }

    // ---------- Induced write failure mid-transaction rolls back DB and annotations ----------
    await resetToBaseline();
    await db.cartridges.add({id: 'tmp-work', name: 'Tmp', fileName: 'tmp.charx', importedAt: 9, assetCount: 1, card: {data: {name: 'Tmp'}}});
    await db.assets.add({cartridgeId: 'tmp-work', name: 'tmp.png', mime: 'image/png', blob: imageBlob([77, 78, 79])});
    await db.audio.add({owner: 'tmp-work', key: 'enabled', data: new ArrayBuffer(0)});
    await db.sessions.add({id: 'tmp-session', cartridgeId: 'tmp-work', title: 'Tmp log', updatedAt: 999, fmIndex: 0, messages: [], scriptstate: {}});
    await db.prefs.put({key: 'guard-pref-3', value: 'TMP'});
    saveAssetMeta('tmp-work', 'tmp.png', {alias: 'TMPALIAS', memo: 'TMPMEMO'});
    const alteredSig = await stateSignature();
    const originalBulkPut = db.prefs.bulkPut;
    db.prefs.bulkPut = async () => { throw new Error('induced write failure'); };
    let induced = null;
    try {
      await restoreOpenedBackup(opened, {mode: 'replace', confirm: () => true});
    } catch (e) {
      induced = e;
    } finally {
      db.prefs.bulkPut = originalBulkPut;
    }
    ok('induced transaction failure surfaces', !!induced && /induced write failure|abort/i.test(String(induced.message)), induced ? String(induced.message) : 'accepted');
    ok('transaction failure rolls back DB and localStorage annotations', (await stateSignature()) === alteredSig);

    // ---------- Crafted manifests reject hidden annotations and malformed groups ----------
    const backupEntries = unzipSync(backupBytes);
    const manifest = JSON.parse(strFromU8(backupEntries['manifest.json']));
    const hidden = structuredClone(manifest);
    hidden.includeMeta = false;
    delete hidden.meta;
    ok('crafted fixture has trash annotations', hidden.trash.some((row) => row.alias !== undefined || row.memo !== undefined));
    await reject('hidden trash annotations rejected', () => openBackup(fileOf(zipSync({
      ...backupEntries,
      'manifest.json': strToU8(JSON.stringify(hidden)),
    }), 'hidden.zip')), /ごみ箱の情報が不正/);

    const malformed = structuredClone(manifest);
    malformed.trash = [manifest.trash[0]];
    await reject('incomplete trash group rejected', () => openBackup(fileOf(zipSync({
      ...backupEntries,
      'manifest.json': strToU8(JSON.stringify(malformed)),
    }), 'group.zip')), /ごみ箱の情報が不正/);

    const missingGroupFields = structuredClone(manifest);
    missingGroupFields.trash[0] = {...missingGroupFields.trash[0]};
    delete missingGroupFields.trash[0].groupSize;
    delete missingGroupFields.trash[0].groupIndex;
    await reject('trash group without size/index rejected', () => openBackup(fileOf(zipSync({
      ...backupEntries,
      'manifest.json': strToU8(JSON.stringify(missingGroupFields)),
    }), 'group2.zip')), /ごみ箱の情報が不正/);

    const dupManifest = {
      format: 'byobu-viewer-backup', version: 3, exportedAt: 'x', kind: 'full', scope: 'complete',
      audio: [],
      cartridges: [{id: 'w', name: 'W', fileName: 'w.charx', importedAt: 1, assetCount: 2, card: {data: {name: 'W'}}}],
      assets: [
        {cartridgeId: 'w', name: 'a.png', mime: 'image/png', path: 'assets/0'},
        {cartridgeId: 'w', name: 'b.png', mime: 'image/png', path: 'assets/0'},
      ],
      sessions: [], prefs: [],
    };
    const dupFiles = new Map([
      ['manifest.json', strToU8('{}')],
      ['assets/0', new Uint8Array([1])],
      ['assets/1', new Uint8Array([2])],
    ]);
    await reject('duplicate asset path rejected', () => materializeFull(dupManifest, dupFiles), /重複/);
    await db2.close();
    db2Open = false;
    await sleep(0);
    return failed;
  } finally {
    if (db2Open) { try { db2.close(); } catch { /* ignore */ } }
    await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
    try { localStorage.clear(); } catch { /* ignore */ }
  }
}

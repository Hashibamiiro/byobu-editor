import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  estimatePartBytes,
  planBackupGroups,
  validateManifest,
} from '../src/core/backupModel.ts';
import * as meta from '../src/core/assetMeta.ts';

const work = (id, extra = {}) => ({
  id,
  name: 'W' + id,
  fileName: id + '.charx',
  importedAt: 1,
  assetCount: 0,
  card: { data: { name: 'W' + id } },
  ...extra,
});

const baseFull = (extra = {}) => ({
  format: BACKUP_FORMAT,
  version: 3,
  exportedAt: '2026-12-18T00:00:00.000Z',
  kind: 'full',
  scope: 'complete',
  audio: [],
  cartridges: [work('a', { assetCount: 1 })],
  assets: [{ cartridgeId: 'a', name: 'pic', mime: 'image/png', path: 'assets/0' }],
  sessions: [],
  prefs: [],
  ...extra,
});

const trashRow = (i = 0, extra = {}) => ({
  id: 't' + i,
  owner: 'a',
  name: 'old' + i,
  created: 100,
  reason: 'replace',
  mime: 'image/png',
  size: 10,
  path: `trash/${i}`,
  ...extra,
});

test('optional includeMeta/includeTrash fields validate for v3 full only and keep old v1/v2/light compatible', () => {
  const ok = baseFull({
    includeMeta: true,
    meta: [{ cartridgeId: 'a', name: 'pic', alias: '表示名', memo: 'メモ' }],
    includeTrash: true,
    trash: [
      trashRow(0, { groupId: 'g1', groupSize: 2, groupIndex: 0, alias: '旧', memo: '旧メモ' }),
      trashRow(1, { groupId: 'g1', groupSize: 2, groupIndex: 1, reason: 'delete' }),
    ],
  });
  validateManifest(ok);
  // Explicitly opted-in empty arrays are valid too.
  validateManifest(baseFull({ includeMeta: true, meta: [], includeTrash: true, trash: [] }));
  // Explicit false with no payload is accepted; old formats without the fields still pass.
  validateManifest(baseFull({ includeMeta: false, includeTrash: false }));
  validateManifest({ ...ok, includeMeta: false, meta: undefined, includeTrash: false, trash: undefined });
  const v1 = {
    format: BACKUP_FORMAT,
    version: 1,
    exportedAt: 'x',
    kind: 'light',
    cartridges: [work('a')],
    assets: [],
    sessions: [],
    prefs: [],
  };
  validateManifest(v1);
  const v2 = { ...v1, version: 2, kind: 'full', audio: [] };
  validateManifest(v2);
});

test('inconsistent metadata/trash flags and non-v3 or light payloads are rejected', () => {
  const entry = { cartridgeId: 'a', name: 'pic', alias: 'A' };
  const row = trashRow(0);
  const cases = [
    baseFull({ meta: [entry] }),
    baseFull({ includeMeta: false, meta: [entry] }),
    baseFull({ includeMeta: true }),
    baseFull({ includeMeta: 'yes', meta: [entry] }),
    baseFull({ includeMeta: true, kind: 'light', audio: undefined, meta: [] }),
    baseFull({ includeMeta: true, meta: [], version: 2 }),
    baseFull({ includeMeta: true, meta: [], version: 1 }),
    baseFull({ trash: [row] }),
    baseFull({ includeTrash: false, trash: [row] }),
    baseFull({ includeTrash: true }),
    baseFull({ includeTrash: 1, trash: [row] }),
    baseFull({ includeTrash: true, kind: 'light', audio: undefined, trash: [] }),
    baseFull({ includeTrash: true, trash: [], version: 2 }),
  ];
  for (const manifest of cases) {
    assert.throws(() => validateManifest(manifest), /対応していないバックアップ形式です|バックアップの内容が壊れています/);
  }
});

test('metadata entries are bounded, referentially checked and reject malformed values', () => {
  const withMeta = (entries) => baseFull({ includeMeta: true, meta: entries });
  const invalid = [
    [null],
    [{ cartridgeId: 'missing', name: 'pic', alias: 'A' }],
    [{ cartridgeId: 'a', name: 'missing', alias: 'A' }],
    [{ cartridgeId: 'a', name: 'pic' }],
    [{ cartridgeId: 'a', name: 'pic', alias: '' }],
    [{ cartridgeId: 'a', name: 'pic', memo: 'x'.repeat(meta.ASSET_META_LIMITS.memo + 1) }],
    [{ cartridgeId: 'a', name: 'pic', alias: 'x'.repeat(meta.ASSET_META_LIMITS.alias + 1) }],
    [{ cartridgeId: 'a', name: 'pic', alias: 42 }],
    [{ cartridgeId: 'a', name: 'pic', alias: 'A' }, { cartridgeId: 'a', name: 'pic', memo: 'M' }],
  ];
  for (const entries of invalid) {
    assert.throws(() => validateManifest(withMeta(entries)), /素材の表示名・メモの情報が不正/);
  }
  assert.throws(
    () => validateManifest(withMeta(Array.from({ length: BACKUP_LIMITS.meta + 1 }, () => null))),
    /素材の表示名・メモの件数が上限/,
  );
});

test('metadata total byte budget is enforced before restore', () => {
  const count = 4200;
  const assets = Array.from({ length: count }, (_, i) => ({
    cartridgeId: 'a', name: 'p' + i, mime: 'image/png', path: 'assets/' + i,
  }));
  const entries = assets.map((a) => ({
    cartridgeId: 'a', name: a.name, alias: 'a'.repeat(200), memo: 'm'.repeat(4000),
  }));
  const manifest = baseFull({
    includeMeta: true,
    meta: entries,
    cartridges: [work('a', { assetCount: count })],
    assets,
  });
  assert.throws(() => validateManifest(manifest), /素材の表示名・メモの容量が上限/);
});

test('trash rows are bounded, referentially checked and validate group metadata', () => {
  const withTrash = (rows, extra = {}) => baseFull({includeTrash: true, trash: rows, ...extra});
  const valid = trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 0 });
  validateManifest(withTrash([valid, trashRow(1, { groupId: 'g', groupSize: 2, groupIndex: 1 })]));
  validateManifest(withTrash([trashRow(0, { groupId: 'g', groupSize: 1, groupIndex: 0 })]));
  // Trash annotations are allowed only when the manifest says annotations are included.
  validateManifest(withTrash([trashRow(0, { alias: 'A', memo: 'M' })], { includeMeta: true, meta: [] }));
  validateManifest(withTrash([trashRow(0, { alias: 'A' })], { includeMeta: true, meta: [] }));
  validateManifest(withTrash([trashRow(0, { memo: 'M' })], { includeMeta: true, meta: [] }));

  const invalid = [
    [null],
    [trashRow(0, { owner: 'missing' })],
    [trashRow(0, { id: '' })],
    [trashRow(0), trashRow(1, { id: 't0' })],
    [trashRow(0, { name: '' })],
    [trashRow(0, { reason: 'purge' })],
    [trashRow(0, { created: -1 })],
    [trashRow(0, { created: Infinity })],
    [trashRow(0, { mime: '' })],
    [trashRow(0, { size: 0 })],
    [trashRow(0, { size: 1.5 })],
    [trashRow(0, { path: 'assets/0' })],
    [trashRow(0, { alias: 'x'.repeat(meta.ASSET_META_LIMITS.alias + 1) })],
    [trashRow(0, { memo: 'x'.repeat(meta.ASSET_META_LIMITS.memo + 1) })],
    [trashRow(0, { groupSize: 2 })],
    [trashRow(0, { groupIndex: 0 })],
    [trashRow(0, { groupId: 'only' })],
    [trashRow(0, { groupId: 'g', groupSize: 2 })],
    [trashRow(0, { groupId: 'g', groupIndex: 0 })],
    [trashRow(0, { groupId: 'g', groupSize: 0, groupIndex: 0 })],
    [trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 2 })],
    [trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 0 })],
    [trashRow(0, { groupId: 'g', groupSize: 3, groupIndex: 0 }), trashRow(1, { groupId: 'g', groupSize: 3, groupIndex: 1 })],
    [trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 0 }), trashRow(1, { groupId: 'g', groupSize: 2, groupIndex: 1 }), trashRow(2, { groupId: 'g', groupSize: 2, groupIndex: 1 })],
    [trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 0 }), trashRow(1, { groupId: 'g', groupSize: 2, groupIndex: 0 })],
    [trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 0 }), trashRow(1, { groupId: 'g', groupSize: 3, groupIndex: 1 })],
    [trashRow(0, { groupId: 'g', groupSize: 2, groupIndex: 0 }), trashRow(1, { owner: 'b', groupId: 'g', groupSize: 2, groupIndex: 1 })],
    [trashRow(0, { groupId: 'g', groupSize: 1, groupIndex: 0 }), trashRow(1, { groupId: 'g', groupSize: 1, groupIndex: 0 })],
  ];
  for (const rows of invalid) {
    let failed = false;
    try {
      validateManifest(withTrash(rows, { includeMeta: false }));
    } catch (e) {
      failed = true;
      assert.match(String(e?.message ?? e), /ごみ箱の情報が不正/);
    }
    assert.equal(failed, true, 'expected rejection for ' + JSON.stringify(rows));
  }
  // Hidden annotations on trash rows are rejected unless includeMeta is true.
  for (const extra of [{}, { includeMeta: false }]) {
    assert.throws(
      () => validateManifest(withTrash([trashRow(0, { alias: 'A' })], extra)),
      /ごみ箱の情報が不正/,
    );
    assert.throws(
      () => validateManifest(withTrash([trashRow(0, { memo: 'M' })], extra)),
      /ごみ箱の情報が不正/,
    );
  }
  assert.throws(
    () => validateManifest(withTrash(Array.from({ length: BACKUP_LIMITS.trash + 1 }, () => null))),
    /ごみ箱の件数が上限/,
  );
  assert.throws(
    () => validateManifest(withTrash(Array.from({ length: 200 }, (_, i) => trashRow(i, { size: BACKUP_LIMITS.bytes })))),
    /ごみ箱の容量が上限/,
  );
});

test('trash blob entries count toward the shared assets/audio/trash entry limit', () => {
  const manifest = baseFull({
    cartridges: [work('a')],
    assets: [],
    audio: Array.from({ length: 25000 }, () => ({ owner: 'a', key: 'enabled', size: 0 })),
    includeTrash: true,
    trash: Array.from({ length: 5001 }, (_, i) => trashRow(i)),
  });
  assert.throws(() => validateManifest(manifest), /件数が上限を超えています/);
});

test('planning bounds meta, trash, meta bytes and trash blob bytes per group', () => {
  const metaEntry = (name, text = 'A') => ({ cartridgeId: 'a', name, alias: text });
  const payload = (id, extra = {}) => ({
    work: work(id),
    assets: [],
    sessions: [],
    audio: [],
    blobBytes: 0,
    audioBytes: 0,
    ...extra,
  });
  const a = payload('a', { meta: [metaEntry('x'), metaEntry('y')] });
  const b = payload('b', { meta: [{ cartridgeId: 'b', name: 'z', alias: 'B' }] });
  const byMeta = planBackupGroups([a, b], { kind: 'full', includeMeta: true, limits: { meta: 2 } });
  assert.deepEqual(byMeta.map((g) => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([a], { kind: 'full', includeMeta: true, limits: { meta: 1 } }),
    /\.byobu/,
  );

  const ta = payload('a', { trash: [{ ...trashRow(0), owner: 'a' }, { ...trashRow(1), owner: 'a' }] });
  const tb = payload('b', { trash: [trashRow(0, { owner: 'b' })] });
  const byTrash = planBackupGroups([ta, tb], { kind: 'full', includeTrash: true, limits: { trash: 2, assetsAndAudio: 2 } });
  assert.deepEqual(byTrash.map((g) => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([ta], { kind: 'full', includeTrash: true, limits: { trash: 1 } }),
    /\.byobu/,
  );

  const shared = payload('a', {
    assets: [{ cartridgeId: 'a', name: 'pic', mime: 'image/png', size: 1 }],
    trash: [{ ...trashRow(0), owner: 'a' }, { ...trashRow(1), owner: 'a' }],
  });
  const sharedB = payload('b', {
    assets: [{ cartridgeId: 'b', name: 'pic', mime: 'image/png', size: 1 }],
    trash: [{ ...trashRow(0), owner: 'b' }],
  });
  const byShared = planBackupGroups([shared, sharedB], { kind: 'full', includeTrash: true, limits: { assetsAndAudio: 3 } });
  assert.deepEqual(byShared.map((g) => g.length), [1, 1]);

  const heavyMeta = payload('a', { work: work('a'), meta: [metaEntry('x', 'M'.repeat(500))] });
  const lightMeta = payload('b', { meta: [{ cartridgeId: 'b', name: 'z', alias: 'B' }] });
  const byMetaBytes = planBackupGroups([heavyMeta, lightMeta], { kind: 'full', includeMeta: true, limits: { metaBytes: 560 } });
  assert.deepEqual(byMetaBytes.map((g) => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([heavyMeta], { kind: 'full', includeMeta: true, limits: { metaBytes: 100 } }),
    /容量上限.*\.byobu|\.byobu.*容量|容量上限/,
  );
  assert.throws(
    () => planBackupGroups([heavyMeta], { kind: 'full', includeMeta: true, limits: { metaBytes: 100 } }),
    (error) => /容量上限/.test(error.message) && !/件数上限/.test(error.message),
  );
  assert.throws(
    () => planBackupGroups([a], { kind: 'full', includeMeta: true, limits: { meta: 1 } }),
    /件数上限/,
  );

  // Trash annotations are not counted in the estimate when includeMeta is off.
  const annotatedTrash = payload('a', {
    trash: [{ ...trashRow(0, { owner: 'a', size: 10 }), alias: 'A'.repeat(200), memo: 'M'.repeat(4000) }],
  });
  const plainTrash = payload('a', { trash: [{ ...trashRow(0, { owner: 'a', size: 10 }) }] });
  assert.equal(
    estimatePartBytes('full', [annotatedTrash], 0, { includeTrash: true, includeMeta: false }),
    estimatePartBytes('full', [plainTrash], 0, { includeTrash: true, includeMeta: false }),
  );
  assert.ok(
    estimatePartBytes('full', [annotatedTrash], 0, { includeTrash: true, includeMeta: true }) >
      estimatePartBytes('full', [plainTrash], 0, { includeTrash: true, includeMeta: true }) + 4000,
  );

  const trashBytes = payload('a', { trash: [{ ...trashRow(0, { owner: 'a', size: 300 }) }] });
  const withTrash = estimatePartBytes('full', [trashBytes], 0, { includeTrash: true });
  const withoutTrash = estimatePartBytes('full', [{ ...trashBytes, trash: [] }], 0, { includeTrash: false });
  assert.ok(withTrash > withoutTrash + 250, `${withTrash} vs ${withoutTrash}`);
  const metaBytesEstimate = estimatePartBytes('full', [heavyMeta], 0, { includeMeta: true });
  const noMetaEstimate = estimatePartBytes('full', [{ ...heavyMeta, meta: [] }], 0, { includeMeta: false });
  assert.ok(metaBytesEstimate > noMetaEstimate + 500);
  // Light plans never count metadata or trash.
  assert.equal(
    estimatePartBytes('light', [heavyMeta, trashBytes], 0, { includeMeta: true, includeTrash: true }),
    estimatePartBytes('light', [{ ...heavyMeta, meta: [], trash: [] }, { ...trashBytes, meta: [], trash: [] }], 0),
  );
});

class FakeStorage {
  constructor({ failGet = false } = {}) {
    this.data = new Map();
    this.failGet = failGet;
  }
  get length() { return this.data.size; }
  key(i) { return [...this.data.keys()][i] ?? null; }
  getItem(key) {
    if (this.failGet) throw new DOMException('blocked', 'SecurityError');
    return this.data.has(key) ? this.data.get(key) : null;
  }
  setItem(key, value) {
    this.data.set(key, String(value));
    Object.defineProperty(this, key, { value: String(value), enumerable: true, configurable: true, writable: true });
  }
  removeItem(key) {
    this.data.delete(key);
    delete this[key];
  }
  clear() {
    for (const key of this.data.keys()) delete this[key];
    this.data.clear();
  }
}

function installStorage(storage) {
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
  return storage;
}

test('annotation snapshot captures only meta keys and restores exact state while leaving other keys alone', () => {
  const storage = installStorage(new FakeStorage());
  storage.setItem('byobu:asset-meta:v1:"w1":a', JSON.stringify({ alias: 'A', memo: '' }));
  storage.setItem('byobu:asset-meta:v1:"w2":b', JSON.stringify({ alias: '', memo: 'M' }));
  storage.setItem('unrelated', 'KEEP');
  const snapshot = meta.snapshotAssetMeta();
  assert.equal(snapshot.size, 2);
  meta.saveAssetMeta('w1', 'a', { alias: 'CHANGED', memo: 'NEW' });
  meta.saveAssetMeta('w3', 'c', { alias: 'EXTRA', memo: '' });
  assert.equal(storage.getItem('byobu:asset-meta:v1:"w3":c') !== null, true);
  meta.restoreAssetMetaSnapshot(snapshot);
  assert.equal(storage.getItem('byobu:asset-meta:v1:"w1":a'), JSON.stringify({ alias: 'A', memo: '' }));
  assert.equal(storage.getItem('byobu:asset-meta:v1:"w2":b'), JSON.stringify({ alias: '', memo: 'M' }));
  assert.equal(storage.getItem('byobu:asset-meta:v1:"w3":c'), null);
  assert.equal(storage.getItem('unrelated'), 'KEEP');
  assert.equal(meta.snapshotAssetMeta().size, 2);

  const failing = new FakeStorage({ failGet: true });
  failing.setItem('byobu:asset-meta:v1:"w1":a', '{}');
  installStorage(failing);
  assert.throws(() => meta.snapshotAssetMeta(), /読み取れ/);
});

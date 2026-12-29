import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  backupFileName,
  canReplaceAll,
  isCompleteManifest,
  planBackupGroups,
  uniqueWorkName,
  validateAudioRows,
  validateManifest,
} from '../src/core/backupModel.ts';

const work = (id, extra = {}) => ({
  id,
  name: 'W' + id,
  fileName: id + '.charx',
  importedAt: 1,
  assetCount: 0,
  card: { data: { name: 'W' + id } },
  ...extra,
});
const base = (extra = {}) => ({
  format: BACKUP_FORMAT,
  version: 1,
  exportedAt: new Date().toISOString(),
  kind: 'light',
  cartridges: [work('a')],
  assets: [],
  sessions: [],
  prefs: [],
  ...extra,
});
const payload = (id, extra = {}) => ({
  work: work(id),
  assets: [],
  sessions: [],
  audio: [],
  blobBytes: 0,
  audioBytes: 0,
  ...extra,
});

test('legacy v1 and v2 backups remain accepted, v1+audio and v2-light rejected', () => {
  validateManifest(base());
  assert.equal(isCompleteManifest(base()), true);
  const v1Full = { ...base(), kind: 'full', version: 1 };
  validateManifest(v1Full);
  assert.equal(isCompleteManifest(v1Full), true);
  const v2Full = { ...base(), kind: 'full', version: 2, audio: [] };
  validateManifest(v2Full);
  assert.equal(isCompleteManifest(v2Full), true);
  assert.throws(() => validateManifest({ ...base(), audio: [] }), /^Error: 対応していないバックアップ形式です。$/);
  assert.throws(() => validateManifest({ ...v2Full, audio: undefined }), /対応していないバックアップ形式です/);
  assert.throws(() => validateManifest({ ...base(), version: 2 }), /対応していないバックアップ形式です/);
});

test('v3 scopes distinguish complete single from selected and split parts', () => {
  const complete = { ...base(), version: 3, scope: 'complete', kind: 'full', audio: [] };
  validateManifest(complete);
  assert.equal(isCompleteManifest(complete), true);
  const selected = { ...base(), version: 3, scope: 'selected' };
  validateManifest(selected);
  assert.equal(isCompleteManifest(selected), false);
  const split = {
    ...base(), version: 3, scope: 'split', kind: 'full', audio: [],
    part: { index: 1, total: 2, groupId: 'g1' },
  };
  validateManifest(split);
  assert.equal(isCompleteManifest(split), false);
  for (const scope of [undefined, 'all', 1]) {
    assert.throws(() => validateManifest({ ...selected, scope }), /対応していないバックアップ形式です/);
  }
  for (const part of [
    undefined,
    { index: 0, total: 2, groupId: 'g' },
    { index: 1, total: 1, groupId: 'g' },
    { index: 3, total: 2, groupId: 'g' },
    { index: 1, total: 2, groupId: '' },
    { index: 1.5, total: 2, groupId: 'g' },
  ]) {
    assert.throws(() => validateManifest({ ...split, part }), /対応していないバックアップ形式です/);
  }
  assert.throws(() => validateManifest({ ...selected, kind: 'full' }), /対応していないバックアップ形式です/);
  assert.throws(() => validateManifest({ ...complete, kind: 'light', audio: [] }), /対応していないバックアップ形式です/);
});

test('manifest validation keeps existing work/asset/limit guards', () => {
  assert.throws(() => validateManifest(base({ cartridges: [] })), /作品を含まない/);
  assert.throws(() => validateManifest(base({ cartridges: [work('a'), work('a')] })), /重複|不足/);
  assert.throws(() => validateManifest(base({
    cartridges: [work('a', { assetCount: 2 })],
    assets: [{ cartridgeId: 'a', name: 'pic', mime: 'image/png' }],
  })), /素材数が一致/);
  const many = Array.from({ length: BACKUP_LIMITS.works + 1 }, (_, i) => work('w' + i));
  assert.throws(() => validateManifest(base({ cartridges: many })), /件数が上限/);
  const dupAssets = {
    ...base(),
    cartridges: [work('a', { assetCount: 2 })],
    assets: [
      { cartridgeId: 'a', name: 'pic', mime: 'image/png', path: 'assets/0' },
      { cartridgeId: 'a', name: 'pic', mime: 'image/png', path: 'assets/1' },
    ],
  };
  assert.throws(() => validateManifest({ ...dupAssets, kind: 'full', version: 2, audio: [] }), /重複|不正/);
  assert.throws(() => validateManifest(base({
    cartridges: [work('a', {
      card: { data: { name: 'A', extensions: { byobu: { cast: { a: {} }, lines: [{ speaker: 'a', text: 'x', audioParts: ['vo'] }] } } } },
    })],
  })), /同梱音声/);
});

test('audio row validation checks owners, duplicates, take/choice links and cache keys', () => {
  const manifest = { ...base(), version: 2, kind: 'full', audio: [] };
  const data = new TextEncoder().encode('x').buffer;
  const takeKey = 'take:' + JSON.stringify({ id: 't1', line: 0, voice: 'v', text: 'x', seconds: 1 });
  validateAudioRows(manifest, [
    { owner: 'a', key: takeKey, data },
    { owner: 'a', key: 'choice:0', data: new TextEncoder().encode('t1').buffer },
    { owner: 'a', key: 'note:t1', data: new TextEncoder().encode('memo').buffer },
    { owner: 'a', key: 'enabled', data: new ArrayBuffer(0) },
    { owner: 'a', key: JSON.stringify(['http://x', 'm', 'v', null, 'p', 'text']), data },
  ]);
  assert.throws(() => validateAudioRows(manifest, [{ owner: 'lost', key: 'enabled', data: new ArrayBuffer(0) }]), /所属/);
  assert.throws(() => validateAudioRows(manifest, [
    { owner: 'a', key: 'enabled', data: new ArrayBuffer(0) },
    { owner: 'a', key: 'enabled', data: new ArrayBuffer(0) },
  ]), /重複/);
  assert.throws(() => validateAudioRows(manifest, [{ owner: 'a', key: 'choice:0', data: new ArrayBuffer(0) }]), /重複または欠落/);
  assert.throws(() => validateAudioRows(manifest, [{ owner: 'a', key: '["only","five",1,2,3]', data }]), /キャッシュの形式/);
  assert.throws(() => validateAudioRows(manifest, [{ owner: 'a', key: takeKey, data: new ArrayBuffer(0) }]), /重複または欠落/);
});

test('group planning splits by work count without exceeding limits', () => {
  const items = Array.from({ length: 2500 }, (_, i) => payload('w' + i));
  const groups = planBackupGroups(items, { kind: 'full' });
  assert.deepEqual(groups.map(g => g.length), [1000, 1000, 500]);
  for (const group of groups) {
    assert.ok(group.length <= BACKUP_LIMITS.works);
    const manifest = {
      format: BACKUP_FORMAT, version: 3, exportedAt: 'x', kind: 'full', scope: 'split',
      part: { index: 1, total: groups.length, groupId: 'g' },
      cartridges: group.map(g => g.work), assets: [], sessions: [], prefs: [], audio: [],
    };
    validateManifest(manifest);
  }
});

test('group planning respects session, asset, audio and byte limits', () => {
  const session = (id, cartridgeId) => ({
    id, cartridgeId, title: 't', updatedAt: 1, fmIndex: 0, messages: [], scriptstate: {},
  });
  const sessionsA = Array.from({ length: 6000 }, (_, i) => session('s' + i, 'a'));
  const sessionsB = Array.from({ length: 6000 }, (_, i) => session('sb' + i, 'b'));
  const bySessions = planBackupGroups([
    payload('a', { sessions: sessionsA }),
    payload('b', { sessions: sessionsB }),
  ], { kind: 'full', limits: { sessions: 10000 } });
  assert.deepEqual(bySessions.map(g => g.length), [1, 1]);

  const asset = i => ({ cartridgeId: 'x', name: 'a' + i, mime: 'image/png', size: 10 });
  const byAssets = planBackupGroups([
    payload('a', { work: work('a', { assetCount: 2 }), assets: [asset(0), asset(1)], blobBytes: 20 }),
    payload('b', { work: work('b', { assetCount: 2 }), assets: [asset(2), asset(3)], blobBytes: 20 }),
    payload('c', { work: work('c', { assetCount: 1 }), assets: [asset(4)], blobBytes: 10 }),
  ], { kind: 'full', limits: { assets: 4, assetsAndAudio: 4 } });
  assert.deepEqual(byAssets.map(g => g.length), [2, 1]);

  const byBytes = planBackupGroups([
    payload('a', { blobBytes: 6000 }),
    payload('b', { blobBytes: 6000 }),
  ], { kind: 'full', limits: { bytes: 12000 } });
  assert.deepEqual(byBytes.map(g => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([payload('a', { blobBytes: 20000 })], { kind: 'full', limits: { bytes: 12000 } }),
    /\.byobu/,
  );

  const audioRows = (n) => Array.from({ length: n }, (_, i) => ({ key: 'note:n' + i, size: 1 }));
  const byAudio = planBackupGroups([
    payload('a', { audio: audioRows(5), audioBytes: 5, work: work('a') }),
    payload('b', { audio: audioRows(5), audioBytes: 5, work: work('b') }),
  ], { kind: 'full', limits: { audio: 8, assetsAndAudio: 8 } });
  assert.deepEqual(byAudio.map(g => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([payload('a', { work: work('a', { assetCount: 3 }), assets: [asset(0), asset(1), asset(2)] })], {
      kind: 'full', limits: { assets: 2 },
    }),
    /\.byobu/,
  );
});

test('replace-all is allowed only for complete single backups with every work selected', () => {
  const complete = { ...base(), cartridges: [work('a'), work('b')] };
  assert.equal(canReplaceAll(complete, ['a', 'b']).ok, true);
  assert.equal(canReplaceAll(complete, ['a']).ok, false);
  assert.match(canReplaceAll(complete, ['a']).reason, /すべての作品/);
  assert.equal(canReplaceAll(complete, ['a', 'a']).ok, false);
  assert.equal(canReplaceAll(complete, ['a', 'b', 'c']).ok, false);
  const selected = { ...complete, version: 3, scope: 'selected' };
  assert.equal(canReplaceAll(selected, ['a', 'b']).ok, false);
  assert.match(canReplaceAll(selected, ['a', 'b']).reason, /選択/);
  const split = {
    ...complete, version: 3, scope: 'split', kind: 'full', audio: [],
    part: { index: 1, total: 2, groupId: 'g' },
  };
  assert.equal(canReplaceAll(split, ['a', 'b']).ok, false);
  assert.match(canReplaceAll(split, ['a', 'b']).reason, /分割/);
});

test('new work names stay unique and backup file names describe scope and part', () => {
  assert.equal(uniqueWorkName('A', []), 'A');
  assert.equal(uniqueWorkName('A', ['A']), 'A（復元）');
  assert.equal(uniqueWorkName('A', ['A', 'A（復元）']), 'A（復元2）');
  assert.equal(uniqueWorkName('A', ['A', 'A（復元）', 'A（復元2）']), 'A（復元3）');
  assert.equal(backupFileName('full', { date: '2026-12-17', scope: 'complete' }), 'byobu-backup-full-2026-12-17.zip');
  assert.equal(backupFileName('light', { date: '2026-12-17', scope: 'selected' }), 'byobu-backup-light-selected-2026-12-17.json');
  assert.equal(backupFileName('full', { date: '2026-12-17', scope: 'split', index: 2, total: 3 }), 'byobu-backup-full-split-2026-12-17-2of3.zip');
});

test('unique work names can use a custom copy suffix while staying unique', () => {
  assert.equal(uniqueWorkName('A', ['A'], '制作コピー'), 'A（制作コピー）');
  assert.equal(uniqueWorkName('A', ['A', 'A（制作コピー）'], '制作コピー'), 'A（制作コピー2）');
  assert.equal(uniqueWorkName('A', ['A', 'A（制作コピー）', 'A（制作コピー2）'], '制作コピー'), 'A（制作コピー3）');
});

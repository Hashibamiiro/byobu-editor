import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  estimatePartBytes,
  planBackupGroups,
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

const baseFull = (extra = {}) => ({
  format: BACKUP_FORMAT,
  version: 3,
  exportedAt: '2026-12-18T00:00:00.000Z',
  kind: 'full',
  scope: 'complete',
  audio: [],
  cartridges: [work('a')],
  assets: [],
  sessions: [],
  prefs: [],
  ...extra,
});

const take = (id, line = 1, extra = {}) => ({
  id,
  line,
  voice: 'voice-a',
  text: 'take-' + id,
  seed: 1,
  seconds: 1.5,
  createdAt: 100,
  ...extra,
});
const takeKey = (row) => 'take:' + JSON.stringify(row);
const utf = (text) => new TextEncoder().encode(text).length;

const lineRow = (extra = {}) => ({
  id: 'lt1',
  owner: 'a',
  index: 1,
  created: 200,
  speaker: 'a',
  text: 'deleted line',
  line: {
    speaker: 'a',
    text: 'deleted line',
    lineId: 'l1',
    audioParts: ['embedded'],
  },
  lineId: 'l1',
  prevLineId: 'l0',
  nextLineId: 'l2',
  takeCount: 1,
  memoCount: 1,
  ...extra,
});

const audioRows = (extra = []) => {
  const t = take('t1', 1);
  return [
    { trashId: 'lt1', owner: 'a', key: takeKey(t), size: 4, path: 'lineTrashAudio/0' },
    { trashId: 'lt1', owner: 'a', key: 'choice:1', size: utf('t1'), path: 'lineTrashAudio/1' },
    { trashId: 'lt1', owner: 'a', key: 'note:t1', size: utf('memo'), path: 'lineTrashAudio/2' },
    ...extra,
  ];
};

const withLineTrash = (lineTrash = [lineRow()], lineTrashAudio = audioRows(), extra = {}) =>
  baseFull({ includeLineTrash: true, lineTrash, lineTrashAudio, ...extra });

test('includeLineTrash is optional v3 full only, independent of meta/trash, and legacy stays valid', () => {
  validateManifest(withLineTrash());
  // Explicit opt-in with no archived lines is valid and keeps both arrays.
  validateManifest(withLineTrash([], []));
  // Explicit false without arrays is accepted.
  validateManifest(baseFull({ includeLineTrash: false }));
  validateManifest(baseFull({ includeLineTrash: false, includeMeta: false, includeTrash: false }));
  validateManifest(baseFull({ kind: 'light', audio: undefined, includeLineTrash: false }));
  // Independent from includeTrash/includeMeta.
  const withTrashOnly = baseFull({
    includeLineTrash: true,
    lineTrash: [lineRow()],
    lineTrashAudio: audioRows(),
    includeTrash: true,
    trash: [{
      id: 'tr1', owner: 'a', name: 'old', created: 1, reason: 'delete',
      mime: 'image/png', size: 1, path: 'trash/0',
    }],
  });
  validateManifest(withTrashOnly);
  validateManifest(baseFull({ includeMeta: true, meta: [] }));

  // Legacy formats without the new fields remain accepted.
  const legacyLight = {
    format: BACKUP_FORMAT, version: 1, exportedAt: 'x', kind: 'light',
    cartridges: [work('a')], assets: [], sessions: [], prefs: [],
  };
  validateManifest(legacyLight);
  validateManifest({ ...legacyLight, version: 2, kind: 'full', audio: [] });
  const v3NoLineTrash = baseFull();
  validateManifest(v3NoLineTrash);

  const invalid = [
    // Non-v3 versions cannot carry the new fields.
    { ...legacyLight, version: 1, includeLineTrash: false },
    { ...legacyLight, version: 2, kind: 'full', audio: [], includeLineTrash: true, lineTrash: [], lineTrashAudio: [] },
    // Light backups cannot carry line trash (an explicit false flag has no payload).
    baseFull({ kind: 'light', audio: undefined, includeLineTrash: true, lineTrash: [], lineTrashAudio: [] }),
    baseFull({ kind: 'light', audio: undefined, includeLineTrash: true, lineTrash: [lineRow()], lineTrashAudio: audioRows() }),
    // Bad flag/value shapes.
    baseFull({ includeLineTrash: 'yes' }),
    baseFull({ includeLineTrash: 1 }),
    baseFull({ includeLineTrash: true, lineTrash: [] }),
    baseFull({ includeLineTrash: true, lineTrashAudio: [] }),
    baseFull({ includeLineTrash: true, lineTrash: {}, lineTrashAudio: [] }),
    baseFull({ includeLineTrash: true, lineTrash: [], lineTrashAudio: {} }),
    baseFull({ includeLineTrash: false, lineTrash: [] }),
    baseFull({ includeLineTrash: false, lineTrash: [], lineTrashAudio: [] }),
    baseFull({ lineTrash: [] }),
    baseFull({ lineTrashAudio: [] }),
    baseFull({ lineTrash: [], lineTrashAudio: [] }),
  ];
  for (const manifest of invalid) {
    assert.throws(
      () => validateManifest(manifest),
      /対応していないバックアップ形式です|バックアップの内容が壊れています/,
      JSON.stringify(manifest).slice(0, 200),
    );
  }
});

test('line trash metadata is bounded, referentially checked and rejects malformed lines', () => {
  const invalidRows = [
    [null],
    [lineRow({ id: '' })],
    [lineRow(), lineRow()],
    [lineRow({ owner: 'missing' })],
    [lineRow({ index: -1 })],
    [lineRow({ index: 1.5 })],
    [lineRow({ index: '1' })],
    [lineRow({ created: -1 })],
    [lineRow({ created: Infinity })],
    [lineRow({ created: 'x' })],
    [lineRow({ speaker: 1 })],
    [lineRow({ speaker: '' })],
    [lineRow({ text: 1 })],
    [lineRow({ takeCount: -1 })],
    [lineRow({ takeCount: 1.5 })],
    [lineRow({ takeCount: '1' })],
    [lineRow({ memoCount: -1 })],
    [lineRow({ memoCount: 2 })],
    [lineRow({ takeCount: 2 })],
    [lineRow({ line: null })],
    [lineRow({ line: [] })],
    [lineRow({ line: { speaker: 'b', text: 'deleted line', lineId: 'l1' } })],
    [lineRow({ line: { speaker: 'a', text: 'different', lineId: 'l1' } })],
    [lineRow({ line: { speaker: 'a', text: 'deleted line', lineId: 'l1', audioParts: [''] } })],
    [lineRow({ line: { speaker: 'a', text: 'deleted line', lineId: 'l1', audioParts: 'bad' } })],
    [lineRow({ line: { speaker: 'a', text: 'deleted line', lineId: 'other' } })],
    [lineRow({ line: { speaker: 'a', text: 'deleted line' } })],
    [lineRow({ lineId: '' })],
    [lineRow({ prevLineId: 1 })],
    [lineRow({ nextLineId: '' })],
    [lineRow({ lineId: 'different', line: { speaker: 'a', text: 'deleted line', lineId: 'l1' } })],
  ];
  for (const lineTrash of invalidRows) {
    const audio = lineTrash.length === 1 && lineTrash[0]?.id === 'lt1'
      ? audioRows()
      : audioRows();
    assert.throws(
      () => validateManifest(withLineTrash(lineTrash, audio)),
      /削除した行の情報が不正/,
      JSON.stringify(lineTrash).slice(0, 200),
    );
  }
  assert.throws(
    () => validateManifest(withLineTrash(Array.from({ length: BACKUP_LIMITS.lineTrash + 1 }, () => null), [])),
    /削除した行の件数が上限/,
  );
});

test('line trash audio rows reject bad references, keys, sizes and broken take/choice/memo links', () => {
  const t = take('t1', 1);
  const replaceRow = (index, changes) => {
    const rows = audioRows();
    rows[index] = { ...rows[index], ...changes };
    return rows;
  };
  const cases = [
    [...audioRows(), null],
    [audioRows()[0], { ...audioRows()[0], path: 'lineTrashAudio/9' }],
    audioRows().map((r, i) => (i === 1 ? { ...r, path: 'trash/1' } : r)),
    audioRows().map((r, i) => (i === 2 ? { ...r, trashId: 'missing' } : r)),
    audioRows().map((r, i) => (i === 2 ? { ...r, owner: 'missing' } : r)),
    replaceRow(0, { size: 0 }),
    replaceRow(0, { size: -1 }),
    replaceRow(0, { size: 1.5 }),
    replaceRow(0, { size: '4' }),
    replaceRow(0, { key: 'enabled' }),
    replaceRow(0, { key: '["http://x","m","v",null,"p","text"]' }),
    replaceRow(0, { key: 'take:{bad' }),
    replaceRow(0, { key: 'take:' + JSON.stringify(null) }),
    replaceRow(0, { key: 'take:' + JSON.stringify([]) }),
    replaceRow(0, { key: takeKey({ ...t, id: '' }) }),
    replaceRow(0, { key: takeKey({ ...t, id: 4 }) }),
    replaceRow(0, { key: takeKey({ ...t, line: 0 }) }),
    replaceRow(0, { key: takeKey({ ...t, voice: 1 }) }),
    replaceRow(0, { key: takeKey({ ...t, text: 1 }) }),
    replaceRow(0, { key: takeKey({ ...t, seconds: 0 }) }),
    replaceRow(0, { key: takeKey({ ...t, seconds: -1 }) }),
    replaceRow(0, { key: takeKey({ ...t, seed: -1 }) }),
    replaceRow(0, { key: takeKey({ ...t, seed: 1.5 }) }),
    replaceRow(0, { key: takeKey({ ...t, seed: '1' }) }),
    replaceRow(0, { key: takeKey({ ...t, createdAt: 'x' }) }),
    [
      ...audioRows(),
      {
        trashId: 'lt1', owner: 'a', key: takeKey(take('t1', 1, { text: 'other' })),
        size: 4, path: 'lineTrashAudio/3',
      },
    ],
    replaceRow(0, { key: 'choice:0' }),
    replaceRow(1, { key: 'choice:01' }),
    replaceRow(1, { key: 'choice:x' }),
    replaceRow(1, { size: 0 }),
    replaceRow(2, { key: 'note:t2' }),
    replaceRow(2, { key: 'note:' }),
    replaceRow(2, { size: 'utf' }),
  ];
  for (const rows of cases) {
    const lineTrash = [lineRow({ takeCount: rows.filter((r) => typeof r?.key === 'string' && r.key.startsWith('take:')).length || 1 })];
    assert.throws(
      () => validateManifest(withLineTrash(lineTrash, rows)),
      /削除した行の(音声)?情報が不正/,
      JSON.stringify(rows).slice(0, 240),
    );
  }

  // An empty memo is structurally valid just like the persisted audio row format.
  const emptyMemo = audioRows().map((r) => (r.key === 'note:t1' ? { ...r, size: 0 } : r));
  validateManifest(withLineTrash([lineRow()], emptyMemo));

  // A line with only memos and no takes has no choice row.
  const memoOnlyRows = [
    { trashId: 'lt1', owner: 'a', key: 'note:t1', size: 0, path: 'lineTrashAudio/0' },
  ];
  // note must still reference a take in the same archived line.
  assert.throws(
    () => validateManifest(withLineTrash([lineRow({ takeCount: 0, memoCount: 1 })], memoOnlyRows)),
    /削除した行の音声情報が不正/,
  );
});

test('line trash audio rejects malformed choices and count mismatches', () => {
  // Choice key must match the archived line index and the row needs a take.
  const wrongTakeLine = [
    { trashId: 'lt1', owner: 'a', key: takeKey(take('t1', 2)), size: 4, path: 'lineTrashAudio/0' },
    { trashId: 'lt1', owner: 'a', key: 'choice:1', size: utf('t1'), path: 'lineTrashAudio/1' },
  ];
  assert.throws(() => validateManifest(withLineTrash([lineRow()], wrongTakeLine)), /削除した行の音声情報が不正/);

  // takeCount/memoCount must match the archived rows exactly.
  const twoTakes = [
    { trashId: 'lt1', owner: 'a', key: takeKey(take('t1', 1)), size: 4, path: 'lineTrashAudio/0' },
    { trashId: 'lt1', owner: 'a', key: takeKey(take('t2', 1)), size: 4, path: 'lineTrashAudio/1' },
    { trashId: 'lt1', owner: 'a', key: 'choice:1', size: utf('t1'), path: 'lineTrashAudio/2' },
    { trashId: 'lt1', owner: 'a', key: 'note:t1', size: 0, path: 'lineTrashAudio/3' },
    { trashId: 'lt1', owner: 'a', key: 'note:t2', size: 4, path: 'lineTrashAudio/4' },
  ];
  validateManifest(withLineTrash([lineRow({ takeCount: 2, memoCount: 2 })], twoTakes));
  assert.throws(
    () => validateManifest(withLineTrash([lineRow({ takeCount: 1, memoCount: 2 })], twoTakes)),
    /削除した行の情報が不正/,
  );
  assert.throws(
    () => validateManifest(withLineTrash([lineRow({ takeCount: 2, memoCount: 1 })], twoTakes)),
    /削除した行の情報が不正/,
  );
});

test('line trash counts, shared entry budget and byte budget are enforced', () => {
  assert.throws(
    () => validateManifest(withLineTrash(
      Array.from({ length: BACKUP_LIMITS.lineTrash + 1 }, () => null),
      [],
    )),
    /削除した行の件数が上限/,
  );
  assert.throws(
    () => validateManifest(withLineTrash(
      [lineRow()],
      Array.from({ length: BACKUP_LIMITS.lineTrashAudio + 1 }, () => null),
    )),
    /削除した行の音声件数が上限/,
  );
  // Line trash audio entries share the existing assets+audio+trash ZIP entry budget.
  const audioFill = Array.from({ length: 25000 }, () => ({ owner: 'a', key: 'enabled', size: 0 }));
  const tooManyEntries = withLineTrash(
    [lineRow()],
    Array.from({ length: 5001 }, (_, i) => ({
      trashId: 'lt1', owner: 'a', key: 'note:t1', size: 0, path: `lineTrashAudio/${i}`,
    })),
    { audio: audioFill },
  );
  assert.throws(() => validateManifest(tooManyEntries), /件数が上限を超えています/);

  const bigBytes = BACKUP_LIMITS.bytes;
  const rows = [
    { trashId: 'lt1', owner: 'a', key: takeKey(take('t1', 1)), size: bigBytes, path: 'lineTrashAudio/0' },
    { trashId: 'lt1', owner: 'a', key: takeKey(take('t2', 1)), size: bigBytes, path: 'lineTrashAudio/1' },
  ];
  assert.throws(
    () => validateManifest(withLineTrash([lineRow({ takeCount: 2, memoCount: 0 })], rows)),
    /削除した行の音声容量が上限/,
  );
});

test('byte estimation and group planning include line trash only when full and opted in', () => {
  const payload = (id, extra = {}) => ({
    work: work(id),
    assets: [],
    sessions: [],
    audio: [],
    blobBytes: 0,
    audioBytes: 0,
    ...extra,
  });
  const lt = (id, audioCount = 1, size = 10, owner = 'a') => ({
    meta: lineRow({ id, owner }),
    audio: Array.from({ length: audioCount }, (_, i) => ({ key: 'note:t' + i, size })),
  });

  const plainA = payload('a', { work: work('a') });
  const withLtA = payload('a', { work: work('a'), lineTrash: [lt('lt1', 1, 300)], lineTrashBytes: 300 });
  const withLtB = payload('b', { work: work('b'), lineTrash: [lt('lt2', 2, 200, 'b')], lineTrashBytes: 400 });

  // Default/off never counts line trash, even when present in the payload.
  assert.equal(
    estimatePartBytes('full', [withLtA], 0, {}),
    estimatePartBytes('full', [plainA], 0, {}),
  );
  assert.equal(
    estimatePartBytes('full', [withLtA], 0, { includeLineTrash: false }),
    estimatePartBytes('full', [plainA], 0, { includeLineTrash: false }),
  );
  // Independent from includeTrash/includeMeta.
  assert.equal(
    estimatePartBytes('full', [withLtA], 0, { includeLineTrash: true, includeTrash: false, includeMeta: false }),
    estimatePartBytes('full', [withLtA], 0, { includeLineTrash: true, includeTrash: false, includeMeta: false }),
  );
  assert.ok(
    estimatePartBytes('full', [withLtA], 0, { includeLineTrash: true }) >
      estimatePartBytes('full', [withLtA], 0, { includeLineTrash: false }) + 250,
  );
  // Light always excludes line trash.
  assert.equal(
    estimatePartBytes('light', [withLtA, withLtB], 0, { includeLineTrash: true }),
    estimatePartBytes('light', [plainA, payload('b', { work: work('b') })], 0),
  );

  // Planning counts archived lines and audio rows toward limits.
  const byLines = planBackupGroups(
    [withLtA, withLtB],
    { kind: 'full', includeLineTrash: true, limits: { lineTrash: 1, lineTrashAudio: 10 } },
  );
  assert.deepEqual(byLines.map((g) => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([withLtA], { kind: 'full', includeLineTrash: true, limits: { lineTrash: 0 } }),
    /件数上限.*\.byobu|\.byobu.*件数上限/,
  );
  const byAudio = planBackupGroups(
    [withLtA, withLtB],
    { kind: 'full', includeLineTrash: true, limits: { lineTrashAudio: 2, assetsAndAudio: 2 } },
  );
  assert.deepEqual(byAudio.map((g) => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups([withLtB], { kind: 'full', includeLineTrash: true, limits: { lineTrashAudio: 1 } }),
    /\.byobu/,
  );

  // Planning ignores line trash unless explicitly opted in, including limits.
  const notOpted = planBackupGroups(
    [withLtA, withLtB],
    { kind: 'full', includeTrash: true, limits: { lineTrash: 0, lineTrashAudio: 0 } },
  );
  assert.deepEqual(notOpted.map((g) => g.length), [2]);

  // Byte estimates force a split and reject a too-large single work.
  const bigA = payload('a', {
    work: work('a'), lineTrash: [lt('lt-a', 1, 60000)], lineTrashBytes: 60000,
  });
  const bigB = payload('b', {
    work: work('b'), lineTrash: [lt('lt-b', 1, 60000, 'b')], lineTrashBytes: 60000,
  });
  const byBytes = planBackupGroups(
    [bigA, bigB],
    { kind: 'full', includeLineTrash: true, limits: { bytes: 100000 } },
  );
  assert.deepEqual(byBytes.map((g) => g.length), [1, 1]);
  assert.throws(
    () => planBackupGroups(
      [payload('a', { work: work('a'), lineTrash: [lt('lt-a', 1, 200000)], lineTrashBytes: 200000 })],
      { kind: 'full', includeLineTrash: true, limits: { bytes: 12000 } },
    ),
    /\.byobu/,
  );
});

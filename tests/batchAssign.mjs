import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH_LIMITS,
  logicalBaseName,
  batchKindForFile,
  assignBatchFiles,
  findDuplicateTargets,
  validateBatchRows,
  batchSelectionError,
  batchAudioDurationError,
} from '../src/core/batchAssign.ts';

const assets = [
  {name: 'evening', mime: 'image/webp'},
  {name: 'entrance', mime: 'image/webp'},
  {name: 'clocktower', mime: 'image/jpeg'},
  {name: 'A_Gentle_Relay', mime: 'audio/wav'},
  {name: '二つの音', mime: 'audio/wav'},
  {name: '重い扉', mime: 'audio/wav'},
];

test('logical basename strips folder and final extension only', () => {
  assert.equal(logicalBaseName('evening.png'), 'evening');
  assert.equal(logicalBaseName('E:\\fixtures\\二つの音.wav'), '二つの音');
  assert.equal(logicalBaseName('/tmp/a.b/foo.bar.jpeg'), 'foo.bar');
  assert.equal(logicalBaseName('evening'), 'evening');
  assert.equal(logicalBaseName('  entrance .PNG '), 'entrance');
});

test('file kind is derived from the compatible extension table', () => {
  assert.equal(batchKindForFile('evening.png'), 'image');
  assert.equal(batchKindForFile('x.JPG'), 'image');
  assert.equal(batchKindForFile('x.jpeg'), 'image');
  assert.equal(batchKindForFile('x.webp'), 'image');
  for (const ext of ['wav', 'mp3', 'ogg', 'm4a', 'flac', 'opus', 'aac']) {
    assert.equal(batchKindForFile(`sound.${ext}`), 'audio', ext);
  }
  assert.equal(batchKindForFile('notes.txt'), '');
  assert.equal(batchKindForFile('evening'), '');
  assert.equal(batchKindForFile('.png'), '');
});

test('exact basename with compatible type auto-maps; never by similarity', () => {
  const rows = assignBatchFiles([
    {fileName: 'evening.png'},
    {fileName: '二つの音.wav'},
    {fileName: 'Evening.png'},
    {fileName: '重い扉2.wav'},
    {fileName: 'evening.wav'},
  ], assets);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].target, 'evening');
  assert.equal(rows[0].auto, true);
  assert.deepEqual(rows[0].suggestions, []);
  assert.equal(rows[1].target, '二つの音');
  assert.equal(rows[1].auto, true);
  // Similar names are suggested for manual selection only.
  assert.equal(rows[2].target, '');
  assert.equal(rows[2].auto, false);
  assert.ok(rows[2].suggestions.includes('evening'));
  assert.equal(rows[3].target, '');
  assert.ok(rows[3].suggestions.includes('重い扉'));
  // Same basename but wrong kind is not mapped or suggested across kinds.
  assert.equal(rows[4].target, '');
  assert.deepEqual(rows[4].suggestions, []);
  assert.equal(rows[4].kind, 'audio');
});

test('duplicate targets are reported and block validation', () => {
  const rows = assignBatchFiles([
    {fileName: 'evening.png'},
    {fileName: 'sub/evening.png'},
    {fileName: 'entrance.png'},
  ], assets);
  assert.equal(rows[0].target, 'evening');
  assert.equal(rows[1].target, 'evening');
  const dup = findDuplicateTargets(rows);
  assert.deepEqual([...dup].sort(), ['evening']);
  const check = validateBatchRows(rows, assets, {preparedByKey: new Map()});
  assert.equal(check.ok, false);
  assert.ok(check.errors.some(e => e.includes('重複') || e.includes('同じ素材')));
});

test('manual target changes can resolve duplicates and mismatched targets are rejected', () => {
  const rows = assignBatchFiles([
    {fileName: 'evening.png'},
    {fileName: 'sub/evening.png'},
  ], assets);
  rows[1].target = 'entrance';
  assert.equal(findDuplicateTargets(rows).size, 0);
  rows[0].target = '二つの音'; // audio asset for an image file
  const check = validateBatchRows(rows, assets, {preparedByKey: new Map()});
  assert.equal(check.ok, false);
  assert.ok(check.errors.some(e => e.includes('種類')));
});

test('rows with missing target, unsupported kind, preparation errors or trim errors block validation', () => {
  const rows = assignBatchFiles([
    {fileName: 'Evening.png'},
    {fileName: 'notes.txt'},
    {fileName: '重い扉.wav'},
  ], assets);
  const preparedByKey = new Map([
    ['重い扉.wav', {error: 'この素材を使用する音響の使用範囲（0〜4500ms）より短いため置き換えできません。'}],
  ]);
  const check = validateBatchRows(rows, assets, {preparedByKey});
  assert.equal(check.ok, false);
  const text = check.errors.join('\n');
  assert.ok(text.includes('notes.txt'));
  assert.ok(text.includes('置き換え先'));
  assert.ok(text.includes('4500'));
  // Removing the invalid rows makes the remaining valid set pass.
  const okRow = assignBatchFiles([{fileName: 'evening.png'}], assets);
  assert.deepEqual(validateBatchRows(okRow, assets, {preparedByKey: new Map()}).errors, []);
  assert.equal(validateBatchRows(okRow, assets, {preparedByKey: new Map()}).ok, true);
});

test('batch selection limits keep memory bounded', () => {
  assert.ok(batchSelectionError([]).includes('選択'));
  const many = Array.from({length: BATCH_LIMITS.maxFiles + 1}, (_, i) => ({size: 10}));
  assert.ok(batchSelectionError(many).includes(String(BATCH_LIMITS.maxFiles)));
  assert.ok(batchSelectionError([{size: 0}]).includes('空'));
  assert.ok(batchSelectionError([{size: BATCH_LIMITS.maxTotalBytes + 1}]).includes('MB'));
  const ok = Array.from({length: BATCH_LIMITS.maxFiles}, () => ({size: 100}));
  assert.equal(batchSelectionError(ok), '');
});

test('prepared audio duration budget blocks unbounded decoded buffers', () => {
  assert.equal(typeof batchAudioDurationError, 'function');
  assert.equal(BATCH_LIMITS.maxAudioMs, 10 * 60 * 1000);
  assert.equal(batchAudioDurationError(0), '');
  assert.equal(batchAudioDurationError(BATCH_LIMITS.maxAudioMs), '');
  const over = batchAudioDurationError(BATCH_LIMITS.maxAudioMs + 1);
  assert.ok(over.includes('10分') && over.includes('分けて'));
  assert.equal(batchAudioDurationError(NaN), '');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignFolderFiles,
  filterFolderBatchFiles,
  findDuplicateTargets,
  validateBatchRows,
} from '../src/core/batchAssign.ts';

const assets = [
  {name: 'evening', mime: 'image/webp'},
  {name: 'entrance', mime: 'image/webp'},
  {name: 'clocktower', mime: 'image/jpeg'},
  {name: 'ametista_standing_normal', mime: 'image/webp'},
  {name: 'A_Gentle_Relay', mime: 'audio/wav'},
  {name: '二つの音', mime: 'audio/wav'},
  {name: '重い扉', mime: 'audio/wav'},
];
test('folder mode explicitly selects which name wins or disables assignment',()=>{
 const files=[{fileName:'evening.png',relativePath:'sky/evening.png'}];
 const both=[...assets,{name:'sky_evening',mime:'image/png'}];
 for(const [mode,expected] of [['base','evening'],['parent','sky_evening'],['manual','']])assert.equal(assignFolderFiles(files,both,mode)[0].target,expected);
});

test('folder filter ignores hidden files, hidden/metadata folders and unsupported types', () => {
  const input = [
    {fileName: '.DS_Store', relativePath: 'pack281/.DS_Store'},
    {fileName: 'evening.png', relativePath: 'pack281/.hidden/evening.png'},
    {fileName: '._evening.png', relativePath: 'pack281/._evening.png'},
    {fileName: 'evening.png', relativePath: 'pack281/__MACOSX/pack281/evening.png'},
    {fileName: 'notes.txt', relativePath: 'pack281/notes.txt'},
    {fileName: 'Thumbs.db', relativePath: 'pack281/Thumbs.db'},
    {fileName: 'evening.png', relativePath: 'pack281/evening.png'},
    {fileName: 'Gentle_Relay.wav', relativePath: 'pack281/A/Gentle_Relay.wav'},
  ];
  const result = filterFolderBatchFiles(input);
  assert.deepEqual(result.files.map(f => f.fileName), ['evening.png', 'Gentle_Relay.wav']);
  assert.equal(result.ignoredHidden, 4);
  assert.equal(result.ignoredUnsupported, 2);
  // Kept entries are the original objects so callers can keep their File handles.
  assert.equal(result.files[0], input[6]);
  assert.equal(filterFolderBatchFiles([]).files.length, 0);
});

test('basename and immediate parent + "_" + basename auto-map uniquely by compatible kind', () => {
  const rows = assignFolderFiles([
    {fileName: 'evening.png', relativePath: 'pack281/evening.png'},
    {fileName: 'standing_normal.png', relativePath: 'pack281/ametista/standing_normal.png'},
    {fileName: 'Gentle_Relay.wav', relativePath: 'pack281/A/Gentle_Relay.wav'},
  ], assets);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].target, 'evening');
  assert.equal(rows[0].auto, true);
  assert.equal(rows[0].mapping, 'base');
  assert.equal(rows[0].base, 'evening');
  assert.deepEqual(rows[0].candidates, ['evening']);

  assert.equal(rows[1].target, 'ametista_standing_normal');
  assert.equal(rows[1].auto, true);
  assert.equal(rows[1].mapping, 'parent');
  assert.equal(rows[1].base, 'standing_normal');
  assert.deepEqual(rows[1].candidates, ['ametista_standing_normal']);

  assert.equal(rows[2].target, 'A_Gentle_Relay');
  assert.equal(rows[2].auto, true);
  assert.equal(rows[2].mapping, 'parent');
  assert.equal(rows[2].base, 'Gentle_Relay');
  assert.equal(rows[2].kind, 'audio');
  assert.equal(validateBatchRows(rows, assets, {preparedByKey: new Map()}).ok, true);
});

test('only the immediate parent is used and no relative path leaks into rows', () => {
  const deep = assignFolderFiles([
    {fileName: 'standing_normal.png', relativePath: 'pack281/other/ametista/standing_normal.png'},
  ], assets);
  assert.equal(deep[0].target, 'ametista_standing_normal');
  assert.equal(deep[0].mapping, 'parent');
  assert.equal(deep[0].fileName, 'standing_normal.png');

  const wrongParent = assignFolderFiles([
    {fileName: 'standing_normal.png', relativePath: 'pack281/ametista_standing_normal/sub/standing_normal.png'},
  ], assets);
  assert.equal(wrongParent[0].target, '');
  assert.equal(wrongParent[0].auto, false);
  assert.equal(wrongParent[0].mapping, '');
  assert.deepEqual(wrongParent[0].candidates, []);

  const rows = assignFolderFiles([
    {fileName: 'Gentle_Relay.wav', relativePath: 'secret-root/private-dir/A/Gentle_Relay.wav'},
  ], assets);
  const dump = JSON.stringify(rows);
  assert.equal(rows[0].fileName, 'Gentle_Relay.wav');
  assert.equal(rows[0].key, 'Gentle_Relay.wav');
  for (const leak of ['secret-root', 'private-dir', 'A/Gentle_Relay', 'A\\\\Gentle_Relay']) {
    assert.ok(!dump.includes(leak), `row output leaked path fragment: ${leak}`);
  }
});

test('ambiguous candidates are never auto-selected but can be assigned manually', () => {
  const ambAssets = [...assets, {name: 'night_evening', mime: 'image/png'}];
  const rows = assignFolderFiles([
    {fileName: 'evening.png', relativePath: 'pack281/night/evening.png'},
  ], ambAssets);
  assert.equal(rows[0].target, '');
  assert.equal(rows[0].auto, false);
  assert.equal(rows[0].mapping, '');
  assert.deepEqual(rows[0].candidates, ['evening', 'night_evening']);
  assert.deepEqual(rows[0].suggestions, []);
  assert.equal(rows[0].error, '');
  const check = validateBatchRows(rows, ambAssets, {preparedByKey: new Map()});
  assert.equal(check.ok, false);
  assert.ok(check.errors.some(e => e.includes('置き換え先')));

  rows[0].target = 'night_evening';
  assert.equal(validateBatchRows(rows, ambAssets, {preparedByKey: new Map()}).ok, true);
});

test('parent candidate of the wrong kind is ignored, not suggested', () => {
  const rows = assignFolderFiles([
    {fileName: 'evening.wav', relativePath: 'pack281/night/evening.wav'},
  ], [...assets, {name: 'night_evening', mime: 'image/png'}]);
  assert.equal(rows[0].kind, 'audio');
  assert.equal(rows[0].target, '');
  assert.equal(rows[0].auto, false);
  assert.deepEqual(rows[0].candidates, []);
  assert.ok(!rows[0].suggestions.includes('night_evening'));
});

test('duplicate automatic targets are demoted to manual instead of auto-assigning twice', () => {
  const rows = assignFolderFiles([
    {fileName: 'evening.png', relativePath: 'pack281/evening.png'},
    {fileName: 'evening.png', relativePath: 'pack281/sub/evening.png'},
  ], assets);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.target, '');
    assert.equal(row.auto, false);
    assert.equal(row.mapping, '');
    assert.deepEqual(row.candidates, ['evening']);
    assert.deepEqual(row.suggestions, []);
  }
  assert.equal(rows[0].key, 'evening.png');
  assert.equal(rows[1].key, 'evening.png#1');
  assert.equal(findDuplicateTargets(rows).size, 0);
  assert.equal(validateBatchRows(rows, assets, {preparedByKey: new Map()}).ok, false);

  rows[0].target = 'evening';
  rows[1].target = 'clocktower';
  const check = validateBatchRows(rows, assets, {preparedByKey: new Map()});
  assert.equal(check.ok, true);
  assert.deepEqual(check.errors, []);
});

test('a manual pick is required when nothing matches exactly; similar names stay suggestions only', () => {
  const rows = assignFolderFiles([
    {fileName: 'Evening.png', relativePath: 'pack281/Evening.png'},
    {fileName: 'notes.txt', relativePath: 'pack281/notes.txt'},
  ], assets);
  assert.equal(rows[0].target, '');
  assert.equal(rows[0].auto, false);
  assert.ok(rows[0].suggestions.includes('evening'));
  assert.equal(rows[1].kind, '');
  assert.equal(rows[1].error, '対応していないファイル形式です。');
  const check = validateBatchRows(rows, assets, {preparedByKey: new Map()});
  assert.equal(check.ok, false);
  assert.ok(check.errors.join('\n').includes('対応していない'));
  assert.ok(check.errors.join('\n').includes('置き換え先'));
});

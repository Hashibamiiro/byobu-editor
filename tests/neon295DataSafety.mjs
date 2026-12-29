import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateChronology, planCastCue } from '../src/core/castCue.ts';
import { planStructure, moveImpact } from '../src/core/structurePlan.ts';
import { movePreview } from '../src/components/LeftPane/moveModel.ts';
import {
  TAKE_DRAFT_CONSENT_PREFIX,
  hasTakeDraftConsent,
  setTakeDraftConsent,
  clearAllTakeDraftConsent,
  pruneTakeDraftConsent,
} from '../src/core/takeDraft.ts';
import { formatLazyError } from '../src/core/lazyLoad.ts';
import { planLineTrashRestore } from '../src/core/lineTrash.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const actor = (name, slot) => ({
  name,
  slot,
  voice: `v${slot}`,
  expressions: { normal: `${name}_normal`, happy: `${name}_happy` },
});

function bellLikeScript() {
  return {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: 'vn' },
      rubi: actor('ルビー', 1),
      ametista: actor('アメティスタ', 2),
      onyx: actor('オニキス', 5),
      cuilu: actor('ツイリュ', 5),
    },
    initialCast: ['rubi', 'ametista'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: '導入' },
      { lineId: 'l1', speaker: 'rubi', text: '一行目' },
      { lineId: 'l2', speaker: 'onyx', text: 'オニキス登場', enter: ['onyx'] },
      { lineId: 'l3', speaker: 'cuilu', text: 'ツイリュ交代', replace: { onyx: 'cuilu' } },
      { lineId: 'l4', speaker: 'cuilu', text: '最後の行' },
    ],
  };
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    keys() {
      return Array.from(map.keys());
    },
  };
}

test('validateChronology and planCastCue report Japanese display names instead of raw IDs', () => {
  const script = bellLikeScript();
  assert.doesNotThrow(() => validateChronology(script));

  // Replace source offstage -> display name オニキス, not raw onyx
  assert.throws(
    () => planCastCue(script, 0, 'start', { replace: { onyx: 'cuilu' } }),
    (err) => {
      assert.match(err.message, /オニキス/);
      assert.ok(!err.message.includes('onyx'), `should not leak raw id: ${err.message}`);
      return true;
    },
  );

  // Duplicate enter -> display name ルビー, not raw rubi
  assert.throws(
    () => planCastCue(script, 0, 'start', { enter: ['rubi'] }),
    (err) => {
      assert.match(err.message, /ルビー/);
      assert.ok(!err.message.includes('rubi'), `should not leak raw id: ${err.message}`);
      return true;
    },
  );

  // Slot collision -> display names オニキス and ツイリュ
  assert.throws(
    () => planCastCue(script, 2, 'end', { enter: ['cuilu'] }),
    (err) => {
      assert.match(err.message, /オニキス/);
      assert.match(err.message, /ツイリュ/);
      assert.ok(!err.message.includes('onyx') && !err.message.includes('cuilu'), `should not leak raw id: ${err.message}`);
      return true;
    },
  );

  // Exit offstage -> display name ツイリュ
  assert.throws(
    () => planCastCue(script, 0, 'start', { exit: ['cuilu'] }),
    (err) => {
      assert.match(err.message, /ツイリュ/);
      assert.ok(!err.message.includes('cuilu'), `should not leak raw id: ${err.message}`);
      return true;
    },
  );

  // Falls back to raw ID when name is absent
  const unnamed = bellLikeScript();
  unnamed.cast.onyx.name = '';
  assert.throws(
    () => planCastCue(unnamed, 0, 'start', { replace: { onyx: 'cuilu' } }),
    /onyx/,
  );
});

test('structure move rejects chronology-breaking moves in planStructure, moveImpact, and movePreview', () => {
  const script = bellLikeScript();
  const before = structuredClone(script);

  // Moving line 3 (replace onyx -> cuilu) before line 2 (enter onyx) breaks chronology
  assert.throws(
    () => planStructure(script, 3, { kind: 'move', to: 1 }),
    (err) => {
      assert.match(err.message, /交代元/);
      assert.match(err.message, /オニキス/);
      assert.ok(!err.message.includes('onyx'), err.message);
      return true;
    },
  );
  assert.throws(
    () => moveImpact(script, 3, 1),
    /交代元.*オニキス/,
  );
  const preview = movePreview(script, 3, { target: 1, position: 'before' });
  assert.equal(preview.valid, false);
  assert.equal(preview.next, null);
  assert.match(preview.error, /交代元.*オニキス/);
  assert.deepEqual(script, before, 'failed move must not mutate script');

  // Moving line 2 (enter onyx) after line 3 (replace onyx -> cuilu) also breaks chronology
  assert.throws(
    () => planStructure(script, 2, { kind: 'move', to: 4 }),
    /交代元.*オニキス/,
  );
  const preview2 = movePreview(script, 2, { target: 4, position: 'after' });
  assert.equal(preview2.valid, false);
  assert.match(preview2.error, /交代元.*オニキス/);

  // Moving line 3 (replace onyx -> cuilu) to line 4 (still after enter onyx) succeeds
  const validMoved = planStructure(script, 3, { kind: 'move', to: 4 });
  assert.equal(validMoved.lines[4].lineId, 'l3');
  const validPreview = movePreview(script, 3, { target: 4, position: 'after' });
  assert.equal(validPreview.valid, true);
  assert.equal(validPreview.error, '');
});

test('clearAllTakeDraftConsent and pruneTakeDraftConsent clean up consent keys safely', () => {
  const storage = makeMemoryStorage({
    [`${TAKE_DRAFT_CONSENT_PREFIX}work-a`]: '1',
    [`${TAKE_DRAFT_CONSENT_PREFIX}work-b`]: '1',
    [`${TAKE_DRAFT_CONSENT_PREFIX}work-c`]: '1',
    'byobu.layout': '{"mode":"auto"}',
    unrelated: 'keep',
  });

  assert.equal(hasTakeDraftConsent('work-a', storage), true);
  assert.equal(hasTakeDraftConsent('work-b', storage), true);

  pruneTakeDraftConsent(new Set(['work-b']), storage);
  assert.equal(hasTakeDraftConsent('work-a', storage), false);
  assert.equal(hasTakeDraftConsent('work-b', storage), true);
  assert.equal(hasTakeDraftConsent('work-c', storage), false);
  assert.equal(storage.getItem('byobu.layout'), '{"mode":"auto"}');
  assert.equal(storage.getItem('unrelated'), 'keep');

  setTakeDraftConsent('work-d', true, storage);
  assert.equal(hasTakeDraftConsent('work-d', storage), true);

  clearAllTakeDraftConsent(storage);
  assert.equal(hasTakeDraftConsent('work-b', storage), false);
  assert.equal(hasTakeDraftConsent('work-d', storage), false);
  assert.deepEqual(storage.keys().sort(), ['byobu.layout', 'unrelated']);

  // Null storage and throwing storage are handled safely
  assert.doesNotThrow(() => clearAllTakeDraftConsent(null));
  assert.doesNotThrow(() => pruneTakeDraftConsent(new Set(), null));
  const throwingStorage = {
    length: 1,
    key: () => `${TAKE_DRAFT_CONSENT_PREFIX}work-x`,
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.doesNotThrow(() => clearAllTakeDraftConsent(throwingStorage));
  assert.doesNotThrow(() => pruneTakeDraftConsent(new Set(), throwingStorage));
});

test('formatLazyError converts English chunk/network errors to Japanese and preserves Japanese errors', () => {
  const chunkErr = new TypeError('Failed to fetch dynamically imported module: https://example.com/assets/backup-abc.js');
  const msgDefault = formatLazyError(chunkErr);
  assert.match(msgDefault, /機能の読み込みに失敗しました/);
  assert.match(msgDefault, /通信状況|再読み込み/);
  assert.ok(!msgDefault.includes('Failed to fetch'), msgDefault);

  const msgNamed = formatLazyError(new Error('Loading chunk 42 failed'), 'バックアップ機能');
  assert.match(msgNamed, /バックアップ機能の読み込みに失敗しました/);
  assert.ok(!msgNamed.includes('Loading chunk'), msgNamed);

  const nonErr = formatLazyError('NetworkError');
  assert.match(nonErr, /機能の読み込みに失敗しました/);

  const jpErr = new Error('バックアップの形式が正しくありません。');
  assert.equal(formatLazyError(jpErr, 'バックアップ機能'), 'バックアップの形式が正しくありません。');
});

test('planLineTrashRestore rejects forged out-of-range record.index and accepts valid bounds', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', slot: 0, voice: 'vn' },
      rubi: actor('ルビー', 1),
    },
    initialCast: ['rubi'],
    lines: [
      { lineId: 'l0', speaker: 'narrator', text: 'zero' },
      { lineId: 'l1', speaker: 'rubi', text: 'one' },
      { lineId: 'l2', speaker: 'rubi', text: 'two' },
    ],
  };
  const makeRecord = (index) => ({
    index,
    lineId: 'archived-1',
    line: { lineId: 'archived-1', speaker: 'rubi', text: 'restored' },
  });

  // Forged out-of-range indices (> MAX_ARCHIVED_LINE_INDEX, negative, non-integer) are rejected
  assert.throws(() => planLineTrashRestore('w1', makeRecord(100001), [], script, 0, []), /行のごみ箱の情報が不正/);
  assert.throws(() => planLineTrashRestore('w1', makeRecord(-1), [], script, 0, []), /行のごみ箱の情報が不正/);
  assert.throws(() => planLineTrashRestore('w1', makeRecord(1.5), [], script, 0, []), /行のごみ箱の情報が不正/);

  // Consecutive deletion from the end (record.index > current count) is valid as long as slot is in 0..count
  const restoredConsecutive = planLineTrashRestore('w1', makeRecord(4), [], script, 3, []);
  assert.equal(restoredConsecutive.script.lines.length, 4);

  // Boundary index === script.lines.length (when last line was deleted) is valid
  const restored = planLineTrashRestore('w1', makeRecord(3), [], script, 3, []);
  assert.equal(restored.script.lines.length, 4);
  assert.equal(restored.script.lines[3].text, 'restored');
});

test('store, backup, and ByobuEmpty wire consent cleanup, lazy-load guards, chronology check, and scoped invalidation', () => {
  const storeSrc = read('src/store/useViewerStore.ts');
  const backupSrc = read('src/core/backup.ts');
  const emptySrc = read('src/components/ByobuEmpty.tsx');

  // deleteAll guards loadBackupModule.load() before invalidating history or clearing scene
  const deleteAllStart = storeSrc.indexOf('deleteAll: async () => {');
  const deleteAllEnd = storeSrc.indexOf('closeCartridge:', deleteAllStart);
  assert.ok(deleteAllStart > 0 && deleteAllEnd > deleteAllStart);
  const deleteAllBlock = storeSrc.slice(deleteAllStart, deleteAllEnd);
  const loadIdx = deleteAllBlock.indexOf('loadBackupModule.load()');
  const invIdx = deleteAllBlock.indexOf('invalidateStructureHistory()');
  const clearIdx = deleteAllBlock.indexOf('get().clearScene()');
  assert.match(deleteAllBlock, /loadBackupModule\.load\(\)\.catch\(/, 'a failure of loadBackupModule.load() must be caught');
  assert.ok(invIdx > loadIdx, 'invalidateStructureHistory() must run after loadBackupModule.load()');
  assert.ok(clearIdx > loadIdx, 'clearScene() must run after loadBackupModule.load()');
  assert.match(deleteAllBlock, /formatLazyError/);
  assert.match(deleteAllBlock, /clearAllTakeDraftConsent\(\)/);

  // deleteCartridge clears consent for deleted work
  const deleteCartStart = storeSrc.indexOf('deleteCartridge: async');
  const deleteCartEnd = storeSrc.indexOf('exportAllData:', deleteCartStart);
  const deleteCartBlock = storeSrc.slice(deleteCartStart, deleteCartEnd);
  assert.match(deleteCartBlock, /setTakeDraftConsent\(id,\s*false\)/);

  // backup.ts prunes takeDraft consent on full-replace restore
  assert.match(backupSrc, /pruneTakeDraftConsent\(/);

  // updateTakeDraft uses scoped invalidateStructureHistoryFor(workId)
  const draftStart = storeSrc.indexOf('updateTakeDraft: async');
  const draftEnd = storeSrc.indexOf('changeScriptSpeaker:', draftStart);
  const draftBlock = storeSrc.slice(draftStart, draftEnd);
  assert.match(draftBlock, /invalidateStructureHistoryFor\(workId\)/);
  assert.doesNotMatch(draftBlock, /invalidateStructureHistory\(\)/);

  // invalidateStructureHistoryFor is exposed on store actions and as named export
  assert.match(storeSrc, /invalidateStructureHistoryFor:\s*\(workId:\s*string\)\s*=>\s*void/);
  assert.match(storeSrc, /export\s*\{[^}]*invalidateStructureHistoryFor[^}]*\}/);

  // importCharx and ByobuEmpty.save use formatLazyError
  const importStart = storeSrc.indexOf('importCharx: async');
  const importEnd = storeSrc.indexOf('selectCartridge:', importStart);
  assert.match(storeSrc.slice(importStart, importEnd), /formatLazyError/);
  assert.match(emptySrc, /formatLazyError\(/);
  assert.doesNotMatch(emptySrc, /setInfo\(String\(e\)\)/);

  // changeScriptStructure validates chronology on move
  const structStart = storeSrc.indexOf('changeScriptStructure: async');
  const structEnd = storeSrc.indexOf('undoScriptStructure:', structStart);
  assert.match(storeSrc.slice(structStart, structEnd), /validateChronology\(plannedScript\)/);
});

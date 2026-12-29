import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampRestoreSlot,
  isValidRestoreSlot,
  restoreSlotOptions,
  restoreSlotLabel,
  defaultRestoreSlot,
  trashItemTitle,
  trashItemCounts,
  trashRestoreNote,
  trashPurgeWarning,
  trashEmptyNote,
} from '../src/components/LeftPane/lineTrashModel.ts';

const item = (over = {}) => ({
  id: 't1', index: 3, speaker: 'onyx', text: '消した行', created: 1000,
  takeCount: 2, memoCount: 1, ...over,
});

test('restore slot defaults to suggestedIndex, falling back to the original index clamped to current lines', () => {
  assert.equal(defaultRestoreSlot(item({suggestedIndex: 2}), 14), 2);
  assert.equal(defaultRestoreSlot(item({suggestedIndex: 0}), 14), 0);
  assert.equal(defaultRestoreSlot(item(), 14), 3);
  assert.equal(defaultRestoreSlot(item({index: 20}), 14), 14);
  assert.equal(defaultRestoreSlot(item({index: 20, suggestedIndex: 99}), 14), 14);
  assert.equal(defaultRestoreSlot(item({index: -3}), 14), 0);
  assert.equal(defaultRestoreSlot(item(), 0), 0, 'empty script only allows slot 0');
});

test('restore slot validation accepts every insertion slot including end, rejects non-integers and out of range', () => {
  for (let slot = 0; slot <= 5; slot += 1) {
    assert.equal(isValidRestoreSlot(slot, 5), true);
    assert.equal(clampRestoreSlot(slot, 5), slot);
  }
  for (const bad of [-1, 6, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2', null, undefined]) {
    assert.equal(isValidRestoreSlot(bad, 5), false, String(bad));
  }
  assert.equal(clampRestoreSlot(99, 5), 5);
  assert.equal(clampRestoreSlot(-2, 5), 0);
  assert.equal(clampRestoreSlot(Number.NaN, 5), 0);
  assert.equal(clampRestoreSlot(2.7, 5), 2);
});

test('restore slot labels describe head, before-line and tail positions', () => {
  assert.match(restoreSlotLabel(0, 5), /先頭/);
  assert.match(restoreSlotLabel(0, 5), /1行目の前/);
  assert.match(restoreSlotLabel(2, 5), /3行目の前/);
  assert.match(restoreSlotLabel(5, 5), /末尾/);
  assert.match(restoreSlotLabel(6, 5), /末尾/, 'out of range is clamped when labelling');
  const options = restoreSlotOptions(3);
  assert.deepEqual(options.map(o => o.value), [0, 1, 2, 3]);
  assert.match(options[0].label, /先頭/);
  assert.match(options[1].label, /2行目の前/);
  assert.match(options[3].label, /末尾/);
  assert.equal(options.length, 4, 'lineCount + 1 insertion slots');
});

test('trash presentation helpers summarize speaker, counts and notes', () => {
  assert.match(trashItemTitle(item(), {onyx: {name: 'オニキス'}}), /オニキス/);
  assert.match(trashItemTitle(item()), /onyx/);
  assert.match(trashItemTitle(item()), /消した行/);
  assert.match(trashItemTitle(item({speaker: 'unknown'})), /unknown/);
  const counts = trashItemCounts(item());
  assert.match(counts, /テイク\s*2/);
  assert.match(counts, /メモ\s*1/);
  assert.match(trashItemCounts(item({takeCount: 0, memoCount: 0})), /テイク\s*0/);
  assert.match(trashRestoreNote(), /引き継/);
  assert.match(trashRestoreNote(), /一緒には戻りません/);
  assert.match(trashRestoreNote(), /テイク/);
  assert.match(trashRestoreNote(), /メモ/);
  assert.match(trashPurgeWarning(item({takeCount: 2, memoCount: 1})), /完全に削除/);
  assert.match(trashPurgeWarning(item({takeCount: 2, memoCount: 1})), /元に戻せません/);
  assert.match(trashPurgeWarning(item({takeCount: 2, memoCount: 1})), /テイク\s*2/);
  assert.match(trashEmptyNote(), /削除した行はありません/);
  assert.match(trashEmptyNote(), /ごみ箱/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as meta from '../src/core/assetMeta.ts';
import { checkSourceDuration } from '../src/core/assetTrashModel.ts';

class FakeStorage {
  constructor() {
    this.data = new Map();
  }
  get length() { return this.data.size; }
  key(i) { return [...this.data.keys()][i] ?? null; }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
  clear() { this.data.clear(); }
}

function install(storage = new FakeStorage()) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage, configurable: true, writable: true,
  });
  return storage;
}

const keyOf = (workId, name) => `byobu:asset-meta:v1:${JSON.stringify(workId)}:${name}`;

test('saveAssetMeta accepts exact limits and rejects oversize with named actionable errors without truncation', () => {
  const storage = install();
  meta.saveAssetMeta('w', 'door.wav', {alias: 'あ'.repeat(meta.ASSET_META_LIMITS.alias), memo: ''});
  assert.equal(meta.assetMeta('w', 'door.wav').alias.length, 200);
  meta.saveAssetMeta('w', 'door.wav', {alias: '', memo: 'め'.repeat(meta.ASSET_META_LIMITS.memo)});
  assert.equal(meta.assetMeta('w', 'door.wav').memo.length, 4000);

  const before = storage.getItem(keyOf('w', 'door.wav'));
  assert.throws(
    () => meta.saveAssetMeta('w', 'door.wav', {alias: 'あ'.repeat(201), memo: '短いメモ'}),
    (error) => {
      const message = String(error?.message ?? '');
      assert.match(message, /door\.wav/);
      assert.match(message, /表示名/);
      assert.match(message, /200/);
      assert.match(message, /201/);
      assert.match(message, /短く/);
      return true;
    },
  );
  assert.equal(storage.getItem(keyOf('w', 'door.wav')), before);
  assert.equal(meta.assetMeta('w', 'door.wav').alias.length, 0);
  assert.equal(meta.assetMeta('w', 'door.wav').memo.length, 4000);

  assert.throws(
    () => meta.saveAssetMeta('w', 'door.wav', {alias: '表示名', memo: 'め'.repeat(4001)}),
    (error) => {
      const message = String(error?.message ?? '');
      assert.match(message, /door\.wav/);
      assert.match(message, /メモ/);
      assert.match(message, /4000/);
      assert.match(message, /4001/);
      assert.match(message, /短く/);
      return true;
    },
  );
  assert.equal(storage.getItem(keyOf('w', 'door.wav')), before);
});

test('collectAssetMeta surfaces legacy oversize annotations with asset name and limit instead of truncating', () => {
  const storage = install();
  storage.setItem(keyOf('w', 'door.wav'), JSON.stringify({alias: 'あ'.repeat(201), memo: 'め'.repeat(4001)}));

  assert.throws(
    () => meta.collectAssetMeta('w', ['door.wav'], {aliases: true, memos: false}),
    (error) => {
      const message = String(error?.message ?? '');
      assert.match(message, /door\.wav/);
      assert.match(message, /表示名/);
      assert.match(message, /200/);
      assert.match(message, /201/);
      assert.match(message, /短く/);
      assert.doesNotMatch(message, /制作ファイル/);
      return true;
    },
  );
  assert.throws(
    () => meta.collectAssetMeta('w', ['door.wav'], {aliases: false, memos: true}),
    /door\.wav[\s\S]*メモ[\s\S]*4000/,
  );
  // Unselected fields are ignored, so a long legacy memo never blocks alias-only export.
  storage.setItem(keyOf('w', 'valid.wav'), JSON.stringify({alias: '有効な表示名', memo: 'め'.repeat(4001)}));
  assert.deepEqual(
    meta.collectAssetMeta('w', ['valid.wav'], {aliases: true, memos: false}),
    [{name: 'valid.wav', alias: '有効な表示名'}],
  );
  assert.deepEqual(meta.collectAssetMeta('w', ['valid.wav'], {aliases: false, memos: false}), []);
});

test('checkSourceDuration reports the controlling track range instead of mixing ranges across tracks', () => {
  const split = [{trimStartMs: 1500}, {trimEndMs: 1000}];
  const mixed = checkSourceDuration(900, split);
  assert.equal(mixed.ok, false);
  assert.match(mixed.error, /1000/);
  assert.doesNotMatch(mixed.error, /1500\s*[〜~-]\s*1000/);

  const paired = checkSourceDuration(1000, [{trimStartMs: 250, trimEndMs: 1200}]);
  assert.equal(paired.ok, false);
  assert.match(paired.error, /250〜1200ms/);

  const reversed = checkSourceDuration(900, [{trimStartMs: 1500, trimEndMs: 1000}]);
  assert.equal(reversed.ok, false);
  assert.doesNotMatch(reversed.error, /1500〜1000/);
  assert.match(reversed.error, /1000/);

  const startOnly = checkSourceDuration(1400, split);
  assert.equal(startOnly.ok, false);
  assert.match(startOnly.error, /使用開始（1500ms）/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import * as meta from '../src/core/assetMeta.ts';

class FakeStorage {
  constructor({failSetAt = 0, failGet = false, quota = false} = {}) {
    this.data = new Map();
    this.sets = 0;
    this.failSetAt = failSetAt;
    this.failGet = failGet;
    this.quota = quota;
  }
  get length() { return this.data.size; }
  key(i) { return [...this.data.keys()][i] ?? null; }
  getItem(key) {
    if (this.failGet) throw new DOMException('blocked', 'SecurityError');
    return this.data.has(key) ? this.data.get(key) : null;
  }
  setItem(key, value) {
    this.sets++;
    if (this.failSetAt && this.sets === this.failSetAt) {
      const error = this.quota
        ? new DOMException('quota exceeded', 'QuotaExceededError')
        : new Error('write failed');
      throw error;
    }
    this.data.set(key, String(value));
    Object.defineProperty(this, key, {value: String(value), enumerable: true, configurable: true, writable: true});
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

function install(storage = new FakeStorage()) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage, configurable: true, writable: true,
  });
  return storage;
}

test('existing annotation key format and lifecycle stay compatible', () => {
  const storage = install();
  meta.saveAssetMeta('work-1', 'pic.png', {alias: '夕景', memo: 'メモA'});
  assert.equal(storage.getItem('byobu:asset-meta:v1:"work-1":pic.png'), JSON.stringify({alias: '夕景', memo: 'メモA'}));
  assert.deepEqual(meta.assetMeta('work-1', 'pic.png'), {alias: '夕景', memo: 'メモA'});
  meta.saveAssetMeta('work-1', 'pic.png', {alias: '', memo: ''});
  assert.equal(storage.getItem('byobu:asset-meta:v1:"work-1":pic.png'), null);
  meta.saveAssetMeta('work-1', 'a', {alias: 'A', memo: ''});
  meta.saveAssetMeta('work-2', 'b', {alias: 'B', memo: ''});
  meta.pruneAssetMeta(['work-2']);
  assert.equal(meta.assetMeta('work-1', 'a').alias, '');
  assert.equal(meta.assetMeta('work-2', 'b').alias, 'B');
  meta.clearAssetMeta('work-2');
  assert.equal(meta.assetMeta('work-2', 'b').alias, '');
});

test('collect defaults to aliases on and memos off, bound to requested assets only', () => {
  const storage = install();
  meta.saveAssetMeta('w1', 'one', {alias: 'ONE', memo: 'MEMO-ONE'});
  meta.saveAssetMeta('w1', 'two', {alias: '', memo: 'MEMO-TWO'});
  meta.saveAssetMeta('w1', 'orphan', {alias: 'ORPHAN', memo: 'MEMO-ORPHAN'});
  meta.saveAssetMeta('w2', 'one', {alias: 'OTHER', memo: 'OTHER-MEMO'});

  const defaults = meta.collectAssetMeta('w1', ['one', 'two']);
  assert.deepEqual(defaults, [{name: 'one', alias: 'ONE'}]);
  assert.equal(JSON.stringify(defaults).includes('MEMO'), false);
  assert.equal(JSON.stringify(defaults).includes('OTHER'), false);
  assert.equal(JSON.stringify(defaults).includes('ORPHAN'), false);

  assert.deepEqual(
    meta.collectAssetMeta('w1', ['one', 'two'], {aliases: false, memos: true}),
    [{name: 'one', memo: 'MEMO-ONE'}, {name: 'two', memo: 'MEMO-TWO'}],
  );
  assert.deepEqual(
    meta.collectAssetMeta('w1', ['one'], {aliases: true, memos: true}),
    [{name: 'one', alias: 'ONE', memo: 'MEMO-ONE'}],
  );
  assert.deepEqual(meta.collectAssetMeta('w1', ['one'], {aliases: false, memos: false}), []);
});

test('export/import helper aliases are exported for backup reuse', () => {
  assert.equal(typeof meta.collectAssetMeta, 'function');
  assert.equal(typeof meta.applyAssetMeta, 'function');
  assert.equal(typeof meta.exportAssetMeta, 'function');
  assert.equal(typeof meta.importAssetMeta, 'function');
  install();
  meta.saveAssetMeta('old', 'pic', {alias: 'A', memo: 'M'});
  const entries = meta.exportAssetMeta('old', ['pic'], {aliases: true, memos: true});
  assert.deepEqual(entries, [{name: 'pic', alias: 'A', memo: 'M'}]);
  assert.equal(meta.importAssetMeta('fresh', entries, {aliases: true, memos: true}), 1);
  assert.deepEqual(meta.assetMeta('fresh', 'pic'), {alias: 'A', memo: 'M'});
  assert.deepEqual(meta.assetMeta('old', 'pic'), {alias: 'A', memo: 'M'});
});

test('import filters invalid and oversized annotations and honors selected fields', () => {
  install();
  const entries = [
    {name: 'ok', alias: 'Alias', memo: 'Memo'},
    {name: 'long', alias: 'A'.repeat(meta.ASSET_META_LIMITS.alias + 1), memo: 'Memo2'},
    {name: 'badtype', alias: 42, memo: ['x']},
    {name: '', alias: 'NoName', memo: 'NoName'},
    {name: 'empty', alias: '', memo: ''},
  ];
  assert.equal(meta.applyAssetMeta('w', entries, {aliases: true, memos: true}), 2);
  assert.deepEqual(meta.assetMeta('w', 'ok'), {alias: 'Alias', memo: 'Memo'});
  assert.deepEqual(meta.assetMeta('w', 'long'), {alias: '', memo: 'Memo2'});
  assert.deepEqual(meta.assetMeta('w', 'badtype'), {alias: '', memo: ''});
  assert.deepEqual(meta.assetMeta('w', ''), {alias: '', memo: ''});
  assert.deepEqual(meta.assetMeta('w', 'empty'), {alias: '', memo: ''});

  meta.applyAssetMeta('w2', entries, {aliases: true, memos: false});
  assert.deepEqual(meta.assetMeta('w2', 'ok'), {alias: 'Alias', memo: ''});
  meta.applyAssetMeta('w3', entries, {aliases: false, memos: true});
  assert.deepEqual(meta.assetMeta('w3', 'ok'), {alias: '', memo: 'Memo'});
});

test('read errors are reported instead of silently dropping annotations', () => {
  install(new FakeStorage({failGet: true}));
  assert.throws(() => meta.collectAssetMeta('w', ['pic']), /読み取/);
});

test('write quota errors roll back fresh owner data and leave existing data intact', () => {
  const storage = new FakeStorage({failSetAt: 3, quota: true});
  install(storage);
  meta.saveAssetMeta('old', 'keep', {alias: 'KEEP', memo: 'KEEPMEMO'});
  const setsBefore = storage.sets;
  const entries = [
    {name: 'one', alias: 'ONE', memo: 'M1'},
    {name: 'two', alias: 'TWO', memo: 'M2'},
  ];
  assert.throws(
    () => meta.applyAssetMeta('fresh', entries, {aliases: true, memos: true}),
    /容量|QuotaExceededError/,
  );
  // Fail on the second write of this call; the first key must be rolled back.
  assert.ok(storage.sets > setsBefore);
  assert.equal(storage.getItem('byobu:asset-meta:v1:"fresh":one'), null);
  assert.equal(storage.getItem('byobu:asset-meta:v1:"fresh":two'), null);
  assert.deepEqual(meta.assetMeta('old', 'keep'), {alias: 'KEEP', memo: 'KEEPMEMO'});
});

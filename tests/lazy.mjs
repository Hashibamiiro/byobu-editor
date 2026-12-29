import test from 'node:test';
import assert from 'node:assert/strict';
import {createLazyLoader} from '../src/core/lazyLoad.ts';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return {promise, resolve, reject};
};

test('concurrent loads and preloads share a single import', async () => {
  let calls = 0;
  const gate = deferred();
  const lazy = createLazyLoader(() => { calls++; return gate.promise; });
  lazy.preload();
  const a = lazy.load();
  const b = lazy.load();
  assert.equal(calls, 1);
  assert.equal(a, b);
  gate.resolve('feature');
  assert.equal(await a, 'feature');
  assert.equal(await lazy.load(), 'feature');
  assert.equal(calls, 1);
  assert.equal(lazy.peek(), 'feature');
});

test('a failed load or preload clears itself so retry imports again', async () => {
  let calls = 0;
  let fail = true;
  const lazy = createLazyLoader(async () => {
    calls++;
    if (fail) { fail = false; throw new Error('chunk offline'); }
    return 'recovered';
  });
  lazy.preload();
  await assert.rejects(lazy.load(), /chunk offline/);
  assert.equal(lazy.peek(), null);
  assert.equal(await lazy.load(), 'recovered');
  assert.equal(calls, 2);
  assert.equal(lazy.peek(), 'recovered');
});

test('a stale request cannot clear or overwrite a newer retry', async () => {
  const first = deferred();
  const second = deferred();
  let calls = 0;
  const lazy = createLazyLoader(() => (++calls === 1 ? first.promise : second.promise));
  const old = lazy.load();
  lazy.reset();
  const fresh = lazy.load();
  assert.notEqual(old, fresh);
  second.resolve('new');
  assert.equal(await fresh, 'new');
  assert.equal(lazy.peek(), 'new');
  first.reject(new Error('old stale failure'));
  await assert.rejects(old, /old stale failure/);
  assert.equal(await lazy.load(), 'new');
  assert.equal(calls, 2);
});

test('reset keeps an already loaded feature cached', async () => {
  let calls = 0;
  const lazy = createLazyLoader(async () => { calls++; return 'ready'; });
  assert.equal(await lazy.load(), 'ready');
  lazy.reset();
  assert.equal(lazy.peek(), 'ready');
  assert.equal(await lazy.load(), 'ready');
  assert.equal(calls, 1);
});

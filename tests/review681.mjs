import assert from 'node:assert/strict';
import test from 'node:test';
import { noteSharedSettingsWipe, roomForWipe, settleLeft, settingsWipeGeneration, settingsKept, sharedSetting, takeLeft, unstored } from '../src/core/browserLocalStorage.ts';
import { parseSceneDraft, quotesApart } from '../src/core/sceneFromImage.ts';

const json = JSON.stringify, LEFT = 'byobu:setting-left:', WIPE = 'byobu:setting-wipe-generation:v1', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function locks() {
  let last = Promise.resolve(); const request = (_name, options, job = options) => { const mine = last.then(() => { options.signal?.throwIfAborted(); return job(); }); last = mine.catch(() => {}); return mine; };
  return { request, hold() { let free; void request('', () => new Promise((r) => { free = r; })); return async () => { while (!free) await sleep(5); free(); }; } };
}
async function page(run) {
  const keep = ['localStorage', 'window', 'navigator', 'document'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), data = new Map(), lock = locks();
  const st = new Proxy({ get length() { return data.size; }, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { if (lock.full?.test(k)) throw new DOMException('full', 'QuotaExceededError'); data.set(k, v); }, removeItem: (k) => { data.delete(k); } }, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: (_t, k) => (data.has(k) ? { enumerable: true, configurable: true, value: data.get(k) } : undefined) });
  const put = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  put('localStorage', st); put('window', new EventTarget()); put('navigator', { locks: lock }); put('document', { visibilityState: 'visible' });
  try { await run(data, lock); await sleep(120); } finally { unstored.clear(); for (const [k, was] of keep) { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; } }
}
const tabOf = (key) => sharedSetting(key, (raw) => JSON.parse(raw ?? '{}'), (v) => { try { localStorage.setItem(key, json(v)); return true; } catch { unstored.add(key); return false; } });
const left = (data) => [...data.keys()].filter((k) => k.startsWith(LEFT)), read = (data, k = 'k') => JSON.parse(data.get(k));
const leave = () => window.dispatchEvent(new Event('pagehide')), back = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
const heard = (key, oldValue, newValue) => window.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue, newValue, storageArea: localStorage }));


const deleted = (data, key = 'k') => { data.delete(key); noteSharedSettingsWipe(); }, note = (before, next, wipe = null) => json({ key: 'k', before: json(before), next: json(next), wipe });

test('of two notes about the same thing the last one counts, in whatever order storage lists them', async () => {
  for (let n = 0; n < 12; n += 1) await page(async (data, lock) => {
    data.set('k', json({ on: false })); const a = tabOf('k'), free = lock.hold();
    a.edit({ on: true }); leave(); back(); a.edit({ on: false }); leave(); assert.equal(left(data).length, 2);
    // A Map keeps them as they were written; storage does not.
    const all = left(data).map((k) => [k, data.get(k)]); if (n % 2) all.reverse(); for (const [k] of all) data.delete(k); for (const [k, v] of all) data.set(k, v);
    await free(); takeLeft(); await sleep(220); assert.equal(read(data).on, false, String(n)); back(); await settingsKept(); assert.equal(read(data).on, false);
  });
});
test('what is edited right after the other tab has deleted everything is stored, with nothing from before', async () => {
  await page(async (data) => { data.set('k', json({ s: 'OLD' })); const b = tabOf('k'); deleted(data); heard(WIPE, null, data.get(WIPE)); b.edit({ ...b.current(), fresh: 1 }); await settingsKept(); await sleep(90); assert.deepEqual(read(data), { fresh: 1 }); });
  // While an edit from before is still waiting for its turn.
  await page(async (data, lock) => { data.set('k', json({ s: 'OLD' })); const b = tabOf('k'), free = lock.hold(); b.edit({ s: 'OLD', typed: 'PRIVATE' }); deleted(data); heard(WIPE, null, data.get(WIPE)); b.edit({ ...b.current(), fresh: 1 }); await free(); await settingsKept(); await sleep(90); assert.deepEqual(read(data), { fresh: 1 }); });
  // The one that deletes clears a second time when it is its turn: what was made in between stays.
  await page(async (data) => { data.set('k', json({ s: 'OLD' })); const b = tabOf('k'); deleted(data); const wipe = settingsWipeGeneration(); heard(WIPE, null, wipe); noteSharedSettingsWipe(true); assert.equal(settingsWipeGeneration(), wipe); b.edit({ fresh: 1 }); await settingsKept(); assert.deepEqual(read(data), { fresh: 1 }); });
});
test('a page kept for the back button learns of it when it is back', async () => {
  await page(async (data) => { data.set('k', json({ s: 'OLD' })); const a = tabOf('k'), got = []; let closed = 0; window.addEventListener('byobu-settings-wiped', () => { closed += 1; }); a.listen((r) => got.push(r.value)); leave(); deleted(data); back(); assert.ok(closed > 0); assert.deepEqual(got.at(-1), {}); a.edit({ fresh: 2 }); await settingsKept(); assert.deepEqual(read(data), { fresh: 2 }); });
  await page(async (data, lock) => { data.set('k', json({ s: 'OLD' })); const a = tabOf('k'), free = lock.hold(); a.edit({ s: 'OLD', more: 1 }); leave(); deleted(data); back(); a.edit({ ...a.current(), fresh: 2 }); await free(); await settingsKept(); await sleep(90); assert.deepEqual(read(data), { fresh: 2 }); });
  // A window opened before the word has arrived shows what is stored, and goes on from there.
  await page(async (data) => { data.set('k', json({ s: 'OLD' })); const a = tabOf('k'); deleted(data); assert.deepEqual(a.open(), {}); a.edit({ fresh: 3 }); heard(WIPE, null, data.get(WIPE)); await settingsKept(); await sleep(90); assert.deepEqual(read(data), { fresh: 3 }); });
});
test('told once of what it lost, not twice', async () => { await page(async (data, lock) => { data.set('k', json({ s: 'OLD' })); const b = tabOf('k'), got = [], free = lock.hold(); b.listen((r) => got.push(r.value)); b.edit({ s: 'OLD', x: 1 }); deleted(data); await free(); await settingsKept(); await sleep(90); assert.deepEqual(got, [{}]); }); });

test('what storage had no room for waits, less what has been chosen since', async () => {
  await page(async (data, lock) => {
    const long = 'x'.repeat(50); data.set('k', json({ model: 'm', name: 'BASE' })); const b = tabOf('k'); let told = 0; window.addEventListener('byobu-settings-left', () => { told += 1; });
    data.set(`${LEFT}1`, note({ model: 'm', name: 'BASE' }, { model: long, name: 'CLOSED' }));
    lock.full = { test: (k) => k === 'k' && !lock.small }; takeLeft(); await settingsKept(); takeLeft(); await settingsKept(); assert.equal(told, 1, 'said once'); assert.equal(read(data).model, 'm');
    // There is room for the short name only.
    const set = localStorage.setItem; void set; lock.full = { test: (k) => k === 'k' && lock.first !== false }; lock.first = true;
    const was = data.get('k'); data.set('k', json({ model: 'm', name: 'NEXT' })); settleLeft('k', was); assert.equal(left(data).length, 1);
    lock.full = null; takeLeft(); await settingsKept(); assert.deepEqual(read(data), { model: long, name: 'NEXT' }); assert.equal(left(data).length, 0); void b;
  });
  await page(async (data) => { data.set('k', json({ on: true })); data.set(`${LEFT}1`, note({ on: false }, { on: true })); settleLeft('k', json({ on: false })); assert.equal(left(data).length, 0, 'nothing is left of it'); });
});
test('back on a page whose edit storage had no room for: it is in use there, and said not to be stored', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ on: false, n: 0 })); const a = tabOf('k'), got = [], free = lock.hold(); a.listen((r) => got.push(r)); a.edit({ on: true, n: 0 }); leave(); lock.full = /^k$/; back(); await free(); await settingsKept(); await sleep(60);
    assert.equal(got.at(-1).saved, false); assert.deepEqual(got.at(-1).value, { on: true, n: 0 }); assert.deepEqual(a.current(), { on: true, n: 0 }); assert.ok(a.notStored());
    lock.full = null; a.edit({ ...a.current(), n: 1 }); await settingsKept(); assert.deepEqual(read(data), { on: true, n: 1 }); assert.equal(left(data).length, 0);
  });
});
test('there is room for the sign before anything is deleted', async () => {
  await page(async (data, lock) => { data.set('other', 'x'); lock.full = /./; assert.equal(roomForWipe(), false); lock.full = null; assert.equal(roomForWipe(), true); assert.equal(settingsWipeGeneration(), null, 'nobody is told yet'); assert.equal(noteSharedSettingsWipe(), true); assert.deepEqual([...data.keys()].filter((k) => /room/.test(k)), []); lock.full = /./; assert.equal(roomForWipe(), true); assert.equal(noteSharedSettingsWipe(), false); });
  // Where nothing can be stored at all, the works can still be deleted.
  await page(async (_data, lock) => { lock.full = /./; assert.equal(roomForWipe(), true); }); await page(async () => { Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('denied'); } }); assert.equal(roomForWipe(), true); });
});

const row = (text, more = {}) => ({ id: 'r', speaker: 'narrator', text, sounds: [], ...more }), lines = (text) => quotesApart(row(text), 'a')?.map((r) => [r.speaker, r.text]) ?? null;
test('a sentence between two quotes does not say who answers; the author gives the quote out with one press', () => {
  for (const answer of ['雪だよ', 'ほんとだ、雪！', '今行く！']) for (const beat of ['窓を指さす。', '手を振る。', '写真を見せる。', '男の手招き。', '弟まで空を指さした。']) assert.deepEqual(parseSceneDraft(`アリス「見て！」${beat}「${answer}」`, { cast: { a: { name: 'アリス' }, b: { name: 'ボブ' } } }).map((r) => [r.speaker, r.text]), [['a', '見て！'], ['narrator', `${beat}「${answer}」`]]);
  assert.deepEqual(lines('窓を指さす。「雪だよ」'), [['narrator', '窓を指さす。'], ['a', '雪だよ']]); assert.deepEqual(lines('「うん」と頷き、「行こう」と言った。'), [['a', 'うん'], ['narrator', 'と頷き、'], ['a', '行こう'], ['narrator', 'と言った。']]); assert.deepEqual(lines('「一つ」'), [['a', '一つ']]);
  for (const s of ['風が吹く。', '「閉じない', '『鏡の国』を読む。', '「」', '']) assert.equal(lines(s), null, s);
  assert.deepEqual(lines('外側「中「内」外」だ。'), [['narrator', '外側'], ['a', '中「内」外'], ['narrator', 'だ。']]); const sound = [{ id: 's', prompt: 'wind', seconds: 3 }], apart = quotesApart(row('風。「寒い」', { sounds: sound }), 'a'); assert.deepEqual(apart.map((r) => r.sounds), [sound, []]); assert.equal(apart[0].id, 'r'); assert.notEqual(apart[1].id, 'r');
});
test('one behind the other they are hers, unless it is told otherwise', () => {
  const who = (s) => parseSceneDraft(s, { cast: { a: { name: 'アリス' }, b: { name: 'ボブ' } } }).map((r) => r.speaker);
  assert.deepEqual(who('アリス「はい」「いいえ」'), ['a', 'a']); assert.deepEqual(who('アリス「はい」「いいえ」と首を振った。'), ['a', 'a', 'narrator']); assert.deepEqual(who('アリス「はい」「いいえ」とボブが言った。'), ['a', 'b', 'narrator']);
  for (const tail of ['と言われた。', 'と店員から声をかけられ、', 'と誰かから呼ばれて、', 'と男、叫んだ。', 'と店主が笑った。']) assert.deepEqual(who(`アリス「ほら」「おいで」${tail}`), ['a', 'narrator'], tail);
});

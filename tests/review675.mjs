import assert from 'node:assert/strict';
import test from 'node:test';
import { inTurn, noteSharedSettingsWipe, settingsKept, sharedSetting, takeLeft, unstored } from '../src/core/browserLocalStorage.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';

const json = JSON.stringify, LEFT = 'byobu:setting-left:', WIPE = 'byobu:setting-wipe-generation:v1', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function locks() {
  let last = Promise.resolve(); const request = (_name, options, job = options) => { const mine = last.then(() => { options.signal?.throwIfAborted(); return job(); }); last = mine.catch(() => {}); return mine; };
  return { request, hold() { let free; void request('', () => new Promise((r) => { free = r; })); return async () => { while (!free) await sleep(5); free(); }; } };
}
async function page(run) {
  const keep = ['localStorage', 'window', 'navigator', 'document'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), data = new Map(), lock = locks();
  const st = new Proxy({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { if (lock.full?.test(k)) throw new DOMException('full', 'QuotaExceededError'); data.set(k, v); }, removeItem: (k) => { data.delete(k); } }, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: (_t, k) => (data.has(k) ? { enumerable: true, configurable: true, value: data.get(k) } : undefined) });
  const put = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  put('localStorage', st); put('window', new EventTarget()); put('navigator', { locks: lock }); put('document', { visibilityState: 'visible' });
  try { await run(data, lock); await sleep(120); } finally { unstored.clear(); for (const [k, was] of keep) { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; } }
}
const tabOf = (key) => sharedSetting(key, (raw) => JSON.parse(raw ?? '{}'), (v) => { try { localStorage.setItem(key, json(v)); return true; } catch { unstored.add(key); return false; } });
const left = (data) => [...data.keys()].filter((k) => k.startsWith(LEFT)), read = (data, k = 'k') => JSON.parse(data.get(k));
const leave = () => window.dispatchEvent(new Event('pagehide')), back = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
const heard = (key, oldValue, newValue) => window.dispatchEvent(Object.assign(new Event('storage'), { key, oldValue, newValue, storageArea: localStorage }));

test('taken back, or typed on, right behind its own writing: the last edit is the one that stays', async () => {
  for (const [first, then] of [[{ on: true, name: '' }, { on: false, name: '' }], [{ on: false, name: 'a' }, { on: false, name: 'ab' }]]) await page(async (data) => {
    data.set('k', json({ on: false, name: '' })); const a = tabOf('k'); a.edit(first); await settingsKept(); assert.deepEqual(read(data), first);
    a.edit(then); leave(); assert.equal(left(data).length, 1); takeLeft(); await sleep(160); assert.deepEqual(read(data), then); back(); await settingsKept();
  });
});
test('and what arrives late from another does not cost the first of the two', async () => {
  await page(async (data) => {
    data.set('k', json({ on: true, a: '', b: '' })); const a = tabOf('k'); a.edit({ on: true, a: '1', b: '' }); await settingsKept(); a.edit({ on: true, a: '1', b: '2' }); leave();
    data.set('k', json({ on: false, a: '', b: '' })); takeLeft(); await sleep(160); assert.deepEqual(read(data), { on: false, a: '1', b: '2' }); back(); await settingsKept();
  });
});
test('a page that is back does not store again what others have taken in, and taken back', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ on: false, n: 0 })); const a = tabOf('k'), got = [], free = lock.hold(); a.listen((r) => got.push(r.value)); a.edit({ on: true, n: 0 }); leave(); assert.equal(left(data).length, 1); await free();
    // Another tab takes it in, and its reader switches it off again.
    for (const k of left(data)) data.delete(k); data.set('k', json({ on: false, n: 0 }));
    back(); await settingsKept(); assert.equal(read(data).on, false); assert.deepEqual(got.at(-1), { on: false, n: 0 }, 'and shows it');
    a.edit({ on: false, n: 1 }); await settingsKept(); assert.deepEqual(read(data), { on: false, n: 1 });
  });
  // Nobody has taken it in: then it is stored when the page is back.
  await page(async (data, lock) => { data.set('k', json({ n: 0 })); const a = tabOf('k'), free = lock.hold(); a.edit({ n: 1 }); leave(); await free(); back(); await settingsKept(); assert.equal(read(data).n, 1); assert.equal(left(data).length, 0); });
  // Edited again before its turn has come.
  await page(async (data, lock) => { data.set('k', json({ on: false, n: 0 })); const a = tabOf('k'), free = lock.hold(); a.edit({ on: true, n: 0 }); leave(); for (const k of left(data)) data.delete(k); back(); a.edit({ on: true, n: 5 }); await free(); await settingsKept(); assert.deepEqual(read(data), { on: false, n: 5 }); });
});
test('a note is taken in before anything newer is stored', async () => {
  await page(async (data) => {
    data.set('k', json({ on: false })); const b = tabOf('k'); data.set('k', json({ on: true })); data.set(`${LEFT}x`, json({ key: 'k', before: json({ on: false }), next: json({ on: true }), wipe: null }));
    const now = tabOf('k'); now.edit({ on: false }); await settingsKept(); assert.equal(read(data).on, false); takeLeft(); await settingsKept(); assert.equal(read(data).on, false); assert.equal(left(data).length, 0); void b;
  });
});
test('one that could not be taken in does not come up again behind a newer choice', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ on: true })); const a = tabOf('k'); data.set(`${LEFT}x`, json({ key: 'k', before: json({ on: true }), next: json({ on: false }), wipe: null }));
    lock.full = /^k$/; takeLeft(); await settingsKept(); assert.equal(read(data).on, true); assert.equal(left(data).length, 1); lock.full = null;
    a.edit({ on: false }); await settingsKept(); a.edit({ on: true }); await settingsKept(); assert.equal(read(data).on, true); assert.equal(left(data).length, 0); takeLeft(); await settingsKept(); assert.equal(read(data).on, true);
  });
});
test('an edit from before everything was deleted is not stored behind it; one made after it starts from nothing', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ secret: 'OLD' })); const b = tabOf('k'), got = [], free = lock.hold(); let closed = 0; window.addEventListener('byobu-settings-wiped', () => { closed += 1; });
    b.listen((r) => { got.push(r.value); assert.ok(r.merged, 'nothing is sent with it'); }); b.edit({ secret: 'OLD', added: 'BEFORE' });
    // The other tab: deletes, and is closed before its turn.
    data.delete('k'); noteSharedSettingsWipe(); heard(WIPE, null, data.get(WIPE)); await free(); await settingsKept(); await sleep(90);
    assert.equal(data.has('k'), false); assert.deepEqual(got.at(-1), {}); assert.ok(closed > 0);
    b.edit({ ...b.current(), fresh: 1 }); await settingsKept(); assert.deepEqual(read(data), { fresh: 1 });
  });
  // What a window for the settings hands over while it closes is from before, too.
  await page(async (data) => {
    data.set('k', json({ list: 'OLD' })); const b = tabOf('k'); window.addEventListener('byobu-settings-wiped', () => { b.edit({ list: 'OLD', typed: 'PRIVATE' }); }, { once: true });
    data.delete('k'); noteSharedSettingsWipe(); heard(WIPE, null, data.get(WIPE)); await settingsKept(); await sleep(90); assert.equal(data.has('k'), false);
  });
  // Nor is a note written that would pass for a new one.
  await page(async (data, lock) => { data.set('k', json({ s: 'OLD' })); const b = tabOf('k'), free = lock.hold(); data.delete('k'); noteSharedSettingsWipe(); b.edit({ s: 'OLD', more: 1 }); leave(); assert.equal(left(data).length, 0); back(); await free(); await settingsKept(); await sleep(90); assert.equal(data.has('k'), false); });
});
test('what two closed tabs wrote may arrive one after the other', async () => {
  await page(async (data) => {
    data.set('k', json({ a: 0, b: 0, c: 0 })); const one = tabOf('k'); one.edit({ a: 1, b: 0, c: 0 }); await settingsKept();
    data.set('k', json({ a: 0, b: 1, c: 0 })); await sleep(75); assert.deepEqual(read(data), { a: 1, b: 1, c: 0 }); data.set('k', json({ a: 0, b: 0, c: 1 })); await sleep(75); assert.deepEqual(read(data), { a: 1, b: 1, c: 1 });
  });
});
test('a job that is not a setting still runs when the page is back', async () => { await page(async (_data, lock) => { const free = lock.hold(); let ran = 0; void inTurn(() => { ran += 1; }); leave(); back(); await free(); await settingsKept(); assert.equal(ran, 1); }); });

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x' } }, b: { name: 'ボブ' } } };
const who = (s) => parseSceneDraft(s, script), others = (q, rest) => { const rows = who(`アリス「${q}」${rest}`); assert.deepEqual(rows.slice(1).map((r) => r.speaker).filter((x) => x === 'a'), [], `${q} / ${rest}`); assert.equal(rows.map((r) => r.text).join('').replace(/[「」]/g, ''), `${q}${rest}`.replace(/[「」]/g, ''), 'nothing is lost'); };
test('who is asked, called, shown something or told so is not the one who spoke', () => {
  for (const [q, rest] of [
    ['帰ろう', 'と言うので、「うん」'], ['どうぞ', 'と勧めるので、「いただきます」'], ['おーい', 'と呼ぶ声に振り向いて、「何？」'], ['座って', 'と椅子を引いてくれたので、「ありがとう」'], ['食べて', 'と皿を差し出すのを受け取って、「いただきます」'], ['偉いね', 'と褒められたので、「そんなことないです」'],
    ['これ見て。', '写真を見せられ、「誰これ」'], ['こっちだ。', '手招きされ、「はい」'], ['こっちへ。', '手招きに応じ、「失礼します」'], ['これが地図だ。', '地図を見せてもらい、「なるほど」'], ['行ってくる。', '父の背中を見上げ、「いってらっしゃい」'],
    ['早く来て', 'と言われたので、「今行くよ」'], ['任せて', 'と言ったのに、「やっぱり無理？」'], ['助けて', 'と叫ぶ声に、「今行く！」'], ['それなら私が——', 'と言い終える前に、「ダメだ」'], ['せーの', 'と同時に、「わっ！」'], ['秘密だよ', 'と耳にして、「本当？」'], ['もう帰るね', 'と知って、「待ってよ」'], ['それは違う', 'と遮り、「いや、合ってる」'], ['待っ——', 'と割り込んで、「先に聞けよ」'], ['出口', 'と書かれていて、「こっちだ」'],
    ['本当だよ', '怪訝な顔を見せる。「嘘だろ？」'], ['任せて', '苦笑を見せる。「大丈夫かな」'], ['来てくれたんだ', '笑顔を見せる。「久しぶり」'], ['ありがとう', '照れた表情を見せる。「どういたしまして」'], ['ねえ、ちょっと', '顔を見上げる。「ん、どうした？」'], ['上にいるよ', '声のした方を見上げる。「あ、本当だ」'], ['あそこ！', '空を見上げる。「わあ、きれいだね」'],
    ['すみません', '奥から手招きする。「どうぞ」'], ['おーい！', '窓から手招きする。「こっちだよ」'], ['これ、あげる', '小さく手を振る。「いらないよ」'], ['またね！', '大きく手を振る。「気をつけて！」'], ['どれにするの。', '棚を指さす。「あれがいいな」'], ['どちらになさいますか。', '棚を指さす。「あれを」'],
    ...['手を振られる。', '手を振られて、', '手招きされる。', '手招きを受ける。', '窓を指さされる。', '写真を見せられて、', '手を振らせる。', '手を振ってくれた。', '窓を指さしてくれた。', '写真を見せてくれた。', '手を振る男。', '手招きする店員。', '窓を指さす誰か。', '手を振る人が。'].map((beat) => ['ほら', `${beat}「あれ」`]),
    ...['とボブに褒められた。', 'とボブに告げられた。', 'とボブに呼ばれた。', 'と店主に笑われた。'].map((tail) => ['ほら', `手を振る。「あれ」${tail}`])]) others(q, rest);
  assert.deepEqual(who('アリス「ほら」手を振る。「あれ」とボブに言われた。').map((r) => r.speaker), ['a', 'narrator', 'b', 'narrator']);
});
test('while she still goes on behind what is plainly hers', () => {
  for (const [q, beat] of [['見て！', 'と窓を指さし、'], ['見て！', 'と大きく手を振って、'], ['こっち！', 'と手招きして、'], ['待って', 'と袖を掴み、'], ['待って', 'と手を振って、'], ['なんでもない', 'と窓を指さして、'], ['いつもの店だよ。', 'と窓を指さして、']]) assert.deepEqual(who(`アリス「${q}」${beat}「雪だよ」`).map((r) => r.speaker), ['a', 'narrator', 'a'], `${q} ${beat}`);
});

test('a witnessed successor which kept the name can rename it again independently of its other edits', async () => {
  for (const leaving of [false, true]) await page(async (data) => {
    const base = json({ name: 'before', model: 'm' }); data.set('k', base);
    const tab = tabOf('k'); tab.edit({ name: 'renamed', model: 'm' }); await settingsKept();
    const mine = data.get('k'), kept = json({ name: 'renamed', model: 'm2' }), end = json({ name: 'before', model: 'm2' });
    data.set('k', kept); heard('k', mine, kept); data.set('k', end); heard('k', kept, end);
    if (leaving) { leave(); takeLeft(); }
    await sleep(100); assert.equal(data.get('k'), end); assert.deepEqual(left(data), []);
  });
});

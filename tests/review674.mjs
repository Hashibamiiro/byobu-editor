import assert from 'node:assert/strict';
import test from 'node:test';
import { inTurn, noteSharedSettingsWipe, settingsKept, sharedSetting, takeLeft, unstored } from '../src/core/browserLocalStorage.ts';
import { sanitizeImageGenConfig, defaultImageGenConfig } from '../src/core/imageGenConfig.ts';
import { joinThreePartPrompt } from '../src/core/scenePrompt.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';

const json = JSON.stringify, LEFT = 'byobu:setting-left:', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Locks of this test: one after the other, and `hold` keeps them from everyone. */
function locks() {
  let last = Promise.resolve(); const request = (_name, options, job = options) => { const mine = last.then(() => { options.signal?.throwIfAborted(); return job(); }); last = mine.catch(() => {}); return mine; };
  return { request, hold() { let free; void request('', () => new Promise((r) => { free = r; })); return async () => { while (!free) await sleep(5); free(); }; } };
}
async function page(run) {
  const keep = ['localStorage', 'window', 'navigator', 'document'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), data = new Map(), lock = locks();
  const st = new Proxy({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: (_t, k) => (data.has(k) ? { enumerable: true, configurable: true, value: data.get(k) } : undefined) });
  const put = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  put('localStorage', st); put('window', new EventTarget()); put('navigator', { locks: lock }); put('document', { visibilityState: 'visible' });
  try { await run(data, lock); await sleep(120); } finally { unstored.clear(); for (const [k, was] of keep) { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; } }
}
const tabOf = (key) => sharedSetting(key, (raw) => JSON.parse(raw ?? '{}'), (v) => { localStorage.setItem(key, json(v)); return true; });
const left = (data) => [...data.keys()].filter((k) => k.startsWith(LEFT)), read = (data, k = 'k') => JSON.parse(data.get(k));

/** Both pages of a test live here: the one that went has nothing left to do, but is waited for. */
const back = () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
test('a turn that does not come is waited for, however long', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ name: 'N', on: true })); const a = tabOf('k'), b = tabOf('k'), free = lock.hold(); let said = 0; window.addEventListener('byobu-settings-delayed', () => { said += 1; });
    a.edit({ name: 'New', on: true }); b.edit({ name: 'N', on: false }); await sleep(3300); assert.deepEqual(read(data), { name: 'N', on: true }); assert.ok(said > 0);
    await free(); await settingsKept(); assert.deepEqual(read(data), { name: 'New', on: false });
  });
});
test('what a page could not store before it went is put on what the others have stored', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ name: 'N', on: true, n: 0 })); const a = tabOf('k'), free = lock.hold(); a.edit({ name: 'N', on: false, n: 0 }); window.dispatchEvent(new Event('pagehide'));
    assert.equal(left(data).length, 1); assert.equal(read(data).on, true, 'never outside its turn');
    // Another tab stores first; the page is gone, so its own turn comes to nothing.
    data.set('k', json({ name: 'Other', on: true, n: 1 })); a.accepted(); const next = tabOf('k'), got = []; next.listen((r) => got.push(r.value)); takeLeft(true); back(); await free(); await settingsKept();
    assert.deepEqual(read(data), { name: 'Other', on: false, n: 1 }); assert.equal(left(data).length, 0); assert.deepEqual(got, [{ name: 'Other', on: false, n: 1 }], 'and the page just opened shows it');
    // An edit on top of it does not bring the old back.
    next.edit({ ...next.current(), n: 2 }); await settingsKept(); assert.deepEqual(read(data), { name: 'Other', on: false, n: 2 });
  });
});
test('a page kept for the back button does not stand in the queue, and goes on when it is back', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ n: 0 })); const a = tabOf('k'), free = lock.hold(); a.edit({ n: 1 }); window.dispatchEvent(new Event('pagehide')); await free(); await sleep(150); assert.deepEqual(read(data), { n: 0 });
    back(); await settingsKept(); assert.deepEqual(read(data), { n: 1 });
  });
});
test('what arrives late from a tab that was closed does not undo what was written here', async () => {
  await page(async (data) => {
    data.set('k', json({ name: 'N', on: true })); const a = tabOf('k'), got = []; a.listen((r) => got.push(r.value)); a.edit({ name: 'Mine', on: true }); await settingsKept();
    data.set('k', json({ name: 'N', on: false })); await sleep(130); assert.deepEqual(read(data), { name: 'Mine', on: false }); assert.deepEqual(got.at(-1), { name: 'Mine', on: false });
    // Also while one goes on typing.
    a.edit({ name: 'Mine2', on: false }); await settingsKept(); data.set('k', json({ name: 'Mine', on: true })); a.edit({ name: 'Mine3', on: false }); await settingsKept(); await sleep(130); assert.deepEqual(read(data), { name: 'Mine3', on: true });
    // And closed right behind its own writing, it leaves the same note.
    a.edit({ name: 'Mine4', on: true }); await settingsKept(); window.dispatchEvent(new Event('pagehide')); assert.equal(left(data).length, 1); back(); data.set('k', json({ name: 'Mine3', on: false })); takeLeft(); await settingsKept(); assert.deepEqual(read(data), { name: 'Mine4', on: false });
  });
});
test('a tab in use puts its next edit on what another has left', async () => {
  await page(async (data) => {
    data.set('k', json({ name: 'N', on: true })); const a = tabOf('k'); data.set(`${LEFT}x`, json({ key: 'k', before: json({ name: 'N', on: true }), next: json({ name: 'N', on: false }), wipe: null })); takeLeft(); await settingsKept(); assert.equal(read(data).on, false);
    a.edit({ name: 'Mine', on: true }); await settingsKept(); assert.deepEqual(read(data), { name: 'Mine', on: false });
  });
});
test('nothing that was left comes back after everything was deleted; choices for a scene are merged as well', async () => {
  await page(async (data, lock) => {
    data.set('k', json({ secret: 'OLD' })); const a = tabOf('k'), free = lock.hold(); a.edit({ secret: 'OLD', more: 'PRIVATE' }); window.dispatchEvent(new Event('pagehide')); assert.equal(left(data).length, 1);
    noteSharedSettingsWipe(); data.delete('k'); a.accepted(); assert.equal(left(data).length, 0); data.set(`${LEFT}late`, json({ key: 'k', before: null, next: json({ secret: 'OLD' }), wipe: null })); takeLeft(true); back(); await free(); await settingsKept(); assert.equal(data.has('k'), false); assert.equal(left(data).length, 0);
    const own = 'byobu:scene-own-slots'; data.set(own, json({ p: '1', q: '1' })); const again = lock.hold(), wipe = data.get('byobu:setting-wipe-generation:v1'); void inTurn(() => {}, { leaving: () => ({ key: own, before: json({ p: '1', q: '1' }), next: json({ p: '0', q: '1' }), wipe }) }); window.dispatchEvent(new Event('pagehide')); assert.equal(left(data).length, 1);
    data.set(own, json({ p: '1', q: '0' })); takeLeft(true); back(); await again(); await settingsKept(); assert.deepEqual(read(data, own), { p: '0', q: '0' });
  });
});
test('fixed prompts keep the space one has just typed', () => {
  const c = defaultImageGenConfig(); let p = '';
  for (const ch of 'best quality, 1girl\nsmile ') { c.presets[0].promptPrefix = p + ch; p = sanitizeImageGenConfig(c).presets[0].promptPrefix; }
  assert.equal(p, 'best quality, 1girl\nsmile '); assert.ok(!joinThreePartPrompt(p, 'x', '').includes('smile ,'));
});

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x', 笑顔: 'y' } }, b: { name: 'ボブ' } } };
const draft = (s) => parseSceneDraft(s, script).map((r) => [r.speaker, r.text, ...(r.expression ? [r.expression] : [])]), same = (s, rows) => assert.deepEqual(draft(s), rows, s);
test('the words of someone else are not given to the one who spoke before', () => {
  for (const [q, rest] of [['誰かいる？', '奥から低い声。「ここだ」'], ['ねえ、どう思う？', '問われて首を傾げる。「さあね」'], ['帰ろう', '隣の少年、首を横に振る。「嫌だ」'], ['開けて', '扉の向こうから嗄れた返事。「断る」'], ['行くの？', '彼、振り返らずに。「ああ」'],
    ['すみません！', '扉を叩く。「はい、どなた？」と奥から老婆の声がした。'], ['本当？', '彼がうなずく。「本当だよ」'], ['待って', '少年はしばらく黙り込む。「……わかった」'], ['これ！', '店主がくすりと笑う。「いい目をしてるね」'], ['お願い', '少年がため息をつく。「仕方ないな」'], ['どう？', '彼女はじっと見つめる。「悪くないわ」'],
    ['誰かいるの？', '暗闇へ呼びかける。「……ここにいるよ」'], ['入ってもいい？', '控えめにノックする。「どうぞ、開いてるよ」'], ['これください', '硬貨を差し出す。「毎度あり」'], ['待って', 'と言うと、「嫌だ」と返された。'], ['待って', 'と呼ばれ、「なんだ」と振り向く。'], ['どれ？', '棚を指さす。「あれだよ」'], ['おーい！', '手を振る。「こっちだよ！」とボブが手を振り返した。']])
    assert.ok(!draft(`アリス「${q}」${rest}`).slice(1).some(([who]) => who === 'a'), rest);
});
test('nor those of people who are not in the cast', () => {
  for (const beat of ['彼はうなずいた。', '彼がうなずいた。', '店主はうなずいた。', '彼はくすりと笑った。', '彼女はらりと髪をかき上げた。', '声がした。', '彼はきっと私を見た。']) same(`アリス「ねえ」${beat}「わかった」`, [['a', 'ねえ'], ['narrator', `${beat}「わかった」`]]);
  same('アリス「おはよう」から始まった。', [['narrator', 'アリス「おはよう」から始まった。']]);
});
test('she goes on behind a gesture of her own, or when one is told so', () => {
  for (const beat of ['窓の外を指さす。', '手を振る。', '写真を見せる。', '向こうの山を指差して、']) same(`アリス「ほら！」${beat}「雪だよ」`, [['a', 'ほら！'], ['narrator', `${beat}「雪だよ」`]]);
  for (const beat of ['と窓の外を指さし、', 'と手を振って、', 'と大きく手を振り、', 'と向こうの山を指差して、']) same(`アリス「ほら！」${beat}「雪だよ」`, [['a', 'ほら！'], ['narrator', beat], ['a', '雪だよ']]);
  same('アリス「待って」と袖を掴み、「一人で行かないで」と呟く。', [['a', '待って'], ['narrator', 'と袖を掴み、'], ['a', '一人で行かないで'], ['narrator', 'と呟く。']]);
  same('アリス「どう？」ため息をつく。「いいよ」とボブが答えた。', [['a', 'どう？'], ['narrator', 'ため息をつく。'], ['b', 'いいよ'], ['narrator', 'とボブが答えた。']]);
});
test('a name in italics alone, what is done before one speaks, and a quote that was never closed', () => {
  same('*アリス*\n「おはよう」', [['a', 'おはよう']]); same('*遠くで鐘が鳴る*', [['narrator', '*遠くで鐘が鳴る*']]);
  same('扉が開き、アリス：（手を振って）「おはよう」', [['narrator', '扉が開き、'], ['narrator', '（手を振って）'], ['a', 'おはよう']]); same('*アリス*：（手を振って）「おはよう」', [['narrator', '（手を振って）'], ['a', 'おはよう']]);
  for (const line of ['ボブは頷いた。ボブ「うん」', '風が吹いた。[ボブ:笑顔] 「うん」', '扉が開き、ボブ「うん」']) { const rows = draft(`アリス「待って\n${line}\n夜。」`); assert.deepEqual(rows[0], ['a', '待って'], line); assert.ok(rows.some((r) => r[0] === 'b' && r[1] === 'うん'), json(rows)); }
});

test('a witnessed successor from an open pre-lock tab is not undone by read-back', async () => {
  await page(async (data) => {
    const old = json({ on: false, name: 'N' }), latest = json({ on: false, name: 'N' });
    data.set('k', old); const a = tabOf('k'), reports = []; a.listen((r) => reports.push(r));
    a.edit({ on: true, name: 'N' }); await settingsKept();
    const mine = data.get('k'); data.set('k', latest);
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'k', oldValue: mine, newValue: latest, storageArea: localStorage }));
    await sleep(125);
    assert.equal(data.get('k'), latest); assert.deepEqual(reports.at(-1).value, JSON.parse(latest));
    a.edit({ on: false, name: 'again' }); await settingsKept(); assert.deepEqual(read(data), { on: false, name: 'again' });
  });
});

test('a witnessed unrelated field from a legacy tab still merges both edits', async () => {
  await page(async (data) => {
    const old = json({ on: true, name: 'N' }), remote = json({ on: false, name: 'N' });
    data.set('k', old); const a = tabOf('k'); a.edit({ on: true, name: 'new' }); await settingsKept();
    const mine = data.get('k'); data.set('k', remote);
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'k', oldValue: mine, newValue: remote, storageArea: localStorage }));
    await sleep(125); assert.deepEqual(read(data), { on: false, name: 'new' });
  });
});

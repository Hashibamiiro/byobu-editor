import assert from 'node:assert/strict';
import test from 'node:test';
import { chosenOf, inTurn, mergeEdits, noteSharedSettingsWipe, settingsKept, sharedSetting, unstored } from '../src/core/browserLocalStorage.ts';
import { clearLlmConfig, currentLlmConfig, defaultLlmConfig, holdLlmConfig, LLM_CONFIG_STORAGE_KEY, parseLlmConfig, saveLlmConfig, sceneLlmConfig } from '../src/core/llmConfig.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x', 笑顔: 'y' } }, b: { name: 'ボブ' } } };
const draft = (s) => parseSceneDraft(s, script).map((r) => [r.speaker, r.text, ...(r.expression ? [r.expression] : [])]);
const same = (s, rows) => assert.deepEqual(draft(s), rows, s), said = (s, words, after) => same(s, [['a', words], ['narrator', after]]);

/** A store of this test, and the listeners the page would have. */
async function stored(run) {
  const keep = ['localStorage', 'window'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), data = new Map(), at = { full: false, shut: false };
  const st = { getItem: (k) => { if (at.shut) throw new DOMException('no', 'SecurityError'); return data.get(k) ?? null; }, setItem: (k, v) => { if (at.full || at.shut) throw new DOMException('full', 'QuotaExceededError'); data.set(k, v); }, removeItem: (k) => data.delete(k) };
  const listed = new Proxy(st, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: (_t, k) => (data.has(k) ? { enumerable: true, configurable: true, value: data.get(k) } : undefined) });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => listed }); Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  try { await run(data, at); } finally { clearLlmConfig(); unstored.clear(); for (const [k, was] of keep) { if (was) Object.defineProperty(globalThis, k, was); else delete globalThis[k]; } }
}
const json = JSON.stringify, tabOf = (key) => sharedSetting(key, (raw) => JSON.parse(raw ?? '{}'), (v) => { try { localStorage.setItem(key, json(v)); return true; } catch { return false; } });

test('two windows that store at the same moment keep what both have edited', async () => {
  await stored(async (data) => {
    data.set('k', json({ name: 'N', on: true, n: 0 })); const a = tabOf('k'), b = tabOf('k'), got = []; a.listen((r) => got.push(['a', r.merged])); b.listen((r) => got.push(['b', r.merged]));
    a.edit({ name: 'New', on: true, n: 0 }); b.edit({ name: 'N', on: false, n: 0 }); assert.equal(data.get('k'), json({ name: 'N', on: true, n: 0 }), 'in turn, not at once');
    await settingsKept(); assert.deepEqual(JSON.parse(data.get('k')), { name: 'New', on: false, n: 0 }); assert.deepEqual(got, [['a', false], ['b', true]]);
    // What is typed while one waits is stored as well, together.
    a.edit({ name: 'New', on: false, n: 1 }); a.edit({ name: 'New', on: false, n: 2 }); await settingsKept(); assert.equal(JSON.parse(data.get('k')).n, 2); assert.equal(got.length, 3);
    // The page goes before its turn: nothing is written over the others outside the lock, but left for whoever comes next.
    a.edit({ name: 'Last', on: false, n: 2 }); window.dispatchEvent(new Event('pagehide')); assert.equal(JSON.parse(data.get('k')).name, 'New');
    assert.equal([...data.keys()].filter((k) => k.startsWith('byobu:setting-left:')).length, 1); window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })); await settingsKept(); assert.equal(JSON.parse(data.get('k')).name, 'Last');
    // Everything is deleted meanwhile: an edit still waiting is not stored any more.
    a.edit({ name: 'Gone', on: true, n: 3 }); data.delete('k'); a.accepted(); await settingsKept(); assert.equal(data.has('k'), false);
    await assert.rejects(inTurn(() => { throw Error('x'); }), /x/); await settingsKept();
  });
});
test('an opened window starts from what is stored, or from what could not be', async () => {
  await stored(async (data, at) => {
    data.set('k', json({ v: 1 })); const a = tabOf('k'); data.set('k', json({ v: 2 })); assert.deepEqual(a.open(), { v: 2 }); assert.equal(a.put({ v: 3 }).merged, false);
    at.full = true; a.put({ v: 4 }); assert.deepEqual(a.open(), { v: 4 }); assert.ok(unstored.has('k')); data.set('k', json({ v: 5 })); assert.deepEqual(a.open(), { v: 5 }, 'another tab has stored one since'); assert.ok(!unstored.has('k'));
  });
});
test('while nothing can be read, what is set here is in use here, but goes into no scene', async () => {
  await stored(async (_data, at) => {
    at.shut = true; const tab = sharedSetting(LLM_CONFIG_STORAGE_KEY, parseLlmConfig, (v, basis) => saveLlmConfig(v, undefined, basis), { hold: holdLlmConfig }), base = defaultLlmConfig();
    assert.equal(tab.put({ ...base, presets: [{ ...base.presets[0], model: 'mine' }] }).saved, false); assert.equal(currentLlmConfig().presets[0].model, 'mine'); assert.equal(sceneLlmConfig(), null);
  });
});
test('defaults are what is read back: switching one off after all was deleted elsewhere stays off', () => {
  const was = parseLlmConfig(json(defaultLlmConfig())), mine = structuredClone(was); assert.deepEqual(was, defaultLlmConfig().presets[0].maxContextTokens ? { ...defaultLlmConfig(), presets: was.presets } : was);
  mine.scriptContext = false; mine.sceneReports = false; mine.presets[0].includeCardPrompt = false; const got = mergeEdits(was, mine, parseLlmConfig(null)); assert.deepEqual([got.scriptContext, got.sceneReports, got.presets[0].includeCardPrompt], [false, false, false]);
});
test('one that is gone cannot be the chosen one', () => {
  const tidy = chosenOf('presets', 'active', () => ({ active: 'd', presets: [{ id: 'd' }] })), of = (active, ...ids) => ({ active, presets: ids.map((id) => ({ id })) });
  assert.equal(tidy(of('r', 'p', 'q'), of('q', 'p', 'q')).active, 'q'); assert.equal(tidy(of('r', 'p', 'q'), of('x', 'p')).active, 'p'); assert.equal(tidy(of('p', 'p'), of('q', 'q')).active, 'p'); assert.equal(tidy(of('r'), of('r')).active, 'd');
});

test('whole sentences are said, whatever is told of them', () => {
  for (const [words, after] of [['今日はもう帰ろうか', 'という提案に、ボブは頷いた。'], ['昔ここには大きな城があったんだ', 'の話に、ボブは耳を傾けた。'], ['どうか無事でいてね', 'に込められた願いを、ボブは受け止めた。'], ['絶対に諦めないから', 'にある決意を感じ取った。'], ['おはよう', 'にいたく感動した。'], ['ねえ', 'の歌うような声に、ボブが振り向く。'], ['ねえ', 'の続きは言わなかった。'], ['はい', 'の舞台じみた言い方に、ボブは笑う。']]) said(`アリス「${words}」${after}`, words, after);
  for (const [words, after] of [['もしもし', 'の声が受話器から響く。'], ['おはよう', 'に小さく頷く。'], ['逃げて！', 'という叫びが響く。']]) said(`アリス『${words}』${after}`, words, after);
  for (const s of ['アリス「鏡の国」の世界に生きる人々。', 'アリス「鏡の国」の世界で暮らす。', 'アリス「鏡の国」の世界の住人。', 'アリス「鏡の国」のことが書かれた本。', 'アリス「はじまり」から始まる一日。', 'アリス「鏡の国」という本を読む。', 'アリス「鏡の国」の歌を聴く。', 'アリス『鏡の国』の声優が来る。', 'アリス「鏡の国」の続きを読む。', 'アリス「鏡の国」の舞台を観る。']) same(s, [['narrator', s]]);
});
test('she goes on behind what she does', () => {
  // As well the answer of another: since 6.8.1 left for the author to give out.
  same('アリス「ほら、見て！」窓の外を指さす。「雪が降ってきたよ！」', [['a', 'ほら、見て！'], ['narrator', '窓の外を指さす。「雪が降ってきたよ！」']]);
  same('アリス「待って」と袖を掴み、「一人で行かないで」と呟く。', [['a', '待って'], ['narrator', 'と袖を掴み、'], ['a', '一人で行かないで'], ['narrator', 'と呟く。']]);
  // Who that is cannot be told.
  for (const s of ['ボブが振り向く。「なんだ？」', '店員が答える。「はい」', '棚を指さす。「鏡の国」を取り出す。']) same(`アリス「ねえ」${s}`, [['a', 'ねえ'], ['narrator', s]]);
});
test('the next voice in a line, what is done before it, and rules of all kinds', () => {
  same('扉がゆっくりと開き、アリス「いらっしゃい」', [['narrator', '扉がゆっくりと開き、'], ['a', 'いらっしゃい']]); same('一歩前に出て、[アリス:笑顔] 「いらっしゃい！」', [['narrator', '一歩前に出て、'], ['a', 'いらっしゃい！', '笑顔']]); same('風が吹く・・・アリス「寒いな」', [['narrator', '風が吹く・・・'], ['a', '寒いな']]);
  same('（どうしよう……）アリス「あのね」', [['narrator', '（どうしよう……）'], ['a', 'あのね']]); same('アリス・ボブの二人。', [['narrator', 'アリス・ボブの二人。']]); same('昔、アリス「鏡の国」を読んだ。', [['narrator', '昔、アリス「鏡の国」を読んだ。']]);
  same('[アリス:笑顔] （小さく手を振って）「おはよう！」', [['narrator', '（小さく手を振って）'], ['a', 'おはよう！', '笑顔']]); same('アリス：（笑顔）「おはよう！」', [['a', 'おはよう！', '笑顔']]); same('アリス：（考え中）', [['a', '（考え中）']]);
  same('*アリス*「うん」', [['a', 'うん']]); same('*微笑んで*アリス「おはよう」', [['narrator', '微笑んで'], ['a', 'おはよう']]); same('（微笑んで）アリス「おはよう」', [['narrator', '（微笑んで）'], ['a', 'おはよう']]);
  for (const rule of ['＊＊＊', '＊　＊　＊', '◇◇◇', '◆', '☆ ☆ ☆', '～～～']) same(`アリス「待って\n${rule}\n翌朝。\n「うん」」`, [['a', '待って'], ['narrator', '翌朝。'], ['narrator', '「うん」」']]);
  same('アリス「待って\n風が吹いた。ボブ「うん」\n夜。', [['a', '待って'], ['narrator', '風が吹いた。'], ['b', 'うん'], ['narrator', '夜。']]);
});


test('a full erase forgets scene sharing including the reusable default connection', async () => {
  await stored(async (data) => {
    const keys = ['byobu:scene-own-prompt', 'byobu:scene-own-slots', 'byobu:scene-image-preset'];
    for (const key of keys) data.set(key, 'previous');
    noteSharedSettingsWipe();
    for (const key of keys) assert.equal(data.has(key), false);
  });
});

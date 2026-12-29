import assert from 'node:assert/strict';
import test from 'node:test';
import { assertSceneOutfits } from '../src/core/castManager.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { makePresetTemplate } from '../src/core/llmConfig.ts';
import { ownPrompt, parseSceneDraft, sceneMessages } from '../src/core/sceneFromImage.ts';
import { planStructure } from '../src/core/structurePlan.ts';

const script = () => ({ cast: { narrator: { name: '語り', slot: 0, voice: '' }, a: { name: 'アリス', slot: 1, voice: 'a', expressions: { normal: 'a.png', グー: 'b.png' } }, b: { name: 'ボブ', slot: 2, voice: 'b', expressions: { normal: 'c.png' } } }, initialCast: ['a'], lines: [{ lineId: 'l1', speaker: 'a', text: '1' }] });
const chat = (s) => parseChatReply(s, script()), text = (s) => chat(s).lines.map((l) => l.text).join('|');
const draft = (s, selected) => parseSceneDraft(s, script(), selected).map((r) => [r.speaker, r.text, ...(r.expression ? [r.expression] : [])]);

test('what is written right behind a mark that was never closed stays, whatever it begins with', () => {
  const marks = ['[[byobu:flag=mood:on', '[[byobu:motion=アリス:breath=2', '[[byobu:motion=アリス:breath=2,head=1.5', '[[byobu:motion=アリス:normal', '[[byobu:loc=bar', '[[byobu:axis=time:evening', '[[byobu:stat=hp:-5', '[[byobu:flga=mood:on', '[byobu:flag=mood:on', '【byobu:flag=mood:on', '［［byobu：flag＝mood：on'];
  for (const mark of marks) {
    for (const prose of ['彼は静かに笑った。', '（回想）', '——彼は笑った。', '──夜が明けた。', '「はい」', '雨']) assert.equal(text(mark + prose), prose, mark + prose);
    for (const sep of '」』）)：:・—〜／/;；.‥`*>-。！？…!?'.split('')) assert.ok(text(`${mark}${sep}彼は笑った。`).endsWith('彼は笑った。'), mark + sep);
    for (const sep of ['、', '，', ',', ' ', '　', '\n', '`', '**']) assert.match(text(`${mark}${sep}彼は笑った。`), /^\**彼は笑った。$/, mark + sep);
    assert.equal(text(`彼は${mark}笑った。`), '彼は笑った。'); assert.equal(chat(mark).directionsOnly, true, mark); assert.equal(chat(`${mark}]`).directionsOnly, true, mark);
  }
  for (const [said, left] of [['[[byobu:flag=mood:on、看板には営業中】', '看板には営業中】'], ['[byobu:flag=mood:on 彼は笑った。見出しは第一章】', '彼は笑った。見出しは第一章】'], ['【メモ：[[byobu:flag=mood:on 彼は笑った。】', '【メモ： 彼は笑った。】'], ['[[byobu:flag=mood:on、彼は笑った。]', '彼は笑った。]'], ['[[byobu:flag=mood:on、彼は笑った。]]', '彼は笑った。'], ['[[byobu:motion=アリス:breath=2、彼は笑った。]]', '彼は笑った。'], ['[[byobu:flga=mood:on 彼は笑った]]', '彼は笑った'], ['[[byobu:loc=図書館 彼は本を開いた。', '彼は本を開いた。'], ['[[byobu:flag=mood:on,he smiled.', 'he smiled.'], ['[[byobu:loc=bar そのまま彼は立ち上がり、窓を開けた。', 'そのまま彼は立ち上がり、窓を開けた。']]) assert.equal(text(said), left, said);
});
test('marks that are written well, or nearly, are still taken out whole', () => {
  for (const mark of ['[[byobu:image=bg.png,at=start]]', '[[byobu:motin=Alice Smith:head=1]]', '[[byobu:motion=A:breath=2、首=1.5]', '[[byobu:loc=古い 図書館]', '【byobu:loc=図書館】', '［［byobu：motion＝アリス：breath＝2］］', '`[[byobu:axis=mood:喜び]]`', '[[byobu:stat=memo:また会った。よかった。]]', '[[byobu:loc=図書館']) assert.equal(text(`${mark}\n本文`), '本文', mark);
  assert.deepEqual([chat('[[byobu:flag=mood:on\n]]彼は').stageSnapshot.flags, chat('[[byobu:stat=memo:会った。]]').stageSnapshot.stats, chat('[[byobu:motion=アリス:breath=2,head=1.5]]').stageSnapshot.motions], [{ mood: true }, { memo: '会った。' }, { 'a:breath': 2, 'a:head': 1.5 }]);
  for (const label of ['用語【byobu：屏風】を覚える。', '[byobu: この単語は屏風の意味です] と書いた', '設定は【byobu：場所】と書く。']) assert.equal(text(label), label);
  const from = performance.now(); text(`[[byobu:flag=${'a:'.repeat(20000)}`); text('[[byobu:motion=' + 'あ'.repeat(20000)); text('[[byobu:x=a'.repeat(3000)); assert.ok(performance.now() - from < 2000, 'no text takes forever');
});
test('a face may be written with blanks, wide brackets or a colon behind it', () => {
  for (const tag of ['[アリス:グー]', '[アリス: グー]', '[アリス：　グー ]', '［アリス：グー］', '[アリス:グー]：', '【アリス：グー】']) {
    if (!tag.startsWith('【')) assert.deepEqual(chat(`${tag}「はい」`).lines.map((l) => [l.speaker, l.text, l.emotion]), [['a', '「はい」', 'グー']], tag);
    for (const next of ['「はい」', '\n「はい」', '\nアリス「はい」', 'アリス：「はい」', '\n【アリス】「はい」']) assert.deepEqual(draft(tag + next), [['a', 'はい', 'グー']], tag + next);
  }
  assert.deepEqual(draft('アリス（グー）「はい」\nアリス（小声）「うん」\nアリス（十六歳）は笑った。'), [['a', 'はい', 'グー'], ['a', 'うん'], ['narrator', 'アリス（十六歳）は笑った。']]);
});
test('each part of an answer is said by the one it belongs to', () => {
  const same = (s, want, selected) => assert.deepEqual(draft(s, selected), want, s);
  same('アリス「長い話でね、\nまだ続くの」\n雪が降る。', [['a', '長い話でね、まだ続くの'], ['narrator', '雪が降る。']]); same('Alice\nアリス「It goes\non.」', [['narrator', 'Alice'], ['a', 'It goes on.']]);
  same('アリス「閉じ忘れ\nボブ「うん」\n雪が降る。', [['a', '閉じ忘れ'], ['b', 'うん'], ['narrator', '雪が降る。']]); same('アリス「閉じ忘れ\n雪が降る。\n\n夜。', [['a', '閉じ忘れ'], ['narrator', '雪が降る。'], ['narrator', '夜。']]);
  same('アリス「行こう」ボブ「うん」', [['a', '行こう'], ['b', 'うん']]); same('アリス「行こう」と彼女は言った。', [['a', '行こう'], ['narrator', 'と彼女は言った。']]); same('アリス「一」「二」。', [['a', '一'], ['a', '二']]); same('少女が「誰？」ボブ「俺だ」', [['narrator', '少女が「誰？」'], ['b', '俺だ']]);
  same('アリス「『本』の話？『うん』」', [['a', '『本』の話？『うん』']]); same('アリスが「やあ」と言った。\nアリスは笑った。', [['narrator', 'アリスが「やあ」と言った。'], ['narrator', 'アリスは笑った。']]);
  same('アリス:\n「一つ目」\n「二つ目」\n\n「誰？」', [['a', '一つ目'], ['a', '二つ目'], ['narrator', '「誰？」']]); same('アリス「前」\n\nアリス：\n\n「後」', [['a', '前'], ['a', '後']]);
  same('**1. アリス「はい」**\n１２．ボブ：寒いね\n（3）雪。\n3時の鐘。', [['a', 'はい'], ['b', '寒いね'], ['narrator', '雪。'], ['narrator', '3時の鐘。']]); same('アリス: "Hello"\n[アリス:グー]\n"Hi"', [['a', 'Hello'], ['a', 'Hi', 'グー']]);
  same('地の文：雪が降る。\n[地の文]\n夜。\n語り：静かだ。\nナレーション\n「声」', [['narrator', '雪が降る。'], ['narrator', '夜。'], ['narrator', '静かだ。'], ['narrator', '「声」']]);
  same('アリス「やあ」', [['narrator', 'アリス「やあ」']], []); same('ボブ「やあ」', [['b', 'やあ']], ['a']);
  const twins = script(); twins.cast.b.name = 'アリス'; const of = (selected) => parseSceneDraft('アリス「やあ」', twins, selected).map((r) => [r.speaker, r.text]); assert.deepEqual([of(['a']), of(['b']), of(['a', 'b'])], [[['a', 'やあ']], [['b', 'やあ']], [['narrator', 'アリス「やあ」']]]);
});
test('a face is for the next words, not for those after them', () => { assert.deepEqual(draft('[ボブ:normal]\n「一」\nボブ「二」'), [['b', '一', 'normal'], ['b', '二']]); });
test('a sound is one also when its brackets are not quite right', () => {
  const read = (s) => parseSceneDraft(s, script()).map((r) => [r.text, r.sounds.map((x) => `${x.prompt}/${x.seconds}`)]);
  assert.deepEqual(read('[[SE: whoosh left->right | 2]]\n風。'), [['風。', ['whoosh left->right/2']]]); assert.deepEqual(read('[[SE: door opening | 2\n風。'), [['風。', ['door opening/2']]]); assert.deepEqual(read('[[SE: door | 2\n]]\n風。'), [['風。', ['door/2']]]); assert.deepEqual(read('[[SE: door | 2 扉が開く。'), [['扉が開く。', ['door/2']]]);
  assert.deepEqual(read('[[AMB: soft rain\n雨。\n<<SE: bell | 1>>\n鐘。'), [['雨。', ['soft rain/10']], ['鐘。', ['bell/1']]]); assert.deepEqual(read('[[byobu:flag=mood:on\n]]窓が開く。\n[[byobu:flag=mood:on\n次の台詞。'), [['窓が開く。', []], ['次の台詞。', []]]);
});
test('that this window decides on form and length is said last, whichever prompts are used', () => {
  const preset = { ...makePresetTemplate('openai'), systemPrompt: '静かに。', phiPrompt: '選択肢を3つ。', customPrompts: [{ id: 's', label: 's', role: 'system', content: '3文で。', enabled: true, position: 'after_system' }] };
  const ask = (p, use) => sceneMessages({ script: script(), actors: ['a'], length: 'longer', dialogue: true, sounds: false, wish: '', before: '', language: '日本語', image: 'x', own: ownPrompt(p, { charName: '', userName: '' }, use) });
  const words = (m) => (typeof m.content === 'string' ? m.content : m.content[0].text), told = /ほかの指示に別の指定[\s\S]*「書き方」に従って[\s\S]*30行くらいです。$/;
  for (const [p, use] of [[preset, { system: true, slots: true }], [preset, { system: false, slots: true }], [{ ...preset, phiPrompt: '' }, { system: false, slots: true }], [preset, { system: true, slots: false }]]) { const all = ask(p, use); assert.match(words(all.at(-1)), told); assert.match(words(all.find((m) => m.role === 'user')), told); }
  assert.ok(!/出力の形/.test(JSON.stringify(ask(preset, { system: false, slots: false }))));
});
test('the clothes a hand of a game names dress nobody', () => {
  assertSceneOutfits({ scenes: [{ id: 's', actor: 'a', axes: [{ versus: true, options: [{ id: 'r', outfit: '浴衣' }] }] }] }, 'a', { outfits: { 浴衣: 'y' } }, {}, {});
});
test('a long scene goes in at once, exactly as line by line', () => {
  const base = script(); base.lines = Array.from({ length: 40 }, (_, i) => ({ lineId: `l${i}`, speaker: i % 2 ? 'a' : 'b', text: `${i}`, ...(i % 7 === 0 ? { art: { asset: 'c', endLine: Math.min(40, i + 5) } } : {}) }));
  base.sounds = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, kind: 'ambient', asset: 'x', start: i * 3 + 1, end: Math.min(40, i * 3 + 9), volume: 1, loop: true, enabled: true })); base.book = { base: {}, scenes: { 0: { a: 1 }, 9: { a: 2 }, 39: { a: 3 } }, lines: { 10: { b: 1 }, 11: { b: 2 } } };
  const rows = Array.from({ length: 25 }, (_, i) => ({ speaker: i % 3 ? 'narrator' : 'a', text: `n${i}` })), plain = (s) => JSON.parse(JSON.stringify(s, (k, v) => (k === 'lineId' && !/^l\d+$/.test(v) ? 'new' : v)));
  for (const [index, before] of [[0, true], [0, false], [9, false], [10, true], [22, false], [39, false]]) {
    let one = planStructure(base, index, { kind: 'insert', before, ...rows[0] }); const first = before ? index : index + 1; rows.slice(1).forEach((row, i) => { one = planStructure(one, first + i, { kind: 'insert', before: false, ...row }); });
    assert.deepEqual(plain(planStructure(base, index, { kind: 'scene', before, rows })), plain(one), `${index} ${before}`);
  }
  const big = script(); big.lines = Array.from({ length: 5000 }, (_, i) => ({ lineId: `l${i}`, speaker: 'a', text: `${i}` })); const from = performance.now(); planStructure(big, 2499, { kind: 'scene', before: false, rows: Array(600).fill({ speaker: 'a', text: 'x' }) }); assert.ok(performance.now() - from < 2000);
});

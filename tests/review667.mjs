import assert from 'node:assert/strict';
import test from 'node:test';
import { extrasIn, addExtras } from '../src/core/audienceExtras.ts';
import { assertSceneOutfits, planUpdateActor } from '../src/core/castManager.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { DEFAULT_SYSTEM_PROMPT, makePresetTemplate } from '../src/core/llmConfig.ts';
import { clampChars, hasOwnSlots, hasOwnSystem, MAX_SCENE_ROWS, ownPrompt, parseSceneDraft, sceneLines, sceneMessages, sceneTokens } from '../src/core/sceneFromImage.ts';
import { planStructure } from '../src/core/structurePlan.ts';

const script = () => ({ cast: { narrator: { name: '地の文', slot: 0, voice: '' }, a: { name: 'アリス', slot: 1, voice: 'a', expressions: { normal: 'a.png', グー: 'b.png' } }, b: { name: 'ボブ', slot: 2, voice: 'b', expressions: { normal: 'c.png' } } }, initialCast: ['a'], lines: [{ lineId: 'l1', speaker: 'a', text: '1' }] });
const ask = (more = {}) => ({ script: script(), actors: ['a'], length: 'usual', dialogue: true, sounds: true, wish: '', before: '', language: '日本語', image: 'data:x', ...more });
const preset = (more = {}) => ({ ...makePresetTemplate('openai'), ...more });
const slot = (content, position, more = {}) => ({ id: content, label: content, role: 'system', content, enabled: true, position, ...more });

test('the author’s own prompt goes first, and the form of the lines stays what can be read', () => {
  const p = preset({ systemPrompt: ' {{char}}の世界。{{user}}には触れない。{{getvar::x}} ', phiPrompt: '3文で。', customPrompts: [slot('後', 'before_history', { role: 'user' }), slot('先', 'after_system'), slot('止', 'after_system', { enabled: false }), slot(' ', 'after_system')] });
  const macros = { charName: '雪の庭', userName: '旅人', vars: { x: '$1' } }, own = ownPrompt(p, macros, { system: true, slots: true });
  assert.deepEqual(own, { system: '雪の庭の世界。旅人には触れない。$1', slots: [{ role: 'system', content: '先' }, { role: 'user', content: '後' }], phi: '3文で。' });
  const all = sceneMessages(ask({ own })); assert.deepEqual(all.map((m) => m.role), ['system', 'system', 'user', 'user', 'system']);
  assert.ok(all[0].content.startsWith(own.system)); assert.match(all[0].content, /作者の指示[\s\S]*書き方:[\s\S]*名前「台詞」[\s\S]*8行くらい[\s\S]*\[\[SE:/); assert.ok(!all[0].content.includes('あなたは小説と音声劇の書き手です')); assert.match(all[4].content, /^3文で。[\s\S]*最初の「書き方」に従って[\s\S]*8行くらい/); assert.equal(all[3].content[1].type, 'image_url');
  assert.match(sceneMessages(ask({ own, before: '雪。' }))[0].content, /文体は作者の指示を優先/); assert.match(sceneMessages(ask({ before: '雪。' }))[0].content, /文体を合わせ、その続き/);
  assert.deepEqual(ownPrompt(p, macros, { system: false, slots: false }), { system: '', slots: [], phi: '' });
  assert.deepEqual(sceneMessages(ask({ own: ownPrompt(p, macros, { system: false, slots: false }) })), sceneMessages(ask())); assert.equal(sceneMessages(ask()).length, 2);
  assert.deepEqual([preset(), preset({ systemPrompt: ' ' }), p].map(hasOwnSystem), [false, false, true]); assert.equal(preset().systemPrompt, DEFAULT_SYSTEM_PROMPT); assert.deepEqual([preset(), preset({ phiPrompt: 'x' }), preset({ customPrompts: [slot('x', 'after_system', { enabled: false })] }), undefined].map(hasOwnSlots), [false, true, false, false]);
});
test('a length may be asked for in characters, with room for the answer', () => {
  const of = (more) => sceneMessages(ask(more))[0].content;
  assert.match(of({ length: 'chars', chars: 6000 }), /6000文字くらい（150行くらい）[\s\S]*切り上げたりせず[\s\S]*全部で12つまで/); assert.match(of({ length: 'longer' }), /30行くらい[\s\S]*全部で6つまで/); assert.match(of({}), /8行くらい[\s\S]*全部で3つまで/); assert.ok(!of({}).includes('切り上げ'));
  assert.deepEqual([clampChars(5), clampChars(99999), clampChars(0), clampChars(NaN), clampChars(1234.4)], [100, 15000, 2000, 2000, 1234]); assert.equal(sceneLines('chars', 100), 3);
  assert.deepEqual([sceneTokens(1024, 'usual'), sceneTokens(8192, 'chars', 2000), sceneTokens(1024, 'chars', 6000), sceneTokens(1024, 'chars', 15000), sceneTokens(32768, 'short')], [2048, 8192, 13024, 31024, 32768]);
  const wish = 'あ'.repeat(5000); assert.ok(sceneMessages(ask({ wish }))[1].content[0].text.includes(wish), 'nothing is cut off silently');
});
test('a long scene is read and put in whole', () => {
  const rows = parseSceneDraft(Array.from({ length: 400 }, (_, i) => `${i + 1}. ${i % 2 ? 'アリス「はい」' : '雪が降る。'}`).join('\n'), script());
  assert.equal(rows.length, 400); assert.deepEqual([rows[398].text, rows[399].speaker], ['雪が降る。', 'a']); assert.equal(parseSceneDraft('文。\n'.repeat(900), script()).length, MAX_SCENE_ROWS);
  const big = script(); big.lines = Array.from({ length: 600 }, (_, i) => ({ lineId: `l${i}`, speaker: 'a', text: `${i}` })); const from = performance.now();
  const next = planStructure(big, 299, { kind: 'scene', before: false, rows: rows.map(({ speaker, text }) => ({ speaker, text })), cg: 'p.png' }), took = performance.now() - from;
  assert.equal(next.lines.length, 1000); assert.deepEqual([next.lines[300].art, next.lines[700].text], [{ asset: 'p.png', endLine: 700 }, '300']); assert.ok(took < 5000, `${took} ms`); console.log(`400 lines into 600: ${Math.round(took)} ms`);
});
test('who speaks and with which face may stand on the line before', () => {
  const read = (s) => parseSceneDraft(s, script()).map((r) => [r.speaker, r.text, r.expression ?? '', r.sounds.length]);
  assert.deepEqual(read('[アリス:グー]\n「いらっしゃい」'), [['a', 'いらっしゃい', 'グー', 0]]); assert.deepEqual(read('[アリス：グー]\n\n[[SE: door | 1]]\n『やあ』\n「誰？」'), [['a', 'やあ', 'グー', 1], ['a', '誰？', 'グー', 0]]);
  assert.deepEqual(read('[ボブ]\n雨が降る。\n「誰？」'), [['narrator', '雨が降る。', '', 0], ['narrator', '「誰？」', '', 0]]); assert.deepEqual(read('【アリス】「はい」\n【ボブ】\n「うん」\n【夜】静かだ。\n【ユナ】「え」'), [['a', 'はい', '', 0], ['b', 'うん', '', 0], ['narrator', '【夜】静かだ。', '', 0], ['narrator', '【ユナ】「え」', '', 0]]);
});
test('no sentence is lost to a mark without its brackets, however it goes on', () => {
  const read = (s) => { const p = parseChatReply(s, script()); return [p.lines.map((l) => l.text).join('|'), p.stageSnapshot.motions ?? {}, p.stageSnapshot.flags ?? {}, !!p.directionsOnly]; };
  for (const sep of ['、', ' ', '，', '\n']) for (const mark of ['[[byobu:motion=アリス:breath=2', '[[byobu:flag=mood:on']) assert.deepEqual(read(`${mark}${sep}彼は笑った。`), ['彼は笑った。', {}, {}, false], mark + sep);
  assert.equal(read('そして[[byobu:flag=mood:on、彼は笑った。')[0], 'そして、彼は笑った。'); assert.equal(read('[[byobu:flag=mood:on！彼は笑った。')[0], '！彼は笑った。');
  assert.deepEqual(read('[[byobu:flag=mood:on\n]]彼は笑った。'), ['彼は笑った。', {}, { mood: true }, false]); assert.deepEqual(read('[[byobu:motion=アリス:breath=2,head=1.5\n]] 彼は笑った。'), ['彼は笑った。', { 'a:breath': 2, 'a:head': 1.5 }, {}, false]);
  assert.deepEqual(read('[[byobu:motion=アリス:breath=2\nアリス「消えない」\n[[byobu:motion=ボブ:head=2]]'), ['「消えない」', { 'b:head': 2 }, {}, false]);
});
test('an outfit that a scene gives to wear is not taken away', () => {
  const s = script(); s.cast.a.outfits = { 浴衣: 'y', 制服: 'z' }; const world = { scenes: [{ id: 's', label: '縁日', actor: 'a', axes: [{ options: [{ id: 'o', label: '着替える', outfit: '浴衣' }] }] }, { id: 't', actor: 'b', axes: [{ options: [{ outfit: '制服' }] }] }, null] };
  const save = (outfits, outfitMotionSources) => { const input = { name: 'アリス', slot: 1, outfits, outfitMotionSources }; assertSceneOutfits(world, 'a', s.cast.a, planUpdateActor(s, 'a', input).script.cast.a, input); };
  assert.throws(() => save({ 制服: 'z' }, { 制服: '制服' }), /浴衣.*縁日.*着替える/); save({ 浴衣: 'y' }, { 浴衣: '浴衣' }); save({ ゆかた: 'y', 制服: 'z' }, { ゆかた: '浴衣', 制服: '制服' }); save({ 浴衣: 'new', 制服: 'z' }, { 浴衣: null, 制服: '制服' }); assert.throws(() => save({ 浴衣: 'z' }, { 浴衣: '制服' }), /浴衣/); assertSceneOutfits(undefined, 'a', s.cast.a, s.cast.a, {});
});
test('the narrator is not counted, and has nothing to take along', () => {
  const card = { data: { extensions: { byobu: script() } } }; card.data.extensions.byobu.cast.narrator.imagePrompt = 'x'; card.data.extensions.byobu.cast.a.imagePrompt = 'y'; const copy = structuredClone(card); for (const a of Object.values(copy.data.extensions.byobu.cast)) delete a.imagePrompt;
  assert.deepEqual(extrasIn(card).prompts, ['アリス']); const { cast } = addExtras(copy, card, { prompts: true }).data.extensions.byobu; assert.deepEqual([cast.a.imagePrompt, cast.narrator.imagePrompt], ['y', undefined]);
});

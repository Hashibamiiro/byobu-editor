import assert from 'node:assert/strict';
import test from 'node:test';
import { appearanceAt, dressedFor, renameWorn, wearKey, wearValue, wornBy } from '../src/core/appearance.ts';
import { planUpdateActor, renameOutfitsInScenes, renameOutfitsOn } from '../src/core/castManager.ts';
import { cueAt } from '../src/core/curtain.ts';
import { sendChatCompletion } from '../src/core/llmClient.ts';
import { motionOf } from '../src/core/outfitMotion.ts';
import { clampSeconds, linesBefore, parseSceneDraft, sceneMessages, soundSlug } from '../src/core/sceneFromImage.ts';
import { applyStructureAudioChange, planStructureAudioRows, remapStructureCursor } from '../src/core/structureAudio.ts';
import { inferStructureChange } from '../src/core/structureHistory.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { confirmPicks, pickOption, startPlay, stepsFor, tellOf } from '../src/core/worldScene.ts';

const line = (n, more = {}) => ({ lineId: `l${n}`, speaker: 'a', text: `${n}`, ...more });
const script = (more = {}) => ({ cast: { narrator: { name: '地の文', slot: 0, voice: '' }, a: { name: 'アリス', slot: 1, voice: 'a', expressions: { normal: 'a.png', 笑顔: 'b.png' } }, b: { name: 'ボブ', slot: 2, voice: 'b', expressions: { normal: 'c.png' } } }, initialCast: ['a'], lines: [1, 2, 3, 4].map((n) => line(n)), ...more });

/* ---------- a scene from a picture ---------- */
test('what a model writes becomes lines, sounds where they start', () => {
  const rows = parseSceneDraft('<think>[[SE: no | 1]]\nアリス「違う」</think>\n```\n[[AMB: soft rain on a roof | 12秒]]\n雨が窓を叩いていた。\n\n[[SE: door creaks | 2.5]]\n[アリス:笑顔] 「いらっしゃい」\n**ボブ**\n「やあ」\n- ボブ：寒いね\n[[SE: cup on a table]] 湯気が立つ。\n3時の鐘が鳴る。\n知らない人「誰？」\n```\n［［効果音：bell rings｜4］］', script());
  assert.deepEqual(rows.map((r) => [r.speaker, r.text, r.expression ?? '', r.sounds.map((s) => [s.prompt, s.seconds, !!s.ambient])]), [
    ['narrator', '雨が窓を叩いていた。', '', [['soft rain on a roof', 12, true]]], ['a', 'いらっしゃい', '笑顔', [['door creaks', 2.5, false]]], ['b', 'やあ', '', []], ['b', '寒いね', '', []],
    ['narrator', '湯気が立つ。', '', [['cup on a table', 3, false]]], ['narrator', '3時の鐘が鳴る。', '', []], ['narrator', '知らない人「誰？」', '', [['bell rings', 4, false]]]]);
  for (const nothing of ['', '   ', '[[SE: x | 1]]', '```\n```', '---', null]) assert.deepEqual(parseSceneDraft(nothing, script()), []);
  assert.equal(parseSceneDraft(Array(700).fill('文。').join('\n'), script()).length, 600); assert.equal(parseSceneDraft(Array(30).fill('[[SE: a | 99]]\n文。').join('\n'), script()).flatMap((r) => r.sounds).length, 24);
  assert.deepEqual([clampSeconds(99), clampSeconds(0), clampSeconds(NaN), clampSeconds(0.1), soundSlug('A Door, creaks slowly open'), soundSlug('扉')], [22, 3, 3, 0.5, 'se_a_door_creaks_slowly', 'se_sound']);
});
test('the model is sent the picture, and of the characters only what may be sent', () => {
  const s = script(); Object.assign(s.cast.a, { guestProfile: '一人称はわたくし', shareGuestProfile: true, imagePrompt: 'TAGS' }); s.cast.b.guestProfile = 'SECRET';
  const ask = { script: s, actors: ['a', 'b', 'gone', '__proto__'], length: 'short', dialogue: true, sounds: true, wish: '静かに', before: linesBefore(s, 2), language: '日本語', image: 'data:image/jpeg;base64,AAAA' };
  const [system, user] = sceneMessages(ask), words = user.content[0].text; assert.deepEqual(user.content[1], { type: 'image_url', image_url: { url: ask.image } });
  assert.match(words, /アリス[\s\S]*表情: 笑顔[\s\S]*わたくし[\s\S]*ボブ[\s\S]*アリス「1」\nアリス「2」[\s\S]*静かに/); assert.ok(!/SECRET|TAGS|gone/.test(words + system.content)); assert.match(system.content, /4行くらい/); assert.match(system.content, /\[\[SE:/);
  const [plain, bare] = sceneMessages({ ...ask, dialogue: false, sounds: false, before: '', actors: [] }); assert.ok(!/SE:|名前「台詞」/.test(plain.content)); assert.match(plain.content, /日本語で書く/); assert.ok(!bare.content[0].text.includes('直前の本文'));
  assert.equal(linesBefore(s, 0), '');
});
test('it is sent in the usual form', async () => {
  let body; const fetchImpl = async (_u, init) => { body = JSON.parse(init.body); return new Response(JSON.stringify({ choices: [{ message: { content: '雨。' } }] }), { headers: { 'content-type': 'application/json' } }); };
  await sendChatCompletion({ preset: { baseUrl: 'http://127.0.0.1:1/v1', model: 'm', stream: false }, apiKey: '', messages: sceneMessages({ script: script(), actors: [], length: 'usual', dialogue: true, sounds: false, wish: '', before: '', language: '日本語', image: 'data:x' }), fetchImpl });
  assert.deepEqual(body.messages[1].content.map((c) => c.type), ['text', 'image_url']);
});
test('a scene goes in as one: lines, sounds and picture, and everything behind it moves on', () => {
  const s = script({ sounds: [{ id: 'x', kind: 'bgm', asset: 'm.mp3', start: 1, end: 4, volume: 50, loop: true, enabled: true }, { id: 'y', kind: 'se', asset: 'n.mp3', start: 3, end: 3, volume: 50, loop: false, enabled: true }], book: { base: {}, scenes: { 2: { a: 1 } }, lines: { 0: { b: 1 } } } }); s.lines[2].art = { asset: 'cg', endLine: 4 }; const before = structuredClone(s);
  const op = { kind: 'scene', before: false, cg: 'pic.png', rows: [{ speaker: 'narrator', text: '雨。', sounds: [{ asset: 'rain.mp3', ambient: true }] }, { speaker: 'b', text: 'やあ', expression: 'ない' }, { speaker: 'a', text: 'どうぞ', expression: '笑顔', sounds: [{ asset: 'door.mp3' }] }] };
  const next = planStructure(s, 1, op); assert.deepEqual(s, before); assert.deepEqual(next.lines.map((l) => l.text), ['1', '2', '雨。', 'やあ', 'どうぞ', '3', '4']); assert.equal(new Set(next.lines.map((l) => l.lineId)).size, 7);
  assert.deepEqual([next.lines[2].art, next.lines[5].art, next.lines[3].expression, next.lines[4].expression], [{ asset: 'pic.png', endLine: 5 }, { asset: 'cg', endLine: 7 }, undefined, '笑顔']); assert.deepEqual(next.book.scenes, { 5: { a: 1 } });
  assert.deepEqual(next.sounds.map((t) => [t.kind, t.asset, t.start, t.end, t.loop]), [['bgm', 'm.mp3', 1, 7, true], ['se', 'n.mp3', 6, 6, false], ['ambient', 'rain.mp3', 3, 5, true], ['se', 'door.mp3', 5, 5, false]]);
  const change = inferStructureChange(s, next, 1, op); assert.deepEqual(change, { kind: 'insert', position: 2, count: 3 });
  assert.deepEqual([0, 1, 2, 3].map((n) => remapStructureCursor(n, change, 7)), [0, 1, 5, 6]);
  assert.throws(() => planStructure(s, 2, op), /別のCG/); assert.equal(planStructure(s, 2, { ...op, cg: undefined }).lines[2].art.endLine, 7); assert.throws(() => planStructure(s, 1, { ...op, rows: [] }), /行がありません/); assert.throws(() => planStructure(s, 1, { ...op, rows: [{ speaker: 'zz', text: 'x' }] }), /話者/);
  const one = planStructure(s, 3, { ...op, rows: op.rows.slice(0, 1) }); assert.deepEqual(one.lines[4].art, { asset: 'pic.png' }); assert.equal(cueAt(one.lines, 4).end, 4); assert.deepEqual(inferStructureChange(s, one, 3, { ...op, rows: op.rows.slice(0, 1) }), { kind: 'insert', position: 4 });
  const bare = script(); delete bare.cast.narrator; assert.equal(planStructure(bare, 0, op).cast.narrator.name, '地の文');
});
test('voices that were made stay with their lines', () => {
  const take = (n) => ({ id: `t${n}`, line: n, text: 'x', voice: 'v', created: 1 }), enc = (s) => new TextEncoder().encode(s).buffer, change = { kind: 'insert', position: 1, count: 3 };
  const state = { takes: [take(0), take(1), take(3)], choices: new Map([[1, 't1']]), detachedChoices: new Map([[3, 't3']]), staleLines: new Set([0, 1]), notes: new Map(), saved: new Set(['choice:1', 'choice:0']), temporary: new Map(), persistedChoices: new Map([[1, 't1']]) };
  applyStructureAudioChange(state, change); assert.deepEqual([state.takes.map((t) => t.line), [...state.choices], [...state.detachedChoices], [...state.staleLines], [...state.saved], [...state.persistedChoices]], [[0, 4, 6], [[4, 't1']], [[6, 't3']], [0, 4], ['choice:4', 'choice:0'], [[4, 't1']]]);
  const noRows = planStructureAudioRows([], 4, change, 'w'); assert.deepEqual([noRows.puts, noRows.deletes], [[], []]); assert.throws(() => planStructureAudioRows([], 4, { ...change, count: 0 }, 'w')); void enc;
});

/* ---------- the reviews of 6.6.4 ---------- */
test('an outfit with a new name takes along what names it, and one in use is not taken away', () => {
  const s = script(); s.cast.a.outfits = { 浴衣: 'y.png', 制服: 'z.png' }; s.lines[1].looks = { a: { outfit: '浴衣' } }; s.lines[2].looks = { b: { outfit: '浴衣' } }; s.lines[3].outfit = '浴衣';
  const save = (outfits, sources) => planUpdateActor(s, 'a', { name: 'アリス', slot: 1, expressions: s.cast.a.expressions, outfits, ...(sources ? { outfitMotionSources: sources } : {}) }).script;
  const got = save({ ゆかた: 'y.png', 制服: 'z.png' }, { ゆかた: '浴衣', 制服: '制服' }); assert.deepEqual([got.lines[1].looks.a.outfit, got.lines[2].looks.b.outfit, got.lines[3].outfit], ['ゆかた', '浴衣', 'ゆかた']);
  assert.throws(() => save({ 制服: 'z.png' }, { 制服: '制服' }), /「浴衣」は台本の2・4行目/); assert.throws(() => save({ ゆかた: 'y.png' }), /2・4行目/);
  assert.equal(save({ 浴衣: 'new.png', 制服: 'z.png' }, { 浴衣: null, 制服: '制服' }).lines[1].looks.a.outfit, '浴衣', 'another picture under the same name'); assert.throws(() => save({ 浴衣: 'z.png' }, { 浴衣: '制服' }), /使われている/);
  const world = { scenes: [{ actor: 'a', axes: [{ options: [{ outfit: '浴衣' }, {}] }] }, { actor: 'b', axes: [{ options: [{ outfit: '浴衣' }] }] }, null] }, to = new Map([['浴衣', '制服'], ['制服', '浴衣']]);
  assert.equal(renameOutfitsInScenes(world, 'a', to), true); assert.deepEqual([world.scenes[0].axes[0].options[0].outfit, world.scenes[1].axes[0].options[0].outfit], ['制服', '浴衣']); assert.equal(renameOutfitsInScenes(undefined, 'a', to), false);
  const old = { speaker: 'b', looks: { a: { outfit: '制服' } } }; assert.equal(renameOutfitsOn(old, 'a', to), true); assert.equal(old.looks.a.outfit, '浴衣'); assert.equal(renameOutfitsOn({ speaker: 'a' }, 'a', to), false);
  const axes = { mood: 'x', [wearKey('a')]: wearValue('浴衣'), [wearKey('b')]: wearValue('浴衣') }; assert.deepEqual(renameWorn(axes, 'a', to), { ...axes, [wearKey('a')]: wearValue('制服') }); assert.equal(renameWorn(axes, 'c', to), axes);
});
test('the usual clothes can be put on for now, over what the script says', () => {
  const s = script(); s.cast.a.outfits = { 浴衣: 'y.png' }; s.lines[0].looks = { a: { outfit: '浴衣' } };
  assert.deepEqual([wornBy(s, 1, 'a'), wornBy(s, 1, 'a', ''), wornBy(s, 1, 'a', undefined, ''), wornBy(s, 1, 'a', '', '浴衣')], ['浴衣', '', '', '']); assert.equal(appearanceAt(dressedFor(s, 1, { a: '' }), 1, 'a').outfit, undefined);
});
test('one picture for two outfits, or for one and the usual clothes, moves as what is worn', () => {
  const a = { expressions: { normal: 'n.png' }, outfits: { 夏: 'n.png', 冬: 'n.png', 春: 's.png' }, motion: { breath: 1.1 }, outfitMotions: { 夏: { breath: 1.5 }, 冬: { breath: 3 }, 春: { breath: 2 } } };
  assert.deepEqual([motionOf(a, 'n.png', '夏'), motionOf(a, 'n.png', '冬'), motionOf(a, 'n.png', ''), motionOf(a, 's.png', '冬'), motionOf(a, 's.png')].map((m) => m.breath), [1.5, 3, 1.1, 2, 2]);
});
test('a cup is sipped from before it is poured away, in words, sound and state', () => {
  const scene = { id: 's', label: 's', actor: 'a', backdrop: '', axes: [{ id: 'tea', label: '茶', act: true, options: [{ id: 'sencha', label: '煎茶' }] }, { id: 'away', label: '捨てる', act: true, after: 'tea', options: [{ id: 'pour', label: '捨てる', tell: '{after}を捨てる。', steps: [{ line: '捨てた' }] }] }, { id: 'drink', label: '飲む', act: true, after: 'tea', options: [{ id: 'sip', label: '一口', stays: true, tell: '{after}を飲む。', steps: [{ line: '飲んだ' }] }] }].map((x) => ({ dock: 'left', applyMode: 'confirm', ...x })) };
  let play = confirmPicks(scene, pickOption(scene, startPlay(scene), 'tea', 'sencha')); play = pickOption(scene, pickOption(scene, play, 'away', 'pour'), 'drink', 'sip'); const picks = play.preview;
  assert.deepEqual(Object.keys(picks).sort(), ['away', 'drink']); assert.equal(tellOf(scene, picks, play), '煎茶を飲む。\n煎茶を捨てる。'); assert.deepEqual(stepsFor(scene, play, picks, false).map((s) => s.line), ['飲んだ', '捨てた']);
  const next = confirmPicks(scene, play); assert.equal(next.chosen.tea, undefined); assert.equal(next.since.drink.sip, 1);
});

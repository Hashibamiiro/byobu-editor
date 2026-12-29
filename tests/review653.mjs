// Findings of the independent 6.5.2 reviews, and changing a chat afterwards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { isStandardOllamaCloud, makePresetTemplate, sanitizePreset } from '../src/core/llmConfig.ts';
import { buildPromptPipeline, cardPromptOf } from '../src/core/promptPipeline.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
import { addVariant, carrySnapshot, CONTINUE_PROMPT, isCut, isSummarized, joinContinuation, removeMessage, rewindSession, rewriteMessage, withMessageIds } from '../src/core/chatEdit.ts';

const cast = { narrator: { name: '地の文', slot: 0, voice: 'n' }, a: { name: 'ヤンタリ', slot: 1, voice: 'v' } };
const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
const script = (order, first, end) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: order.map((n) => ({ lineId: `l${n}`, speaker: 'a', text: `${n}`, ...(n === first ? { art: { asset: 'rain', endLine: end } } : {}) })) });
const covers = (s) => s.lines.flatMap((l, i) => (l.art ? s.lines.slice(i, l.art.endLine ?? i + 1).map((x) => x.lineId) : []));

test('a picture brought back stops at a line that was moved in between', () => {
  const before = script([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 5, 7);
  const record = { ...planLineTrashArchive('w', before, 4, [], drop).metadata, id: 't', created: 1 };
  const back = (order, slot) => covers(planLineTrashRestore('w', record, [], { ...before, lines: script(order).lines }, slot, [], undefined, []).script);
  assert.deepEqual(back([4, 6, 1, 2, 3, 7, 8, 9, 10], 1), ['l5', 'l6']);
  assert.deepEqual(back([4, 1, 2, 3, 6, 7, 8, 9, 10], 1), ['l5']);
  assert.deepEqual(back([1, 2, 3, 4, 6, 7, 8, 9, 10], 4), ['l5', 'l6', 'l7']);
  // A line written since then belongs to the picture, as before.
  assert.deepEqual(back([1, 2, 3, 4, 11, 6, 7, 8, 9, 10], 4), ['l5', 'l11', 'l6', 'l7']);
});

test('slashes at the end of the address do not hide the help for Ollama', () => {
  const p = (baseUrl) => ({ ...makePresetTemplate('ollama-cloud'), baseUrl });
  for (const end of ['/v1', '/v1/', '/v1//', '/v1/chat/completions///']) assert.equal(isStandardOllamaCloud(p(`http://127.0.0.1:11434${end}`)), true, end);
  assert.equal(isStandardOllamaCloud(p('http://127.0.0.1:1234/v1//')), false);
});

const preset = (max, out = 256) => ({ id: 'p', name: 'p', baseUrl: '', model: '', temperature: 0, maxTokens: out, maxContextTokens: max, stream: false, systemPrompt: 'S', customPrompts: [], phiPrompt: '' });
const talk = (n, size = 100) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i}:${'あ'.repeat(size)}` }));
const build = (max, extra) => buildPromptPipeline({ preset: preset(max), stageTagGuide: false, history: [], userInput: 'やあ', ...extra });
const all = (r) => r.messages.map((m) => m.content).join('\n');

test('a long card is sent whole when it fits, and says so when not', () => {
  const card = { description: `${'説'.repeat(12000)}終`, scenario: `${'場'.repeat(6000)}了`, personality: '気さく' };
  const whole = build(65536, { cardPrompt: card });
  assert.equal(whole.cardCut, false);
  for (const s of [card.description, card.scenario, card.personality]) assert.ok(all(whole).includes(s));
  const part = build(8192, { cardPrompt: card, history: talk(4) });
  assert.equal(part.cardCut, true); assert.equal(part.fixedTokensExceededBy, 0);
  assert.ok(all(part).includes('気さく') && all(part).includes('説説') && all(part).includes('場場'));
  assert.ok(part.messages.some((m) => m.role === 'assistant'), 'the chat still has room');
});

test('sample dialogue teaches the voice and never crowds out the chat', () => {
  const cardPrompt = cardPromptOf({ description: 'd', mes_example: '<START>\n{{user}}: やあ\n{{char}}: よう\n<START>\n{{char}}: またな' });
  const text = all(build(8192, { cardPrompt, workName: '宿' }));
  assert.match(text, /【会話例】[\s\S]*よう\n---\n[\s\S]*またな/);
  assert.doesNotMatch(text, /<START>|\{\{char\}\}/);
  assert.doesNotMatch(all(buildPromptPipeline({ preset: { ...preset(8192), includeCardPrompt: false }, history: [], userInput: 'a', cardPrompt })), /会話例/);
  const long = { cardPrompt: { examples: '見本の台詞です。\n'.repeat(5000) }, history: talk(200) };
  const kept = (r) => r.messages.filter((m) => /^\d+:/.test(m.content)).length;
  assert.ok(kept(build(16384, long)) > kept(build(16384, { history: talk(200) })) * 0.7);
  assert.equal(cardPromptOf(null), undefined);
  assert.equal(cardPromptOf({ mes_example: 5 }).examples, undefined);
});

test('the first message sent is told, counting messages a rule has emptied', () => {
  const history = talk(60); history[3] = { role: 'assistant', content: '   ' };
  const r = build(4096, { history });
  const first = r.messages.find((m) => /^\d+:/.test(m.content));
  assert.ok(r.historyStart > 3); assert.equal(history[r.historyStart].content, first.content);
  assert.equal(build(65536, { history }).historyStart, 0);
});

test('a reply that is to go on is asked for in the last word', () => {
  const r = buildPromptPipeline({ preset: { ...preset(8192), phiPrompt: 'PHI' }, stageTagGuide: false, history: talk(2), continueReply: true, worldState: '場所：宿' });
  assert.deepEqual(r.messages.at(-1), { role: 'user', content: CONTINUE_PROMPT });
  assert.ok(r.messages.some((m) => m.content.startsWith('1:')));
});

test('a continuation joins where the reply stopped', () => {
  const cases = [['「今日は', 'いい天気」', '「今日はいい天気」'], ['終わった。', '次の朝。', '終わった。\n次の朝。'], ['a', '\n\nb', 'a\nb'],
    ['I will', ' go', 'I will go'], ['I will', 'go', 'I will go'], ['彼女は静かに笑ってから', '静かに笑ってから、頷いた', '彼女は静かに笑ってから、頷いた'],
    ['x\nそう', 'そうだね', 'x\nそうだね'], ['a', '  ', 'a']];
  for (const [a, b, out] of cases) assert.equal(joinContinuation(a, b), out, `${a} + ${b}`);
});

const chat = () => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 'チャット 1', updatedAt: 1, fmIndex: 0, scriptstate: {},
  messages: Array.from({ length: 10 }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'char' : 'user', data: `${i}` })),
  worldManualEvents: [{ atMessageId: null, axes: { x: '0' } }, { atMessageId: 'm3', axes: { x: '3' } }, { atMessageId: 'm7', axes: { x: '7' } }],
  backdropEvents: [{ id: 'b', atMessageId: 'm5', cue: { op: 'reset' } }],
  memory: { revision: 1, clearRevision: 0, summarizedUpTo: 8, chunks: [
    { id: 'c1', summary: '前', keywords: [], importance: 3, pinned: false, fromIndex: 0, toIndex: 3, createdAt: 1 },
    { id: 'c2', summary: '後', keywords: [], importance: 3, pinned: false, fromIndex: 4, toIndex: 7, createdAt: 1 },
    { id: 'c3', summary: '手書き', keywords: [], importance: 3, pinned: true, fromIndex: 0, toIndex: 0, createdAt: 1 }] } });

test('going back takes along what was chosen and remembered later', () => {
  const told = chat(); told.messages[5].sentFrom = ['m2']; told.messages[9].sentFrom = ['m8'];
  const s = rewindSession(told, 6);
  assert.equal(s.messages.length, 6);
  assert.deepEqual(s.worldManualEvents.map((e) => e.axes.x), ['0', '3']);
  assert.equal(s.backdropEvents.length, 1);
  assert.deepEqual(s.memory.chunks.map((c) => c.id), ['c1', 'c3']);
  assert.equal(s.memory.summarizedUpTo, 4); assert.equal(s.memory.clearRevision, 1); assert.deepEqual(s.messages.map((m) => m.sentFrom).filter(Boolean), [['m2']]);
  assert.equal(chat().messages.length, 10);
});

test('one message less moves everything behind it, and keeps what was chosen there', () => {
  const told = chat(); told.messages[9].sentFrom = ['m3'];
  const s = removeMessage(told, 3);
  assert.deepEqual(s.messages.map((m) => m.id), ['m0', 'm1', 'm2', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9']);
  assert.deepEqual(s.worldManualEvents.map((e) => e.atMessageId), [null, 'm2', 'm7']);
  assert.deepEqual(s.messages.at(-1).sentFrom, ['m4']); assert.equal(s.memory.summarizedUpTo, 7);
  assert.deepEqual(s.memory.chunks.map((c) => [c.fromIndex, c.toIndex]), [[0, 2], [3, 6], [0, 0]]);
  assert.equal(removeMessage(chat(), 0).worldManualEvents[0].atMessageId, null);
  let all = chat(); while (all.messages.length) all = removeMessage(all, 0);
  assert.ok(all.memory.chunks.every((c) => c.fromIndex >= 0 && c.toIndex >= c.fromIndex)); assert.equal(all.memory.summarizedUpTo, 0);
  assert.ok(isSummarized(chat(), 7) && !isSummarized(chat(), 8));
  assert.ok(withMessageIds([{ role: 'user', data: 'x' }])[0].id);
});

test('variants keep their own text, stage and end', () => {
  const first = { id: 'm', role: 'char', data: 'a', swipes: ['a'], activeSwipe: 0, stageSnapshots: [{ emotions: { a: 'x' } }], cuts: [true] };
  const two = addVariant(first, 'ab', { emotions: {} }, false);
  assert.deepEqual([two.data, two.swipes, two.activeSwipe, two.cuts, isCut(two)], ['ab', ['a', 'ab'], 1, [true, false], false]);
  assert.equal(isCut({ ...two, activeSwipe: 0 }), true);
  const edited = rewriteMessage({ ...two, data: 'a', activeSwipe: 0 }, 'z', { emotions: { a: 'y' } });
  assert.deepEqual([edited.data, edited.swipes, edited.cuts, edited.stageSnapshots[0].emotions.a], ['z', ['z', 'ab'], undefined, 'y']);
  assert.deepEqual(rewriteMessage({ role: 'user', data: 'q', locationId: 'pin' }, 'r'), { role: 'user', data: 'r', locationId: 'pin' });
  // What a script engine added stays; what only the old text said goes.
  assert.deepEqual(carrySnapshot({ emotions: {}, axes: { t: 'old', lua: '1' }, location: 'luaPlace' }, { emotions: {}, axes: { t: 'old' } }, { emotions: { a: 'n' }, axes: { u: 'new' } }),
    { emotions: { a: 'n' }, axes: { u: 'new', lua: '1' }, location: 'luaPlace' });
});

test('a saved chat remembers which reply was cut', () => {
  const s = { ...chat(), messages: [{ id: 'q', role: 'user', data: 'q' }, { id: 'm', role: 'char', data: 'a', swipes: ['a', 'b'], activeSwipe: 0, cuts: [true, false] }] };
  assert.deepEqual(parseChatLog(JSON.parse(buildChatLog(s, 'w'))).messages[1].cuts, [true, false]);
});

test('new online presets send more; saved ones stay as they are', () => {
  for (const kind of ['ollama-cloud', 'openai', 'openrouter', 'deepseek']) assert.equal(sanitizePreset(makePresetTemplate(kind)).maxContextTokens, 65536);
  for (const kind of ['ollama-local', 'lmstudio']) assert.equal(sanitizePreset(makePresetTemplate(kind)).maxContextTokens, 16384);
  assert.equal(sanitizePreset({ id: 'old' }).maxContextTokens, 16384);
});

test('the new words are translated', () => {
  const dict = JSON.parse(readFileSync(new URL('../src/i18n/dict/review653.json', import.meta.url), 'utf8'));
  for (const [ja, list] of Object.entries(dict)) {
    assert.equal(list.length, 4, ja);
    for (const s of list) assert.equal(s.includes('{0}'), ja.includes('{0}'), ja);
  }
});

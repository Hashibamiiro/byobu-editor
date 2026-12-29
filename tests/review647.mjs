// Findings of the independent 6.4.6 reviews, chat logs, and the script a chat starts from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { buildScriptContextBlock, captureScriptContext, sanitizeScriptContext, SCRIPT_CONTEXT_MAX_CHARS } from '../src/core/scriptContext.ts';
import { buildChatLog, chatLogFileName, parseChatLog, uniqueChatTitle } from '../src/core/chatLog.ts';
import { parseChatLogFile } from '../src/core/logImporter.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { estimateTokens } from '../src/core/lorebook.ts';
import { backdropAt, carriedBackdropCue } from '../src/core/backdrop.ts';
import { describeWorldState, sanitizeWorldManifest } from '../src/core/interactiveBoard.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const show = (asset) => ({ op: 'show', asset });
const cast = { narrator: { name: '地の文', slot: 0, voice: 'n' }, a: { name: 'ヤンタリ', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
const script = (n, arts = {}) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: Array.from({ length: n }, (_, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}行目`, ...(arts[i + 1] ? { art: arts[i + 1] } : {}) })) });
const remove = (s, id) => {
  const i = s.lines.findIndex((l) => l.lineId === id);
  return [planStructure(s, i, drop), { ...planLineTrashArchive('w', s, i, [], drop).metadata, id: `t-${id}`, created: 1 }];
};
const back = (s, r, slot) => planLineTrashRestore('w', r, [], s, slot, []).script;

test('the last line of a CG range takes the range back to where it was', () => {
  const before = script(5, { 1: { asset: 'rain', endLine: 3 } });
  let [s, r3] = remove(before, 'l3'); let r2; [s, r2] = remove(s, 'l2');
  assert.equal(s.lines[0].art.endLine, 1);
  s = back(back(s, r2, 1), r3, 2);
  assert.deepEqual(s.lines.map((l) => [l.lineId, l.art ?? null]), before.lines.map((l) => [l.lineId, l.art ?? null]));
  // Elsewhere, or once the author changed that CG, nothing is assumed.
  const [cut, rec] = remove(before, 'l3');
  assert.equal(back(cut, rec, 4).lines[0].art.endLine, 2);
  const edited = structuredClone(cut); edited.lines[0].art.asset = 'snow';
  assert.equal(back(edited, rec, 2).lines[0].art.endLine, 2);
  const shorter = structuredClone(cut); shorter.lines[0].art.endLine = 1;
  assert.equal(back(shorter, rec, 2).lines[0].art.endLine, 1);
  const { closedCg: _gone, ...old } = rec;
  assert.equal(back(cut, old, 2).lines[0].art.endLine, 2);
});

test('deleting any one line and putting it back changes nothing, wherever the CGs are', () => {
  for (let n = 2; n <= 7; n += 1) for (let a = 1; a <= n; a += 1) for (let b = a; b <= n; b += 1) for (let i = 1; i <= n; i += 1) {
    const s = script(n, { [a]: { asset: 'rain', ...(b > a ? { endLine: b } : {}) } });
    const [cut, r] = remove(s, `l${i}`);
    // A line inside the range whose first line is gone has nothing to widen.
    assert.deepEqual(back(cut, r, i - 1).lines.map((l) => l.art ?? null), s.lines.map((l) => l.art ?? null), JSON.stringify({ n, a, b, i }));
  }
});

test('a refused restore names the lines of the script as it is', () => {
  const s = script(5, { 2: { asset: 'rain' } }); let [cut, r] = remove(s, 'l2');
  cut = structuredClone(cut); cut.lines[1].art = { asset: 'base' };
  r.line.art = { asset: 'rain', endLine: 3 }; delete r.heldCg; // as recorded before 6.4.9
  assert.throws(() => back(cut, r, 1), /CGが、2行目のCGと重なります/);
});

test('the script copy reads like the chat, and keeps its end when it is long', () => {
  const s = script(2); s.lines.push({ speaker: 'narrator', text: '雨が\n降る。' }, { speaker: 'a', text: '「もう鉤つき」' }, { speaker: 'gone', text: '誰か' }, { speaker: 'a', text: '  ' });
  assert.deepEqual(captureScriptContext(s, 5), { text: 'ヤンタリ「1行目」\nヤンタリ「2行目」\n雨が 降る。\nヤンタリ「もう鉤つき」\n誰か', lines: 5, at: 5 });
  assert.equal(captureScriptContext({ cast, lines: [] }), null);
  assert.equal(captureScriptContext(undefined), null);
  const long = script(3); for (const l of long.lines) l.text = l.text.repeat(30_000);
  const kept = captureScriptContext(long);
  assert.ok(kept.lines < 3 && kept.text.length <= SCRIPT_CONTEXT_MAX_CHARS && kept.text.includes('3行目'));
  assert.equal(sanitizeScriptContext({ text: 5 }), null);
  const cut = buildScriptContextBlock(Array.from({ length: 50 }, (_, i) => `行${i}`).join('\n'), 120);
  assert.ok(cut.lines > 0 && cut.lines < 50 && cut.block.endsWith('行49') && cut.block.includes('後半だけ') && estimateTokens(cut.block) <= 120);
  assert.equal(buildScriptContextBlock('長い一行'.repeat(100), 50).block, '');
});

const preset = (max) => ({ id: 'p', name: 'p', baseUrl: '', model: '', temperature: 0, maxTokens: 256, maxContextTokens: max, stream: false, systemPrompt: 'SYS', customPrompts: [], phiPrompt: '' });
const prompt = (extra, max = 16384) => buildPromptPipeline({ preset: preset(max), script: script(1), stageTagGuide: false, history: [], userInput: '続けて', ...extra });

test('the script goes before the conversation and shares the room with it', () => {
  const text = captureScriptContext(script(3)).text;
  const m = prompt({ scriptText: text, worldState: '場所：森', history: [{ role: 'user', content: 'こんにちは' }, { role: 'assistant', content: 'やあ' }] });
  assert.deepEqual(m.messages.map((x) => x.role), ['system', 'system', 'system', 'user', 'assistant', 'user']);
  assert.match(m.messages[1].content, /これまでの台本[^]*ヤンタリ「1行目」[^]*ヤンタリ「3行目」/);
  assert.match(m.messages[2].content, /現在の状態[^]*場所：森/);
  assert.equal(m.scriptLines, 3);
  const plain = prompt({});
  assert.equal(plain.messages.length, 2); assert.equal(plain.scriptTotal, 0);
  // Both long: neither pushes the other out, and the limit holds.
  const history = Array.from({ length: 200 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `会話${i}`.repeat(10) }));
  const many = Array.from({ length: 500 }, (_, i) => `ヤンタリ「台本${i}」`).join('\n');
  for (const max of [2048, 4096, 16384]) {
    const both = prompt({ scriptText: many, history }, max);
    assert.ok(both.scriptLines > 5 && (max > 8000 || both.scriptLines < 500), String(both.scriptLines));
    assert.ok(both.messages.length > 6 && both.messages.at(-1).content === '続けて');
    assert.equal(both.fixedTokensExceededBy, 0, String(max));
    assert.match(both.messages[1].content, /台本499」$/);
  }
});

test('a lorebook entry named at the end of the script is found by the first message', () => {
  const lore = [{ id: 'x', name: 'x', keys: ['ヤンタリ'], secondaryKeys: [], content: 'LORE', enabled: true, constant: false, position: 'before_char', depth: 0, order: 0, priority: 0, insertion_order: 0 }];
  const has = (r) => r.messages.some((x) => x.content.includes('LORE'));
  assert.equal(has(prompt({ lorebookEntries: lore })), false);
  assert.equal(has(prompt({ lorebookEntries: lore, scriptText: 'ヤンタリ「やあ」' })), true);
});

test('place and axes are told by their names', () => {
  const world = sanitizeWorldManifest({ version: 2, statusItems: [], axes: [{ id: 'time', label: '時間帯', target: 'stage', applyMode: 'immediate', options: [{ id: 'n', label: '夜' }] }],
    boards: [{ id: 'map', label: '地図', backgroundImage: '', pins: [{ id: 'woods', label: '森', x: 1, y: 1 }] }] });
  assert.equal(describeWorldState(world, 'woods', { time: 'n' }), '場所：森\n時間帯：夜');
  assert.equal(describeWorldState(world, 'nowhere', { time: 'x', constructor: 'n' }), '');
});

const session = () => ({
  id: 's1', cartridgeId: 'w', kind: 'chat', title: 'チャット 1', updatedAt: 9, fmIndex: 0, scriptstate: { fuf_tab: 'map' },
  messages: [
    { id: 'm1', role: 'user', data: '森へ', time: 1, backdrop: { cue: show('forest'), boardId: 'map', itemId: 'woods', locationId: 'woods' } },
    { id: 'm2', role: 'char', data: 'B', time: 2, swipes: ['A', 'B'], activeSwipe: 1, stageSnapshots: [undefined, { emotions: { a: 'normal' }, axes: { time: 'n' }, location: 'woods', flags: { met: true }, stats: { hp: '3' } }], elapsedMs: 4, presetName: 'P' },
    { id: 'm3', role: 'user', data: 'x', locationId: 'plain' }],
  memory: { revision: 2, clearRevision: 0, summarizedUpTo: 2, chunks: [{ id: 'c', summary: '要約', keywords: ['森'], importance: 3, pinned: true, fromIndex: 0, toIndex: 2, createdAt: 7 }] },
  worldManualEvents: [{ atMessageId: null, axes: { time: 'n' }, createdAt: 3 }],
  backdropEvents: [{ id: 'e', cue: { op: 'hide' }, atMessageId: 'm2', createdAt: 5 }],
  worldVars: { hp: 3, bag: ['lamp'] }, engineOptionIds: { time: ['n'] },
  scriptContext: { text: 'ヤンタリ「1行目」', lines: 1, at: 8 },
});

test('a saved chat comes back whole', async () => {
  const s = session(), json = buildChatLog(s, '七色の屏風', 1);
  const { work, ...rest } = parseChatLog(JSON.parse(json));
  const { id: _i, cartridgeId: _c, updatedAt: _u, ...expected } = s;
  assert.equal(work, '七色の屏風');
  assert.deepEqual(JSON.parse(JSON.stringify(rest)), JSON.parse(JSON.stringify(expected)).messages ? { ...JSON.parse(JSON.stringify(expected)) } : null);
  assert.ok(!json.includes('"cartridgeId"'));
  const file = await parseChatLogFile(new File([json], 'x.json'));
  assert.ok('own' in file);
  // The conversation is where RisuAI logs have it.
  const risu = JSON.parse(json); delete risu.byobu;
  assert.equal((await parseChatLogFile(new File([JSON.stringify(risu)], 'x.json'))).risu.messages.length, 3);
});

test('a broken or hostile file is refused or cleaned', () => {
  const make = (f) => { const raw = JSON.parse(buildChatLog(session(), 'w')); f(raw); return () => parseChatLog(raw); };
  assert.throws(make((r) => { r.byobu.version = 2; }), /新しい版/);
  assert.throws(make((r) => { r.data.message = {}; }), /内容が不正/);
  for (const bad of [{ role: 'system', data: 'x' }, { role: 'user', data: 5 }, null, { role: 'char', data: 'x', swipes: ['x'], activeSwipe: 4 }, { role: 'char', data: 'x', swipes: [{}] }, { id: 'm1', role: 'user', data: 'twice' }]) {
    assert.throws(make((r) => { r.data.message[1] = bad; }), /2件目/, JSON.stringify(bad));
  }
  const raw = JSON.parse(buildChatLog(session(), 'w').replace('"hp": 3', '"__proto__": {"x": 1}, "hp": 3'));
  Object.assign(raw.byobu, { memory: { chunks: 'x', summarizedUpTo: 1e9 }, backdropEvents: [{ cue: { op: 'show', asset: 'https://evil.example/a.png' } }, 5], scriptContext: { text: {} }, engineOptionIds: { a: [1] } });
  const got = parseChatLog(raw);
  assert.equal(got.backdropEvents, undefined); assert.equal(got.scriptContext, undefined); assert.equal(got.engineOptionIds, undefined);
  assert.equal(got.memory.summarizedUpTo, 3); assert.deepEqual(got.memory.chunks, []);
  assert.deepEqual(Object.keys(got.worldVars), ['hp', 'bag']); assert.equal({}.x, undefined);
});

test('names of files and of chats loaded twice', () => {
  assert.equal(chatLogFileName('a/b:c', 'チャット 1', new Date(2026, 11, 25)), 'a_b_c_チャット 1_20261225.json');
  assert.equal(uniqueChatTitle('チャット 1', ['チャット 1', 'チャット 1 (2)']), 'チャット 1 (3)');
});

test('a reply taken to the script brings the backdrop of the chat, once', () => {
  const s = script(2);
  const messages = [{ id: 'm0', role: 'user', data: '' }, { id: 'm1', role: 'user', data: '', backdrop: { cue: { ...show('forest'), fx: 'fade', ms: 300 } } }, { id: 'm2', role: 'char', data: '' }, { id: 'm3', role: 'char', data: '' }];
  assert.equal(carriedBackdropCue(s, messages, [], 0, 'inn'), null);
  const cue = carriedBackdropCue(s, messages, [], 2, 'inn');
  assert.deepEqual(cue, { op: 'show', asset: 'forest', fx: 'fade', ms: 300 });
  s.lines.push({ lineId: 'n', speaker: 'a', text: '', backdrop: { start: cue } });
  assert.equal(backdropAt(s, 2, 'end'), 'forest');
  assert.equal(carriedBackdropCue(s, messages, [], 3, 'inn'), null, 'the script already shows it');
  const hide = [{ id: 'e', cue: { op: 'hide' }, atMessageId: 'm2' }];
  assert.equal(carriedBackdropCue(s, messages, hide, 2, 'inn'), null, 'confirmed after that reply');
  assert.deepEqual(carriedBackdropCue(s, messages, hide, 3, 'inn'), { op: 'hide' });
  assert.deepEqual(carriedBackdropCue(s, messages, [{ id: 'e', cue: { op: 'reset' }, atMessageId: 'm2' }], 3, 'inn'), { op: 'reset' }, 'the forest carried before must not stay');
});

test('every new sentence has four translations', () => {
  const dict = Object.assign({}, ...readdirSync(new URL('../src/i18n/dict/', import.meta.url)).map((f) => JSON.parse(read('src/i18n/dict/' + f))));
  const own = JSON.parse(read('src/i18n/dict/review647.json'));
  for (const [key, value] of Object.entries(own)) assert.ok(value.length === 4 && value.every((v) => v.trim() && (key.match(/\{\d\}/g) ?? []).every((p) => v.includes(p))), key);
  for (const file of ['src/components/LeftPane/ChatComposer.tsx', 'src/components/RightPane/InteractiveBoardView.tsx']) {
    for (const [, key] of read(file).matchAll(/\bt\('([^']+)'/g)) assert.equal(dict[key]?.length, 4, key);
  }
});

test('chat JSON preserves an editable memory row even when its summary is empty', () => {
  const s = session();
  s.memory.chunks[0] = { ...s.memory.chunks[0], summary: '', keywords: ['port', 'promise'] };
  assert.deepEqual(parseChatLog(JSON.parse(buildChatLog(s, 'w'))).memory, s.memory);
});

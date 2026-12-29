// Findings of the independent 6.4.7 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { buildScriptContextBlock, captureScriptContext, sanitizeScriptContext, SCRIPT_CONTEXT_MAX_CHARS } from '../src/core/scriptContext.ts';
import { buildChatLog, CHAT_LOG_MAX_BYTES, parseChatLog } from '../src/core/chatLog.ts';
import { parseChatLogFile } from '../src/core/logImporter.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { estimateTokens } from '../src/core/lorebook.ts';
import { carriedBackdropCue } from '../src/core/backdrop.ts';
import { sessionUpTo } from '../src/core/sessionReplay.ts';
import { buildDictionary, translateString } from '../src/i18n/runtime.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dict = buildDictionary(readdirSync(new URL('../src/i18n/dict/', import.meta.url)).map((f) => JSON.parse(read('src/i18n/dict/' + f))));
const cast = { narrator: { name: '地の文', slot: 0, voice: 'n' }, a: { name: 'ヤンタリ', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
const script = (n, arts = {}) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: Array.from({ length: n }, (_, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}行目`, ...(arts[i + 1] ? { art: arts[i + 1] } : {}) })) });

/** A script and its trash, as the store keeps them. */
function desk(s) {
  const trash = new Map();
  return {
    get script() { return s; },
    trash,
    remove(id) { const i = s.lines.findIndex((l) => l.lineId === id); trash.set(id, { ...planLineTrashArchive('w', s, i, [], drop).metadata, id: `t-${id}`, created: 1 }); s = planStructure(s, i, drop); },
    restore(id, slot) {
      const r = trash.get(id); trash.delete(id);
      const plan = planLineTrashRestore('w', r, [], s, slot, [], undefined, [...trash.values()]);
      for (const row of plan.trash ?? []) trash.set(row.lineId, row);
      s = plan.script;
    },
    insert(at, id) { s = planStructure(s, at, { kind: 'insert', before: true, speaker: 'a', text: 'new' }); s.lines[at].lineId = id; },
    arts: () => s.lines.map((l) => [l.lineId, l.art ?? null]),
  };
}

test('the end of a CG range comes back in any order of restoring', () => {
  for (const order of [['l2', 'l3', 'l4'], ['l4', 'l3', 'l2'], ['l3', 'l4', 'l2'], ['l4', 'l2', 'l3'], ['l2', 'l4', 'l3'], ['l3', 'l2', 'l4']]) {
    const before = script(6, { 1: { asset: 'rain', endLine: 4 } });
    const d = desk(structuredClone(before));
    for (const id of ['l4', 'l3', 'l2']) d.remove(id);
    for (const id of order) {
      const n = Number(id[1]);
      d.restore(id, d.script.lines.filter((l) => Number(l.lineId[1]) < n).length);
    }
    assert.deepEqual(d.arts(), before.lines.map((l) => [l.lineId, l.art ?? null]), order.join());
  }
});

test('a line added inside the range does not keep its end from coming back', () => {
  const d = desk(script(5, { 1: { asset: 'rain', endLine: 4 } }));
  d.remove('l4'); d.insert(1, 'n1'); d.restore('l4', 4);
  assert.deepEqual(d.script.lines.map((l) => l.lineId), ['l1', 'n1', 'l2', 'l3', 'l4', 'l5']);
  assert.equal(d.script.lines[0].art.endLine, 5);
});

test('the refusal is translated for one line and for several', () => {
  const s = script(6, { 2: { asset: 'rain' } }), d = desk(s);
  d.remove('l2');
  const one = structuredClone(d.script); one.lines[1].art = { asset: 'base' };
  const many = structuredClone(d.script); many.lines[1].art = { asset: 'base', endLine: 4 };
  // A record from before 6.4.9, which only knows how long the range was.
  const r = { ...d.trash.get('l2'), heldCg: undefined, line: { ...d.trash.get('l2').line, art: { asset: 'rain', endLine: 3 } } };
  for (const [s2, expected] of [[one, /、2行目の/], [many, /、2〜4行目の/]]) {
    let message = ''; try { planLineTrashRestore('w', r, [], s2, 1, []); } catch (e) { message = e.message; }
    assert.match(message, expected);
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) assert.ok(translateString(message, lang, dict), `${lang}: ${message}`);
  }
});

const preset = (max, out = 256) => ({ id: 'p', name: 'p', baseUrl: '', model: '', temperature: 0, maxTokens: out, maxContextTokens: max, stream: false, systemPrompt: 'SYS', customPrompts: [], phiPrompt: '' });
const prompt = (extra, max, out) => buildPromptPipeline({ preset: preset(max, out), script: script(1), stageTagGuide: false, history: [], userInput: '続けて', ...extra });

test('a long last message is not pushed over the limit by the script', () => {
  const text = captureScriptContext(script(120)).text;
  for (const [max, out, n] of [[4096, 512, 3000], [2048, 256, 1200]]) {
    const m = prompt({ scriptText: text, history: [{ role: 'user', content: 'あ'.repeat(n) }] }, max, out);
    assert.equal(m.fixedTokensExceededBy, 0, `${max}`);
    assert.ok(m.messages.some((x) => x.content.length >= n), 'the message is there');
  }
});

test('a last line longer than the room is given by its end', () => {
  const rows = [...Array.from({ length: 30 }, (_, i) => `短い${i}`), 'あ'.repeat(6000) + '終わり'].join('\n');
  const m = prompt({ scriptText: rows }, 4096);
  const block = m.messages.find((x) => x.content.includes('これまでの台本'))?.content ?? '';
  assert.ok(block.endsWith('終わり') && block.length > 1000, String(block.length));
  assert.equal(m.scriptLines, 1); assert.equal(m.fixedTokensExceededBy, 0);
  for (let budget = 0; budget < 400; budget += 7) assert.ok(estimateTokens(buildScriptContextBlock(rows, budget).block || '') <= budget);
  for (const bad of [NaN, -5, 0]) assert.deepEqual(buildScriptContextBlock('一\n二', bad), { block: '', lines: 0, total: 2 });
});

test('the copy is counted and cut by whole rows, also from a file', () => {
  assert.deepEqual(sanitizeScriptContext({ text: ' \n一行目\n\n二行目\n ', at: 3 }), { text: '一行目\n二行目', lines: 2, at: 3 });
  const s = script(1); s.lines = [{ speaker: 'narrator', text: 'a' + '🌸'.repeat(SCRIPT_CONTEXT_MAX_CHARS / 2 + 10) }];
  for (const got of [captureScriptContext(s), sanitizeScriptContext({ text: s.lines[0].text })]) {
    assert.ok(got.lines === 1 && got.text.length <= SCRIPT_CONTEXT_MAX_CHARS && got.text.isWellFormed());
  }
});

const session = () => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: [
  { id: 'm1', role: 'user', data: 'x' }, { id: 'm2', role: 'char', data: 'B', swipes: ['A', 'B'], activeSwipe: 1 }, { id: 'm3', role: 'user', data: 'y' }] });

test('a reply that is not one of its variants is refused', () => {
  const raw = JSON.parse(buildChatLog(session(), 'w')); raw.data.message[1].data = 'edited';
  assert.throws(() => parseChatLog(raw), /2件目/);
});

test('whatever could be opened can be saved and opened again', async () => {
  const s = session(); s.messages = [{ id: 'm', role: 'user', data: '' }];
  const room = CHAT_LOG_MAX_BYTES - Buffer.byteLength(JSON.stringify(JSON.parse(buildChatLog(s, 'w', 1))));
  s.messages[0].data = 'a'.repeat(room);
  assert.ok(Buffer.byteLength(buildChatLog(s, 'w', 1)) <= CHAT_LOG_MAX_BYTES);
  s.messages[0].data += 'a';
  assert.throws(() => buildChatLog(s, 'w', 1), /50MB/);
});

test('files are read once, and strange ones give a reason', async () => {
  const file = (text) => new File([text], 'x.json');
  await assert.rejects(parseChatLogFile(file('null')), /認識できません/);
  await assert.rejects(parseChatLogFile(file('{')), /読み取れません/);
  const raw = JSON.parse(buildChatLog(session(), 'w')); raw.byobu.format = 'other';
  const got = await parseChatLogFile(file(JSON.stringify(raw)));
  assert.equal(got.risu.messages.length, 3); assert.equal(got.partial, true);
  const off = parseChatLog(JSON.parse(buildChatLog({ ...session(), scriptContextOff: true }, 'w')));
  assert.equal(off.scriptContextOff, true);
  const nested = JSON.parse(buildChatLog(session(), 'w').replace('"kind"', '"worldVars": {"n": {"__proto__": {"p": 1}, "ok": [2, {"constructor": 1}]}}, "kind"'));
  assert.equal(JSON.stringify(parseChatLog(nested).worldVars), '{"n":{"ok":[2,{}]}}');
});

test('the backdrop of the script comes back to the script, too', () => {
  const s = script(2);
  const shown = { cue: { op: 'show', asset: 'forest' } }, reset = { cue: { op: 'reset' } };
  const messages = [{ id: 'm1', role: 'user', backdrop: shown }, { id: 'm2', role: 'char' }, { id: 'm3', role: 'user', backdrop: reset }, { id: 'm4', role: 'char' }];
  assert.equal(carriedBackdropCue(s, messages, [], 3, 'inn'), null, 'nothing was carried yet');
  s.lines.push({ lineId: 'n', speaker: 'a', text: 'x', backdrop: { start: shown.cue } });
  assert.deepEqual(carriedBackdropCue(s, messages, [], 3, 'inn'), { op: 'reset' });
  // Reading at a line with a picture of its own: that one was on stage.
  assert.deepEqual(carriedBackdropCue(s, messages, [], 3, 'lake'), { op: 'show', asset: 'lake' });
  assert.deepEqual(carriedBackdropCue(s, messages, [], 3, ''), { op: 'hide' });
  assert.equal(carriedBackdropCue(s, [{ id: 'm', role: 'char' }], [], 0, 'inn'), null, 'the chat never touched it');
});

test('a chat cut at a message forgets what was chosen later', () => {
  const s = { ...session(), worldManualEvents: [{ atMessageId: null, axes: { t: 'a' } }, { atMessageId: 'm1', axes: { t: 'b' } }, { atMessageId: 'm3', axes: { t: 'c' } }], backdropEvents: [{ id: 'e', atMessageId: 'm2', cue: { op: 'hide' } }] };
  const cut = sessionUpTo(s, 1);
  assert.deepEqual([cut.messages.length, cut.worldManualEvents.map((e) => e.axes.t), cut.backdropEvents], [1, ['a', 'b'], []]);
  assert.equal(s.messages.length, 3);
});

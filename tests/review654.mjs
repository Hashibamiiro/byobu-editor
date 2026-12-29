// Findings of the independent 6.5.3 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { knowTrashedLines, planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { carrySnapshot, isSummarized, joinContinuation, keptReply, removeMessage, sameConversation } from '../src/core/chatEdit.ts';
import { isMemo, normalizeSessionMemory, retrieveMemoryChunks } from '../src/core/longTermMemory.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
import { resolveSessionBackdrop } from '../src/core/backdrop.ts';
import { replayWorldStateWithManual } from '../src/core/interactiveBoard.ts';
import { audienceContent } from '../src/core/audienceStrip.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a continuation keeps words, lines and quotations whole', () => {
  const cases = [
    // Japanese
    ['彼は「行け！', '」と叫んだ。', '彼は「行け！」と叫んだ。'], ['「行こう」', 'と彼は言った。', '「行こう」と彼は言った。'],
    ['（それは本当だ。', '）と書いてある', '（それは本当だ。）と書いてある'], ['「そうだね。', 'また明日」', '「そうだね。また明日」'],
    ['彼は「えっ……', '本当？」と言った。', '彼は「えっ……本当？」と言った。'], ['「本当？」', 'とても驚いた顔だった。', '「本当？」\nとても驚いた顔だった。'],
    ['「行く？」', 'はるか遠くで鐘が鳴る。', '「行く？」\nはるか遠くで鐘が鳴る。'], ['「今日は', '\n\nいい天気」', '「今日はいい天気」'],
    ['ミカ「待って。', 'まだ話があるの」', 'ミカ「待って。まだ話があるの」'], ['彼女は', '笑って「行こう」と言った。', '彼女は笑って「行こう」と言った。'],
    ['窓の外は雨', 'ミカ「おはよう」', '窓の外は雨\nミカ「おはよう」'], ['あ', '\u3000い', 'あ\u3000い'], ['彼は――', '立ち止まった。', '彼は――立ち止まった。'],
    // what the reply ended with
    ['彼女は窓の外を見た\n', '風が吹いていた。', '彼女は窓の外を見た\n風が吹いていた。'], ['一\n\n', '二', '一\n\n二'], ['Hello, ', '"world"', 'Hello, "world"'],
    // English
    ['He said.', 'The room was dark.', 'He said. The room was dark.'], ['She said, "Hello.', 'How are you?"', 'She said, "Hello. How are you?"'],
    ['don’', 't worry', 'don’t worry'], ['She *', 'whispered*', 'She *whispered*'], ['It cost 1.', '50 at most', 'It cost 1.50 at most'], ['"Hi', '" she said', '"Hi" she said'],
    // tags
    ['森へ[[byobu:', 'loc=woods]]', '森へ[[byobu:loc=woods]]'], ['[ミカ:', 'smile] 「やあ」', '[ミカ:smile] 「やあ」'], ['[ミカ:smile]', 'やあ', '[ミカ:smile]やあ'],
    ['ミカ「行こう」[[byobu:loc=woods]]', '森は暗い。', 'ミカ「行こう」[[byobu:loc=woods]]\n森は暗い。'],
    // said again
    ['彼は頷いた', '頷いた、そして言った。', '彼は頷いた、そして言った。'], ['彼女は静かに笑ってから', '笑ってから、頷いた', '彼女は静かに笑ってから、頷いた'],
    ['I saw the', 'the cat', 'I saw the cat'], ['I saw the', 'theory fail', 'I saw the theory fail'], ['「ドキドキ', 'ドキドキする」', '「ドキドキドキドキする」'], ['「あはは', 'ははは」', '「あははははは」'],
  ];
  for (const [a, b, out] of cases) assert.equal(joinContinuation(a, b, ['ミカ']), out, `${a} + ${b}`);
  assert.equal(joinContinuation('同じ文です。', '同じ文です。'), '同じ文です。');
});

test('only a reply that was cut keeps its end', () => {
  assert.equal(keptReply('\n彼は見た\n', true), '彼は見た\n'); assert.equal(keptReply('彼は見た \n \n\n', true), '彼は見た\n\n');
  assert.equal(keptReply(' I was ', true), 'I was '); assert.equal(keptReply(' 終わり。\n', false), '終わり。');
});

test('the same conversation, or not', () => {
  const a = [{ id: 'q', role: 'user', data: 'Q', time: 1 }, { id: 'r', role: 'char', data: 'R', swipes: ['R', 'S'], activeSwipe: 0 }];
  const but = (i, change) => a.map((m, k) => (k === i ? { ...m, ...change } : m));
  assert.ok(sameConversation(a, structuredClone(a)) && sameConversation(a, but(0, { time: 2, locationId: 'x', swipes: ['Q'] })));
  for (const b of [but(0, { data: 'X' }), but(1, { data: 'S', activeSwipe: 1 }), but(1, { swipes: ['R', 'S', 'T'] }), but(1, { swipes: ['R', 'T'] }), but(0, { id: 'z' }), a.slice(1)]) assert.equal(sameConversation(a, b), false);
});

test('an edited text decides what it names; the rest of what an engine added stays', () => {
  const stored = { emotions: {}, axes: { time: 'night', mood: 'calm' }, flags: { met: true }, location: 'cave' };
  const was = { emotions: {}, axes: { time: 'day' }, location: 'inn' };
  // Only a typing error was corrected.
  assert.deepEqual(carrySnapshot(stored, was, was), { emotions: {}, axes: { time: 'night', mood: 'calm' }, flags: { met: true }, location: 'cave' });
  assert.deepEqual(carrySnapshot(stored, was, { emotions: {}, axes: { time: 'evening' }, flags: { met: false }, location: 'woods' }),
    { emotions: {}, axes: { time: 'evening', mood: 'calm' }, flags: { met: false }, location: 'woods' });
});

const chunk = (id, fromIndex, toIndex, more) => ({ id, summary: id, keywords: [], importance: 3, pinned: false, fromIndex, toIndex, createdAt: 1, ...more });
const chat = (n, more) => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'char' : 'user', data: `${i}` })), ...more });

test('a summary goes with the last message it tells of, and never tells of another', () => {
  const start = () => chat(8, { memory: { revision: 1, clearRevision: 0, summarizedUpTo: 6, chunks: [chunk('sum', 2, 5), chunk('memo', 3, 3)] } });
  const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x) => orders(l.filter((y) => y !== x)).map((r) => [x, ...r])));
  for (const order of orders(['m2', 'm3', 'm4', 'm5'])) {
    let s = start();
    order.forEach((id, k) => {
      s = removeMessage(s, s.messages.findIndex((m) => m.id === id));
      const told = s.messages.filter((_, i) => isSummarized(s, i)).map((m) => m.id).sort();
      assert.deepEqual(told, order.slice(k + 1).sort(), `${order} after ${k + 1}`);
    });
    assert.deepEqual(s.memory.chunks.map((c) => c.id), ['memo']);
  }
  let one = start(); for (const id of ['m2', 'm3', 'm4', 'm0']) one = removeMessage(one, one.messages.findIndex((m) => m.id === id));
  const back = parseChatLog(JSON.parse(buildChatLog(one, 'w'))).memory;
  for (const memory of [one.memory, back, normalizeSessionMemory(one.memory)]) {
    assert.deepEqual(memory.chunks.map(isMemo), [false, true]);
    assert.deepEqual(retrieveMemoryChunks({ memory, recentTexts: [], before: 1 }).map((c) => c.id), ['memo']);
    assert.equal(retrieveMemoryChunks({ memory, recentTexts: [] }).length, 2);
  }
});

test('a place confirmed with a message stays when only that message goes', () => {
  const world = { version: 2, axes: [], statusItems: [], boards: [{ id: 'b', label: '地図', backgroundImage: '', pins: ['inn', 'woods', 'plain'].map((id) => ({ id, label: id, x: 1, y: 1 })) }] };
  const cue = (asset, locationId) => ({ cue: { op: 'show', asset }, locationId });
  const s = chat(6); s.messages[0].backdrop = cue('inn.png', 'inn'); s.messages[2].backdrop = cue('woods.png', 'woods');
  const at = (x) => [replayWorldStateWithManual(world, x.messages, x.worldManualEvents, { backdropEvents: x.backdropEvents }).location, resolveSessionBackdrop(x.messages, x.backdropEvents)?.cue.asset];
  assert.deepEqual(at(s), ['woods', 'woods.png']); assert.deepEqual(at(removeMessage(s, 2)), ['woods', 'woods.png']);
  assert.deepEqual(at(removeMessage(removeMessage(s, 2), 1)), ['woods', 'woods.png']);
  assert.deepEqual(at(removeMessage(s, 0)), ['woods', 'woods.png']);
  // Taken back as the last word, it takes the place back, too.
  assert.deepEqual(at(removeMessage({ ...s, messages: s.messages.slice(0, 3) }, 2)), ['inn', 'inn.png']);
  // What was confirmed after it still comes after it.
  assert.deepEqual(at(removeMessage({ ...s, backdropEvents: [{ id: 'e', atMessageId: 'm2', ...cue('plain.png', 'plain') }] }, 2)), ['plain', 'plain.png']);
  // A pin without a picture of its own moves the place only.
  const p = chat(4); p.messages[0].backdrop = cue('inn.png', 'inn'); p.messages[2].locationId = 'plain';
  const less = removeMessage(p, 2); assert.deepEqual(at(less), ['plain', 'inn.png']);
  const again = parseChatLog(JSON.parse(buildChatLog(less, 'w'))); assert.deepEqual(at({ ...less, ...again }), ['plain', 'inn.png']);
  assert.equal(removeMessage(chat(4), 1).backdropEvents, undefined);
});

/* ---------- a picture and the lines that were in the trash before its first line ---------- */
const cast = { narrator: { name: '地の文', slot: 0, voice: 'n' }, a: { name: 'ヤンタリ', slot: 1, voice: 'v' } };
const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
function desk(n, first, end) {
  let s = { background: 'inn', cast, initialCast: ['a'], lines: Array.from({ length: n }, (_, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}`, ...(i + 1 === first ? { art: { asset: 'rain', endLine: end } } : {}) })) };
  const trash = new Map();
  return {
    remove(id) { const i = s.lines.findIndex((l) => l.lineId === id); trash.set(id, knowTrashedLines({ ...planLineTrashArchive('w', s, i, [], drop).metadata, id: `t-${id}`, created: trash.size + 1 }, [...trash.values()])); s = planStructure(s, i, drop); },
    restore(id) {
      const r = trash.get(id), slot = s.lines.filter((l) => order(l.lineId) < order(id)).length;
      const plan = planLineTrashRestore('w', r, [], s, slot, [], undefined, [...trash.values()].filter((x) => x !== r)); trash.delete(id);
      for (const row of plan.trash ?? []) trash.set(row.lineId, row); s = plan.script;
    },
    move(id, before) { const line = s.lines.splice(s.lines.findIndex((l) => l.lineId === id), 1)[0]; s.lines.splice(s.lines.findIndex((l) => l.lineId === before), 0, line); },
    insert(at, id) { s = planStructure(s, at, { kind: 'insert', before: true, speaker: 'a', text: 'new' }); s.lines[at].lineId = id; },
    get ids() { return s.lines.map((l) => l.lineId).join(' '); },
    covers: () => s.lines.flatMap((l, i) => (l.art ? s.lines.slice(i, l.art.endLine ?? i + 1).map((x) => x.lineId) : [])).join(' '),
  };
  function order(id) { return Number(id.slice(1)); }
}

test('a line that was in the trash already is no new line of the picture', () => {
  const d = desk(6, 3, 5); d.remove('l2'); d.remove('l3'); d.restore('l2'); d.move('l4', 'l2'); d.restore('l3');
  assert.equal(d.ids, 'l1 l4 l3 l2 l5 l6'); assert.equal(d.covers(), 'l3');
  // As the reviewers had it: the first line comes back before the others.
  const s = { background: 'inn', cast, initialCast: ['a'], lines: [1, 2, 3, 4, 5, 6].map((n) => ({ lineId: `l${n}`, speaker: 'a', text: `${n}`, ...(n === 3 ? { art: { asset: 'rain', endLine: 5 } } : {}) })) };
  const two = { ...planLineTrashArchive('w', s, 1, [], drop).metadata, id: 't2', created: 1 }, s2 = planStructure(s, 1, drop);
  const three = knowTrashedLines({ ...planLineTrashArchive('w', s2, 1, [], drop).metadata, id: 't3', created: 2 }, [two]), s3 = planStructure(s2, 1, drop);
  const byId = Object.fromEntries([...s3.lines, s.lines[1]].map((l) => [l.lineId, l]));
  const back = planLineTrashRestore('w', three, [], { ...s3, lines: ['l1', 'l4', 'l2', 'l5', 'l6'].map((id) => byId[id]) }, 1, [], undefined, []).script;
  const at = back.lines.findIndex((l) => l.art); assert.deepEqual(back.lines.slice(at, back.lines[at].art.endLine).map((l) => l.lineId), ['l3', 'l4']);
});

test('its own lines come back into it in every order, and new ones still belong to it', () => {
  const orders = (l) => (l.length < 2 ? [l] : l.flatMap((x) => orders(l.filter((y) => y !== x)).map((r) => [x, ...r])));
  const subsets = ['l2', 'l3', 'l4', 'l5', 'l6'].reduce((all, x) => [...all, ...all.map((s) => [...s, x])], [[]]).filter((s) => s.includes('l3') && s.length < 5);
  let cases = 0;
  for (const gone of subsets) for (const out of orders(gone)) for (const back of orders(gone)) {
    const d = desk(7, 3, 5); for (const id of out) d.remove(id); for (const id of back) d.restore(id);
    assert.equal(d.covers(), 'l3 l4 l5', `${out} / ${back}`); cases += 1;
  }
  assert.ok(cases > 2000);
  const d = desk(6, 3, 5); d.remove('l2'); d.remove('l3'); d.insert(2, 'l4.5'); d.restore('l3'); assert.equal(d.covers(), 'l3 l4 l4.5 l5');
});

test('an empty roster and none are the same to the audience', () => {
  const work = (byobuWorld) => ({ card: { data: { extensions: { byobu: { cast, lines: [] }, byobuWorld } } } });
  const base = { version: 2, axes: [], boards: [], statusItems: [] };
  assert.equal(audienceContent(work({ ...base, rosterNotes: {} })), audienceContent(work(base)));
  assert.equal(audienceContent(work({ ...base, rosterNotes: { gone: { profile: 'x' } } })), audienceContent(work(base)));
  assert.notEqual(audienceContent(work({ ...base, rosterNotes: { a: { profile: 'x' } } })), audienceContent(work(base)));
});

test('the settings window keeps its title bar, and the new words are translated', () => {
  assert.match(read('src/components/LlmSettingsModal.tsx'), /<FloatingPane[\s\S]*?\banchored\b/);
  for (const [ja, list] of Object.entries(JSON.parse(read('src/i18n/dict/review654.json')))) {
    assert.equal(list.length, 4, ja);
    for (const s of list) assert.equal(s.includes('{0}'), ja.includes('{0}'), ja);
  }
});

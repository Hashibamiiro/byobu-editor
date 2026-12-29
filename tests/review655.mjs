// Findings of the independent 6.5.4 reviews, and the script shown above the chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { joinContinuation, removeMessage } from '../src/core/chatEdit.ts';
import { MAX_BACKDROP_EVENTS, resolveSessionBackdrop } from '../src/core/backdrop.ts';
import { replayWorldStateWithManual } from '../src/core/interactiveBoard.ts';
import { captureScriptContext, scriptContextRows } from '../src/core/scriptContext.ts';
import { missingAliases, namesInUse, usesName } from '../src/core/assetAliases.ts';
import { registerPromptEditor, savePromptEdits, trackPromptWrite } from '../src/core/promptEdits.ts';
import { checkedChatEndpoint } from '../src/core/llmClient.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a continuation loses no word, and breaks no sentence', () => {
  const cases = [['彼はわかった','かったるそうに言った。','彼はわかったかったるそうに言った。'],['雨が降っていた','ていたらくでした','雨が降っていたていたらくでした'],
['I saw the star','starting to fall','I saw the star starting to fall'],['in the dark','darkness fell','in the dark darkness fell'],['I saw that ','thatched roof','I saw that thatched roof'],['a small part','particularly nice','a small part particularly nice'],['I will ','willingly help.','I will willingly help.'],['We need more ','morels.','We need more morels.'],
['the quick brown fo','the quick brown fox ran','the quick brown fox ran'],
['彼は（少し考えて）','頷いた。','彼は（少し考えて）頷いた。'],['それは……','本当のことだった。','それは……本当のことだった。'],['えーと〜','どこだっけ','えーと〜どこだっけ'],['彼女は*そっと*','微笑んだ。','彼女は*そっと*微笑んだ。'],
['「行こう」','の声に振り返った。','「行こう」の声に振り返った。'],['「ありがとう」','とほほえんだ。','「ありがとう」とほほえんだ。'],['「おはよう」','とだけ言った。','「おはよう」とだけ言った。'],['「はい」','とだけ答えた。','「はい」とだけ答えた。'],
['彼の言う「愛」','が、わからない。','彼の言う「愛」が、わからない。'],['「自由」','とは何だろう。','「自由」とは何だろう。'],['えっと…','その、昨日のことだけど。','えっと…その、昨日のことだけど。'],['モーニング娘。','の曲','モーニング娘。の曲'],
['The café','au lait','The café au lait'],['나는 오늘','학교에','나는 오늘 학교에'],['Привет','мир','Привет мир'],
['「本当？」','とても驚いた顔だった。','「本当？」\nとても驚いた顔だった。'],['「行く？」','はるか遠くで鐘が鳴る。','「行く？」\nはるか遠くで鐘が鳴る。'],['「行く？」','ところが彼は','「行く？」\nところが彼は'],['「ねえ」','遠くで鐘が','「ねえ」\n遠くで鐘が'],['「ねえ」','もう夜だった','「ねえ」\nもう夜だった'],['「ねえ」','でも彼は','「ねえ」\nでも彼は'],
['（静かだ。）','彼は歩いた。','（静かだ。）\n彼は歩いた。'],['*waves*','彼は笑う','*waves*\n彼は笑う'],['彼は立ち止まった……','「ねえ」','彼は立ち止まった……\n「ねえ」'],['彼は','「行こう」と言った','彼は「行こう」と言った'],
['高い時計塔','時計塔は静かだ','高い時計塔は静かだ'],['彼女は笑ってから','笑ってからまた歩いた','彼女は笑ってからまた歩いた']];
  for (const [a, b, out] of cases) assert.equal(joinContinuation(a, b, ['ミカ']), out, `${a} + ${b}`);
});

const show = (asset, locationId) => ({ cue: { op: 'show', asset }, locationId });
const world = { version: 2, axes: [], statusItems: [], boards: [{ id: 'b', label: '地図', backgroundImage: '', pins: Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, label: `p${i}`, x: 1, y: 1 })) }] };
const at = (s) => [replayWorldStateWithManual(world, s.messages, s.worldManualEvents, { backdropEvents: s.backdropEvents }).location, resolveSessionBackdrop(s.messages, s.backdropEvents)?.locationId];
const chat = (n, more) => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'char' : 'user', data: `${i}` })), ...more });

test('whatever is deleted in between, the last place confirmed stays', () => {
  let seed = 1; const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 3000; run += 1) {
    let k = 0; const next = () => show(`a${k}`, `p${k++}`);
    const s = chat(7, { backdropEvents: [] });
    if (pick(2)) s.backdropEvents.push({ id: 'start', atMessageId: null, ...next() });
    s.messages.forEach((m) => { if (k < 8 && pick(2)) m.backdrop = next(); if (k < 8 && pick(3) === 0) s.backdropEvents.push({ id: `e${m.id}`, atMessageId: m.id, ...next() }); });
    if (!k) continue;
    const last = at(s); let now = s;
    // The last message stays: the chat has gone on.
    while (now.messages.length > 1) { now = removeMessage(now, pick(now.messages.length - 1)); assert.deepEqual(at(now), last, `run ${run}`); }
  }
});

test('the confirmations kept stay within their number, and the oldest goes', () => {
  const s = chat(4, { backdropEvents: Array.from({ length: MAX_BACKDROP_EVENTS }, (_, i) => ({ id: `e${i}`, atMessageId: i < 60 ? null : 'm2', ...show(`x${i}`, 'p1') })) });
  s.messages[1].backdrop = show('own', 'p2');
  const less = removeMessage(s, 1);
  assert.equal(less.backdropEvents.length, MAX_BACKDROP_EVENTS); assert.equal(less.backdropEvents[0].id, 'e1');
  assert.deepEqual(at(less), at(s)); assert.ok(less.backdropEvents.some((e) => e.cue.asset === 'own' && e.atMessageId === 'm0'));
});

test('the script is shown as the AI is given it', () => {
  const cast = { narrator: { name: '地の文' }, a: { name: 'ミカ' }, b: { name: 'ミカエル' } };
  const text = captureScriptContext({ cast, lines: [{ speaker: 'narrator', text: '雨。' }, { speaker: 'b', text: 'やあ' }, { speaker: 'a', text: '「うん」' }, { speaker: 'narrator', text: 'ミカ「は」と書かれた札。' }, { speaker: 'gone', text: '誰か' }] }).text;
  assert.deepEqual(scriptContextRows(text, ['地の文', 'ミカ', 'ミカエル', '']), [{ name: '', text: '雨。' }, { name: 'ミカエル', text: '「やあ」' }, { name: 'ミカ', text: '「うん」' }, { name: '', text: 'ミカ「は」と書かれた札。' }, { name: '', text: '誰か' }]);
});

test('a second name of a file counts when the work uses it', () => {
  const names = namesInUse({ background: 'pic-alias', cast: { a: { expressions: { normal: 'face' } } } }, undefined, { scenes: [{ audio: 'bell' }] });
  assert.ok(usesName(names, 'pic-alias') && usesName(names, 'face_02') && usesName(names, 'bell') && !usesName(names, 'pic'));
  const declared = ['pic', 'pic-alias', 'pic-spare'].map((name) => ({ name, uri: 'embeded://assets/bg.png' })).concat({ name: 'face', uri: 'embeded://assets/lost.png' });
  assert.deepEqual([...missingAliases(declared, new Set(['pic']), names)], [['pic', ['pic-alias']]]);
  assert.equal(missingAliases(declared, new Set(['pic', 'pic-alias']), names).size, 0);
});

test('what is being typed is saved before the AI is asked', async () => {
  let saved = 0; const off = registerPromptEditor(() => { void trackPromptWrite(new Promise((r) => setTimeout(() => { saved += 1; r(); }, 5))); });
  assert.equal(await savePromptEdits(), true); assert.equal(saved, 1); off();
  trackPromptWrite(Promise.reject(Error('disk full'))); assert.equal(await savePromptEdits(), false);
  assert.equal(await savePromptEdits(), true); assert.equal(saved, 1);
});

test('what cannot be asked for is known beforehand', () => {
  assert.equal(checkedChatEndpoint({ baseUrl: 'http://localhost:1/v1', model: 'm' }, ''), 'http://localhost:1/v1/chat/completions');
  for (const [baseUrl, model, key] of [['http://localhost:1/v1', ' ', ''], ['missing-scheme', 'm', ''], ['', 'm', ''], ['http://example.com/v1', 'm', 'k']]) assert.throws(() => checkedChatEndpoint({ baseUrl, model }, key));
});

test('the new words are translated', () => {
  for (const [ja, list] of Object.entries(JSON.parse(read('src/i18n/dict/review655.json')))) {
    assert.equal(list.length, 4, ja);
    for (const s of list) assert.equal(s.includes('{0}'), ja.includes('{0}'), ja);
  }
});

// Findings of the independent 6.5.5 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addVariant, joinContinuation, removeMessage, rewindSession, rewriteMessage, scriptSentOf } from '../src/core/chatEdit.ts';
import { MAX_BACKDROP_EVENTS, resolveSessionBackdrop, trimBackdropEvents } from '../src/core/backdrop.ts';
import { replayWorldStateWithManual } from '../src/core/interactiveBoard.ts';
import { buildScriptContextBlock, captureScriptContext, chatScript } from '../src/core/scriptContext.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { missingAliases, namesInUse } from '../src/core/assetAliases.ts';
import { usagesForAsset } from '../src/core/assetTrashModel.ts';
import { buildChatLog, parseChatLog } from '../src/core/chatLog.ts';
import { forgetUnsaved, hasUnsaved, registerPromptEditor, saveItem, savePromptEdits, trackPromptWrite, withUnsaved } from '../src/core/promptEdits.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('a continuation keeps the words that were meant twice', () => {
  const cases = [['Order three ', 'three-inch screws.', 'Order three three-inch screws.'], ['Order three', ' three-inch screws.', 'Order three three-inch screws.'], ['We need four ', 'four-leaf clovers.', 'We need four four-leaf clovers.'],
    ['That star is a\nstar ', 'starting to fade.', 'That star is a\nstar starting to fade.'], ['It was very, very', 'very cold.', 'It was very, very very cold.'], ['大丈夫、大丈夫', '大丈夫だよ', '大丈夫、大丈夫大丈夫だよ'],
    ['彼は見つけた', 'つけた火を消した', '彼は見つけたつけた火を消した'], ['ポスター', 'スターが載っていた', 'ポスタースターが載っていた'], ['彼は言った\n', '言ったことは嘘だった', '彼は言った\n言ったことは嘘だった'],
    ['cafe\u0301', 'au lait', 'cafe\u0301 au lait'], ['cafe\u0301', 'noir', 'cafe\u0301 noir'], ['', '\nhello', 'hello'],
    // Said again by the model, and not meant twice.
    ['The quick brown fo', 'The quick brown fox ran', 'The quick brown fox ran'], ['I saw the', 'the cat', 'I saw the cat'], ['彼は言った\n', '彼は言った。そして', '彼は言った。そして'], ['彼はコーヒー', 'ーヒーを飲む', '彼はコーヒーを飲む'], ['コンピュータ', 'ータの電源', 'コンピュータの電源'], ['「そして', 'そして彼は', '「そして彼は'], ['高い時計塔', '時計塔は静かだ', '高い時計塔は静かだ']];
  for (const [a, b, out] of cases) assert.equal(joinContinuation(a, b), out, `${a} + ${b}`);
});

test('a new sentence after a full stop gets its line', () => {
  for (const b of ['だけど、行かなかった。', 'では、また。', 'ですので、お願いします。', 'だったら行こう。', 'などと言っていた。', 'なんてことはない。', 'って、本当？', 'ときめきを感じた。', 'とたんに雨が降った。', 'とおりかかった人が見た。']) assert.equal(joinContinuation('彼は微笑んだ。', b), `彼は微笑んだ。\n${b}`);
  for (const [a, b] of [['モーニング娘。', 'の曲'], ['「はい」', 'などと言った。'], ['「愛」', 'だけがあった。'], ['「行く」', 'って、言った。'], ['「はい」', 'ではない。'], ['やった！', 'と叫んだ。'], ['彼は目を閉じた（深く息を吸って）', 'それから口を開いた。']]) assert.equal(joinContinuation(a, b), a + b);
  for (const [a, b] of [['「行く？」', 'だけど、彼は黙った。'], ['「行く？」', 'では、また。'], ['「ねえ」', 'とたんに雨が降った。']]) assert.equal(joinContinuation(a, b), `${a}\n${b}`);
});

const show = (asset, locationId) => ({ cue: { op: 'show', asset }, ...(locationId ? { locationId } : {}) });
const world = { version: 2, axes: [], statusItems: [], boards: [{ id: 'b', label: '地図', backgroundImage: '', pins: Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, label: `p${i}`, x: 1, y: 1 })) }] };
const at = (s) => { const b = resolveSessionBackdrop(s.messages, s.backdropEvents); return [replayWorldStateWithManual(world, s.messages, s.worldManualEvents, { backdropEvents: s.backdropEvents }).location, b?.cue.op, b?.cue.asset]; };
const chat = (n, more) => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'char' : 'user', data: `${i}` })), ...more });

test('however many confirmations there are, the last place and backdrop stay', () => {
  // As in the review: a place early on, then 63 backdrops without one, then the message with a backdrop goes.
  const s = chat(4, { backdropEvents: [{ id: 'woods', atMessageId: 'm1', ...show('forest', 'p1') }, ...Array.from({ length: MAX_BACKDROP_EVENTS - 1 }, (_, i) => ({ id: `e${i}`, atMessageId: 'm3', ...(i % 2 ? show('lit') : { cue: { op: 'reset' } }) }))] });
  s.messages[2].backdrop = show('lit');
  const less = removeMessage(s, 2);
  assert.equal(at(s)[0], 'p1'); assert.deepEqual(at(less), at(s)); assert.equal(less.backdropEvents.length, MAX_BACKDROP_EVENTS);
  let seed = 7; const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let run = 0; run < 400; run += 1) {
    const c = chat(90, {}); let k = 0; const events = [];
    while (events.length < MAX_BACKDROP_EVENTS + 1 + pick(20)) { k = Math.min(89, k + pick(3)); const place = pick(4) ? undefined : `p${pick(9)}`; events.push({ id: `e${events.length}`, atMessageId: `m${k}`, ...(place && pick(3) === 0 ? { locationId: place } : show(`a${pick(9)}`, place)) }); }
    const kept = trimBackdropEvents(events);
    assert.equal(kept.length, MAX_BACKDROP_EVENTS); assert.deepEqual(at({ ...c, backdropEvents: kept }), at({ ...c, backdropEvents: events }), `run ${run}`);
  }
});

const script = (...texts) => ({ cast: {}, lines: texts.map((text) => ({ speaker: 'narrator', text })) });
const old = { text: '旧', lines: 1, at: 1 };
test('what a chat goes on from is the script on screen until its first message', () => {
  for (const [name, sc, session, wanted, out] of [['none yet', script('今'), null, true, '今'], ['not wanted', script('今'), null, false], ['taken out', script('今'), { messages: [], scriptContextOff: true }, true], ['begun', script('今'), { messages: [1], scriptContext: old }, false, '旧'],
    ['begun without', script('今'), { messages: [1] }, true], ['emptied', script('今'), { messages: [], scriptContext: old }, true, '今'], ['emptied, no text left', script(''), { messages: [], scriptContext: old }, true], ['emptied, not wanted', script('今'), { messages: [], scriptContext: old }, false]]) assert.equal(chatScript(sc, session, wanted)?.text, out, name);
  const s = chat(2, { scriptContext: old, scriptContextOff: undefined });
  assert.equal(rewindSession(s, 0).scriptContext, undefined); assert.equal(rewindSession(s, 1).scriptContext, old); assert.equal(removeMessage(removeMessage(s, 0), 0).scriptContext, undefined);
});

test('how much of the script was sent is told by the reply itself', () => {
  const s = chat(4); s.messages[1].scriptSent = [{ lines: 27 }]; s.messages[3].scriptSent = [{ lines: 4 }];
  const branch = rewindSession(s, 2); assert.deepEqual(scriptSentOf(branch.messages[1]), { lines: 27 });
  const two = addVariant(s.messages[3], 'x', undefined, false); assert.equal(scriptSentOf(two), undefined); assert.deepEqual(scriptSentOf({ ...two, activeSwipe: 0 }), { lines: 4 });
  assert.deepEqual(addVariant({ role: 'char', data: 'a' }, 'b', undefined, false, { lines: 1, part: true }).scriptSent, [null, { lines: 1, part: true }]); assert.equal(addVariant({ role: 'char', data: 'a' }, 'b', undefined, false).scriptSent, undefined);
  assert.deepEqual(scriptSentOf(rewriteMessage(s.messages[3], 'y')), { lines: 4 });
  const back = parseChatLog(JSON.parse(buildChatLog({ ...s, messages: [s.messages[0], { ...two, stageSnapshots: undefined }] }, 'w'))); assert.deepEqual(back.messages[1].scriptSent, [{ lines: 4 }, null]);
  const bad = JSON.parse(buildChatLog({ ...s, messages: [{ ...two, scriptSent: [{ lines: 'x' }, { lines: -1 }] }] }, 'w')); assert.equal(parseChatLog(bad).messages[0].scriptSent, undefined);
});

test('a line of which only the end is sent is told, and a value of several lines shifts nothing', () => {
  const preset = { id: 'p', name: 'p', baseUrl: '', model: 'm', temperature: 0, maxTokens: 256, maxContextTokens: 1024, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' };
  const build = (scriptText, more) => buildPromptPipeline({ preset: { ...preset, ...more }, workName: 'w', script: {}, stageTagGuide: false, history: [], scriptText, worldState: '', userInput: 'やあ', identity: undefined, lorebookEntries: [], regexRules: [], memoryBlock: '', vars: { many: '甲\n乙\n丙' } });
  assert.deepEqual(build('頭' + '長'.repeat(4000)).scriptSent, { lines: 1, part: true }); assert.equal(build('短い').scriptSent, undefined);
  assert.equal(buildScriptContextBlock('一\n二', 1000).part, undefined);
  const rows = Array.from({ length: 200 }, (_, i) => `${i}：{{getvar::many}}` + 'あ'.repeat(20)).join('\n'), cut = build(rows);
  assert.equal(cut.scriptTotal, 200); assert.ok(cut.scriptSent.lines > 2 && cut.scriptSent.lines < 200);
  assert.ok(cut.messages.some((m) => m.content.includes(`\n\n${200 - cut.scriptSent.lines}：甲 乙 丙`)));
});

test('a second name is found however the file is written, and is not taken from what is said', () => {
  const base = { name: 'pic', uri: 'embeded://assets/bg.png' }, missing = (uri, names = new Set(['face'])) => [...missingAliases([base, { name: 'face', uri }], new Set(['pic']), names)];
  for (const uri of ['embedded://assets/bg.png', './assets/bg.png', 'embeded://assets/bg.png', '/assets/bg.png', 'assets/bg.png']) assert.deepEqual(missing(uri), [['pic', ['face']]], uri);
  for (const uri of ['other/bg.png', 'assets/BG.png', 'assets/sub/bg.png', '', null]) assert.deepEqual(missing(uri), [], String(uri));
  assert.ok(!namesInUse({ lines: [{ text: 'face' }] }).has('face')); assert.ok(namesInUse({ lines: [{ image: 'face' }] }).has('face')); assert.ok(namesInUse({ assets: { face: { asset: 'face' } } }).has('face'));
  const card = { data: { assets: [base, { name: 'face', uri: 'embedded://assets/bg.png' }], extensions: { byobu: { background: 'face', cast: {}, lines: [] } } } };
  assert.deepEqual(usagesForAsset(card, 'pic', { available: new Set(['pic']) }), ['背景']); assert.deepEqual(usagesForAsset(card, 'pic', { available: new Set(['pic', 'face']) }), []);
});

test('a change that could not be saved is tried again, and holds up only what it belongs to', async () => {
  let full = true; const db = { a: { id: 'a', enabled: true, name: '一' } };
  const write = async (c) => { await null; if (full) throw Error('disk full'); if ('remove' in c) delete db.a; else if ('create' in c) db[c.create.id] = c.create; else if (db.a) Object.assign(db.a, c.patch); };
  const save = (change, id = 'a') => saveItem('lore:w', id, change, write), list = () => withUnsaved('lore:w', Object.values(db));
  await assert.rejects(save({ patch: { enabled: false } })); assert.ok(hasUnsaved('lore:w')); assert.equal(list()[0].enabled, false);
  assert.equal(await savePromptEdits(['lore:w']), false); assert.equal(await savePromptEdits(['lore:other', 'memory:s']), true);
  // The next change of the item takes along what is left of it.
  full = false; await save({ patch: { name: '二' } }); assert.ok(!hasUnsaved('lore:w'));
  assert.equal(await savePromptEdits(['lore:w']), true); assert.deepEqual(db.a, { id: 'a', enabled: false, name: '二' }); assert.ok(!hasUnsaved('lore:w'));
  // The last word on a field counts, whichever of the writes failed.
  full = true; const first = save({ patch: { enabled: true } }).catch(() => { full = false; }); await first; await save({ patch: { enabled: false } }); assert.ok(!hasUnsaved('lore:w')); assert.equal(db.a.enabled, false);
  // An item that never got in, with what was typed since; and one that could not be removed.
  full = true; await assert.rejects(save({ create: { id: 'b', name: '' } }, 'b')); await assert.rejects(save({ patch: { name: '新' } }, 'b')); await assert.rejects(save({ remove: true })); assert.deepEqual(list(), [{ id: 'b', name: '新' }]);
  full = false; assert.equal(await savePromptEdits(['lore:w']), true); assert.deepEqual(db, { b: { id: 'b', name: '新' } });
  full = true; await assert.rejects(save({ patch: { name: 'x' } }, 'b')); forgetUnsaved('lore:w'); assert.equal(await savePromptEdits(), true);
  const off = registerPromptEditor(() => { throw Error('broken'); }); assert.equal(await savePromptEdits(), false); off();
  trackPromptWrite(Promise.reject(Error('import')), 'lore:w'); assert.equal(await savePromptEdits(['lore:w']), false); assert.equal(await savePromptEdits(['lore:w']), true);
});

test('the new words are translated', () => {
  for (const [ja, list] of Object.entries(JSON.parse(read('src/i18n/dict/review656.json')))) { assert.equal(list.length, 4, ja); for (const s of list) assert.equal(s.includes('{0}'), ja.includes('{0}'), ja); }
  void captureScriptContext;
});

// Findings of the independent 6.5.6 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addVariant, joinContinuation, removeMessage, rewindSession, sentFromOf } from '../src/core/chatEdit.ts';
import { MAX_BACKDROP_EVENTS, resolveSessionBackdrop, trimBackdropEvents } from '../src/core/backdrop.ts';
import { replayWorldStateWithManual } from '../src/core/interactiveBoard.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { scriptContextRows } from '../src/core/scriptContext.ts';
import { declaredAssets, missingAliases, namesInUse } from '../src/core/assetAliases.ts';
import { archivedAssetRefs, canDeleteAsset } from '../src/core/assetTrashModel.ts';
import { hasUnsaved, saveItem, savePromptEdits, withUnsaved } from '../src/core/promptEdits.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** A list in a database whose writes come one after another, and fail or wait when told to. */
function desk(owner, items = []) {
  let tail = Promise.resolve(); const db = new Map(items.map((x) => [x.id, x])), plans = [], log = [];
  const enqueue = (run) => { const out = tail.then(run, run); tail = out.catch(() => {}); return out; };
  const write = async (c, id) => {
    const plan = plans.shift(); if (plan?.wait) await plan.wait; if (plan?.fail) throw Error('disk full');
    log.push(c);
    if ('remove' in c) db.delete(id); else if ('create' in c) { if (!db.has(id)) db.set(id, { ...c.create }); } else if (db.has(id)) db.set(id, { ...db.get(id), ...c.patch });
  };
  const save = (id, change) => { const p = saveItem(owner, id, change, (c) => write(c, id), enqueue); p.catch(() => {}); return p; };
  return { db, plans, log, save, list: () => withUnsaved(owner, [...db.values()]), rows: () => [...db.values()] };
}
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

test('an item being added when it is edited is not lost, whatever fails', async () => {
  for (const [name, second] of [['the first write', []], ['both', [{ fail: true }]]]) {
    const d = desk(`create:${name}`), g = gate(); d.plans.push({ wait: g.wait, fail: true }, ...second);
    const made = d.save('x', { create: { id: 'x', name: '', body: '' } }), named = d.save('x', { patch: { name: '名' } });
    g.open(); await Promise.allSettled([made, named]);
    assert.deepEqual(d.list(), [{ id: 'x', name: '名', body: '' }], name); assert.equal(hasUnsaved(`create:${name}`), !!second.length);
    await d.save('x', { patch: { body: '文' } }); assert.equal(await savePromptEdits([`create:${name}`]), true); assert.deepEqual(d.rows(), [{ id: 'x', name: '名', body: '文' }]);
  }
});

test('an item that is to go still goes', async () => {
  const d = desk('remove', [{ id: 'x', name: '1' }]); d.plans.push({ fail: true });
  await assert.rejects(d.save('x', { remove: true })); await d.save('x', { patch: { name: '2' } });
  assert.deepEqual(d.list(), []); assert.ok(hasUnsaved('remove')); assert.equal(await savePromptEdits(['remove']), true); assert.deepEqual(d.rows(), []);
});

test('trying again never brings back an older value', async () => {
  const d = desk('order', [{ id: 'a', on: true }, { id: 'b', on: true }]); d.plans.push({ fail: true });
  await assert.rejects(d.save('a', { patch: { on: false } }));
  // Another write is under way when the message is sent; meanwhile the first item is set back.
  const g = gate(); d.plans.push({ wait: g.wait }); void d.save('b', { patch: { on: false } });
  const sending = savePromptEdits(['order']); const back = d.save('a', { patch: { on: true } }); g.open();
  assert.equal(await sending, true); await back; assert.deepEqual(d.rows(), [{ id: 'a', on: true }, { id: 'b', on: false }]);
  // Set back while the older value is being tried again.
  d.plans.push({ fail: true }); await assert.rejects(d.save('a', { patch: { on: false } }));
  const late = gate(); d.plans.push({ wait: late.wait }); const again = savePromptEdits(['order']); await null; await null; void d.save('a', { patch: { on: true } }); late.open();
  assert.equal(await again, true); assert.equal(d.db.get('a').on, true); assert.ok(!hasUnsaved('order'));
});

const chat = (n, more) => ({ id: 's', cartridgeId: 'w', kind: 'chat', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {}, messages: Array.from({ length: n }, (_, i) => ({ id: `m${i}`, role: i % 2 ? 'char' : 'user', data: `${i}` })), ...more });

test('where the AI began to read is told by the variant shown', () => {
  const s = chat(4), full = s.messages[3], cut = addVariant(full, 'x', undefined, false, undefined, 'm2');
  assert.equal(sentFromOf(cut), 'm2'); assert.equal(sentFromOf({ ...cut, activeSwipe: 0 }), undefined); assert.equal(addVariant(full, 'x', undefined, false).sentFrom, undefined);
  s.messages[3] = cut; s.messages.push({ id: 'm4', role: 'user', data: '4' });
  // The question without an answer goes; what is said of the answer before it stays.
  assert.equal(sentFromOf(removeMessage(s, 4).messages.at(-1)), 'm2');
  assert.equal(sentFromOf(removeMessage(s, 2).messages[2]), undefined); assert.equal(sentFromOf(removeMessage(s, 0).messages[2]), 'm2'); assert.equal(sentFromOf(rewindSession(s, 2).messages.at(-1)), undefined);
});

test('the mark in the script is above the first line sent, also when some come to nothing', () => {
  const preset = { id: 'p', name: 'p', baseUrl: '', model: 'm', temperature: 0, maxTokens: 256, maxContextTokens: 1024, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' };
  const build = (scriptText) => buildPromptPipeline({ preset, workName: 'w', script: {}, stageTagGuide: false, history: [], scriptText, worldState: '', userInput: 'やあ', identity: undefined, lorebookEntries: [], regexRules: [], memoryBlock: '', vars: { many: '甲\n乙' } });
  const EMPTY = '{{getvar::nothing}}'; let seed = 5; const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  let cuts = 0;
  for (let run = 0; run < 300; run += 1) {
    const rows = Array.from({ length: 6 + pick(20) }, (_, i) => (pick(4) ? `行${i}：${pick(5) ? '' : '{{getvar::many}}'}${'あ'.repeat(20 + pick(90))}` : EMPTY));
    const out = build(rows.join('\n')), text = out.messages.map((m) => m.content).join('\n'), shown = scriptContextRows(rows.join('\n'), []);
    assert.equal(shown.length, rows.length);
    const first = rows.findIndex((r) => r !== EMPTY && text.includes(r.split('：')[0] + '：'));
    if (!out.scriptSent) { assert.equal(first, rows.findIndex((r) => r !== EMPTY)); continue; }
    cuts += 1; assert.equal(rows.length - out.scriptSent.lines, first, `run ${run}`);
  }
  assert.ok(cuts > 50);
  assert.equal(build(`短い\n${EMPTY}`).scriptSent, undefined); assert.deepEqual(build(`${'長'.repeat(4000)}\n${EMPTY}`).scriptSent, { lines: 2, part: true }); assert.equal(build(EMPTY).scriptTotal, 0);
});

test('a continuation keeps quantities, and what comes after a break', () => {
  for (const [a, b, out] of [['彼は言った', '\n言ったことは嘘だった。', '彼は言った\n言ったことは嘘だった。'], ['彼は言った\n\n', '言ったことは嘘だった。', '彼は言った\n\n言ったことは嘘だった。'], ['彼は言った', '\n彼は言った。そして', '彼は言った。そして'],
    ['Give me one hundred ', 'one hundred-dollar bills.', 'Give me one hundred one hundred-dollar bills.'], ['Please send:\n100 ', '100% cotton shirts.', 'Please send:\n100 100% cotton shirts.'], ['Order:\n10 ', '10.5 mm drill bits.', 'Order:\n10 10.5 mm drill bits.'], ['Count:\n50 ', '50/50 raffle tickets.', 'Count:\n50 50/50 raffle tickets.'],
    ['The quick brown fo', 'The quick brown fox', 'The quick brown fox']]) assert.equal(joinContinuation(a, b), out, `${a} + ${b}`);
});

test('a place that is still there is not pushed out by one that is gone', () => {
  let seed = 11; const pick = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const messages = chat(90).messages;
  for (let run = 0; run < 400; run += 1) {
    let k = 0; const events = [];
    while (events.length < MAX_BACKDROP_EVENTS + 1 + pick(30)) { k = Math.min(89, k + pick(3)); const place = pick(4) ? undefined : `p${pick(6)}`; events.push({ id: `e${events.length}`, atMessageId: `m${k}`, cue: pick(3) ? { op: 'show', asset: `a${pick(9)}` } : { op: 'reset' }, ...(place ? { locationId: place } : {}) }); }
    const kept = trimBackdropEvents(events); assert.equal(kept.length, MAX_BACKDROP_EVENTS);
    for (const gone of [[], [pick(6)], [pick(6), pick(6)]]) {
      const world = { version: 2, axes: [], statusItems: [], boards: [{ id: 'b', label: '地図', backgroundImage: '', pins: [0, 1, 2, 3, 4, 5].filter((i) => !gone.includes(i)).map((i) => ({ id: `p${i}`, label: `p${i}`, x: 1, y: 1 })) }] };
      const at = (backdropEvents) => replayWorldStateWithManual(world, messages, [], { backdropEvents }).location;
      assert.equal(at(kept), at(events), `run ${run}`);
    }
    assert.deepEqual(resolveSessionBackdrop(messages, kept)?.cue, resolveSessionBackdrop(messages, events)?.cue);
  }
});

test('a second name is found in both lists of a card, and with or without assets/', () => {
  const card = { data: { assets: [{ name: 'main', uri: 'embeded://assets/p.png' }], extensions: { risuai: { additionalAssets: [['second', 'embedded://assets/p.png', 'png'], false, ['x', null]] }, byobu: { background: 'second', cast: { a: { name: 'A', voice: 'v', slot: 1 } }, initialCast: ['a'], lines: [{ speaker: 'a', text: 'main' }] } } } };
  assert.deepEqual(declaredAssets(card).map((a) => a.name), ['main', 'second']); assert.deepEqual(declaredAssets({}), []);
  assert.equal(canDeleteAsset(card, 'main', { available: new Set(['main']) }).ok, false); assert.equal(canDeleteAsset(card, 'main', { available: new Set(['main', 'second']) }).ok, true);
  const list = (...rows) => rows.map(([name, uri]) => ({ name, uri })), find = (declared, have) => [...missingAliases(declared, new Set(have), new Set(['b']))];
  assert.deepEqual(find(list(['a', 'assets/p.png'], ['b', 'p.png']), ['a']), [['a', ['b']]]); assert.deepEqual(find(list(['a', 'p.png'], ['b', 'embeded://assets/p.png']), ['a']), [['a', ['b']]]);
  // Two files of that kind: the one that is written the same way, whichever comes first.
  assert.deepEqual(find(list(['a', 'assets/p.png'], ['c', 'p.png'], ['b', 'p.png']), ['a', 'c']), [['c', ['b']]]);
  // Neither says it: nothing is guessed.
  assert.deepEqual(find(list(['a', 'assets/assets/p.png'], ['c', 'p.png'], ['b', 'x/p.png']), ['a', 'c']), []);
  const used = namesInUse({ cast: { a: { expressions: { text: 'face' }, outfits: { text: 'dress' } } }, lines: [{ text: 'said' }] }); assert.ok(used.has('face') && used.has('dress') && !used.has('said'));
});

test('a deleted line keeps the file of the second name it uses', () => {
  const card = { data: { assets: [{ name: 'pic', uri: 'a.png' }, { name: 'alias', uri: 'a.png' }], extensions: { byobu: { cast: { a: { name: 'A', voice: 'v', slot: 1 } }, initialCast: ['a'], lines: [{ speaker: 'a', text: 'x' }] } } } }, archivedLines = [{ id: 't', index: 0, line: { image: 'alias' } }];
  assert.equal(archivedAssetRefs(archivedLines, 'pic').length, 0);
  const check = canDeleteAsset(card, 'pic', { archivedLines, available: new Set(['pic']) }); assert.equal(check.ok, false); assert.match(check.reason, /削除した行/);
  assert.equal(canDeleteAsset(card, 'pic', { archivedLines, available: new Set(['pic', 'alias']) }).ok, true);
});

test('the new words are translated', () => {
  for (const [ja, list] of Object.entries(JSON.parse(read('src/i18n/dict/review657.json')))) { assert.equal(list.length, 4, ja); for (const s of list) assert.equal(s.includes('{0}'), ja.includes('{0}'), ja); }
});

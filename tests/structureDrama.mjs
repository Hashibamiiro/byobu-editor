import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { inferStructureChange } from '../src/core/structureHistory.ts';
import {
  applyStructureAudioChange,
  planStructureAudioRows,
  remapStructureCursor,
  snapshotStructureAudio,
  restoreStructureAudio,
} from '../src/core/structureAudio.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const actor = (name, slot) => ({
  name,
  slot,
  voice: `v${slot}`,
  expressions: { normal: `${name}-normal.png`, happy: `${name}-happy.png` },
});
const narrator = { name: '語り', slot: 0, voice: 'vn' };

function fixture() {
  return {
    cast: { narrator, a: actor('A', 1), b: actor('B', 2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero', art: { asset: 'cg0', endLine: 2 } },
      {
        lineId: 'l1', speaker: 'a', text: 'Hi「A」there',
        expression: 'normal', image: 'hi.png', custom: { keep: true },
      },
      { lineId: 'l2', speaker: 'b', text: 'two', art: { asset: 'cg2', endLine: 5 } },
      { lineId: 'l3', speaker: 'b', text: 'three' },
      { lineId: 'l4', speaker: 'a', text: 'four' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 2: { zoom: 120 } },
      lines: { 0: { zoom: 130 }, 3: { zoom: 140 } },
      presets: [{ name: 'p', value: { zoom: 150 } }],
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 5, volume: 20, loop: true, enabled: true },
      { id: 'se', kind: 'se', asset: 's1', start: 3, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'later', kind: 'se', asset: 's2', start: 5, end: 5, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
}

const parts = [
  { text: 'Hi', speaker: 'narrator' },
  { text: '「A」', speaker: 'a', reading: 'A' },
  { text: 'there', speaker: 'b' },
];
const op = { kind: 'dramatize', source: 'Hi「A」there', parts };

test('dramatize splits one line into assigned parts, preserves exact text, IDs and unrelated lines', () => {
  const script = fixture();
  const before = structuredClone(script);
  const out = planStructure(script, 1, op);
  assert.deepEqual(script, before, 'input must not be mutated');
  assert.equal(out.lines.length, 7);
  assert.deepEqual(out.lines.map((l) => l.text), ['zero', 'Hi', '「A」', 'there', 'two', 'three', 'four']);
  assert.deepEqual(out.lines.map((l) => l.speaker), ['a', 'narrator', 'a', 'b', 'b', 'b', 'a']);
  assert.equal(out.lines.slice(1, 4).map((l) => l.text).join(''), script.lines[1].text);

  // First split line keeps the original lineId; other IDs stay unique.
  assert.equal(out.lines[1].lineId, 'l1');
  const ids = out.lines.map((l) => l.lineId);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(typeof id === 'string' && id.length > 0);
  // Unrelated lines keep exact objects/IDs.
  assert.equal(out.lines[0].lineId, 'l0');
  assert.equal(out.lines[0].speaker, script.lines[0].speaker);
  assert.equal(out.lines[0].text, script.lines[0].text);
  assert.deepEqual(out.lines[4].lineId, 'l2');
  assert.deepEqual(out.lines[5].lineId, 'l3');
  assert.deepEqual(out.lines[6].lineId, 'l4');
  assert.deepEqual(out.lines[5], script.lines[3]);
  assert.deepEqual(out.lines[6], script.lines[4]);

  // Reading applies only to the part that requests it; harmless appearance/unknown fields are kept.
  assert.equal(out.lines[1].reading, undefined);
  assert.equal(out.lines[2].reading, 'A');
  assert.equal(out.lines[3].reading, undefined);
  assert.equal(out.lines[2].expression, 'normal');
  assert.equal(out.lines[2].image, 'hi.png');
  assert.deepEqual(out.lines[2].custom, { keep: true });

  // Cue anchors on unrelated lines remap by line identity.
  assert.equal(out.lines[0].art.endLine, 4);
  assert.equal(out.lines[4].art.endLine, 7);
  assert.deepEqual(Object.keys(out.book.scenes).map(Number).sort((a, b) => a - b), [0, 4]);
  assert.deepEqual(Object.keys(out.book.lines).map(Number).sort((a, b) => a - b), [0, 5]);
  assert.deepEqual(out.book.scenes[4], { zoom: 120 });
  assert.deepEqual(out.book.lines[5], { zoom: 140 });
  assert.deepEqual(out.book.presets, script.book.presets);
  const byId = Object.fromEntries(out.sounds.map((s) => [s.id, s]));
  assert.deepEqual([byId.bgm.start, byId.bgm.end], [1, 7]);
  assert.deepEqual([byId.se.start, byId.se.end], [5, 6]);
  assert.deepEqual([byId.later.start, byId.later.end], [7, 7]);
  assert.equal(byId.se.timing, 'start');
});

test('dramatize validates source, parts, speakers, readings and exact concatenation', () => {
  const script = fixture();
  assert.throws(() => planStructure(script, 1, { ...op, source: 'stale' }), /一致|読み込み直/);
  assert.throws(() => planStructure(script, 1, { kind: 'dramatize', parts }), /分割元/);
  assert.throws(() => planStructure(script, 1, { kind: 'dramatize', source: op.source }), /分割後/);
  assert.throws(() => planStructure(script, 1, { kind: 'dramatize', source: op.source, parts: [parts[0]] }), /2つ以上/);
  assert.throws(() => planStructure(script, 1, { ...op, parts: [{ ...parts[0], speaker: 'ghost' }, parts[1], parts[2]] }), /話者/);
  assert.throws(() => planStructure(script, 1, { ...op, parts: [{ text: '', speaker: 'a' }, parts[1], parts[2]] }), /本文/);
  assert.throws(() => planStructure(script, 1, { ...op, parts: [{ ...parts[0], reading: '' }, parts[1], parts[2]] }), /読み上げ/);
  assert.throws(() => planStructure(script, 1, { ...op, parts: [{ ...parts[0], text: 'Bye' }, parts[1], parts[2]] }), /一致/);
  assert.throws(() => planStructure(script, 9, op), /行番号/);
});

test('dramatize refuses lines with audio, takes, readings or line-anchored cues', () => {
  const reject = (mutate, pattern) => {
    const script = fixture();
    mutate(script);
    assert.throws(() => planStructure(script, 1, op), pattern);
  };
  reject((s) => { s.lines[1].audioParts = ['voice.wav']; }, /音声|テイク/);
  reject((s) => { s.lines[1].detachedAudioParts = ['voice.wav']; }, /音声|テイク/);
  reject((s) => { s.lines[1].voiceReview = { originalText: op.source, status: 'pending' }; }, /音声|テイク/);
  reject((s) => { s.lines[1].reading = 'カスタム読み'; }, /読み上げ|演技/);
  reject((s) => { s.lines[1].takeDraft = { text: 'draft', voice: 'v', seed: 1 }; }, /読み上げ|演技/);
  reject((s) => { s.lines[1].ttsText = 'tts'; }, /読み上げ|演技/);
  reject((s) => { s.lines[1].enter = ['a']; }, /演出/);
  reject((s) => { s.lines[1].afterCast = { exit: ['a'] }; }, /演出/);
  {
    const script = fixture();
    script.lines[0].art = undefined;
    script.lines[1].art = { asset: 'cgx' };
    assert.throws(() => planStructure(script, 1, op), /演出/);
  }
  reject((s) => { s.lines[1].reaction = { a: 'happy' }; }, /演出/);
  reject((s) => { s.book.scenes[1] = { zoom: 1 }; }, /場面/);
  reject((s) => { s.book.lines[1] = { zoom: 1 }; }, /演出/);
  reject((s) => { s.sounds.push({ id: 'atLine', kind: 'se', asset: 'x', start: 2, end: 2, volume: 1, loop: false, enabled: true, timing: 'start' }); }, /音響/);
});

test('dramatize remaps persisted audio rows after the split line and refuses target-line audio', () => {
  const take = (id, line) => ({ id, line, voice: 'v', text: 't', seed: 1, seconds: 1, createdAt: 1 });
  const row = (key, data) => ({ owner: 'w', key, data });
  const rows = [
    row('take:' + JSON.stringify(take('t0', 0)), new Uint8Array([0]).buffer),
    row('take:' + JSON.stringify(take('t2', 2)), new Uint8Array([2]).buffer),
    row('take:' + JSON.stringify(take('t4', 4)), new Uint8Array([4]).buffer),
    row('choice:0', new TextEncoder().encode('t0').buffer),
    row('choice:2', new TextEncoder().encode('t2').buffer),
    row('note:t2', new TextEncoder().encode('memo').buffer),
    row('enabled', new ArrayBuffer(0)),
  ];
  const plan = planStructureAudioRows(rows, 5, { kind: 'dramatize', index: 1, count: 3 }, 'w');
  assert.deepEqual(plan.deletes.sort(), [
    'choice:2',
    'take:' + JSON.stringify(take('t2', 2)),
    'take:' + JSON.stringify(take('t4', 4)),
  ].sort());
  const afterKeys = plan.afterRows.map((r) => r.key);
  assert.ok(afterKeys.includes('take:' + JSON.stringify(take('t0', 0))));
  assert.ok(afterKeys.includes('take:' + JSON.stringify(take('t2', 4))));
  assert.ok(afterKeys.includes('take:' + JSON.stringify(take('t4', 6))));
  assert.ok(afterKeys.includes('choice:0'));
  assert.ok(afterKeys.includes('choice:4'));
  assert.ok(afterKeys.includes('note:t2'));
  assert.ok(afterKeys.includes('enabled'));
  const decoded = new TextDecoder().decode(plan.puts.find((r) => r.key === 'choice:4').data);
  assert.equal(decoded, 't2');

  const withTarget = [...rows, row('take:' + JSON.stringify(take('t1', 1)), new Uint8Array([1]).buffer)];
  assert.throws(
    () => planStructureAudioRows(withTarget, 5, { kind: 'dramatize', index: 1, count: 3 }, 'w'),
    /音声|テイク/,
  );
  assert.throws(
    () => planStructureAudioRows(rows, 5, { kind: 'dramatize', index: 9, count: 3 }, 'w'),
    /範囲外/,
  );
});

test('live audio state shifts after dramatize, refuses target-line state, and remains restorable', () => {
  const take = (id, line) => ({ id, line, voice: 'v', text: 't', seed: 1, seconds: 1, createdAt: 1 });
  const t0 = take('t0', 0);
  const t2 = take('t2', 2);
  const t4 = take('t4', 4);
  const state = {
    takes: [t0, t2, t4],
    choices: new Map([[0, 't0'], [2, 't2']]),
    detachedChoices: new Map([[2, 't2']]),
    staleLines: new Set([2]),
    notes: new Map([['t2', 'memo']]),
    saved: new Set([
      'take:' + JSON.stringify(t0),
      'take:' + JSON.stringify(t2),
      'take:' + JSON.stringify(t4),
      'choice:0', 'choice:2', 'note:t2', 'enabled',
    ]),
    temporary: new Map([['temp', new ArrayBuffer(1)]]),
  };
  const before = snapshotStructureAudio(state);
  applyStructureAudioChange(state, { kind: 'dramatize', index: 1, count: 3 });
  assert.deepEqual(state.takes.map((t) => [t.id, t.line]), [['t0', 0], ['t2', 4], ['t4', 6]]);
  assert.deepEqual([...state.choices], [[0, 't0'], [4, 't2']]);
  assert.deepEqual([...state.detachedChoices], [[4, 't2']]);
  assert.deepEqual([...state.staleLines], [4]);
  assert.deepEqual([...state.notes], [['t2', 'memo']]);
  assert.equal(state.temporary.size, 1);
  assert.ok(state.saved.has('note:t2'));
  assert.ok(state.saved.has('take:' + JSON.stringify({ ...t2, line: 4 })));
  assert.ok(state.saved.has('take:' + JSON.stringify({ ...t4, line: 6 })));
  assert.ok(state.saved.has('choice:4'));
  assert.ok(!state.saved.has('choice:2'));
  restoreStructureAudio(state, before);
  assert.deepEqual(state.takes.map((t) => [t.id, t.line]), [['t0', 0], ['t2', 2], ['t4', 4]]);

  const guarded = {
    ...before,
    takes: [...before.takes, take('temp', 1)],
    temporary: new Map([['temp', new ArrayBuffer(1)]]),
  };
  const guardedCopy = structuredClone(guarded);
  assert.throws(
    () => applyStructureAudioChange(guarded, { kind: 'dramatize', index: 1, count: 3 }),
    /音声|テイク/,
  );
  assert.deepEqual(guarded.takes, guardedCopy.takes);
  assert.deepEqual([...guarded.choices], [...guardedCopy.choices]);
});

test('dramatize cursor remap keeps the split index and shifts later cursors', () => {
  const change = { kind: 'dramatize', index: 1, count: 3 };
  assert.equal(remapStructureCursor(0, change, 7), 0);
  assert.equal(remapStructureCursor(1, change, 7), 1);
  assert.equal(remapStructureCursor(2, change, 7), 4);
  assert.equal(remapStructureCursor(4, change, 7), 6);
});

test('inferStructureChange verifies and infers a dramatize change', () => {
  const script = fixture();
  const out = planStructure(script, 1, op);
  assert.deepEqual(inferStructureChange(script, out, 1, op), { kind: 'dramatize', index: 1, count: 3 });

  const tamperedSpeaker = structuredClone(out);
  tamperedSpeaker.lines[2].speaker = 'b';
  assert.throws(() => inferStructureChange(script, tamperedSpeaker, 1, op), /分割結果/);
  const tamperedExtra = structuredClone(out);
  tamperedExtra.lines[4].text = 'changed';
  assert.throws(() => inferStructureChange(script, tamperedExtra, 1, op), /分割結果/);
  assert.throws(() => inferStructureChange(script, out, 1, { ...op, source: 'stale' }), /一致|読み込み直/);
  assert.throws(() => inferStructureChange(script, out, 1, { ...op, parts: [parts[0]] }), /分割結果/);

  const plainBefore = { lines: [{ speaker: 'narrator', text: 'ab' }] };
  const plainAfter = { lines: [{ speaker: 'narrator', text: 'a' }, { speaker: 'a', text: 'b' }] };
  assert.deepEqual(
    inferStructureChange(plainBefore, plainAfter, 0, {
      kind: 'dramatize', source: 'ab', parts: [{ text: 'a', speaker: 'narrator' }, { text: 'b', speaker: 'a' }],
    }),
    { kind: 'dramatize', index: 0, count: 2 },
  );
});

test('dramaStore dictionary covers new messages with complete four-language tuples', () => {
  const dict = JSON.parse(read('src/i18n/dict/dramaStore.json'));
  const keys = [
    '分割元の本文が指定されていません。',
    '分割元の本文が現在の行と一致しません。台本を読み込み直してください。',
    '分割後の行が指定されていません。',
    '行を分割するには2つ以上の本文が必要です。',
    '{0}番目の分割後の行が不正です。',
    '{0}番目の分割後の本文は文字列で指定してください。',
    '{0}番目の分割後の本文が空です。',
    '{0}番目の分割後の話者が配役にありません。',
    '{0}番目の分割後の読み上げ指定が不正です。',
    '分割後の本文を合わせると元の本文と一致しません。',
    '音声・テイクが残っている行は分割できません。先に音声を解除してください。',
    '音声テイクが残っている行は分割できません。先に音声を解除してください。',
    '読み上げ・演技の指定がある行は分割できません。先に指定を解除してください。',
    'この行に登場・退場・CG・リアクションなどの演出指定があるため分割できません。先に指定を解除してください。',
    'この行に場面の指定があるため分割できません。先に場面の指定を解除してください。',
    'この行に演出の指定があるため分割できません。先に演出の指定を解除してください。',
    'この行から始まる音響（BGM・効果音）があるため分割できません。先に音響の設定を変更してください。',
    '行の分割位置が範囲外です。',
    '行の分割結果を確認できませんでした。',
    '未保存の本文があるため行の分割できません。先に保存するか変更を破棄してください。',
    '演出編集を閉じてから行の分割してください。',
    '再生中は行の分割できません。停止してから操作してください。',
    '音声の準備中は行の分割できません。完了を待ってから操作してください。',
  ];
  for (const key of keys) {
    const value = dict[key];
    assert.ok(Array.isArray(value), `missing dictionary key: ${key}`);
    assert.equal(value.length, 4, `tuple length for: ${key}`);
    for (const item of value) assert.ok(typeof item === 'string' && item.trim().length > 0, `empty translation for: ${key}`);
  }
  for (const [key, value] of Object.entries(dict)) {
    assert.ok(Array.isArray(value) && value.length === 4, `tuple length for: ${key}`);
  }
});

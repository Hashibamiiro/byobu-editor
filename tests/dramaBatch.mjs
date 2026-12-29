import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { planStructure } from '../src/core/structurePlan.ts';
import { StructureHistory, inferStructureChange } from '../src/core/structureHistory.ts';
import {
  applyStructureAudioChange,
  planStructureAudioRows,
  remapStructureCursor,
  restoreStructureAudio,
  sameStructureAudioSnapshot,
  snapshotStructureAudio,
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
      { lineId: 'l3', speaker: 'a', text: 'three' },
      { lineId: 'l4', speaker: 'b', text: 'single' },
      { lineId: 'l5', speaker: 'a', text: 'five', art: { asset: 'cg5', endLine: 6 } },
      { lineId: 'l6', speaker: 'b', text: 'six' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { zoom: 110 }, 2: { zoom: 120 }, 5: { zoom: 125 } },
      lines: { 0: { zoom: 130 }, 2: { zoom: 140 }, 5: { zoom: 145 } },
      presets: [{ name: 'p', value: { zoom: 150 } }],
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 7, volume: 20, loop: true, enabled: true },
      { id: 'se1', kind: 'se', asset: 's1', start: 3, end: 4, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'cross', kind: 'ambient', asset: 'air', start: 3, end: 5, volume: 10, loop: true, enabled: true },
      { id: 'late', kind: 'se', asset: 's2', start: 6, end: 6, volume: 30, loop: false, enabled: true, timing: 'start' },
    ],
  };
}

const splitParts = [
  { text: 'Hi', speaker: 'narrator' },
  { text: '「A」', speaker: 'a', reading: 'A' },
  { text: 'there', speaker: 'b' },
];
const batchOp = {
  kind: 'dramaBatch',
  rows: [
    { index: 1, source: 'Hi「A」there', lineId: 'l1', parts: splitParts },
    { index: 4, source: 'single', lineId: 'l4', parts: [{ text: 'single', speaker: 'narrator' }] },
  ],
};

test('dramaBatch splits noncontiguous rows, reassigns single parts, uses fresh IDs and keeps unrelated lines', () => {
  const script = fixture();
  const before = structuredClone(script);
  const out = planStructure(script, 1, batchOp);
  assert.deepEqual(script, before, 'input must not be mutated');

  assert.equal(out.lines.length, 9);
  assert.deepEqual(out.lines.map((l) => l.text), [
    'zero', 'Hi', '「A」', 'there', 'two', 'three', 'single', 'five', 'six',
  ]);
  assert.deepEqual(out.lines.map((l) => l.speaker), [
    'a', 'narrator', 'a', 'b', 'b', 'a', 'narrator', 'a', 'b',
  ]);
  assert.equal(out.lines.slice(1, 4).map((l) => l.text).join(''), script.lines[1].text);

  // Every replacement line gets a fresh unique ID; unrelated lines keep theirs.
  const originalIds = new Set(script.lines.map((l) => l.lineId));
  const ids = out.lines.map((l) => l.lineId);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.ok(typeof id === 'string' && id.length > 0);
  for (const index of [1, 2, 3, 6]) {
    assert.ok(!originalIds.has(out.lines[index].lineId), `target line ${index} must have a fresh ID`);
  }
  assert.equal(out.lines[0].lineId, 'l0');
  assert.equal(out.lines[4].lineId, 'l2');
  assert.equal(out.lines[5].lineId, 'l3');
  assert.deepEqual(out.lines[5], script.lines[3]);
  assert.equal(out.lines[7].lineId, 'l5');
  assert.equal(out.lines[8].lineId, 'l6');
  assert.deepEqual(out.lines[8], script.lines[6]);

  // Harmless appearance fields carry to all parts; reading only where requested.
  for (const line of out.lines.slice(1, 4)) {
    assert.equal(line.expression, 'normal');
    assert.equal(line.image, 'hi.png');
    assert.deepEqual(line.custom, { keep: true });
  }
  assert.equal(out.lines[1].reading, undefined);
  assert.equal(out.lines[2].reading, 'A');
  assert.equal(out.lines[3].reading, undefined);
  assert.equal(out.lines[6].reading, undefined);

  // Absolute CG, book and sound anchors follow line identity across both targets.
  assert.equal(out.lines[0].art.endLine, 4);
  assert.equal(out.lines[4].art.endLine, 7);
  assert.equal(out.lines[7].art.endLine, 8);
  assert.deepEqual(Object.keys(out.book.scenes).map(Number).sort((a, b) => a - b), [0, 4, 7]);
  assert.deepEqual(Object.keys(out.book.lines).map(Number).sort((a, b) => a - b), [0, 4, 7]);
  assert.deepEqual(out.book.scenes[4], { zoom: 120 });
  assert.deepEqual(out.book.scenes[7], { zoom: 125 });
  assert.deepEqual(out.book.lines[7], { zoom: 145 });
  assert.deepEqual(out.book.presets, script.book.presets);
  const byId = Object.fromEntries(out.sounds.map((s) => [s.id, s]));
  assert.deepEqual([byId.bgm.start, byId.bgm.end], [1, 9]);
  assert.deepEqual([byId.se1.start, byId.se1.end], [5, 6]);
  assert.deepEqual([byId.cross.start, byId.cross.end], [5, 7]);
  assert.deepEqual([byId.late.start, byId.late.end], [8, 8]);
  assert.equal(byId.se1.timing, 'start');
});

test('dramaBatch accepts unsorted rows without lineId and can reassign one speaker in place', () => {
  const script = fixture();
  const op = {
    kind: 'dramaBatch',
    rows: [
      { index: 4, source: 'single', parts: [{ text: 'single', speaker: 'narrator' }] },
      { index: 1, source: 'Hi「A」there', parts: splitParts },
    ],
  };
  const out = planStructure(script, 1, op);
  assert.equal(out.lines.length, 9);
  assert.deepEqual(out.lines.map((l) => l.text), [
    'zero', 'Hi', '「A」', 'there', 'two', 'three', 'single', 'five', 'six',
  ]);
  assert.equal(out.lines[6].speaker, 'narrator');
  assert.notEqual(out.lines[6].lineId, 'l4');
  assert.deepEqual(
    inferStructureChange(script, out, 1, op),
    { kind: 'dramaBatch', rows: [{ index: 1, count: 3 }, { index: 4, count: 1 }] },
  );

  const onlyReassign = planStructure(script, 4, {
    kind: 'dramaBatch',
    rows: [{ index: 4, source: 'single', lineId: 'l4', parts: [{ text: 'single', speaker: 'a' }] }],
  });
  assert.equal(onlyReassign.lines.length, script.lines.length);
  assert.equal(onlyReassign.lines[4].speaker, 'a');
  assert.equal(onlyReassign.lines[4].text, 'single');
  assert.notEqual(onlyReassign.lines[4].lineId, 'l4');
  assert.deepEqual(onlyReassign.lines.map((l, i) => i === 4 ? null : l.lineId),
    script.lines.map((l, i) => i === 4 ? null : l.lineId));
  assert.deepEqual(
    inferStructureChange(script, onlyReassign, 4, {
      kind: 'dramaBatch',
      rows: [{ index: 4, source: 'single', lineId: 'l4', parts: [{ text: 'single', speaker: 'a' }] }],
    }),
    { kind: 'dramaBatch', rows: [{ index: 4, count: 1 }] },
  );
});

test('dramaBatch validates rows, source, identities, parts, concatenation and shape', () => {
  const script = fixture();
  const before = structuredClone(script);
  const throws = (op, pattern) => {
    assert.throws(() => planStructure(script, 1, op), pattern);
    assert.deepEqual(script, before, 'refused batch must not mutate input');
  };
  throws({ kind: 'dramaBatch' }, /一括分割する行/);
  throws({ kind: 'dramaBatch', rows: [] }, /一括分割する行/);
  throws({ kind: 'dramaBatch', rows: [null] }, /一括分割行/);
  throws({ kind: 'dramaBatch', rows: [{ index: 9, source: 'x', parts: [{ text: 'x', speaker: 'a' }] }] }, /行番号/);
  throws({
    kind: 'dramaBatch',
    rows: [
      { index: 1, source: 'Hi「A」there', parts: splitParts },
      { index: 1, source: 'Hi「A」there', parts: splitParts },
    ],
  }, /重複/);
  throws({ kind: 'dramaBatch', rows: [{ index: 1, parts: splitParts }] }, /分割元/);
  throws({ kind: 'dramaBatch', rows: [{ index: 1, source: 'stale', parts: splitParts }] }, /一致|読み込み直/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 1, source: 'Hi「A」there', lineId: 'wrong', parts: splitParts }],
  }, /行ID|一致|読み込み直/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 1, source: 'Hi「A」there', lineId: 7, parts: splitParts }],
  }, /行ID/);
  throws({ kind: 'dramaBatch', rows: [{ index: 1, source: 'Hi「A」there', parts: [] }] }, /分割後/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 1, source: 'Hi「A」there', parts: [splitParts[0], splitParts[1], { text: 'there', speaker: 'ghost' }] }],
  }, /話者/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 1, source: 'Hi「A」there', parts: [splitParts[0], splitParts[1], { text: '', speaker: 'b' }] }],
  }, /本文/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 1, source: 'Hi「A」there', parts: [splitParts[0], splitParts[1], { text: 'there!', speaker: 'b' }] }],
  }, /一致/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 1, source: 'Hi「A」there', parts: [{ text: 'Hi', speaker: 'a', reading: '' }, { text: '「A」there', speaker: 'b' }] }],
  }, /読み上げ/);
  throws({
    kind: 'dramaBatch',
    rows: [{ index: 4, source: 'single', parts: [{ text: 'single', speaker: 'a' }, { text: 'x', speaker: 'b' }] }],
  }, /一致/);
});

test('dramaBatch guards infoOnly, audio, takes, readings and line-anchored cues per row', () => {
  const reject = (mutate, pattern) => {
    const script = fixture();
    mutate(script);
    assert.throws(() => planStructure(script, 1, batchOp), pattern);
  };
  reject((s) => { s.lines[1].infoOnly = true; }, /情報のみ/);
  reject((s) => { s.lines[1].audioParts = ['voice.wav']; }, /音声|テイク/);
  reject((s) => { s.lines[1].detachedAudioParts = ['voice.wav']; }, /音声|テイク/);
  reject((s) => { s.lines[1].voiceReview = { originalText: 'Hi「A」there', status: 'pending' }; }, /音声|テイク/);
  reject((s) => { s.lines[1].reading = 'カスタム読み'; }, /読み上げ|演技/);
  reject((s) => { s.lines[1].takeDraft = { text: 'draft', voice: 'v', seed: 1 }; }, /読み上げ|演技/);
  reject((s) => { s.lines[1].ttsText = 'tts'; }, /読み上げ|演技/);
  reject((s) => { s.lines[1].enter = ['a']; }, /演出/);
  reject((s) => { s.lines[1].afterCast = { exit: ['a'] }; }, /演出/);
  reject((s) => { s.lines[1].reaction = { a: 'happy' }; }, /演出/);
  reject((s) => { s.lines[0].art = undefined; s.lines[1].art = { asset: 'cgx' }; }, /演出/);
  reject((s) => { s.book.scenes[1] = { zoom: 1 }; }, /場面/);
  reject((s) => { s.book.lines[1] = { zoom: 1 }; }, /演出/);
  reject((s) => {
    s.sounds.push({ id: 'atLine', kind: 'se', asset: 'x', start: 2, end: 2, volume: 1, loop: false, enabled: true, timing: 'start' });
  }, /音響/);
  // Guard applies to the second noncontiguous target too (single-part reassignment).
  reject((s) => { s.lines[4].infoOnly = true; }, /情報のみ/);
  reject((s) => { s.lines[4].reading = 'シングル'; }, /読み上げ|演技/);
  reject((s) => { s.book.scenes[4] = { zoom: 1 }; }, /場面/);
  reject((s) => {
    s.sounds.push({ id: 'atLine4', kind: 'se', asset: 'x', start: 5, end: 5, volume: 1, loop: false, enabled: true, timing: 'start' });
  }, /音響/);
});

test('inferStructureChange verifies batch results and rejects tampering or stale identity', () => {
  const script = fixture();
  const out = planStructure(script, 1, batchOp);
  assert.deepEqual(
    inferStructureChange(script, out, 1, batchOp),
    { kind: 'dramaBatch', rows: [{ index: 1, count: 3 }, { index: 4, count: 1 }] },
  );

  const tamper = (mutate) => {
    const copy = structuredClone(out);
    mutate(copy);
    assert.throws(() => inferStructureChange(script, copy, 1, batchOp), /分割結果/);
  };
  tamper((s) => { s.lines[2].speaker = 'b'; });
  tamper((s) => { s.lines[2].reading = undefined; });
  tamper((s) => { s.lines[4].text = 'changed'; });
  tamper((s) => { s.lines[1].lineId = 'l1'; });
  tamper((s) => { s.lines[1].lineId = s.lines[2].lineId; });
  tamper((s) => { s.lines.splice(8, 1); });
  tamper((s) => { s.lines.push({ lineId: 'extra', speaker: 'a', text: 'extra' }); });
  tamper((s) => { s.lines[1].lineId = ''; });

  assert.throws(
    () => inferStructureChange(script, out, 1, { ...batchOp, rows: [{ ...batchOp.rows[0], source: 'stale' }, batchOp.rows[1]] }),
    /一致|読み込み直/,
  );
  assert.throws(
    () => inferStructureChange(script, out, 1, { ...batchOp, rows: [{ ...batchOp.rows[0], lineId: 'other' }, batchOp.rows[1]] }),
    /行ID|一致|読み込み直/,
  );
  assert.throws(
    () => inferStructureChange(script, out, 1, { kind: 'dramaBatch', rows: [] }),
    /一括分割する行/,
  );
  assert.throws(
    () => inferStructureChange(script, out, 1, { kind: 'dramaBatch', rows: [batchOp.rows[0], batchOp.rows[0]] }),
    /重複/,
  );
  const infoBefore = fixture();
  infoBefore.lines[1].infoOnly = true;
  assert.throws(
    () => inferStructureChange(infoBefore, out, 1, batchOp),
    /情報のみ/,
  );

  const plainBefore = { lines: [{ speaker: 'a', text: 'Hi' }, { speaker: 'a', text: 'ok' }] };
  const plainAfter = { lines: [{ speaker: 'b', text: 'Hi' }, { speaker: 'a', text: 'ok' }] };
  assert.deepEqual(
    inferStructureChange(plainBefore, plainAfter, 0, {
      kind: 'dramaBatch',
      rows: [{ index: 0, source: 'Hi', parts: [{ text: 'Hi', speaker: 'b' }] }],
    }),
    { kind: 'dramaBatch', rows: [{ index: 0, count: 1 }] },
  );
});

test('persisted audio rows remap by line identity across noncontiguous batch rows and guard targets', () => {
  const take = (id, line) => ({ id, line, voice: 'v', text: 't', seed: 1, seconds: 1, createdAt: 1 });
  const row = (key, data) => ({ owner: 'w', key, data });
  const bytes = (n) => new Uint8Array([n]).buffer;
  const text = (value) => new TextEncoder().encode(value).buffer;
  const rows = [
    row('take:' + JSON.stringify(take('t0', 0)), bytes(0)),
    row('take:' + JSON.stringify(take('t2', 2)), bytes(2)),
    row('take:' + JSON.stringify(take('t5', 5)), bytes(5)),
    row('take:' + JSON.stringify(take('t6', 6)), bytes(6)),
    row('choice:0', text('t0')),
    row('choice:2', text('t2')),
    row('choice:5', text('t5')),
    row('choice:6', text('t6')),
    row('note:t2', text('memo2')),
    row('note:t5', text('memo5')),
    row('enabled', new ArrayBuffer(0)),
    row('cache-chunk', new ArrayBuffer(0)),
  ];
  const change = { kind: 'dramaBatch', rows: [{ index: 4, count: 1 }, { index: 1, count: 3 }] };
  const beforeKeys = rows.map((r) => r.key);
  const plan = planStructureAudioRows(rows, 7, change, 'w');
  assert.deepEqual(rows.map((r) => r.key), beforeKeys, 'input rows not mutated');

  const afterKeys = plan.afterRows.map((r) => r.key);
  const mapped = (id, line) => 'take:' + JSON.stringify(take(id, line));
  assert.ok(afterKeys.includes(mapped('t0', 0)));
  assert.ok(afterKeys.includes(mapped('t2', 4)));
  assert.ok(afterKeys.includes(mapped('t5', 7)));
  assert.ok(afterKeys.includes(mapped('t6', 8)));
  assert.ok(!afterKeys.includes(mapped('t2', 2)));
  assert.ok(!afterKeys.includes(mapped('t5', 5)));
  assert.ok(!afterKeys.includes(mapped('t6', 6)));
  assert.ok(afterKeys.includes('choice:0'));
  assert.ok(afterKeys.includes('choice:4'));
  assert.ok(afterKeys.includes('choice:7'));
  assert.ok(afterKeys.includes('choice:8'));
  assert.ok(!afterKeys.includes('choice:2') && !afterKeys.includes('choice:5') && !afterKeys.includes('choice:6'));
  assert.ok(afterKeys.includes('note:t2') && afterKeys.includes('note:t5'));
  assert.ok(afterKeys.includes('enabled') && afterKeys.includes('cache-chunk'));
  assert.equal(new TextDecoder().decode(plan.afterRows.find((r) => r.key === 'choice:4').data), 't2');
  for (const oldKey of [mapped('t2', 2), mapped('t5', 5), mapped('t6', 6), 'choice:2', 'choice:5', 'choice:6']) {
    assert.ok(plan.deletes.includes(oldKey), `expected delete for ${oldKey}`);
  }
  assert.ok(plan.puts.every((p) => p.owner === 'w'));

  const withTargetTake = [
    ...rows.filter((r) => r.key !== 'choice:4'),
    row(mapped('t4', 4), bytes(4)),
    row('choice:4', text('t4')),
  ];
  // choice:4 is only valid with take t4, which is also on target line 4.
  assert.throws(
    () => planStructureAudioRows(withTargetTake, 7, change, 'w'),
    /音声|テイク/,
  );
  const withTargetChoiceOnly = [
    ...rows.filter((r) => r.key !== 'choice:4'),
    row(mapped('t4', 4), bytes(4)),
    row('choice:4', text('t4')),
  ];
  assert.throws(
    () => planStructureAudioRows(withTargetChoiceOnly, 7, change, 'w'),
    /音声|テイク/,
  );
  // A target line with only a stale/unrelated non-target take at another line works.
  assert.throws(
    () => planStructureAudioRows(rows, 7, { kind: 'dramaBatch', rows: [{ index: 7, count: 2 }] }, 'w'),
    /範囲外/,
  );
  assert.throws(
    () => planStructureAudioRows(rows, 7, { kind: 'dramaBatch', rows: [] }, 'w'),
    /不正/,
  );
});

function liveState() {
  const take = (id, line) => ({ id, line, voice: 'v', text: 't', seed: 1, seconds: 1, createdAt: 1 });
  const t0 = take('t0', 0);
  const t2 = take('t2', 2);
  const t5 = take('t5', 5);
  const t6 = take('t6', 6);
  return {
    takes: [t0, t2, t5, t6],
    choices: new Map([[0, 't0'], [2, 't2'], [5, 't5'], [6, 't6']]),
    persistedChoices: new Map([[0, 't0'], [2, 't2'], [5, 't5'], [6, 't6']]),
    detachedChoices: new Map([[2, 't2'], [6, 't6']]),
    staleLines: new Set([2, 6]),
    notes: new Map([['t2', 'memo2'], ['t5', 'memo5']]),
    saved: new Set([
      'take:' + JSON.stringify(t0),
      'take:' + JSON.stringify(t2),
      'take:' + JSON.stringify(t5),
      'take:' + JSON.stringify(t6),
      'choice:0', 'choice:2', 'choice:5', 'choice:6',
      'note:t2', 'note:t5', 'enabled', 'cache-chunk',
    ]),
    temporary: new Map([['temp', new ArrayBuffer(1)]]),
  };
}

test('live audio state remaps across batch rows, guards every target and restores cleanly', () => {
  const change = { kind: 'dramaBatch', rows: [{ index: 1, count: 3 }, { index: 4, count: 1 }] };
  const state = liveState();
  const before = snapshotStructureAudio(state);
  applyStructureAudioChange(state, change);
  assert.deepEqual(state.takes.map((t) => [t.id, t.line]), [
    ['t0', 0], ['t2', 4], ['t5', 7], ['t6', 8],
  ]);
  assert.deepEqual([...state.choices], [[0, 't0'], [4, 't2'], [7, 't5'], [8, 't6']]);
  assert.deepEqual([...state.persistedChoices], [[0, 't0'], [4, 't2'], [7, 't5'], [8, 't6']]);
  assert.deepEqual([...state.detachedChoices], [[4, 't2'], [8, 't6']]);
  assert.deepEqual([...state.staleLines], [4, 8]);
  assert.deepEqual([...state.notes], [['t2', 'memo2'], ['t5', 'memo5']]);
  assert.equal(state.temporary.size, 1);
  assert.ok(state.saved.has('note:t2') && state.saved.has('note:t5'));
  assert.ok(state.saved.has('enabled') && state.saved.has('cache-chunk'));
  assert.ok(state.saved.has('take:' + JSON.stringify({ ...before.takes[1], line: 4 })));
  assert.ok(state.saved.has('take:' + JSON.stringify({ ...before.takes[3], line: 8 })));
  assert.ok(state.saved.has('choice:4') && state.saved.has('choice:8'));
  assert.ok(!state.saved.has('choice:2') && !state.saved.has('choice:6'));
  restoreStructureAudio(state, before);
  assert.deepEqual(state.takes.map((t) => [t.id, t.line]), [
    ['t0', 0], ['t2', 2], ['t5', 5], ['t6', 6],
  ]);

  const reject = (mutate) => {
    const target = liveState();
    mutate(target);
    const snap = snapshotStructureAudio(target);
    assert.throws(() => applyStructureAudioChange(target, change), /音声|テイク/);
    assert.ok(sameStructureAudioSnapshot(snap, snapshotStructureAudio(target)), 'failed batch must not mutate state');
  };
  reject((s) => { s.takes.push({ id: 'tmp', line: 1, voice: 'v', text: 't', seed: 1, seconds: 1 }); });
  reject((s) => { s.choices.set(4, 'x'); });
  reject((s) => { s.detachedChoices.set(1, 'x'); });
  reject((s) => { s.staleLines.add(4); });
  reject((s) => { s.persistedChoices.set(1, 'x'); });
  reject((s) => { s.saved.add('take:' + JSON.stringify({ id: 'saved', line: 1, voice: 'v', text: 't', seed: 1, seconds: 1 })); });
  reject((s) => { s.saved.add('choice:4'); });
});

test('dramaBatch cursor remap follows line identity for all expanded and replaced rows', () => {
  const change = { kind: 'dramaBatch', rows: [{ index: 1, count: 3 }, { index: 4, count: 1 }] };
  assert.equal(remapStructureCursor(0, change, 9), 0);
  assert.equal(remapStructureCursor(1, change, 9), 1);
  assert.equal(remapStructureCursor(2, change, 9), 4);
  assert.equal(remapStructureCursor(3, change, 9), 5);
  assert.equal(remapStructureCursor(4, change, 9), 6);
  assert.equal(remapStructureCursor(5, change, 9), 7);
  assert.equal(remapStructureCursor(6, change, 9), 8);
  assert.equal(remapStructureCursor(99, change, 9), 8);
  const single = { kind: 'dramaBatch', rows: [{ index: 4, count: 1 }] };
  assert.equal(remapStructureCursor(3, single, 7), 3);
  assert.equal(remapStructureCursor(4, single, 7), 4);
  assert.equal(remapStructureCursor(6, single, 7), 6);
  const one = { kind: 'dramaBatch', rows: [{ index: 2, count: 4 }] };
  assert.equal(remapStructureCursor(2, one, 10), 2);
  assert.equal(remapStructureCursor(3, one, 10), 6);
  assert.equal(remapStructureCursor(8, one, 10), 9);
});

test('one batch history entry undoes and redoes the whole atomic script/audio snapshot', () => {
  const script = fixture();
  const out = planStructure(script, 1, batchOp);
  const history = new StructureHistory(5);
  history.push({
    workId: 'w',
    beforeScript: script,
    afterScript: out,
    beforeRows: [],
    afterRows: [],
    beforeLive: {
      takes: [], choices: new Map(), detachedChoices: new Map(), staleLines: new Set(),
      notes: new Map(), saved: new Set(), temporary: new Map(),
    },
    afterLive: {
      takes: [], choices: new Map(), detachedChoices: new Map(), staleLines: new Set(),
      notes: new Map(), saved: new Set(), temporary: new Map(),
    },
    beforeCursor: { stageIndex: null, scriptIndex: 1, takeLine: null, soundLine: null, soundPreview: null },
    afterCursor: { stageIndex: null, scriptIndex: 1, takeLine: null, soundLine: null, soundPreview: null },
  });
  assert.equal(history.undoSize, 1);
  assert.equal(history.canUndo, true);
  const undone = history.commitUndo();
  assert.equal(undone.beforeScript.lines.length, 7);
  assert.equal(history.canRedo, true);
  const redone = history.commitRedo();
  assert.equal(redone.afterScript.lines.length, 9);
  assert.equal(history.canUndo, true);
  assert.equal(history.canRedo, false);
});

test('useViewerStore wires dramaBatch through plan, infer, live audio guards and one history push', () => {
  const store = read('src/store/useViewerStore.ts');
  const start = store.indexOf('changeScriptStructure: async');
  const end = store.indexOf('undoScriptStructure:', start);
  assert.ok(start > 0 && end > start, 'changeScriptStructure implementation present');
  const body = store.slice(start, end);
  assert.match(body, /op\.kind === 'dramaBatch'/);
  assert.match(body, /Array\.isArray\(op\.rows\)/);
  assert.match(body, /行の一括分割/);
  assert.match(body, /planStructure\(storedScript, index, op\)/);
  assert.match(body, /inferStructureChange\(storedScript, plannedScript, index, op\)/);
  assert.match(body, /inferred\.kind === 'dramaBatch'/);
  assert.match(body, /for \(const row of inferred\.rows\)/);
  assert.match(body, /liveDramatizeTargetAudioIssue\(row\.index\)/);
  assert.equal((body.match(/structureHistory\.push\(/g) || []).length, 1);
});

test('dramaBatch dictionary covers new messages with complete four-language tuples and no duplicate keys', () => {
  const dictDir = fileURLToPath(new URL('../src/i18n/dict/', import.meta.url));
  const dict = JSON.parse(read('src/i18n/dict/dramaBatch.json'));
  const keys = [
    '一括分割する行が指定されていません。',
    '{0}番目の一括分割行が不正です。',
    '一括分割する行の行番号が不正です。',
    '一括分割する行が重複しています。',
    '分割元の行IDが不正です。',
    '分割元の行IDが現在の行と一致しません。台本を読み込み直してください。',
    '一括分割の指定が不正です。',
    '行の一括分割位置が範囲外です。',
    '未保存の本文があるため行の一括分割できません。先に保存するか変更を破棄してください。',
    '演出編集を閉じてから行の一括分割してください。',
    '再生中は行の一括分割できません。停止してから操作してください。',
    '音声の準備中は行の一括分割できません。完了を待ってから操作してください。',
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
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json') && file !== 'dramaBatch.json')) {
    const other = JSON.parse(read('src/i18n/dict/' + name));
    for (const key of Object.keys(dict)) {
      assert.ok(!Object.hasOwn(other, key), `duplicate dictionary key ${key} in ${name}`);
    }
  }
});

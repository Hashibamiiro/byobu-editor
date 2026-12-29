import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planLineDuplicate,
  normalizeDuplicateOptions,
  shiftLineIndex,
} from '../src/core/duplicateLine.ts';
import {
  applyDuplicateAudioUpdate,
  restoreDuplicateAudio,
  snapshotDuplicateAudio,
} from '../src/core/duplicateAudio.ts';

const ACTOR_A = {
  name: 'A', slot: 1, voice: 'va',
  expressions: { normal: 'a_normal', happy: 'a_happy' },
  outfits: { casual: 'a_casual' },
};
const ACTOR_B = { name: 'B', slot: 2, voice: 'vb', expressions: { normal: 'b_normal' } };
const ALL = { appearance: true, reading: true, voice: true, direction: true, se: true };
const NONE = { appearance: false, reading: false, voice: false, direction: false, se: false };

function fixture() {
  return {
    cast: { a: ACTOR_A, b: ACTOR_B },
    lines: [
      {
        lineId: 'l0', speaker: 'a', text: 'zero',
        expression: 'happy', outfit: 'casual', costume: 'dress',
        reaction: { b: 'sad' }, reading: 'reading0', acting: 'soft',
        ttsText: 'tts0', actingTags: ['quiet'],
        audioParts: ['vo0'], detachedAudioParts: ['vo0d'],
        voiceReview: { originalText: 'zero', status: 'keep', reviewedText: 'zero' },
        enter: ['a'], exit: ['a'], replace: { a: 'b' },
        art: { asset: 'cg0', endLine: 2, enter: 'fade', exit: 'fade', ms: 400 },
        image: 'img0', unknownField: 'must-not-copy',
      },
      { lineId: 'l1', speaker: 'b', text: 'one', audioParts: ['vo1'], art: { asset: 'cg1', endLine: 4 } },
      { lineId: 'l2', speaker: 'a', text: 'two' },
      { lineId: 'l3', speaker: 'b', text: 'three' },
    ],
    book: {
      base: { zoom: 100 },
      scenes: { 0: { actors: { a: { x: 10 } } }, 2: { actors: { a: { x: 20 } } } },
      lines: {
        0: { actors: { a: { x: 30 } }, changes: { actors: { a: { x: { x: 30 } } } } },
        1: { actors: { b: { x: 40 } } },
      },
      presets: [{ name: 'p', value: { zoom: 110 } }],
    },
    sounds: [
      { id: 'bgm', kind: 'bgm', asset: 'music', start: 1, end: 4, volume: 20, loop: true, enabled: true },
      { id: 'seStart', kind: 'se', asset: 'se-start', start: 1, end: 2, volume: 30, loop: false, enabled: true, timing: 'start', offsetMs: 100 },
      { id: 'seMid', kind: 'se', asset: 'se-mid', start: 3, end: 3, volume: 30, loop: false, enabled: true, timing: 'start' },
      { id: 'seBefore', kind: 'se', asset: 'se-before', start: 2, end: 2, volume: 30, loop: false, enabled: true, timing: 'before', offsetMs: 250, overlap: true },
    ],
  };
}

test('duplicate inserts after the selected line with only speaker/text by default', () => {
  const script = fixture();
  const before = structuredClone(script);
  const plan = planLineDuplicate(script, 0, NONE, { lineId: 'dup0' });
  assert.deepEqual(script, before, 'input must not be mutated');
  assert.equal(plan.position, 1);
  assert.equal(plan.nextScript.lines.length, 5);
  assert.deepEqual(plan.nextScript.lines[1], { lineId: 'dup0', speaker: 'a', text: 'zero' });
  assert.equal(plan.nextScript.lines[0].lineId, 'l0');
  assert.equal(plan.nextScript.lines[2].lineId, 'l1');
  assert.equal(plan.nextScript.lines[4].lineId, 'l3');
  assert.equal(new Set(plan.nextScript.lines.map((l) => l.lineId)).size, 5);
  // Never duplicate entrance/exit/replace/CG/image/review/unknown/history.
  for (const key of ['expression', 'outfit', 'costume', 'reaction', 'reading', 'acting', 'ttsText', 'actingTags', 'audioParts', 'detachedAudioParts', 'voiceReview', 'enter', 'exit', 'replace', 'art', 'image', 'unknownField']) {
    assert.equal(plan.nextScript.lines[1][key], undefined, `duplicate must not copy ${key}`);
  }
  // CG end lines shift so old covered lines stay covered.
  assert.equal(plan.nextScript.lines[0].art.endLine, 3);
  assert.equal(plan.nextScript.lines[2].art.endLine, 5);
});

test('all options copy appearance, acting/reading, embedded audio, line-only direction and start-line SE', () => {
  const script = fixture();
  const plan = planLineDuplicate(script, 0, ALL, { lineId: 'dup0', soundId: () => 'se-clone' });
  const dup = plan.nextScript.lines[1];
  assert.deepEqual(dup, {
    lineId: 'dup0', speaker: 'a', text: 'zero',
    expression: 'happy', outfit: 'casual', costume: 'dress',
    reaction: { b: 'sad' }, reading: 'reading0', acting: 'soft',
    ttsText: 'tts0', actingTags: ['quiet'],
    audioParts: ['vo0'],
  });
  assert.notEqual(dup.reaction, script.lines[0].reaction);
  assert.notEqual(dup.audioParts, script.lines[0].audioParts);
  assert.notEqual(dup.actingTags, script.lines[0].actingTags);
  assert.equal(plan.nextScript.lines[0].art.endLine, 3);
  assert.equal(plan.nextScript.lines[2].art.endLine, 5);
  // line-only direction copied to the duplicate; scene-level direction only shifted.
  assert.deepEqual(plan.nextScript.book.lines[1], script.book.lines[0]);
  assert.notEqual(plan.nextScript.book.lines[1], script.book.lines[0]);
  assert.deepEqual(plan.nextScript.book.lines[0], script.book.lines[0]);
  assert.deepEqual(plan.nextScript.book.lines[2], script.book.lines[1]);
  assert.deepEqual(Object.keys(plan.nextScript.book.lines).sort(), ['0', '1', '2']);
  assert.deepEqual(plan.nextScript.book.scenes, { 0: { actors: { a: { x: 10 } } }, 3: { actors: { a: { x: 20 } } } });
  assert.deepEqual(plan.nextScript.book.base, { zoom: 100 });
  assert.deepEqual(plan.nextScript.book.presets, script.book.presets);
  // sound ranges shift; only start-line SE is cloned.
  const sounds = plan.nextScript.sounds;
  assert.equal(sounds.length, 5);
  assert.equal(sounds.filter((t) => t.kind === 'bgm').length, 1);
  const byId = Object.fromEntries(sounds.map((t) => [t.id, t]));
  assert.deepEqual([byId.bgm.start, byId.bgm.end], [1, 5]);
  assert.deepEqual([byId.seStart.start, byId.seStart.end], [1, 3]);
  assert.deepEqual([byId.seMid.start, byId.seMid.end], [4, 4]);
  assert.deepEqual([byId.seBefore.start, byId.seBefore.end], [3, 3]);
  assert.equal(byId['se-clone'].asset, 'se-start');
  assert.equal(byId['se-clone'].kind, 'se');
  assert.equal(byId['se-clone'].timing, 'start');
  assert.equal(byId['se-clone'].offsetMs, 100);
  assert.deepEqual([byId['se-clone'].start, byId['se-clone'].end], [2, 3]);
  assert.equal(new Set(sounds.map((t) => t.id)).size, sounds.length);
});

test('direction option never copies scene-level direction when the line has no line override', () => {
  const script = {
    cast: { a: ACTOR_A },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero' },
      { lineId: 'l1', speaker: 'a', text: 'one' },
    ],
    book: { base: {}, scenes: { 0: { zoom: 120 } }, lines: {} },
  };
  const plan = planLineDuplicate(script, 0, ALL, { lineId: 'dup' });
  assert.deepEqual(plan.nextScript.book.lines, {});
  assert.deepEqual(plan.nextScript.book.scenes, { 0: { zoom: 120 } });
});

test('scene boundaries after the duplicate point shift; boundary at selected line stays', () => {
  const script = {
    cast: { a: ACTOR_A },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero' },
      { lineId: 'l1', speaker: 'a', text: 'one' },
      { lineId: 'l2', speaker: 'a', text: 'two' },
    ],
    book: { base: {}, scenes: { 0: { zoom: 100 }, 1: { zoom: 130 }, 2: { zoom: 140 } }, lines: {} },
  };
  const plan = planLineDuplicate(script, 0, NONE, { lineId: 'dup' });
  assert.deepEqual(Object.keys(plan.nextScript.book.scenes).sort(), ['0', '2', '3']);
  assert.deepEqual(plan.nextScript.book.scenes[2], { zoom: 130 });
  assert.deepEqual(plan.nextScript.book.scenes[3], { zoom: 140 });
});

test('CG ending on the selected line is not extended over the duplicate', () => {
  const script = {
    cast: { a: ACTOR_A },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'zero' },
      { lineId: 'l1', speaker: 'a', text: 'one', art: { asset: 'cg', endLine: 2 } },
      { lineId: 'l2', speaker: 'a', text: 'two' },
    ],
  };
  const plan = planLineDuplicate(script, 1, NONE, { lineId: 'dup' });
  assert.equal(plan.nextScript.lines[1].art.endLine, 2);
  assert.equal(plan.nextScript.lines[2].art, undefined);
});

test('duplicating the last line works and preserves all existing refs', () => {
  const script = fixture();
  script.book.lines = { 0: { zoom: 100 }, 1: { zoom: 101 }, 2: { zoom: 102 }, 3: { zoom: 103 } };
  const plan = planLineDuplicate(script, 3, ALL, { lineId: 'dup3', soundId: () => 'never' });
  assert.equal(plan.nextScript.lines.length, 5);
  assert.equal(plan.position, 4);
  assert.equal(plan.nextScript.lines[4].lineId, 'dup3');
  assert.equal(plan.nextScript.lines[4].text, 'three');
  // Selected line's art/CG range isn't copied.
  assert.equal(plan.nextScript.lines[4].art, undefined);
  // All old line keys stay put; line-only direction is copied for the new last line.
  assert.deepEqual(Object.keys(plan.nextScript.book.lines).sort(), ['0', '1', '2', '3', '4']);
  assert.deepEqual(plan.nextScript.book.lines[4], script.book.lines[3]);
  // Sounds ending before/at selected line do not shift; SE at line 4? none selected start4.
  assert.equal(plan.nextScript.sounds.find((t) => t.id === 'bgm').end, 4);
});

test('normalizeDuplicateOptions defaults missing flags to false and rejects non-booleans', () => {
  assert.deepEqual(normalizeDuplicateOptions(undefined), NONE);
  assert.deepEqual(normalizeDuplicateOptions({ voice: true }), { ...NONE, voice: true });
  assert.throws(() => normalizeDuplicateOptions(null), /複製/);
  assert.throws(() => normalizeDuplicateOptions([]), /複製/);
  assert.throws(() => normalizeDuplicateOptions({ appearance: 'yes' }), /真偽値/);
  assert.throws(() => normalizeDuplicateOptions({ se: 1 }), /真偽値/);
});

test('shiftLineIndex shifts only old lines after the selected line', () => {
  assert.equal(shiftLineIndex(0, 1), 0);
  assert.equal(shiftLineIndex(1, 1), 1);
  assert.equal(shiftLineIndex(2, 1), 3);
  assert.equal(shiftLineIndex(5, 1), 6);
});

test('rejects invalid input, unsafe audio state and malformed refs without mutating', () => {
  const cases = [
    [() => null, 0, NONE, /台本/],
    [() => ({ cast: { a: ACTOR_A }, lines: [] }), 0, NONE, /台本/],
    [fixture, -1, NONE, /行番号/],
    [fixture, 4, NONE, /行番号/],
    [fixture, 1.5, NONE, /行番号/],
    [fixture, 0, { ...NONE, voice: 'x' }, /真偽値/],
    [() => {
      const s = fixture();
      s.lines[1].lineId = 'l0';
      return s;
    }, 0, NONE, /重複/],
    [() => {
      const s = fixture();
      s.lines[0].speaker = 'missing';
      return s;
    }, 0, NONE, /話者|本文/],
    [() => {
      const s = fixture();
      s.lines[0].text = 42;
      return s;
    }, 0, NONE, /話者|本文/],
    [() => {
      const s = fixture();
      s.lines[0].voiceReview = { originalText: 'zero', status: 'pending' };
      return s;
    }, 0, NONE, /音声確認|確認中/],
    [() => {
      const s = fixture();
      s.lines[0].voiceReview = { originalText: 'zero', status: 'keep', reviewedText: 'stale' };
      return s;
    }, 0, NONE, /音声確認|確認中|古い/],
    [() => {
      const s = fixture();
      s.book.lines = { x: { zoom: 100 } };
      return s;
    }, 0, NONE, /演出/],
    [() => {
      const s = fixture();
      s.book.scenes = { 9: { zoom: 100 } };
      return s;
    }, 0, NONE, /演出/],
    [() => {
      const s = fixture();
      s.sounds[0].start = 0;
      return s;
    }, 0, NONE, /音響/],
    [() => {
      const s = fixture();
      s.sounds[1].end = 9;
      return s;
    }, 0, NONE, /音響/],
    [() => {
      const s = fixture();
      s.lines[0].art.endLine = 0;
      return s;
    }, 0, NONE, /CG|表示範囲/],
    [() => {
      const s = fixture();
      s.lines[0].art.endLine = 9;
      return s;
    }, 0, NONE, /CG|表示範囲/],
    [() => {
      const s = fixture();
      return s;
    }, 0, NONE, /行ID/],
  ];
  // The last case is valid structurally; give it a colliding explicit ID instead.
  cases[cases.length - 1] = [fixture, 0, NONE, /行ID/];
  for (const [make, index, options, re, ids] of cases) {
    const script = make();
    if (!script) {
      assert.throws(() => planLineDuplicate(script, index, options), re);
      continue;
    }
    const before = structuredClone(script);
    const opts = ids ?? (re.source.includes('行ID') ? { lineId: 'l0' } : undefined);
    assert.throws(() => planLineDuplicate(script, index, options, opts), re);
    assert.deepEqual(script, before);
  }
});

test('tts live state: shift takes, choices, detached, stale and saved; clone adopted take without memo', () => {
  const take0 = { id: 't0', line: 0, voice: 'va', text: 'zero', seed: 1, seconds: 1, createdAt: 10 };
  const take1 = { id: 't1', line: 1, voice: 'va', text: 'one', seed: 2, seconds: 1, createdAt: 11 };
  const take2 = { id: 't2', line: 2, voice: 'va', text: 'two', seed: 3, seconds: 1, createdAt: 12 };
  const state = {
    takes: [take0, take1, take2],
    choices: new Map([[0, 't0'], [1, 't1'], [2, 't2']]),
    detachedChoices: new Map([[2, 't2']]),
    staleLines: new Set([1, 2]),
    notes: new Map([['t2', 'memo t2'], ['t1', 'memo t1']]),
    temporary: new Map([['t1', new Uint8Array([1, 2, 3]).buffer]]),
    saved: new Set(['take:' + JSON.stringify(take0), 'take:' + JSON.stringify(take1), 'take:' + JSON.stringify(take2), 'choice:0', 'choice:1', 'choice:2', 'note:t1', 'note:t2', 'chunk']),
  };

  const snap = snapshotDuplicateAudio(state);
  const newTake = { id: 'tn', line: 2, voice: 'va', text: 'one', seed: 2, seconds: 1, createdAt: 13 };
  const keyMap = new Map([
    ['take:' + JSON.stringify(take2), 'take:' + JSON.stringify({ ...take2, line: 3 })],
    ['choice:2', 'choice:3'],
  ]);
  applyDuplicateAudioUpdate(state, {
    index: 1, position: 2, voice: true, keyMap,
    sourceChoiceId: 't1', newTake, newTakePersisted: false, newChoicePersisted: false,
    tempData: new Uint8Array([1, 2, 3]).buffer,
    addedSavedKeys: [],
  });

  assert.deepEqual(state.takes.map((t) => [t.id, t.line]), [['t0', 0], ['t1', 1], ['t2', 3], ['tn', 2]]);
  assert.deepEqual([...state.choices.entries()].sort((a, b) => a[0] - b[0]), [[0, 't0'], [1, 't1'], [2, 'tn'], [3, 't2']]);
  assert.deepEqual([...state.detachedChoices.entries()], [[3, 't2']]);
  assert.deepEqual([...state.staleLines].sort((a, b) => a - b), [1, 3]);
  assert.equal(state.notes.get('t2'), 'memo t2');
  assert.equal(state.notes.get('t1'), 'memo t1');
  assert.equal(state.notes.has('tn'), false, 'memo/history must not be duplicated');
  assert.ok(state.temporary.has('tn') && state.temporary.has('t1'));
  assert.equal(state.temporary.get('tn').byteLength, 3);
  assert.ok(state.saved.has('take:' + JSON.stringify({ ...take2, line: 3 })));
  assert.ok(!state.saved.has('take:' + JSON.stringify(take2)));
  assert.ok(state.saved.has('choice:3'));
  assert.ok(!state.saved.has('choice:2'));
  assert.ok(state.saved.has('note:t2') && state.saved.has('note:t1') && state.saved.has('chunk'));

  restoreDuplicateAudio(state, snap);
  assert.deepEqual(state.takes, [take0, take1, take2]);
  assert.deepEqual([...state.choices.entries()], [[0, 't0'], [1, 't1'], [2, 't2']]);
  assert.deepEqual([...state.detachedChoices.entries()], [[2, 't2']]);
  assert.deepEqual([...state.staleLines].sort((a, b) => a - b), [1, 2]);
  assert.equal(state.temporary.has('tn'), false);
  assert.deepEqual([...state.saved].sort(), ['choice:0', 'choice:1', 'choice:2', 'chunk', 'note:t1', 'note:t2', 'take:' + JSON.stringify(take0), 'take:' + JSON.stringify(take1), 'take:' + JSON.stringify(take2)].sort());
});

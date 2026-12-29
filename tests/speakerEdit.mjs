import test from 'node:test';
import assert from 'node:assert/strict';
import { speakerChoices } from '../src/core/speakerEdit.ts';
import { planScriptSpeakerSave } from '../src/core/scriptPersist.ts';

const actor = (slot) => ({ name: `A${slot}`, slot, voice: `v${slot}`, expressions: { normal: 'n' } });
const stageScript = () => ({
  cast: {
    narrator: { name: '地の文', slot: 0, voice: 'vn' },
    a: actor(1),
    b: actor(2),
    c: actor(2),
  },
  initialCast: ['a'],
  lines: [
    { lineId: 'l0', speaker: 'a', text: 'zero' },
    { lineId: 'l1', speaker: 'b', text: 'one', enter: ['b'] },
    { lineId: 'l2', speaker: 'a', text: 'two', exit: ['a'] },
    { lineId: 'l3', speaker: 'c', text: 'three', replace: { b: 'c' } },
    { lineId: 'l4', speaker: 'narrator', text: 'four' },
  ],
});

test('speakerChoices returns narrator plus actors on stage after current line stage events', () => {
  const script = stageScript();
  assert.deepEqual(speakerChoices(script, 0), ['narrator', 'a']);
  assert.deepEqual(speakerChoices(script, 1), ['narrator', 'a', 'b']);
  assert.deepEqual(speakerChoices(script, 2), ['narrator', 'b']);
  assert.deepEqual(speakerChoices(script, 3), ['narrator', 'c']);
  assert.deepEqual(speakerChoices(script, 4), ['narrator', 'c']);
  assert.deepEqual(speakerChoices(script, 0), ['narrator', 'a']);
});

test('speakerChoices supports legacy scripts without initialCast and always includes narrator', () => {
  const legacy = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2), off: { slot: 0 } },
    lines: [{ speaker: 'a', text: 'x' }],
  };
  assert.deepEqual(speakerChoices(legacy, 0), ['narrator', 'a', 'b']);
  const entered = {
    cast: legacy.cast,
    lines: [{ speaker: 'a', text: 'x', enter: ['off'] }],
  };
  assert.deepEqual(speakerChoices(entered, 0), ['narrator', 'a', 'b', 'off']);
});

test('speakerChoices rejects bad scripts and line indices', () => {
  const script = stageScript();
  assert.throws(() => speakerChoices(script, -1), /行番号/);
  assert.throws(() => speakerChoices(script, 9), /行番号/);
  assert.throws(() => speakerChoices(null, 0), /台本/);
  assert.throws(() => speakerChoices({ cast: {}, lines: [] }, 0), /台本|行番号/);
  assert.throws(() => speakerChoices({ cast: {}, lines: [{ speaker: 'x', text: 't' }] }, 0), /話者|台本|行番号/);
  const badInitial = { ...script, initialCast: 'a' };
  assert.throws(() => speakerChoices(badInitial, 0), /initialCast/);
});

test('speaker change rejects speakers that are not on stage for that line', () => {
  const script = stageScript();
  assert.throws(() => planScriptSpeakerSave(script, 0, 'b', 'detach'), /選べません|指定できない/);
  assert.throws(() => planScriptSpeakerSave(script, 0, 'missing', 'detach'), /配役/);
  assert.throws(() => planScriptSpeakerSave(script, 9, 'a', 'detach'), /行番号/);
  assert.throws(() => planScriptSpeakerSave(script, 0, 'a', 'other'), /確認結果|不正/);
});

test('speaker change pending keeps old audio in the draft but blocks playback', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'], expression: 'happy' },
      { lineId: 'l1', speaker: 'a', text: 'に' },
    ],
  };
  const before = structuredClone(base);
  const plan = planScriptSpeakerSave(base, 0, 'b', 'pending');
  assert.deepEqual(base, before);
  const line = plan.nextScript.lines[0];
  assert.equal(line.lineId, 'l0');
  assert.equal(line.speaker, 'b');
  assert.equal(line.text, 'いち');
  assert.equal(line.expression, 'happy');
  assert.deepEqual(line.audioParts, ['vo0']);
  assert.equal(line.detachedAudioParts, undefined);
  assert.deepEqual(line.voiceReview, {
    originalText: 'いち', status: 'pending', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(plan.nextScript.lines[1], base.lines[1]);
  assert.equal(plan.changed, true);
  assert.equal(plan.speakerChanged, true);
  assert.equal(plan.previousSpeaker, 'a');
  assert.equal(plan.speaker, 'b');
  assert.deepEqual(plan.detachLines, []);
  assert.deepEqual(plan.reattachLines, []);
  assert.deepEqual(plan.blockedLines, [0]);
});

test('explicit keep retains embedded voice and records the original speaker', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'], art: { asset: 'cg', endLine: 1 } }],
  };
  const plan = planScriptSpeakerSave(base, 0, 'b', 'keep');
  const line = plan.nextScript.lines[0];
  assert.equal(line.speaker, 'b');
  assert.deepEqual(line.audioParts, ['vo0']);
  assert.deepEqual(line.art, base.lines[0].art);
  assert.deepEqual(line.voiceReview, {
    originalText: 'いち', status: 'keep', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(plan.blockedLines, []);
  assert.deepEqual(plan.detachLines, []);
  assert.deepEqual(plan.reattachLines, []);
});

test('default detach moves embedded voice to production metadata and unblocks the line', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [{
      lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'], detachedAudioParts: ['old'],
    }],
  };
  const plan = planScriptSpeakerSave(base, 0, 'b', 'detach');
  const line = plan.nextScript.lines[0];
  assert.equal(line.speaker, 'b');
  assert.equal(line.audioParts, undefined);
  assert.deepEqual(line.detachedAudioParts, ['old', 'vo0']);
  assert.deepEqual(line.voiceReview, {
    originalText: 'いち', status: 'detach', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(plan.detachLines, [0]);
  assert.deepEqual(plan.blockedLines, []);
});

test('adopted live choices follow the same pending/keep/detach decisions without changing take data', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち' }],
  };
  const pending = planScriptSpeakerSave(base, 0, 'b', 'pending', { hasLiveChoice: true, hasAdoptedChoice: () => true });
  assert.equal(pending.nextScript.lines[0].speaker, 'b');
  assert.deepEqual(pending.nextScript.lines[0].voiceReview, {
    originalText: 'いち', status: 'pending', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(pending.detachLines, []);
  assert.deepEqual(pending.blockedLines, [0]);

  const kept = planScriptSpeakerSave(base, 0, 'b', 'keep', { hasLiveChoice: true, hasAdoptedChoice: () => true });
  assert.deepEqual(kept.nextScript.lines[0].voiceReview, {
    originalText: 'いち', status: 'keep', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(kept.detachLines, []);
  assert.deepEqual(kept.blockedLines, []);

  const detached = planScriptSpeakerSave(base, 0, 'b', 'detach', { hasLiveChoice: true, hasAdoptedChoice: () => true });
  assert.deepEqual(detached.detachLines, [0]);
  assert.deepEqual(detached.blockedLines, []);
  assert.equal(detached.nextScript.lines[0].audioParts, undefined);
});

test('silent lines change speaker and record provenance without live audio', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち' }],
  };
  const plan = planScriptSpeakerSave(base, 0, 'b', 'detach');
  assert.equal(plan.nextScript.lines[0].speaker, 'b');
  assert.deepEqual(plan.nextScript.lines[0].voiceReview, {
    originalText: 'いち', status: 'detach', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(plan.blockedLines, []);
  assert.equal(plan.changed, true);
});

test('keep explicitly re-adopts detached embedded audio and detached choice flags', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [{
      lineId: 'l0', speaker: 'a', text: 'いち', detachedAudioParts: ['vo0'],
      voiceReview: { originalText: 'いち', status: 'detach', reviewedText: 'いち' },
    }],
  };
  const plan = planScriptSpeakerSave(base, 0, 'b', 'keep');
  const line = plan.nextScript.lines[0];
  assert.equal(line.speaker, 'b');
  assert.deepEqual(line.audioParts, ['vo0']);
  assert.equal(line.detachedAudioParts, undefined);
  assert.equal(line.voiceReview.status, 'keep');
  assert.equal(line.voiceReview.originalSpeaker, 'a');
  assert.equal(line.voiceReview.reviewedSpeaker, 'b');
  assert.deepEqual(plan.reattachLines, [0]);
  assert.deepEqual(plan.blockedLines, []);

  const choiceOnly = {
    cast: base.cast,
    initialCast: base.initialCast,
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち', voiceReview: { originalText: 'いち', status: 'detach', reviewedText: 'いち' } }],
  };
  const readoptChoice = planScriptSpeakerSave(choiceOnly, 0, 'b', 'keep', { hasDetachedChoice: true });
  assert.deepEqual(readoptChoice.reattachLines, [0]);
  assert.equal(readoptChoice.nextScript.lines[0].voiceReview.status, 'keep');
});

test('same speaker is rejected and legacy lines receive stable IDs preserving existing IDs', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [
      { lineId: 'fixed', speaker: 'a', text: 'いち', audioParts: ['vo0'] },
      { speaker: 'a', text: 'に' },
    ],
  };
  assert.throws(() => planScriptSpeakerSave(base, 0, 'a', 'detach'), /同じ話者/);

  const plan = planScriptSpeakerSave(base, 0, 'b', 'detach');
  assert.equal(plan.nextScript.lines[0].lineId, 'fixed');
  assert.equal(typeof plan.nextScript.lines[1].lineId, 'string');
  assert.ok(plan.nextScript.lines[1].lineId.length > 0);
  assert.notEqual(plan.nextScript.lines[1].lineId, 'fixed');
  assert.equal(plan.nextScript.lines[1].text, 'に');
  assert.equal(plan.nextScript.lines[1].speaker, 'a');
});

test('speaker planner rejects structural drift/fabricated reviews and missing IDs only where invalid', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
    initialCast: ['a', 'b'],
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'] }],
  };
  const duplicate = {
    cast: base.cast,
    initialCast: base.initialCast,
    lines: [{ lineId: 'x', speaker: 'a', text: 'いち' }, { lineId: 'x', speaker: 'a', text: 'に' }],
  };
  assert.throws(() => planScriptSpeakerSave(duplicate, 0, 'b', 'detach'), /重複/);
  const badReview = {
    cast: base.cast,
    initialCast: base.initialCast,
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'], voiceReview: { originalText: 'いち', status: 'x' } }],
  };
  assert.throws(() => planScriptSpeakerSave(badReview, 0, 'b', 'detach'), /音声確認/);
});

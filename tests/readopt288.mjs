import test from 'node:test';
import assert from 'node:assert/strict';
import {
  editText,
  ensureLineIds,
  resolveVoice,
  scriptEditIssue,
  setDetachedTakeId,
} from '../src/core/scriptEdit.ts';
import { applySpeakerChange, changeSpeakerDraft } from '../src/core/speakerEdit.ts';
import { planScriptTextSave } from '../src/core/scriptPersist.ts';

const actor = { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a' } };

const detached = () => ({
  cast: { a: actor },
  lines: [{
    lineId: 'l0',
    speaker: 'a',
    text: 'いち',
    detachedAudioParts: ['vo0'],
    voiceReview: {
      originalText: 'いち',
      status: 'detach',
      reviewedText: 'いち',
      detachedTakeId: 'tk-former',
    },
  }],
});

test('voiceReview accepts an optional production-only detached take id and rejects malformed ids', () => {
  assert.equal(scriptEditIssue(detached()), null);
  assert.doesNotThrow(() => ensureLineIds(detached()));

  for (const bad of ['', '   ', 7, null, {}, []]) {
    const script = detached();
    script.lines[0].voiceReview.detachedTakeId = bad;
    assert.match(scriptEditIssue(script) ?? '', /音声確認情報/);
  }
  const removed = detached();
  delete removed.lines[0].voiceReview.detachedTakeId;
  assert.equal(scriptEditIssue(removed), null);
});

test('text review edits preserve detached take metadata until the voice is re-adopted', () => {
  const base = detached();
  const before = structuredClone(base);
  const pending = editText(base, 0, 'あたらしい');
  assert.deepEqual(base, before, 'editText must stay immutable');
  assert.equal(pending.lines[0].voiceReview.status, 'pending');
  assert.equal(pending.lines[0].voiceReview.detachedTakeId, 'tk-former');

  const detachedAgain = resolveVoice(pending, 0, 'detach');
  assert.equal(detachedAgain.lines[0].voiceReview.status, 'detach');
  assert.equal(detachedAgain.lines[0].voiceReview.detachedTakeId, 'tk-former');

  const kept = resolveVoice(pending, 0, 'keep');
  assert.equal(kept.lines[0].voiceReview.status, 'keep');
  assert.equal(kept.lines[0].voiceReview.detachedTakeId, undefined);

  const plannedDetach = planScriptTextSave(
    planScriptTextSave(base, detachedAgain).nextScript.length ? base : base,
    detachedAgain,
  );
  assert.equal(plannedDetach.nextScript.lines[0].voiceReview.detachedTakeId, 'tk-former');
  const plannedKeep = planScriptTextSave(base, kept);
  assert.equal(plannedKeep.nextScript.lines[0].voiceReview.detachedTakeId, undefined);
});

test('setDetachedTakeId sets and clears metadata immutably and requires valid review metadata', () => {
  const base = detached();
  const before = structuredClone(base);

  const replaced = setDetachedTakeId(base, 0, 'tk-other');
  assert.deepEqual(base, before, 'input script must not be mutated');
  assert.equal(replaced.lines[0].voiceReview.detachedTakeId, 'tk-other');
  assert.equal(base.lines[0].voiceReview.detachedTakeId, 'tk-former');

  const cleared = setDetachedTakeId(base, 0, undefined);
  assert.equal('detachedTakeId' in cleared.lines[0].voiceReview, false);
  assert.equal('detachedTakeId' in base.lines[0].voiceReview, true);
  assert.equal(scriptEditIssue(cleared), null);

  for (const bad of ['', '   ', 3, null]) {
    assert.throws(() => setDetachedTakeId(base, 0, bad), /テイク|音声確認/);
  }
  assert.throws(() => setDetachedTakeId({ cast: base.cast, lines: [{ speaker: 'a', text: 'いち' }] }, 0, 'tk'), /音声確認/);
  assert.throws(() => setDetachedTakeId(base, 3, 'tk'), /行番号/);
});

test('speaker change records an explicitly supplied former take id and drops it on keep', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor, b: { ...actor, slot: 2, voice: 'v2' } },
    initialCast: ['a', 'b'],
    lines: [{ lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'] }],
  };
  const detachedPlan = applySpeakerChange(base, 0, 'b', 'detach', { detachedTakeId: 'tk-former' });
  assert.equal(detachedPlan.lines[0].voiceReview.detachedTakeId, 'tk-former');
  assert.equal(detachedPlan.lines[0].speaker, 'b');
  assert.equal(scriptEditIssue(detachedPlan), null);

  const pending = applySpeakerChange(base, 0, 'b', 'pending', { detachedTakeId: 'tk-former' });
  assert.equal(pending.lines[0].voiceReview.detachedTakeId, 'tk-former');

  const keep = applySpeakerChange(detachedPlan, 0, 'a', 'keep');
  assert.equal(keep.lines[0].voiceReview.detachedTakeId, undefined);

  const preserved = applySpeakerChange(detachedPlan, 0, 'a', 'pending');
  assert.equal(preserved.lines[0].voiceReview.detachedTakeId, 'tk-former');

  const clearedNewDetach = applySpeakerChange(
    { ...detachedPlan, lines: [{ ...detachedPlan.lines[0], speaker: 'a', audioParts: ['vo0'] }] },
    0,
    'b',
    'detach',
  );
  assert.equal(clearedNewDetach.lines[0].voiceReview.detachedTakeId, 'tk-former');
});

test('speaker change validation rejects malformed detached take metadata', () => {
  const base = {
    cast: { narrator: { slot: 0 }, a: actor, b: { ...actor, slot: 2, voice: 'v2' } },
    initialCast: ['a', 'b'],
    lines: [{
      lineId: 'l0',
      speaker: 'a',
      text: 'いち',
      voiceReview: { originalText: 'いち', status: 'pending', detachedTakeId: '' },
    }],
  };
  assert.throws(() => changeSpeakerDraft(base, 0, 'b', 'detach'), /音声確認情報/);
  assert.throws(
    () => applySpeakerChange({ ...base, lines: [{ lineId: 'l0', speaker: 'a', text: 'いち' }] }, 0, 'b', 'detach', { detachedTakeId: '' }),
    /音声確認情報/,
  );
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { editText, resolveVoice, scriptEditIssue } from '../src/core/scriptEdit.ts';
import { planScriptTextSave, stalePlaybackLines } from '../src/core/scriptPersist.ts';
import { preparePublicVoice } from '../src/core/publicVoice.ts';

const actor = (slot) => ({ name: `A${slot}`, slot, voice: `v${slot}`, expressions: { normal: 'n' } });
const base = () => ({
  cast: { narrator: { slot: 0 }, a: actor(1), b: actor(2) },
  initialCast: ['a', 'b'],
  lines: [
    {
      lineId: 'l0', speaker: 'b', text: 'いち', audioParts: ['vo0'],
      voiceReview: { originalText: 'いち', status: 'pending', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b' },
    },
    { lineId: 'l1', speaker: 'a', text: 'に' },
  ],
});

test('speaker review metadata validates and stays immutable', () => {
  const script = base();
  assert.equal(scriptEditIssue(script), null);
  assert.equal(scriptEditIssue({
    cast: script.cast,
    lines: [{ lineId: 'l0', speaker: 'a', text: 'x', voiceReview: { originalText: 'x', status: 'pending', originalSpeaker: 1 } }],
  }) !== null, true);
});

test('existing resolveVoice works when the speaker changed but text is identical', () => {
  const stored = base();
  const before = structuredClone(stored);
  const kept = resolveVoice(stored, 0, 'keep');
  assert.deepEqual(stored, before);
  assert.deepEqual(kept.lines[0].audioParts, ['vo0']);
  assert.deepEqual(kept.lines[0].voiceReview, {
    originalText: 'いち', status: 'keep', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  const keepPlan = planScriptTextSave(stored, kept);
  assert.equal(keepPlan.nextScript.lines[0].speaker, 'b');
  assert.deepEqual(keepPlan.nextScript.lines[0].audioParts, ['vo0']);
  assert.deepEqual(keepPlan.nextScript.lines[0].voiceReview, kept.lines[0].voiceReview);
  assert.deepEqual(keepPlan.blockedLines, []);
  assert.deepEqual(keepPlan.detachLines, []);

  const detached = resolveVoice(stored, 0, 'detach');
  assert.deepEqual(detached.lines[0].audioParts, ['vo0']);
  const detachPlan = planScriptTextSave(stored, detached);
  assert.equal(detachPlan.nextScript.lines[0].speaker, 'b');
  assert.equal(detachPlan.nextScript.lines[0].audioParts, undefined);
  assert.deepEqual(detachPlan.nextScript.lines[0].detachedAudioParts, ['vo0']);
  assert.deepEqual(detachPlan.nextScript.lines[0].voiceReview, {
    originalText: 'いち', status: 'detach', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  assert.deepEqual(detachPlan.detachLines, [0]);
  assert.deepEqual(detachPlan.blockedLines, []);
});

test('speaker review preserves original speaker across later text edits and reverts', () => {
  const stored = base();
  const edited = editText(stored, 0, 'あたらしい');
  assert.deepEqual(edited.lines[0].voiceReview, {
    originalText: 'いち', status: 'pending', reviewedText: 'あたらしい', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
  const kept = resolveVoice(edited, 0, 'keep');
  assert.equal(kept.lines[0].voiceReview.originalSpeaker, 'a');
  const keptPlan = planScriptTextSave(stored, kept);
  assert.equal(keptPlan.nextScript.lines[0].text, 'あたらしい');
  assert.equal(keptPlan.nextScript.lines[0].voiceReview.originalSpeaker, 'a');
  assert.deepEqual(keptPlan.blockedLines, []);

  const reverted = editText(kept, 0, 'いち');
  assert.deepEqual(reverted.lines[0].voiceReview, {
    originalText: 'いち', status: 'keep', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b',
  });
});

test('stale or dropped speaker review metadata is rejected on save', () => {
  const stored = base();
  const tamperedSpeaker = structuredClone(stored);
  tamperedSpeaker.lines[0].voiceReview.status = 'keep';
  tamperedSpeaker.lines[0].voiceReview.reviewedText = 'いち';
  tamperedSpeaker.lines[0].voiceReview.originalSpeaker = 'b';
  assert.throws(() => planScriptTextSave(stored, tamperedSpeaker), /古い/);

  const dropped = structuredClone(stored);
  delete dropped.lines[0].voiceReview;
  assert.throws(() => planScriptTextSave(stored, dropped), /音声確認/);

  const noSpeaker = structuredClone(tamperedSpeaker);
  delete noSpeaker.lines[0].voiceReview.originalSpeaker;
  assert.throws(() => planScriptTextSave(stored, noSpeaker), /古い|音声確認/);

  const missingOriginal = structuredClone(stored);
  missingOriginal.lines[0].voiceReview.status = 'keep';
  missingOriginal.lines[0].voiceReview.reviewedText = 'いち';
  delete missingOriginal.lines[0].voiceReview.originalSpeaker;
  assert.throws(() => planScriptTextSave(stored, missingOriginal), /古い|音声確認/);
});

test('stale playback blocks pending speaker changes and unblocks approved keep/detach', () => {
  const script = base();
  assert.deepEqual(stalePlaybackLines(script), [0]);
  const kept = resolveVoice(script, 0, 'keep');
  assert.deepEqual(stalePlaybackLines(kept), []);
  const detached = resolveVoice(script, 0, 'detach');
  assert.deepEqual(stalePlaybackLines(detached, i => i === 0), [0]);
  detached.lines[0].audioParts = undefined;
  assert.deepEqual(stalePlaybackLines(detached, () => false), []);
});

test('public export prompts for pending speaker changes and strips old voice metadata', () => {
  const lines = () => [{
    speaker: 'b', text: 'いち', audioParts: ['vo0'],
    voiceReview: { originalText: 'いち', status: 'pending', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b' },
  }];
  const cancelled = lines();
  const before = structuredClone(cancelled);
  let asked = '';
  assert.throws(() => preparePublicVoice(cancelled, message => { asked = message; return false; }), /取り消/);
  assert.match(asked, /話者/);
  assert.match(asked, /1行目/);
  assert.deepEqual(cancelled, before);

  const accepted = lines();
  const result = preparePublicVoice(accepted, () => true);
  assert.deepEqual(accepted, [{ speaker: 'b', text: 'いち' }]);
  assert.equal(result.discardVoice.has(0), true);
});

test('public export keeps explicitly kept voice but removes private metadata', () => {
  const lines = [{
    speaker: 'b', text: 'いち', audioParts: ['vo0'],
    voiceReview: { originalText: 'いち', status: 'keep', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b' },
  }];
  let asked = false;
  const result = preparePublicVoice(lines, () => { asked = true; return true; });
  assert.equal(asked, false);
  assert.deepEqual(lines, [{ speaker: 'b', text: 'いち', audioParts: ['vo0'] }]);
  assert.equal(result.discardVoice.size, 0);
});

test('public export never keeps old live audio for a resolved speaker detach', () => {
  const lines = [{
    speaker: 'b', text: 'いち', audioParts: ['legacy-vo'],
    detachedAudioParts: ['vo0'],
    voiceReview: { originalText: 'いち', status: 'detach', reviewedText: 'いち', originalSpeaker: 'a', reviewedSpeaker: 'b' },
  }];
  const result = preparePublicVoice(lines, () => false);
  assert.deepEqual(lines, [{ speaker: 'b', text: 'いち' }]);
  assert.equal(result.discardVoice.has(0), true);
});

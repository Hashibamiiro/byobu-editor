import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureLineIds, editText, resolveVoice } from '../src/core/scriptEdit.ts';
import { planScriptTextSave, stalePlaybackLines } from '../src/core/scriptPersist.ts';

const actor = { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a' } };
const stored = () => ({
  cast: { a: actor },
  lines: [
    { lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'] },
    { lineId: 'l1', speaker: 'a', text: 'に', audioParts: ['vo1'] },
    { lineId: 'l2', speaker: 'a', text: 'さん' },
  ],
});
const draft = () => structuredClone(stored());

test('pending text edit keeps audio on draft and blocks stale playback', () => {
  const base = stored();
  const before = structuredClone(base);
  const edited = editText(base, 0, 'あたらしい');
  const plan = planScriptTextSave(base, edited);
  assert.deepEqual(base, before);
  assert.notEqual(plan.nextScript, edited);
  assert.equal(plan.nextScript.lines[0].text, 'あたらしい');
  assert.deepEqual(plan.nextScript.lines[0].audioParts, ['vo0']);
  assert.deepEqual(plan.nextScript.lines[0].voiceReview, { originalText: 'いち', status: 'pending' });
  assert.deepEqual(plan.nextScript.lines[1], base.lines[1]);
  assert.deepEqual(plan.detachLines, []);
  assert.deepEqual(plan.reattachLines, []);
  assert.deepEqual(plan.blockedLines, [0]);
  assert.equal(plan.changed, true);
});

test('text edit without a review is rejected when live audio exists, allowed when silent', () => {
  const base = stored();
  const edited = draft();
  edited.lines[0].text = 'あたらしい';
  assert.throws(() => planScriptTextSave(base, edited), /音声の確認/);
  const silent = draft();
  silent.lines[2].text = 'さん！';
  const plan = planScriptTextSave(base, silent);
  assert.equal(plan.nextScript.lines[2].text, 'さん！');
  assert.equal(plan.nextScript.lines[2].voiceReview, undefined);
  assert.deepEqual(plan.blockedLines, []);
});

test('text edit without a review is rejected when an adopted take exists', () => {
  const base = stored();
  const silent = draft();
  silent.lines[2].text = 'さん！';
  assert.throws(() => planScriptTextSave(base, silent, i => i === 2), /音声の確認/);
});

test('reverting a pending edit removes the review and keeps the original audio', () => {
  const base = stored();
  const pending = editText(base, 0, 'あたらしい');
  const reverted = editText(pending, 0, 'いち');
  const plan = planScriptTextSave(base, reverted);
  assert.equal(plan.nextScript.lines[0].voiceReview, undefined);
  assert.deepEqual(plan.nextScript.lines[0].audioParts, ['vo0']);
  assert.equal(plan.changed, false);
  assert.deepEqual(plan.blockedLines, []);
});

test('dropping a review without reverting the text is rejected', () => {
  const base = stored();
  const pending = editText(base, 0, 'あたらしい');
  const lost = structuredClone(pending);
  delete lost.lines[0].voiceReview;
  assert.throws(() => planScriptTextSave(base, lost), /音声の確認/);
});

test('keep approves the reviewed text and unblocks playback; stale approval is rejected', () => {
  const base = stored();
  const pending = editText(base, 0, 'あたらしい');
  const kept = resolveVoice(pending, 0, 'keep');
  const plan = planScriptTextSave(base, kept);
  assert.deepEqual(plan.nextScript.lines[0].audioParts, ['vo0']);
  assert.deepEqual(plan.nextScript.lines[0].voiceReview, {
    originalText: 'いち', status: 'keep', reviewedText: 'あたらしい',
  });
  assert.deepEqual(plan.blockedLines, []);
  assert.deepEqual(plan.detachLines, []);

  const stale = structuredClone(kept);
  stale.lines[0].voiceReview.reviewedText = '古い本文';
  assert.throws(() => planScriptTextSave(base, stale), /確認済み/);

  const wrongBase = structuredClone(kept);
  wrongBase.lines[0].voiceReview.originalText = '別の本文';
  assert.throws(() => planScriptTextSave(base, wrongBase), /古い/);
});

test('detach removes live audio and retains recoverable original metadata', () => {
  const base = stored();
  const pending = editText(base, 0, 'あたらしい');
  const detached = resolveVoice(pending, 0, 'detach');
  const plan = planScriptTextSave(base, detached);
  const line = plan.nextScript.lines[0];
  assert.equal(line.text, 'あたらしい');
  assert.equal(line.audioParts, undefined);
  assert.deepEqual(line.detachedAudioParts, ['vo0']);
  assert.deepEqual(line.voiceReview, {
    originalText: 'いち', status: 'detach', reviewedText: 'あたらしい',
  });
  assert.deepEqual(plan.detachLines, [0]);
  assert.deepEqual(plan.blockedLines, []);
  // Existing draft audio was not mutated by the decision.
  assert.deepEqual(detached.lines[0].audioParts, ['vo0']);
  assert.equal(detached.lines[0].detachedAudioParts, undefined);
});

test('detaching an already detached line keeps metadata and stays detachable', () => {
  const base = stored();
  const detached = resolveVoice(editText(base, 0, 'あたらしい'), 0, 'detach');
  const first = planScriptTextSave(base, detached).nextScript;
  const again = editText(first, 0, 'もっとあたらしい');
  const plan = planScriptTextSave(first, again);
  assert.equal(plan.nextScript.lines[0].audioParts, undefined);
  assert.deepEqual(plan.nextScript.lines[0].detachedAudioParts, ['vo0']);
  assert.equal(plan.nextScript.lines[0].voiceReview, undefined);
  assert.deepEqual(plan.detachLines, []);
});

test('keep on a detached line restores detached audioParts only through re-adoption', () => {
  const base = stored();
  const detached = planScriptTextSave(
    base,
    resolveVoice(editText(base, 0, 'あたらしい'), 0, 'detach'),
  ).nextScript;
  // Legacy detached metadata can exist without voiceReview; saving it unchanged keeps it detached.
  const noReview = structuredClone(detached);
  delete noReview.lines[0].voiceReview;
  const unchanged = planScriptTextSave(detached, noReview);
  assert.equal(unchanged.nextScript.lines[0].audioParts, undefined);
  assert.deepEqual(unchanged.nextScript.lines[0].detachedAudioParts, ['vo0']);
  assert.deepEqual(unchanged.reattachLines, []);

  // The editor's re-adopt decision sets review status to keep while audioParts remain detached on the draft.
  const readopt = resolveVoice(detached, 0, 'keep');
  assert.equal(readopt.lines[0].audioParts, undefined);
  const restored = planScriptTextSave(detached, readopt);
  assert.deepEqual(restored.nextScript.lines[0].audioParts, ['vo0']);
  assert.equal(restored.nextScript.lines[0].detachedAudioParts, undefined);
  assert.equal(restored.nextScript.lines[0].voiceReview.status, 'keep');
  assert.deepEqual(restored.reattachLines, [0]);
  assert.deepEqual(restored.detachLines, []);
  assert.deepEqual(restored.blockedLines, []);
});

test('explicitly moving detachedAudioParts back to audioParts also re-adopts audio', () => {
  const base = stored();
  const detached = planScriptTextSave(
    base,
    resolveVoice(editText(base, 0, 'あたらしい'), 0, 'detach'),
  ).nextScript;
  const explicit = structuredClone(detached);
  explicit.lines[0].voiceReview.status = 'keep';
  explicit.lines[0].audioParts = ['vo0'];
  delete explicit.lines[0].detachedAudioParts;
  const plan = planScriptTextSave(detached, explicit);
  assert.deepEqual(plan.nextScript.lines[0].audioParts, ['vo0']);
  assert.equal(plan.nextScript.lines[0].detachedAudioParts, undefined);
  assert.deepEqual(plan.reattachLines, [0]);

  // Contradictory: keeping detach status while restoring live audio.
  const contradictory = structuredClone(detached);
  contradictory.lines[0].audioParts = ['vo0'];
  contradictory.lines[0].voiceReview.status = 'detach';
  assert.throws(() => planScriptTextSave(detached, contradictory), /音声を残す/);
});

test('detached metadata cannot be dropped or fabricated', () => {
  const base = stored();
  const detached = planScriptTextSave(
    base,
    resolveVoice(editText(base, 0, 'あたらしい'), 0, 'detach'),
  ).nextScript;
  const dropped = structuredClone(detached);
  delete dropped.lines[0].detachedAudioParts;
  assert.throws(() => planScriptTextSave(detached, dropped), /切り離し/);

  const fabricated = draft();
  fabricated.lines[0].detachedAudioParts = ['vo1'];
  assert.throws(() => planScriptTextSave(base, fabricated), /切り離し/);

  const newLive = draft();
  newLive.lines[0].audioParts = ['unknown'];
  assert.throws(() => planScriptTextSave(base, newLive), /音声の参照/);
});

test('identity and order must match the stored work exactly', () => {
  const base = stored();
  const swapped = draft();
  [swapped.lines[0], swapped.lines[1]] = [swapped.lines[1], swapped.lines[0]];
  assert.throws(() => planScriptTextSave(base, swapped), /行ID|並び/);

  const renamed = draft();
  renamed.lines[0].lineId = 'other';
  assert.throws(() => planScriptTextSave(base, renamed), /行ID/);

  const missing = draft();
  delete missing.lines[0].lineId;
  assert.throws(() => planScriptTextSave(base, missing), /行ID/);

  const added = draft();
  added.lines.push({ lineId: 'l3', speaker: 'a', text: 'よん' });
  assert.throws(() => planScriptTextSave(base, added), /行の追加/);

  const removed = draft();
  removed.lines.pop();
  assert.throws(() => planScriptTextSave(base, removed), /行の追加/);
});

test('structural edits outside text and voice review are rejected', () => {
  const base = stored();
  const speaker = draft();
  speaker.lines[0].speaker = 'other';
  assert.throws(() => planScriptTextSave(base, speaker), /本文以外/);

  const lineField = draft();
  lineField.lines[0].expression = 'happy';
  assert.throws(() => planScriptTextSave(base, lineField), /本文以外/);

  const extra = draft();
  extra.lines[0].image = 'pic';
  assert.throws(() => planScriptTextSave(base, extra), /本文以外/);

  const cast = draft();
  cast.cast.a = { ...actor, name: 'B' };
  assert.throws(() => planScriptTextSave(base, cast), /本文以外/);

  const sounds = draft();
  sounds.sounds = [];
  assert.throws(() => planScriptTextSave(base, sounds), /本文以外/);

  assert.throws(() => planScriptTextSave(base, null), /台本/);
  assert.throws(() => planScriptTextSave({ cast: { a: actor }, lines: [] }, draft()), /行の追加/);
});

test('legacy lines receive the draft line IDs in order on first save', () => {
  const legacy = {
    cast: { a: actor },
    lines: [
      { speaker: 'a', text: 'いち', audioParts: ['vo0'] },
      { speaker: 'a', text: 'に', audioParts: ['vo1'] },
    ],
  };
  const base = ensureLineIds(legacy);
  const edited = resolveVoice(editText(base, 0, 'あたらしい'), 0, 'keep');
  const before = structuredClone(legacy);
  const plan = planScriptTextSave(legacy, edited);
  assert.deepEqual(legacy, before);
  assert.equal(plan.nextScript.lines[0].lineId, base.lines[0].lineId);
  assert.equal(plan.nextScript.lines[1].lineId, base.lines[1].lineId);
  assert.equal(new Set(plan.nextScript.lines.map(l => l.lineId)).size, 2);
  assert.equal(plan.nextScript.lines[0].text, 'あたらしい');
  assert.deepEqual(plan.nextScript.lines[0].audioParts, ['vo0']);

  // Missing IDs on a legacy draft are not silently accepted.
  assert.throws(() => planScriptTextSave(legacy, structuredClone(legacy)), /行ID/);
});

test('blocked playback covers pending, stale keep and detached leftovers', () => {
  const script = {
    cast: { a: actor },
    lines: [
      { lineId: 'l0', speaker: 'a', text: '新', audioParts: ['vo'], voiceReview: { originalText: '旧', status: 'pending' } },
      { lineId: 'l1', speaker: 'a', text: 'B', audioParts: ['vo'], voiceReview: { originalText: 'A', status: 'keep', reviewedText: 'B' } },
      { lineId: 'l2', speaker: 'a', text: 'C', audioParts: ['vo'], voiceReview: { originalText: 'A', status: 'keep', reviewedText: 'B' } },
      { lineId: 'l3', speaker: 'a', text: 'D', audioParts: ['vo'], voiceReview: { originalText: 'A', status: 'detach', reviewedText: 'D' } },
      { lineId: 'l4', speaker: 'a', text: 'E', voiceReview: { originalText: 'A', status: 'detach', reviewedText: 'E' } },
      { lineId: 'l5', speaker: 'a', text: 'F' },
    ],
  };
  assert.deepEqual(stalePlaybackLines(script), [0, 2, 3]);
  assert.deepEqual(stalePlaybackLines(script, i => i === 4), [0, 2, 3, 4]);
  assert.deepEqual(stalePlaybackLines({ cast: { a: actor }, lines: [{ lineId: 'l0', speaker: 'a', text: 'x' }] }), []);
});

test('custom reviewed reading text is preserved and unchanged lines round-trip', () => {
  const base = stored();
  const pending = editText(base, 0, 'あたらしい');
  const kept = resolveVoice(pending, 0, 'keep');
  kept.lines[0].voiceReview.reviewedText = 'あたらしい';
  const plan = planScriptTextSave(base, kept);
  assert.equal(plan.nextScript.lines[0].voiceReview.reviewedText, 'あたらしい');
  // Save a second time: the stored review stays stable.
  const again = planScriptTextSave(plan.nextScript, plan.nextScript);
  assert.equal(again.changed, false);
  assert.deepEqual(again.nextScript, plan.nextScript);
});

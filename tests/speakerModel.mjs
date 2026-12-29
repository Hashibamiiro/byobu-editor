import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultSpeakerTarget,
  speakerDecisionSummary,
  speakerName,
} from '../src/components/LeftPane/speakerModel.ts';

test('speakerName prefers cast display names and falls back to the id', () => {
  const cast = { narrator: { name: '地の文' }, a: { name: 'ルビー' }, b: { name: '  ' } };
  assert.equal(speakerName(cast, 'a'), 'ルビー');
  assert.equal(speakerName(cast, 'narrator'), '地の文');
  assert.equal(speakerName(cast, 'b'), 'b');
  assert.equal(speakerName(cast, 'ghost'), 'ghost');
  assert.equal(speakerName(null, 'a'), 'a');
});

test('defaultSpeakerTarget picks the first available speaker different from the current one', () => {
  assert.equal(defaultSpeakerTarget(['narrator', 'a', 'b'], 'a'), 'narrator');
  assert.equal(defaultSpeakerTarget(['a', 'narrator', 'b'], 'a'), 'narrator');
  assert.equal(defaultSpeakerTarget(['a'], 'a'), '');
  assert.equal(defaultSpeakerTarget([], 'a'), '');
});

test('speaker decision summaries name both speakers and explain audio handling', () => {
  const detach = speakerDecisionSummary('detach', 'ルビー', '地の文', true);
  assert.match(detach, /ルビー/);
  assert.match(detach, /地の文/);
  assert.match(detach, /解除/);
  assert.match(detach, /同梱音声/);
  assert.match(detach, /テイク/);
  assert.match(detach, /メモ/);

  const keep = speakerDecisionSummary('keep', 'ルビー', '地の文', true);
  assert.match(keep, /ルビー/);
  assert.match(keep, /地の文/);
  assert.match(keep, /残/);
  assert.match(keep, /切り替わりません/);
  assert.match(keep, /同梱音声/);

  const pending = speakerDecisionSummary('pending', 'ルビー', '地の文', true);
  assert.match(pending, /ルビー/);
  assert.match(pending, /地の文/);
  assert.match(pending, /確認待ち/);
  assert.match(pending, /再生できません/);
  assert.match(pending, /本文が変わっていなくても/);
  assert.match(pending, /同梱音声/);
});

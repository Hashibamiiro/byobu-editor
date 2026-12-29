import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureLineIds, editText, needsReview, resolveVoice } from '../src/core/scriptEdit.ts';
import { nativeIssue, nativeVars } from '../src/core/native.ts';
import { checkWorks } from '../src/core/projectFormat.ts';

const actor = { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a' } };
const base = () => ({
  cast: { a: actor },
  lines: [
    { lineId: 'l0', speaker: 'a', text: 'いち', audioParts: ['vo0'] },
    { lineId: 'l1', speaker: 'a', text: 'に' },
  ],
});

test('ensureLineIds clones, preserves existing IDs and assigns stable unique IDs to legacy lines', () => {
  const script = {
    cast: { a: actor },
    lines: [
      { speaker: 'a', text: '一' },
      { lineId: 'fixed', speaker: 'a', text: '二' },
      { speaker: 'a', text: '三' },
    ],
  };
  const before = structuredClone(script);
  const out = ensureLineIds(script);
  assert.deepEqual(script, before);
  assert.notEqual(out, script);
  assert.equal(out.lines[1].lineId, 'fixed');
  const ids = out.lines.map(l => l.lineId);
  assert.ok(ids.every(id => typeof id === 'string' && id.length > 0));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ensureLineIds(out).lines.map(l => l.lineId), ids);
  assert.deepEqual(out.lines.map(l => l.text), ['一', '二', '三']);
});

test('ensureLineIds never silently repairs duplicate or invalid existing IDs', () => {
  assert.throws(() => ensureLineIds({ lines: [{ lineId: 'x' }, { lineId: 'x' }] }), /重複/);
  assert.throws(() => ensureLineIds({ lines: [{ lineId: '' }] }), /行ID/);
  assert.throws(() => ensureLineIds({ lines: [{ lineId: 1 }] }), /行ID/);
});

test('future numeric mapping keeps line order and preserves numeric-looking fixed IDs', () => {
  const script = {
    cast: { a: actor },
    lines: [
      { lineId: '0', speaker: 'a', text: 'zero', audioParts: ['vo0'] },
      { speaker: 'a', text: 'one' },
    ],
  };
  const out = ensureLineIds(script);
  assert.equal(out.lines[0].lineId, '0');
  assert.equal(out.lines[1].speaker, 'a');
  assert.equal(out.lines[1].text, 'one');
  assert.equal(out.lines.length, 2);
  const edited = editText(out, 1, 'one edited');
  assert.equal(edited.lines[0].lineId, '0');
  assert.equal(edited.lines[0].text, 'zero');
  assert.equal(edited.lines[1].lineId, out.lines[1].lineId);
  assert.equal(new Set(edited.lines.map(l => l.lineId)).size, 2);
  assert.throws(() => ensureLineIds({ lines: [{ lineId: '0' }, { lineId: '0' }] }), /重複/);
});

test('editText is immutable and preserves existing audio performance and original reading', () => {
  const script = base();
  const before = structuredClone(script);
  const edited = editText(script, 0, 'あたらしい');
  assert.deepEqual(script, before);
  assert.equal(edited.lines[0].text, 'あたらしい');
  assert.deepEqual(edited.lines[0].audioParts, ['vo0']);
  assert.equal(edited.lines[0].lineId, 'l0');
  assert.deepEqual(edited.lines[0].voiceReview, { originalText: 'いち', status: 'pending' });
  assert.equal(needsReview(edited.lines[0]), true);
  assert.equal(needsReview(edited.lines[1]), false);
});

test('editText uses hasTake to detect adopted audio and avoids review without performance', () => {
  const script = base();
  const takeOnly = editText(script, 1, '新しい', true);
  assert.deepEqual(takeOnly.lines[1].voiceReview, { originalText: 'に', status: 'pending' });
  assert.equal(needsReview(takeOnly.lines[1]), true);
  const generated = editText(script, 1, '新しい');
  assert.equal(generated.lines[1].voiceReview, undefined);
  assert.equal(needsReview(generated.lines[1]), false);
  assert.equal(generated.lines[1].text, '新しい');
});

test('editText reverts review when text returns to the original reading', () => {
  const script = base();
  const edited = editText(script, 0, 'あたらしい');
  const reverted = editText(edited, 0, 'いち');
  assert.equal(reverted.lines[0].voiceReview, undefined);
  assert.equal(needsReview(reverted.lines[0]), false);
  assert.deepEqual(reverted.lines[0].audioParts, ['vo0']);
});

test('resolveVoice keep and detach preserve draft audio and invalidate on newer text', () => {
  const script = base();
  const pending = editText(script, 0, 'あたらしい');

  const kept = resolveVoice(pending, 0, 'keep');
  assert.deepEqual(kept.lines[0].audioParts, ['vo0']);
  assert.deepEqual(kept.lines[0].voiceReview, { originalText: 'いち', status: 'keep', reviewedText: 'あたらしい' });
  assert.equal(needsReview(kept.lines[0]), false);
  assert.equal(needsReview(editText(kept, 0, 'あたらしい').lines[0]), false);

  const keptAgain = editText(kept, 0, 'もっとあたらしい');
  assert.deepEqual(keptAgain.lines[0].voiceReview, { originalText: 'いち', status: 'pending' });
  assert.equal(needsReview(keptAgain.lines[0]), true);
  assert.deepEqual(keptAgain.lines[0].audioParts, ['vo0']);

  const detached = resolveVoice(pending, 0, 'detach');
  assert.deepEqual(detached.lines[0].audioParts, ['vo0']);
  assert.deepEqual(detached.lines[0].voiceReview, { originalText: 'いち', status: 'detach', reviewedText: 'あたらしい' });
  assert.equal(needsReview(detached.lines[0]), false);

  const detachedThenNew = editText(detached, 0, 'べつの文');
  assert.deepEqual(detachedThenNew.lines[0].voiceReview, { originalText: 'いち', status: 'pending' });
  assert.equal(needsReview(detachedThenNew.lines[0]), true);
  assert.deepEqual(detachedThenNew.lines[0].audioParts, ['vo0']);

  const detachedThenRevert = editText(detached, 0, 'いち');
  assert.equal(detachedThenRevert.lines[0].voiceReview, undefined);
  assert.deepEqual(detachedThenRevert.lines[0].audioParts, ['vo0']);
});

test('editText and resolveVoice reject invalid input without mutating the script', () => {
  const script = base();
  const before = structuredClone(script);
  assert.throws(() => editText(script, 9, 'x'), /行番号/);
  assert.throws(() => editText(script, -1, 'x'), /行番号/);
  assert.throws(() => editText(script, 0, 42), /本文/);
  assert.throws(() => resolveVoice(script, 9, 'keep'), /行番号/);
  assert.throws(() => resolveVoice(script, 0, 'other'), /確認結果/);
  assert.deepEqual(script, before);
});

test('native validation accepts legacy and valid new fields but rejects duplicate IDs and bad reviews', () => {
  const legacy = { cast: { a: actor }, lines: [{ speaker: 'a', text: '一' }] };
  assert.equal(nativeIssue(legacy), null);
  assert.equal(nativeVars(legacy)?.fuf_sn1, 'a');

  const valid = {
    cast: { a: actor },
    lines: [{
      lineId: 'l0', speaker: 'a', text: '一', audioParts: ['vo'],
      voiceReview: { originalText: 'いち', status: 'keep', reviewedText: '一' },
    }],
  };
  assert.equal(nativeIssue(valid), null);
  assert.equal(nativeVars(valid)?.fuf_sn1, 'a');

  const duplicate = { cast: { a: actor }, lines: [{ lineId: 'x', speaker: 'a', text: '一' }, { lineId: 'x', speaker: 'a', text: '二' }] };
  assert.match(nativeIssue(duplicate) ?? '', /重複/);

  const badReview = { cast: { a: actor }, lines: [{ speaker: 'a', text: '一', voiceReview: { originalText: 'いち', status: 'maybe' } }] };
  assert.match(nativeIssue(badReview) ?? '', /音声確認/);
});

test('project validation accepts legacy and detached audio references but rejects invalid metadata', () => {
  const work = script => ({
    id: 'w', name: 'W', fileName: 'w.charx', importedAt: 1, assetCount: 2,
    card: { data: { name: 'W', extensions: { byobu: { cast: { a: { ...actor, expressions: { normal: 'pic' } } }, ...script } } } },
  });
  const img = { name: 'pic', mime: 'image/png', cartridgeId: 'w', path: 'assets/0' };
  const wav = { name: 'vo', mime: 'audio/wav', cartridgeId: 'w', path: 'assets/1' };
  const check = script => checkWorks([work(script)], [img, wav], [], [], true);

  assert.doesNotThrow(() => check({ lines: [{ speaker: 'a', text: '一' }] }));
  assert.doesNotThrow(() => check({ lines: [{ lineId: 'l0', speaker: 'a', text: '一', detachedAudioParts: ['vo'] }] }));
  assert.doesNotThrow(() => check({ lines: [{ lineId: 'l0', speaker: 'a', text: '一', voiceReview: { originalText: 'いち', status: 'detach', reviewedText: '一' } }] }));

  assert.throws(() => check({ lines: [{ lineId: 'l0', speaker: 'a', text: '一' }, { lineId: 'l0', speaker: 'a', text: '二' }] }), /重複/);
  assert.throws(() => check({ lines: [{ speaker: 'a', text: '一', voiceReview: { originalText: 1, status: 'pending' } }] }), /音声確認/);
  assert.throws(() => check({ lines: [{ speaker: 'a', text: '一', detachedAudioParts: ['missing'] }] }), /同梱音声/);
  assert.throws(() => check({ lines: [{ speaker: 'a', text: '一', detachedAudioParts: ['pic'] }] }), /同梱音声/);
});

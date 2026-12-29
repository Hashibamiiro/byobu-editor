import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  normalizeTakeDraftInput,
  readTakeDraft,
  sameTakeDraftSnapshot,
  draftSourceChanged,
  planTakeDraftSave,
  planTakeDraftDelete,
  stripTakeDraftFromLine,
  stripTakeDraftsFromScript,
  stripTakeDraftsFromCard,
  stripTakeDraftsFromWork,
  takeDraftConsentKey,
  hasTakeDraftConsent,
  setTakeDraftConsent,
  takeDraftError,
} from '../src/core/takeDraft.ts';
import {preparePublicVoice} from '../src/core/publicVoice.ts';
import {planStructure} from '../src/core/structurePlan.ts';
import {planLineDuplicate} from '../src/core/duplicateLine.ts';

const src = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');

const scriptFixture = () => ({
  cast: {
    a: {name: 'A', slot: 1, voice: 'va', expressions: {normal: 'a_normal'}},
    b: {name: 'B', slot: 2, voice: 'vb', expressions: {normal: 'b_normal'}},
  },
  initialCast: ['a', 'b'],
  lines: [
    {lineId: 'l0', speaker: 'a', text: 'zero'},
    {lineId: 'l1', speaker: 'b', text: 'one', audioParts: ['v1']},
    {lineId: 'l2', speaker: 'a', text: 'two'},
  ],
});

const sample = (over = {}) => ({
  text: '<whisper>ささやき</whisper>[hesitant] タグ付きの読み上げ',
  voice: 'mockvoice',
  seed: '42',
  ...over,
});

const withDraft = (line = 'l1', draft = {text: '下書きの読み', voice: 'dv', seed: '7', sourceText: 'one', sourceSpeaker: 'b', savedAt: 100}) => {
  const script = scriptFixture();
  const target = script.lines.find(l => l.lineId === line);
  if (target) {
    if (draft === undefined) delete target.takeDraft;
    else target.takeDraft = draft;
  }
  return script;
};

test('normalizeTakeDraftInput preserves reading text including tags, voice and seed', () => {
  const input = sample();
  assert.deepEqual(normalizeTakeDraftInput(input), input);
  assert.deepEqual(normalizeTakeDraftInput({text: '', voice: '', seed: ''}), {text: '', voice: '', seed: ''});
  assert.throws(() => normalizeTakeDraftInput(null), /下書き/);
  assert.throws(() => normalizeTakeDraftInput({text: 1, voice: 'v', seed: ''}), /下書き/);
  assert.throws(() => normalizeTakeDraftInput({text: 't', voice: 'v', seed: '-1'}), /Seed/);
  assert.throws(() => normalizeTakeDraftInput({text: 't', voice: 'v', seed: '99999999999999999999'}), /Seed/);
  assert.throws(() => normalizeTakeDraftInput({text: 'x'.repeat(100001), voice: 'v', seed: ''}), /下書き/);
  assert.throws(() => normalizeTakeDraftInput({text: 't', voice: 'v'.repeat(201), seed: ''}), /下書き/);
});

test('readTakeDraft returns a validated draft and ignores missing or corrupt data', () => {
  const line = {lineId: 'l1', speaker: 'b', text: 'one', takeDraft: {
    text: '読み [soft]', voice: 'v2', seed: '9', sourceText: 'one', sourceSpeaker: 'b', savedAt: 123,
  }};
  assert.deepEqual(readTakeDraft(line), line.takeDraft);
  assert.equal(readTakeDraft({text: 'no draft'}), null);
  assert.equal(readTakeDraft(null), null);
  assert.equal(readTakeDraft({takeDraft: {text: 'x', voice: 'v', seed: '', sourceText: 's', sourceSpeaker: 'b', savedAt: -1}}), null);
  assert.equal(readTakeDraft({takeDraft: {text: 'x', voice: 'v', seed: '', sourceText: 1, sourceSpeaker: 'b', savedAt: 1}}), null);
  assert.equal(readTakeDraft({takeDraft: {text: 'x', voice: 'v', seed: '', sourceText: 's', sourceSpeaker: 'b', savedAt: 'now'}}), null);
});

test('planTakeDraftSave stores a draft on the stable lineId without touching text, speaker, audio or review', () => {
  const script = scriptFixture();
  const before = structuredClone(script);
  const plan = planTakeDraftSave(script, 1, sample(), {now: 500});
  assert.deepEqual(script, before, 'input is not mutated');
  assert.equal(plan.lineIndex, 1);
  assert.equal(plan.lineId, 'l1');
  assert.deepEqual(plan.script.lines[1].takeDraft, {
    ...sample(),
    sourceText: 'one',
    sourceSpeaker: 'b',
    savedAt: 500,
  });
  assert.equal(plan.script.lines[1].text, 'one');
  assert.equal(plan.script.lines[1].speaker, 'b');
  assert.deepEqual(plan.script.lines[1].audioParts, ['v1']);
  assert.equal(plan.script.lines[1].voiceReview, undefined);
  assert.deepEqual(plan.script.lines[0], before.lines[0]);
  assert.deepEqual(plan.script.lines[2], before.lines[2]);
  assert.equal(readTakeDraft(plan.script.lines[1]).savedAt, 500);
});

test('planTakeDraftSave assigns a stable unique lineId to legacy lines and then resolves by lineId', () => {
  const script = scriptFixture();
  delete script.lines[0].lineId;
  const first = planTakeDraftSave(script, 0, sample(), {now: 10, lineIdFactory: () => 'new-id'});
  assert.equal(first.lineId, 'new-id');
  assert.equal(first.script.lines[0].lineId, 'new-id');
  // Resolve by stable lineId even when the index points somewhere else.
  const second = planTakeDraftSave(first.script, 2, {...sample(), text: '更新'}, {lineId: 'new-id', expectedSavedAt: 10, now: 20});
  assert.equal(second.lineIndex, 0);
  assert.equal(second.lineId, 'new-id');
  assert.equal(second.script.lines[0].takeDraft.text, '更新');
  assert.equal(second.script.lines[0].takeDraft.savedAt, 20);
  assert.throws(() => planTakeDraftSave(first.script, 0, sample(), {lineId: 'missing'}), /行が移動|行が削除|見つかり/);
  // Existing lineId stays untouched when saving again by index.
  const third = planTakeDraftSave(script, 2, sample(), {now: 30});
  assert.equal(third.lineId, 'l2');
  assert.equal(third.script.lines[2].lineId, 'l2');
});

test('planTakeDraftSave/Delete reject stale expected drafts and keep a changing savedAt revision', () => {
  const script = withDraft('l1', {text: 'old', voice: 'v', seed: '', sourceText: 'one', sourceSpeaker: 'b', savedAt: 100});
  assert.throws(() => planTakeDraftSave(script, 1, sample(), {expectedSavedAt: 99, now: 200}), /下書きがほかの編集で更新/);
  assert.throws(() => planTakeDraftSave(withDraft('l1', undefined), 2, sample(), {expectedSavedAt: 100, now: 200}), /下書きがほかの編集で更新/);
  // Same millisecond still advances the revision so another editor can detect the overwrite.
  const plan = planTakeDraftSave(script, 1, sample(), {expectedSavedAt: 100, now: 100});
  assert.equal(plan.draft.savedAt, 101);
  assert.equal(plan.draft.sourceText, 'one');
  assert.equal(plan.draft.sourceSpeaker, 'b');
  assert.equal('takeDraft' in plan.draft, false);
});

test('planTakeDraftDelete removes only the draft and rejects missing or stale drafts', () => {
  const script = withDraft();
  const before = structuredClone(script);
  const plan = planTakeDraftDelete(script, 1, {expectedSavedAt: 100});
  assert.deepEqual(script, before);
  assert.equal('takeDraft' in plan.script.lines[1], false);
  assert.deepEqual(plan.script.lines[1].audioParts, ['v1']);
  assert.equal(plan.script.lines[1].text, 'one');
  assert.equal(plan.lineId, 'l1');
  assert.throws(() => planTakeDraftDelete(script, 1, {expectedSavedAt: 101}), /下書きがほかの編集で更新/);
  assert.throws(() => planTakeDraftDelete(scriptFixture(), 0, {expectedSavedAt: null}), /下書きがありません/);
  assert.throws(() => planTakeDraftDelete(script, 9), /行番号/);
});

test('draftSourceChanged hints only when the script line text or speaker changed', () => {
  const draft = {text: '読み', voice: 'v', seed: '', sourceText: 'one', sourceSpeaker: 'b', savedAt: 1};
  assert.equal(draftSourceChanged(draft, {text: 'one', speaker: 'b'}), false);
  assert.equal(draftSourceChanged(draft, {text: 'one changed', speaker: 'b'}), true);
  assert.equal(draftSourceChanged(draft, {text: 'one', speaker: 'a'}), true);
  assert.equal(draftSourceChanged(draft, {text: 'one changed', speaker: 'a'}), true);
  assert.equal(draftSourceChanged({...draft, sourceText: 'x'}, {text: 'x', speaker: 'b'}), false);
});

test('insert and move keep the draft on the same native line; duplicate never copies it', () => {
  const script = withDraft('l1');
  const inserted = planStructure(script, 1, {kind: 'insert', before: true, speaker: 'a', text: 'inserted'});
  const insertedLine = inserted.lines.find(l => l.lineId === 'l1');
  assert.ok(insertedLine);
  assert.equal(inserted.lines.indexOf(insertedLine), 2);
  assert.deepEqual(insertedLine.takeDraft, script.lines[1].takeDraft);

  const moved = planStructure(script, 1, {kind: 'move', to: 2});
  const movedLine = moved.lines.find(l => l.lineId === 'l1');
  assert.equal(moved.lines.indexOf(movedLine), 2);
  assert.deepEqual(movedLine.takeDraft, script.lines[1].takeDraft);

  const dup = planLineDuplicate(withDraft('l0'), 0, {appearance: false, reading: false, voice: false, direction: false, se: false});
  assert.equal('takeDraft' in dup.duplicateLine, false);
  assert.equal('takeDraft' in dup.sourceLine, true);
  assert.ok(dup.duplicateLine.lineId !== 'l0');
  assert.equal(dup.nextScript.lines.filter(l => l.takeDraft).length, 1);
  assert.equal(dup.nextScript.lines[dup.position].takeDraft, undefined);
});

test('strip helpers remove drafts without mutating input and leave clean scripts untouched', () => {
  const script = withDraft('l1');
  const clean = scriptFixture();
  assert.equal(stripTakeDraftsFromScript(clean), clean);
  assert.equal(stripTakeDraftFromLine(clean.lines[0]), clean.lines[0]);

  const stripped = stripTakeDraftsFromScript(script);
  assert.equal(stripped.lines.some(l => 'takeDraft' in l), false);
  assert.equal(stripped.lines[1].text, 'one');
  assert.ok(script.lines[1].takeDraft, 'input still has draft');
  assert.deepEqual(stripped.lines[1].audioParts, ['v1']);

  const line = {lineId: 'x', text: 't', takeDraft: {text: 'd'}};
  const strippedLine = stripTakeDraftFromLine(line);
  assert.notEqual(strippedLine, line);
  assert.equal('takeDraft' in strippedLine, false);
  assert.equal(strippedLine.text, 't');
  assert.ok(line.takeDraft);

  const card = {data: {name: 'W', extensions: {byobu: withDraft('l1'), other: {keep: true}}}};
  const strippedCard = stripTakeDraftsFromCard(card);
  assert.equal('takeDraft' in strippedCard.data.extensions.byobu.lines[1], false);
  assert.deepEqual(strippedCard.data.extensions.other, {keep: true});
  assert.ok(card.data.extensions.byobu.lines[1].takeDraft);
  const cleanCard = {data: {name: 'C', extensions: {byobu: scriptFixture()}}};
  assert.equal(stripTakeDraftsFromCard(cleanCard), cleanCard);

  const work = {id: 'w', name: 'W', card};
  const strippedWork = stripTakeDraftsFromWork(work);
  assert.equal('takeDraft' in strippedWork.card.data.extensions.byobu.lines[1], false);
  assert.ok(work.card.data.extensions.byobu.lines[1].takeDraft);
  const cleanWork = {id: 'w2', name: 'W2', card: cleanCard};
  assert.equal(stripTakeDraftsFromWork(cleanWork), cleanWork);
});

test('sameTakeDraftSnapshot compares text, voice and seed only', () => {
  const a = {text: 't', voice: 'v', seed: '1'};
  assert.equal(sameTakeDraftSnapshot(a, {...a}), true);
  assert.equal(sameTakeDraftSnapshot(a, {...a, text: 't2'}), false);
  assert.equal(sameTakeDraftSnapshot(a, {...a, voice: 'v2'}), false);
  assert.equal(sameTakeDraftSnapshot(a, {...a, seed: '2'}), false);
});

test('public voice export strips take drafts together with private voice history', () => {
  const lines = [
    {speaker: 'a', text: 'A', takeDraft: {text: 'secret reading', voice: 'v', seed: '1', sourceText: 'A', sourceSpeaker: 'a', savedAt: 1}},
    {speaker: 'a', text: 'B', audioParts: ['v'], voiceReview: {status: 'pending', originalText: 'old'}, detachedAudioParts: ['h'],
      takeDraft: {text: 'draft B', voice: 'v2', seed: '2', sourceText: 'B', sourceSpeaker: 'a', savedAt: 2}},
  ];
  preparePublicVoice(lines, () => true);
  assert.deepEqual(lines, [{speaker: 'a', text: 'A'}, {speaker: 'a', text: 'B'}]);
  const keepLines = [{speaker: 'a', text: 'A', voiceReview: {status: 'pending', originalText: 'old'},
    takeDraft: {text: 'x', voice: 'v', seed: '', sourceText: 'A', sourceSpeaker: 'a', savedAt: 1}}];
  assert.throws(() => preparePublicVoice(keepLines, () => false), /取り消/);
  assert.ok(keepLines[0].takeDraft, 'cancelled export must not touch lines');
  assert.ok(keepLines[0].voiceReview);
});

test('consent is explicit, per work, stored separately from the audio setting, and safe on failures', () => {
  const map = new Map();
  const storage = {
    getItem: key => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
  };
  assert.equal(hasTakeDraftConsent('w1', storage), false);
  setTakeDraftConsent('w1', true, storage);
  assert.equal(hasTakeDraftConsent('w1', storage), true);
  assert.equal(hasTakeDraftConsent('w2', storage), false);
  assert.equal(takeDraftConsentKey('w1'), 'byobu:take-draft-consent:v1:w1');
  setTakeDraftConsent('w1', false, storage);
  assert.equal(hasTakeDraftConsent('w1', storage), false);
  assert.equal(hasTakeDraftConsent('w1', null), false);
  assert.throws(() => setTakeDraftConsent('w1', true, null), /下書き/);
  const broken = {getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('quota'); }, removeItem: () => { throw Error('blocked'); }};
  assert.equal(hasTakeDraftConsent('w1', broken), false);
  assert.throws(() => setTakeDraftConsent('w1', true, broken), /下書き/);
  assert.match(takeDraftError(Object.assign(Error('quota'), {name: 'QuotaExceededError'}), 'save').message, /下書きを保存できませんでした.*容量/);
  assert.match(takeDraftError(Error('下書きがほかの編集で更新されています。'), 'delete').message, /ほかの編集で更新/);
  assert.match(takeDraftError(Error('unknown english'), 'delete').message, /下書きを削除できませんでした/);
});

test('export exclusions are wired into packAudio, project and backup', () => {
  const pack = src('core/packAudio.ts');
  assert.match(pack, /takeDraft/);
  const project = src('core/project.ts');
  assert.match(project, /stripTakeDraftsFromCard/);
  const backup = src('core/backup.ts');
  assert.match(backup, /stripTakeDraftFromLine|stripTakeDraftsFromWork|stripTakeDraftsFromCard/);
});

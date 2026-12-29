import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySpeakerChange,
  changeSpeakerDraft,
  isVoiceOnlySpeaker,
  speakerChoiceGroups,
  speakerChoices,
} from '../src/core/speakerEdit.ts';
import {
  availableSpeakerGroups,
  availableSpeakers,
  offstageSpeakerWarnings,
  planStructure,
} from '../src/core/structurePlan.ts';
import {nativeVars} from '../src/core/native.ts';
import {stageAt} from '../src/core/stage.ts';
import {
  OFFSTAGE_TOGGLE_LABEL,
  offstageVoiceOnlyNote,
  speakerGroupLabel,
  speakerGroupsSafe,
} from '../src/components/LeftPane/speakerModel.ts';
import {
  safeAvailableSpeakers,
  safeInsertSpeakerGroups,
} from '../src/components/LeftPane/structureModel.ts';

const actor = (name, slot) => ({
  name, slot, voice: `v${slot}`, expressions: {normal: `${name}_normal`, happy: `${name}_happy`},
});
const narrator = {name: '地の文', slot: 0, voice: 'vn'};

function bellFixture() {
  return {
    cast: {
      narrator,
      rubi: actor('ルビー', 1),
      ametista: actor('アメティスタ', 2),
      saphir: actor('サフィール', 3),
      shinju: actor('シンジュ', 4),
      onyx: actor('オニキス', 5),
      cuilu: actor('ツイリュ', 5),
    },
    initialCast: ['rubi', 'ametista', 'saphir', 'shinju'],
    lines: [
      {lineId: 'l1', speaker: 'narrator', text: 'zero', audioParts: ['a1']},
      {lineId: 'l2', speaker: 'rubi', text: 'one', audioParts: ['a2']},
      {lineId: 'l3', speaker: 'ametista', text: 'two', audioParts: ['a3']},
      {lineId: 'l4', speaker: 'saphir', text: 'three', audioParts: ['a4']},
      {lineId: 'l5', speaker: 'narrator', text: 'four', audioParts: ['a5']},
      {lineId: 'l6', speaker: 'shinju', text: 'five', audioParts: ['a6']},
      {lineId: 'l7', speaker: 'onyx', text: 'six', enter: ['onyx'], audioParts: ['a7']},
      {lineId: 'l8', speaker: 'rubi', text: 'seven', audioParts: ['a8']},
      {lineId: 'l9', speaker: 'onyx', text: 'eight', audioParts: ['a9']},
      {lineId: 'l10', speaker: 'cuilu', text: 'nine', replace: {onyx: 'cuilu'}, audioParts: ['a10']},
      {lineId: 'l11', speaker: 'narrator', text: 'ten', audioParts: ['a11']},
      {lineId: 'l12', speaker: 'rubi', text: 'eleven', audioParts: ['a12']},
      {lineId: 'l13', speaker: 'cuilu', text: 'twelve', audioParts: ['a13']},
      {lineId: 'l14', speaker: 'narrator', text: 'thirteen', audioParts: ['a14']},
    ],
    book: {base: {}, scenes: {6: {changes: {actors: {onyx: {x: 20}}}}}, lines: {6: {changes: {actors: {onyx: {x: 30}}}}}},
    sounds: [{id: 's1', kind: 'se', asset: 'bell', start: 7, end: 10, volume: 40, loop: false, enabled: true}],
  };
}

const DELETE_DROP = {
  kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
};

test('speakerChoiceGroups partitions narrator, onstage and offstage actors at the line', () => {
  const script = bellFixture();
  assert.deepEqual(speakerChoiceGroups(script, 0), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju'],
    offstage: ['onyx', 'cuilu'],
  });
  // Line 7 enters onyx on the same line.
  assert.deepEqual(speakerChoiceGroups(script, 6), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju', 'onyx'],
    offstage: ['cuilu'],
  });
  // Line 10 replaces onyx with cuilu on the same slot.
  assert.deepEqual(speakerChoiceGroups(script, 9), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu'],
    offstage: ['onyx'],
  });
  assert.deepEqual(speakerChoiceGroups(script, 10), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu'],
    offstage: ['onyx'],
  });
});

test('speakerChoices default omits offstage actors and includeOffstage exposes only real actors', () => {
  const script = bellFixture();
  assert.deepEqual(speakerChoices(script, 7), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'onyx']);
  assert.equal(speakerChoices(script, 7).includes('cuilu'), false);
  assert.deepEqual(speakerChoices(script, 7, {includeOffstage: true}), [
    'narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'onyx', 'cuilu',
  ]);
  // At line 10 after the replace, onyx is offstage again even though cuilu shares slot 5.
  assert.deepEqual(speakerChoices(script, 9), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(speakerChoices(script, 9, {includeOffstage: true}), [
    'narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'cuilu', 'onyx',
  ]);
  // Invalid scripts still fail validation even with includeOffstage.
  assert.throws(() => speakerChoices({cast: {}, lines: [{speaker: 'ghost', text: 'x'}]}, 0, {includeOffstage: true}), /話者/);
  assert.throws(() => speakerChoices(script, 99, {includeOffstage: true}), /行番号/);
});

test('availableSpeakerGroups and availableSpeakers follow insertion cues before/after lines', () => {
  const script = bellFixture();
  // Before line 7: onyx has not entered yet, cuilu is also offstage.
  assert.deepEqual(availableSpeakerGroups(script, 6, true), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju'],
    offstage: ['onyx', 'cuilu'],
  });
  assert.deepEqual(availableSpeakers(script, 6, true), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju']);
  assert.deepEqual(availableSpeakers(script, 6, true, {includeOffstage: true}), [
    'narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'onyx', 'cuilu',
  ]);
  // After line 7: onyx is onstage, cuilu remains offstage.
  assert.deepEqual(availableSpeakerGroups(script, 6, false), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju', 'onyx'],
    offstage: ['cuilu'],
  });
  // After line 10 (replace): cuilu is onstage and onyx is offstage on the same slot.
  assert.deepEqual(availableSpeakerGroups(script, 9, false), {
    narrator: ['narrator'],
    onstage: ['rubi', 'ametista', 'saphir', 'shinju', 'cuilu'],
    offstage: ['onyx'],
  });
  assert.deepEqual(availableSpeakers(script, 9, false), ['narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'cuilu']);
  assert.deepEqual(availableSpeakers(script, 9, false, {includeOffstage: true}), [
    'narrator', 'rubi', 'ametista', 'saphir', 'shinju', 'cuilu', 'onyx',
  ]);
  assert.throws(() => availableSpeakerGroups(script, 99, true), /行番号/);
  assert.throws(() => availableSpeakerGroups(script, 0, 'yes'), /挿入位置/);
});

test('existing-line offstage speaker change is guarded by default and allowed explicitly for real actors', () => {
  const script = bellFixture();
  const before = structuredClone(script);
  // Line 8 (index 7) is rubi while onyx is onstage; cuilu shares slot 5 but is offstage.
  assert.throws(() => applySpeakerChange(script, 7, 'cuilu', 'detach'), /選べません/);
  assert.throws(() => changeSpeakerDraft(script, 7, 'cuilu', 'detach'), /選べません/);
  assert.throws(() => applySpeakerChange(script, 7, 'cuilu', 'detach', {includeOffstage: false}), /選べません/);
  assert.throws(() => applySpeakerChange(script, 7, 'ghost', 'detach', {includeOffstage: true}), /配役/);
  assert.throws(() => applySpeakerChange(script, 7, 'rubi', 'detach', {includeOffstage: true}), /同じ話者/);
  assert.throws(() => applySpeakerChange(script, 7, 'cuilu', 'other', {includeOffstage: true}), /音声の扱い|確認結果/);

  const draft = changeSpeakerDraft(script, 7, 'cuilu', 'keep', {includeOffstage: true});
  assert.deepEqual(script, before, 'input script must not be mutated');
  const draftLine = draft.lines[7];
  assert.equal(draftLine.speaker, 'cuilu');
  assert.equal(draftLine.text, 'seven');
  assert.deepEqual(draftLine.audioParts, ['a8']);
  assert.equal(draftLine.enter, undefined);
  assert.equal(draftLine.exit, undefined);
  assert.equal(draftLine.replace, undefined);
  assert.equal(draft.initialCast.includes('cuilu'), false);
  assert.deepEqual(draft.cast, before.cast);
  assert.deepEqual(draftLine.voiceReview, {
    originalText: 'seven', status: 'keep', reviewedText: 'seven', originalSpeaker: 'rubi', reviewedSpeaker: 'cuilu',
  });

  const kept = applySpeakerChange(script, 7, 'cuilu', 'keep', {includeOffstage: true});
  assert.equal(kept.lines[7].speaker, 'cuilu');
  assert.deepEqual(kept.lines[7].audioParts, ['a8']);
  assert.equal(kept.lines[7].enter, undefined);
  assert.equal(kept.lines[7].replace, undefined);
  assert.deepEqual(kept.initialCast, before.initialCast);

  const detached = applySpeakerChange(script, 7, 'cuilu', 'detach', {includeOffstage: true});
  assert.equal(detached.lines[7].speaker, 'cuilu');
  assert.equal(detached.lines[7].audioParts, undefined);
  assert.deepEqual(detached.lines[7].detachedAudioParts, ['a8']);
  assert.equal(detached.lines[7].enter, undefined);

  const pending = applySpeakerChange(script, 7, 'cuilu', 'pending', {includeOffstage: true});
  assert.equal(pending.lines[7].speaker, 'cuilu');
  assert.deepEqual(pending.lines[7].audioParts, ['a8']);
  assert.equal(pending.lines[7].voiceReview.status, 'pending');
  assert.deepEqual(pending.lines[7].voiceReview.originalSpeaker, 'rubi');
  assert.deepEqual(pending.lines[7].voiceReview.reviewedSpeaker, 'cuilu');
  assert.equal(pending.lines[7].enter, undefined);
});

test('offstage insert validates real cast actors and adds no implicit entry, replace, slot or audio changes', () => {
  const script = bellFixture();
  const before = structuredClone(script);
  const next = planStructure(script, 6, {
    kind: 'insert', before: true, speaker: 'onyx', text: '声だけのオニキス', includeOffstage: true,
  });
  assert.deepEqual(script, before, 'input script must not be mutated');
  assert.equal(next.lines.length, 15);
  const inserted = next.lines[6];
  assert.equal(inserted.speaker, 'onyx');
  assert.equal(inserted.text, '声だけのオニキス');
  assert.deepEqual(Object.keys(inserted).sort(), ['lineId', 'speaker', 'text']);
  assert.equal(inserted.enter, undefined);
  assert.equal(inserted.exit, undefined);
  assert.equal(inserted.replace, undefined);
  assert.equal(inserted.audioParts, undefined);
  // Original line 7 keeps its own enter cue and moved down by one.
  assert.equal(next.lines[7].lineId, 'l7');
  assert.deepEqual(next.lines[7].enter, ['onyx']);
  assert.deepEqual(next.initialCast, before.initialCast);
  assert.deepEqual(next.cast, before.cast);
  // Non-line structures keep pointing at the same line objects/identities.
  assert.equal(next.book.scenes['7']?.changes?.actors?.onyx?.x, 20);
  assert.equal(next.book.lines['7']?.changes?.actors?.onyx?.x, 30);
  assert.deepEqual(next.sounds, [{...before.sounds[0], start: 8, end: 11}]);
  // Inserting an actor before their entry still succeeds, but unknown actors never do.
  assert.throws(() => planStructure(script, 6, {
    kind: 'insert', before: true, speaker: 'ghost', text: 'x', includeOffstage: true,
  }), /話者|配役/);
  assert.throws(() => planStructure(script, 6, {
    kind: 'insert', before: true, speaker: 'onyx', text: 'x', includeOffstage: 'yes',
  }), /舞台外|指定/);
  // Explicit offstage after cuilu's replace is valid too, without touching the replace cue.
  const afterCuilu = planStructure(script, 9, {
    kind: 'insert', before: false, speaker: 'onyx', text: '声だけのオニキス2', includeOffstage: true,
  });
  assert.equal(afterCuilu.lines[10].speaker, 'onyx');
  assert.equal(afterCuilu.lines[10].enter, undefined);
  assert.equal(afterCuilu.lines[10].replace, undefined);
  assert.deepEqual(afterCuilu.lines[9].replace, {onyx: 'cuilu'});
  // Existing offstage structural warning behavior is preserved.
  const dropped = planStructure(script, 9, DELETE_DROP);
  const warnings = offstageSpeakerWarnings(script, dropped);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].lineId, 'l13');
  assert.equal(warnings[0].speaker, 'cuilu');
});

test('isVoiceOnlySpeaker distinguishes offstage speakers for stage visuals', () => {
  const script = bellFixture();
  assert.equal(isVoiceOnlySpeaker(script, 0, 'narrator'), false);
  assert.equal(isVoiceOnlySpeaker(script, 6, 'onyx'), false, 'onyx enters on line 7');
  assert.equal(isVoiceOnlySpeaker(script, 7, 'rubi'), false);
  assert.equal(isVoiceOnlySpeaker(script, 9, 'cuilu'), false, 'cuilu replaces onyx on line 10');
  assert.equal(isVoiceOnlySpeaker(script, 10, 'cuilu'), false);
  assert.equal(isVoiceOnlySpeaker(script, 7, 'cuilu'), true, 'cuilu is offstage while onyx occupies slot 5');
  assert.equal(isVoiceOnlySpeaker(script, 10, 'onyx'), true, 'onyx is offstage after cuilu replaced him');
  assert.equal(isVoiceOnlySpeaker(script, 0, 'onyx'), true);
  assert.equal(isVoiceOnlySpeaker(script, 7, 'ghost'), false);
  assert.equal(isVoiceOnlySpeaker(null, 0, 'rubi'), false);
  assert.equal(isVoiceOnlySpeaker(script, 99, 'rubi'), false);
  assert.equal(isVoiceOnlySpeaker({...script, lines: [{speaker: 'rubi', text: 'x'}]}, 0, 'rubi'), false);
});

test('offstage speaker change keeps native stage occupants, slots and sound cues intact', () => {
  const script = bellFixture();
  const changed = applySpeakerChange(script, 7, 'cuilu', 'keep', {includeOffstage: true});
  const vars = nativeVars(changed, 7);
  assert.ok(vars, 'native stage vars remain valid');
  assert.equal(vars.fuf_sn5, 'onyx', 'onstage slot 5 still shows onyx, not the voice-only speaker');
  assert.equal(Object.values(vars).includes('cuilu'), false);
  assert.deepEqual(stageAt(changed, 7).slots, [1, 2, 3, 4, 5]);
  assert.deepEqual(changed.sounds, script.sounds);
  // JSON round-trip (byobu/charx persistence) keeps the same script payload.
  assert.deepEqual(JSON.parse(JSON.stringify(changed)), changed);

  const inserted = planStructure(script, 9, {
    kind: 'insert', before: false, speaker: 'onyx', text: '舞台外', includeOffstage: true,
  });
  const insertVars = nativeVars(inserted, 10);
  assert.ok(insertVars);
  assert.equal(insertVars.fuf_sn5, 'cuilu');
  assert.deepEqual(insertVars !== null, true);
  assert.deepEqual(inserted.sounds, script.sounds);
  assert.deepEqual(JSON.parse(JSON.stringify(inserted)), inserted);
});

test('speaker and structure models expose safe grouped choices and explicit voice-only labels', () => {
  const script = bellFixture();
  assert.deepEqual(speakerGroupsSafe(script, 7), speakerChoiceGroups(script, 7));
  assert.deepEqual(speakerGroupsSafe(null, 0), {narrator: [], onstage: [], offstage: []});
  assert.deepEqual(safeInsertSpeakerGroups(script, 6, true), availableSpeakerGroups(script, 6, true));
  assert.deepEqual(safeInsertSpeakerGroups(null, 0, true), {narrator: [], onstage: [], offstage: []});
  assert.deepEqual(safeAvailableSpeakers(script, 6, true), availableSpeakers(script, 6, true));
  assert.deepEqual(safeAvailableSpeakers(script, 6, true, true), availableSpeakers(script, 6, true, {includeOffstage: true}));
  assert.deepEqual(safeAvailableSpeakers(null, 0, true, true), []);

  assert.equal(OFFSTAGE_TOGGLE_LABEL, '舞台外の人物も表示する');
  assert.equal(speakerGroupLabel('narrator'), '地の文');
  assert.equal(speakerGroupLabel('onstage'), '舞台上');
  assert.match(speakerGroupLabel('offstage'), /舞台外/);
  assert.match(speakerGroupLabel('offstage'), /声のみ/);
  const note = offstageVoiceOnlyNote();
  assert.match(note, /声のみ/);
  assert.match(note, /舞台/);
  assert.match(note, /登場|交代|枠/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {planStructure, offstageSpeakerWarnings} from '../src/core/structurePlan.ts';
import {planLineTrashArchive, planLineTrashRestore} from '../src/core/lineTrash.ts';

const actor = (name, slot) => ({name, slot, voice: `v${slot}`, expressions: {normal: `${name}_normal`}});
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
  };
}

const DELETE_DROP = {
  kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
};
const DELETE_NEXT = {
  kind: 'delete', cast: 'next', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {},
};

test('moving line 10 to the end warns that new line 12 (old 13) speaker cuilu is newly offstage', () => {
  const script = bellFixture();
  const after = planStructure(script, 9, {kind: 'move', to: 13});
  assert.ok(after.lines.length === 14, 'move remains valid, never blanket-forbidden');
  assert.equal(after.lines[11].lineId, 'l13');
  assert.equal(after.lines[11].speaker, 'cuilu');

  const warnings = offstageSpeakerWarnings(script, after);
  assert.equal(warnings.length, 1, JSON.stringify(warnings));
  assert.deepEqual(
    {
      lineId: warnings[0].lineId,
      speaker: warnings[0].speaker,
      speakerName: warnings[0].speakerName,
      beforeLine: warnings[0].beforeLine,
      afterLine: warnings[0].afterLine,
      hasVoice: warnings[0].hasVoice,
    },
    {
      lineId: 'l13',
      speaker: 'cuilu',
      speakerName: 'ツイリュ',
      beforeLine: 13,
      afterLine: 12,
      hasVoice: true,
    },
  );
});

test('a move that keeps every speaker onstage produces no warnings', () => {
  const script = bellFixture();
  const after = planStructure(script, 9, {kind: 'move', to: 10});
  assert.deepEqual(offstageSpeakerWarnings(script, after), []);
});

test('delete preview warnings compare surviving lines by line ID and follow cast choices', () => {
  const script = bellFixture();
  const dropped = planStructure(script, 9, DELETE_DROP);
  const dropWarnings = offstageSpeakerWarnings(script, dropped);
  assert.equal(dropWarnings.length, 1, JSON.stringify(dropWarnings));
  assert.equal(dropWarnings[0].lineId, 'l13');
  assert.equal(dropWarnings[0].speaker, 'cuilu');
  assert.equal(dropWarnings[0].beforeLine, 13);
  assert.equal(dropWarnings[0].afterLine, 12);
  assert.equal(dropWarnings[0].hasVoice, true);

  const kept = planStructure(script, 9, DELETE_NEXT);
  assert.deepEqual(offstageSpeakerWarnings(script, kept), []);

  const droppedEntry = planStructure(script, 6, DELETE_DROP);
  const entryWarnings = offstageSpeakerWarnings(script, droppedEntry);
  assert.equal(entryWarnings.length, 1, JSON.stringify(entryWarnings));
  assert.equal(entryWarnings[0].lineId, 'l9');
  assert.equal(entryWarnings[0].speaker, 'onyx');
  assert.equal(entryWarnings[0].beforeLine, 9);
  assert.equal(entryWarnings[0].afterLine, 8);

  const keptEntry = planStructure(script, 6, DELETE_NEXT);
  assert.deepEqual(offstageSpeakerWarnings(script, keptEntry), []);
});

test('custom restore compares line IDs and warns when a restored exit makes an existing voiced line offstage', () => {
  const script = {
    cast: {narrator, a: actor('A', 1), b: actor('B', 2)},
    initialCast: ['a', 'b'],
    lines: [
      {lineId: 'l0', speaker: 'narrator', text: 'zero', exit: ['a']},
      {lineId: 'l1', speaker: 'a', text: 'one', audioParts: ['embedded-a']},
      {lineId: 'l2', speaker: 'b', text: 'two'},
    ],
  };
  const archive = planLineTrashArchive('owner1', script, 0, []);
  assert.deepEqual(archive.metadata.line.exit, ['a'], 'lineTrash metadata keeps the exit cue');

  const afterDelete = planStructure(script, 0, DELETE_DROP);
  const restored = planLineTrashRestore('owner1', archive.metadata, [], afterDelete, 0, [], () => 'new-line-id');
  assert.equal(restored.script.lines.length, 3);

  const warnings = offstageSpeakerWarnings(afterDelete, restored.script);
  assert.equal(warnings.length, 1, JSON.stringify(warnings));
  assert.equal(warnings[0].lineId, 'l1');
  assert.equal(warnings[0].speaker, 'a');
  assert.equal(warnings[0].beforeLine, 1);
  assert.equal(warnings[0].afterLine, 2);
  assert.equal(warnings[0].hasVoice, true);

  // Restoring at the end instead keeps the speaker onstage.
  const restoredEnd = planLineTrashRestore('owner1', archive.metadata, [], afterDelete, 2, [], () => 'new-line-id');
  assert.deepEqual(offstageSpeakerWarnings(afterDelete, restoredEnd.script), []);
});

test('restoring a deleted line whose own speaker is offstage at the custom slot warns about the new line', () => {
  const script = {
    cast: {narrator, a: actor('A', 1), b: actor('B', 2)},
    initialCast: ['a'],
    lines: [
      {lineId: 'l0', speaker: 'a', text: 'zero'},
      {lineId: 'l1', speaker: 'b', text: 'one'},
    ],
  };
  const archive = planLineTrashArchive('owner1', script, 1, []);
  const afterDelete = planStructure(script, 1, DELETE_DROP);
  const restored = planLineTrashRestore('owner1', archive.metadata, [], afterDelete, 1, [], () => 'new-id');
  const warnings = offstageSpeakerWarnings(afterDelete, restored.script);
  assert.equal(warnings.length, 1, JSON.stringify(warnings));
  assert.equal(warnings[0].speaker, 'b');
  assert.equal(warnings[0].beforeLine, null);
  assert.equal(warnings[0].afterLine, 2);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scriptEditIssue, lineInfoOnly, setLineInfoOnly, editText } from '../src/core/scriptEdit.ts';
import { planScriptTextSave } from '../src/core/scriptPersist.ts';
import { planStructure } from '../src/core/structurePlan.ts';
import { inferStructureChange } from '../src/core/structureHistory.ts';
import { planLineDuplicate } from '../src/core/duplicateLine.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { validateArchivedLineReferences } from '../src/core/lineTrashRefs.ts';
import { checkWorks } from '../src/core/projectFormat.ts';
import { buildDictionary } from '../src/i18n/runtime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const actor = { name: 'A', slot: 1, voice: 'v' };
const narrator = { name: '語り', slot: 0, voice: 'vn' };
const scriptFixture = () => ({
  cast: { narrator, a: actor },
  lines: [
    { lineId: 'l0', speaker: 'narrator', text: '情報', infoOnly: true, reading: 'じょうほう' },
    { lineId: 'l1', speaker: 'a', text: '本文「テスト」', reading: 'ほんぶん' },
    { lineId: 'l2', speaker: 'a', text: '三行目' },
  ],
});

test('schema: infoOnly must be boolean and reading must be a non-empty string', () => {
  assert.equal(scriptEditIssue(scriptFixture()), null);
  assert.equal(scriptEditIssue({ cast: { a: actor }, lines: [{ speaker: 'a', text: 'x', infoOnly: false }] }), null);
  assert.match(
    scriptEditIssue({ cast: { a: actor }, lines: [{ speaker: 'a', text: 'x', infoOnly: 'true' }] }) ?? '',
    /2?1行目の情報のみ指定が不正です/,
  );
  assert.match(
    scriptEditIssue({ cast: { a: actor }, lines: [{ speaker: 'a', text: 'x', infoOnly: 1 }] }) ?? '',
    /情報のみ指定/,
  );
  assert.match(
    scriptEditIssue({ cast: { a: actor }, lines: [{ speaker: 'a', text: 'x', reading: '' }] }) ?? '',
    /読み上げ指定/,
  );
  assert.match(
    scriptEditIssue({ cast: { a: actor }, lines: [{ speaker: 'a', text: 'x', reading: 42 }] }) ?? '',
    /読み上げ指定/,
  );
});

test('lineInfoOnly only treats explicit true as information-only', () => {
  assert.equal(lineInfoOnly({ infoOnly: true }), true);
  assert.equal(lineInfoOnly({ infoOnly: false }), false);
  assert.equal(lineInfoOnly({ infoOnly: 'true' }), false);
  assert.equal(lineInfoOnly({}), false);
  assert.equal(lineInfoOnly(null), false);
});

test('setLineInfoOnly persists reversibly without touching audio, review, reading or cues', () => {
  const base = {
    cast: { a: actor },
    lines: [{
      lineId: 'l0', speaker: 'a', text: '本文', reading: 'ほんぶん',
      audioParts: ['vo0'], detachedAudioParts: ['vo1'],
      voiceReview: { originalText: '本文', status: 'pending', reviewedText: '本文' },
      takeDraft: { text: '下書き', voice: 'v', seed: 1, sourceText: '本文', sourceSpeaker: 'a', savedAt: 1 },
      looks: { a: { expression: 'normal' } }, lineLooks: { a: { outfit: 'casual' } },
      enter: ['a'], reaction: { a: 'normal' }, art: { asset: 'cg', endLine: 1 },
      custom: { keep: { nested: true } },
    }],
  };
  const before = structuredClone(base);
  const marked = setLineInfoOnly(base, 0, true);
  assert.deepEqual(base, before, 'input must not be mutated');
  assert.equal(marked.lines[0].infoOnly, true);
  for (const key of ['lineId', 'speaker', 'text', 'reading', 'audioParts', 'detachedAudioParts', 'voiceReview', 'takeDraft', 'looks', 'lineLooks', 'enter', 'reaction', 'art', 'custom']) {
    assert.deepEqual(marked.lines[0][key], before.lines[0][key], `marking must preserve ${key}`);
  }
  const unmarked = setLineInfoOnly(marked, 0, false);
  assert.equal(Object.hasOwn(unmarked.lines[0], 'infoOnly'), false);
  assert.deepEqual(unmarked, base, 'turning information-only off restores the exact prior line');
  assert.deepEqual(marked, setLineInfoOnly(base, 0, true), 'marking is deterministic');

  const normal = structuredClone(base);
  delete normal.lines[0].audioParts;
  const on = setLineInfoOnly(normal, 0, true);
  assert.deepEqual(setLineInfoOnly(on, 0, false), normal);

  assert.throws(() => setLineInfoOnly(base, 0, 'true'), /情報のみの指定/);
  assert.throws(() => setLineInfoOnly(base, 9, true), /行番号/);
  assert.throws(() => setLineInfoOnly(base, -1, true), /行番号/);
  assert.throws(() => setLineInfoOnly({ lines: 'x' }, 0, true), /台本/);
  assert.throws(() => setLineInfoOnly({ lines: [{ speaker: 'a', text: 'x', infoOnly: 'yes' }] }, 0, true), /情報のみ指定/);
  assert.deepEqual(base, before);
});

test('saving edited text removes a stale reading while keeping audio and blocking playback', () => {
  const stored = {
    cast: { a: actor },
    lines: [
      { lineId: 'l0', speaker: 'a', text: 'いち', reading: 'いち', audioParts: ['vo0'], infoOnly: false },
      { lineId: 'l1', speaker: 'a', text: 'に', reading: 'に' },
      { lineId: 'l2', speaker: 'a', text: 'さん', reading: 'さん' },
    ],
  };
  const unchanged = { ...structuredClone(stored), lines: structuredClone(stored.lines) };
  const samePlan = planScriptTextSave(stored, unchanged);
  assert.equal(samePlan.changed, false);
  assert.equal(samePlan.nextScript.lines[0].reading, 'いち');
  assert.equal(samePlan.nextScript.lines[2].reading, 'さん');

  // Silent text edit: stale reading disappears and other fields are preserved.
  const edited = structuredClone(stored);
  edited.lines[2].text = 'よん';
  const silentPlan = planScriptTextSave(stored, edited);
  assert.equal(silentPlan.nextScript.lines[2].text, 'よん');
  assert.equal(silentPlan.nextScript.lines[2].reading, undefined);
  assert.equal(Object.hasOwn(silentPlan.nextScript.lines[2], 'reading'), false);
  assert.equal(silentPlan.changed, true);
  assert.equal(edited.lines[2].reading, 'さん', 'input draft is not mutated');

  // Audio line through editText keeps audio but drops stale reading and blocks playback.
  const pending = editText(stored, 0, 'あたらしい');
  const plan = planScriptTextSave(stored, pending);
  assert.equal(plan.nextScript.lines[0].text, 'あたらしい');
  assert.equal(plan.nextScript.lines[0].reading, undefined);
  assert.deepEqual(plan.nextScript.lines[0].audioParts, ['vo0']);
  assert.equal(plan.nextScript.lines[0].voiceReview.status, 'pending');
  assert.deepEqual(plan.blockedLines, [0]);
  assert.equal(plan.nextScript.lines[0].infoOnly, false);

  // A draft cannot smuggle a reading change through the text-save path.
  const readingDraft = structuredClone(stored);
  readingDraft.lines[1].reading = '別の読み';
  assert.throws(() => planScriptTextSave(stored, readingDraft), /本文以外/);
});

test('infoOnly lines survive structural moves, deletes/restores and duplication, but cannot be dramatized', () => {
  const script = scriptFixture();
  const onIndex0 = script.lines[0];

  // Move keeps the marker with its line; unrelated lines stay marked/unmarked.
  const moved = planStructure(script, 0, { kind: 'move', to: 2 });
  assert.equal(moved.lines[2].infoOnly, true);
  assert.equal(moved.lines[2].reading, 'じょうほう');
  assert.equal(moved.lines[0].infoOnly, undefined);

  // Insert creates a normal line, not an accidental info-only line.
  const inserted = planStructure(script, 1, { kind: 'insert', before: true, speaker: 'a', text: '追加' });
  assert.equal(inserted.lines[0].infoOnly, true);
  assert.equal(inserted.lines[1].text, '追加');
  assert.equal(Object.hasOwn(inserted.lines[1], 'infoOnly'), false);

  // Dramatize refuses an information-only line without mutating input.
  const before = structuredClone(script);
  const op = {
    kind: 'dramatize', source: onIndex0.text,
    parts: [{ text: '情報', speaker: 'narrator' }, { text: '', speaker: 'narrator' }],
  };
  // Non-empty split parts are required as well; the info-only refusal wins first.
  assert.throws(() => planStructure(script, 0, {
    kind: 'dramatize', source: '情報',
    parts: [{ text: '情', speaker: 'narrator' }, { text: '報', speaker: 'narrator' }],
  }), /情報のみの行は分割できません/);
  assert.throws(() => planStructure(script, 0, op), /情報のみの行は分割できません|本文/);
  assert.deepEqual(script, before, 'refused dramatize must not mutate input');
  assert.throws(() => inferStructureChange(script, {
    ...structuredClone(script),
    lines: [...structuredClone(script.lines), { lineId: 'extra', speaker: 'a', text: '' }],
  }, 0, {
    kind: 'dramatize', source: '情報',
    parts: [{ text: '情', speaker: 'narrator' }, { text: '報', speaker: 'narrator' }],
  }), /情報のみの行は分割できません/);

  // Duplicate carries the marker only when the source is information-only.
  const dup = planLineDuplicate(script, 0, { appearance: false, reading: false, voice: false, direction: false, se: false }, { lineId: 'dup0' });
  assert.equal(dup.duplicateLine.infoOnly, true);
  const plainDup = planLineDuplicate(script, 1, { appearance: false, reading: false, voice: false, direction: false, se: false }, { lineId: 'dup1' });
  assert.equal(Object.hasOwn(plainDup.duplicateLine, 'infoOnly'), false);

  // Delete archive + restore preserves the full line marker/reading without touching audio rows.
  const archive = planLineTrashArchive('w1', script, 0, []);
  assert.equal(archive.metadata.line.infoOnly, true);
  assert.equal(archive.metadata.line.reading, 'じょうほう');
  const remaining = { ...structuredClone(script), lines: script.lines.slice(1) };
  const restored = planLineTrashRestore('w1', { index: 0, line: archive.metadata.line, lineId: 'l0' }, [], remaining, 0, [], () => 'fixed');
  assert.equal(restored.script.lines[0].infoOnly, true);
  assert.equal(restored.script.lines[0].reading, 'じょうほう');
  assert.equal(restored.script.lines[0].lineId, 'l0');
});

test('project and archived-line validation share infoOnly/reading rules', () => {
  const work = (script) => ({
    id: 'w', name: 'W', fileName: 'w.charx', importedAt: 1, assetCount: 0,
    card: { data: { name: 'W', extensions: { byobu: script } } },
  });
  assert.doesNotThrow(() => checkWorks([work(scriptFixture())], [], [], [], false));
  const invalidInfo = scriptFixture();
  invalidInfo.lines[1].infoOnly = 'yes';
  assert.throws(() => checkWorks([work(invalidInfo)], [], [], [], false), /情報のみ指定/);
  const invalidReading = scriptFixture();
  invalidReading.lines[1].reading = '   ';
  assert.throws(() => checkWorks([work(invalidReading)], [], [], [], false), /読み上げ指定/);

  const cast = scriptFixture().cast;
  const line = { speaker: 'a', text: '本文', reading: 'ほんぶん', infoOnly: true };
  assert.doesNotThrow(() => validateArchivedLineReferences({ line, cast, mimeOf: () => undefined }));
  assert.throws(() => validateArchivedLineReferences({ line: { ...line, infoOnly: 'true' }, cast, mimeOf: () => undefined }), /削除した行の情報が不正/);
  assert.throws(() => validateArchivedLineReferences({ line: { ...line, reading: '' }, cast, mimeOf: () => undefined }), /削除した行の情報が不正/);
});

test('ScriptEditor/store wiring exposes persistent manual toggle, reading priority and dramatize block', () => {
  const editor = read('src/components/LeftPane/ScriptEditor.tsx');
  const store = read('src/store/useViewerStore.ts');
  assert.match(editor, /setLineInfoOnly/);
  assert.match(editor, /data-info-only-toggle/);
  assert.match(editor, /aria-pressed=\{lineInfoOnly\}/);
  assert.match(editor, /data-info-only-status=/);
  assert.match(editor, /data-info-only=\{lineInfoOnly \? 'true' : 'false'\}/);
  assert.match(editor, /data-info-only-note/);
  assert.match(editor, /data-drama-blocked/);
  assert.match(editor, /infoOnly === true\) throw Error\('情報のみの行は分割できません/);
  assert.match(editor, /disabled=\{busy \|\| infoOnlyBusy[^}]*dirty/);
  assert.match(editor, /const readingSource = isEdited\s*\?\s*draft\s*:\s*\(typeof currentLine\.reading === 'string' && currentLine\.reading\.trim\(\) \? currentLine\.reading : draft\)/);
  assert.match(editor, /busy=\{[^}]*lineInfoOnly\}/);
  // Preview uses the computed reading source, not the raw draft.
  assert.match(editor, /normalizeTTS\(readingSource, ttsClient\.getConfig\(\)\.periodMode\)/);

  assert.match(store, /setLineInfoOnly: \(index: number, infoOnly: boolean\) => Promise<void>;/);
  const impl = store.slice(store.indexOf('setLineInfoOnly: async'), store.indexOf('duplicateScriptLine: async'));
  assert.ok(impl.length > 0, 'store must implement setLineInfoOnly');
  assert.match(impl, /db\.transaction\('rw', db\.cartridges, async \(\) => \{/);
  assert.doesNotMatch(impl, /db\.audio|ttsClient/);
  assert.match(impl, /setLineInfoOnly\(storedScript, index, infoOnly\)/);
  assert.match(impl, /assertStructureReady\(infoOnly \? '情報のみに切り替え' : '情報のみを解除'\)/);
  assert.match(impl, /sameValue\(fresh\.card, baseSnapshot\)/);
  assert.match(impl, /invalidateStructureHistoryFor\(workId\)/);
  assert.match(impl, /notice/);
});

test('localization dictionary provides all five languages for information-only UI', () => {
  const dict = JSON.parse(read('src/i18n/dict/infoOnly.json'));
  const keys = [
    '情報のみ', '情報のみ（音声なし）', '通常の行',
    '情報のみの切り替え（音声なし・既存の音声とテイクは保持）',
    'この行を情報のみにしました。音声は生成・再生されず、既存の音声・テイクは保持されます。',
    '情報のみを解除しました。',
    '情報のみの行は分割できません。先に情報のみを解除してください。',
    '情報のみの行は台本化アシスタントで分割できません。情報のみを解除してから操作してください。',
    '{0}行目の情報のみ指定が不正です。', '{0}行目の読み上げ指定が不正です。',
  ];
  for (const key of keys) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, `missing 4 translations for ${key}`);
    for (const value of dict[key]) assert.ok(typeof value === 'string' && value.trim().length > 0, `empty translation for ${key}`);
    assert.equal(new Set(dict[key]).size >= 1, true);
    assert.doesNotMatch(dict[key][1] + dict[key][2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
  }
  // Runtime builds ja-key + 4-language tuples (5 languages total).
  const built = buildDictionary({ infoOnly: dict });
  assert.equal(built.size, Object.keys(dict).length);
  assert.deepEqual(built.get('情報のみ'), ['Information only', '仅信息', '僅資訊', '정보만']);
});

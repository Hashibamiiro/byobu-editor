import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  DEFAULT_INCLUDE_LINE_TRASH,
  lineTrashExportEnabled,
  summarizeLineTrashPreflight,
  loadLineTrashPreflight,
  lineTrashPreflightMessage,
  lineTrashPreviewView,
  lineTrashBackupHelpText,
  lineTrashOptionHint,
  lineTrashReplaceGuardText,
  formatLineTrashBytes,
} from '../src/components/backupLineTrashModel.ts';

const src = (name) => readFileSync(new URL('../src/components/' + name, import.meta.url), 'utf8');

const record = (id, extra = {}) => ({
  id,
  owner: 'work-a',
  index: 1,
  created: 1000,
  speaker: 'a',
  text: '消した台詞',
  line: {lineId: 'l1', speaker: 'a', text: '消した台詞'},
  takeCount: 1,
  memoCount: 1,
  ...extra,
});

const audio = (trashId, key, size) => ({
  trashId,
  owner: 'work-a',
  key,
  data: new ArrayBuffer(size),
});

test('削除した台詞の書き出しは既定OFF・制作バックアップ限定で独立している', () => {
  assert.equal(DEFAULT_INCLUDE_LINE_TRASH, false);
  assert.equal(lineTrashExportEnabled('full', false), false);
  assert.equal(lineTrashExportEnabled('full', true), true);
  assert.equal(lineTrashExportEnabled('light', true), false, 'light backups never include line trash');
  assert.equal(lineTrashExportEnabled('light', false), false);
  assert.equal(lineTrashExportEnabled('full', 1), false, 'only an explicit boolean true counts');
});

test('preflight is lazy: OFF, light, and empty selection never read metadata or audio', async () => {
  const calls = [];
  const source = {
    listTrash: async (ids) => { calls.push(['trash', ids]); return [record('t1')]; },
    listAudio: async (ids) => { calls.push(['audio', ids]); return [audio('t1', 'take:x', 4)]; },
  };
  const off = await loadLineTrashPreflight(source, {kind: 'full', includeLineTrash: false, workIds: ['work-a']});
  assert.equal(off.recordCount, 0);
  assert.equal(off.audioCount, 0);
  assert.equal(off.extraBytes, 0);
  assert.equal(calls.length, 0, 'OFF must not read line trash metadata or audio');

  const light = await loadLineTrashPreflight(source, {kind: 'light', includeLineTrash: true, workIds: ['work-a']});
  assert.equal(light.extraBytes, 0);
  assert.equal(calls.length, 0, 'light must never read line trash');

  const empty = await loadLineTrashPreflight(source, {kind: 'full', includeLineTrash: true, workIds: []});
  assert.equal(empty.extraBytes, 0);
  assert.equal(calls.length, 0, 'no selected works means no reads');
});

test('preflight skips audio reads when selected works have no deleted lines', async () => {
  let audioCalls = 0;
  const source = {
    listTrash: async () => [],
    listAudio: async () => { audioCalls += 1; return []; },
  };
  const result = await loadLineTrashPreflight(source, {kind: 'full', includeLineTrash: true, workIds: ['work-a']});
  assert.equal(result.recordCount, 0);
  assert.equal(result.audioCount, 0);
  assert.equal(result.extraBytes, 0);
  assert.equal(audioCalls, 0);
});

test('preflight estimates metadata + audio bytes and counts for selected works', async () => {
  const seen = {};
  const source = {
    listTrash: async (ids) => { seen.trash = ids.slice(); return [record('t1'), record('t2', {text: '二行目'})]; },
    listAudio: async (ids) => {
      seen.audio = ids.slice();
      return [
        audio('t1', 'take:x', 100),
        audio('t1', 'choice:1', 5),
        audio('t2', 'note:y', 7),
      ];
    },
  };
  const result = await loadLineTrashPreflight(source, {kind: 'full', includeLineTrash: true, workIds: ['work-a', 'work-b']});
  assert.deepEqual(seen.trash, ['work-a', 'work-b']);
  assert.deepEqual(seen.audio, ['t1', 't2']);
  assert.equal(result.included, true);
  assert.equal(result.recordCount, 2);
  assert.equal(result.audioCount, 3);
  assert.equal(result.audioBytes, 112);
  assert.ok(result.metadataBytes > 112, 'metadata JSON estimate must include line records and audio metadata');
  assert.equal(result.extraBytes, result.metadataBytes + result.audioBytes);

  const expected = summarizeLineTrashPreflight(
    [record('t1'), record('t2', {text: '二行目'})],
    [audio('t1', 'take:x', 100), audio('t1', 'choice:1', 5), audio('t2', 'note:y', 7)],
  );
  assert.equal(result.extraBytes, expected.extraBytes);
  assert.ok(result.extraBytes >= 224, 'extra estimate includes both metadata and audio bytes');
});

test('preflight counts typed-array views and handles empty data safely', () => {
  const result = summarizeLineTrashPreflight(
    [record('t1')],
    [
      {trashId: 't1', owner: 'work-a', key: 'take:v', data: new Uint8Array([1, 2, 3, 4])},
      {trashId: 't1', owner: 'work-a', key: 'note:empty', data: new ArrayBuffer(0)},
    ],
  );
  assert.equal(result.recordCount, 1);
  assert.equal(result.audioCount, 2);
  assert.equal(result.audioBytes, 4);
  assert.ok(result.metadataBytes > 0);
  assert.equal(result.extraBytes, result.metadataBytes + 4);
});

test('preflight message shows counts, extra estimate, metadata and audio breakdown', () => {
  const summary = summarizeLineTrashPreflight(
    [record('t1')],
    [audio('t1', 'take:x', 2048)],
  );
  const message = lineTrashPreflightMessage(summary);
  assert.match(message, /削除した台詞\s*1件/);
  assert.match(message, /保存音声\s*1件/);
  assert.match(message, /目安 \+/);
  assert.match(message, /情報 /);
  assert.match(message, /音声 2 KB/);
  assert.equal(formatLineTrashBytes(0), '0 B');
  assert.match(formatLineTrashBytes(1536), /KB/);
  assert.equal(lineTrashPreflightMessage({included: true, recordCount: 0, audioCount: 0, metadataBytes: 0, audioBytes: 0, extraBytes: 0}), '選択した作品に削除した台詞の保管分はありません。');
});

test('restore preview shows line trash count and restore note from backend info', () => {
  const included = lineTrashPreviewView({kind: 'full', includeLineTrash: true, lineTrash: 4});
  assert.equal(included.included, true);
  assert.equal(included.count, 4);
  assert.match(included.label, /削除した台詞/);
  assert.match(included.label, /収録（4件）/);
  assert.match(included.restoreNote, /4件/);
  assert.match(included.restoreNote, /復元/);

  for (const info of [
    {kind: 'full', includeLineTrash: false, lineTrash: 4},
    {kind: 'full'},
    {kind: 'light', includeLineTrash: true, lineTrash: 2},
  ]) {
    const view = lineTrashPreviewView(info);
    assert.equal(view.included, false, JSON.stringify(info));
    assert.equal(view.count, 0, JSON.stringify(info));
    assert.match(view.label, /削除した台詞：なし/);
    if (info.kind === 'light') assert.match(view.restoreNote, /軽量版/);
    else assert.match(view.restoreNote, /含まれていません/);
  }
  const light = lineTrashPreviewView({kind: 'light', includeLineTrash: true, lineTrash: 2});
  assert.match(light.restoreNote, /削除した台詞/);

  const badCount = lineTrashPreviewView({kind: 'full', includeLineTrash: true, lineTrash: -3});
  assert.equal(badCount.included, true);
  assert.equal(badCount.count, 0);
  assert.match(badCount.label, /収録（0件）/);
});

test('help copy explains full-only optional inclusion, exclusions, and replace guard', () => {
  const help = lineTrashBackupHelpText();
  assert.match(help, /削除した台詞を含める/);
  assert.match(help, /制作バックアップ/);
  assert.match(help, /軽量版/);
  assert.match(help, /\.byobu/);
  assert.match(help, /設定/);
  assert.doesNotMatch(help, /収録されません。$/);
  const hint = lineTrashOptionHint();
  assert.match(hint, /制作バックアップ/);
  assert.match(hint, /軽量版/);
  assert.match(hint, /\.byobu/);
  assert.match(hint, /設定/);
  const guard = lineTrashReplaceGuardText();
  assert.match(guard, /削除した台詞の保管分/);
  assert.match(guard, /すべて置き換える/);
  assert.match(guard, /できません/);
  assert.match(guard, /削除した行/);
  assert.match(guard, /別作品として追加/);
});

test('ByobuEmpty wires the independent default-OFF full-only checkbox, preflight, preview and updated warnings', () => {
  const code = src('ByobuEmpty.tsx');
  assert.match(code, /useState\(false\)[\s\S]{0,120}includeLineTrash|const \[includeLineTrash,\s*setIncludeLineTrash\] = useState\(false\)/);
  assert.match(code, /削除した台詞を含める/);
  assert.match(code, /data-line-trash-export/);
  assert.match(code, /includeLineTrash:\s*lineTrashExportEnabled\(exportKind,\s*includeLineTrash\)/);
  assert.match(code, /preflightLineTrashForWorks/);
  assert.match(code, /data-line-trash-preflight/);
  assert.match(code, /data-line-trash-preview/);
  assert.match(code, /lineTrashPreviewView\(/);
  assert.match(code, /lineTrashBackupHelpText\(\)/);
  assert.match(code, /lineTrashReplaceGuardText\(\)/);
  assert.doesNotMatch(code, /削除した台詞の保管分は収録されません。/);
  assert.match(code, /setIncludeLineTrash\(false\)/, 'switching to light must clear the full-only option');
  assert.doesNotMatch(code, /saveProject\([^)]*lineTrash/i, '.byobu save must not include line trash');
  assert.match(code, /saveProject\(target, logs, \{aliases, memos\}\)/);
});

test('SettingsModal copy excludes line trash from settings backups and keeps no inclusion control', () => {
  const code = src('SettingsModal.tsx');
  assert.match(code, /削除した台詞/);
  assert.match(code, /制作バックアップZIP（注記・ごみ箱・削除した台詞なし）/);
  assert.doesNotMatch(code, /削除した台詞を含める/);
  assert.doesNotMatch(code, /includeLineTrash/);
  assert.match(code, /exportAllData\('light'\)/);
  assert.match(code, /exportAllData\('full'\)/);
});

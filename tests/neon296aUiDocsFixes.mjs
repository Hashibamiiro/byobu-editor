import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('[MEDIUM-3] CastEditor wires confirmSuggestion and confirmBatchMove to atomic saveCastCuesBatch without looping saveCastCue', () => {
  const editor = read('src/components/LeftPane/CastEditor.tsx');

  const sugStart = editor.indexOf('const confirmSuggestion =');
  const batchStart = editor.indexOf('const confirmBatchMove =');
  const renderStart = editor.indexOf('/* ---------- render ---------- */');
  assert.ok(sugStart > 0 && batchStart > sugStart && renderStart > batchStart);

  const sugBlock = editor.slice(sugStart, batchStart);
  const batchBlock = editor.slice(batchStart, renderStart);

  assert.match(sugBlock, /typeof store\.saveCastCuesBatch !== 'function'/);
  assert.match(sugBlock, /await store\.saveCastCuesBatch\(\s*pendingSuggestion\.steps,\s*structuredClone\(baseScript\),\s*suggestionAllowOffstage,/);
  assert.doesNotMatch(sugBlock, /for\s*\(\s*const step of/);
  assert.doesNotMatch(sugBlock, /store\.saveCastCue\(/);

  assert.match(batchBlock, /typeof store\.saveCastCuesBatch !== 'function'/);
  assert.match(batchBlock, /await store\.saveCastCuesBatch\(\s*batchMovePlan\.steps,\s*structuredClone\(baseScript\),\s*batchAllowOffstage,/);
  assert.doesNotMatch(batchBlock, /for\s*\(\s*const step of/);
  assert.doesNotMatch(batchBlock, /store\.saveCastCue\(/);
});

test('[LOW #5] CastEditor AnimControlRow buffers ms input as draftMs, avoids empty-to-0 snap, commits on blur/Enter, and reverts on Escape', () => {
  const editor = read('src/components/LeftPane/CastEditor.tsx');
  const animStart = editor.indexOf('function AnimControlRow(');
  const castStart = editor.indexOf('export function CastEditor(');
  assert.ok(animStart > 0 && castStart > animStart);
  const animBlock = editor.slice(animStart, castStart);

  assert.match(animBlock, /const \[draftMs,\s*setDraftMs\] = useState<string>\(\(\) => String\(msValue\)\)/);
  assert.match(animBlock, /useEffect\(\(\) => \{\s*setDraftMs\(String\(msValue\)\);\s*\}, \[msValue, kindValue\]\)/);
  assert.match(animBlock, /value=\{draftMs\}/);
  // Empty string must not immediately snap to 0 via Number('').
  assert.match(animBlock, /if \(!trimmed \|\| !\/\^\\d\+\$\/\.test\(trimmed\)\) return;/);
  assert.doesNotMatch(animBlock, /Number\(e\.target\.value\)/);
  // Commit clamped integer on blur and Enter.
  assert.match(animBlock, /const commitMs = \(raw: string\) =>/);
  assert.match(animBlock, /Math\.max\(CAST_ANIM_MIN_MS,\s*Math\.min\(CAST_ANIM_MAX_MS,\s*Math\.round\(parsed\)\)\)/);
  assert.match(animBlock, /onBlur=\{\(\) => commitMs\(draftMs\)\}/);
  assert.match(animBlock, /if \(e\.key === 'Enter'\) \{\s*e\.preventDefault\(\);\s*commitMs\(draftMs\);/);
  // Revert on Escape without closing the dialog when draft differs.
  assert.match(animBlock, /else if \(e\.key === 'Escape'\) \{[\s\S]*e\.stopPropagation\(\);[\s\S]*setDraftMs\(String\(msValue\)\);/);
});

test('[LOW #6] CastEditor eliminates duplicate offstage-speaker checkboxes across apply, clear, suggestion, and batch modes', () => {
  const editor = read('src/components/LeftPane/CastEditor.tsx');

  // Must not import or render <OffstageWarning> (which carries its own checkbox).
  assert.doesNotMatch(editor, /import \{OffstageWarning\}/);
  assert.doesNotMatch(editor, /<OffstageWarning\b/);

  // CastOffstageList renders warning details only, with zero checkboxes.
  const listStart = editor.indexOf('function CastOffstageList(');
  const animStart = editor.indexOf('function AnimControlRow(');
  assert.ok(listStart > 0 && animStart > listStart);
  const listBlock = editor.slice(listStart, animStart);
  assert.match(listBlock, /data-offstage-warning/);
  assert.doesNotMatch(listBlock, /type="checkbox"/);

  // Each of the 4 mutually exclusive footer branches has exactly one inline checkbox.
  for (const mode of ['suggestion', 'batch', 'apply', 'clear']) {
    assert.match(editor, new RegExp(`data-cast-inline-offstage="${mode}"`));
  }
  const checkboxMatches = editor.match(/type="checkbox"/g) ?? [];
  assert.equal(checkboxMatches.length, 4, 'exactly 4 checkboxes total (1 per mutually exclusive footer mode)');
});

test('[LOW #9] docs/takeDraft.md accurately documents opt-in portability, dual-flag deleted-line drafts, exclusions, and non-transferred consent', () => {
  const doc = read('docs/takeDraft.md');

  // Stale unconditional exclusion claim must be gone.
  assert.doesNotMatch(doc, /下書きは `\.charx` \/ `\.byobu` \/ バックアップに含まれないため/);
  assert.doesNotMatch(doc, /`openProject` でも取り込み時に除去/);

  // Independent default-OFF option for .byobu and shelf production backup ZIP.
  assert.match(doc, /\.byobu/);
  assert.match(doc, /制作バックアップ（ZIP/);
  assert.match(doc, /読み上げ下書きを含める/);
  assert.match(doc, /既定 OFF|既定では/);

  // Deleted-line drafts require BOTH includeLineTrash and includeTakeDraft.
  assert.match(doc, /削除した台詞を含める/);
  assert.match(doc, /includeLineTrash/);
  assert.match(doc, /includeTakeDraft/);
  assert.match(doc, /両方.*ON/);

  // Always excluded paths.
  assert.match(doc, /\.charx/);
  assert.match(doc, /軽量バックアップ/);
  assert.match(doc, /設定画面/);

  // localStorage consent is never transferred across devices.
  assert.match(doc, /localStorage/);
  assert.match(doc, /引き継がれません|転送されません/);
});

test('[LOW #9] docs/castCue.md accurately documents cast cue animations on start and afterCast', () => {
  const doc = read('docs/castCue.md');

  // Fields on both start cues and afterCast.
  assert.match(doc, /line\.enterAnim \/ line\.exitAnim \/ line\.replaceAnim/);
  assert.match(doc, /line\.afterCast\.enterAnim/);
  assert.match(doc, /enterAnim\?: CastAnimSpec/);
  assert.match(doc, /exitAnim\?: CastAnimSpec/);
  assert.match(doc, /replaceAnim\?: ReplaceAnimSpec/);
  assert.match(doc, /out\?: CastAnimSpec/);
  assert.match(doc, /in\?: CastAnimSpec/);

  // All 6 animation kinds.
  for (const kind of ['none', 'fade', 'slide-left', 'slide-right', 'slide-up', 'scale']) {
    assert.match(doc, new RegExp(`'${kind}'|\`${kind}\``), `castCue.md documents kind ${kind}`);
  }

  // Range 0..3000ms and default omission behavior.
  assert.match(doc, /0\.\.3000|0`〜`3000`ms/);
  assert.match(doc, /省略.*既定|undefined/);
  assert.match(doc, /saveCastCuesBatch/);
});

test('[LOW #9] TakeEditor.tsx and ByobuEmpty.tsx UI copy matches default-OFF Take Draft portability', () => {
  const take = read('src/components/LeftPane/TakeEditor.tsx');
  assert.doesNotMatch(take, /\.charx・\.byobu・バックアップには含まれません/);
  assert.match(take, /既定では書き出し・バックアップに含まれません/);
  assert.match(take, /\.byobu.*制作バックアップ（ZIP）/);
  assert.match(take, /\.charx・軽量版/);

  const empty = read('src/components/ByobuEmpty.tsx');
  assert.match(empty, /読み上げ下書きは既定では除外され、「読み上げ下書きを含める」を選んだときだけ収録します/);
  assert.match(empty, /読み上げ下書きは既定では除外され、制作バックアップ（ZIP）で「読み上げ下書きを含める」を選んだときだけ収録されます/);
  assert.match(empty, /削除した台詞の下書きは「削除した台詞を含める」との両方を選んだときだけ収録/);
  assert.match(empty, /端末保存の同意状態も引き継がれません/);
});

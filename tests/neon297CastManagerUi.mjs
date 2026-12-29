import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('CastManager exports expected component signature, header, character list, portrait fallback, and narrator note', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /export const CastManager: React\.FC<\{ onClose: \(\) => void \}>/);
  assert.match(tsx, /<strong>人物管理<\/strong>/);
  assert.match(tsx, /＋ 人物を追加/);
  assert.match(tsx, /<IconButton[\s\S]*?icon="close"/);
  assert.match(tsx, /<AssetImg[\s\S]*?className="cast-thumb-img"/);
  assert.match(tsx, /className="cast-thumb-fallback"/);
  assert.match(tsx, /data-cast-narrator-note/);
  assert.match(tsx, /地の文（narrator）/);
  assert.match(tsx, /舞台外・声のみ/);
  assert.match(tsx, /枠\$\{actorSlot\}（交代）/);
  assert.match(tsx, /表情 \{row\.exprCount\}/);
  assert.match(tsx, /衣装 \{row\.outfitCount\}/);
  assert.match(tsx, /声: \{row\.voice \|\| '未設定'\}/);
});

test('CastManager Escape handler closes panel only when no delete confirm or unsaved form is open', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /window\.addEventListener\('keydown', onKeyDown, true\)/);
  assert.match(tsx, /if \(e\.key !== 'Escape' \|\| e\.isComposing\) return;/);
  assert.match(tsx, /if \(confirmDeleteId !== null\) \{[\s\S]*?setConfirmDeleteId\(null\);/);
  assert.match(tsx, /if \(mode !== 'list'\) \{[\s\S]*?if \(!formDirty\) \{[\s\S]*?cancelForm\(\);/);
  assert.match(tsx, /onClose\(\);/);
});

test('CastManager handles slot-full replacement/offstage choices and free-slot startOnStage toggle', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  // Uses suggestSlot from castManager
  assert.match(tsx, /suggestSlot\(script\?\.cast, script\?\.initialCast\)/);
  // All-5-occupied radio choices
  assert.match(tsx, /slotInfo\.freeSlot === null/);
  assert.match(tsx, /data-cast-slot-full-choices/);
  assert.match(tsx, /既存の誰かと同じ枠（交代要員）/);
  assert.match(tsx, /枠\$\{s\}（\$\{names\}と交代）/);
  assert.match(tsx, /舞台外（声のみ）/);
  assert.match(tsx, /data-cast-choice-replace/);
  assert.match(tsx, /data-cast-choice-offstage/);
  // Free slot / edit mode startOnStage checkbox & effective slot calculation
  assert.match(tsx, /最初から舞台に立たせる/);
  assert.match(tsx, /data-cast-start-on-stage/);
  assert.match(tsx, /fullSlotChoice === 'offstage' \? 0 : fields\.slot/);
  assert.match(tsx, /mode === 'add' && slotInfo\.freeSlot === null\s*\?\s*false\s*:\s*fields\.startOnStage/);
});

test('CastManager provides voice candidate dropdown + free text input with safe ttsClient.listVoices() fallback', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /client\.listVoices\(\)/);
  assert.match(tsx, /catch \{\s*return \[\];\s*\}/);
  assert.match(tsx, /list=\{voiceDatalistId\}/);
  assert.match(tsx, /<datalist id=\{voiceDatalistId\}>/);
  assert.match(tsx, /data-cast-input-voice/);
  assert.match(tsx, /data-cast-voice-select/);
  assert.match(tsx, /data-cast-voice-refresh/);
  assert.match(tsx, /再取得/);
  assert.match(tsx, /候補 \$\{voices\.length\} 件/);
  assert.match(tsx, /手入力可/);
});

test('CastManager supports multi-file drop, file/folder picker, image validation, and guessExpressionFromFileName', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /MAX_IMAGE_BYTES = 128 \* 1024 \* 1024/);
  assert.match(tsx, /'image\/png', 'image\/jpeg', 'image\/webp', 'image\/avif'/);
  assert.match(tsx, /accept="image\/png,image\/jpeg,image\/webp,image\/avif"/);
  assert.match(tsx, /multiple/);
  assert.match(tsx, /webkitdirectory/);
  assert.match(tsx, /onDragOver=/);
  assert.match(tsx, /onDrop=/);
  assert.match(tsx, /guessExpressionFromFileName\(file\.name, actorHint\)/);
  assert.match(tsx, /makeUniqueKey\(guessed, usedKeys\)/);
  assert.match(tsx, /makeUniqueAssetName\(actorPrefix, uniqueKey, file, usedAssets\)/);
  assert.match(tsx, /URL\.createObjectURL\(file\)/);
  assert.match(tsx, /URL\.revokeObjectURL\(/);
});

test('CastManager includes collapsible outfits section with add/remove and outfit image drop', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /OUTFIT_KEYS/);
  assert.match(tsx, /<details[\s\S]*?data-cast-outfits-section/);
  assert.match(tsx, /data-cast-add-outfit/);
  assert.match(tsx, /＋ 衣装を追加/);
  assert.match(tsx, /handleAddOutfitFiles/);
  assert.match(tsx, /衣装を削除/);
});

test('CastManager enforces safe delete guard using db.lineTrash and canDeleteActor with inline confirmation', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /db\.lineTrash[\s\S]*?\.where\('owner'\)[\s\S]*?\.equals\(workId\)[\s\S]*?\.toArray\(\)/);
  assert.match(tsx, /canDeleteActor\(script, id, archivedLines\)/);
  assert.match(tsx, /disabled=\{!row\.delCheck\.ok \|\| deletingId !== null \|\| restoringId !== null\}/);
  assert.match(tsx, /data-cast-delete-reason=\{row\.id\}/);
  assert.match(tsx, /data-cast-delete-confirm=\{row\.id\}/);
  assert.match(tsx, /data-cast-delete-confirm-ok=\{row\.id\}/);
  assert.match(tsx, /store\.deleteCastActor\(id\)/);
});

test('CastManager calls saveCastActor inside try/catch and surfaces inline errors', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /await store\.saveCastActor\(editingId, input, pendingAssets, work\)/);
  assert.match(tsx, /catch \(err\) \{\s*if \(form === openForm\.current\) setFormError\(errorText\(err, '人物を保存できませんでした。'\)\);/);
  assert.match(tsx, /data-cast-form-error/);
  assert.match(tsx, /role="alert"/);
});

test('castManager.css uses Byobu theme tokens, 44px touch targets, focus-visible, and narrow-screen responsive rules', () => {
  const css = read('src/components/RightPane/castManager.css');

  for (const token of [
    '--fuf-bg',
    '--fuf-surface',
    '--fuf-surface2',
    '--fuf-border',
    '--fuf-text',
    '--fuf-prose',
    '--fuf-accent',
  ]) {
    assert.ok(css.includes(`var(${token})`), `castManager.css should use ${token}`);
  }

  assert.match(css, /min-height:\s*44px/);
  assert.match(css, /min-width:\s*44px/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(max-width: 700px\)/);
  assert.match(css, /@media \(max-width: 480px\)/);
  assert.match(css, /font-size:\s*16px/);
});

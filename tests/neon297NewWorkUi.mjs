import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('NewWorkModal.tsx implements accessible themed dialog with required title & first line', () => {
  const src = read('src/components/NewWorkModal.tsx');

  assert.match(src, /export const NewWorkModal:\s*React\.FC<\{\s*onClose:\s*\(\)\s*=>\s*void\s*\}>/);
  assert.match(src, /role="dialog"/);
  assert.match(src, /aria-modal="true"/);
  assert.match(src, /e\.key === 'Escape'/);
  assert.match(src, /新しい作品をつくる/);

  // Theme CSS variables & 44px mobile/Redmi Pad touch targets
  assert.match(src, /var\(--fuf-surface\)/);
  assert.match(src, /var\(--fuf-border\)/);
  assert.match(src, /var\(--fuf-text\)/);
  assert.match(src, /var\(--fuf-accent\)/);
  assert.match(src, /minHeight:\s*44/);

  // Required inputs & placeholders
  assert.match(src, /作品タイトル/);
  assert.match(src, /placeholder="例：朝の時計塔"/);
  assert.match(src, /最初の1行（本文）/);
  assert.match(src, /placeholder="例：時計塔の針が、六時の一分前で止まっていた。"/);

  // Footer buttons & disabled guard
  assert.match(src, /キャンセル/);
  assert.match(src, /作品を作成して開く/);
  assert.match(src, /const canSubmit = !busy && title\.trim\(\)\.length > 0 && firstLineText\.trim\(\)\.length > 0;/);
  assert.match(src, /disabled=\{!canSubmit\}/);
});

test('NewWorkModal.tsx supports narration-only toggle (default ON) and character setup', () => {
  const src = read('src/components/NewWorkModal.tsx');

  assert.match(src, /const \[hasCharacter,\s*setHasCharacter\] = useState\(true\);/);
  assert.match(src, /data-new-work-has-character/);
  assert.match(src, /最初の人物を登録する/);
  assert.match(src, /placeholder="例：ヤンタリ"/);
  assert.match(src, /let character:\s*NewWorkInput\['character'\] = null;/);
  assert.match(src, /if \(hasCharacter && trimmedCharName\)/);
});

test('NewWorkModal.tsx fetches ttsClient.listVoices() safely and provides dropdown + free input', () => {
  const src = read('src/components/NewWorkModal.tsx');

  assert.match(src, /import \{ ttsClient \} from '\.\.\/core\/ttsClient';/);
  assert.match(src, /ttsClient\.listVoices\(\)/);
  assert.match(src, /\.catch\(\(\) => \{\s*if \(!alive\) return;\s*setVoices\(\[\]\);\s*\}\)/);
  assert.match(src, /<select[\s\S]*data-new-work-voice-select/);
  assert.match(src, /<input[\s\S]*data-new-work-voice-input/);
  assert.match(src, /voices\.map\(\(v\) => \(/);
});

test('NewWorkModal.tsx handles bg image & multiple sprites with guessExpressionFromFileName and URL cleanup', () => {
  const src = read('src/components/NewWorkModal.tsx');

  assert.match(src, /import \{[^}]*\bguessExpressionFromFileName\b[^}]*\} from '\.\.\/core\/castManager';/);
  assert.match(src, /accept="image\/png,image\/jpeg,image\/webp,image\/avif"/);
  assert.match(src, /data-new-work-bg-drop/);
  assert.match(src, /data-new-work-bg-remove/);
  assert.match(src, /data-new-work-sprite-drop/);
  assert.match(src, /multiple/);
  assert.match(src, /guessExpressionFromFileName\(fileName,\s*actorHint\)/);
  assert.match(src, /isSingleFirst && GENERIC_EXPRESSION_NAMES\.has\(guessed\.toLowerCase\(\)\)/);
  assert.match(src, /guessed = 'normal';/);
  assert.match(src, /data-new-work-expr-input/);
  assert.match(src, /URL\.createObjectURL/);
  assert.match(src, /URL\.revokeObjectURL/);
});

test('NewWorkModal.tsx builds NewWorkInput + PendingImageAsset[], calls createNewWork, and handles errors', () => {
  const src = read('src/components/NewWorkModal.tsx');
  const core = read('src/core/newWork.ts');

  // Contract alignment with NewWorkInput in src/core/newWork.ts
  assert.match(core, /export type NewWorkInput = \{/);
  assert.match(src, /import type \{ NewWorkInput \} from '\.\.\/core\/newWork';/);
  assert.match(src, /const createNewWork = useViewerStore\(\(s\) => s\.createNewWork\);/);
  assert.match(src, /const input:\s*NewWorkInput = \{[\s\S]*title:\s*trimmedTitle,[\s\S]*firstLineText:\s*trimmedLine,[\s\S]*bgAsset:\s*bgAssetName,[\s\S]*character,[\s\S]*\};/);
  assert.match(src, /await createNewWork\(input,\s*assets\);/);
  assert.match(src, /onClose\(\);/);
  assert.match(src, /role="alert"/);
  assert.match(src, /作品の作成に失敗しました。/);
});

test('ByobuEmpty.tsx wires ＋ 新しい作品 button with NewWorkFeature preload and lazy mount', () => {
  const src = read('src/components/ByobuEmpty.tsx');

  assert.match(src, /import \{loadProjectModule,\s*NewWorkFeature\} from '\.\/lazyFeatures';/);
  assert.doesNotMatch(src, /from '\.\/NewWorkModal'/);
  assert.match(src, /const \[newWorkOpen,\s*setNewWorkOpen\] = useState\(false\);/);
  assert.match(src, /const locked = busy \|\| !!target \|\| !!opened \|\| newWorkOpen;/);
  assert.match(src, /data-new-work-btn/);
  assert.match(src, /＋ 新しい作品/);
  assert.match(src, /onMouseEnter=\{\(\) => NewWorkFeature\.preload\(\)\}/);
  assert.match(src, /onFocus=\{\(\) => NewWorkFeature\.preload\(\)\}/);
  assert.match(src, /<NewWorkFeature\.Component[\s\S]*onClose=\{\(\) => setNewWorkOpen\(false\)\}/);
  assert.match(src, /featureName="new-work"/);
  assert.match(src, /onDismiss=\{\(\) => setNewWorkOpen\(false\)\}/);
});

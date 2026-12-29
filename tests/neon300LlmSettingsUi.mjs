import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('LlmSettingsModal exports component + default, implements accessible 3-tab dialog and Escape close', () => {
  const src = read('src/components/LlmSettingsModal.tsx');

  assert.match(src, /export const LlmSettingsModal:\s*React\.FC<\{\s*onClose:\s*\(\)\s*=>\s*void\s*\}>/);
  assert.match(src, /export default LlmSettingsModal;/);
  assert.match(src, /import '\.\/llmSettings\.css';/);

  // One of the floating windows; not closed while the vault is being encrypted
  assert.match(src, /<FloatingPane\s+title="LLM・プロンプト・フォント設定"\s+ariaLabel=/);
  assert.match(src, /if \(!vaultBusy\) onClose\(\);/);
  assert.match(src, /onClose=\{close\}\s+onEscape=\{escape\}/);

  // 3 tabs
  assert.match(src, /role="tablist"/);
  assert.match(src, /data-llm-tab="connection"[\s\S]*?接続・APIキー/);
  assert.match(src, /data-llm-tab="prompts"[\s\S]*?プロンプト構成/);
  assert.match(src, /data-llm-tab="typography"[\s\S]*?表示・フォント/);

  // Store bindings
  assert.match(src, /useViewerStore\(\(s\) => s\.llmConfig\)/);
  assert.match(src, /useViewerStore\(\(s\) => s\.updateLlmConfig\)/);
  assert.match(src, /useViewerStore\(\(s\) => s\.typography\)/);
  assert.match(src, /useViewerStore\(\(s\) => s\.updateTypography\)/);
});

test('Tab 1: Connection presets, fields, delete guard, and user-triggered connection test + model picker', () => {
  const src = read('src/components/LlmSettingsModal.tsx');

  // Preset quick-add & CRUD
  assert.match(src, /makePresetTemplate\(kind\)/);
  assert.match(src, /data-llm-preset-select/);
  assert.match(src, /＋ Ollama Cloud/);
  assert.match(src, /＋ ローカル Ollama/);
  assert.match(src, /＋ LM Studio/);
  assert.match(src, /＋ OpenAI互換/);
  assert.match(src, /data-llm-preset-duplicate[\s\S]*?複製/);
  assert.match(src, /data-llm-preset-delete[\s\S]*?disabled=\{llmConfig\.presets\.length <= 1\}[\s\S]*?削除/);
  assert.match(src, /deleteSecret\(activePreset\.id\)/);

  // Preset fields
  assert.match(src, /プリセット名[\s\S]*?data-llm-field="name"/);
  assert.match(src, /エンドポイント URL[\s\S]*?data-llm-field="baseUrl"/);
  assert.match(src, /モデル名[\s\S]*?data-llm-field="model"/);
  assert.match(src, /Temperature[\s\S]*?min=\{0\}[\s\S]*?max=\{2\}[\s\S]*?data-llm-field="temperature"/);
  assert.match(src, /最大トークン数[\s\S]*?data-llm-field="maxTokens"[\s\S]*?min=\{64\}[\s\S]*?max=\{32768\}/);
  assert.match(src, /data-llm-field="stream"[\s\S]*?ストリーミング応答/);

  // Connection test & returned models quick-pick
  assert.match(src, /import \{ testLlmConnection \} from '\.\.\/core\/llmClient';/);
  assert.match(src, /await testLlmConnection\(\{\s*baseUrl:\s*(?:activePreset\.baseUrl|testedBaseUrl),\s*model:\s*activePreset\.model,\s*apiKey:\s*getSecret\((?:activePreset\.id|testedPresetId)(?:,\s*normalizeOrigin\([^)]+\))?\)/);
  assert.match(src, /data-llm-test-btn/);
  assert.match(src, /接続テスト/);
  assert.match(src, /data-llm-test-result/);
  assert.match(src, /testResult && testResult\.models\.length > 0/);
  assert.match(src, /data-llm-models-select/);
});

test('Tab 1: Vault security controls cover session-only, AES-GCM encrypt, unlock, lock, and confirmed destroy', () => {
  const src = read('src/components/LlmSettingsModal.tsx');

  // Vault imports
  assert.match(src, /destroyEncryptedVault/);
  assert.match(src, /getSecret/);
  assert.match(src, /hasEncryptedVault/);
  assert.match(src, /isVaultUnlocked/);
  assert.match(src, /lockVault/);
  assert.match(src, /saveEncryptedVault/);
  assert.match(src, /setSessionSecret/);
  assert.match(src, /unlockEncryptedVault/);

  // Section marker & explicit security notice
  assert.match(src, /data-vault-section/);
  assert.match(
    src,
    /APIキーは端末内の専用領域のみで扱い、\.byobu・制作バックアップ・\.charx には一切含まれません。/,
  );

  // API key password input + show/hide toggle + session memory save
  assert.match(src, /type=\{showApiKey \? 'text' : 'password'\}/);
  assert.match(src, /data-vault-apikey-input/);
  assert.match(src, /data-vault-toggle-key/);
  assert.match(src, /setSessionSecret\(activePreset\.id,\s*nextValue(?:,\s*normalizeOrigin\(activePreset\.baseUrl\))?\)/);

  // All 3 status badges
  assert.match(src, /data-vault-status/);
  assert.match(src, /セッション限定（タブを閉じると消去）/);
  assert.match(src, /暗号化保存済み（ロック解除中）/);
  assert.match(src, /暗号化保存済み（ロック中）/);

  // Locked state: passphrase + unlock
  assert.match(src, /const isLocked = encrypted && !unlocked;/);
  assert.match(src, /data-vault-unlock-passphrase/);
  assert.match(src, /data-vault-unlock-btn[\s\S]*?ロック解除/);
  assert.match(src, /await unlockEncryptedVault\(passphrase\)/);

  // Unlocked state: encrypt save, lock, and confirmed destroy
  assert.match(src, /data-vault-save-passphrase/);
  assert.match(src, /data-vault-save-btn[\s\S]*?パスフレーズで暗号化保存/);
  assert.match(src, /await saveEncryptedVault\(passphrase\)/);
  assert.match(src, /data-vault-lock-btn[\s\S]*?ロック/);
  assert.match(src, /lockVault\(\);/);
  assert.match(src, /data-vault-destroy-btn[\s\S]*?暗号化データを完全消去/);
  assert.match(src, /window\.confirm\([\s\S]*?destroyEncryptedVault\(\);/);
});

test('Tab 2: Prompt structure supports stageTagGuide, systemPrompt, custom prompt slots CRUD/reorder, and PHI', () => {
  const src = read('src/components/LlmSettingsModal.tsx');

  // Stage tag guide & system prompt
  assert.match(src, /data-llm-stage-tag-guide/);
  assert.match(src, /checked=\{llmConfig\.stageTagGuide\}/);
  assert.match(src, /舞台の登場人物・表情ガイドを自動付与する/);
  assert.match(src, /システムプロンプト[\s\S]*?data-llm-system-prompt/);
  assert.match(src, /value=\{activePreset\.systemPrompt\}/);

  // Custom prompt slots
  assert.match(src, /間に挟めるプロンプト枠/);
  assert.match(src, /data-llm-add-slot[\s\S]*?＋ 枠を追加/);
  assert.match(src, /data-llm-prompt-slot=\{slot\.id\}/);
  assert.match(src, /data-llm-slot-label/);
  assert.match(src, /data-llm-slot-enabled/);
  assert.match(src, /data-llm-slot-role/);
  assert.match(src, /<option value="system">system<\/option>/);
  assert.match(src, /<option value="user">user<\/option>/);
  assert.match(src, /<option value="assistant">assistant<\/option>/);
  assert.match(src, /data-llm-slot-position/);
  assert.match(src, /<option value="after_system">システム直後<\/option>/);
  assert.match(src, /<option value="before_history">履歴直前<\/option>/);
  assert.match(src, /data-llm-slot-up[\s\S]*?↑/);
  assert.match(src, /data-llm-slot-down[\s\S]*?↓/);
  assert.match(src, /data-llm-slot-delete[\s\S]*?削除/);
  assert.match(src, /data-llm-slot-content/);

  // PHI
  assert.match(src, /PHI（Post-History Instructions）/);
  assert.match(src, /会話履歴の末尾・ユーザー発言の直後に差し込まれる指示枠です。/);
  assert.match(src, /data-llm-phi-prompt/);
  assert.match(src, /value=\{activePreset\.phiPrompt\}/);
});

test('Tab 3: Typography controls include FONT_PRESETS, custom font, size/line-height sliders, live preview, and reset', () => {
  const src = read('src/components/LlmSettingsModal.tsx');

  assert.match(src, /FONT_PRESETS\.map/);
  assert.match(src, /data-typo-font-presets/);
  assert.match(src, /data-typo-font-custom/);
  assert.match(src, /min=\{12\}[\s\S]*?max=\{24\}[\s\S]*?data-typo-font-size/);
  assert.match(src, /data-typo-font-size-readout[\s\S]*?\{typography\.fontSize\}px/);
  assert.match(src, /min=\{1\.2\}[\s\S]*?max=\{2\.4\}[\s\S]*?step=\{0\.05\}[\s\S]*?data-typo-line-height/);
  assert.match(src, /data-typo-line-height-readout[\s\S]*?\{typography\.lineHeight\.toFixed\(2\)\}/);
  assert.match(src, /data-typo-preview/);
  assert.match(src, /fontFamily:\s*typography\.fontFamily \|\| undefined/);
  assert.match(src, /fontSize:\s*`\$\{typography\.fontSize\}px`/);
  assert.match(src, /lineHeight:\s*typography\.lineHeight/);
  assert.match(src, /時計塔の針が、六時の一分前で止まっていた。/);
  assert.match(src, /data-typo-reset[\s\S]*?updateTypography\(\{ \.\.\.DEFAULT_TYPOGRAPHY \}\)[\s\S]*?既定に戻す/);
});

test('llmSettings.css uses Byobu --fuf-* tokens, 44px touch targets, focus-visible, and narrow-screen rules', () => {
  const css = read('src/components/llmSettings.css');

  assert.match(css, /var\(--fuf-bg\)/);
  assert.match(css, /var\(--fuf-surface\)/);
  assert.match(css, /var\(--fuf-surface2\)/);
  assert.match(css, /var\(--fuf-border\)/);
  assert.match(css, /var\(--fuf-text\)/);
  assert.match(css, /var\(--fuf-accent\)/);
  assert.match(css, /var\(--fuf-prose\)/);
  assert.match(css, /min-height:\s*44px;/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /@media \(max-width: 640px\)/);
});

test('SettingsModal.tsx exposes LLM & Typography settings entry button wired to openLlmSettings()', () => {
  const src = read('src/components/SettingsModal.tsx');

  assert.match(src, /data-open-llm-settings/);
  assert.match(src, /onClick=\{\(\) => useViewerStore\.getState\(\)\.openLlmSettings\(\)\}/);
  assert.match(src, /minHeight:\s*44/);
  assert.match(src, /LLMチャット・プロンプト・フォント設定を開く/);
});

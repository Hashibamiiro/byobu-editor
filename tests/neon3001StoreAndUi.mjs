import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ensureLineIds, scriptEditIssue } from '../src/core/scriptEdit.ts';
import { nativeIssue, nativeVars } from '../src/core/native.ts';
import { stripOuterDialogueBrackets } from '../src/core/chatStageParser.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Phase 3.0.1 P1: importChatReplyToScript passes script object to ensureLineIds, strips double brackets, validates cast/expressions/scriptEditIssue/nativeIssue', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.doesNotMatch(store, /ensureLineIds\(nextScript\.lines\)/);
  assert.match(store, /const\s+normalizedScript\s*=\s*ensureLineIds\(nextScript\)/);
  assert.match(store, /assertStructureReady\('本編台本へ取り込み'\)/);
  assert.match(store, /stripOuterDialogueBrackets\((?:item\.text|rxText)\)/);
  assert.match(store, /const\s+editIssue\s*=\s*scriptEditIssue\(normalizedScript\)/);
  assert.match(store, /const\s+natIssue\s*=\s*nativeIssue\(normalizedScript\)/);

  // Executable verification of the exact normalization pipeline on a single-actor narrator-less script
  const baseScript = {
    version: 1,
    cast: {
      rubi: { name: 'ロッビア', slot: 1, voice: 'v_rubi', expressions: { normal: 'rubi_normal.png', happy: 'rubi_happy.png' } },
    },
    lines: [{ speaker: 'rubi', text: '最初の台詞' }],
  };
  const nextScript = structuredClone(baseScript);
  // Adding narrator + dialogue with brackets + valid/invalid expressions
  nextScript.cast.narrator = { name: '地の文', slot: 0, voice: '' };
  nextScript.lines.push({ lineId: 'l-new-1', speaker: 'narrator', text: '静かな朝だった。' });
  nextScript.lines.push({ lineId: 'l-new-2', speaker: 'rubi', text: stripOuterDialogueBrackets('「おはよう！」'), expression: 'happy' });
  const normalized = ensureLineIds(nextScript);
  assert.equal(normalized.lines.length, 3);
  assert.ok(normalized.lines[0].lineId, 'legacy line gets stable lineId');
  assert.equal(normalized.lines[2].text, 'おはよう！', 'outer brackets stripped to avoid double brackets');
  assert.equal(scriptEditIssue(normalized), null);
  assert.equal(nativeIssue(normalized), null);
  assert.ok(nativeVars(normalized), 'nativeVars stays valid');
});

test('Phase 3.0.1 P1: ChatStream surfaces importChatReplyToScript errors and no longer calls ttsClient.openAudio on CastStory unmount', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /importChatReplyToScript\(msg\.data, \{ messageId: msg\.id \}\)\.catch\(/);
  assert.doesNotMatch(chat, /ttsClient\.openAudio\(''\)/);
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /void\s+ttsClient\.openAudio\(id\)/);
  assert.match(store, /void\s+ttsClient\.openAudio\(''\)/);
});

test('Phase 3.0.1 P1: store concurrency guards (activeChatSeq, sync chatGenerating, DB transaction existence checks, deleteAll clears LLM/typography)', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /let\s+activeChatSeq\s*=\s*0/);
  assert.match(store, /const\s+seq\s*=\s*\+\+activeChatSeq/);
  assert.match(store, /if\s*\(!freshSession\s*\|\|\s*freshSession\.cartridgeId\s*!==\s*cart\.id\)\s*return;/);
  assert.match(store, /if\s*\(seq\s*!==\s*activeChatSeq\)\s*return;[\s\S]*?setState\(\{\s*chatGenerating:\s*false/);
  assert.match(store, /clearLlmConfig\(\)/);
  assert.match(store, /clearTypographyPrefs\(\)/);
  assert.match(store, /function\s+isLegacyFufSession\s*\([\s\S]*?return\s+hasLegacyFufState\(session\);/);
  const compat = read('src/adapters/fuf/compat.ts');
  assert.match(compat, /if\s*\(!session\s*\|\|\s*session\.kind\s*===\s*'chat'\)\s*return\s+false;/);
  assert.match(compat, /return\s+hasExplicitFufVars\(session\.scriptstate\);/);
  assert.doesNotMatch(store, /if\s*\(session\.kind\s*===\s*'risu'\)\s*return\s+true;/);
});

test('Phase 3.0.1 P2: ChatComposer preserves draft on rejected send, blocks Escape leak, and LlmSettingsModal fixes z-index/tabs/origin-change/stale-test/locked-input', () => {
  const composer = read('src/components/LeftPane/ChatComposer.tsx');
  assert.match(composer, /void sendChatMessage\(text\);/);
  assert.match(read('src/store/useViewerStore.ts'), /if \(!userPersisted\) returnDraft\(\);/);
  assert.match(composer, /e\.stopImmediatePropagation\(\)/);
  assert.match(composer, /addEventListener\('pointerdown',\s*onPointerDown\)/);

  const modal = read('src/components/LlmSettingsModal.tsx');
  assert.match(modal, /testConnReqRef/);
  assert.match(modal, /normalizeOrigin\(activePreset\.baseUrl\)/);
  assert.match(modal, /disabled=\{isLocked\}/);
  assert.match(modal, /data-vault-dirty-notice/);
  assert.match(modal, /e\.key\s*===\s*'ArrowRight'/);

  const modalCss = read('src/components/llmSettings.css');
  assert.match(modalCss, /\.llm-settings-tabs[\s\S]*flex:\s*0\s+0\s+auto/);

  const composerCss = read('src/components/LeftPane/chatComposer.css');
  assert.match(composerCss, /\.byobu-chat-menu-btn[\s\S]*min-width:\s*44px[\s\S]*min-height:\s*44px/);
});

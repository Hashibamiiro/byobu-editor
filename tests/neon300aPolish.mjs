import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Phase 3.0a: nativeStage is preserved when reloading or editing cast with an LLM chat session (empty scriptstate)', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /function\s+isLegacyFufSession\s*\(/);
  assert.match(store, /const\s+legacySession\s*=\s*isLegacyFufSession\(activeSession\)/);
  assert.match(store, /nativeStage:\s*legacySession\s*\|\|\s*issue\s*\?\s*null\s*:\s*nativeVars\(script\)/);
  // No remaining unconditional `state.activeSession ? null :` wipes
  assert.doesNotMatch(store, /nativeStage:\s*state\.activeSession\s*\?\s*null\s*:/);
});

test('Phase 3.0a: autoSpeakParsedLines plays all voiced lines sequentially via bindTurn onLineEnd + prefetchBatch', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /function\s+stopAutoSpeakSequence\s*\(/);
  const voice = read('src/store/chatVoice.ts');
  assert.match(store, /playChatLines\(key, voiced, \{ may \}\)/);
  assert.match(voice, /onLineEnd: next/);
  // Speaks first line before prefetching remaining so first-line latency is minimal
  assert.ok(voice.indexOf('play(0)') < voice.indexOf('prefetchBatch('), 'the first line starts before prefetchBatch');
});

test('Phase 3.0a: swipe controls read msg.activeSwipe, use ←/→ labels, and → at last swipe triggers regenerateChatMessage', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /typeof\s+msg\.activeSwipe\s*===\s*'number'/);
  assert.match(chat, />\s*←\s*<\/button>/);
  assert.match(chat, />\s*→\s*<\/button>/);
  assert.match(chat, /isLastSwipe\s*\?\s*void\s+regenerateChatMessage\(idx\)\s*:\s*void\s+swipeChatMessage\(idx,\s*1\)/);
  assert.doesNotMatch(chat, /disabled=\{chatGenerating\s*\|\|\s*swipeIdx\s*>=\s*swipes\.length\s*-\s*1\}/);
});

test('Phase 3.0a: frosted-glass ChatComposer input and LlmSettingsModal close button & scrollbars use theme tokens', () => {
  const composerCss = read('src/components/LeftPane/chatComposer.css');
  assert.match(composerCss, /\.byobu-chat-input[\s\S]*scrollbar-color:\s*var\(--fuf-accent\)\s+var\(--fuf-bg\)/);
  assert.match(composerCss, /\.byobu-chat-input::-webkit-scrollbar-thumb[\s\S]*background:\s*var\(--fuf-accent\)/);

  const modalCss = read('src/components/llmSettings.css');
  assert.match(modalCss, /\.llm-settings-window[\s\S]*scrollbar-color:\s*var\(--fuf-accent\)\s+var\(--fuf-bg\)/);
  assert.match(modalCss, /\.llm-settings-window\s*\*::-webkit-scrollbar-thumb[\s\S]*background:\s*var\(--fuf-accent\)/);
});

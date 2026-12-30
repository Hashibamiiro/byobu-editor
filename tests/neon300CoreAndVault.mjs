import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

import {
  LLM_VAULT_STORAGE_KEY,
  clearMemorySecrets,
  deleteSecret,
  destroyEncryptedVault,
  getSecret,
  getVaultMode,
  hasEncryptedVault,
  initVaultState,
  isVaultUnlocked,
  listSecretPresetIds,
  lockVault,
  saveEncryptedVault,
  setSessionSecret,
  unlockEncryptedVault,
} from '../src/core/secretVault.ts';

import {
  LLM_CONFIG_STORAGE_KEY,
  TYPOGRAPHY_STORAGE_KEY,
  buildCastStageGuide,
  buildOpenAiMessages,
  defaultLlmConfig,
  loadLlmConfig,
  loadTypography,
  saveLlmConfig,
  saveTypography,
} from '../src/core/llmConfig.ts';

const {
  extractSseDelta,
  normalizeChatEndpoint,
  normalizeModelsEndpoint,
  sendChatCompletion,
} = await import('../src/core/llmClient.ts');

import { parseChatReply } from '../src/core/chatStageParser.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

function createMockStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

// ---------------------------------------------------------------------------
// 1. secretVault.ts
// ---------------------------------------------------------------------------
test('secretVault: session-only mode stores keys strictly in memory', () => {
  const storage = createMockStorage();
  destroyEncryptedVault(storage);

  assert.equal(getVaultMode(storage), 'session');
  assert.equal(hasEncryptedVault(storage), false);
  assert.equal(isVaultUnlocked(storage), true);

  setSessionSecret('preset-a', '  sk-test-123  ');
  assert.equal(getSecret('preset-a'), 'sk-test-123');
  assert.deepEqual(listSecretPresetIds(), ['preset-a']);
  assert.equal(storage.getItem(LLM_VAULT_STORAGE_KEY), null);

  deleteSecret('preset-a');
  assert.equal(getSecret('preset-a'), '');
  clearMemorySecrets();
});

test('secretVault: AES-GCM encrypt, lock, wrong passphrase rejection, unlock roundtrip, and destroy', async () => {
  const storage = createMockStorage();
  destroyEncryptedVault(storage);

  setSessionSecret('ollama-cloud', 'sk-secret-alpha');
  setSessionSecret('openai-main', 'sk-secret-beta');

  await assert.rejects(() => saveEncryptedVault('123', storage), /4文字以上/);
  await saveEncryptedVault('correct-horse-battery', storage);

  assert.equal(hasEncryptedVault(storage), true);
  assert.equal(getVaultMode(storage), 'encrypted');
  assert.equal(isVaultUnlocked(storage), true);

  // Raw ciphertext in storage must not leak plaintext API keys
  const rawBlob = storage.getItem(LLM_VAULT_STORAGE_KEY);
  assert.ok(rawBlob);
  assert.doesNotMatch(rawBlob, /sk-secret-alpha|sk-secret-beta/);

  // Lock clears memory secrets and marks vault locked
  lockVault();
  assert.equal(isVaultUnlocked(storage), false);
  assert.equal(getSecret('ollama-cloud'), '');
  assert.deepEqual(listSecretPresetIds(), []);

  // initVaultState keeps vault locked when encrypted blob exists and memory is empty
  initVaultState(storage);
  assert.equal(isVaultUnlocked(storage), false);

  // Wrong passphrase is rejected
  await assert.rejects(
    () => unlockEncryptedVault('wrong-passphrase', storage),
    /パスフレーズが正しくありません/,
  );
  assert.equal(isVaultUnlocked(storage), false);
  assert.equal(getSecret('ollama-cloud'), '');

  // Correct passphrase decrypts and restores all keys
  const count = await unlockEncryptedVault('correct-horse-battery', storage);
  assert.equal(count, 2);
  assert.equal(isVaultUnlocked(storage), true);
  assert.equal(getSecret('ollama-cloud'), 'sk-secret-alpha');
  assert.equal(getSecret('openai-main'), 'sk-secret-beta');

  // Destroy wipes both memory and encrypted localStorage entry
  destroyEncryptedVault(storage);
  assert.equal(hasEncryptedVault(storage), false);
  assert.equal(getVaultMode(storage), 'session');
  assert.equal(isVaultUnlocked(storage), true);
  assert.equal(getSecret('ollama-cloud'), '');
  assert.equal(storage.getItem(LLM_VAULT_STORAGE_KEY), null);
});

// ---------------------------------------------------------------------------
// 2. llmConfig.ts
// ---------------------------------------------------------------------------
test('llmConfig: buildOpenAiMessages preserves strict slot order and skips disabled slots', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', voice: 'nar' },
      robbia: { name: 'ロッビア', voice: 'v_rob', expressions: { normal: 'a.png', happy: 'b.png' } },
      purpura: { name: 'プルプラ', voice: 'v_pur', expressions: { normal: 'c.png' } },
    },
  };

  const preset = {
    id: 'p1',
    name: 'Test Preset',
    baseUrl: 'https://ollama.com/v1',
    model: 'qwen3:32b',
    temperature: 0.7,
    maxTokens: 512,
    stream: true,
    systemPrompt: 'BASE_SYSTEM',
    customPrompts: [
      { id: 's1', label: 'A', role: 'system', content: 'AFTER_SYS_1', enabled: true, position: 'after_system' },
      { id: 's2', label: 'B', role: 'user', content: 'DISABLED_SLOT', enabled: false, position: 'after_system' },
      { id: 's3', label: 'C', role: 'assistant', content: 'BEFORE_HIST_1', enabled: true, position: 'before_history' },
      { id: 's4', label: 'D', role: 'system', content: '   ', enabled: true, position: 'before_history' },
    ],
    phiPrompt: 'PHI_FINAL_RULE',
  };

  const msgs = buildOpenAiMessages({
    preset,
    script,
    stageTagGuide: true,
    history: [
      { role: 'user', content: 'HIST_USER_1' },
      { role: 'assistant', content: 'HIST_ASST_1' },
    ],
    userInput: 'CURRENT_USER_INPUT',
  });

  assert.equal(msgs.length, 7);
  assert.equal(msgs[0].role, 'system');
  assert.match(msgs[0].content, /^BASE_SYSTEM/);
  assert.match(msgs[0].content, /ロッビア（表情: normal, happy）/);
  assert.match(msgs[0].content, /プルプラ（表情: normal）/);
  assert.deepEqual(msgs[1], { role: 'system', content: 'AFTER_SYS_1' });
  assert.deepEqual(msgs[2], { role: 'assistant', content: 'BEFORE_HIST_1' });
  assert.deepEqual(msgs[3], { role: 'user', content: 'HIST_USER_1' });
  assert.deepEqual(msgs[4], { role: 'assistant', content: 'HIST_ASST_1' });
  assert.deepEqual(msgs[5], { role: 'user', content: 'CURRENT_USER_INPUT' });
  assert.deepEqual(msgs[6], { role: 'system', content: 'PHI_FINAL_RULE' });

  // Disabled slot must never appear
  assert.ok(msgs.every((m) => !m.content.includes('DISABLED_SLOT')));

  // Cast stage guide helper sanity
  assert.match(buildCastStageGuide(script), /【舞台の登場人物】/);
});

test('llmConfig: saveLlmConfig strips any stray API key fields and typography clamps values', () => {
  const storage = createMockStorage();
  const cfg = defaultLlmConfig();
  const tainted = {
    ...cfg,
    presets: [
      {
        ...cfg.presets[0],
        apiKey: 'sk-MUST-NOT-BE-STORED',
        secret: 'sk-ALSO-FORBIDDEN',
      },
    ],
  };

  saveLlmConfig(tainted, storage);
  const raw = storage.getItem(LLM_CONFIG_STORAGE_KEY);
  assert.ok(raw);
  assert.doesNotMatch(raw, /sk-MUST-NOT-BE-STORED|sk-ALSO-FORBIDDEN|apiKey/);

  const loaded = loadLlmConfig(storage);
  assert.equal(loaded.presets.length, 1);
  assert.equal(loaded.autoSpeak, false);
  assert.equal('apiKey' in loaded.presets[0], false);

  saveTypography({ fontFamily: 'serif', fontSize: 99, lineHeight: 0.5 }, storage);
  const typo = loadTypography(storage);
  assert.equal(typo.fontFamily, 'serif');
  assert.equal(typo.fontSize, 24);
  assert.equal(typo.lineHeight, 1.2);
  assert.ok(storage.getItem(TYPOGRAPHY_STORAGE_KEY));
});

// ---------------------------------------------------------------------------
// 3. llmClient.ts
// ---------------------------------------------------------------------------
test('llmClient: normalizeChatEndpoint, normalizeModelsEndpoint, and extractSseDelta', () => {
  assert.equal(normalizeChatEndpoint('https://ollama.com/v1/'), 'https://ollama.com/v1/chat/completions');
  assert.equal(normalizeChatEndpoint('http://127.0.0.1:11434/v1/chat/completions'), 'http://127.0.0.1:11434/v1/chat/completions');
  assert.throws(() => normalizeChatEndpoint('   '), /接続先URL/);

  assert.equal(normalizeModelsEndpoint('https://api.openai.com/v1/'), 'https://api.openai.com/v1/models');
  assert.equal(normalizeModelsEndpoint('http://127.0.0.1:1234/v1/chat/completions'), 'http://127.0.0.1:1234/v1/models');

  assert.deepEqual(extractSseDelta('data: {"choices":[{"delta":{"content":"こん"}}]}'), { content: 'こん' });
  assert.deepEqual(extractSseDelta('data: [DONE]'), { done: true });
  assert.deepEqual(extractSseDelta('event: ping'), {});
  assert.deepEqual(extractSseDelta('data: {broken'), {});
});

test('llmClient: sendChatCompletion supports streaming SSE and non-streaming JSON responses', async () => {
  const basePreset = defaultLlmConfig().presets[0];

  // Streaming SSE mock
  const sseChunks = [
    'data: {"choices":[{"delta":{"content":"ロッビア「"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"おはよう！」"}}]}\n\n',
    'data: [DONE]\n\n',
  ];
  const enc = new TextEncoder();
  const streamBody = new ReadableStream({
    start(controller) {
      for (const ch of sseChunks) controller.enqueue(enc.encode(ch));
      controller.close();
    },
  });

  const seenTokens = [];
  const streamRes = await sendChatCompletion({
    preset: { ...basePreset, baseUrl: 'https://ollama.com/v1', stream: true },
    apiKey: 'sk-live',
    messages: [{ role: 'user', content: 'hi' }],
    onToken: (acc, delta) => seenTokens.push({ acc, delta }),
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://ollama.com/v1/chat/completions');
      assert.equal(init.headers.Authorization, 'Bearer sk-live');
      return new Response(streamBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });
  assert.equal(streamRes.text, 'ロッビア「おはよう！」');
  assert.equal(seenTokens.length, 2);
  assert.equal(seenTokens[1].acc, 'ロッビア「おはよう！」');

  // Non-streaming JSON mock
  const jsonRes = await sendChatCompletion({
    preset: { ...basePreset, stream: false },
    apiKey: '',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: '  静かな朝だった。  ' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(jsonRes.text, '静かな朝だった。');
});

test('llmClient: formats 401, 404, and network errors with clear Japanese messages', async () => {
  const basePreset = { ...defaultLlmConfig().presets[0], baseUrl: 'https://ollama.com/v1' };

  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: basePreset,
        apiKey: 'bad',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () => new Response('Unauthorized', { status: 401 }),
      }),
    /認証エラー（HTTP 401）/,
  );

  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: basePreset,
        apiKey: '',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () => new Response('Not Found', { status: 404 }),
      }),
    /接続先またはモデルが見つかりません（HTTP 404）/,
  );

  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: { ...basePreset, baseUrl: 'http://127.0.0.1:11434/v1' },
        apiKey: '',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        },
      }),
    /「127\.0\.0\.1:11434」が応答しません/,
  );

  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: { ...basePreset, baseUrl: 'https://ollama.com/v1' },
        apiKey: '',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () => {
          throw new TypeError('Failed to fetch');
        },
      }),
    /「ollama\.com」に届きませんでした/,
  );
});

// ---------------------------------------------------------------------------
// 4. chatStageParser.ts
// ---------------------------------------------------------------------------
test('chatStageParser: parses tagged dialogue, unknown emotion fallback, novel dialogue, narration, and stageSnapshot', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', voice: 'v_narrator' },
      robbia: { name: 'ロッビア', voice: 'v_robbia', expressions: { normal: 'rob_n.png', happy: 'rob_h.png' } },
      purpura: { name: 'プルプラ', voice: 'v_purpura', expressions: { normal: 'pur_n.png', angry: 'pur_a.png' } },
    },
  };

  const reply = [
    '[ロッビア:happy] 「見て！」',
    '[プルプラ:nonexistent_mood] 「えっ、本当？」',
    'プルプラ「それ、鍵じゃないよ。」',
    '風が廊下を吹き抜けた。',
  ].join('\n');

  const parsed = parseChatReply(reply, script);
  assert.equal(parsed.lines.length, 4);

  assert.deepEqual(parsed.lines[0], {
    speaker: 'robbia',
    speakerName: 'ロッビア',
    text: '「見て！」',
    emotion: 'happy',
    voice: 'v_robbia',
  });

  // Unknown expression falls back to 'normal'
  assert.deepEqual(parsed.lines[1], {
    speaker: 'purpura',
    speakerName: 'プルプラ',
    text: '「えっ、本当？」',
    emotion: 'normal',
    voice: 'v_purpura',
  });

  // Standard Japanese novel dialogue
  assert.deepEqual(parsed.lines[2], {
    speaker: 'purpura',
    speakerName: 'プルプラ',
    text: '「それ、鍵じゃないよ。」',
    voice: 'v_purpura',
  });

  // Plain narration fallback
  assert.deepEqual(parsed.lines[3], {
    speaker: 'narrator',
    speakerName: '地の文',
    text: '風が廊下を吹き抜けた。',
    voice: 'v_narrator',
  });

  assert.deepEqual(parsed.stageSnapshot, {
    activeSpeaker: 'purpura',
    emotions: {
      robbia: 'happy',
      purpura: 'normal',
    },
  });
});

// ---------------------------------------------------------------------------
// 5. Phase 3.0 wiring checks (storage, ttsClient, store, lazyFeatures, icons, App, CSS)
// ---------------------------------------------------------------------------
test('Phase 3.0 store, TTS prefetchBatch, lazy LLM modal, icon, and typography CSS wiring', () => {
  const storageTs = read('src/types/storage.ts');
  assert.match(storageTs, /export interface ChatMessage/);
  for (const field of ['swipes?:', 'activeSwipe?:', 'stageSnapshots?:', 'elapsedMs?:', 'presetName?:']) {
    assert.ok(storageTs.includes(field), `storage.ts missing ${field}`);
  }

  const tts = read('src/core/ttsClient.ts');
  assert.match(tts, /prefetchBatch\s*\(\s*jobs:\s*ReadonlyArray<\{\s*voice:\s*string;\s*text:\s*string\s*\}>\s*\):\s*void/);

  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /initVaultState\(\)/);
  assert.match(store, /applyTypographyCss\(/);
  assert.match(store, /destroyEncryptedVault\(\)/);
  assert.match(store, /APIキー保管庫がロックされています。LLM設定からロックを解除してください。/);
  assert.match(read('src/store/chatVoice.ts'), /ttsClient\.prefetchBatch/);
  assert.match(store, /行を本編台本へ取り込みました。/);
  for (const action of [
    'setChatMode',
    'updateLlmConfig',
    'updateTypography',
    'createChatSession',
    'deleteChatSession',
    'sendChatMessage',
    'abortChatGeneration',
    'regenerateChatMessage',
    'swipeChatMessage',
    'importChatReplyToScript',
  ]) {
    assert.match(store, new RegExp(`\\b${action}:`), `store missing ${action}`);
  }

  const lazy = read('src/components/lazyFeatures.ts');
  assert.match(lazy, /export const LlmSettingsFeature\s*=\s*createLazyFeature<LlmSettingsProps>\(\(\)\s*=>\s*import\('\.\/LlmSettingsModal'\)\.then\(\(module\)\s*=>\s*module\.LlmSettingsModal\)/);

  const icons = read('src/components/IconControls.tsx');
  assert.match(icons, /\|\s*'chat'/);
  assert.match(icons, /\bchat:/);

  const app = read('src/App.tsx');
  assert.match(app, /LlmSettingsFeature\.Component/);
  assert.match(app, /llmSettings>0/);
  assert.match(app, /featureName="llm-settings"/);

  const css = read('src/styles/layout.css');
  assert.match(css, /\.byobu-prose-area,\s*\.chat-stream-prose/);
  assert.match(css, /var\(--byobu-font-family,\s*inherit\)/);
  assert.match(css, /var\(--byobu-font-size,\s*15px\)/);
  assert.match(css, /var\(--byobu-line-height,\s*1\.75\)/);
});

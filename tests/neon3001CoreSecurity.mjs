import test from 'node:test';
import assert from 'node:assert/strict';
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

const {
  LLM_VAULT_STORAGE_KEY,
  deleteSecret,
  destroyEncryptedVault,
  getSecret,
  isVaultDirty,
  lockVault,
  normalizeOrigin,
  saveEncryptedVault,
  setSessionSecret,
  unlockEncryptedVault,
} = await import('../src/core/secretVault.ts');

const {
  inferTargetAddressSpace,
  isLocalOrPrivateUrl,
} = await import('../src/core/lnaPermission.ts');

const {
  extractSseDelta,
  normalizeChatEndpoint,
  normalizeModelsEndpoint,
  sendChatCompletion,
  testLlmConnection,
} = await import('../src/core/llmClient.ts');

const {
  parseChatReply,
  stripOuterDialogueBrackets,
} = await import('../src/core/chatStageParser.ts');

const {
  planUpdateActor,
} = await import('../src/core/castManager.ts');

const {
  DEFAULT_TYPOGRAPHY,
  LLM_CONFIG_STORAGE_KEY,
  TYPOGRAPHY_STORAGE_KEY,
  clearLlmConfig,
  clearTypographyPrefs,
  defaultLlmConfig,
  saveLlmConfig,
  saveTypography,
} = await import('../src/core/llmConfig.ts');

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
  };
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

// ---------------------------------------------------------------------------
// 1. secretVault.ts (Phase 3.0.1 security hardening)
// ---------------------------------------------------------------------------
test('secretVault: unlockEncryptedVault rejects out-of-bounds iter, bad types, invalid base64, wrong salt/iv length, and corrupt decrypted JSON', async () => {
  const storage = createMockStorage();
  destroyEncryptedVault(storage);

  const validSalt = bytesToBase64(new Uint8Array(16));
  const validIv = bytesToBase64(new Uint8Array(12));
  const validCt = bytesToBase64(new Uint8Array(32));

  const badPayloads = [
    // iter too low
    { v: 1, iter: 50_000, salt: validSalt, iv: validIv, ct: validCt },
    // iter too high
    { v: 1, iter: 5_000_000, salt: validSalt, iv: validIv, ct: validCt },
    // non-integer iter
    { v: 1, iter: 210_000.5, salt: validSalt, iv: validIv, ct: validCt },
    // non-string salt/iv/ct
    { v: 1, iter: 210_000, salt: 123, iv: validIv, ct: validCt },
    { v: 1, iter: 210_000, salt: validSalt, iv: ['x'], ct: validCt },
    { v: 1, iter: 210_000, salt: validSalt, iv: validIv, ct: { a: 1 } },
    // invalid base64
    { v: 1, iter: 210_000, salt: '!!!not-base64!!!', iv: validIv, ct: validCt },
    // wrong salt length (8 bytes instead of 16)
    { v: 1, iter: 210_000, salt: bytesToBase64(new Uint8Array(8)), iv: validIv, ct: validCt },
    // wrong iv length (16 bytes instead of 12)
    { v: 1, iter: 210_000, salt: validSalt, iv: bytesToBase64(new Uint8Array(16)), ct: validCt },
  ];

  for (const blob of badPayloads) {
    storage.setItem(LLM_VAULT_STORAGE_KEY, JSON.stringify(blob));
    await assert.rejects(
      () => unlockEncryptedVault('passphrase', storage),
      /暗号化保管庫のデータが破損しています。/,
    );
  }

  // Valid AES-GCM ciphertext that decrypts to invalid JSON
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  const baseKey = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('pass-1234'),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const aesKey = await globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const ctBuf = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    new TextEncoder().encode('{not-valid-json'),
  );
  storage.setItem(
    LLM_VAULT_STORAGE_KEY,
    JSON.stringify({
      v: 1,
      iter: 100_000,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(ctBuf)),
    }),
  );
  await assert.rejects(
    () => unlockEncryptedVault('pass-1234', storage),
    /暗号化保管庫のデータが破損しています。/,
  );

  destroyEncryptedVault(storage);
});

test('secretVault: lock-state overwrite guard, QuotaExceededError handling, isVaultDirty, and normalizeOrigin', async () => {
  const storage = createMockStorage();
  destroyEncryptedVault(storage);

  // normalizeOrigin
  assert.equal(normalizeOrigin('https://ollama.com/v1/chat/completions'), 'https://ollama.com');
  assert.equal(normalizeOrigin('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434');
  assert.equal(normalizeOrigin('not a url'), '');
  assert.equal(normalizeOrigin('javascript:alert(1)'), '');

  // Session mode: isVaultDirty is false even after setting secrets
  setSessionSecret('p1', 'sk-alpha');
  assert.equal(isVaultDirty(storage), false);

  // Save encrypted vault -> clean
  await saveEncryptedVault('pass-secret', storage);
  assert.equal(isVaultDirty(storage), false);
  const savedBlobBeforeLock = storage.getItem(LLM_VAULT_STORAGE_KEY);

  // Modify secret while unlocked -> dirty
  setSessionSecret('p2', 'sk-beta');
  assert.equal(isVaultDirty(storage), true);

  // Save again -> clean
  await saveEncryptedVault('pass-secret', storage);
  assert.equal(isVaultDirty(storage), false);

  // Delete secret while unlocked -> dirty
  deleteSecret('p2');
  assert.equal(isVaultDirty(storage), true);

  // Lock clears dirty and blocks overwrite
  lockVault();
  assert.equal(isVaultDirty(storage), false);
  await assert.rejects(
    () => saveEncryptedVault('new-passphrase', storage),
    /保管庫がロックされています。先にロックを解除するか、暗号化データを消去してから保存してください。/,
  );
  // Original blob remains untouched (was overwritten before lock with p1+p2, still intact)
  assert.ok(storage.getItem(LLM_VAULT_STORAGE_KEY));
  assert.notEqual(savedBlobBeforeLock, null);

  // Unlock restores clean state
  const restoredCount = await unlockEncryptedVault('pass-secret', storage);
  assert.equal(restoredCount, 2);
  assert.equal(isVaultDirty(storage), false);
  assert.equal(getSecret('p1'), 'sk-alpha');

  // QuotaExceededError on saveEncryptedVault
  const quotaStorage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: () => {},
  };
  await assert.rejects(
    () => saveEncryptedVault('pass-secret', quotaStorage),
    /ブラウザの保存容量が不足しているため、APIキーを暗号化保存できませんでした。/,
  );

  destroyEncryptedVault(storage);
  assert.equal(isVaultDirty(storage), false);
});

// ---------------------------------------------------------------------------
// 2. lnaPermission.ts
// ---------------------------------------------------------------------------
test('lnaPermission: inferTargetAddressSpace and isLocalOrPrivateUrl cover 0.0.0.0, 127.x.y.z, IPv4-mapped loopback, and 169.254.x.y', () => {
  assert.equal(inferTargetAddressSpace('http://0.0.0.0:11434/v1'), 'loopback');
  assert.equal(inferTargetAddressSpace('http://127.0.0.2:8080/v1'), 'loopback');
  assert.equal(inferTargetAddressSpace('http://127.255.0.1/v1'), 'loopback');
  assert.equal(inferTargetAddressSpace('http://[::ffff:127.0.0.1]:11434/v1'), 'loopback');
  assert.equal(inferTargetAddressSpace('http://169.254.10.20:8080/v1'), 'local');
  assert.equal(inferTargetAddressSpace('https://ollama.com/v1'), undefined);
  assert.equal(inferTargetAddressSpace('http://example.com/v1'), undefined);

  assert.equal(isLocalOrPrivateUrl('http://0.0.0.0:11434/v1'), true);
  assert.equal(isLocalOrPrivateUrl('http://127.1.2.3:8080/v1'), true);
  assert.equal(isLocalOrPrivateUrl('http://[::ffff:127.0.0.1]:11434/v1'), true);
  assert.equal(isLocalOrPrivateUrl('http://169.254.1.2/v1'), true);
  assert.equal(isLocalOrPrivateUrl('http://192.168.1.50:1234/v1'), true);
  assert.equal(isLocalOrPrivateUrl('http://example.com/v1'), false);
  assert.equal(isLocalOrPrivateUrl('https://ollama.com/v1'), false);
  assert.equal(isLocalOrPrivateUrl('not-a-url'), false);
});

// ---------------------------------------------------------------------------
// 3. llmClient.ts
// ---------------------------------------------------------------------------
test('llmClient: URL validation rejects bad protocols & embedded credentials, preserves query strings, strips hash', () => {
  assert.throws(() => normalizeChatEndpoint('ftp://example.com/v1'), /http:\/\/ または https:\/\//);
  assert.throws(() => normalizeChatEndpoint('javascript:alert(1)'), /http:\/\/ または https:\/\//);
  assert.throws(() => normalizeModelsEndpoint('file:///etc/passwd'), /http:\/\/ または https:\/\//);
  assert.throws(() => normalizeChatEndpoint('https://user:pass@api.openai.com/v1'), /認証情報/);
  assert.throws(() => normalizeModelsEndpoint('https://token@api.openai.com/v1'), /認証情報/);

  assert.equal(
    normalizeChatEndpoint('https://azure.example.com/openai/deployments/gpt4/?api-version=2024-02-01#frag'),
    'https://azure.example.com/openai/deployments/gpt4/chat/completions?api-version=2024-02-01',
  );
  assert.equal(
    normalizeModelsEndpoint('https://azure.example.com/openai/v1/chat/completions?api-version=2024-02-01#top'),
    'https://azure.example.com/openai/v1/models?api-version=2024-02-01',
  );
});

test('llmClient: blocks non-local HTTP + API key in both sendChatCompletion and testLlmConnection, sets credentials: omit', async () => {
  const basePreset = defaultLlmConfig().presets[0];
  let fetchCalled = false;

  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: { ...basePreset, baseUrl: 'http://api.example.com/v1' },
        apiKey: 'sk-live-secret',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response('{}', { status: 200 });
        },
      }),
    /ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS の URL を指定してください。/,
  );
  assert.equal(fetchCalled, false);

  await assert.rejects(
    () =>
      testLlmConnection({
        baseUrl: 'http://api.example.com/v1',
        apiKey: 'sk-live-secret',
        fetchImpl: async () => {
          fetchCalled = true;
          return new Response('{}', { status: 200 });
        },
      }),
    /ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS の URL を指定してください。/,
  );
  assert.equal(fetchCalled, false);

  // Local HTTP with API key IS allowed and sends credentials: 'omit'
  let seenCredentialsChat = null;
  await sendChatCompletion({
    preset: { ...basePreset, baseUrl: 'http://127.0.0.1:11434/v1', stream: false },
    apiKey: 'sk-local-key',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async (_url, init) => {
      seenCredentialsChat = init.credentials;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'APPLICATION/JSON; charset=utf-8' },
      });
    },
  });
  assert.equal(seenCredentialsChat, 'omit');

  let seenCredentialsTest = null;
  const connRes = await testLlmConnection({
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: 'sk-local-key',
    fetchImpl: async (_url, init) => {
      seenCredentialsTest = init.credentials;
      return new Response(JSON.stringify({ data: [{ id: 'qwen3:14b' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  assert.equal(seenCredentialsTest, 'omit');
  assert.equal(connRes.ok, true);
  assert.deepEqual(connRes.models, ['qwen3:14b']);
});

test('llmClient: redacts tokens in HTTP errors, never dumps raw HTML, and rejects HTML 200 in testLlmConnection', async () => {
  const basePreset = defaultLlmConfig().presets[0];

  // Raw HTML 502 must not leak HTML body
  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: basePreset,
        apiKey: '',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () =>
          new Response('<html><body>502 Bad Gateway Bearer secret_tok</body></html>', { status: 502 }),
      }),
    (err) => {
      assert.equal(err.message, 'LLM応答エラー（HTTP 502）');
      assert.doesNotMatch(err.message, /html|secret_tok/i);
      return true;
    },
  );

  // JSON error body redacts Bearer and sk- tokens and truncates to 120 chars
  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: basePreset,
        apiKey: '',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () =>
          new Response(
            JSON.stringify({
              error: {
                message: `Invalid header Bearer super_secret_token and key sk-1234567890abcdef ${'x'.repeat(200)}`,
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
      }),
    (err) => {
      assert.match(err.message, /^LLM応答エラー（HTTP 400）：/);
      assert.doesNotMatch(err.message, /super_secret_token|sk-1234567890abcdef/);
      assert.match(err.message, /Bearer \[REDACTED\]/);
      assert.match(err.message, /sk-\[REDACTED\]/);
      const detail = err.message.split('：')[1];
      assert.ok(detail.length <= 120);
      return true;
    },
  );

  // testLlmConnection rejects HTTP 200 HTML
  const htmlRes = await testLlmConnection({
    baseUrl: 'https://ollama.com/v1',
    apiKey: '',
    fetchImpl: async () =>
      new Response('<!doctype html><html><body>Login</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      }),
  });
  assert.equal(htmlRes.ok, false);
  assert.equal(htmlRes.message, 'モデル一覧APIの応答形式ではありません（URLをご確認ください）。');

  // testLlmConnection rejects HTTP 200 JSON without data/models array
  const badJsonRes = await testLlmConnection({
    baseUrl: 'https://ollama.com/v1',
    apiKey: '',
    fetchImpl: async () =>
      new Response(JSON.stringify({ ok: true, version: '1.0' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  assert.equal(badJsonRes.ok, false);
  assert.equal(badJsonRes.message, 'モデル一覧APIの応答形式ではありません（URLをご確認ください）。');
});

test('llmClient: SSE [DONE] finishes immediately before EOF, cancels reader, handles uppercase JSON content-type, and surfaces SSE error events', async () => {
  const basePreset = defaultLlmConfig().presets[0];
  const enc = new TextEncoder();

  // Stream that NEVER calls controller.close() — would hang forever if [DONE] didn't exit & cancel!
  let cancelled = false;
  const neverEndingStream = new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"星が"}}]}\n\n'));
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"光る。"}}]}\n\n'));
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      // intentionally never closed!
    },
    cancel() {
      cancelled = true;
    },
  });

  const doneRes = await sendChatCompletion({
    preset: { ...basePreset, stream: true },
    apiKey: 'sk-test',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () =>
      new Response(neverEndingStream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
  });
  assert.equal(doneRes.text, '星が光る。');
  assert.equal(cancelled, true);

  // Case-insensitive APPLICATION/JSON falls back to non-streaming JSON even when preset.stream === true
  const upperJsonRes = await sendChatCompletion({
    preset: { ...basePreset, stream: true },
    apiKey: '',
    messages: [{ role: 'user', content: 'hi' }],
    fetchImpl: async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'JSON応答' } }] }), {
        status: 200,
        headers: { 'Content-Type': 'APPLICATION/JSON; charset=utf-8' },
      }),
  });
  assert.equal(upperJsonRes.text, 'JSON応答');

  // SSE error object throws clean localized error with redacted secret
  assert.deepEqual(
    extractSseDelta('data: {"error":{"message":"overloaded sk-1234567890"}}'),
    { error: 'overloaded sk-[REDACTED]' },
  );
  const errorStream = new ReadableStream({
    start(controller) {
      controller.enqueue(enc.encode('data: {"error":{"message":"upstream failed Bearer tok_xyz"}}\n\n'));
      controller.close();
    },
  });
  await assert.rejects(
    () =>
      sendChatCompletion({
        preset: { ...basePreset, stream: true },
        apiKey: '',
        messages: [{ role: 'user', content: 'hi' }],
        fetchImpl: async () =>
          new Response(errorStream, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          }),
      }),
    (err) => {
      assert.match(err.message, /LLMストリームエラー：upstream failed Bearer \[REDACTED\]/);
      assert.doesNotMatch(err.message, /tok_xyz/);
      return true;
    },
  );
});

// ---------------------------------------------------------------------------
// 4. chatStageParser.ts
// ---------------------------------------------------------------------------
test('chatStageParser: supports full-width colon, spaces in actor names, standalone tag carryover, and stripOuterDialogueBrackets', () => {
  const script = {
    cast: {
      narrator: { name: '地の文', voice: 'v_nar' },
      robbia: { name: 'ロッビア', voice: 'v_rob', expressions: { normal: 'a.png', happy: 'b.png' } },
      actorA: { name: 'Actor A', voice: 'v_a', expressions: { normal: 'a1.png', happy: 'a2.png' } },
    },
  };

  const reply = [
    '[ロッビア：happy] 「全角コロンだよ！」',
    '[Actor A:normal] こんにちは',
    '[Actor A：happy]「スペース付き名前！」',
    '[ロッビア:happy]',
    '「単独タグの次の行！」',
    '[Actor A:normal]',
    'これは地の文なので引き継がない。',
  ].join('\n');

  const parsed = parseChatReply(reply, script);
  assert.equal(parsed.lines.length, 5);

  assert.deepEqual(parsed.lines[0], {
    speaker: 'robbia',
    speakerName: 'ロッビア',
    text: '「全角コロンだよ！」',
    emotion: 'happy',
    voice: 'v_rob',
  });
  assert.deepEqual(parsed.lines[1], {
    speaker: 'actorA',
    speakerName: 'Actor A',
    text: 'こんにちは',
    emotion: 'normal',
    voice: 'v_a',
  });
  assert.deepEqual(parsed.lines[2], {
    speaker: 'actorA',
    speakerName: 'Actor A',
    text: '「スペース付き名前！」',
    emotion: 'happy',
    voice: 'v_a',
  });
  assert.deepEqual(parsed.lines[3], {
    speaker: 'robbia',
    speakerName: 'ロッビア',
    text: '「単独タグの次の行！」',
    emotion: 'happy',
    voice: 'v_rob',
  });
  assert.deepEqual(parsed.lines[4], {
    speaker: 'narrator',
    speakerName: '地の文',
    text: 'これは地の文なので引き継がない。',
    voice: 'v_nar',
  });

  // stripOuterDialogueBrackets
  assert.equal(stripOuterDialogueBrackets('「こんにちは」'), 'こんにちは');
  assert.equal(stripOuterDialogueBrackets('  『やあ！』  '), 'やあ！');
  assert.equal(stripOuterDialogueBrackets('「彼は『すごい』と言った」'), '彼は『すごい』と言った');
  assert.equal(
    stripOuterDialogueBrackets('「おはよう」と彼女は言った。「またね」'),
    '「おはよう」と彼女は言った。「またね」',
  );
  assert.equal(stripOuterDialogueBrackets('普通の地の文'), '普通の地の文');
});

// ---------------------------------------------------------------------------
// 5. castManager.ts
// ---------------------------------------------------------------------------
test('castManager: planUpdateActor removes deleted legacy outfit/costume keys so they never resurrect', () => {
  const script = {
    version: 1,
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: {
        name: 'アリス',
        slot: 1,
        voice: 'yantar',
        expressions: { normal: 'alice_normal.png' },
        outfit: { 制服: 'alice_uniform.png', 私服: 'alice_casual.png' },
        costume: { 礼服: 'alice_formal.png' },
      },
    },
    initialCast: ['alice'],
    lines: [{ lineId: 'l1', speaker: 'alice', text: 'こんにちは。' }],
  };

  // Keep only 制服, delete 私服 and 礼服
  const partial = planUpdateActor(script, 'alice', {
    name: 'アリス',
    slot: 1,
    outfits: { 制服: 'alice_uniform.png' },
  });
  assert.deepEqual(partial.script.cast.alice.outfits, { 制服: 'alice_uniform.png' });
  assert.equal(partial.script.cast.alice.outfit, undefined);
  assert.equal(partial.script.cast.alice.costume, undefined);

  // Delete all outfits completely
  const empty = planUpdateActor(script, 'alice', {
    name: 'アリス',
    slot: 1,
    outfits: {},
  });
  assert.equal(empty.script.cast.alice.outfits, undefined);
  assert.equal(empty.script.cast.alice.outfit, undefined);
  assert.equal(empty.script.cast.alice.costume, undefined);
});

// ---------------------------------------------------------------------------
// 6. llmConfig.ts
// ---------------------------------------------------------------------------
test('llmConfig: clearLlmConfig and clearTypographyPrefs remove storage keys and reset document typography CSS', () => {
  const storage = createMockStorage();
  saveLlmConfig(defaultLlmConfig(), storage);
  assert.ok(storage.getItem(LLM_CONFIG_STORAGE_KEY));

  clearLlmConfig(storage);
  assert.equal(storage.getItem(LLM_CONFIG_STORAGE_KEY), null);

  const props = new Map();
  const prevDoc = globalThis.document;
  globalThis.document = {
    documentElement: {
      style: {
        setProperty(k, v) {
          props.set(k, v);
        },
        removeProperty(k) {
          props.delete(k);
        },
      },
    },
  };
  try {
    saveTypography({ fontFamily: 'serif', fontSize: 20, lineHeight: 2.0 }, storage);
    assert.ok(storage.getItem(TYPOGRAPHY_STORAGE_KEY));
    assert.equal(props.get('--byobu-font-family'), 'serif');
    assert.equal(props.get('--byobu-font-size'), '20px');
    assert.equal(props.get('--byobu-line-height'), '2');

    clearTypographyPrefs(storage);
    assert.equal(storage.getItem(TYPOGRAPHY_STORAGE_KEY), null);
    assert.equal(props.has('--byobu-font-family'), false);
    assert.equal(props.get('--byobu-font-size'), `${DEFAULT_TYPOGRAPHY.fontSize}px`);
    assert.equal(props.get('--byobu-line-height'), String(DEFAULT_TYPOGRAPHY.lineHeight));
  } finally {
    globalThis.document = prevDoc;
  }
});

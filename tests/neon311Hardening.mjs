import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  destroyEncryptedVault,
  getSecret,
  getSecretOrigin,
  lockVault,
  pruneOrphanSecrets,
  saveEncryptedVault,
  setSessionSecret,
  unlockEncryptedVault,
} from '../src/core/secretVault.ts';
import {
  applyRegexRules,
  detectUnsafeRegexPattern,
  extractWorkRegexRules,
  parseImportedRegexJson,
  validateRegexPattern,
} from '../src/core/regexEngine.ts';
import {
  buildPromptPipeline,
  expandPromptMacros,
} from '../src/core/promptPipeline.ts';
import { resolveUserIdentity } from '../src/core/persona.ts';
import { defaultLlmConfig } from '../src/core/llmConfig.ts';
import { normalizeSessionMemory } from '../src/core/longTermMemory.ts';
import { testLlmConnection } from '../src/core/llmClient.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('Phase 3.1.1 P1: secretVault binds origins through encrypt/unlock and blocks mismatched-origin key retrieval', async () => {
  const st = makeMemoryStorage();
  destroyEncryptedVault(st);
  setSessionSecret('p1', 'sk-secret-alpha-1234', 'https://api.alpha.example/v1');
  setSessionSecret('p2', 'sk-secret-orphan-5678', 'https://api.beta.example/v1');
  await saveEncryptedVault('passphrase123', st);
  lockVault();
  assert.equal(getSecret('p1'), '');

  const count = await unlockEncryptedVault('passphrase123', st);
  assert.equal(count, 2);
  assert.equal(getSecretOrigin('p1'), 'https://api.alpha.example');
  assert.equal(getSecret('p1', 'https://api.alpha.example/v1'), 'sk-secret-alpha-1234');
  // Origin mismatch returns empty string (blocks sending old key to new host!)
  assert.equal(getSecret('p1', 'https://other-host.example/v1'), '');

  // Orphan pruning removes deleted preset keys
  const pruned = pruneOrphanSecrets(new Set(['p1']));
  assert.equal(pruned, 1);
  assert.equal(getSecret('p2'), '');
  destroyEncryptedVault(st);
});

test('Phase 3.1.1 P1: regexEngine blocks ReDoS nested quantifiers, enforces import bounds, and isolates extensions.byobuRegex', () => {
  // ReDoS nested quantifiers are rejected immediately (<5ms instead of hanging!)
  assert.ok(detectUnsafeRegexPattern('^(a+)+$'));
  assert.ok(detectUnsafeRegexPattern('([a-z]+)*$'));
  assert.ok(detectUnsafeRegexPattern('(a|aa)+$'));
  assert.ok(validateRegexPattern('^(a+)+$', 'g'));

  const start = Date.now();
  const out = applyRegexRules(
    'a'.repeat(35) + '!',
    [{ id: 'bad', name: 'ReDoS', enabled: true, pattern: '^(a+)+$', replacement: 'X', flags: 'g', scopes: ['display'], order: 1 }],
    'display',
  );
  assert.equal(out, 'a'.repeat(35) + '!');
  assert.ok(Date.now() - start < 200, 'ReDoS pattern must be skipped immediately');

  // Imported unsafe pattern is auto-disabled
  const imp = parseImportedRegexJson(JSON.stringify([
    { comment: 'Evil', in: '^(a+)+$', out: 'X', type: 'editdisplay', flag: 'g', ableFlag: true },
  ]));
  assert.equal(imp.length, 1);
  assert.equal(imp[0].enabled, false);

  // Oversized import rejected
  assert.throws(() => parseImportedRegexJson('x'.repeat(600_000)), /大きすぎます/);

  // Primary isolated storage extensions.byobuRegex works without touching extensions.byobu
  const nonByobuCard = {
    data: {
      extensions: {
        byobuRegex: [{ id: 'r1', name: 'Iso', enabled: true, pattern: 'foo', replacement: 'bar', flags: 'g', scopes: ['display'], order: 1 }],
      },
    },
  };
  const extracted = extractWorkRegexRules(nonByobuCard);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].pattern, 'foo');
});

test('Phase 3.1.1 P1/P2: promptPipeline single-pass macro expansion ($-safe, no double expand), multi at_depth accuracy, and no leading assistant after trim', () => {
  // Single-pass prevents $&/$100 corruption and double expansion
  const expanded = expandPromptMacros('{{char}} / {{user}}', {
    charName: '{{user}} $& $100',
    userName: '旅人',
  });
  assert.equal(expanded, '{{user}} $& $100 / 旅人');

  // Cast roleplay does NOT bleed unrelated global persona description/note
  const castId = resolveUserIdentity(
    { activePersonaId: 'p1', personas: [{ id: 'p1', name: '旅人', description: '別の主人公設定', note: '別メモ' }] },
    { cast: { rubi: { name: 'ロッビア', slot: 1, voice: 'v1' } } },
    'rubi',
  );
  assert.equal(castId.isCastRoleplay, true);
  assert.equal(castId.description, '');
  assert.equal(castId.note, '');

  // Trimmed history never starts with orphan assistant & two depth=1 entries stay right before user input
  const preset = { ...defaultLlmConfig().presets[0], maxContextTokens: 1024, maxTokens: 256, phiPrompt: '' };
  const longHistory = Array.from({ length: 24 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `M${i}: ` + 'あいうえお'.repeat(20),
  }));
  const lore = [
    { id: 'd1', name: 'D1', keys: [], secondaryKeys: [], content: 'DEPTH1_A', enabled: true, constant: true, caseSensitive: false, position: 'at_depth', depth: 1, order: 1 },
    { id: 'd2', name: 'D2', keys: [], secondaryKeys: [], content: 'DEPTH1_B', enabled: true, constant: true, caseSensitive: false, position: 'at_depth', depth: 1, order: 2 },
  ];
  const out = buildPromptPipeline({
    preset,
    workName: 'テスト',
    script: null,
    stageTagGuide: false,
    history: longHistory,
    userInput: '最新発話',
    lorebookEntries: lore,
  });
  const firstNonSys = out.messages.find((m) => m.role !== 'system');
  assert.equal(firstNonSys?.role, 'user', 'trimmed history starts on user turn');
  assert.equal(out.messages[out.messages.length - 1].content, '最新発話');
  assert.equal(out.messages[out.messages.length - 2].content, 'DEPTH1_B');
  assert.equal(out.messages[out.messages.length - 3].content, 'DEPTH1_A');
});

test('Phase 3.1.1 P1/P2: packAudio strips private lorebook/regex, llmClient redacts custom apiKey, memory revision & UI flush wiring', async () => {
  // Custom non-sk API key redaction in HTTP errors
  const res = await testLlmConnection({
    baseUrl: 'https://api.example.com/v1',
    apiKey: 'my-custom-secret-token-999',
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: 'Failed with key my-custom-secret-token-999' } }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      }),
  });
  assert.equal(res.ok, false);
  assert.ok(!res.message.includes('my-custom-secret-token-999'), 'custom key redacted from error');

  // Memory revision field preserved
  const norm = normalizeSessionMemory({ revision: 3, summarizedUpTo: 8, chunks: [] });
  assert.equal(norm.revision, 3);

  // packAudio strips character_book, byobuRegex, customScripts
  const pack = read('src/core/packAudio.ts');
  assert.match(pack, /delete\s+data\.character_book/);
  assert.match(pack, /delete\s+\(data\.extensions\s+as\s+any\)\.byobuRegex/);
  assert.match(pack, /delete\s+data\.extensions\.risuai\.customScripts/);

  // Store & UI wiring checks
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /byobuRegex:\s*nextRules/);
  assert.match(store, /activeMemoryAbort/);
  assert.match(store, /freshMem\.clearRevision\s*\?\?\s*0\)\s*!==\s*startClearRevision/);
  assert.match(store, /parseChatReply\(applyRegexRules\(replyText,\s*combinedRegex,\s*'tts'\)/);
  assert.match(store, /parseChatReply\(applyRegexRules\(linesOrRaw,\s*combinedRegex,\s*'import'\)/);

  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /importChatReplyToScript\(msg\.data, \{ messageId: msg\.id \}\)/);
  assert.match(chat, /parseChatReply\(applyRegexRules\((?:raw|msg\.data),\s*combinedRegex,\s*'tts'\)/);

  const composer = read('src/components/LeftPane/ChatComposer.tsx');
  assert.match(composer, /void sendChatMessage\(text\);/);

  const tabs = read('src/components/LlmPhase31Tabs.tsx');
  assert.match(tabs, /flushPendingIfAny\(\)/);
  assert.match(tabs, /flushAllPendingChunks\(\)/);
  assert.match(tabs, /cancelAllPendingChunks\(\)/);

  assert.match(read('src/components/LlmSettingsModal.tsx'), /if \(!vaultBusy\) onClose\(\);/);
});

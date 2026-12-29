import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyRegexRules,
  detectUnsafeRegexPattern,
  detectUnsafeReplacement,
  parseImportedRegexJson,
} from '../src/core/regexEngine.ts';
import {
  LLM_VAULT_STORAGE_KEY,
  bindSecretOrigin,
  destroyEncryptedVault,
  getSecret,
  isSecretUnbound,
  listUnboundSecretIds,
  lockVault,
  unlockEncryptedVault,
} from '../src/core/secretVault.ts';
import { extractSseDelta } from '../src/core/llmClient.ts';
import { extractWorkLorebook } from '../src/core/lorebook.ts';
import { normalizeSessionMemory } from '../src/core/longTermMemory.ts';
import { buildPromptPipeline } from '../src/core/promptPipeline.ts';
import { defaultLlmConfig } from '../src/core/llmConfig.ts';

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

test('Phase 3.1.2 P1: regexEngine catches deeply nested ReDoS, backrefs, optional repeats, replacement bombs, while allowing benign patterns', () => {
  // Deeply nested / non-capturing / overlapping / optional / backref ReDoS patterns MUST be rejected
  for (const dangerous of [
    '^((a+))+$',
    '^(?:(a+))+$',
    '^((a|aa))+$',
    '(a?)*',
    '(.+)\\1+',
    '((.+)\\1)+',
    '(a+){2,5}',
  ]) {
    assert.ok(detectUnsafeRegexPattern(dangerous), `Expected dangerous pattern to be rejected: ${dangerous}`);
  }

  // Benign disjoint alternations & standard tokenizers MUST be allowed
  for (const benign of [
    '(a|b)+',
    '(?:foo|bar)+',
    '(?:[^"\\\\]|\\\\.)*',
    '(?:[^,]+)(?:,[^,]+)*',
    '<think>[\\s\\S]*?</think>',
  ]) {
    assert.equal(detectUnsafeRegexPattern(benign), null, `Expected benign pattern to be allowed: ${benign}`);
  }

  // Replacement expansion bombs ($1$1$1, $&$&$&, long+$1) are blocked; literal $$ and single $1 are allowed
  assert.ok(detectUnsafeReplacement('$1$1$1'));
  assert.ok(detectUnsafeReplacement('$&$&$&'));
  assert.ok(detectUnsafeReplacement('x'.repeat(210) + '$1'));
  assert.equal(detectUnsafeReplacement('$$1$$1$$1'), null);
  assert.equal(detectUnsafeReplacement('[$1]'), null);

  // applyRegexRules skips replacement bomb safely
  const bombOut = applyRegexRules(
    'hello',
    [{ id: 'b1', name: 'Bomb', enabled: true, pattern: '(.*)', replacement: '$1$1$1', flags: 'g', scopes: ['display'], order: 1 }],
    'display',
  );
  assert.equal(bombOut, 'hello');

  // parseImportedRegexJson skips unknown RisuAI script types consistently with extractWorkRegexRules
  const imp = parseImportedRegexJson(JSON.stringify([
    { comment: 'UnknownType', in: 'foo', out: 'bar', type: 'editunknown', flag: 'g', ableFlag: true },
    { comment: 'KnownDisplay', in: 'foo', out: 'bar', type: 'editdisplay', flag: 'g', ableFlag: true },
  ]));
  assert.equal(imp.length, 1);
  assert.equal(imp[0].name, 'KnownDisplay');
});

test('Phase 3.1.2 P1: secretVault blocks automatic send for legacy unbound (origin === "") keys until explicitly bound', async () => {
  const st = makeMemoryStorage();
  destroyEncryptedVault(st);

  // Synthesize a Phase 3.1.0 legacy encrypted vault payload ({ p1: "legacy-token-1234" } without origin)
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey('raw', enc.encode('legacy-pass'), 'PBKDF2', false, ['deriveKey']);
  const aesKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const ctBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    enc.encode(JSON.stringify({ p1: 'legacy-token-1234' })),
  );
  const toB64 = (u8) => Buffer.from(u8).toString('base64');
  st.setItem(
    LLM_VAULT_STORAGE_KEY,
    JSON.stringify({ v: 1, iter: 210_000, salt: toB64(salt), iv: toB64(iv), ct: toB64(new Uint8Array(ctBuf)) }),
  );
  lockVault();

  const count = await unlockEncryptedVault('legacy-pass', st);
  assert.equal(count, 1);
  assert.equal(isSecretUnbound('p1'), true);
  assert.deepEqual(listUnboundSecretIds(), ['p1']);

  // Must NOT auto-return for any expectedOrigin while unbound!
  assert.equal(getSecret('p1', 'https://api.alpha.example/v1'), '');
  // Explicit origin binding enables only that origin
  assert.equal(bindSecretOrigin('p1', 'https://api.alpha.example/v1'), true);
  assert.equal(isSecretUnbound('p1'), false);
  assert.equal(getSecret('p1', 'https://api.alpha.example/v1'), 'legacy-token-1234');
  assert.equal(getSecret('p1', 'https://evil.example/v1'), '');

  destroyEncryptedVault(st);
});

test('Phase 3.1.2 P1: extractSseDelta redacts custom non-sk API keys from SSE error events', () => {
  const customKey = 'my-custom-ollama-key-987654';
  const sseLine = `data: ${JSON.stringify({ error: { message: `Invalid token: ${customKey} rejected` } })}`;
  const parsed = extractSseDelta(sseLine, customKey);
  assert.ok(parsed.error);
  assert.ok(!parsed.error.includes(customKey), 'Custom API key must be redacted from SSE error');
  assert.ok(parsed.error.includes('[REDACTED]'));
});

test('Phase 3.1.2 P1/P2: isolated extensions.byobuLore, clearRevision normalization, and 1-message trim orphan assistant removal', () => {
  // 1. extractWorkLorebook prefers isolated extensions.byobuLore over character_book.entries
  const card = {
    data: {
      character_book: {
        entries: [{ id: 'orig', name: 'Original', keys: ['a'], content: 'orig', enabled: true }],
      },
      extensions: {
        byobuLore: [{ id: 'iso', name: 'Isolated', keys: ['b'], content: 'iso', enabled: true }],
      },
    },
  };
  const lore = extractWorkLorebook(card);
  assert.equal(lore.length, 1);
  assert.equal(lore[0].id, 'iso');

  // 2. normalizeSessionMemory preserves clearRevision
  const norm = normalizeSessionMemory({ revision: 5, clearRevision: 2, summarizedUpTo: 10, chunks: [] });
  assert.equal(norm.revision, 5);
  assert.equal(norm.clearRevision, 2);

  // 3. promptPipeline trims orphan leading assistant even when only 1 history message fit (when userInput is present)
  const preset = {
    ...defaultLlmConfig().presets[0],
    systemPrompt: 'sys',
    phiPrompt: '',
    customPrompts: [],
    maxContextTokens: 1024,
    maxTokens: 256,
  };
  const longMsg = 'あ'.repeat(350);
  const res = buildPromptPipeline({
    preset,
    workName: 'テスト',
    script: { cast: {} },
    stageTagGuide: false,
    history: [
      { role: 'user', content: longMsg },
      { role: 'assistant', content: longMsg },
      { role: 'user', content: longMsg },
      { role: 'assistant', content: '直前の返答' },
    ],
    userInput: '今の入力',
  });
  const nonSys = res.messages.filter((m) => m.role !== 'system');
  assert.ok(nonSys.length >= 1);
  assert.equal(nonSys[0].role, 'user', 'Trimmed history + currentUserMsg must never start with an orphan assistant turn');
});

test('Phase 3.1.2 wiring: store memorySummarizing resets, diff saves, packAudio byobuLore strip, and ChatStream display/TTS/import isolation', () => {
  const storeSrc = read('src/store/useViewerStore.ts');
  const tabsSrc = read('src/components/LlmPhase31Tabs.tsx');
  const modalSrc = read('src/components/LlmSettingsModal.tsx');
  const streamSrc = read('src/components/LeftPane/ChatStream.tsx');
  const packSrc = read('src/core/packAudio.ts');

  // 1. memorySummarizing reset in selectCartridge, selectSession, createChatSession, deleteChatSession
  const resetMatches = storeSrc.match(/memorySummarizing:\s*false/g) ?? [];
  assert.ok(resetMatches.length >= 9, `Expected >=9 memorySummarizing: false resets across store, got ${resetMatches.length}`);

  // 2. clearRevision & patchChunk/createChunk in store
  assert.ok(storeSrc.includes('startClearRevision'));
  // An edit reaches a chunk that is still there, and never brings back one that is gone.
  assert.match(storeSrc, /freshMem\.chunks\.findIndex\(\(c\) => c\.id === op\.patchChunk!\.id\);\s*if \(idx < 0\) return;/);
  assert.ok(storeSrc.includes('op.patchChunk'));
  assert.ok(storeSrc.includes('op.createChunk'));

  // 3. Isolated byobuLore & diff ops in store + packAudio stripping
  assert.ok(storeSrc.includes('byobuLore: serialized'));
  assert.ok(storeSrc.includes('entriesOrOp.upsertItem'));
  assert.ok(storeSrc.includes('rulesOrOp.upsertItem'));
  assert.ok(packSrc.includes('byobuLore'));

  // 4. UI uses patchChunk/createChunk & diff work saves & legacy unbound origin binding
  assert.ok(tabsSrc.includes('patchChunk:'));
  assert.ok(tabsSrc.includes('createChunk:'));
  assert.ok(tabsSrc.includes('saveWorkLorebook({ patchItem:'));
  assert.ok(tabsSrc.includes('saveWorkRegex({ patchItem:'));
  assert.ok(modalSrc.includes('bindSecretOrigin'));
  assert.ok(modalSrc.includes('data-vault-unbound-notice'));

  // 5. ChatStream display-only fallback fix, independent import button, strict TTS line mapping
  assert.ok(!streamSrc.includes('return <p style={{ margin: 0, color: \'var(--fuf-prose)\' }}>{raw || \'…\'}</p>'));
  assert.ok(streamSrc.includes('disabled={chatGenerating || !msg.data.trim()}'));
  assert.ok(!streamSrc.includes('ttsParsed.lines[lineIdx] ?? line'));
});

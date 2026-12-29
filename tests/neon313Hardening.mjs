import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyRegexRules,
  detectUnsafeRegexPattern,
  detectUnsafeReplacement,
  findInputRegexLengthError,
  validateRegexPattern,
} from '../src/core/regexEngine.ts';
import { extractWorkLorebook } from '../src/core/lorebook.ts';
import {
  destroyEncryptedVault,
  getSecret,
  setSessionSecret,
} from '../src/core/secretVault.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Phase 3.1.3 P1: regexEngine closes ReDoS bypasses (i flag, range hyphen, class/hex escapes, named backref) and allows linear benign patterns', () => {
  // All 4-reviewer bypass patterns MUST be rejected
  for (const [pat, flags] of [
    ['^(?:-[^a-z]+)*$', 'g'],
    ['^(?:d[^\\d]+)*$', 'g'],
    ['^(?:s[^\\s]+)*$', 'g'],
    ['(?:[^a-z]|-)+$', 'g'],
    ['(?:a|A)+$', 'gi'],
    ['(?:[^a]|B)+$', 'gi'],
    ['(?:\\x61|a)+$', 'g'],
    ['(?:\\u0061|a)+$', 'g'],
    ['(?:\\p{L}|a)+$', 'gu'],
    ['(?<a>.+)\\k<a>+', 'g'],
    ['(a?)*', 'g'],
    ['((a?))+', 'g'],
  ]) {
    assert.ok(
      detectUnsafeRegexPattern(pat, flags),
      `Expected dangerous pattern to be rejected: /${pat}/${flags}`,
    );
  }
  assert.ok(validateRegexPattern('^(a|A)+$', 'gi'));

  // DeepSeek M2 & Neon P3-2 linear benign patterns MUST be allowed
  for (const [pat, flags] of [
    ['(?:\\r?\\n)*', 'g'],
    ['(?:\\r?\\n)+', 'g'],
    ['(?:-?\\d)+', 'g'],
    ['(?:\\+?\\d)+', 'g'],
    ['(?:\\s?\\d)+', 'g'],
    ['(?:ab?)+', 'g'],
    ['(?:ab?){2}', 'g'],
    ['(?:\\d{2}[-/]){2}\\d{2}', 'g'],
    ['(?:a{2})+', 'g'],
    ['(?:x{2}){2}', 'g'],
    ['(?:[^\\]\\\\]|\\\\.)*', 'g'],
    ['(?:[^,]+)(?:,[^,]+)*', 'g'],
  ]) {
    assert.equal(
      detectUnsafeRegexPattern(pat, flags),
      null,
      `Expected benign linear pattern to be allowed: /${pat}/${flags}`,
    );
  }
});

test('Phase 3.1.3 P1: replacement bomb guard blocks $\' and $` unconditionally, caps literal expansion, while allowing $1-$2-$3 reordering', () => {
  // $' and $` cause O(N^2) blowup even on a single occurrence
  assert.ok(detectUnsafeReplacement("$'"));
  assert.ok(detectUnsafeReplacement('$`'));
  assert.ok(detectUnsafeReplacement('$&$&'));
  assert.ok(detectUnsafeReplacement('$1$1$1'));

  // Benign multi-group reordering MUST be allowed (DeepSeek M3)
  assert.equal(detectUnsafeReplacement('$1-$2-$3'), null);
  assert.equal(detectUnsafeReplacement('$1 $2 $3'), null);
  assert.equal(detectUnsafeReplacement('$<a>$<b>$<c>'), null);

  // Reordering actually works at runtime
  const reordered = applyRegexRules(
    '2026/12/20',
    [{ id: 'r1', name: 'Date', enabled: true, pattern: '(\\d{4})/(\\d{2})/(\\d{2})', replacement: '$3-$2-$1', flags: 'g', scopes: ['display'], order: 1 }],
    'display',
  );
  assert.equal(reordered, '20-12-2026');

  // Length-capped replacement prevents OOM even on large literal expansion (/./g -> 4000 chars)
  const bigLiteral = 'X'.repeat(3000);
  const start = Date.now();
  const capped = applyRegexRules(
    'a'.repeat(5000),
    [{ id: 'r2', name: 'BigLit', enabled: true, pattern: '.', replacement: bigLiteral, flags: 'g', scopes: ['display'], order: 1 }],
    'display',
  );
  assert.equal(capped.length, 40_000);
  assert.ok(Date.now() - start < 500, 'Length-capped replacement must terminate immediately without OOM');

  // Active 'input' rules over 80,000 chars return an explicit error instead of silently sending raw text
  const inputRules = [{ id: 'in1', name: 'Mask', enabled: true, pattern: 'SECRET', replacement: 'SAFE', flags: 'g', scopes: ['input'], order: 1 }];
  assert.equal(findInputRegexLengthError(['a'.repeat(80_000)], inputRules), null);
  const overErr = findInputRegexLengthError(['a'.repeat(80_001)], inputRules);
  assert.ok(overErr && overErr.includes('80,000'));
});

test('Phase 3.1.3 P1: extractWorkLorebook prevents ID collisions between explicit numeric IDs and omitted IDs', () => {
  const card = {
    data: {
      character_book: {
        entries: [
          { id: 2, name: 'First', keys: ['a'], content: 'FIRST_CONTENT', enabled: true },
          { name: 'Second', keys: ['b'], content: 'SECOND_CONTENT', enabled: true },
          { id: 'lore_1', name: 'Third', keys: ['c'], content: 'THIRD_CONTENT', enabled: true },
        ],
      },
    },
  };
  const extracted = extractWorkLorebook(card);
  assert.equal(extracted.length, 3);
  const ids = extracted.map((e) => e.id);
  assert.equal(new Set(ids).size, 3, `Expected 3 distinct IDs, got ${JSON.stringify(ids)}`);
  assert.equal(extracted[0].id, 'lore_2');
  assert.equal(extracted[2].id, 'lore_1');
  assert.notEqual(extracted[1].id, 'lore_2');
  assert.notEqual(extracted[1].id, 'lore_1');
});

test('Phase 3.1.3 P3: secretVault fails closed when expectedOrigin is empty string', () => {
  destroyEncryptedVault();
  setSessionSecret('p1', 'sk-test-token-1234', 'https://api.example.com/v1');
  assert.equal(getSecret('p1', ''), '');
  assert.equal(getSecret('p1', 'https://api.example.com/v1'), 'sk-test-token-1234');
  destroyEncryptedVault();
});

test('Phase 3.1.3 wiring: store createItem/patchItem, importChatLog/restoreBackup resets, enqueueWorkMetaSave summary, and ChatStream row mismatch fallback', () => {
  const storeSrc = read('src/store/useViewerStore.ts');
  const tabsSrc = read('src/components/LlmPhase31Tabs.tsx');
  const streamSrc = read('src/components/LeftPane/ChatStream.tsx');

  // 1. Work lore/regex split into createItem + patchItem (field-level, no resurrection)
  assert.ok(storeSrc.includes('entriesOrOp.createItem'));
  assert.ok(storeSrc.includes('entriesOrOp.patchItem'));
  assert.ok(storeSrc.includes('rulesOrOp.createItem'));
  assert.ok(storeSrc.includes('rulesOrOp.patchItem'));
  assert.ok(tabsSrc.includes('saveWorkLorebook({ createItem:'));
  assert.ok(tabsSrc.includes('saveWorkLorebook({ patchItem:'));
  assert.ok(tabsSrc.includes('saveWorkRegex({ createItem:'));
  assert.ok(tabsSrc.includes('saveWorkRegex({ patchItem:'));

  // 2. handleImportJson snapshots scope/workId before await
  assert.ok(tabsSrc.includes('const startScope = scopeRef.current;'));
  assert.ok(tabsSrc.includes('const startWorkId = workIdRef.current;'));

  // 3. MemoryTabPanel sync includes mem.revision & summarizeSessionMemory serializes via enqueueWorkMetaSave
  assert.ok(tabsSrc.includes('[sessionId, mem.revision, mem.chunks.length, mem.summarizedUpTo, mem.clearRevision]'));
  assert.ok(storeSrc.includes('要約が中断されました。'));
  assert.ok(storeSrc.includes('findInputRegexLengthError'));

  // 4. ChatStream guards individual play buttons on speaker/length match and offers full-reply fallback
  assert.ok(streamSrc.includes('canMapLinesIndividually'));
  assert.ok(streamSrc.includes('<ChatLinePlay'));
  assert.ok(streamSrc.includes('<ChatReplyPlay'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSummaryPromptMessages,
  clearMemoryConfig,
  DEFAULT_MEMORY_CONFIG,
  formatMemoryPromptBlock,
  getNextSummarySlice,
  loadMemoryConfig,
  parseSummaryResponse,
  retrieveMemoryChunks,
  saveMemoryConfig,
} from '../src/core/longTermMemory.ts';
import {
  exportRegexRulesJson,
  parseImportedRegexJson,
} from '../src/core/regexEngine.ts';
import {
  exportLorebookJson,
  parseImportedLorebookJson,
} from '../src/core/lorebook.ts';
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

test('LongTermMemory: config load/save/clear and clamping', () => {
  const st = makeMemoryStorage();
  assert.deepEqual(loadMemoryConfig(st), DEFAULT_MEMORY_CONFIG);
  saveMemoryConfig({
    enabled: true,
    autoSummarize: false,
    summarizerPresetId: 'fast-model',
    chunkSize: 100, // clamped to 30
    recentKeep: 1,  // clamped to 2
    maxInjectChunks: 6,
    tokenBudget: 1600,
  }, st);
  const loaded = loadMemoryConfig(st);
  assert.equal(loaded.enabled, true);
  assert.equal(loaded.autoSummarize, false);
  assert.equal(loaded.summarizerPresetId, 'fast-model');
  assert.equal(loaded.chunkSize, 30);
  assert.equal(loaded.recentKeep, 2);
  assert.equal(loaded.maxInjectChunks, 6);
  clearMemoryConfig(st);
  assert.equal(loadMemoryConfig(st).enabled, false);
});

test('LongTermMemory: hybrid retrieval prioritizes pinned + keyword match and sorts chronologically', () => {
  const memory = {
    summarizedUpTo: 24,
    chunks: [
      { id: 'c1', summary: '時計塔の前でロッビアと出会った。', keywords: ['時計塔', 'ロッビア'], importance: 3, pinned: false, fromIndex: 0, toIndex: 7, createdAt: 100 },
      { id: 'c2', summary: 'みんなでパン屋に行った。', keywords: ['パン屋'], importance: 2, pinned: false, fromIndex: 8, toIndex: 15, createdAt: 200 },
      { id: 'c3', summary: '大事な約束：六時にまた会うこと。', keywords: ['約束', '六時'], importance: 5, pinned: true, fromIndex: 16, toIndex: 23, createdAt: 300 },
    ],
  };

  const retrieved = retrieveMemoryChunks({
    memory,
    recentTexts: ['時計塔の針が動き出した'],
    maxChunks: 2,
    tokenBudget: 1200,
  });

  // c3 is pinned, c1 matches '時計塔'; returned in chronological order (c1 then c3)
  assert.deepEqual(retrieved.map((c) => c.id), ['c1', 'c3']);
  const block = formatMemoryPromptBlock(retrieved);
  assert.match(block, /長期記憶/);
  assert.match(block, /ロッビアと出会った/);
  assert.match(block, /大事な約束/);
});

test('LongTermMemory: getNextSummarySlice, summary prompt, and response parser', () => {
  assert.equal(getNextSummarySlice(10, { summarizedUpTo: 0, chunks: [] }, { chunkSize: 8, recentKeep: 6 }), null);
  const slice = getNextSummarySlice(14, { summarizedUpTo: 0, chunks: [] }, { chunkSize: 8, recentKeep: 6 });
  assert.deepEqual(slice, { fromIndex: 0, toIndex: 7 });

  const msgs = buildSummaryPromptMessages([
    { role: 'user', content: 'おはよう' },
    { role: 'assistant', content: 'ロッビア「おはよう！」' },
  ], '旅人');
  assert.equal(msgs.length, 2);
  assert.match(msgs[1].content, /旅人: おはよう/);

  const parsed = parseSummaryResponse('要約: 朝の挨拶をして時計塔へ向かう約束をした。\nキーワード: 時計塔, 約束, ロッビア');
  assert.equal(parsed.summary, '朝の挨拶をして時計塔へ向かう約束をした。');
  assert.deepEqual(parsed.keywords, ['時計塔', '約束', 'ロッビア']);
});

test('PromptPipeline: injects memoryBlock cleanly with macro expansion', () => {
  const preset = defaultLlmConfig().presets[0];
  const out = buildPromptPipeline({
    preset,
    workName: '六時の鐘',
    script: null,
    stageTagGuide: false,
    history: [],
    userInput: 'ただいま',
    identity: { userName: '旅人', description: '', note: '', isCastRoleplay: false },
    memoryBlock: '【長期記憶】\n- {{user}}は{{char}}で鍵を拾った。',
  });
  assert.ok(out.messages.some((m) => m.role === 'system' && m.content.includes('旅人は六時の鐘で鍵を拾った。')));
});

test('Regex & Lorebook JSON export/import supports Byobu and RisuAI formats', () => {
  // Byobu Regex roundtrip
  const rules = [
    { id: 'r1', name: '思考除去', enabled: true, pattern: '<think>[\\s\\S]*?</think>', replacement: '', flags: 'gi', scopes: ['display', 'tts'], order: 10 },
  ];
  const exportedRx = exportRegexRulesJson(rules);
  const importedRx = parseImportedRegexJson(exportedRx);
  assert.equal(importedRx.length, 1);
  assert.equal(importedRx[0].pattern, '<think>[\\s\\S]*?</think>');
  assert.deepEqual(importedRx[0].scopes, ['display', 'tts']);

  // RisuAI Regex JSON import
  const risuRxJson = JSON.stringify([
    { comment: 'Remove OOC', in: '\\(OOC:.*?\\)', out: '', type: 'editdisplay', flag: 'gi', ableFlag: true },
    { comment: 'Input Fix', in: 'foo', out: 'bar', type: 'editinput', flag: 'g', ableFlag: false },
  ]);
  const parsedRisuRx = parseImportedRegexJson(risuRxJson);
  assert.equal(parsedRisuRx.length, 2);
  assert.equal(parsedRisuRx[0].name, 'Remove OOC');
  assert.equal(parsedRisuRx[0].flags, 'gi');
  assert.deepEqual(parsedRisuRx[0].scopes, ['display']);
  assert.deepEqual(parsedRisuRx[1].scopes, ['input']);

  // Lorebook JSON roundtrip
  const lore = [
    { id: 'l1', name: '時計塔', keys: ['時計塔'], secondaryKeys: ['六時'], content: '古い塔', enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 10 },
  ];
  const exportedLore = exportLorebookJson(lore);
  const importedLore = parseImportedLorebookJson(exportedLore);
  assert.equal(importedLore.length, 1);
  assert.equal(importedLore[0].name, '時計塔');
  assert.deepEqual(importedLore[0].keys, ['時計塔']);
});

test('Phase 3.1b UI & Store wiring: debounced local drafts, JSON import/export buttons, Memory tab, and deleteAll cleanup', () => {
  const tabs = read('src/components/LlmPhase31Tabs.tsx');
  assert.match(tabs, /toLoreDrafts/);
  assert.match(tabs, /scheduleGlobalPersist/);
  assert.match(tabs, /scheduleWorkPatch/);
  assert.match(tabs, /data-regex-import/);
  assert.match(tabs, /data-regex-export/);
  assert.match(tabs, /data-lore-import/);
  assert.match(tabs, /data-lore-export/);
  assert.match(tabs, /export const MemoryTabPanel/);
  assert.match(tabs, /data-memory-summarize-btn/);

  const modal = read('src/components/LlmSettingsModal.tsx');
  assert.match(modal, /data-llm-tab="memory"/);
  assert.match(modal, /<MemoryTabPanel key=\{sessionId\} \/>/);

  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /enqueueWorkMetaSave/);
  assert.match(store, /clearMemoryConfig\(\)/);
  assert.match(store, /summarizeSessionMemory:/);
});

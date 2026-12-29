/**
 * Long-Term Memory System (HypaMemory-equivalent, Phase 3.1b).
 *
 * Browser-only, zero external embedding server required:
 * - Periodically compresses older chat turns into concise `MemoryChunk` summaries
 *   using either the active LLM preset or a user-selected lighter summarizer preset.
 * - Retrieves relevant memories via hybrid scoring:
 *   pinned (always first) + keyword overlap + importance + recency,
 *   then orders selected memories chronologically within a strict token budget.
 * - Memory chunks are stored per-session on `SessionRecord.memory` in IndexedDB;
 *   global memory settings live in `byobu:memory-config:v1` (cleared by `deleteAll`).
 */

import { storeSetting } from './browserLocalStorage.ts';
import { estimateTokens } from './lorebook.ts';
import type { ChatApiMessage } from './llmConfig.ts';

export const MEMORY_CONFIG_STORAGE_KEY = 'byobu:memory-config:v1';

export type MemoryChunk = {
  id: string;
  summary: string;
  keywords: string[];
  importance: number; // 1..5
  pinned: boolean;
  fromIndex: number;
  toIndex: number;
  createdAt: number;
  /** A summary of which only one message is left; without this it would pass for a memo. */
  single?: true;
};

/** Written by hand: belongs to no message, and stays when messages go. */
export const isMemo = (c: Pick<MemoryChunk, 'fromIndex' | 'toIndex' | 'single'>): boolean => c.fromIndex === c.toIndex && !c.single;

export type SessionMemoryState = {
  revision?: number;
  clearRevision?: number;
  summarizedUpTo: number;
  chunks: MemoryChunk[];
};

export type MemoryConfig = {
  enabled: boolean;
  autoSummarize: boolean;
  summarizerPresetId: string; // '' = use active chat preset
  chunkSize: number;          // messages per summary batch (default 8)
  recentKeep: number;         // recent messages kept unsummarized (default 6)
  maxInjectChunks: number;    // max chunks injected per turn (default 4)
  tokenBudget: number;        // max tokens for injected memory block (default 1200)
};

export const DEFAULT_MEMORY_CONFIG: MemoryConfig = {
  enabled: false,
  autoSummarize: true,
  summarizerPresetId: '',
  chunkSize: 8,
  recentKeep: 6,
  maxInjectChunks: 4,
  tokenBudget: 1200,
};

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadMemoryConfig(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): MemoryConfig {
  const st = getStorage(storage);
  if (!st) return { ...DEFAULT_MEMORY_CONFIG };
  try {
    const raw = st.getItem(MEMORY_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MEMORY_CONFIG };
    const p = JSON.parse(raw);
    const clamp = (v: unknown, lo: number, hi: number, fallback: number) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : fallback;
    return {
      enabled: p?.enabled === true,
      autoSummarize: p?.autoSummarize !== false,
      summarizerPresetId: typeof p?.summarizerPresetId === 'string' ? p.summarizerPresetId.trim() : '',
      chunkSize: clamp(p?.chunkSize, 4, 30, DEFAULT_MEMORY_CONFIG.chunkSize),
      recentKeep: clamp(p?.recentKeep, 2, 24, DEFAULT_MEMORY_CONFIG.recentKeep),
      maxInjectChunks: clamp(p?.maxInjectChunks, 1, 12, DEFAULT_MEMORY_CONFIG.maxInjectChunks),
      tokenBudget: clamp(p?.tokenBudget, 200, 8192, DEFAULT_MEMORY_CONFIG.tokenBudget),
    };
  } catch {
    return { ...DEFAULT_MEMORY_CONFIG };
  }
}

/** False if the browser would not store it. */
export function saveMemoryConfig(
  config: MemoryConfig,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): boolean {
  const clean: MemoryConfig = {
    enabled: !!config.enabled,
    autoSummarize: config.autoSummarize !== false,
    summarizerPresetId: typeof config.summarizerPresetId === 'string' ? config.summarizerPresetId.trim() : '',
    chunkSize: Math.max(4, Math.min(30, Math.round(config.chunkSize || DEFAULT_MEMORY_CONFIG.chunkSize))),
    recentKeep: Math.max(2, Math.min(24, Math.round(config.recentKeep || DEFAULT_MEMORY_CONFIG.recentKeep))),
    maxInjectChunks: Math.max(1, Math.min(12, Math.round(config.maxInjectChunks || DEFAULT_MEMORY_CONFIG.maxInjectChunks))),
    tokenBudget: Math.max(200, Math.min(8192, Math.round(config.tokenBudget || DEFAULT_MEMORY_CONFIG.tokenBudget))),
  };
  if (storage === undefined) return storeSetting(MEMORY_CONFIG_STORAGE_KEY, JSON.stringify(clean));
  try { storage?.setItem(MEMORY_CONFIG_STORAGE_KEY, JSON.stringify(clean)); return !!storage; } catch { return false; }
}

export function clearMemoryConfig(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.removeItem(MEMORY_CONFIG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function normalizeSessionMemory(
  raw: SessionMemoryState | null | undefined,
  allowEmptySummary = false,
): SessionMemoryState {
  if (!raw || typeof raw !== 'object') {
    return { revision: 0, clearRevision: 0, summarizedUpTo: 0, chunks: [] };
  }
  const chunks: MemoryChunk[] = Array.isArray(raw.chunks)
    ? raw.chunks
        .filter((c) => c && typeof c === 'object' && typeof c.summary === 'string' && (allowEmptySummary || c.summary.trim()))
        .map((c, i) => ({
          id: typeof c.id === 'string' && c.id ? c.id : `mem_${i + 1}`,
          summary: c.summary.trim(),
          keywords: Array.isArray(c.keywords)
            ? c.keywords.map((k) => String(k).trim()).filter(Boolean)
            : [],
          importance:
            typeof c.importance === 'number' && Number.isFinite(c.importance)
              ? Math.max(1, Math.min(5, Math.round(c.importance)))
              : 3,
          pinned: c.pinned === true,
          fromIndex: typeof c.fromIndex === 'number' && Number.isFinite(c.fromIndex) ? Math.max(0, Math.round(c.fromIndex)) : 0,
          toIndex: typeof c.toIndex === 'number' && Number.isFinite(c.toIndex) ? Math.max(0, Math.round(c.toIndex)) : 0,
          createdAt: typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) ? c.createdAt : Date.now(),
          ...(c.single === true ? { single: true as const } : {}),
        }))
    : [];
  const summarizedUpTo =
    typeof raw.summarizedUpTo === 'number' && Number.isFinite(raw.summarizedUpTo)
      ? Math.max(0, Math.round(raw.summarizedUpTo))
      : 0;
  const revision =
    typeof raw.revision === 'number' && Number.isFinite(raw.revision)
      ? Math.max(0, Math.round(raw.revision))
      : 0;
  const clearRevision =
    typeof raw.clearRevision === 'number' && Number.isFinite(raw.clearRevision)
      ? Math.max(0, Math.round(raw.clearRevision))
      : 0;
  return { revision, clearRevision, summarizedUpTo, chunks };
}

/**
 * Extract simple search tokens (CJK runs >=2 chars and Latin/digit words >=2 chars).
 */
export function extractSearchTerms(text: string): string[] {
  if (!text) return [];
  const matches = text.toLowerCase().match(/[\u3040-\u30ff\u3400-\u9fff]{2,}|[a-z0-9_]{2,}/g) ?? [];
  return [...new Set(matches)];
}

/**
 * Retrieve the most relevant long-term memory chunks for the current turn.
 * Pinned memories are always included first; remaining chunks are ranked by
 * hybrid score (keyword overlap + importance + recency) and returned in
 * chronological order within `tokenBudget`.
 */
export function retrieveMemoryChunks(args: {
  memory: SessionMemoryState | null | undefined;
  recentTexts: ReadonlyArray<string>;
  maxChunks?: number;
  tokenBudget?: number;
  /** Leave out what was summarized from this message on. Memos written by hand stay. */
  before?: number;
}): MemoryChunk[] {
  const { memory, recentTexts, maxChunks = 4, tokenBudget = 1200, before = Infinity } = args;
  const norm = normalizeSessionMemory(memory);
  norm.chunks = norm.chunks.filter((c) => c.toIndex < before || isMemo(c));
  if (!norm.chunks.length) return [];

  const queryText = recentTexts.slice(-4).join('\n');
  const queryLower = queryText.toLowerCase();
  const queryTerms = extractSearchTerms(queryText);

  const pinned = norm.chunks.filter((c) => c.pinned);
  const unpinned = norm.chunks.filter((c) => !c.pinned);
  const chronoUnpinned = [...unpinned].sort((a, b) => a.fromIndex - b.fromIndex || a.createdAt - b.createdAt);
  const recencyRank = new Map<string, number>();
  chronoUnpinned.forEach((c, i) => recencyRank.set(c.id, i));

  const scored = unpinned.map((chunk) => {
    let score = chunk.importance * 1.5;
    // Recency bonus (0..2) based on chronological order (fromIndex/createdAt), independent of array position
    const rank = recencyRank.get(chunk.id) ?? 0;
    score += unpinned.length > 1 ? (rank / (unpinned.length - 1)) * 2 : 1;
    // Keyword match bonus
    for (const kw of chunk.keywords) {
      const k = kw.toLowerCase();
      if (k && queryLower.includes(k)) score += 4;
    }
    // Summary term overlap
    const sumLower = chunk.summary.toLowerCase();
    for (const term of queryTerms) {
      if (sumLower.includes(term)) score += 1.5;
    }
    return { chunk, score };
  });

  scored.sort((a, b) => b.score - a.score);

  const chosen: MemoryChunk[] = [];
  let usedTokens = 0;

  for (const c of pinned) {
    const cost = estimateTokens(c.summary) + 6;
    if (usedTokens + cost > tokenBudget && chosen.length > 0) continue;
    chosen.push(c);
    usedTokens += cost;
  }

  for (const item of scored) {
    if (chosen.length >= Math.max(maxChunks, pinned.length)) break;
    const cost = estimateTokens(item.chunk.summary) + 6;
    if (usedTokens + cost > tokenBudget && chosen.length > 0) continue;
    chosen.push(item.chunk);
    usedTokens += cost;
  }

  // Present selected memories in chronological order
  return chosen.sort((a, b) => a.fromIndex - b.fromIndex || a.createdAt - b.createdAt);
}

export function formatMemoryPromptBlock(chunks: ReadonlyArray<MemoryChunk>): string {
  if (!chunks.length) return '';
  const lines = chunks.map((c) => `- ${c.summary}`);
  return ['【長期記憶（これまでの重要な出来事・関係性）】', ...lines].join('\n');
}

/**
 * Determine whether a session has enough unsummarized messages to create a new summary chunk.
 */
export function getNextSummarySlice(
  totalMessages: number,
  memory: SessionMemoryState | null | undefined,
  config: Pick<MemoryConfig, 'chunkSize' | 'recentKeep'>,
): { fromIndex: number; toIndex: number } | null {
  const norm = normalizeSessionMemory(memory);
  const start = Math.min(norm.summarizedUpTo, totalMessages);
  const availableEnd = totalMessages - Math.max(0, config.recentKeep);
  if (availableEnd - start < Math.max(2, config.chunkSize)) return null;
  const end = Math.min(availableEnd, start + config.chunkSize);
  return { fromIndex: start, toIndex: end - 1 };
}

/**
 * Build summarization prompt messages for the LLM.
 */
export function buildSummaryPromptMessages(
  slice: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  userName = 'You',
): ChatApiMessage[] {
  const transcript = slice
    .map((m) => `${m.role === 'user' ? userName : '登場人物'}: ${m.content.trim()}`)
    .join('\n\n');
  return [
    {
      role: 'system',
      content: [
        'あなたは物語の長期記憶を記録する書記です。',
        '与えられた会話ログから、今後の展開に必要な出来事・約束・感情の変化・場所・アイテムを簡潔な日本語（150〜300文字程度）で要約してください。',
        '出力形式は以下の2行のみにしてください：',
        '要約: <要約本文>',
        'キーワード: <カンマ区切りの重要語句 3〜6個>',
      ].join('\n'),
    },
    {
      role: 'user',
      content: transcript,
    },
  ];
}

/**
 * Parse LLM summary output into `{ summary, keywords }`.
 */
export function parseSummaryResponse(raw: string): { summary: string; keywords: string[] } {
  const text = String(raw ?? '').trim();
  if (!text) return { summary: '', keywords: [] };
  const sumMatch = /要約\s*[:：]\s*([\s\S]*?)(?=\n\s*キーワード\s*[:：]|$)/i.exec(text);
  const kwMatch = /キーワード\s*[:：]\s*(.+)$/im.exec(text);
  const summary = (sumMatch ? sumMatch[1] : text).replace(/\s+/g, ' ').trim();
  const keywords = kwMatch
    ? kwMatch[1]
        .split(/[,、・\s]+/)
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 8)
    : extractSearchTerms(summary).slice(0, 6);
  return { summary, keywords };
}

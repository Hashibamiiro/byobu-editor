/**
 * Long-Term Memory System (Phase 3.1b).
 *
 * Browser-only, zero external embedding server required:
 * - Periodically compresses older chat turns into concise `MemoryChunk` summaries
 *   using either the active LLM preset or a user-selected lighter summarizer preset.
 * - Retrieves relevant memories via hybrid scoring:
 *   pinned (always first) + words in common + importance + recency,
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

/** So much of a word in common is enough: one that is in five of six memories, or in two of eight and was said just before. */
const ENOUGH = 0.15;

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

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** Hiragana alone: among the short ones are names and things (ねこ, ゆき), and the particles and endings of every sentence. */
const KANA = /^[\u3040-\u309f\u30fc]+$/;
/** In every sentence, whatever it is about. */
const COMMON = new Set(('こと もの ため とき ところ よう ほう ほど だけ まで から より ので のに けど けれど でも って とか など なら たら れば では じゃ には とは への での しか かも かな よね だよ だね さん くん ちゃん さま '
  + 'です ます まし ました ませ ません でし でした だっ だった てる てた てて いる いた いて ある あっ あった する した して しよう なる なっ なった ない なく なかっ れる られ せる させ たい たく くる きた いく いっ いう いい よう みる みた みて やっ やる できる '
  + 'これ それ あれ どれ ここ そこ どこ あそこ この その あの どの こう そう どう ああ なに なん だれ いつ また もう まだ すぐ ずっと とても ちょっと もっと そして それで だから べた べる うん ううん ええ はい いや おい ねえ あと まあ ほら '
  + '事 物 時 今 何 誰 前 後 人 中 方 私 僕 俺 君 話 話し 話す 話そ 言う 言っ 言葉 思う 思っ 思い 覚え 見る 見 見て 見た 行く 行こ 行っ 行 来る 来 出 入 持 聞 知 使 待 会 '
  + 'the an and or but if of in on at to by for with from as so that this these those there here then than it its is am are was were be been do does did have has had will would can could should may might must not no yes i me my you your he him his she her we us our they them their what when where who why how which some any all just also very much more about into over after before up out').split(' '));
/** As it is compared: wide and narrow letters are the same, and so are ネコ and ねこ. */
const plain = (text: string): string => text.normalize('NFKC').toLowerCase();
const inHiragana = (text: string): string => text.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;

/** The words of a text that it can be found by. Japanese and Chinese are written without spaces: "前に喫茶店で話した" has 喫茶店 in it. */
export function extractSearchTerms(text: string): string[] {
  if (!text) return [];
  const lower = plain(text);
  // Without a dictionary, every two letters that follow each other.
  const words = segmenter ? Array.from(segmenter.segment(lower)).filter((s) => s.isWordLike).map((s) => s.segment)
    : (lower.match(/[\u3040-\u30ff\u3400-\u9fff]{2,}|[\uac00-\ud7af]{2,}|[a-z0-9_]{2,}/g) ?? []).flatMap((run) => (CJK.test(run) ? Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2)) : [run]));
  return [...new Set(words.filter((w) => !COMMON.has(w) && !COMMON.has(inHiragana(w)) && (KANA.test(inHiragana(w)) ? w.length > (segmenter ? 1 : 2) : w.length > 1 || /[\u3400-\u9fff]/.test(w))))];
}

/** 走った and 走る, 食べた and 食べよう: the letter that stays the same, marked, so that it is only compared with that of another verb. */
const STEM = '~';
const stemsOf = (words: readonly string[]): string[] => words.flatMap((w) => { const kanji = /^([\u3400-\u9fff])[\u3041-\u309f]*$/.exec(w)?.[1]; return kanji && !COMMON.has(w) && !COMMON.has(kanji) ? [kanji + STEM] : []; });

/** Where the words of a text begin and end, looked up once for each text. */
type Spoken = { text: string; letters: string; ends: ReadonlySet<number> | null };
const spoken = (text: string): Spoken => ({ text, letters: inHiragana(text), ends: segmenter ? new Set([0, ...Array.from(segmenter.segment(text), (s) => s.index + s.segment.length)]) : null });
const KATAKANA = /[ァ-ヺー]/;
/** Made of letters that are words by themselves as well: これはな has no はな in it, and 寂しさよ no さよ. */
const PARTICLES = /^[はがをにでへとものやかねよなさ]+$/;
/** What may follow a name or a thing. */
const FOLLOWS = /^(?:$|[^\u3041-\u309f]|[はがをにへともや]|の|で|か|だ(?![しすさせ])|って|じゃ|さん|さま|くん|ちゃん|たち|なら|まで|より|しか|みたい|ほど|ありがと|[よねなさ](?![\u3041-\u309f]))/;
/** ... and, unless it is made of particles, also this: けがした, ねこいる？ */
const DOES = /^(?:し[たてなち]|する|い[るたな]|ない|なか)/;
/** Nobody says これはなが: after these it is a name or a thing, whatever stands before it. */
const CASE = /^[がをにのとではも]/;
/** So may that before it: あのはな, 赤いはな, おはな. */
const BEFORE = /(?:^|[^\u3041-\u309f\u30a1-\u30ff\u3400-\u9fffa-z0-9]|[^\u3041-\u309f]い|[\u3041-\u309f]い|お|の|な|ねえ|ねぇ)$/;
/**
 * Whether a word in kana is in a text. Written in kana alone it is often told apart wrongly (け|が, ね|こと), so for short ones it is
 * looked at what stands around them. Some can be read in two ways; then it is rather not found than found in every other sentence.
 */
function hasKana({ text, letters, ends }: Spoken, word: string): boolean {
  for (let at = letters.indexOf(word); at >= 0; at = letters.indexOf(word, at + 1)) {
    const end = at + word.length, alone = !!ends && ends.has(at) && ends.has(end);
    // A part of a longer word in katakana is another thing: カフェイン, バドミントン.
    if (KATAKANA.test(text[at])) { if (alone || !(KATAKANA.test(text[at - 1] ?? '') || KATAKANA.test(text[end] ?? ''))) return true; continue; }
    if (word.length > 2) return true;
    if (ends && !ends.has(at)) continue;
    const after = letters.slice(end, end + 4), before = letters.slice(Math.max(0, at - 3), at);
    if (!PARTICLES.test(word)) {
      if (FOLLOWS.test(after) || DOES.test(after)) return true;
    } else if (FOLLOWS.test(after) && (BEFORE.test(before) || (CASE.test(after) && !/^(?:な[にのん]|もの)/.test(word.at(-1) + after)))) return true;
  }
  return false;
}

/**
 * The long-term memories for the next reply, in the order in which they happened, within `tokenBudget`. Pinned ones come first. Then
 * those that what is being talked about reminds of: a word counts for more the fewer memories it is in, so that the name of the
 * main character, which is in all of them, decides nothing. The latest one stays as the way to what was said just before. Others
 * are left out unless they are important: they would only lead away from the subject.
 */
export const retrieveMemoryChunks = (args: MemoryQuery): MemoryChunk[] => findMemories(args).map((x) => x.chunk);

/** Why a memory goes along: `by` are the words it was found by. */
export type FoundMemory = { chunk: MemoryChunk; why: 'pinned' | 'words' | 'important' | 'latest'; by: string[] };
export type MemoryQuery = {
  memory: SessionMemoryState | null | undefined;
  recentTexts: ReadonlyArray<string>;
  maxChunks?: number;
  tokenBudget?: number;
  /** Leave out what was summarized from this message on. Memos written by hand stay. */
  before?: number;
};
export function findMemories(args: MemoryQuery): FoundMemory[] {
  const { memory, recentTexts, maxChunks = 4, tokenBudget = 1200, before = Infinity } = args;
  const norm = normalizeSessionMemory(memory);
  norm.chunks = norm.chunks.filter((c) => c.toIndex < before || isMemo(c));
  if (!norm.chunks.length) return [];

  // What was said last counts in full, what came before it about a third.
  const EARLIER = 0.35, texts = recentTexts.slice(-4).map(plain);
  const asked = new Map<string, number>();
  texts.forEach((text, i) => { const terms = extractSearchTerms(text); for (const term of [...terms, ...stemsOf(terms)]) asked.set(term, Math.max(asked.get(term) ?? 0, i === texts.length - 1 ? 1 : EARLIER)); });
  const told = new Map(norm.chunks.map((c) => {
    const text = plain([c.summary, ...c.keywords].join('\n'));
    const terms = extractSearchTerms(text), words = [...terms, ...c.keywords.map(plain)].map(inHiragana);
    return [c.id, { ...spoken(text), words: new Set([...words, ...stemsOf(terms)]), kana: words.filter((w) => KANA.test(w)) }] as const;
  }));
  const said = [...told.values()];
  // Three letters of hiragana are found within other words all the time; they have to be a word there as well.
  const has = (x: Spoken & { words: ReadonlySet<string> }, term: string) => {
    const kana = inHiragana(term);
    return x.words.has(kana) || (KANA.test(kana) ? !(KANA.test(term) && term.length === 3) && hasKana(x, kana) : x.text.includes(term));
  };
  const heard = texts.map(spoken);
  /** From nearly 0, in all of them, to 1, in this one alone. */
  const rare = (term: string) => { const n = said.filter((x) => has(x, term)).length; return n ? Math.log((said.length + 1) / n) / Math.log(said.length + 1) : 0; };
  const worth = new Map([...asked].map(([term, weight]) => [term, weight * rare(term)])), counted = new Set([...worth.keys()].map(inHiragana));

  const pinned = norm.chunks.filter((c) => c.pinned);
  const unpinned = norm.chunks.filter((c) => !c.pinned);
  const chronoUnpinned = [...unpinned].sort((a, b) => a.fromIndex - b.fromIndex || a.createdAt - b.createdAt);
  const recencyRank = new Map<string, number>();
  chronoUnpinned.forEach((c, i) => recencyRank.set(c.id, i));

  const latest = chronoUnpinned.at(-1), asking = texts.some((text) => text.trim());
  const scored = unpinned.map((chunk) => {
    const text = told.get(chunk.id)!, by: string[] = [];
    // However much was said before, it does not outweigh a word of what was said last.
    let now = 0, earlier = 0;
    const count = (weight: number, value: number) => { if (weight === 1) now += value; else earlier += value; };
    for (const [term, value] of worth) {
      if (value <= 0 || !has(text, term)) continue;
      // The verb itself, in the same form, has counted already.
      if (term.endsWith(STEM)) { if (by.some((x) => x.startsWith(term[0]))) continue; by.push(term[0]); } else by.push(term);
      count(asked.get(term)!, value);
    }
    // A keyword may have been told apart otherwise than in the sentence. What its words have counted for is not counted twice.
    for (const kw of new Set([...chunk.keywords.map(plain), ...text.kana])) {
      const kana = inHiragana(kw), inKana = KANA.test(kana);
      if (counted.has(kana) || COMMON.has(kw) || COMMON.has(kana) || (inKana && kana.length < 2)) continue;
      const said = (x: Spoken) => (inKana ? hasKana(x, kana) : x.text.includes(kw)), weight = heard.length && said(heard.at(-1)!) ? 1 : heard.some(said) ? EARLIER : 0;
      if (!weight) continue;
      const more = weight * rare(kw) - [...worth].reduce((sum, [term, value]) => (kana.includes(inHiragana(term)) ? sum + value : sum), 0);
      if (more > 0) { count(weight, more); by.push(kw); }
    }
    const about = now + Math.min(earlier, 0.6);
    const rank = recencyRank.get(chunk.id) ?? 0;
    return { chunk, by, about, score: about * 6 + chunk.importance * 0.5 + (unpinned.length > 1 ? rank / (unpinned.length - 1) : 1) };
  }).filter((x) => !asking || x.about > ENOUGH || x.chunk === latest || x.chunk.importance >= 5);

  scored.sort((a, b) => b.score - a.score);
  // The latest one has a place as soon as there are two.
  const places = Math.max(maxChunks, pinned.length) - pinned.length, last = scored.findIndex((x) => x.chunk === latest);
  if (places > 1 && last >= places) scored.splice(places - 1, 0, ...scored.splice(last, 1));

  const chosen: FoundMemory[] = [];
  let usedTokens = 0;

  for (const c of pinned) {
    const cost = estimateTokens(c.summary) + 6;
    if (usedTokens + cost > tokenBudget && chosen.length > 0) continue;
    chosen.push({ chunk: c, why: 'pinned', by: [] });
    usedTokens += cost;
  }

  for (const item of scored) {
    if (chosen.length >= Math.max(maxChunks, pinned.length)) break;
    const cost = estimateTokens(item.chunk.summary) + 6;
    if (usedTokens + cost > tokenBudget && chosen.length > 0) continue;
    chosen.push({ chunk: item.chunk, by: item.by, why: asking && item.about > ENOUGH ? 'words' : item.chunk.importance >= 5 ? 'important' : 'latest' });
    usedTokens += cost;
  }

  // Present selected memories in chronological order
  return chosen.sort((a, b) => a.chunk.fromIndex - b.chunk.fromIndex || a.chunk.createdAt - b.chunk.createdAt);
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
        'キーワード: <カンマ区切り。重要語句3〜6個と、あとで別の言い方をされても思い出せるように、その言い換えやひらがなの書き方2〜4個（例：喫茶店なら、カフェ、きっさてん）>',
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
        .slice(0, 12)
    : extractSearchTerms(summary).slice(0, 6);
  return { summary, keywords };
}

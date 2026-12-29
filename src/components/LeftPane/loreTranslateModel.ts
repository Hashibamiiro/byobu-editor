/**
 * Pure planning helpers for translating lorebook entries.
 *
 * - Only entry content is sent for translation; names stay as speaker labels.
 * - Trigger keys are never removed: a saved update carries only additions.
 * - Saved glossary terms are shared as source/target pairs (readings are never
 *   included) and can suggest optional target-language trigger keys when a
 *   term's source matches one of the entry's original keys.
 */

import {
  TRANSLATION_MAX_NOTES_CHARS,
  parseTranslation,
  translationPrompt,
  validTranslation,
} from '../../core/translation.ts';
import {relevantTerms, translationNotes, type TermPair} from '../../core/termSelection.ts';
import type {LorebookEntry} from '../../core/lorebook.ts';

export type LoreRow = {index: number; text: string; speaker: string};

export type LoreUpdate = {index: number; content: string; keys: string[]};

export type LoreDraft = {
  index: number;
  name: string;
  source: string;
  content: string;
  originalKeys: string[];
  suggestions: string[];
  chosen: string[];
  manual: string;
};

export type TermLike = {source?: unknown; target?: unknown; reading?: unknown};

export const LORE_EMPTY_SELECTION = '翻訳するロアを選択してください。';
export const LORE_PROMPT_TOO_LONG = '選択したロアが長すぎます（最大200件・各12,000文字・合計50,000文字）。';
export const LORE_TERMS_TOO_LONG = '用語と追加指定が長すぎます。範囲を狭めるか用語を外してください。';
export const LORE_BAD_REPLY = '翻訳結果の番号・形式・変数を確認してください。';
export const LORE_BAD_CONTENT = '原文のプレースホルダー・マクロ・改行を保ってください。';

export function normalizeKey(value: unknown): string {
  return typeof value === 'string' ? value.trim().normalize('NFKC').toLowerCase() : '';
}

/**
 * Share only source/target strings, never readings or extra stored fields.
 * Later entries with the same normalized source override earlier ones.
 */
export function sharedTermPairs(terms: ReadonlyArray<TermLike> | null | undefined): TermPair[] {
  const bySource = new Map<string, TermPair>();
  for (const term of Array.isArray(terms) ? terms : []) {
    if (!term || typeof term !== 'object') continue;
    const source = typeof term.source === 'string' ? term.source.trim() : '';
    const target = typeof term.target === 'string' ? term.target.trim() : '';
    const key = normalizeKey(source);
    if (!key || !target) continue;
    bySource.set(key, {source, target});
  }
  return Array.from(bySource.values());
}

export function selectableLoreIndexes(entries: ReadonlyArray<LorebookEntry>): number[] {
  const out: number[] = [];
  entries.forEach((entry, index) => {
    if (entry && typeof entry.content === 'string' && entry.content.trim().length > 0) out.push(index);
  });
  return out;
}

export function loreRows(
  entries: ReadonlyArray<LorebookEntry>,
  selected: ReadonlySet<number> | ReadonlyArray<number>,
): LoreRow[] {
  const chosen = selected instanceof Set ? selected : new Set(selected);
  const rows: LoreRow[] = [];
  entries.forEach((entry, index) => {
    if (!chosen.has(index)) return;
    if (!entry || typeof entry.content !== 'string' || !entry.content.trim()) return;
    const name =
      typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : `#${index + 1}`;
    rows.push({index, text: entry.content, speaker: name});
  });
  return rows;
}

export type LorePromptResult = {
  rows: LoreRow[];
  prompt: string;
  error: string;
  relevant: TermPair[];
};

/**
 * Build the external/API translation prompt for the selected entries.
 * Only content (as row text) and the entry name (as speaker) are embedded.
 */
export function buildLorePrompt(
  entries: ReadonlyArray<LorebookEntry>,
  selected: ReadonlySet<number> | ReadonlyArray<number>,
  terms: ReadonlyArray<TermLike> | null | undefined,
  target: string,
  language: string,
  notes: string,
): LorePromptResult {
  const rows = loreRows(entries, selected);
  if (rows.length === 0) {
    return {rows, prompt: '', error: LORE_EMPTY_SELECTION, relevant: []};
  }
  const relevant = relevantTerms(sharedTermPairs(terms), rows);
  const cleanNotes = typeof notes === 'string' ? notes.trim() : '';
  const mergedNotes = translationNotes(cleanNotes, relevant);
  if (mergedNotes.length > TRANSLATION_MAX_NOTES_CHARS) {
    return {rows, prompt: '', error: LORE_TERMS_TOO_LONG, relevant};
  }
  try {
    const prompt = translationPrompt(rows, target, language, mergedNotes);
    return {rows, prompt, error: '', relevant};
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    return {
      rows,
      prompt: '',
      error: message.includes('notes_too_long') ? LORE_TERMS_TOO_LONG : LORE_PROMPT_TOO_LONG,
      relevant,
    };
  }
}

export function parseLoreReply(reply: string, rows: LoreRow[]): string[] {
  return parseTranslation(reply, rows);
}

/**
 * Optional target-language trigger key suggestions: a glossary term whose
 * source matches one of the entry's original keys proposes its target, unless
 * that target is already an original key or already suggested.
 */
export function suggestTriggerKeys(
  entry: Pick<LorebookEntry, 'keys'> | null | undefined,
  terms: ReadonlyArray<TermLike> | null | undefined,
): string[] {
  const originalKeys = Array.isArray(entry?.keys)
    ? entry.keys.filter((key): key is string => typeof key === 'string')
    : [];
  const originals = new Set(originalKeys.map(normalizeKey));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const {source, target} of sharedTermPairs(terms)) {
    if (!originals.has(normalizeKey(source))) continue;
    const key = target.trim();
    const norm = normalizeKey(key);
    if (!key || !norm || originals.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push(key);
  }
  return out;
}

export function createLoreDrafts(
  entries: ReadonlyArray<LorebookEntry>,
  rows: ReadonlyArray<LoreRow>,
  texts: ReadonlyArray<string> | null | undefined,
  terms: ReadonlyArray<TermLike> | null | undefined,
): LoreDraft[] {
  if (!Array.isArray(texts) || texts.length !== rows.length) return [];
  const drafts: LoreDraft[] = [];
  rows.forEach((row, i) => {
    const entry = entries[row.index];
    if (!entry) return;
    const value = texts[i];
    const originalKeys = Array.isArray(entry.keys)
      ? entry.keys.filter((key): key is string => typeof key === 'string')
      : [];
    drafts.push({
      index: row.index,
      name: row.speaker,
      source: row.text,
      content: typeof value === 'string' ? value : row.text,
      originalKeys,
      suggestions: suggestTriggerKeys(entry, terms),
      chosen: [],
      manual: '',
    });
  });
  return drafts;
}

export function splitAddedKeys(raw: unknown): string[] {
  return String(raw ?? '')
    .split(/[,、\n]/)
    .map((key) => key.trim())
    .filter(Boolean);
}

/** Effective trigger-key additions: chosen suggestions + manual input, minus existing keys/duplicates. */
export function effectiveAddedKeys(draft: LoreDraft): string[] {
  const originals = new Set(draft.originalKeys.map(normalizeKey));
  const out: string[] = [];
  const seen = new Set<string>();
  const candidates = [
    ...(Array.isArray(draft.chosen) ? draft.chosen : []),
    ...splitAddedKeys(draft.manual),
  ];
  for (const candidate of candidates) {
    const key = typeof candidate === 'string' ? candidate.trim() : '';
    const norm = normalizeKey(key);
    if (!key || !norm || originals.has(norm) || seen.has(norm)) continue;
    seen.add(norm);
    out.push(key);
  }
  return out;
}

export function draftValid(draft: LoreDraft): boolean {
  return validTranslation(draft.source, draft.content);
}

export type LoreDraftBaseline = {
  content: string;
  chosen: string[];
  manual: string;
};

/** Snapshot of the machine-generated state right after a draft was created. */
export function loreDraftBaseline(draft: LoreDraft): LoreDraftBaseline {
  return {
    content: draft.content,
    chosen: Array.isArray(draft.chosen) ? [...draft.chosen] : [],
    manual: draft.manual,
  };
}

/** True when the reviewer changed text, picked suggestions, or typed key additions. */
export function loreDraftTouched(draft: LoreDraft, baseline: LoreDraftBaseline | undefined): boolean {
  if (!baseline) return false;
  if (draft.content !== baseline.content) return true;
  if (draft.manual !== baseline.manual) return true;
  const chosen = Array.isArray(draft.chosen) ? draft.chosen : [];
  if (chosen.length !== baseline.chosen.length) return true;
  return chosen.some((key, index) => key !== baseline.chosen[index]);
}

/**
 * Merge a retry result into previous lore drafts.
 *
 * Failed rows keep their previous draft. Successful rows also keep the
 * previous draft when the reviewer touched its text or key additions; only
 * untouched rows are replaced by the new machine translation.
 */
export function retainLoreDraftsOnRetry(args: {
  previous: ReadonlyArray<LoreDraft>;
  baselines: ReadonlyMap<number, LoreDraftBaseline>;
  next: ReadonlyArray<LoreDraft>;
  failed: ReadonlySet<number>;
  skipped?: ReadonlySet<number>;
}): {drafts: LoreDraft[]; baselines: Map<number, LoreDraftBaseline>; kept: number[]; userKept: number[]} {
  const prevByIndex = new Map(args.previous.map((draft) => [draft.index, draft]));
  const baselines = new Map(args.baselines);
  const drafts: LoreDraft[] = [];
  const kept: number[] = [];
  // Rows the reviewer touched; failures and PLaMo skips have their own notices.
  const userKept: number[] = [];
  args.next.forEach((draft, rowIndex) => {
    const prev = prevByIndex.get(draft.index);
    const protectedRow = !!prev && (
      args.failed.has(rowIndex)
      || args.skipped?.has(rowIndex) === true
      || loreDraftTouched(prev, args.baselines.get(draft.index))
    );
    if (protectedRow && prev) {
      drafts.push(prev);
      kept.push(draft.index);
      if (loreDraftTouched(prev, args.baselines.get(draft.index))) userKept.push(draft.index);
    } else {
      drafts.push(draft);
      baselines.set(draft.index, loreDraftBaseline(draft));
    }
  });
  const present = new Set(drafts.map((draft) => draft.index));
  for (const index of Array.from(baselines.keys())) {
    if (!present.has(index)) baselines.delete(index);
  }
  return {drafts, baselines, kept, userKept};
}

export function draftChanged(draft: LoreDraft): boolean {
  return draft.content !== draft.source || effectiveAddedKeys(draft).length > 0;
}

export function validateLoreDrafts(drafts: ReadonlyArray<LoreDraft>): {
  invalid: boolean;
  updates: LoreUpdate[];
} {
  let invalid = false;
  const updates: LoreUpdate[] = [];
  for (const draft of drafts) {
    if (!draftValid(draft)) {
      invalid = true;
      continue;
    }
    if (!draftChanged(draft)) continue;
    updates.push({
      index: draft.index,
      content: draft.content,
      keys: effectiveAddedKeys(draft),
    });
  }
  return {invalid, updates};
}

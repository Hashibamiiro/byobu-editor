/**
 * Safe import helpers for SillyTavern standalone World Info JSON and past chat
 * JSONL files.
 *
 * This module is deliberately pure: it performs no network access, no dynamic
 * code evaluation and no database writes. Imported files are treated as plain
 * data (story text, lore text and small configuration fields). Script fields,
 * extensions, slash commands and unknown objects are ignored.
 */

import {
  parseKeywordList,
  type LorebookEntry,
  type LorebookPosition,
} from './lorebook.ts';
import type { ChatMessage, SessionRecord } from '../types/storage.ts';

export const ST_HISTORY_LIMITS = {
  worldInfoBytes: 2 * 1024 * 1024,
  worldEntries: 500,
  worldEntryNameChars: 200,
  worldEntryContentChars: 100_000,
  worldKeysPerEntry: 100,
  worldKeyChars: 200,
  chatJsonlBytes: 10 * 1024 * 1024,
  chatMessages: 10_000,
  chatMessageChars: 200_000,
  chatSwipesPerMessage: 20,
  titleChars: 120,
} as const;

export type StHistoryErrorCode =
  | 'tooLarge'
  | 'emptyFile'
  | 'invalidJson'
  | 'notWorldInfo'
  | 'noEntries'
  | 'tooManyEntries'
  | 'noMessages'
  | 'tooManyMessages'
  | 'workMissing'
  | 'replaceConsentRequired'
  | 'stalePreview';

export class StHistoryError extends Error {
  readonly code: StHistoryErrorCode;
  readonly params: Record<string, string | number>;

  constructor(code: StHistoryErrorCode, params: Record<string, string | number> = {}) {
    super(code);
    this.name = 'StHistoryError';
    this.code = code;
    this.params = params;
  }
}

export type StWarning =
  | { code: 'worldEntrySkipped'; index: number; reason: 'invalid' | 'emptyContent' }
  | { code: 'worldEntryTruncated'; index: number }
  | { code: 'jsonlLineSkipped'; line: number }
  | { code: 'systemMessageSkipped'; line: number }
  | { code: 'emptyMessageSkipped'; line: number }
  | { code: 'messageTruncated'; line: number };

export type StWorldInfoParseResult = {
  format: 'sillytavern-world-info';
  worldName: string;
  entries: LorebookEntry[];
  warnings: StWarning[];
  skipped: number;
  total: number;
};

export type StChatMessage = {
  role: 'user' | 'char';
  data: string;
  time?: number;
  swipes?: string[];
  activeSwipe?: number;
};

export type StChatParseResult = {
  format: 'sillytavern-chat-jsonl';
  suggestedTitle: string;
  characterName: string;
  userName: string;
  messages: StChatMessage[];
  warnings: StWarning[];
  skipped: number;
  lineCount: number;
  headerFound: boolean;
};

export type StLoreImportMode = 'append' | 'replace';

export type StLoreImportPlan = {
  mode: StLoreImportMode;
  needsReplaceConsent: boolean;
  existingCount: number;
  importedCount: number;
  resultCount: number;
  addedCount: number;
  removedCount: number;
  entries: LorebookEntry[];
  appendedEntries: LorebookEntry[];
  existingSignature: string;
  importedSignature: string;
};

export type StLoreImportConfirmation = {
  mode: StLoreImportMode;
  entries: LorebookEntry[];
  appendedEntries: LorebookEntry[];
};

export type StChatSessionPlan = {
  session: SessionRecord;
  title: string;
  messageCount: number;
  userCount: number;
  charCount: number;
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function byteLength(text: string): number {
  try {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).byteLength;
  } catch {
    /* fall through to an estimate */
  }
  return text.length * 3;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function cleanText(
  raw: unknown,
  maxChars: number,
): { text: string; valid: boolean; truncated: boolean } {
  if (typeof raw !== 'string') return { text: '', valid: false, truncated: false };
  let text = raw.replace(/\0/g, '').replace(/\r\n?/g, '\n');
  let truncated = false;
  if (text.length > maxChars) {
    text = text.slice(0, maxChars);
    truncated = true;
  }
  return { text, valid: true, truncated };
}

function normalizeKeys(
  raw: unknown,
  maxCount: number,
  maxKeyChars: number,
): { keys: string[]; truncated: boolean } {
  const parsed = parseKeywordList(raw as string | string[] | undefined);
  let truncated = parsed.length > maxCount;
  const keys: string[] = [];
  for (const key of parsed) {
    const cleaned = key.replace(/\0/g, '').trim();
    if (!cleaned) continue;
    if (cleaned.length > maxKeyChars) {
      keys.push(cleaned.slice(0, maxKeyChars));
      truncated = true;
    } else {
      keys.push(cleaned);
    }
  }
  if (keys.length > maxCount) {
    truncated = true;
  }
  return { keys: keys.slice(0, maxCount), truncated };
}

function normalizePosition(value: unknown): LorebookPosition {
  if (typeof value === 'number' && Number.isFinite(value)) {
    switch (Math.round(value)) {
      case 0:
        return 'before_char';
      case 1:
        return 'after_char';
      case 4:
        return 'at_depth';
      default:
        return 'before_history';
    }
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'before_char' || normalized === 'before_characters') return 'before_char';
    if (normalized === 'after_char' || normalized === 'after_characters') return 'after_char';
    if (normalized === 'at_depth' || normalized === 'depth') return 'at_depth';
    if (normalized === 'before_history' || normalized === 'before_an' || normalized === 'after_an') {
      return 'before_history';
    }
  }
  return 'before_history';
}

function normalizeEntryId(uid: unknown, index: number): string {
  if (typeof uid === 'number' && Number.isInteger(uid) && uid >= 0) {
    return `st_${uid}`;
  }
  if (typeof uid === 'string') {
    const trimmed = uid.trim();
    if (/^[A-Za-z0-9_-]{1,48}$/.test(trimmed)) return `st_${trimmed}`;
  }
  return `st_${index + 1}`;
}

function normalizeWorldEntry(
  raw: unknown,
  index: number,
): { entry: LorebookEntry | null; warning?: StWarning } {
  const displayIndex = index + 1;
  if (!isPlainObject(raw)) {
    return {
      entry: null,
      warning: { code: 'worldEntrySkipped', index: displayIndex, reason: 'invalid' },
    };
  }

  const content = cleanText(raw.content, ST_HISTORY_LIMITS.worldEntryContentChars);
  if (!content.valid || !content.text.trim()) {
    return {
      entry: null,
      warning: { code: 'worldEntrySkipped', index: displayIndex, reason: 'emptyContent' },
    };
  }

  const nameSource =
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name
      : typeof raw.comment === 'string' && raw.comment.trim()
        ? raw.comment
        : typeof raw.title === 'string' && raw.title.trim()
          ? raw.title
          : '';
  const name = cleanText(nameSource, ST_HISTORY_LIMITS.worldEntryNameChars);
  const keys = normalizeKeys(
    raw.key ?? raw.keys,
    ST_HISTORY_LIMITS.worldKeysPerEntry,
    ST_HISTORY_LIMITS.worldKeyChars,
  );
  const secondaryKeys = normalizeKeys(
    raw.keysecondary ?? raw.secondary_keys ?? raw.secondaryKeys ?? raw.secondarykey,
    ST_HISTORY_LIMITS.worldKeysPerEntry,
    ST_HISTORY_LIMITS.worldKeyChars,
  );

  const orderRaw =
    typeof raw.order === 'number' && Number.isFinite(raw.order)
      ? raw.order
      : typeof raw.insertion_order === 'number' && Number.isFinite(raw.insertion_order)
        ? raw.insertion_order
        : typeof raw.displayIndex === 'number' && Number.isFinite(raw.displayIndex)
          ? raw.displayIndex
          : (index + 1) * 10;
  const depthRaw = typeof raw.depth === 'number' && Number.isFinite(raw.depth) ? raw.depth : 2;

  const entry: LorebookEntry = {
    id: normalizeEntryId(raw.uid, index),
    name: name.text.trim() || `ST Lore ${displayIndex}`,
    keys: keys.keys,
    secondaryKeys: secondaryKeys.keys,
    content: content.text,
    enabled: raw.disable !== true && raw.disabled !== true && raw.enabled !== false,
    constant: raw.constant === true || raw.alwaysActive === true,
    caseSensitive: raw.caseSensitive === true || raw.case_sensitive === true,
    position: normalizePosition(raw.position),
    depth: Math.max(0, Math.min(20, Math.round(depthRaw))),
    order: Math.round(orderRaw),
  };

  const truncated =
    content.truncated || name.truncated || keys.truncated || secondaryKeys.truncated;
  return {
    entry,
    ...(truncated ? { warning: { code: 'worldEntryTruncated', index: displayIndex } } : {}),
  };
}

function collectWorldEntryList(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (!isPlainObject(parsed)) return null;

  const candidates: unknown[] = [];
  if (hasOwn(parsed, 'entries')) candidates.push(parsed.entries);
  if (hasOwn(parsed, 'world_info')) candidates.push(parsed.world_info);
  if (hasOwn(parsed, 'data')) {
    const data = parsed.data;
    if (Array.isArray(data)) candidates.push(data);
    else if (isPlainObject(data) && hasOwn(data, 'entries')) candidates.push(data.entries);
  }

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
    if (isPlainObject(candidate)) {
      return Object.keys(candidate)
        .filter((key) => key !== '__proto__' && key !== 'constructor' && key !== 'prototype')
        .map((key) => candidate[key]);
    }
  }
  return null;
}

/**
 * Parses a SillyTavern standalone World Info JSON export.
 * Accepts the usual `{ entries: { ... } }` map, `{ entries: [...] }` arrays and
 * direct arrays. Unknown fields (including scripts/extensions) are discarded.
 */
export function parseStWorldInfoJson(
  rawText: string,
  options: { fileName?: string } = {},
): StWorldInfoParseResult {
  if (typeof rawText !== 'string') throw new StHistoryError('emptyFile');
  const text = stripBom(rawText);
  if (!text.trim()) throw new StHistoryError('emptyFile');
  const maxBytes = ST_HISTORY_LIMITS.worldInfoBytes;
  if (byteLength(text) > maxBytes) {
    throw new StHistoryError('tooLarge', { maxMb: Math.round(maxBytes / (1024 * 1024)) });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new StHistoryError('invalidJson');
  }

  const rawList = collectWorldEntryList(parsed);
  if (!rawList) throw new StHistoryError('notWorldInfo');
  if (rawList.length === 0) throw new StHistoryError('noEntries');
  if (rawList.length > ST_HISTORY_LIMITS.worldEntries) {
    throw new StHistoryError('tooManyEntries', { max: ST_HISTORY_LIMITS.worldEntries });
  }

  const entries: LorebookEntry[] = [];
  const warnings: StWarning[] = [];
  const usedIds = new Set<string>();
  let skipped = 0;
  for (let i = 0; i < rawList.length; i += 1) {
    const result = normalizeWorldEntry(rawList[i], i);
    if (result.warning) warnings.push(result.warning);
    if (!result.entry) {
      skipped += 1;
      continue;
    }
    let id = result.entry.id;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${result.entry.id}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    entries.push({ ...result.entry, id });
  }
  if (entries.length === 0) throw new StHistoryError('noEntries');

  const fileName = typeof options.fileName === 'string' ? options.fileName : '';
  const fallbackName = fileName.replace(/\.json$/i, '').trim();
  const rawWorldName =
    isPlainObject(parsed) && typeof parsed.name === 'string'
      ? cleanText(parsed.name, ST_HISTORY_LIMITS.titleChars).text.trim()
      : '';

  return {
    format: 'sillytavern-world-info',
    worldName: rawWorldName || fallbackName,
    entries,
    warnings,
    skipped,
    total: rawList.length,
  };
}

function isHeaderLike(raw: Record<string, unknown>): boolean {
  return (
    typeof raw.character_name === 'string' ||
    typeof raw.user_name === 'string' ||
    typeof raw.create_date === 'string' ||
    isPlainObject(raw.chat_metadata)
  );
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value < 1e11 ? value * 1000 : value);
  }
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim();
    if (/^\d{10,13}$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return Math.round(numeric < 1e11 ? numeric * 1000 : numeric);
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function resolveChatRole(
  raw: Record<string, unknown>,
  header: { userName: string },
): 'user' | 'char' | 'skip' {
  if (raw.is_system === true) return 'skip';
  if (typeof raw.role === 'string') {
    const role = raw.role.trim().toLowerCase();
    if (role === 'system' || role === 'developer') return 'skip';
    if (role === 'user' || role === 'human') return 'user';
    if (
      role === 'assistant' ||
      role === 'char' ||
      role === 'character' ||
      role === 'model' ||
      role === 'ai' ||
      role === 'bot'
    ) {
      return 'char';
    }
  }
  if (typeof raw.is_user === 'boolean') return raw.is_user ? 'user' : 'char';
  if (
    typeof raw.name === 'string' &&
    header.userName &&
    raw.name.trim() === header.userName.trim()
  ) {
    return 'user';
  }
  return 'char';
}

function normalizeSwipes(
  raw: unknown,
  currentText: string,
): { swipes: string[]; activeSwipe: number } | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned: string[] = [];
  for (const item of raw.slice(0, ST_HISTORY_LIMITS.chatSwipesPerMessage)) {
    if (typeof item !== 'string') continue;
    const text = item.replace(/\0/g, '').replace(/\r\n?/g, '\n');
    if (!text.trim()) continue;
    cleaned.push(text.slice(0, ST_HISTORY_LIMITS.chatMessageChars));
  }
  if (!cleaned.length) return null;
  const currentIndex = cleaned.indexOf(currentText);
  if (currentIndex < 0) return null;
  return { swipes: cleaned, activeSwipe: currentIndex };
}

/**
 * Parses a SillyTavern chat JSONL export line-by-line. It accepts an optional
 * metadata line (`user_name`, `character_name`, ...) followed by message lines
 * with `mes` and `is_user`. Invalid lines and system messages are skipped with
 * warnings; command/script fields are never interpreted.
 */
export function parseStChatJsonl(
  rawText: string,
  options: { fileName?: string } = {},
): StChatParseResult {
  if (typeof rawText !== 'string') throw new StHistoryError('emptyFile');
  const text = stripBom(rawText);
  if (!text.trim()) throw new StHistoryError('emptyFile');
  const maxBytes = ST_HISTORY_LIMITS.chatJsonlBytes;
  if (byteLength(text) > maxBytes) {
    throw new StHistoryError('tooLarge', { maxMb: Math.round(maxBytes / (1024 * 1024)) });
  }

  const lines = text.split(/\r\n|\n|\r/);
  const header = { userName: '', characterName: '' };
  let headerFound = false;
  const messages: StChatMessage[] = [];
  const warnings: StWarning[] = [];
  let skipped = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const lineNumber = i + 1;
    const line = lines[i].trim();
    if (!line) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      warnings.push({ code: 'jsonlLineSkipped', line: lineNumber });
      skipped += 1;
      continue;
    }
    if (!isPlainObject(parsed)) {
      warnings.push({ code: 'jsonlLineSkipped', line: lineNumber });
      skipped += 1;
      continue;
    }

    const hasMessage = typeof parsed.mes === 'string' || typeof parsed.message === 'string';
    if (!hasMessage) {
      if (!headerFound && isHeaderLike(parsed)) {
        headerFound = true;
        header.userName = cleanText(parsed.user_name, ST_HISTORY_LIMITS.titleChars).text.trim();
        header.characterName = cleanText(
          parsed.character_name,
          ST_HISTORY_LIMITS.titleChars,
        ).text.trim();
        continue;
      }
      warnings.push({ code: 'jsonlLineSkipped', line: lineNumber });
      skipped += 1;
      continue;
    }

    const content = cleanText(
      parsed.mes ?? parsed.message,
      ST_HISTORY_LIMITS.chatMessageChars,
    );
    if (!content.valid || !content.text.trim()) {
      warnings.push({ code: 'emptyMessageSkipped', line: lineNumber });
      skipped += 1;
      continue;
    }
    if (content.truncated) warnings.push({ code: 'messageTruncated', line: lineNumber });

    const role = resolveChatRole(parsed, header);
    if (role === 'skip') {
      warnings.push({ code: 'systemMessageSkipped', line: lineNumber });
      skipped += 1;
      continue;
    }
    if (messages.length >= ST_HISTORY_LIMITS.chatMessages) {
      throw new StHistoryError('tooManyMessages', { max: ST_HISTORY_LIMITS.chatMessages });
    }

    const message: StChatMessage = { role, data: content.text };
    const time = parseTimestamp(parsed.send_date ?? parsed.time);
    if (time !== undefined) message.time = time;
    const swipes = normalizeSwipes(parsed.swipes, content.text);
    if (swipes) {
      message.swipes = swipes.swipes;
      message.activeSwipe = swipes.activeSwipe;
    }
    messages.push(message);
  }

  if (messages.length === 0) throw new StHistoryError('noMessages');

  const fileName = typeof options.fileName === 'string' ? options.fileName : '';
  const fallbackTitle = fileName.replace(/\.jsonl?$/i, '').trim();
  const suggestedTitle = cleanText(
    header.characterName || fallbackTitle || 'SillyTavern',
    ST_HISTORY_LIMITS.titleChars,
  ).text.trim();

  return {
    format: 'sillytavern-chat-jsonl',
    suggestedTitle: suggestedTitle || 'SillyTavern',
    characterName: header.characterName,
    userName: header.userName,
    messages,
    warnings,
    skipped,
    lineCount: lines.length,
    headerFound,
  };
}

function cloneLoreEntry(entry: LorebookEntry): LorebookEntry {
  return {
    ...entry,
    keys: Array.isArray(entry.keys) ? [...entry.keys] : [],
    secondaryKeys: Array.isArray(entry.secondaryKeys) ? [...entry.secondaryKeys] : [],
  };
}

function canonicalLoreEntry(entry: LorebookEntry): unknown[] {
  return [
    entry.id,
    entry.name,
    Array.isArray(entry.keys) ? [...entry.keys] : [],
    Array.isArray(entry.secondaryKeys) ? [...entry.secondaryKeys] : [],
    entry.content,
    entry.enabled ? 1 : 0,
    entry.constant ? 1 : 0,
    entry.caseSensitive ? 1 : 0,
    entry.position,
    entry.depth,
    entry.order,
  ];
}

export function lorebookSignature(entries: readonly LorebookEntry[]): string {
  return JSON.stringify((Array.isArray(entries) ? entries : []).map(canonicalLoreEntry));
}

function withUniqueLoreIds(
  entries: readonly LorebookEntry[],
  takenIds: ReadonlySet<string>,
): LorebookEntry[] {
  const used = new Set<string>(takenIds);
  return entries.map((entry, index) => {
    const clone = cloneLoreEntry(entry);
    const rawId = typeof clone.id === 'string' ? clone.id.trim() : '';
    const baseId = /^[A-Za-z0-9_-]{1,80}$/.test(rawId) ? rawId : `st_lore_${index + 1}`;
    let id = baseId;
    let suffix = 2;
    while (used.has(id)) {
      id = `${baseId}_${suffix}`;
      suffix += 1;
    }
    used.add(id);
    clone.id = id;
    return clone;
  });
}

/**
 * Builds a non-mutating preview plan for merging imported work lorebook entries.
 * Existing entries are preserved verbatim in append mode.
 */
export function createStLoreImportPlan(
  existing: readonly LorebookEntry[],
  imported: readonly LorebookEntry[],
  mode: StLoreImportMode = 'append',
): StLoreImportPlan {
  const existingEntries = (Array.isArray(existing) ? existing : []).map(cloneLoreEntry);
  const importedEntries = (Array.isArray(imported) ? imported : []).map(cloneLoreEntry);
  const normalizedMode: StLoreImportMode = mode === 'replace' ? 'replace' : 'append';
  const added = withUniqueLoreIds(
    importedEntries,
    normalizedMode === 'append' ? new Set(existingEntries.map((entry) => entry.id)) : new Set(),
  );
  const entries =
    normalizedMode === 'append' ? [...existingEntries.map(cloneLoreEntry), ...added] : added;
  return {
    mode: normalizedMode,
    needsReplaceConsent: normalizedMode === 'replace',
    existingCount: existingEntries.length,
    importedCount: importedEntries.length,
    resultCount: entries.length,
    addedCount: added.length,
    removedCount: normalizedMode === 'replace' ? existingEntries.length : 0,
    entries,
    appendedEntries: added.map(cloneLoreEntry),
    existingSignature: lorebookSignature(existingEntries),
    importedSignature: lorebookSignature(importedEntries),
  };
}

/**
 * Validates that the confirmed preview still matches the work's current
 * lorebook, enforces explicit consent before replacing existing entries, and
 * returns cloned entries ready to save.
 */
export function confirmStLoreImport(
  plan: StLoreImportPlan,
  current: {
    existing: readonly LorebookEntry[];
    imported: readonly LorebookEntry[];
    allowReplace?: boolean;
  },
): StLoreImportConfirmation {
  if (plan.mode === 'replace' && current.allowReplace !== true) {
    throw new StHistoryError('replaceConsentRequired');
  }
  if (
    lorebookSignature(current.existing) !== plan.existingSignature ||
    lorebookSignature(current.imported) !== plan.importedSignature
  ) {
    throw new StHistoryError('stalePreview');
  }
  return {
    mode: plan.mode,
    entries: plan.entries.map(cloneLoreEntry),
    appendedEntries: plan.appendedEntries.map(cloneLoreEntry),
  };
}

export function uniqueSessionTitle(
  desired: string,
  existingTitles: readonly string[] = [],
): string {
  const cleaned = cleanText(desired, ST_HISTORY_LIMITS.titleChars).text.trim();
  const base = cleaned || 'SillyTavern';
  const taken = new Set(
    (Array.isArray(existingTitles) ? existingTitles : [])
      .filter((title): title is string => typeof title === 'string')
      .map((title) => title.trim()),
  );
  if (!taken.has(base)) return base;
  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const candidate = `${base} (${suffix})`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base} (${Date.now().toString(36)})`;
}

/**
 * Builds a brand-new SessionRecord for imported chat messages. Existing
 * sessions are untouched; the caller persists this record and refreshes state.
 * No message contains IDs or fields that can trigger local or remote commands.
 */
export function buildStChatSessionPlan(input: {
  workId: string;
  title: string;
  messages: readonly StChatMessage[];
  existingTitles?: readonly string[];
  now?: number;
  sessionId?: string;
}): StChatSessionPlan {
  const workId = typeof input.workId === 'string' ? input.workId.trim() : '';
  if (!workId) throw new StHistoryError('workMissing');
  if (!Array.isArray(input.messages) || input.messages.length === 0) {
    throw new StHistoryError('noMessages');
  }

  const now = typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now();
  const sessionId =
    typeof input.sessionId === 'string' && input.sessionId.trim()
      ? input.sessionId.trim()
      : `st_chat_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const title = uniqueSessionTitle(input.title, input.existingTitles ?? []);

  let userCount = 0;
  let charCount = 0;
  const messages: ChatMessage[] = input.messages.map((raw, index) => {
    const role: 'user' | 'char' = raw && raw.role === 'user' ? 'user' : 'char';
    if (role === 'user') userCount += 1;
    else charCount += 1;
    const message: ChatMessage = {
      id: `${sessionId}_m${index + 1}`,
      role,
      data: typeof raw?.data === 'string' ? raw.data : '',
    };
    if (typeof raw?.time === 'number' && Number.isFinite(raw.time) && raw.time > 0) {
      message.time = raw.time;
    }
    if (raw.swipes && raw.swipes.length > 0) {
      const swipes: string[] = [];
      for (const item of raw.swipes) {
        if (typeof item === 'string') swipes.push(item);
        if (swipes.length >= ST_HISTORY_LIMITS.chatSwipesPerMessage) break;
      }
      if (swipes.length) {
        message.swipes = [...swipes];
        const active =
          typeof raw.activeSwipe === 'number' && Number.isInteger(raw.activeSwipe)
            ? raw.activeSwipe
            : 0;
        message.activeSwipe = Math.max(0, Math.min(active, swipes.length - 1));
      }
    }
    return message;
  });

  const session: SessionRecord = {
    id: sessionId,
    cartridgeId: workId,
    kind: 'chat',
    title,
    updatedAt: now,
    fmIndex: 0,
    messages,
    scriptstate: {},
  };

  return {
    session,
    title,
    messageCount: messages.length,
    userCount,
    charCount,
  };
}

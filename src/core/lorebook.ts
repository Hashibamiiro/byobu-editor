/**
 * Lorebook / World Info Engine (Phase 3.1a).
 *
 * - Supports both global entries (`byobu:lorebook:v1` in localStorage) and
 *   work-local entries (`card.data.character_book.entries`, compatible with
 *   Character Card V2/V3 & RisuAI `.charx`).
 * - Keyword scanning over recent chat history + current input with support for:
 *   `constant` (always active), `keys` (OR), `secondaryKeys` (AND if non-empty),
 *   `caseSensitive`, `position` (`before_char` | `after_char` | `before_history` | `at_depth`),
 *   `depth`, `order`, and token budget capping.
 * - JSON import accepts Byobu exports, SillyTavern V2/V3 character cards
 *   (`data.character_book.entries`), V1 cards (`character_book.entries`) and
 *   standalone keyed World Info (`{ entries: { "0": { key, keysecondary, ... } } }`).
 */

import { storeSetting } from './browserLocalStorage.ts';
export const LOREBOOK_STORAGE_KEY = 'byobu:lorebook:v1';

export type LorebookPosition = 'before_char' | 'after_char' | 'before_history' | 'at_depth';

export type LorebookEntry = {
  id: string;
  name: string;
  keys: string[];
  secondaryKeys: string[];
  content: string;
  enabled: boolean;
  constant: boolean;
  caseSensitive: boolean;
  position: LorebookPosition;
  depth: number;
  order: number;
};

const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function parseKeywordList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((k) => (typeof k === 'string' ? k.trim() : ''))
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,、\n]/)
      .map((k) => k.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeLorePosition(value: unknown): LorebookPosition {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    return normalizeLorePosition(Number(value));
  }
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
    if (
      normalized === 'before_history' ||
      normalized === 'before_an' ||
      normalized === 'after_an' ||
      normalized === 'after_history'
    ) {
      return 'before_history';
    }
  }
  return 'before_history';
}

function explicitLoreId(raw: any): string | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id === 'string' && raw.id.trim()) return raw.id.trim();
  if (typeof raw.id === 'number' && Number.isFinite(raw.id)) return `lore_${raw.id}`;
  if (raw.id === undefined) {
    if (typeof raw.uid === 'string' && raw.uid.trim()) return raw.uid.trim();
    if (typeof raw.uid === 'number' && Number.isFinite(raw.uid)) return `lore_${raw.uid}`;
  }
  return null;
}

function sanitizeOrder(raw: any, fallbackIndex: number): number {
  const ext = isPlainObject(raw.extensions) ? raw.extensions : null;
  for (const candidate of [
    raw.order,
    raw.insertion_order,
    raw.insertionOrder,
    raw.displayIndex,
    ext?.order,
    ext?.insertion_order,
  ]) {
    const value = finiteNumber(candidate);
    if (value !== null) return Math.round(value);
  }
  return (fallbackIndex + 1) * 10;
}

function sanitizeDepth(raw: any): number {
  const ext = isPlainObject(raw.extensions) ? raw.extensions : null;
  for (const candidate of [raw.depth, ext?.depth]) {
    const value = finiteNumber(candidate);
    if (value !== null) return Math.max(0, Math.min(20, Math.round(value)));
  }
  return 2;
}

export function sanitizeLorebookEntry(raw: any, fallbackIndex = 0): LorebookEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const ext = isPlainObject(raw.extensions) ? raw.extensions : null;
  const id = explicitLoreId(raw) ?? `lore_${fallbackIndex + 1}`;
  const rawPosition =
    raw.position !== undefined && raw.position !== null
      ? raw.position
      : ext?.position !== undefined && ext.position !== null
        ? ext.position
        : 'before_history';
  const position = normalizeLorePosition(rawPosition);
  const rawName =
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name.trim()
      : typeof raw.comment === 'string' && raw.comment.trim()
        ? raw.comment.trim()
        : typeof raw.title === 'string' && raw.title.trim()
          ? raw.title.trim()
          : '';

  return {
    id,
    name: rawName || `ロア ${fallbackIndex + 1}`,
    keys: parseKeywordList(raw.keys ?? raw.key ?? raw.keywords),
    secondaryKeys: parseKeywordList(
      raw.secondaryKeys ??
        raw.secondary_keys ??
        raw.secondarykey ??
        raw.keysecondary ??
        raw.keySecondary,
    ),
    content: typeof raw.content === 'string' ? raw.content : '',
    enabled: raw.enabled !== false && raw.disabled !== true && raw.disable !== true,
    constant: raw.constant === true || raw.alwaysActive === true || ext?.constant === true,
    caseSensitive:
      raw.caseSensitive === true || raw.case_sensitive === true || ext?.case_sensitive === true,
    position,
    depth: sanitizeDepth(raw),
    order: sanitizeOrder(raw, fallbackIndex),
  };
}

export function loadGlobalLorebook(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): LorebookEntry[] {
  const st = getStorage(storage);
  if (!st) return [];
  try {
    const raw = st.getItem(LOREBOOK_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((e, i) => sanitizeLorebookEntry(e, i))
      .filter((e): e is LorebookEntry => !!e);
  } catch {
    return [];
  }
}

/** False if the browser would not store it. */
export function saveGlobalLorebook(
  entries: ReadonlyArray<LorebookEntry>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): boolean {
  const clean = entries
    .map((e, i) => sanitizeLorebookEntry(e, i))
    .filter((e): e is LorebookEntry => !!e);
  if (storage === undefined) return storeSetting(LOREBOOK_STORAGE_KEY, JSON.stringify(clean));
  try { storage?.setItem(LOREBOOK_STORAGE_KEY, JSON.stringify(clean)); return !!storage; } catch { return false; }
}

export function clearGlobalLorebook(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.removeItem(LOREBOOK_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Deduplicate/assign stable unique IDs for work-local Lorebook entries so
 * explicit IDs (e.g. numeric `2` -> `lore_2`) never collide with auto-generated IDs.
 */
function sanitizeUniqueLorebookList(rawEntries: ReadonlyArray<any>): LorebookEntry[] {
  const usedIds = new Set<string>();
  const explicitIds: Array<string | null> = rawEntries.map((raw) => explicitLoreId(raw));
  for (const id of explicitIds) {
    if (id) usedIds.add(id);
  }
  const seen = new Set<string>();
  const out: LorebookEntry[] = [];
  let nextSeq = 1;
  const allocUniqueId = () => {
    while (usedIds.has(`lore_${nextSeq}`) || seen.has(`lore_${nextSeq}`)) nextSeq++;
    const id = `lore_${nextSeq++}`;
    usedIds.add(id);
    seen.add(id);
    return id;
  };
  for (let i = 0; i < rawEntries.length; i++) {
    const raw = rawEntries[i];
    const clean = sanitizeLorebookEntry(raw, i);
    if (!clean) continue;
    const explicit = explicitIds[i];
    if (explicit && !seen.has(explicit)) {
      clean.id = explicit;
      seen.add(explicit);
    } else {
      clean.id = allocUniqueId();
    }
    out.push(clean);
  }
  return out;
}

/** Convert either an array or a keyed map (`{"0": {...}, "17": {...}}`) into an entry list. */
function entriesFromValue(value: unknown): any[] | null {
  if (Array.isArray(value)) return value;
  if (isPlainObject(value)) {
    return Object.keys(value)
      .filter((key) => !DANGEROUS_KEYS.has(key))
      .map((key) => value[key]);
  }
  return null;
}

function characterBookEntries(book: unknown): any[] | null {
  if (book == null) return null;
  if (Array.isArray(book)) return book;
  if (!isPlainObject(book)) return null;
  if (hasOwn(book, 'entries')) return entriesFromValue(book.entries);
  if (hasOwn(book, 'content') || hasOwn(book, 'keys') || hasOwn(book, 'key') || hasOwn(book, 'uid')) {
    return [book];
  }
  return null;
}

function collectImportedEntryList(parsed: unknown): any[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (!isPlainObject(parsed)) return null;

  const candidates: Array<any[] | null> = [];
  if (hasOwn(parsed, 'entries')) candidates.push(entriesFromValue(parsed.entries));
  if (hasOwn(parsed, 'world_info')) candidates.push(entriesFromValue(parsed.world_info));
  if (hasOwn(parsed, 'worldInfo')) candidates.push(entriesFromValue(parsed.worldInfo));
  if (hasOwn(parsed, 'character_book')) candidates.push(characterBookEntries(parsed.character_book));
  if (hasOwn(parsed, 'characterBook')) candidates.push(characterBookEntries(parsed.characterBook));

  if (hasOwn(parsed, 'data')) {
    const data = parsed.data;
    if (Array.isArray(data)) {
      candidates.push(data);
    } else if (isPlainObject(data)) {
      if (hasOwn(data, 'character_book')) candidates.push(characterBookEntries(data.character_book));
      if (hasOwn(data, 'characterBook')) candidates.push(characterBookEntries(data.characterBook));
      if (hasOwn(data, 'entries')) candidates.push(entriesFromValue(data.entries));
      if (hasOwn(data, 'world_info')) candidates.push(entriesFromValue(data.world_info));
    }
  }

  if (hasOwn(parsed, 'card') && isPlainObject(parsed.card)) {
    const card = parsed.card;
    if (hasOwn(card, 'data') && isPlainObject(card.data)) {
      if (hasOwn(card.data, 'character_book')) {
        candidates.push(characterBookEntries(card.data.character_book));
      }
      if (hasOwn(card.data, 'characterBook')) {
        candidates.push(characterBookEntries(card.data.characterBook));
      }
    }
  }

  for (const candidate of candidates) {
    if (candidate) return candidate;
  }
  return null;
}

/**
 * Extract work-local Lorebook entries:
 * - Primary isolated storage: `card.data.extensions.byobuLore` (protects non-Byobu `character_book`)
 * - Fallback: `card.data.character_book.entries` (Character Card V2/V3 & RisuAI `.charx`),
 *   top-level `card.character_book.entries` (V1) and keyed entry maps.
 */
export function extractWorkLorebook(card: any): LorebookEntry[] {
  const isolated =
    card?.data?.extensions?.byobuLore !== undefined
      ? card.data.extensions.byobuLore
      : card?.extensions?.byobuLore;
  if (Array.isArray(isolated)) {
    return sanitizeUniqueLorebookList(isolated);
  }
  if (isPlainObject(isolated)) {
    const isolatedList =
      hasOwn(isolated, 'entries') && !hasOwn(isolated, 'content')
        ? entriesFromValue(isolated.entries)
        : entriesFromValue(isolated);
    if (isolatedList) return sanitizeUniqueLorebookList(isolatedList);
  }
  const embeddedCandidates = [
    characterBookEntries(card?.data?.character_book),
    characterBookEntries(card?.data?.characterBook),
    characterBookEntries(card?.character_book),
    characterBookEntries(card?.characterBook),
  ];
  for (const entries of embeddedCandidates) {
    if (entries) return sanitizeUniqueLorebookList(entries);
  }
  return [];
}

/**
 * Serialize LorebookEntry[] back to Character Card V2/V3 `character_book.entries` shape.
 */
export function serializeWorkLorebookEntries(entries: ReadonlyArray<LorebookEntry>): Array<Record<string, unknown>> {
  return entries.map((e, i) => ({
    id: e.id || `lore_${i + 1}`,
    name: e.name,
    comment: e.name,
    keys: [...e.keys],
    secondary_keys: [...e.secondaryKeys],
    content: e.content,
    enabled: e.enabled,
    constant: e.constant,
    case_sensitive: e.caseSensitive,
    position: e.position,
    depth: e.depth,
    insertion_order: e.order,
    selective: e.secondaryKeys.length > 0,
  }));
}

function matchesAnyKey(haystack: string, haystackLower: string, keys: ReadonlyArray<string>, caseSensitive: boolean): boolean {
  for (const rawKey of keys) {
    const k = rawKey.trim();
    if (!k) continue;
    if (caseSensitive) {
      if (haystack.includes(k)) return true;
    } else if (haystackLower.includes(k.toLowerCase())) {
      return true;
    }
  }
  return false;
}

/**
 * Estimate token count for mixed Japanese/CJK + Latin text (fast heuristic).
 * CJK characters ~1.1 tokens each, ASCII/Latin ~0.3 tokens per char.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x3000) cjk++;
    else other++;
  }
  return Math.max(1, Math.ceil(cjk * 1.1 + other * 0.3));
}

/**
 * Match enabled Lorebook entries against recent history messages + current user input,
 * respecting `constant`, `keys`, `secondaryKeys`, `order`, and `tokenBudget`.
 */
export function selectActiveLorebookEntries(args: {
  entries: ReadonlyArray<LorebookEntry>;
  recentTexts: ReadonlyArray<string>;
  scanDepth?: number;
  tokenBudget?: number;
}): LorebookEntry[] {
  const { entries, recentTexts, scanDepth = 6, tokenBudget = 2048 } = args;
  if (!entries.length) return [];

  const windowTexts = recentTexts.slice(-Math.max(1, scanDepth));
  const haystack = windowTexts.join('\n');
  const haystackLower = haystack.toLowerCase();

  const sorted = [...entries]
    .filter((e) => e.enabled && e.content.trim().length > 0)
    .sort((a, b) => a.order - b.order);

  const selected: LorebookEntry[] = [];
  const seenContent = new Set<string>();
  let usedTokens = 0;

  for (const entry of sorted) {
    const triggered =
      entry.constant ||
      (entry.keys.length > 0 &&
        matchesAnyKey(haystack, haystackLower, entry.keys, entry.caseSensitive) &&
        (entry.secondaryKeys.length === 0 ||
          matchesAnyKey(haystack, haystackLower, entry.secondaryKeys, entry.caseSensitive)));
    if (!triggered) continue;

    const normContent = entry.content.trim();
    if (seenContent.has(normContent)) continue;

    const cost = estimateTokens(normContent);
    if (usedTokens + cost > tokenBudget && selected.length > 0) continue;

    seenContent.add(normContent);
    usedTokens += cost;
    selected.push(entry);
  }

  return selected;
}

export function exportLorebookJson(entries: ReadonlyArray<LorebookEntry>): string {
  return JSON.stringify(
    {
      format: 'byobu-lorebook',
      version: 1,
      entries: serializeWorkLorebookEntries(entries),
    },
    null,
    2,
  );
}

export function parseImportedLorebookJson(rawJson: string): LorebookEntry[] {
  if (typeof rawJson !== 'string') {
    throw new Error('JSONの構文が正しくありません。');
  }
  const text = rawJson.charCodeAt(0) === 0xfeff ? rawJson.slice(1) : rawJson;
  if (text.length > 1_000_000) {
    throw new Error('JSONファイルが大きすぎます（最大 1MB）。');
  }
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('JSONの構文が正しくありません。');
  }
  const rawList = collectImportedEntryList(parsed);
  if (!rawList) {
    throw new Error('ロアブック項目を含むJSONではありません。');
  }
  if (rawList.length > 300) {
    throw new Error('インポートできるロアブック項目数の上限（300件）を超えています。');
  }
  const out: LorebookEntry[] = [];
  const randSuffix = Math.random().toString(36).slice(2, 7);
  for (let i = 0; i < rawList.length; i++) {
    const clean = sanitizeLorebookEntry(
      { ...(rawList[i] as any), id: `imp_lore_${Date.now().toString(36)}_${randSuffix}_${i + 1}` },
      i,
    );
    if (clean) out.push(clean);
  }
  return out;
}

/**
 * Lore transfer helpers: read a work's lorebook (including embedded
 * `character_book` fallback) and safely append selected entries from another
 * local shelf work without touching existing entries or colliding IDs.
 *
 * Pure module: no database, storage or network access.
 */

import {
  extractWorkLorebook,
  sanitizeLorebookEntry,
  type LorebookEntry,
} from './lorebook.ts';

export type LoreTransferErrorCode = 'noSelection' | 'stalePreview';

export class LoreTransferError extends Error {
  readonly code: LoreTransferErrorCode;

  constructor(code: LoreTransferErrorCode) {
    super(code);
    this.name = 'LoreTransferError';
    this.code = code;
  }
}

export type WorkLoreSource = {
  id: string;
  name: string;
  entries: LorebookEntry[];
};

export type LoreTransferRename = {
  index: number;
  from: string;
  to: string;
  name: string;
};

export type LoreTransferPlan = {
  /** Existing entries followed by the appended entries (cloned). */
  entries: LorebookEntry[];
  /** Only the newly appended entries with collision-free IDs (cloned). */
  appendedEntries: LorebookEntry[];
  existingCount: number;
  selectedCount: number;
  addedCount: number;
  resultCount: number;
  renamed: LoreTransferRename[];
  renamedCount: number;
  existingSignature: string;
  selectedSignature: string;
};

export type LoreTransferConfirmation = {
  entries: LorebookEntry[];
  appendedEntries: LorebookEntry[];
  addedCount: number;
};

function cloneLoreEntry(entry: LorebookEntry): LorebookEntry {
  return {
    id: entry.id,
    name: entry.name,
    keys: Array.isArray(entry.keys) ? [...entry.keys] : [],
    secondaryKeys: Array.isArray(entry.secondaryKeys) ? [...entry.secondaryKeys] : [],
    content: entry.content,
    enabled: entry.enabled !== false,
    constant: entry.constant === true,
    caseSensitive: entry.caseSensitive === true,
    position: entry.position,
    depth: entry.depth,
    order: entry.order,
  };
}

function normalizeLoreList(raw: ReadonlyArray<unknown> | null | undefined, startIndex = 0): LorebookEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: LorebookEntry[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const clean = sanitizeLorebookEntry(raw[i], startIndex + i);
    if (clean) out.push(clean);
  }
  return out;
}

function canonicalLoreEntry(entry: LorebookEntry): unknown[] {
  return [
    entry.id,
    entry.name,
    entry.keys,
    entry.secondaryKeys,
    entry.content,
    entry.enabled ? 1 : 0,
    entry.constant ? 1 : 0,
    entry.caseSensitive ? 1 : 0,
    entry.position,
    entry.depth,
    entry.order,
  ];
}

export function loreTransferSignature(entries: ReadonlyArray<LorebookEntry>): string {
  return JSON.stringify((Array.isArray(entries) ? entries : []).map(canonicalLoreEntry));
}

/**
 * Returns lorebook entries for a work card, including the embedded
 * `data.character_book.entries` (or top-level V1 `character_book.entries`)
 * fallback when the work has no isolated Byobu lorebook yet.
 */
export function getWorkLore(card: any): LorebookEntry[] {
  try {
    return extractWorkLorebook(card);
  } catch {
    return [];
  }
}

/**
 * Lists other local shelf works as transfer sources (excludes current work).
 * Each source exposes cloned-ready lore entries from getWorkLore().
 */
export function listShelfLoreSources(
  cartridges: ReadonlyArray<any>,
  currentWorkId?: string,
): WorkLoreSource[] {
  if (!Array.isArray(cartridges)) return [];
  const out: WorkLoreSource[] = [];
  for (const cartridge of cartridges) {
    if (!cartridge || typeof cartridge !== 'object') continue;
    const id = typeof cartridge.id === 'string' ? cartridge.id : '';
    if (!id || (currentWorkId && id === currentWorkId)) continue;
    const rawName = cartridge.name ?? cartridge.card?.data?.name ?? cartridge.fileName ?? id;
    const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : id;
    out.push({ id, name, entries: getWorkLore(cartridge.card) });
  }
  return out;
}

export const listShelfLoreWorks = listShelfLoreSources;

function safeIdBase(rawId: string, index: number): string {
  const trimmed = typeof rawId === 'string' ? rawId.trim() : '';
  return /^[A-Za-z0-9_-]{1,80}$/.test(trimmed) ? trimmed : `lore_xfer_${index + 1}`;
}

/**
 * Builds a non-mutating append plan. Existing entries are preserved verbatim
 * (including IDs); selected entries are appended with fresh unique IDs when
 * their source ID would collide with an existing or earlier appended entry.
 */
export function createLoreTransferPlan(
  existing: ReadonlyArray<LorebookEntry>,
  selected: ReadonlyArray<LorebookEntry>,
): LoreTransferPlan {
  const existingEntries = normalizeLoreList(existing);
  const selectedEntries = normalizeLoreList(selected);
  const usedIds = new Set(existingEntries.map((entry) => entry.id));
  const appendedEntries: LorebookEntry[] = [];
  const renamed: LoreTransferRename[] = [];

  selectedEntries.forEach((entry, index) => {
    const from = entry.id;
    const base = safeIdBase(from, index);
    let to = base;
    let suffix = 2;
    while (usedIds.has(to)) {
      to = `${base}_${suffix}`;
      suffix += 1;
    }
    usedIds.add(to);
    const clone = cloneLoreEntry(entry);
    clone.id = to;
    if (to !== from) {
      renamed.push({ index: appendedEntries.length, from, to, name: clone.name });
    }
    appendedEntries.push(clone);
  });

  const entries = [
    ...existingEntries.map(cloneLoreEntry),
    ...appendedEntries.map(cloneLoreEntry),
  ];

  return {
    entries,
    appendedEntries,
    existingCount: existingEntries.length,
    selectedCount: selectedEntries.length,
    addedCount: appendedEntries.length,
    resultCount: entries.length,
    renamed,
    renamedCount: renamed.length,
    existingSignature: loreTransferSignature(existingEntries),
    selectedSignature: loreTransferSignature(selectedEntries),
  };
}

/**
 * Confirms a preview plan against the latest destination/existing and source
 * selection. Fails closed if either side changed after the preview.
 */
export function confirmLoreTransfer(
  plan: LoreTransferPlan,
  current: {
    existing: ReadonlyArray<LorebookEntry>;
    selected: ReadonlyArray<LorebookEntry>;
  },
): LoreTransferConfirmation {
  if (!plan || !Array.isArray(plan.appendedEntries) || plan.appendedEntries.length === 0) {
    throw new LoreTransferError('noSelection');
  }
  const existingEntries = normalizeLoreList(current?.existing);
  const selectedEntries = normalizeLoreList(current?.selected);
  if (
    loreTransferSignature(existingEntries) !== plan.existingSignature ||
    loreTransferSignature(selectedEntries) !== plan.selectedSignature
  ) {
    throw new LoreTransferError('stalePreview');
  }
  const appendedEntries = plan.appendedEntries.map(cloneLoreEntry);
  const entries = [
    ...existingEntries.map(cloneLoreEntry),
    ...appendedEntries.map(cloneLoreEntry),
  ];
  return {
    entries,
    appendedEntries,
    addedCount: appendedEntries.length,
  };
}

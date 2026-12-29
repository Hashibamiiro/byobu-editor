/**
 * Work-specific glossary helpers.
 *
 * Terms are stored per language under `card.data.extensions.byobuTerms`, so
 * they travel with the work card and never touch global preferences. The
 * source lorebook is read through `getWorkLore(card)`; the exported helpers
 * are read-only and do not mutate the card.
 *
 * Pure module: no database, storage or network access.
 */

import { getWorkLore, loreTransferSignature } from './loreTransfer.ts';

type WorkTerm = {
  source: string;
  target: string;
  reading?: string;
};

/**
 * Returns the glossary terms for one language as fresh objects.
 * Missing or malformed storage yields an empty array.
 */
export function getWorkTerms(card: any, language: string): WorkTerm[] {
  try {
    const lang = typeof language === 'string' ? language.trim() : '';
    if (!lang || !card || typeof card !== 'object') return [];
    const byLanguage = card?.data?.extensions?.byobuTerms;
    if (!byLanguage || typeof byLanguage !== 'object' || Array.isArray(byLanguage)) return [];
    const rawTerms = byLanguage[lang];
    if (!Array.isArray(rawTerms)) return [];

    const terms: WorkTerm[] = [];
    for (const raw of rawTerms) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (typeof raw.source !== 'string' || typeof raw.target !== 'string') continue;
      const source = raw.source.trim();
      const target = raw.target.trim();
      if (!source || !target) continue;
      const term: WorkTerm = { source, target };
      if (typeof raw.reading === 'string' && raw.reading.trim()) {
        term.reading = raw.reading.trim();
      }
      terms.push(term);
    }
    return terms;
  } catch {
    return [];
  }
}

/**
 * Stable signature of the source lorebook (`getWorkLore(card)`), used to
 * reject lore translation copies prepared against stale entries.
 */
export function loreSignature(card: any): string {
  try {
    return loreTransferSignature(getWorkLore(card));
  } catch {
    return loreTransferSignature([]);
  }
}

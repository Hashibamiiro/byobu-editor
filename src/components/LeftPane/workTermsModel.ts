/**
 * Pure model helpers for the work glossary editor (WorkTerms).
 *
 * Handles draft rows, validation, dirty signatures and candidate sources
 * (cast names plus lorebook keys/names). No storage, DOM or network access.
 */

export type WorkTerm = { source: string; target: string; reading?: string };
export type TermDraft = { id: string; source: string; target: string; reading: string };
export type TermOrigin = 'cast' | 'loreName' | 'loreKey';
export type TermCandidate = { source: string; origin: TermOrigin };
export type TermIssueField = 'source' | 'target' | 'reading' | 'row';
export type TermIssueCode =
  | 'sourceRequired'
  | 'targetRequired'
  | 'sourceTooLong'
  | 'targetTooLong'
  | 'readingTooLong'
  | 'duplicateSource'
  | 'tooManyTerms';
export type TermIssue = { row: number; field: TermIssueField; code: TermIssueCode };
export type TermAnalysis = {
  /** Valid, trimmed, normalized terms (blank rows ignored). */
  terms: WorkTerm[];
  issues: TermIssue[];
  valid: boolean;
  /** Number of non-blank draft rows. */
  count: number;
};

export const TERM_MAX_SOURCE = 200;
export const TERM_MAX_TARGET = 200;
export const TERM_MAX_READING = 200;
export const TERM_MAX_COUNT = 500;
export const TERM_CANDIDATE_LIMIT = 200;

const isObj = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Stable comparison key for a source term (trim, NFC, case-insensitive). */
export function termKey(source: unknown): string {
  if (typeof source !== 'string') return '';
  return source.trim().normalize('NFC').toLowerCase();
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim().normalize('NFC') : '';
}

export function draftFromTerm(term: Partial<WorkTerm> | null | undefined, id: string): TermDraft {
  return {
    id,
    source: typeof term?.source === 'string' ? term.source : '',
    target: typeof term?.target === 'string' ? term.target : '',
    reading: typeof term?.reading === 'string' ? term.reading : '',
  };
}

export function draftsFromTerms(
  terms: readonly WorkTerm[],
  makeId: (index: number) => string = (index) => `term-${index + 1}`,
): TermDraft[] {
  const list = Array.isArray(terms) ? terms : [];
  const out: TermDraft[] = [];
  list.forEach((term) => {
    if (!isObj(term)) return;
    out.push(draftFromTerm(term, makeId(out.length)));
  });
  return out;
}

/**
 * Validates editor rows without mutating them. Completely blank rows are
 * ignored so an empty "add term" row does not block saving other changes.
 */
export function analyzeTermDrafts(drafts: readonly TermDraft[]): TermAnalysis {
  const issues: TermIssue[] = [];
  const terms: WorkTerm[] = [];
  const seen = new Set<string>();
  let count = 0;
  const rows = Array.isArray(drafts) ? drafts : [];

  rows.forEach((draft, row) => {
    const source = cleanText(draft?.source);
    const target = cleanText(draft?.target);
    const reading = cleanText(draft?.reading);
    if (!source && !target && !reading) return;
    count += 1;
    let rowOk = true;

    if (!source) {
      issues.push({ row, field: 'source', code: 'sourceRequired' });
      rowOk = false;
    } else if (source.length > TERM_MAX_SOURCE) {
      issues.push({ row, field: 'source', code: 'sourceTooLong' });
      rowOk = false;
    }
    if (!target) {
      issues.push({ row, field: 'target', code: 'targetRequired' });
      rowOk = false;
    } else if (target.length > TERM_MAX_TARGET) {
      issues.push({ row, field: 'target', code: 'targetTooLong' });
      rowOk = false;
    }
    if (reading.length > TERM_MAX_READING) {
      issues.push({ row, field: 'reading', code: 'readingTooLong' });
      rowOk = false;
    }
    if (count > TERM_MAX_COUNT) {
      issues.push({ row, field: 'row', code: 'tooManyTerms' });
      rowOk = false;
    }
    if (source) {
      const key = termKey(source);
      if (seen.has(key)) {
        issues.push({ row, field: 'source', code: 'duplicateSource' });
        rowOk = false;
      } else {
        seen.add(key);
      }
    }
    if (rowOk) {
      const term: WorkTerm = { source, target };
      if (reading) term.reading = reading;
      terms.push(term);
    }
  });

  return { terms, issues, valid: issues.length === 0, count };
}

type CanonicalTerm = { source: string; target: string; reading: string };

function canonicalDraft(draft: Partial<TermDraft> | null | undefined): CanonicalTerm {
  return {
    source: cleanText(draft?.source),
    target: cleanText(draft?.target),
    reading: cleanText(draft?.reading),
  };
}

function canonicalTerm(term: Partial<WorkTerm> | null | undefined): CanonicalTerm {
  return canonicalDraft({
    source: term?.source,
    target: term?.target,
    reading: term?.reading,
  });
}

function draftList(drafts: readonly TermDraft[]): CanonicalTerm[] {
  const out: CanonicalTerm[] = [];
  for (const draft of Array.isArray(drafts) ? drafts : []) {
    const item = canonicalDraft(draft);
    if (item.source || item.target || item.reading) out.push(item);
  }
  return out;
}

/** Signature of the raw editor rows, including incomplete rows. */
export function draftsSignature(drafts: readonly TermDraft[]): string {
  return JSON.stringify(draftList(drafts));
}

/** Signature of stored/normalized terms; omitted reading equals empty reading. */
export function termsSignature(terms: readonly WorkTerm[]): string {
  const out: CanonicalTerm[] = [];
  for (const term of Array.isArray(terms) ? terms : []) {
    if (!isObj(term)) continue;
    const item = canonicalTerm(term);
    if (item.source || item.target || item.reading) out.push(item);
  }
  return JSON.stringify(out);
}

/**
 * Extracts selectable source candidates from the work's cast names and from
 * lorebook entry names/keys (in that order, deduplicated case-insensitively).
 * The narrator pseudo-actor is skipped because it is not a term in the text.
 */
export function collectTermCandidates(
  card: any,
  loreEntries: readonly any[] = [],
): TermCandidate[] {
  const out: TermCandidate[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown, origin: TermOrigin) => {
    if (out.length >= TERM_CANDIDATE_LIMIT) return;
    const source = cleanText(raw);
    if (!source) return;
    const key = termKey(source);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ source, origin });
  };

  const cast = card?.data?.extensions?.byobu?.cast;
  if (isObj(cast)) {
    for (const [id, actor] of Object.entries(cast)) {
      if (id === 'narrator' || !isObj(actor)) continue;
      push(actor.name, 'cast');
    }
  }
  if (Array.isArray(loreEntries)) {
    for (const entry of loreEntries) {
      if (!isObj(entry)) continue;
      push(entry.name, 'loreName');
      if (Array.isArray(entry.keys)) {
        for (const key of entry.keys) push(key, 'loreKey');
      }
    }
  }
  return out;
}

/** Removes candidates whose source already exists in the editor/stored terms. */
export function filterTermCandidates(
  candidates: readonly TermCandidate[],
  existingSources: Iterable<string>,
): TermCandidate[] {
  const used = new Set<string>();
  for (const source of existingSources) {
    const key = termKey(source);
    if (key) used.add(key);
  }
  return (Array.isArray(candidates) ? candidates : []).filter(
    (candidate) => isObj(candidate) && !used.has(termKey(candidate.source)),
  );
}

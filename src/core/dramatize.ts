export interface DialogueSegment {
  text: string;
  dialogue: boolean;
  reading?: string;
}

type Mode = 'quotes' | 'stars';

interface QuoteKind {
  open: string;
  close: string;
}

const QUOTE_KINDS: readonly QuoteKind[] = [
  { open: '「', close: '」' },
  { open: '『', close: '』' },
  { open: '“', close: '”' },
  { open: '‘', close: '’' },
  { open: '«', close: '»' },
  { open: '"', close: '"' },
  { open: "'", close: "'" },
];

function kindForOpen(ch: string): QuoteKind | undefined {
  return QUOTE_KINDS.find((kind) => kind.open === ch);
}

function isAlnum(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

function isOpenerAt(text: string, index: number): QuoteKind | undefined {
  const ch = text[index];
  const kind = kindForOpen(ch);
  if (!kind) return undefined;
  const prev = index > 0 ? text[index - 1] : '';
  const next = index + 1 < text.length ? text[index + 1] : '';
  if (ch === "'") {
    // A straight apostrophe inside or right after a word is not an opener.
    if (isAlnum(prev)) return undefined;
    // Decade/word abbreviations such as '90s or 'cause are not speech.
    if (isAlnum(next) && /\d/.test(next)) return undefined;
    return kind;
  }
  if (ch === '"') {
    // Five-inch style marks follow a digit and are not speech openers.
    if (prev !== '' && /\d/.test(prev)) return undefined;
    return kind;
  }
  return kind;
}

function canClose(kind: QuoteKind, text: string, index: number): boolean {
  if (text[index] !== kind.close) return false;
  if (kind.open === "'" || kind.open === '‘') {
    const prev = index > 0 ? text[index - 1] : undefined;
    const next = index + 1 < text.length ? text[index + 1] : undefined;
    // Don't, You're, I’m: an apostrophe between letters/digits is not a closer.
    if (isAlnum(prev) && isAlnum(next)) return false;
  }
  return true;
}

/**
 * Find the closing delimiter for the opener at `start`, skipping nested quotes
 * that resolve to a close. Returns -1 when the quote is unmatched or malformed.
 */
function findClosingQuote(text: string, start: number, cache: Map<number, number>): number {
  const cached = cache.get(start);
  if (cached !== undefined) return cached;
  const kind = kindForOpen(text[start]);
  if (!kind) return -1;
  cache.set(start, -1);
  let index = start + 1;
  while (index < text.length) {
    if (canClose(kind, text, index)) {
      cache.set(start, index);
      return index;
    }
    const nested = isOpenerAt(text, index);
    if (nested) {
      const end = findClosingQuote(text, index, cache);
      if (end !== -1) {
        index = end + 1;
        continue;
      }
    }
    index += 1;
  }
  return -1;
}

function splitQuotes(text: string): DialogueSegment[] {
  const out: DialogueSegment[] = [];
  const closingCache = new Map<number, number>();
  let plainStart = 0;
  let index = 0;
  while (index < text.length) {
    if (!isOpenerAt(text, index)) {
      index += 1;
      continue;
    }
    const end = findClosingQuote(text, index, closingCache);
    if (end === -1) {
      index += 1;
      continue;
    }
    if (index > plainStart) {
      out.push({ text: text.slice(plainStart, index), dialogue: false });
    }
    out.push({
      text: text.slice(index, end + 1),
      dialogue: true,
      reading: text.slice(index + 1, end).trim(),
    });
    index = end + 1;
    plainStart = index;
  }
  if (plainStart < text.length) {
    out.push({ text: text.slice(plainStart), dialogue: false });
  }
  return out;
}

function isStarOpener(text: string, index: number): boolean {
  if (text[index] !== '*') return false;
  // A star touching another star belongs to ** / *** markdown, not an action.
  if (index > 0 && text[index - 1] === '*') return false;
  if (index + 1 < text.length && text[index + 1] === '*') return false;
  return true;
}

function findStarClose(text: string, start: number): number {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text[index] !== '*') continue;
    if (text[index - 1] === '*' || text[index + 1] === '*') continue;
    if (text.slice(start + 1, index).trim().length === 0) continue;
    return index;
  }
  return -1;
}

function dialogueReading(chunk: string): string {
  const trimmed = chunk.trim();
  if (trimmed.length >= 2 && isOpenerAt(trimmed, 0)) {
    const end = findClosingQuote(trimmed, 0, new Map<number, number>());
    if (end === trimmed.length - 1) return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function splitStars(text: string): DialogueSegment[] {
  const out: DialogueSegment[] = [];
  let plainStart = 0;
  let index = 0;
  while (index < text.length) {
    if (!isStarOpener(text, index)) {
      index += 1;
      continue;
    }
    const end = findStarClose(text, index);
    if (end === -1) {
      index += 1;
      continue;
    }
    if (index > plainStart) {
      const plain = text.slice(plainStart, index);
      out.push({ text: plain, dialogue: true, reading: dialogueReading(plain) });
    }
    out.push({
      text: text.slice(index, end + 1),
      dialogue: false,
      reading: text.slice(index + 1, end).trim(),
    });
    index = end + 1;
    plainStart = index;
  }
  if (plainStart < text.length) {
    const plain = text.slice(plainStart);
    out.push({ text: plain, dialogue: true, reading: dialogueReading(plain) });
  }
  return out;
}

export function splitDialogue(text: string, mode: Mode): DialogueSegment[] {
  if (text.length === 0) return [];
  if (mode === 'quotes') return splitQuotes(text);
  if (mode === 'stars') return splitStars(text);
  throw new TypeError(`unsupported splitDialogue mode: ${String(mode)}`);
}

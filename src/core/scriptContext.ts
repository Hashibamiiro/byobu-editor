/**
 * The script a chat starts from.
 *
 * It is a copy taken with the first message, not a live view: replies carried
 * over to the script later are already in the chat, and must not be sent twice.
 */
import { estimateTokens } from './lorebook.ts';

export type ChatScriptContext = {
  text: string;
  /** Number of script lines in `text`. */
  lines: number;
  /** When the copy was taken. */
  at: number;
};

/** The end of a longer script is kept: that is where the chat goes on. */
export const SCRIPT_CONTEXT_MAX_CHARS = 200_000;

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** One row per script line, in the notation the chat itself uses. */
function rows(script: any): string[] {
  if (!isObj(script) || !Array.isArray(script.lines)) return [];
  const out: string[] = [];
  for (const line of script.lines) {
    if (!isObj(line) || typeof line.text !== 'string') continue;
    const text = line.text.replace(/\s*\r?\n\s*/g, ' ').trim();
    if (!text) continue;
    const actor = line.speaker !== 'narrator' && isObj(script.cast) && Object.hasOwn(script.cast, line.speaker) ? script.cast[line.speaker] : null;
    const name = typeof actor?.name === 'string' && actor.name.trim() ? actor.name.trim() : '';
    out.push(!name ? text : /^「[^]*」$/.test(text) ? name + text : `${name}「${text}」`);
  }
  return out;
}

/** The end of a text, never starting inside a surrogate pair. */
const tail = (s: string, max: number): string => {
  if (s.length <= max) return s;
  const cut = s.slice(-max);
  return /^[\udc00-\udfff]/.test(cut) ? cut.slice(1) : cut;
};

/** Whole rows from the end, up to the size limit; of a row that is longer by itself, its end. */
function copy(all: string[], at: number): ChatScriptContext | null {
  if (!all.length) return null;
  let from = all.length, size = -1;
  while (from > 0 && size + 1 + all[from - 1].length <= SCRIPT_CONTEXT_MAX_CHARS) size += 1 + all[(from -= 1)].length;
  const kept = from < all.length ? all.slice(from) : [tail(all[all.length - 1], SCRIPT_CONTEXT_MAX_CHARS)];
  return { text: kept.join('\n'), lines: kept.length, at };
}

export function captureScriptContext(script: any, at = Date.now()): ChatScriptContext | null {
  return copy(rows(script), at);
}

/** How much of the script a reply was written from, when not all of it: lines at its end, and of a single longer one only the end. */
export type ScriptSent = { lines: number; part?: true };

/**
 * The script a chat goes on from. Before its first message that is the script as it stands,
 * whatever the chat had before its messages were deleted; from then on the copy taken with it.
 */
export function chatScript(
  script: unknown,
  session: { messages: ReadonlyArray<unknown>; scriptContext?: ChatScriptContext; scriptContextOff?: boolean } | null | undefined,
  wanted: boolean,
): ChatScriptContext | null {
  if (session?.messages.length) return session.scriptContext ?? null;
  return wanted && !session?.scriptContextOff ? captureScriptContext(script) : null;
}

/** The rows of a copy with the speaker apart, to be shown. `names` are those of the characters. */
export function scriptContextRows(text: string, names: ReadonlyArray<string>): Array<{ name: string; text: string }> {
  const known = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  return text.split('\n').filter((row) => row.trim()).map((row) => {
    const name = known.find((n) => row.startsWith(`${n}「`) && row.endsWith('」')) ?? '';
    return { name, text: row.slice(name.length) };
  });
}

export function sanitizeScriptContext(raw: unknown): ChatScriptContext | null {
  if (!isObj(raw) || typeof raw.text !== 'string') return null;
  return copy(raw.text.split('\n').map((row) => row.trim()).filter(Boolean), Number.isFinite(raw.at) ? raw.at : 0);
}

/** Smallest number in [lo, hi] that fits; hi when none does. */
function firstFit(lo: number, hi: number, fits: (n: number) => boolean): number {
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (fits(mid)) hi = mid; else lo = mid + 1;
  }
  return lo;
}

/** The prompt block for a token budget, dropping whole lines from the beginning. */
export function buildScriptContextBlock(text: string, budget: number): { block: string; lines: number; total: number; part?: true } {
  const all = text.split('\n').filter((row) => row.trim()), total = all.length;
  const none = { block: '', lines: 0, total };
  if (!total || !(budget > 0)) return none;
  const block = (rows: string[], cut: boolean) => `【これまでの台本】\nこの会話を始めた時点の本文です。会話はこの続きとして進めてください。${cut ? '長いため、後半だけを載せています。' : ''}\n\n${rows.join('\n')}`;
  // Price what is really sent; the full copy has a shorter heading.
  const fits = (s: string) => estimateTokens(s) + 4 <= budget;
  const full = block(all, false);
  if (fits(full)) return { block: full, lines: total, total };
  const from = firstFit(1, total, (n) => fits(block(all.slice(n), true)));
  if (from < total) return { block: block(all.slice(from), true), lines: total - from, total };
  // Not even the last line: its end is still where the chat goes on.
  const last = all[total - 1], end = (skip: number) => block([`…${tail(last, last.length - skip)}`], true);
  const skip = firstFit(1, last.length, (n) => fits(end(n)));
  return last.length - skip >= 20 ? { block: end(skip), lines: 1, total, part: true } : none;
}

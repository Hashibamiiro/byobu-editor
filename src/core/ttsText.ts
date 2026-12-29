import type { TtsPeriodMode, TtsSplitMode } from '../types/tts';
import {spokenStory} from './storyText.ts';

/** Speaker names of our own sample work and the voice IDs that go with them. */
export const VOICE_MAP: Record<string, string> = {
  ヤンタリ: 'yantar',
  プルプラ: 'purpura',
  セリュレアン: 'cerulean',
  胡粉: 'gofun',
  アトラメント: 'atrament',
  ロッビア: 'robbia',
  シーリュ: 'shilu',
  語り: 'narrator',
};

const NAME_SET = new Set<string>(Object.keys(VOICE_MAP));
const NAME_KEYS = Array.from(NAME_SET).sort((a, b) => b.length - a.length);

const DICT: Array<[string, string]> = [
  ['播種祭', 'はしゅさい'],
  ['白練', 'しろねり'],
  ['淡金', 'たんきん'],
  ['始祖母', 'しそぼ'],
  ['痙れてる', 'ひきつれてる'],
  ['榛色', 'はしばみ色'],
  ['麻浦', 'まぽ'],
  ['江南', 'かんなむ'],
  ['弘大', 'ほんで'],
  ['新村', 'しんちょん'],
  ['延世', 'よんせ'],
  ['漢江', 'はんがん'],
  ['汝矣島', 'よいど'],
  ['楊平', 'やんぴょん'],
];

const SCOPE_TAG_NAMES = ['whisper', 'emphasis', 'soft', 'fast', 'slow', 'stress', 'forceful'];

export function resolveVoice(name: string | null | undefined): string | null {
  return name && Object.hasOwn(VOICE_MAP, name) ? VOICE_MAP[name] : null;
}

export function detectTtsSpeaker(before: string): { name: string; label: string } | null {
  const s = String(before || '')
    .replace(/[\s\u3000]+$/, '')
    .replace(/[\*_`~]+$/, '')
    .replace(/[\s\u3000]+$/, '');
  if (!s) return null;

  const m = /([^\s\u3000「」『』（）\*\|>:：\-–—]{1,24})(?:（([^）]{1,14})）)?$/.exec(s);
  if (!m) return null;
  const rawName = m[1].replace(/^[\*\-–—]+/, '');
  const label = m[2] || '';

  const parts = rawName.split(/[・\s\u3000]/).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (NAME_SET.has(parts[i])) return { name: parts[i], label };
  }
  if (NAME_SET.has(rawName)) return { name: rawName, label };
  for (const n of NAME_KEYS) {
    if (rawName.length > n.length && rawName.slice(-n.length) === n) {
      return { name: n, label };
    }
  }
  return null;
}

export function normalizeTTS(text: string, periodMode: TtsPeriodMode = 'comma'): string {
  let s = spokenStory(String(text || ''));
  s = s.replace(/[「」『』♡♥]/g, '');

  if (periodMode === 'ellipsis') {
    s = s.replace(/。\s*(?:……|…{2,}|\.{3,})?/g, '……');
    s = s.replace(/…{2,}|\.{3,}/g, '……');
    s = s.replace(/……[、\s]+/g, '……').replace(/[、\s]+……/g, '……');
    s = s.replace(/、{2,}/g, '、');
    s = s.replace(/^[、\s\u3000]+/, '').replace(/[、\s\u3000]+$/, '');
  } else if (periodMode === 'keep') {
    s = s.replace(/^[、\s\u3000]+/, '').replace(/[、\s\u3000]+$/, '');
  } else {
    s = s.replace(/。\s*(?:……|…{2,}|\.{3,})/g, '……');
    s = s.replace(/。\s*…/g, '……');
    s = s.replace(/。/g, '、');
    s = s.replace(/、{2,}/g, '、');
    s = s.replace(/^[、\s\u3000]+/, '').replace(/[、\s\u3000]+$/, '');
  }

  for (const [from, to] of DICT) {
    s = s.split(from).join(to);
  }
  return s.trim();
}

type ScopeKind = 'open' | 'close';

type ScopeToken = {
  name: string;
  kind: ScopeKind;
  start: number;
  end: number;
};

type ScopeSpan = {
  name: string;
  start: number;
  openEnd: number;
  closeStart: number;
  end: number;
};

const SCOPE_TOKEN_RE = new RegExp(`<(\\/?)(${SCOPE_TAG_NAMES.join('|')})>`, 'g');

function scanScopeTokens(text: string): ScopeToken[] {
  const tokens: ScopeToken[] = [];
  SCOPE_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SCOPE_TOKEN_RE.exec(text)) !== null) {
    tokens.push({
      name: m[2],
      kind: m[1] ? 'close' : 'open',
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return tokens;
}

function buildScopeSpans(tokens: ScopeToken[]): ScopeSpan[] {
  const stacks = new Map<string, ScopeToken[]>();
  const spans: ScopeSpan[] = [];
  for (const token of tokens) {
    if (token.kind === 'open') {
      const stack = stacks.get(token.name) ?? [];
      stack.push(token);
      stacks.set(token.name, stack);
    } else {
      const stack = stacks.get(token.name);
      const open = stack?.pop();
      if (open) {
        spans.push({
          name: token.name,
          start: open.start,
          openEnd: open.end,
          closeStart: token.start,
          end: token.end,
        });
      }
    }
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}

function activeScopeSpans(spans: ScopeSpan[], pos: number): ScopeSpan[] {
  return spans
    .filter((span) => span.openEnd <= pos && span.closeStart >= pos)
    .sort((a, b) => a.start - b.start);
}

function isInsideTagSpan(ranges: Array<[number, number]>, pos: number): boolean {
  return ranges.some(([s, e]) => pos > s && pos < e);
}

function tagSpanEndAt(ranges: Array<[number, number]>, pos: number): number {
  for (const [s, e] of ranges) {
    if (pos > s && pos < e) return e;
  }
  return pos;
}

/** Avoid splitting in the middle of a UTF-16 surrogate pair (e.g. emoji or CJK Ext-B). */
function clampCodePointBoundary(text: string, pos: number, minPos: number): number {
  if (pos <= minPos || pos >= text.length) return pos;
  const prev = text.charCodeAt(pos - 1);
  const curr = text.charCodeAt(pos);
  if (prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff) {
    return pos - 1 > minPos ? pos - 1 : pos + 1;
  }
  return pos;
}

/**
 * Build ranges that must not be split through:
 * - bracket tags `[...]` are protected (overlong brackets keep their delimiters),
 * - every scope tag token is protected,
 * - short scope spans (<= maxChars) are protected as a whole, while overlong
 *   scopes allow interior sentence splits so chunks stay under TTS limits.
 */
function buildProtectedRanges(
  text: string,
  maxChars: number,
  tokens: ScopeToken[],
  spans: ScopeSpan[],
): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const bracketRe = /\[([^\]]*)\]/g;
  let m: RegExpExecArray | null;
  while ((m = bracketRe.exec(text)) !== null) {
    const s = m.index;
    const e = m.index + m[0].length;
    if (e - s <= maxChars) {
      out.push([s, e]);
    } else {
      out.push([s, s + 1], [e - 1, e]);
    }
  }
  // speech.cpp Drama 3 speaker tags, e.g. <|speaker:0|>, must never be cut.
  const speakerTagRe = /<\|[^|>\r\n]{1,32}\|>/g;
  while ((m = speakerTagRe.exec(text)) !== null) {
    out.push([m.index, m.index + m[0].length]);
  }
  for (const token of tokens) out.push([token.start, token.end]);
  for (const span of spans) {
    if (span.end - span.start <= maxChars) out.push([span.start, span.end]);
  }
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

function scopePrefix(spans: ScopeSpan[], pos: number): string {
  return activeScopeSpans(spans, pos)
    .map((span) => `<${span.name}>`)
    .join('');
}

function scopeSuffix(spans: ScopeSpan[], pos: number): string {
  return activeScopeSpans(spans, pos)
    .slice()
    .reverse()
    .map((span) => `</${span.name}>`)
    .join('');
}

/**
 * Avoid boundaries that would put only a closing tag at the start of a chunk or
 * only an opening tag at the end of a chunk. Moving past a closing token keeps
 * the wrapped length unchanged because the same closing tag is no longer added
 * by suffix wrapping.
 */
function adjustBoundaryForTags(
  text: string,
  pos: number,
  cursor: number,
  tokens: ScopeToken[],
): number {
  let next = Math.min(Math.max(pos, cursor), text.length);
  for (let step = 0; step < tokens.length + 2; step++) {
    let moved = false;
    for (const token of tokens) {
      if (token.kind === 'open' && token.end === next && token.start > cursor) {
        next = token.start;
        moved = true;
        break;
      }
    }
    if (moved) continue;
    for (const token of tokens) {
      if (token.kind === 'close' && token.start === next) {
        next = token.end;
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  return Math.min(Math.max(next, cursor), text.length);
}

/**
 * Split raw text into raw chunks, closing every scope active at the chunk end
 * and re-opening it at the next chunk start. Returned chunks are not yet
 * normalized.
 */
function splitProtectedChunks(text: string, targetChars: number, maxChars: number): string[] {
  const tokens = scanScopeTokens(text);
  const spans = buildScopeSpans(tokens);
  const ranges = buildProtectedRanges(text, maxChars, tokens, spans);
  const out: string[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    while (cursor < text.length && /[\s\u3000]/.test(text[cursor])) cursor++;
    if (cursor >= text.length) break;

    const prefix = scopePrefix(spans, cursor);
    const tailSuffix = scopeSuffix(spans, text.length);
    if (text.length - cursor + prefix.length + tailSuffix.length <= maxChars) {
      const content = text.slice(cursor).trim();
      if (content) out.push(`${prefix}${content}${tailSuffix}`);
      break;
    }

    let contentMax = Math.min(text.length - cursor, Math.max(12, maxChars - prefix.length));
    let splitAt = cursor;
    for (let attempt = 0; attempt < 8; attempt++) {
      const maxEnd = Math.min(text.length, cursor + contentMax);
      const targetEnd = Math.min(cursor + targetChars, maxEnd);
      splitAt = findSplitIndex(text, cursor, targetEnd, maxEnd, ranges);
      splitAt = tagSpanEndAt(ranges, splitAt);
      splitAt = clampCodePointBoundary(text, splitAt, cursor);
      splitAt = adjustBoundaryForTags(text, splitAt, cursor, tokens);
      if (splitAt <= cursor) {
        splitAt = clampCodePointBoundary(text, Math.min(cursor + contentMax, text.length), cursor);
      }
      const suffix = scopeSuffix(spans, splitAt);
      const wrappedLength = prefix.length + (splitAt - cursor) + suffix.length;
      if (wrappedLength <= maxChars || splitAt <= cursor + 1 || contentMax <= 12) break;
      contentMax = Math.max(12, contentMax - (wrappedLength - maxChars) - 1);
    }

    if (splitAt <= cursor) break;
    const suffix = scopeSuffix(spans, splitAt);
    const content = text.slice(cursor, splitAt).trim();
    if (content) out.push(`${prefix}${content}${suffix}`);
    cursor = splitAt;
  }
  return out;
}

const SCOPE_PREFIX_RE = new RegExp(`^(?:<(?:${SCOPE_TAG_NAMES.join('|')})>)+`);
const SCOPE_SUFFIX_RE = new RegExp(`(?:</(?:${SCOPE_TAG_NAMES.join('|')})>)+$`);

function normalizeWrappedChunk(part: string, periodMode: TtsPeriodMode): string {
  const open = part.match(SCOPE_PREFIX_RE)?.[0] ?? '';
  let rest = part.slice(open.length);
  const close = rest.match(SCOPE_SUFFIX_RE)?.[0] ?? '';
  if (close) rest = rest.slice(0, rest.length - close.length);
  return `${open}${normalizeTTS(rest, periodMode)}${close}`;
}

function splitToNormalizedChunks(
  text: string,
  targetChars: number,
  maxChars: number,
  threshold: number,
  periodMode: TtsPeriodMode,
  alreadyNormalized: boolean,
  depth = 0,
): string[] {
  const parts = splitProtectedChunks(text, targetChars, maxChars);
  const out: string[] = [];
  for (const part of parts) {
    const normalized = alreadyNormalized ? part : normalizeWrappedChunk(part, periodMode);
    if (!normalized) continue;
    if (normalized.length > threshold && depth < 4) {
      const cap = Math.min(maxChars, threshold);
      const deeper = splitToNormalizedChunks(
        normalized,
        targetChars,
        cap,
        threshold,
        periodMode,
        true,
        depth + 1,
      );
      const progressed =
        deeper.length > 1 || (deeper.length === 1 && deeper[0].length < normalized.length);
      if (progressed) {
        out.push(...deeper);
        continue;
      }
    }
    out.push(normalized);
  }
  return out;
}

function findSplitIndex(
  text: string,
  start: number,
  targetEnd: number,
  maxEnd: number,
  ranges: Array<[number, number]>,
): number {
  const minPos = Math.min(text.length, start + 35);
  let strong = -1;
  let weak = -1;
  const limit1 = Math.min(targetEnd, text.length);

  for (let i = minPos; i < limit1; i++) {
    const ch = text[i];
    if (ch === '\n' || ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?') {
      if (!isInsideTagSpan(ranges, i + 1)) strong = i + 1;
    } else if (ch === '…') {
      if (text[i + 1] !== '…' && !isInsideTagSpan(ranges, i + 1)) strong = i + 1;
    } else if (ch === '、' || ch === '，' || ch === ' ' || ch === '\u3000') {
      if (!isInsideTagSpan(ranges, i + 1)) weak = i + 1;
    }
  }
  if (strong > start) return strong;
  if (weak > start) return weak;

  const limit2 = Math.min(maxEnd, text.length);
  for (let j = limit1; j < limit2; j++) {
    const ch = text[j];
    if (
      ch === '\n' ||
      ch === '。' ||
      ch === '！' ||
      ch === '？' ||
      ch === '!' ||
      ch === '?' ||
      (ch === '…' && text[j + 1] !== '…') ||
      ch === '、' ||
      ch === '，' ||
      ch === ' ' ||
      ch === '\u3000'
    ) {
      if (!isInsideTagSpan(ranges, j + 1)) return j + 1;
    }
  }
  return clampCodePointBoundary(text, Math.min(maxEnd, text.length), start);
}

export const TTS_LONG_SAFE_THRESHOLD = 220;

function splitRawPass(
  text: string,
  targetChars: number,
  maxChars: number,
  limit: number,
  depth: number,
): string[] {
  const parts = splitProtectedChunks(text, targetChars, maxChars)
    .map((part) => part.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (part.length > limit && depth < 4) {
      const deeper = splitRawPass(part, targetChars, Math.min(maxChars, limit), limit, depth + 1);
      const progressed =
        deeper.length > 1 || (deeper.length === 1 && deeper[0].length < part.length);
      if (progressed) {
        out.push(...deeper);
        continue;
      }
    }
    out.push(part);
  }
  return out;
}

/**
 * Split text without Irodori-specific normalisation (period replacement,
 * reading dictionary, bracket stripping) for other TTS providers.
 */
export function splitRawSpeechChunks(
  rawText: string,
  splitMode: TtsSplitMode = 'none',
): string[] {
  const raw = spokenStory(String(rawText ?? '')).trim();
  if (!raw) return [];
  const use120 = splitMode === '120';
  const threshold = use120 ? 120 : TTS_LONG_SAFE_THRESHOLD;
  const targetChars = use120 ? 120 : 160;
  const maxChars = use120 ? 170 : 210;
  if (raw.length <= threshold) return [raw];
  return splitRawPass(raw, targetChars, maxChars, threshold, 0);
}

export function splitSpeechChunks(
  rawText: string,
  periodMode: TtsPeriodMode = 'comma',
  splitMode: TtsSplitMode = 'none',
): string[] {
  const raw = spokenStory(String(rawText || '')).replace(/[「」『』♡♥]/g, '').trim();
  if (!raw) return [];

  // Keep existing single-chunk behavior (and cache keys) for normal lines,
  // while auto-splitting very long paragraphs (>220 chars) so TTS servers
  // with per-request duration limits (e.g. Irodori-TTS 60s max) never fail.
  const use120 = splitMode === '120';
  const threshold = use120 ? 120 : TTS_LONG_SAFE_THRESHOLD;
  const targetChars = use120 ? 120 : 160;
  const maxChars = use120 ? 170 : 210;
  const single = normalizeTTS(raw, periodMode);
  if (!single) return [];
  if (raw.length <= threshold && single.length <= threshold) return [single];
  if (raw.length <= threshold) {
    // Dictionary expansion can push an otherwise short line past the safe
    // length after normalization; split the normalized text as well.
    return splitToNormalizedChunks(
      single,
      targetChars,
      Math.min(maxChars, threshold),
      threshold,
      periodMode,
      true,
    );
  }
  return splitToNormalizedChunks(raw, targetChars, maxChars, threshold, periodMode, false);
}

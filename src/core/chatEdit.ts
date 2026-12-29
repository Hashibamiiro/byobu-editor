/**
 * Changing a chat afterwards: another text, one message less, back to an earlier
 * point, or another chat from there. What hangs on messages by id or by position
 * (axes, backdrops, memory) goes along, so that the stage shows the chat as it is.
 */
import type { ChatMessage, SessionRecord } from '../types/storage';
import type { ChatStageSnapshot } from './chatStageParser';
import { sanitizeSessionBackdrop, trimBackdropEvents } from './backdrop.ts';
import { isMemo, normalizeSessionMemory, type SessionMemoryState } from './longTermMemory.ts';
import type { ScriptSent } from './scriptContext.ts';
import { sessionUpTo } from './sessionReplay.ts';
import { uuid } from './stable.ts';

/** Imported logs may lack ids, and nothing can be anchored to such a message. */
export function withMessageIds(messages: ReadonlyArray<ChatMessage>): ChatMessage[] {
  return messages.map((m) => (m.id ? m : { ...m, id: uuid() }));
}

const variantsOf = (m: ChatMessage): string[] => (Array.isArray(m.swipes) && m.swipes.length ? m.swipes : [m.data]);
export const activeVariant = (m: ChatMessage): number =>
  (typeof m.activeSwipe === 'number' ? Math.max(0, Math.min(m.activeSwipe, variantsOf(m).length - 1)) : 0);

/**
 * Whether two copies of a chat hold the same conversation, unshown variants included.
 * What was agreed to on screen must not be done to messages that nobody has seen.
 */
export function sameConversation(a: ReadonlyArray<ChatMessage>, b: ReadonlyArray<ChatMessage>): boolean {
  return a.length === b.length && a.every((m, i) => {
    const n = b[i], all = variantsOf(m), others = variantsOf(n);
    return m.id === n.id && m.role === n.role && m.data === n.data && activeVariant(m) === activeVariant(n)
      && all.length === others.length && all.every((s, k) => s === others[k]);
  });
}

/** Whether the variant shown ended at the length limit. */
export const isCut = (m: ChatMessage): boolean => m.cuts?.[activeVariant(m)] === true;

function putCuts(m: ChatMessage, cuts: boolean[]): ChatMessage {
  const { cuts: _old, ...rest } = m;
  return cuts.some(Boolean) ? { ...rest, cuts } : rest;
}

/** How much of the script the variant shown was written from; nothing when all of it was, or when it is not known. */
export const scriptSentOf = (m: ChatMessage | undefined): ScriptSent | undefined => m?.scriptSent?.[activeVariant(m)] ?? undefined;

/** The first message the variant shown was written from, when not all of them were sent. */
export const sentFromOf = (m: ChatMessage | undefined): string | undefined => m?.sentFrom?.[activeVariant(m)] ?? undefined;

/** Another variant of a reply, shown at once; the earlier ones stay. */
export function addVariant(m: ChatMessage, text: string, snapshot: ChatStageSnapshot | undefined, cut: boolean, sent?: ScriptSent, from?: string): ChatMessage {
  const before = variantsOf(m);
  return putCuts({
    ...m,
    data: text,
    swipes: [...before, text],
    activeSwipe: before.length,
    stageSnapshots: [...before.map((_, i) => m.stageSnapshots?.[i]), snapshot],
    ...(from || m.sentFrom ? { sentFrom: [...before.map((_, i) => m.sentFrom?.[i] ?? null), from ?? null] } : {}),
    ...(sent || m.scriptSent ? { scriptSent: [...before.map((_, i) => m.scriptSent?.[i] ?? null), sent ?? null] } : {}),
  }, [...before.map((_, i) => m.cuts?.[i] === true), cut]);
}

/** The message with another text in the variant shown. */
export function rewriteMessage(m: ChatMessage, text: string, snapshot?: ChatStageSnapshot): ChatMessage {
  if (m.role === 'user') return { ...m, data: text };
  const at = activeVariant(m), all = variantsOf(m);
  return putCuts({
    ...m,
    data: text,
    swipes: all.map((s, i) => (i === at ? text : s)),
    activeSwipe: at,
    stageSnapshots: all.map((_, i) => (i === at ? snapshot : m.stageSnapshots?.[i])),
  }, all.map((_, i) => i !== at && m.cuts?.[i] === true));
}

/**
 * The stage of a rewritten reply: what the new text says, and what a script engine
 * had added to the old one without the text saying so. Where the text now says
 * something else than before, that is what the author wants.
 */
export function carrySnapshot(stored: ChatStageSnapshot | undefined, was: ChatStageSnapshot, now: ChatStageSnapshot): ChatStageSnapshot {
  const added = <T,>(a: Record<string, T> | undefined, b: Record<string, T> | undefined) =>
    Object.fromEntries(Object.entries(a ?? {}).filter(([k, v]) => b?.[k] !== v));
  const rewritten = (key: 'axes' | 'flags' | 'stats' | 'motions') =>
    Object.fromEntries(Object.entries(now[key] ?? {}).filter(([k, v]) => (was[key] as Record<string, unknown> | undefined)?.[k] !== v));
  const out: ChatStageSnapshot = { ...now };
  for (const key of ['axes', 'flags', 'stats', 'motions'] as const) {
    const merged = { ...now[key], ...added<any>(stored?.[key], was[key]), ...rewritten(key) };
    if (Object.keys(merged).length) (out as any)[key] = merged;
  }
  const moved = now.location && now.location !== was.location;
  if (!moved && stored?.location && stored.location !== was.location) out.location = stored.location;
  return out;
}

const changed = (memory: SessionMemoryState): SessionMemoryState => ({
  ...memory,
  revision: (memory.revision ?? 0) + 1,
  // A summary still being written speaks of positions that no longer hold.
  clearRevision: (memory.clearRevision ?? 0) + 1,
});

/** An empty chat begins anew, from the script as it is then. */
function begun(session: SessionRecord): SessionRecord {
  if (session.messages.length || !session.scriptContext) return session;
  const { scriptContext: _old, ...rest } = session;
  return rest;
}

/** The chat as it was before message `count`. */
export function rewindSession(session: SessionRecord, count: number): SessionRecord {
  const next = begun(sessionUpTo(session, count));
  if (!session.memory) return next;
  const memory = normalizeSessionMemory(session.memory, true);
  // Memos written by hand have no range and stay.
  const lost = memory.chunks.filter((c) => !isMemo(c) && c.toIndex >= count);
  return {
    ...next,
    memory: changed({
      ...memory,
      chunks: memory.chunks.filter((c) => !lost.includes(c)),
      summarizedUpTo: Math.min(memory.summarizedUpTo, count, ...lost.map((c) => c.fromIndex)),
    }),
  };
}

/**
 * The chat without one message. What the reader chose after it stays chosen, and so does
 * the place or backdrop it was sent with, when the chat went on from there.
 */
export function removeMessage(session: SessionRecord, index: number): SessionRecord {
  const messages = withMessageIds(session.messages);
  const gone = messages[index];
  if (!gone) return session;
  const before = index > 0 ? messages[index - 1].id! : null, after = messages[index + 1]?.id;
  const move = <E extends { atMessageId: string | null }>(events: ReadonlyArray<E>): E[] =>
    events.map((e) => (e.atMessageId === gone.id ? { ...e, atMessageId: before } : e));
  // In the order of the conversation, so that what comes to hang on the same message still
  // follows one another, and the oldest, which decides nothing any more, is the one to go.
  const position = new Map(messages.map((m, i) => [m.id!, 2 * i + 1]));
  const timeline = (session.backdropEvents ?? []).map((event) => ({ event, at: event.atMessageId === null ? -1 : position.get(event.atMessageId) ?? -1 }));
  const place = sanitizeSessionBackdrop(gone.backdrop) ?? (gone.locationId ? { locationId: gone.locationId } : null);
  if (place && index < messages.length - 1) {
    timeline.push({ event: { ...place, id: uuid(), atMessageId: gone.id!, ...(gone.time ? { createdAt: gone.time } : {}) }, at: 2 * index });
  }
  const backdropEvents = move(timeline.sort((x, y) => x.at - y.at).map((x) => x.event));
  const next: SessionRecord = begun({
    ...session,
    messages: messages.filter((_, i) => i !== index).map((m) => (m.sentFrom?.includes(gone.id!)
      ? { ...m, sentFrom: m.sentFrom.map((id) => (id !== gone.id ? id : after && after !== m.id ? after : null)) } : m)),
    ...(session.worldManualEvents ? { worldManualEvents: move(session.worldManualEvents) } : {}),
    ...(backdropEvents.length || session.backdropEvents ? { backdropEvents: trimBackdropEvents(backdropEvents) } : {}),
  });
  if (!session.memory) return next;
  const memory = normalizeSessionMemory(session.memory, true);
  next.memory = changed({
    ...memory,
    summarizedUpTo: memory.summarizedUpTo > index ? memory.summarizedUpTo - 1 : memory.summarizedUpTo,
    chunks: memory.chunks.flatMap((c) => {
      const from = c.fromIndex > index ? c.fromIndex - 1 : c.fromIndex;
      const to = c.toIndex > index ? c.toIndex - 1 : c.toIndex;
      if (isMemo(c)) return [{ ...c, fromIndex: from, toIndex: to }];
      const { single: _single, ...rest } = c;
      if (index < c.fromIndex || index > c.toIndex) return [{ ...c, fromIndex: from, toIndex: to }];
      // Nothing is left of what it told of.
      if (c.fromIndex === c.toIndex) return [];
      const last = c.toIndex - 1;
      return [{ ...rest, toIndex: last, ...(last === c.fromIndex ? { single: true } : {}) }];
    }),
  });
  return next;
}

/** Whether a summary tells of this message; it is not rewritten when the message changes. */
export const isSummarized = (session: SessionRecord, index: number): boolean =>
  !!session.memory?.chunks?.some((c) => !isMemo(c) && c.fromIndex <= index && index <= c.toIndex);

/** Asked of the model when a reply is to go on. */
export const CONTINUE_PROMPT = '直前のあなたの返事は途中です。最後の文字のすぐ後から、続きだけを書いてください。すでに書いた部分の繰り返し、前置き、説明は不要です。';

const breakOf = (gap: string): string => (/\n[^\S\n]*\n/.test(gap) ? '\n\n' : '\n');

/**
 * A reply as it is kept. One that was cut keeps the break or space at its end,
 * which tells where the next word belongs.
 */
export const keptReply = (raw: string, cut: boolean): string =>
  (cut ? raw.trimStart().replace(/\s+$/, (gap) => (gap.includes('\n') ? breakOf(gap) : gap)) : raw.trim());

const FULL_STOP = /[。．.]$/;
/** Where a sentence ends; a pause (… 〜) or a remark in brackets may stand in the middle of one. */
const ENDS = /(?:[。．.！？!?」』】〉》"”♪]|^（.*）|^\(.*\)|^\*.*\*)$/;
const FAMILIES: ReadonlyArray<readonly [RegExp, RegExp]> = [[/[「『]/g, /[」』]/g], [/[（(]/g, /[）)]/g], [/[【〈《“]/g, /[】〉》”]/g]];
const count = (s: string, re: RegExp): number => s.match(re)?.length ?? 0;
/** Whether a line ends within brackets, a quotation or *an action*. */
const isOpen = (line: string): boolean =>
  FAMILIES.some(([open, close]) => count(line, open) > count(line, close))
  || count(line, /"/g) % 2 === 1 || count(line.replace(/^\s*\*\s/, ''), /\*/g) % 2 === 1;
/** What follows a closed quotation (or a name that ends in 。) within the same sentence. */
const GOES_ON = new RegExp('^(?:' + [
  // と, unless it begins a word of its own
  'と(?!ても|にかく|ころ|きどき|きに|うとう|うに|りあえず|もかく|もあれ|もに|もだち|っさ|っくに|っておき|つぜん|ある|んでも|お[いくっり]|なり|しょ|びら|びこ|びだ|まど|たん|りわけ|はいえ|うに|きめ)',
  // particles before a word that shows where it begins
  '[はがのもにで](?=[\\p{Script=Han}\\p{Script=Katakana}、「『])', 'の(?:よう|あと|ひと|こと|まま)', 'に(?:うなず|こた|ついて|は)', 'では(?!、|また)',
  'って', 'など', 'なんて', '[をへ]', 'だ(?:った(?!ら)|と|け(?!ど)|ろう)', 'です(?!ので|から|が)', 'でした',
].join('|') + ')', 'u');
/** After a full stop that is not within brackets: only what cannot begin a sentence (the name モーニング娘。 and its の曲). */
const NEVER_BEGINS = /^(?:を|[はがのに](?=[\p{Script=Han}\p{Script=Katakana}「『]))/u;
/** Scripts that put a space between words. */
const SPACED = '\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{Script=Hangul}0-9';
const STARTS_WORD = new RegExp(`^[${SPACED}]`, 'u'), ENDS_WORD = new RegExp(`[${SPACED}]\\p{M}*$`, 'u');
const WORD_THEN_MARKS = new RegExp(`[${SPACED}]\\p{M}*[,;:.!?]*["”’')*]*$`, 'u'), MARK_THEN_WORD = new RegExp(`^["“‘'(*]?[${SPACED}]`, 'u');
/** A hyphen or apostrophe goes on with the word: three-inch, l'école. */
const WORD_JOINER = new RegExp(`^[-‐‑'’][${SPACED}]`, 'u');
const KANA = [/[\p{Script=Hiragana}ー]/u, /[\p{Script=Katakana}ー]/u];
/** The same few signs over and over are no sign of a repetition by the model. */
const isPattern = (s: string): boolean => s.length < 40 && /^(.+?)\1+$/s.test(s);

/** How much of the beginning of `b` says the end of `a` again. `parted`: a space or break stands between them. */
function overlap(a: string, b: string, parted: boolean): number {
  const last = a.slice(a.lastIndexOf('\n') + 1);
  for (let n = Math.min(a.length, b.length); n >= 2; n -= 1) {
    if (!a.endsWith(b.slice(0, n))) continue;
    const again = b.slice(0, n), before = a.slice(0, -n), after = b.slice(n);
    if (isPattern(again)) continue;
    // A separated count can precede a product's dimensions or face value.
    // If reading it as an echo would lose that count, prefer to keep both.
    if (parted && /^\p{Nd}+$/u.test(again)
      && /^(?:[×✕]\s*\p{Nd}|[\p{Sc}\p{Script=Han}\p{Script=Hangul}])/u.test(after)) continue;
    // Whole words only: "star" is not said again by "starting".
    if (STARTS_WORD.test(again) && ENDS_WORD.test(before)) continue;
    // An explicit gap before a compound or unit describes another quantity:
    // one hundred one hundred-dollar bills, 100 100% cotton shirts.
    if (parted && ENDS_WORD.test(again) && (WORD_JOINER.test(after)
      || (/\d$/u.test(again) && /^(?:[%％‰°]|[.,/:]\d)/u.test(after)))) continue;
    if (!/\s/.test(again) && ENDS_WORD.test(again)
      && (n !== last.length || parted) && STARTS_WORD.test(after)) continue;
    // Said twice already, it is said again on purpose: very, very, very.
    if (before.replace(/[\s、,，]+$/u, '').endsWith(again)) continue;
    if (n >= 8 || n === last.length) return n;
    // No word begins with ー.
    if (again.startsWith('ー') && /\p{L}/u.test(again.slice(1))) return n;
    if (n < 3 || !/\p{L}/u.test(again)) continue;
    // A few kana within longer words are alike by chance: わかった, かったるい; 見つけた, つけた火.
    const kana = KANA.find((k) => [...again].every((x) => k.test(x)));
    if (kana && (kana.test(before.slice(-1)) || kana.test(after.slice(0, 1)) || (kana === KANA[0] && /\p{Script=Han}$/u.test(before)))) continue;
    return n;
  }
  return 0;
}

/**
 * One text from a reply and its continuation, which may begin with a few words again.
 * `names` are those of the characters: a line one of them speaks starts its own line.
 */
export function joinContinuation(text: string, more: string, names: ReadonlyArray<string> = []): string {
  const a = text.trimEnd(), b = more.trimStart();
  if (!b) return text;
  if (!a) return b;
  const held = text.slice(a.length), lead = more.slice(0, more.length - b.length);
  const said = overlap(a, b, !!held || !!lead);
  // Across a break, a few signs alike are the beginning of something new.
  if (said && (!(held.includes('\n') || lead.includes('\n')) || said >= 8 || said === a.length - a.lastIndexOf('\n') - 1)) return a + b.slice(said);
  if (held.includes('\n')) return a + breakOf(held) + b;
  const line = a.slice(a.lastIndexOf('\n') + 1);
  // Within a tag, not even a space may come in between.
  if (count(line, /\[/g) > count(line, /\]/g)) return a + b;
  const open = isOpen(line);
  if (lead.includes('\n') && !open) return `${a}\n${b}`;
  const gap = held || (lead.includes('\n') ? '' : lead);
  if (gap) return a + gap + b;
  // Tags are not seen by the reader; what counts is the text before them.
  const seen = line.replace(/\[\[[^\]]*\]\]/g, '').trimEnd();
  if (!seen || /^\[[^\]]*\]$/.test(seen)) return a + b;
  if (/[A-Za-z][’']$/.test(seen) && /^(?:t|s|d|m|ll|re|ve)\b/.test(b)) return a + b;
  if (/\d[.,:]?$/.test(seen) && /^\d/.test(b)) return a + b;
  if (WORD_THEN_MARKS.test(seen) && MARK_THEN_WORD.test(b)) return `${a} ${b}`;
  if (open || /^[」』）)】〉》”、。，．,.!?！？]/.test(b)) return a + b;
  if (/^\[[^[\]]+\]/.test(b) || names.some((n) => n && b.startsWith(n) && /^[：:\s]*[「『]/.test(b.slice(n.length)))) return `${a}\n${b}`;
  // Something said aloud after a pause gets a line, too.
  if (/[…‥〜～）)*]$/.test(seen) && /^[「『]/.test(b)) return `${a}\n${b}`;
  if (FULL_STOP.test(seen)) return NEVER_BEGINS.test(b) ? a + b : `${a}\n${b}`;
  return ENDS.test(seen.trim()) && !GOES_ON.test(b) ? `${a}\n${b}` : a + b;
}

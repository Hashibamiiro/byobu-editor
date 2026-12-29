/**
 * Lightweight Hybrid Stage & Speech Parser for LLM Chat replies (Phase 3.0).
 *
 * Hybrid design:
 * 1. Optional lightweight tag layer: `[キャラ名:表情] 「台詞」` or `[キャラ名:表情] 台詞`.
 *    Validates actor & expression against `script.cast`; unknown expressions
 *    gracefully fall back to `normal`, unknown actors never crash.
 * 2. Zero-config engine layer: standard Japanese novel dialogue `キャラ名「台詞」`
 *    (matching registered cast display names) + plain narration (`地の文`).
 * 3. Produces clean display lines + a per-reply `stageSnapshot` for swipe-safe
 *    stage & expression synchronization and batch TTS pre-generation.
 */

import { parseMotionTag, type MotionNow } from './motionNow.ts';

export type ChatParsedLine = {
  speaker: string;      // actorId or 'narrator'
  speakerName: string;  // display name
  text: string;         // clean text (without internal [name:expr] tag)
  emotion?: string;     // validated expression key if specified
  voice: string;        // resolved actor voice ('' if unset)
};

export type ChatStageSnapshot = {
  activeSpeaker?: string;
  emotions: Record<string, string>; // actorId -> validated expression key
  axes?: Record<string, string>;    // Phase 4.0a: world axisId -> optionId
  location?: string;                // Phase 4.0a: world map pinId
  flags?: Record<string, boolean>;  // Phase 4.0b: world flag -> boolean
  stats?: Record<string, string>;   // Phase 4.0b: world statusItem id -> updated value
  motions?: MotionNow;              // how much more or less characters move from here on
};

export type ParsedChatReply = {
  lines: ChatParsedLine[];
  directionsOnly?: boolean;
  stageSnapshot: ChatStageSnapshot;
};

type CastLookup = {
  byName: Map<string, { id: string; name: string; voice: string; expressions: Set<string> }>;
  sortedNames: string[];
  narratorVoice: string;
};

function buildCastLookup(script: any): CastLookup {
  const byName = new Map<string, { id: string; name: string; voice: string; expressions: Set<string> }>();
  let narratorVoice = '';
  if (script?.cast && typeof script.cast === 'object') {
    for (const [id, actor] of Object.entries<any>(script.cast)) {
      if (!actor || typeof actor !== 'object') continue;
      if (id === 'narrator') {
        narratorVoice = typeof actor.voice === 'string' ? actor.voice : '';
        continue;
      }
      const name = typeof actor.name === 'string' && actor.name.trim() ? actor.name.trim() : id;
      const exprs = new Set<string>();
      if (actor.expressions && typeof actor.expressions === 'object') {
        for (const k of Object.keys(actor.expressions)) exprs.add(k);
      }
      if (actor.sprites && typeof actor.sprites === 'object') {
        for (const k of Object.keys(actor.sprites)) exprs.add(k);
      }
      const entry = {
        id,
        name,
        voice: typeof actor.voice === 'string' ? actor.voice : '',
        expressions: exprs,
      };
      byName.set(name, entry);
      if (!byName.has(id)) byName.set(id, entry);
    }
  }
  const sortedNames = [...byName.keys()].sort((a, b) => b.length - a.length);
  return { byName, sortedNames, narratorVoice };
}

function resolveEmotion(actor: { expressions: Set<string> }, rawEmotion: string | undefined): string | undefined {
  if (!rawEmotion) return undefined;
  const key = rawEmotion.trim();
  if (!key) return undefined;
  if (actor.expressions.has(key)) return key;
  if (actor.expressions.has('normal')) return 'normal';
  return undefined;
}

/**
 * Strip a single matching outer pair of Japanese dialogue brackets (`「...」` or `『...』`)
 * so importing chat dialogue into script lines never creates double brackets `「「…」」`.
 */
export function stripOuterDialogueBrackets(text: string): string {
  const trimmed = String(text ?? '').trim();
  if (trimmed.length < 2) return trimmed;
  const pairs: ReadonlyArray<[string, string]> = [
    ['「', '」'],
    ['『', '』'],
  ];
  for (const [open, close] of pairs) {
    if (trimmed.startsWith(open) && trimmed.endsWith(close)) {
      let depth = 0;
      let closesEarly = false;
      for (let i = 0; i < trimmed.length; i++) {
        const ch = trimmed[i];
        if (ch === open) depth++;
        else if (ch === close) {
          depth--;
          if (depth === 0 && i < trimmed.length - 1) {
            closesEarly = true;
            break;
          }
        }
      }
      if (!closesEarly && depth === 0) {
        return trimmed.slice(1, -1).trim();
      }
    }
  }
  return trimmed;
}

const WORD = '[\\p{L}_][\\p{L}\\p{N}_-]*', NUMBER = '[-+]?\\d+(?:\\.\\d+)?%?', NEXT = `[ \\t]*[,，、][ \\t]*(?=${WORD}[ \\t]*[=＝])`;
/** `mood:on`, `アリス:normal`, `アリス:breath=2,head=1.5`: values whose end is known, whatever is written right behind them. */
const known = (name: string): string => `${name}[ \\t]*[:：][ \\t]*(?:(?:on|off|true|false|1|0|normal|reset)(?![a-z0-9_])|通常|標準|${WORD}[ \\t]*[=＝][ \\t]*${NUMBER}(?:${NEXT}${WORD}[ \\t]*[=＝][ \\t]*${NUMBER})*)`;
const NAME = '[^\\s\\[［【\\]］】「」『』（）()。、，,．.！!？?…:：=＝]{1,40}';
const HEAD = '[ \\t]*byobu[ \\t]*[:：][ \\t]*[a-z][a-z0-9_-]*[ \\t]*[=＝]';
/** Within one sentence: a full stop or comma belongs to it only in a file name or a list. */
const INSIDE = `(?:[^\\[［【\\]］】\\r\\n「『。、，,．.！？!?…]|[.．](?=[\\p{L}\\p{N}_])|${NEXT})*`;
const CLOSED = new RegExp(`\`*(?:[\\[［]{1,2}${HEAD}(${INSIDE})\\s*[\\]］]{1,2}|【{1,2}${HEAD}(${INSIDE})\\s*】{1,2})\`*`, 'giu');
/** Without its brackets a direction ends with its value: a known one, a word in plain letters, or a short one that stands apart. */
const PLAIN = '[a-z0-9_]+(?:[.:/+%-]+[a-z0-9_]+)*%?';
const SHORT = '[^\\s\\[［【\\]］】「」『』（）()。、，,．.！!？?…]{1,12}(?=[ \\t\\r\\n\\]］】]|$)';
const OPEN = new RegExp(`\`*[\\[［【]{1,2}${HEAD}[ \\t]*(?:${known(NAME)}|[a-z0-9_-]+[:：][ \\t]*(?![\\x00-\\x7f])${SHORT}|${PLAIN}(?:${NEXT}${WORD}[=＝]${PLAIN})*|${SHORT})?(?:[ \\t、，,]*[\\]］】]{1,2})?\`*`, 'giu');
/** A note of one sentence, in brackets that are not the usual ones. */
const NOTE = new RegExp([['［', '］'], ['【', '】']].map(([open, close]) => `\`*${open}{1,2}[ \\t]*byobu[ \\t]*[:：][ \\t]*stat[ \\t]*[=＝][ \\t]*[^\\s:：\\[［【\\]］】。]{1,60}[:：](?![-+\\d])[^\\s\\[［【\\]］】「『。！？!?]{1,200}[。！？!?]+[ \\t]*${close}{1,2}\`*`).join('|'), 'giu');
const COMPLETE_MOTION_LIST = new RegExp(`^[^:：]+[:：][ \\t]*${WORD}[ \\t]*[=＝][ \\t]*${NUMBER}(?:[ \\t]*[,，、][ \\t]*${WORD}[ \\t]*[=＝][ \\t]*${NUMBER})*[ \\t]*$`, 'u');
const VALUE = new RegExp(`^${known('[^:：。、，,．.！!？?…]{1,60}')}`, 'iu');
/** What stands behind a value that has ended; null when there is nothing more. */
const spill = (value: string): string | null => { const m = VALUE.exec(value), rest = m ? value.slice(m[0].length) : ''; return /[^\s。、，,.」』）)]/.test(rest) ? rest : null; };

type Marks = { text: string; axes: Record<string, string>; flags: Record<string, boolean>; stats: Record<string, string>; motions: MotionNow; location?: string; hadMarker: boolean };
/** Takes the neutral world-state markers out of a reply, and reads them. */
function readMarks(rawText: string, cast: any): Marks {
  const axes: Record<string, string> = {};
  const flags: Record<string, boolean> = {};
  const stats: Record<string, string> = {};
  const motions: MotionNow = {};
  let location: string | undefined;
  const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
  // Extract optional neutral world-state markers:
  // `[[byobu:axis=id:val]]`, `[[byobu:loc=pinId]]`, `[[byobu:flag=key:on|off]]`, `[[byobu:stat=id:val]]`,
  // `[[byobu:motion=actor:breath=2,head=1.5]]`
  const original = String(rawText || '');
  // Preserve genuine private-use letters (including custom glyphs in an author's font).
  let gone = '\uE000';
  while (original.includes(gone)) gone += '\uE000';
  let hadMarker = false;
  const mark = () => { hadMarker = true; return gone; };
  const text = original.replace(
    /`*\[\[byobu:(axis|loc|flag|stat|motion)=([^\[\]\r\n]+)\s*\]\]`*/gi,
    (_m, kind: string, val: string) => {
      const k = kind.toLowerCase();
      const v = val.trim();
      // Brackets that close only after a sentence do not make it a part of the direction.
      const kept = (k === 'flag' || (k === 'motion' && !COMPLETE_MOTION_LIST.test(v))) ? spill(v) : null;
      if (kept !== null) return mark() + kept;
      if (k === 'axis') {
        const sep = v.indexOf(':');
        if (sep > 0 && sep < v.length - 1) {
          const ak = v.slice(0, sep).trim();
          const av = v.slice(sep + 1).trim();
          if (ak && av && !forbidden.has(ak)) axes[ak] = av;
        }
      } else if (k === 'loc' && v && !forbidden.has(v)) {
        location = v;
      } else if (k === 'flag') {
        const sep = v.indexOf(':');
        if (sep === -1) {
          if (v && !forbidden.has(v)) flags[v] = true;
        } else if (sep > 0 && sep < v.length - 1) {
          const fk = v.slice(0, sep).trim();
          const fv = v.slice(sep + 1).trim().toLowerCase();
          if (fk && !forbidden.has(fk)) {
            if (fv === 'on' || fv === 'true' || fv === '1') flags[fk] = true;
            else if (fv === 'off' || fv === 'false' || fv === '0') flags[fk] = false;
          }
        }
      } else if (k === 'stat') {
        const sep = v.indexOf(':');
        if (sep > 0 && sep < v.length - 1) {
          const sk = v.slice(0, sep).trim();
          const sv = v.slice(sep + 1).trim();
          if (sk && !forbidden.has(sk)) stats[sk] = sv;
        }
      } else if (k === 'motion') Object.assign(motions, parseMotionTag(v, cast));
      return mark();
    },
  )
    // One that is written wrongly does nothing, but is not for the reader either. What follows its value is.
    .replace(NOTE, mark)
    .replace(CLOSED, (_all, ...of: any[]) => { const value = String(of[0] ?? of[1] ?? '').trim(), kept = spill(value); return kept === null ? mark() : mark() + kept; })
    .replace(OPEN, mark)
    // The comma, or bracket, that parted it from the sentence.
    .replace(new RegExp('^([ \\t]*' + gone + ')[ \\t]*[、，,：:」』）)。\\]］】]+', 'gm'), '$1')
    // A punctuation-only line under a marker is not a line of dialogue.
    .replace(new RegExp('^[ \\t]*' + gone + '(?:[ \\t]*' + gone + ')*[ \\t]*(?:\\r?\\n)?[ \\t]*[。、.,]*[ \\t]*$', 'gm'), '')
    .replaceAll(gone, '');
  return { text, axes, flags, stats, motions, location, hadMarker };
}
/** A text without the markers, for one that is read line by line. */
export const withoutMarks = (rawText: string): string => readMarks(rawText, undefined).text;

/**
 * Parse raw LLM reply text into structured dialogue/narration lines and stage snapshot.
 */
export function parseChatReply(rawText: string, script: any): ParsedChatReply {
  const lookup = buildCastLookup(script);
  const { text: cleanedRaw, axes, flags, stats, motions, location, hadMarker } = readMarks(rawText, script?.cast);
  const rawLines = cleanedRaw.split(/\r?\n/);
  const lines: ChatParsedLine[] = [];
  const emotions: Record<string, string> = {};
  let activeSpeaker: string | undefined;
  let pendingSpeaker: { id: string; name: string; voice: string; expressions: Set<string> } | null = null;
  let pendingEmotion: string | undefined;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // 1. Optional lightweight tag: [キャラ名:表情] 本文, [キャラ名：表情] 本文, or [キャラ名] 本文
    const tagMatch = /^[\[［]([^:：\]］]+?)(?:[:：]\s*([^\]］\s]+)\s*)?[\]］]\s*(?:[:：]\s*(?=[「『]))?(.*)$/.exec(trimmed);
    if (tagMatch) {
      const actor = lookup.byName.get(tagMatch[1].trim());
      if (actor) {
        const emotion = resolveEmotion(actor, tagMatch[2]);
        const body = tagMatch[3].trim();
        if (emotion) emotions[actor.id] = emotion;
        activeSpeaker = actor.id;
        if (body) {
          pendingSpeaker = null;
          pendingEmotion = undefined;
          lines.push({
            speaker: actor.id,
            speakerName: actor.name,
            text: body,
            emotion,
            voice: actor.voice,
          });
        } else {
          pendingSpeaker = actor;
          pendingEmotion = emotion;
        }
        continue;
      }
    }

    // 1b. Carry over standalone [キャラ名:表情] tag to immediately following bracketed dialogue
    if (pendingSpeaker && (trimmed.startsWith('「') || trimmed.startsWith('『'))) {
      activeSpeaker = pendingSpeaker.id;
      lines.push({
        speaker: pendingSpeaker.id,
        speakerName: pendingSpeaker.name,
        text: trimmed,
        emotion: pendingEmotion,
        voice: pendingSpeaker.voice,
      });
      pendingSpeaker = null;
      pendingEmotion = undefined;
      continue;
    }
    pendingSpeaker = null;
    pendingEmotion = undefined;

    // 2. Standard Japanese novel dialogue: キャラ名「台詞」 or キャラ名：「台詞」
    let matchedNovel = false;
    for (const name of lookup.sortedNames) {
      if (trimmed.startsWith(name)) {
        const rest = trimmed.slice(name.length).replace(/^[：:\s\u3000]+/, '');
        if (rest.startsWith('「') || rest.startsWith('『')) {
          const actor = lookup.byName.get(name)!;
          activeSpeaker = actor.id;
          lines.push({
            speaker: actor.id,
            speakerName: actor.name,
            text: rest,
            voice: actor.voice,
          });
          matchedNovel = true;
          break;
        }
      }
    }
    if (matchedNovel) continue;

    // 3. Fallback: narration (地の文)
    lines.push({
      speaker: 'narrator',
      speakerName: '地の文',
      text: trimmed,
      voice: lookup.narratorVoice,
    });
  }

  return {
    lines,
    ...(hadMarker && !cleanedRaw.trim() ? { directionsOnly: true } : {}),
    stageSnapshot: {
      activeSpeaker,
      emotions,
      ...(Object.keys(axes).length ? { axes } : {}),
      ...(location ? { location } : {}),
      ...(Object.keys(flags).length ? { flags } : {}),
      ...(Object.keys(stats).length ? { stats } : {}),
      ...(Object.keys(motions).length ? { motions } : {}),
    },
  };
}

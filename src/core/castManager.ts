/**
 * Pure character (cast) management logic for Byobu Editor (Phase 2.9.7a).
 *
 * Handles:
 * - Slot suggestion (auto-pick first free slot 1..7; when all 7 are occupied,
 *   surface replacement partners by slot or offstage voice-only slot 0).
 * - Unique actor ID generation.
 * - Smart expression name inference from dropped image filenames.
 * - Usage / reference scanning across active script & archived lines (safe delete).
 * - Pure, non-mutating add / update / delete planners.
 */

import { blinkState, facePartBases, isFacePart, mergeFaces, overlayState, type BlinkState, type OverlayState } from './faceParts.ts';
import { cleanMotion, editMotion, type Motion } from './poise.ts';
import { validateChronology } from './castCue.ts';
import {
  MAX_STAGE_ACTORS,
  STAGE_SLOTS,
  isStageSlot,
  isActorSlot,
} from '../types/cast.ts';

export {
  MAX_STAGE_ACTORS,
  MAX_STAGE_SLOT,
  STAGE_SLOTS,
  LEGACY_FUF_MAX_ACTORS,
  isStageSlot,
  isActorSlot,
} from '../types/cast.ts';

export type CastActorInput = {
  id?: string;
  name: string;
  voice?: string;
  slot: number; // 0 = offstage (voice-only), 1..7 = stage slot
  startOnStage?: boolean; // whether to add to initialCast (when slot 1..7 is free)
  expressions?: Record<string, string>; // expressionKey -> assetName
  outfits?: Record<string, string>; // outfitName -> assetName
  /** Faces to add for the outfits, with the pictures they go on; see faceParts.ts. */
  faces?: string[];
  removeFaces?: string[];
  /** null takes back what was written down. */
  motion?: Motion | null;
  /** By the name of the outfit, those that move in their own way; see outfitMotion.ts. */
  outfitMotions?: Record<string, Motion>;
  /** For a form row its persisted key before rename; null means it is a newly added row. */
  outfitMotionSources?: Record<string, string | null>;
  guestProfile?: string;
  shareGuestProfile?: boolean;
  imagePrompt?: string; // Phase 6.0: stored character appearance prompt for NAI / image gen
  imageNegativePrompt?: string; // Phase 6.0: optional character negative prompt
};

export type SlotSuggestion = {
  freeSlot: number | null;
  occupiedSlots: number[];
  partnersBySlot: Record<number, { id: string; name: string }[]>;
};

export type ActorUsage = {
  inScriptLines: number;
  inCastCues: number;
  inInitialCast: boolean;
  inArchivedLines: number;
  total: number;
  reasons: string[];
};

const isObj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const hasOwn = (o: object, k: string): boolean => Object.hasOwn(o, k);

/**
 * Inspect existing cast and initialCast to suggest a slot for a new actor.
 */
export function suggestSlot(cast: Record<string, any> | undefined, initialCast?: string[]): SlotSuggestion {
  const partnersBySlot: Record<number, { id: string; name: string }[]> = {};
  for (const slot of STAGE_SLOTS) partnersBySlot[slot] = [];
  const occupied = new Set<number>();
  if (isObj(cast)) {
    for (const [id, actor] of Object.entries(cast)) {
      if (id === 'narrator' || !isObj(actor)) continue;
      const slot = actor.slot;
      if (isStageSlot(slot)) {
        occupied.add(slot);
        partnersBySlot[slot].push({
          id,
          name: typeof actor.name === 'string' && actor.name.trim() ? actor.name.trim() : id,
        });
      }
    }
  }
  // If initialCast is present, slots occupied by initialCast are definitely occupied.
  if (Array.isArray(initialCast) && isObj(cast)) {
    for (const id of initialCast) {
      const slot = cast[id]?.slot;
      if (isStageSlot(slot)) occupied.add(slot);
    }
  }
  let freeSlot: number | null = null;
  for (const s of STAGE_SLOTS) {
    if (!occupied.has(s)) {
      freeSlot = s;
      break;
    }
  }
  return {
    freeSlot,
    occupiedSlots: [...occupied].sort((a, b) => a - b),
    partnersBySlot,
  };
}

/**
 * Generate a safe, unique ASCII actor ID from a display name.
 * `reservedIds` covers IDs kept by archived cast entries / roster notes so a
 * new actor never reuses an archived ID or inherits an orphaned memo.
 */
export function generateActorId(
  cast: Record<string, any> | undefined,
  displayName: string,
  reservedIds?: Iterable<string>,
): string {
  // `constructor` / `prototype` collide with Object.prototype members in lookups.
  const existing = new Set<string>(['narrator', '__proto__', 'constructor', 'prototype', ...(isObj(cast) ? Object.keys(cast) : [])]);
  if (reservedIds) {
    for (const id of reservedIds) {
      if (typeof id === 'string' && id.trim()) existing.add(id.trim());
    }
  }
  const ascii = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
  const base = ascii && /^[a-z]/.test(ascii) ? ascii : 'actor';
  if (!existing.has(base)) return base;
  let n = 1;
  while (existing.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

const KNOWN_EXPRESSIONS = [
  'normal', 'happy', 'smile', 'angry', 'annoyed', 'sad', 'blush',
  'surprised', 'shock', 'shy', 'cry', 'serious', 'smug', 'tired',
  'worried', 'confused', 'wink', 'fear', 'sleep', 'neutral',
];

const NOISE_TOKENS = new Set([
  'standing', 'stand', 'transparent', 'trans', 'cutin', 'cut', 'portrait',
  'sprite', 'char', 'chara', 'character', 'body', 'bust', 'full', 'upper',
  'old', 'new', 'v1', 'v2', 'v3', 'clean', 'merged', 'final', 'copy', 'patch',
  // What services call the files they make.
  'gemini', 'chatgpt', 'generated', 'image',
]);

// The day and the time that ChatGPT puts into a name: to the second, in words (2時35分), to the minute, or the day alone.
const MADE_AT = /^(chatgpt[\s_-]+image)[\s_-](?:.*?\d{4}.*[^\d](?:\d{1,2}[_.:]\d{2}[_.:]\d{2}|\d{1,2}[時时시点點]\s?\d{1,2}[分분](?:\s?\d{1,2}[秒초])?)|.*?\d{4}.*?[^\d]\d{1,2}[_.:]\d{2}|[a-z\u00c0-\u024f]{3,9}\.?[\s_]\d{1,2},?[\s_]\d{4}|\d{1,2}\.?[\s_][a-z\u00c0-\u024f]{3,9}\.?[\s_]\d{4})(?!\d)(?:[\s_-]*(?:[ap]\.?\s?m\.?(?![a-z])|[上下]午|午[前後]|오[전후]))?/i;

/**
 * Infer a clean expression key from an image filename, e.g.:
 * - "robbia_standing_normal_transparent.png" -> "normal"
 * - "standing_happy.png" -> "happy"
 * - "武装時.png" -> "武装時"
 */
export function guessExpressionFromFileName(fileName: string, actorHint?: string): string {
  // ChatGPT writes the date in the language of its user: "ChatGPT Image Jan 1, 2027, 02_35_51 PM.png".
  // Some have no seconds, or lines instead of the spaces.
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim().replace(MADE_AT, '$1 ');
  if (!base) return 'normal';

  // The id of the character is no expression, though it may sound like one (happy_standing_sad) or be of several words (actor_1).
  const words = base.split(/[_\-\s]+/).filter(Boolean), own = (actorHint ?? '').trim().toLowerCase().split(/[_\-\s]+/).filter(Boolean);
  const ownAt = (i: number) => own.length > 0 && own.every((w, j) => words[i + j]?.toLowerCase() === w);
  const tokens = (ownAt(0) && words.length > own.length ? words.slice(own.length) : words).join('_').toLowerCase().split(/[_.]+/).filter(Boolean);

  // 1. Direct match on known expression tokens
  for (const t of tokens) {
    if (KNOWN_EXPRESSIONS.includes(t)) return t;
  }

  // 2. Strip actorHint + noise tokens from original-case segments (preserves Japanese like 武装時)
  const rawTokens: string[] = [];
  for (let i = 0; i < words.length;) if (ownAt(i)) i += own.length; else rawTokens.push(words[i++]);
  // Services add the time or a code of 16 letters, often a few over and over: "Gemini_Generated_Image - 2027-01-01T143551.254.png",
  // "Gemini_Generated_Image_8kq2h68kq2h68kq2.png". What the author has added to it stays: "Gemini_Generated_Image_衣装2.png".
  const made = /^(?:gemini[\s_-]+generated[\s_-]+image|chatgpt[\s_-]+image)/i.test(base);
  const kept = rawTokens.filter((t) => {
    const tl = t.toLowerCase();
    if (/^\d{1,8}t\d{4,}(?:\.\d+)?z?$/.test(tl) || (made && (/^\d[\d.,:年月日時分秒]*$/.test(tl) || (/^[a-z\d]{16}$/.test(tl) && (/\d/.test(tl) || tl.slice(6) === tl.slice(0, -6)))))) return false;
    if (NOISE_TOKENS.has(tl)) return false;
    if (/^\(?\d+\)?$/.test(tl)) return false;
    return true;
  });

  if (kept.length === 1) return kept[0];
  if (kept.length > 1) return kept[kept.length - 1];
  return 'normal';
}

/** An outfit by the name of its picture: "aki_yukata_standing_normal.png" is yukata. Empty if it says nothing of one. */
export function guessOutfitFromFileName(fileName: string, actorHint = ''): string {
  const base = fileName.replace(/^.*[\/]/, '').replace(/\.[^.]+$/, ''), hint = actorHint.trim().toLowerCase();
  return base.split(/[_\-\s.]+/).filter((t) => t && t.toLowerCase() !== hint && !NOISE_TOKENS.has(t.toLowerCase()) && !KNOWN_EXPRESSIONS.includes(t.toLowerCase()) && !/^\(?\d+\)?$/.test(t)).pop() ?? '';
}

/** What a picture of the eyes is, by its file name: "angry_blink1.png" is angry, half closed. */
export function guessBlink(fileName: string, actorHint?: string): { state: BlinkState; expression: string } | null {
  const state = blinkState(fileName.replace(/^.*[\\/]/, ''));
  return state ? { state, expression: guessExpressionFromFileName(fileName.replace(/_blink[12](?:_\d+)?(?=\.[^.]+$|$)/i, ''), actorHint) } : null;
}

/** The same for eyes and mouths: "angry_lip2.png" is angry, with the mouth open. */
export function guessOverlay(fileName: string, actorHint?: string): { state: OverlayState; expression: string } | null {
  const state = overlayState(fileName.replace(/^.*[\\/]/, ''));
  return state ? { state, expression: guessExpressionFromFileName(fileName.replace(/_(?:blink[12]|lip[123])(?:_\d+)?(?=\.[^.]+$|$)/i, ''), actorHint) } : null;
}

/**
 * Check whether an actor is referenced anywhere in the script or archived lines.
 */
export function actorUsageSummary(
  script: any,
  actorId: string,
  archivedLines: ReadonlyArray<any> = [],
): ActorUsage {
  let inScriptLines = 0;
  let inCastCues = 0;
  let inArchivedLines = 0;
  const inInitialCast = Array.isArray(script?.initialCast) && script.initialCast.includes(actorId);

  const checkCue = (cue: any): boolean => {
    if (!isObj(cue)) return false;
    if (Array.isArray(cue.enter) && cue.enter.includes(actorId)) return true;
    if (Array.isArray(cue.exit) && cue.exit.includes(actorId)) return true;
    if (isObj(cue.replace)) {
      for (const [k, v] of Object.entries(cue.replace)) {
        if (k === actorId || v === actorId) return true;
      }
    }
    return false;
  };

  const checkLineLooks = (line: any): boolean => {
    if (!isObj(line)) return false;
    if (isObj(line.reaction) && hasOwn(line.reaction, actorId)) return true;
    if (isObj(line.looks) && hasOwn(line.looks, actorId)) return true;
    if (isObj(line.lineLooks) && hasOwn(line.lineLooks, actorId)) return true;
    if (Array.isArray(line.usualOutfit) && line.usualOutfit.includes(actorId)) return true;
    return false;
  };

  const lines = Array.isArray(script?.lines) ? script.lines : [];
  for (const line of lines) {
    if (!isObj(line)) continue;
    if (line.speaker === actorId) inScriptLines++;
    if (checkCue(line) || checkCue(line.afterCast) || checkLineLooks(line)) inCastCues++;
  }

  for (const rec of archivedLines) {
    const line = isObj(rec?.line) ? rec.line : rec;
    if (!isObj(line)) continue;
    if (line.speaker === actorId || checkCue(line) || checkCue(line.afterCast) || checkLineLooks(line)) {
      inArchivedLines++;
    }
  }

  const reasons: string[] = [];
  if (inScriptLines > 0) reasons.push(`台本の発話 ${inScriptLines}行`);
  if (inCastCues > 0) reasons.push(`登退場・表情指定 ${inCastCues}行`);
  if (inArchivedLines > 0) reasons.push(`削除した台詞 ${inArchivedLines}件`);

  return {
    inScriptLines,
    inCastCues,
    inInitialCast,
    inArchivedLines,
    total: inScriptLines + inCastCues + inArchivedLines,
    reasons,
  };
}

export function canDeleteActor(
  script: any,
  actorId: string,
  archivedLines: ReadonlyArray<any> = [],
): { ok: boolean; reason: string | null; usage: ActorUsage } {
  const usage = actorUsageSummary(script, actorId, archivedLines);
  if (actorId === 'narrator') {
    return { ok: false, reason: '地の文は削除できません。', usage };
  }
  if (!isObj(script?.cast) || !hasOwn(script.cast, actorId)) {
    return { ok: false, reason: '指定された人物が見つかりません。', usage };
  }
  if (usage.total > 0) {
    return {
      ok: false,
      reason: `使用中のため削除できません（${usage.reasons.join('・')}）。`,
      usage,
    };
  }
  return { ok: true, reason: null, usage };
}

function normalizeExpressions(exprs: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObj(exprs)) return out;
  for (const [k, v] of Object.entries(exprs)) {
    const key = k.trim();
    const val = typeof v === 'string' ? v.trim() : '';
    if (key && val) out[key] = val;
  }
  return out;
}

function normalizeOutfits(
  outfits: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!isObj(outfits)) return undefined;
  const out: Record<string, string> = {};
  for (const [outfitName, assetName] of Object.entries(outfits)) {
    const oKey = outfitName.trim();
    const aVal = typeof assetName === 'string' ? assetName.trim() : '';
    if (oKey && aVal) out[oKey] = aVal;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function replaceTargets(script: any): Set<string> {
  const targets = new Set<string>();
  for (const line of Array.isArray(script?.lines) ? script.lines : []) {
    if (!isObj(line)) continue;
    for (const cue of [line, line.afterCast]) {
      if (!isObj(cue) || !isObj(cue.replace)) continue;
      for (const to of Object.values(cue.replace)) {
        if (typeof to === 'string' && to) targets.add(to);
      }
    }
  }
  return targets;
}

function materializeInitialCast(script: any): string[] {
  if (Array.isArray(script?.initialCast)) {
    return [...script.initialCast];
  }
  const targets = replaceTargets(script);
  return Object.entries(script?.cast ?? {})
    .filter(
      ([id, a]: [string, any]) =>
        id !== 'narrator' &&
        isObj(a) &&
        Number.isInteger(a.slot) &&
        a.slot > 0 &&
        !targets.has(id),
    )
    .map(([id]) => id);
}

function ensureNormalExpression(expressions: Record<string, string>, slot: number): Record<string, string> {
  if (slot >= 1 && !expressions.normal) {
    const firstAsset = Object.values(expressions)[0];
    if (firstAsset) {
      return { normal: firstAsset, ...expressions };
    }
  }
  return expressions;
}

function validateActorInput(input: CastActorInput): void {
  if (!input || typeof input.name !== 'string' || !input.name.trim()) {
    throw Error('人物の名前を入力してください。');
  }
  if (!isActorSlot(input.slot)) {
    throw Error(`立ち位置の枠は 0（舞台外）〜${MAX_STAGE_ACTORS} の整数で指定してください。`);
  }
}

function castArtPrompt(value: string | undefined, previous: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  // A different field was edited. Preserve imported author text verbatim, even if longer than the input limit.
  if (typeof previous === 'string' && text === previous.trim()) return previous;
  if (text.length > 4000) throw Error(label + 'は4000文字以内にしてください。入力は保存されていません。');
  return text;
}

/** By their former names, the outfits that have another one now. Applied at once, so that two may swap theirs. */
export function outfitRenames(patch: Pick<CastActorInput, 'outfitMotionSources'>): Map<string, string> {
  return new Map(Object.entries(patch.outfitMotionSources ?? {}).flatMap(([to, from]) => (typeof from === 'string' && from !== to ? [[from, to] as [string, string]] : [])));
}
/** Gone, or its name now belongs to another one that was there before. A new picture under the old name is what is meant. */
const outfitLost = (old: object, present: object, renames: ReadonlyMap<string, string>, sources: Record<string, string | null>) => (label: string): boolean =>
  hasOwn(old, label) && !renames.has(label) && (!hasOwn(present, label) || (typeof sources[label] === 'string' && sources[label] !== label));
const outfitsIn = (actor: any): object => Object.assign({}, actor?.costume, actor?.outfit, actor?.outfits);
/** Refuses to take away what a scene of this character gives to wear; it would silently show the usual clothes instead. */
export function assertSceneOutfits(world: unknown, actorId: string, before: unknown, now: unknown, patch: Pick<CastActorInput, 'outfitMotionSources'>): void {
  const lost = outfitLost(outfitsIn(before), outfitsIn(now), outfitRenames(patch), patch.outfitMotionSources ?? {});
  for (const scene of isObj(world) && Array.isArray(world.scenes) ? world.scenes : []) {
    if (!isObj(scene) || typeof scene.actor !== 'string' || scene.actor.trim() !== actorId || !Array.isArray(scene.axes)) continue;
    // What is chosen in a game dresses nobody.
    const used = scene.axes.filter((a: any) => !a?.versus).flatMap((a: any) => (Array.isArray(a?.options) ? a.options : [])).find((o: any) => typeof o?.outfit === 'string' && lost(o.outfit.trim()));
    if (used) throw Error(`衣装「${used.outfit}」は場面「${scene.label || scene.id}」の選択肢「${used.label || used.id}」で使われているため、なくせません。先に場面の衣装を変えてください。`);
  }
}
/** Where a line names an outfit of this character. */
function outfitNamesOn(line: unknown, actorId: string): Array<[Record<string, any>, string]> {
  if (!isObj(line)) return [];
  const places = [...(line.speaker === actorId ? [line] : []), ...['looks', 'lineLooks'].flatMap((k) => (isObj(line[k]) && hasOwn(line[k], actorId) && isObj(line[k][actorId]) ? [line[k][actorId]] : []))];
  return places.flatMap((at) => ['outfit', 'costume'].filter((f) => typeof at[f] === 'string').map((f) => [at, f] as [Record<string, any>, string]));
}
/** Changes the line, also one in the trash; true if there was anything to change. */
export function renameOutfitsOn(line: unknown, actorId: string, renames: ReadonlyMap<string, string>): boolean {
  const all = outfitNamesOn(line, actorId).filter(([at, field]) => renames.has(at[field]));
  for (const [at, field] of all) at[field] = renames.get(at[field]);
  return all.length > 0;
}
/** The same for what the scenes of this character give to wear. */
export function renameOutfitsInScenes(world: unknown, actorId: string, renames: ReadonlyMap<string, string>): boolean {
  let any = false;
  for (const scene of isObj(world) && Array.isArray(world.scenes) ? world.scenes : []) {
    if (!isObj(scene) || typeof scene.actor !== 'string' || scene.actor.trim() !== actorId || !Array.isArray(scene.axes)) continue;
    for (const option of scene.axes.flatMap((a: any) => (Array.isArray(a?.options) ? a.options : []))) {
      if (isObj(option) && typeof option.outfit === 'string' && renames.has(option.outfit.trim())) { option.outfit = renames.get(option.outfit.trim()); any = true; }
    }
  }
  return any;
}

/** Settings of outfits there still are; without `wanted`, those that are stored. */
function outfitMotionsOf(stored: unknown, wanted: Record<string, Motion> | undefined, outfits: unknown, sources?: Record<string, string | null>): Record<string, unknown> | undefined {
  const was = isObj(stored) ? stored : {}, has = isObj(outfits) ? outfits : {};
  const all = Object.entries(wanted ?? was).filter(([name]) => hasOwn(has, name)).map(([name, m]) => {
    const from = sources && hasOwn(sources, name) ? sources[name] : name;
    const previous = typeof from === 'string' && hasOwn(was, from) ? was[from] : undefined;
    return [name, wanted ? editMotion(previous, m) ?? {} : m];
  });
  return all.length ? Object.fromEntries(all) : undefined;
}

/**
 * Pure planner to add a new character to a script.
 * `options.reservedActorIds` blocks reuse of archived IDs and orphan roster
 * note keys (generated IDs automatically skip them).
 */
export function planAddActor(
  script: any,
  input: CastActorInput,
  options?: { reservedActorIds?: Iterable<string> },
): { script: any; actorId: string } {
  if (!isObj(script) || !isObj(script.cast)) throw Error('台本の配役がありません。');
  validateActorInput(input);

  const next = structuredClone(script);
  const reserved = new Set<string>();
  if (options?.reservedActorIds) {
    for (const id of options.reservedActorIds) {
      if (typeof id === 'string' && id.trim()) reserved.add(id.trim());
    }
  }
  const explicitId = typeof input.id === 'string' && input.id.trim() ? input.id.trim() : '';
  const rawId = explicitId || generateActorId(next.cast, input.name, reserved);
  if (rawId === 'narrator' || hasOwn(next.cast, rawId)) {
    throw Error(`人物ID「${rawId}」はすでに使われています。`);
  }
  if (reserved.has(rawId)) {
    throw Error(
      `人物ID「${rawId}」は退避データまたは名簿メモで使用中のため使えません。別のIDを指定するか、先に退避した人物・名簿を復元してください。`,
    );
  }

  const expressions = ensureNormalExpression(normalizeExpressions(input.expressions), input.slot);
  const outfits = normalizeOutfits(input.outfits);
  const actorObj: Record<string, any> = {
    name: input.name.trim(),
    slot: input.slot,
    voice: typeof input.voice === 'string' ? input.voice.trim() : '',
    expressions,
  };
  if (Object.keys(expressions).length > 0) {
    actorObj.sprites = { ...expressions };
  }
  if (outfits) {
    actorObj.outfits = outfits;
  }
  const faces = mergeFaces([], input.faces ?? [], expressions, undefined, outfits);
  if (faces.length) actorObj.faces = faces;
  const motion = cleanMotion(input.motion);
  if (motion) actorObj.motion = motion;
  const worn = outfitMotionsOf(undefined, input.outfitMotions, outfits);
  if (worn) actorObj.outfitMotions = worn;
  const imgPrompt = castArtPrompt(input.imagePrompt, undefined, '外見プロンプト');
  const imgNeg = castArtPrompt(input.imageNegativePrompt, undefined, '除外プロンプト');
  if(input.guestProfile?.trim()) {
    actorObj.guestProfile=input.guestProfile.trim();
    actorObj.shareGuestProfile=input.shareGuestProfile===true;
  }
  if (imgPrompt) actorObj.imagePrompt = imgPrompt;
  if (imgNeg) actorObj.imageNegativePrompt = imgNeg;

  next.cast[rawId] = actorObj;

  if (input.startOnStage && isStageSlot(input.slot)) {
    // Only add to initialCast if no existing initialCast member already occupies this slot
    const init: string[] = Array.isArray(next.initialCast)
      ? [...next.initialCast]
      : materializeInitialCast(script);
    const slotTaken = init.some((id) => next.cast[id]?.slot === input.slot);
    if (slotTaken) {
      throw Error(`枠${input.slot}にはすでに初期登場の人物がいるため、初期登場にできません（交代要員として登録してください）。`);
    }
    init.push(rawId);
    next.initialCast = init;
  } else if (Array.isArray(next.initialCast)) {
    // Keep explicit initialCast unchanged (new actor starts offstage unless startOnStage is true)
  } else if (isStageSlot(input.slot)) {
    // Script had no explicit initialCast: materialize current actors into initialCast so the new offstage/replacement actor doesn't collide
    next.initialCast = materializeInitialCast(script);
  }

  // Verify chronology remains valid if stage slots are used
  validateChronology(next);

  return { script: next, actorId: rawId };
}

/**
 * Pure planner to update an existing character in a script.
 */
export function planUpdateActor(
  script: any,
  actorId: string,
  patch: CastActorInput,
): { script: any } {
  if (!isObj(script) || !isObj(script.cast) || !hasOwn(script.cast, actorId)) {
    throw Error('編集対象の人物が見つかりません。');
  }
  if (actorId === 'narrator') throw Error('地の文は編集できません。');
  validateActorInput(patch);

  const next = structuredClone(script);
  const prev = next.cast[actorId];
  const expressions = ensureNormalExpression(
    patch.expressions !== undefined
      ? normalizeExpressions(patch.expressions)
      : normalizeExpressions(prev.expressions ?? prev.sprites),
    patch.slot,
  );
  const outfits = patch.outfits !== undefined
    ? normalizeOutfits(patch.outfits)
    : undefined;

  const updated: Record<string, any> = {
    ...prev,
    name: patch.name.trim(),
    slot: patch.slot,
    voice: typeof patch.voice === 'string' ? patch.voice.trim() : (prev.voice ?? ''),
    expressions,
  };
  if (Object.keys(expressions).length > 0) {
    updated.sprites = { ...expressions };
  } else {
    delete updated.sprites;
  }

  if (patch.outfits !== undefined) {
    const mergedOutfits: Record<string, any> = {};
    if (isObj(prev.outfits)) {
      for (const [k, v] of Object.entries(prev.outfits)) {
        if (typeof v !== 'string') mergedOutfits[k] = v;
      }
    }
    if (outfits) {
      for (const [k, v] of Object.entries(outfits)) {
        mergedOutfits[k] = v;
      }
    }
    for (const legacyKey of ['outfit', 'costume'] as const) {
      if (isObj(updated[legacyKey])) {
        updated[legacyKey] = { ...updated[legacyKey] }; // Keep the before-image intact for reference checks.
        const keysToDelete = new Set<string>([
          ...(isObj(prev[legacyKey]) ? Object.keys(prev[legacyKey]) : []),
          ...(outfits ? Object.keys(outfits) : []),
        ]);
        for (const k of keysToDelete) {
          delete updated[legacyKey][k];
        }
        if (Object.keys(updated[legacyKey]).length === 0) {
          delete updated[legacyKey];
        }
      }
    }
    if (Object.keys(mergedOutfits).length > 0) {
      updated.outfits = mergedOutfits;
    } else {
      delete updated.outfits;
    }
  }

  const kept: unknown[] = Object.values(prev.faces ?? {}).filter((n) => !patch.removeFaces?.includes(n as string));
  const pictures = [...Object.values(expressions), ...Object.values(updated.outfits ?? {})].filter((n): n is string => typeof n === 'string');
  // An outfit that is gone, or has another picture, takes its faces with it.
  const worn = patch.outfits === undefined ? kept : kept.filter((n) => typeof n === 'string' && (!isFacePart(n) || facePartBases(n, pictures).length > 0));
  const faces = mergeFaces(worn, patch.faces ?? [], expressions, prev.expressions ?? prev.sprites, Object.assign({}, updated.costume, updated.outfit, updated.outfits));
  if (faces.length) updated.faces = faces;
  else delete updated.faces;
  if (patch.motion !== undefined) {
    const motion = editMotion(prev.motion, patch.motion ?? {});
    if (motion) updated.motion = motion; else delete updated.motion;
  }
  if (patch.outfitMotions !== undefined || patch.outfits !== undefined) {
    const all = outfitMotionsOf(prev.outfitMotions, patch.outfitMotions, Object.assign({}, updated.costume, updated.outfit, updated.outfits), patch.outfitMotionSources);
    if (all) updated.outfitMotions = all; else delete updated.outfitMotions;
  }

  // A line names the outfit, not its picture.
  if (patch.outfits !== undefined) {
    const renames = outfitRenames(patch), sources = patch.outfitMotionSources ?? {};
    const old = Object.assign({}, prev.costume, prev.outfit, prev.outfits);
    const present = Object.assign({}, updated.costume, updated.outfit, updated.outfits);
    const lost = outfitLost(old, present, renames, sources);
    const missed = new Map<string, number[]>();
    for (const [i, line] of (Array.isArray(next.lines) ? next.lines : []).entries()) {
      for (const label of new Set(outfitNamesOn(line, actorId).map(([at, field]) => at[field]))) if (lost(label)) missed.set(label, [...(missed.get(label) ?? []), i + 1]);
      renameOutfitsOn(line, actorId, renames);
    }
    for (const [label, rows] of missed) throw Error(`衣装「${label}」は台本の${rows.slice(0, 8).join('・')}行目${rows.length > 8 ? `など${rows.length}行` : ''}で使われているため、なくせません。先にその行の衣装を変えてください。`);
  }

  if(patch.guestProfile!==undefined){
    if(patch.guestProfile.trim()){
      updated.guestProfile=patch.guestProfile.trim();updated.shareGuestProfile=patch.shareGuestProfile===true;
    }else{delete updated.guestProfile;delete updated.shareGuestProfile}
  }
  if (patch.imagePrompt !== undefined) {
    const cleanP = castArtPrompt(patch.imagePrompt, prev.imagePrompt, '外見プロンプト');
    if (cleanP) updated.imagePrompt = cleanP;
    else delete updated.imagePrompt;
  }
  if (patch.imageNegativePrompt !== undefined) {
    const cleanN = castArtPrompt(patch.imageNegativePrompt, prev.imageNegativePrompt, '除外プロンプト');
    if (cleanN) updated.imageNegativePrompt = cleanN;
    else delete updated.imageNegativePrompt;
  }

  next.cast[actorId] = updated;

  // Handle startOnStage toggle on initialCast
  if (patch.startOnStage !== undefined) {
    const init: string[] = Array.isArray(next.initialCast)
      ? [...next.initialCast]
      : materializeInitialCast(script);
    const hasInInit = init.includes(actorId);
    if (patch.startOnStage && isStageSlot(patch.slot)) {
      if (!hasInInit) {
        const slotTaken = init.some((id) => id !== actorId && next.cast[id]?.slot === patch.slot);
        if (slotTaken) {
          throw Error(`枠${patch.slot}にはすでに初期登場の人物がいるため、初期登場にできません。`);
        }
        init.push(actorId);
      }
      next.initialCast = init;
    } else if (!patch.startOnStage || patch.slot === 0) {
      if (hasInInit) {
        next.initialCast = init.filter((id) => id !== actorId);
      }
    }
  } else if (patch.slot === 0 && Array.isArray(next.initialCast)) {
    next.initialCast = next.initialCast.filter((id: string) => id !== actorId);
  }

  validateChronology(next);
  return { script: next };
}

/**
 * Pure planner to delete an unused character from a script.
 */
export function planDeleteActor(
  script: any,
  actorId: string,
  archivedLines: ReadonlyArray<any> = [],
): { script: any } {
  const check = canDeleteActor(script, actorId, archivedLines);
  if (!check.ok) throw Error(check.reason ?? 'この人物は削除できません。');

  const next = structuredClone(script);
  delete next.cast[actorId];
  if (Array.isArray(next.initialCast)) {
    next.initialCast = next.initialCast.filter((id: string) => id !== actorId);
  }
  validateChronology(next);
  return { script: next };
}

/**
 * Pure planner to set or clear the stage background asset.
 */
export function planSetBackground(script: any, bgAsset: string | null): { script: any } {
  if (!isObj(script) || !isObj(script.cast)) throw Error('台本の配役がありません。');
  const next = structuredClone(script);
  const trimmed = typeof bgAsset === 'string' ? bgAsset.trim() : '';
  if (trimmed) {
    next.background = trimmed;
  } else {
    delete next.background;
  }
  return { script: next };
}

/**
 * Pure planner to update the narrator's voice.
 */
export function planUpdateNarratorVoice(script: any, voice: string): { script: any } {
  if (!isObj(script) || !isObj(script.cast)) throw Error('台本の配役がありません。');
  if (!hasOwn(script.cast, 'narrator') || !isObj(script.cast.narrator)) {
    throw Error('地の文（narrator）の配役がありません。');
  }
  const next = structuredClone(script);
  next.cast.narrator = {
    ...next.cast.narrator,
    voice: typeof voice === 'string' ? voice.trim() : '',
  };
  return { script: next };
}

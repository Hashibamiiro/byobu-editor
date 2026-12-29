/**
 * Existing-line speaker change planning.
 *
 * Changing a line's speaker never rewrites takes or memos. The caller chooses
 * what happens to the old voice: detach it (default), keep it explicitly, or
 * leave it on the line as pending until the user resolves it in the editor.
 */
import { castIds, castIdsAtPosition, afterCastIssue } from './castCue.ts';

export type SpeakerDecision = 'detach' | 'keep' | 'pending';
export interface SpeakerChangeOptions {
  /** Production-only id of the saved take that was live when detaching. */
  detachedTakeId?: string;
  /** Explicitly allow choosing a real cast member who is offstage on this line (voice only). */
  includeOffstage?: boolean;
}
export interface SpeakerChoiceOptions {
  includeOffstage?: boolean;
}
export interface SpeakerGroups {
  narrator: string[];
  onstage: string[];
  offstage: string[];
}

const DECISIONS: readonly SpeakerDecision[] = ['detach', 'keep', 'pending'];
const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value: object, key: string): boolean => Object.hasOwn(value, key);
const unique = (values: string[]): string[] => [...new Set(values)];

function validActor(cast: Record<string, any>, id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && hasOwn(cast, id) && isObject(cast[id]);
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string' && !!name.trim()) : [];
}

function assertStageScript(script: any): void {
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  const cast = script.cast;
  for (const [id, actor] of Object.entries(cast)) {
    if (!isObject(actor)) throw Error(`配役「${id}」が不正です。`);
  }
  if (script.initialCast !== undefined) {
    if (!Array.isArray(script.initialCast)) {
      throw Error('initialCast は登場人物IDの配列で指定してください。');
    }
    for (const id of script.initialCast) {
      if (typeof id !== 'string' || !hasOwn(cast, id)) {
        throw Error(`initialCast に未登録の人物「${String(id)}」がいます。`);
      }
    }
  }
  for (const [i, line] of script.lines.entries()) {
    if (!isObject(line)) throw Error(`${i + 1}行目の行データが不正です。`);
    if (typeof line.speaker !== 'string' || !hasOwn(cast, line.speaker)) {
      throw Error(`${i + 1}行目の話者を確認してください。`);
    }
    for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
      const cues = line[field];
      if (cues === undefined) continue;
      if (!Array.isArray(cues) || cues.some((id: unknown) => typeof id !== 'string' || !hasOwn(cast, id))) {
        throw Error(`${i + 1}行目の${label}指定を確認してください。`);
      }
    }
    if (line.replace !== undefined) {
      if (!isObject(line.replace)) throw Error(`${i + 1}行目の交代指定を確認してください。`);
      for (const [from, to] of Object.entries(line.replace)) {
        const source = cast[from];
        const target = typeof to === 'string' ? cast[to] : undefined;
        const slotsComparable = Number.isInteger(source?.slot) && Number.isInteger(target?.slot);
        if (typeof to !== 'string' || !source || !target || from === to
          || (slotsComparable && (source.slot <= 0 || source.slot !== target.slot))) {
          throw Error(`${i + 1}行目の交代指定を確認してください。`);
        }
      }
    }
    const afterIssue = afterCastIssue(cast, line.afterCast, `${i + 1}行目の`);
    if (afterIssue) throw Error(afterIssue);
  }
}

function groupsFromIds(script: any, onstageIds: string[]): SpeakerGroups {
  const cast = isObject(script?.cast) ? script.cast : {};
  const onstage = new Set(onstageIds);
  const groups: SpeakerGroups = {narrator: [], onstage: [], offstage: []};
  for (const id of Object.keys(cast)) {
    if (!validActor(cast, id)) continue;
    if (id === 'narrator') groups.narrator.push(id);
    else if (onstage.has(id)) groups.onstage.push(id);
    else groups.offstage.push(id);
  }
  return groups;
}

/**
 * Partition real cast members by stage presence after applying the stage cues
 * of the first `position` lines (0-based count; 0 = before line 1). Used for
 * both existing-line choices (position = index + 1) and insertion points.
 * Narrator is its own group; offstage actors may speak voice-only when the
 * caller explicitly opts in.
 */
export function speakerGroupsAtPosition(script: any, position: number): SpeakerGroups {
  const cast = isObject(script?.cast) ? script.cast : {};
  const actors = Object.keys(cast);
  const lines = Array.isArray(script?.lines) ? script.lines : [];
  const limit = Math.max(0, Math.min(Number.isInteger(position) ? position : 0, lines.length));
  if (!isObject(script) || !isObject(script.cast) || !Array.isArray(script.lines) || !script.lines.length) {
    const groups: SpeakerGroups = {narrator: [], onstage: [], offstage: []};
    for (const id of actors) {
      if (!validActor(cast, id)) continue;
      if (id === 'narrator') groups.narrator.push(id);
      else groups.offstage.push(id);
    }
    return groups;
  }
  try {
    const base = Array.isArray(script.initialCast)
      ? {cast, lines, initialCast: script.initialCast}
      : {cast, lines};
    return groupsFromIds(script, castIdsAtPosition(base, limit));
  } catch {
    const onstage = new Set<string>();
    if (Array.isArray(script.initialCast)) {
      for (const id of script.initialCast) {
        if (typeof id === 'string' && hasOwn(cast, id)) onstage.add(id);
      }
    } else {
      for (const id of actors) {
        const slot = cast[id]?.slot;
        if (Number.isInteger(slot) && slot > 0) onstage.add(id);
      }
    }
    for (let i = 0; i < limit; i += 1) {
      const line = lines[i];
      if (!isObject(line)) continue;
      for (const cue of [line, line.afterCast]) {
        if (!isObject(cue)) continue;
        if (Array.isArray(cue.enter)) {
          for (const id of cue.enter) if (typeof id === 'string' && hasOwn(cast, id)) onstage.add(id);
        }
        if (Array.isArray(cue.exit)) {
          for (const id of cue.exit) if (typeof id === 'string') onstage.delete(id);
        }
        if (isObject(cue.replace)) {
          for (const [from, to] of Object.entries(cue.replace)) {
            onstage.delete(from);
            if (typeof to === 'string' && hasOwn(cast, to)) onstage.add(to);
          }
        }
      }
    }
    const groups: SpeakerGroups = {narrator: [], onstage: [], offstage: []};
    for (const id of actors) {
      if (!validActor(cast, id)) continue;
      if (id === 'narrator') groups.narrator.push(id);
      else if (onstage.has(id)) groups.onstage.push(id);
      else groups.offstage.push(id);
    }
    return groups;
  }
}

/** Grouped choices for changing the speaker of an existing line at `index`. */
export function speakerChoiceGroups(script: any, index: number): SpeakerGroups {
  assertStageScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  return groupsFromIds(script, castIds(script, index, 'start'));
}

/**
 * Actor IDs allowed to speak on the existing line at `index`, in cast order.
 * Narrator is always available. Stage enter/exit/replace cues on the current
 * line are applied too, so a replaced-out actor is no longer selectable while
 * a newly entering or replacing actor is. With `includeOffstage`, real offstage
 * cast members are appended (narrator, onstage, offstage) as explicit voice-only
 * choices; the default guard is unchanged.
 */
export function speakerChoices(script: any, index: number, options: SpeakerChoiceOptions = {}): string[] {
  assertStageScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (options?.includeOffstage !== undefined && typeof options.includeOffstage !== 'boolean') {
    throw Error('舞台外話者の指定が不正です。');
  }
  const groups = speakerChoiceGroups(script, index);
  if (options?.includeOffstage === true) {
    return [...groups.narrator, ...groups.onstage, ...groups.offstage];
  }
  const onstage = new Set(groups.onstage);
  return Object.keys(script.cast).filter((id) => id === 'narrator' || onstage.has(id));
}

function assertSpeakerChange(
  script: any,
  index: number,
  speaker: string,
  decision: SpeakerDecision,
  includeOffstage?: boolean,
): any {
  if (!isObject(script) || !Array.isArray(script.lines)) throw Error('台本がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) throw Error('行番号が不正です。');
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  if (includeOffstage !== undefined && typeof includeOffstage !== 'boolean') {
    throw Error('舞台外話者の指定が不正です。');
  }
  const cast = script.cast;
  if (typeof speaker !== 'string' || !speaker || !validActor(cast, speaker)) {
    throw Error('指定した話者が配役にありません。');
  }
  if (!DECISIONS.includes(decision)) throw Error('音声の扱いが不正です。');
  const original = script.lines[index];
  if (!isObject(original)) throw Error('行データが不正です。');
  if (original.speaker === speaker) throw Error('同じ話者です。別の話者を選んでください。');
  if (!speakerChoices(script, index, {includeOffstage: includeOffstage === true}).includes(speaker)) {
    throw Error('指定した話者はこの行では選べません。');
  }
  return original;
}

/**
 * True when `speakerId` is a real cast member who is not narrator and not on
 * stage on line `index` (after that line's own enter/exit/replace cues). Such
 * a speaker is voice-only: stage visuals must not enter/replace/focus/dim any
 * performer for it. Invalid input is treated as not voice-only.
 */
export function isVoiceOnlySpeaker(script: any, index: number, speakerId: string): boolean {
  try {
    if (!isObject(script) || !Array.isArray(script.lines) || !isObject(script.cast)) return false;
    if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) return false;
    if (typeof speakerId !== 'string' || !speakerId || speakerId === 'narrator') return false;
    if (!validActor(script.cast, speakerId)) return false;
    return groupsFromIds(script, castIds(script, index, 'start')).offstage.includes(speakerId);
  } catch {
    return false;
  }
}

function speakerReviewMeta(
  previous: any,
  oldSpeaker: string,
  text: string,
  newSpeaker: string,
  decision: SpeakerDecision,
  detachedTakeId?: string,
): Record<string, string> {
  const originalSpeaker = isObject(previous) && typeof previous.originalSpeaker === 'string' && previous.originalSpeaker.trim()
    ? previous.originalSpeaker
    : oldSpeaker;
  const originalText = isObject(previous) && typeof previous.originalText === 'string'
    ? previous.originalText
    : text;
  const meta: Record<string, string> = { originalSpeaker, originalText, reviewedSpeaker: newSpeaker };
  if (decision !== 'keep') {
    const existing = isObject(previous) && typeof previous.detachedTakeId === 'string' && previous.detachedTakeId.trim()
      ? previous.detachedTakeId
      : undefined;
    const next = detachedTakeId ?? existing;
    if (next) meta.detachedTakeId = next;
  }
  return meta;
}

/**
 * Draft-stage change used before persistence planning: only the speaker and
 * voiceReview metadata change; audioParts/detachedAudioParts remain untouched
 * so scriptPersist can validate and apply detach/keep decisions atomically.
 */
export function changeSpeakerDraft(
  script: any,
  index: number,
  speaker: string,
  decision: SpeakerDecision,
  options: SpeakerChangeOptions = {},
): any {
  const original = assertSpeakerChange(script, index, speaker, decision, options.includeOffstage);
  if (options.detachedTakeId !== undefined
    && (typeof options.detachedTakeId !== 'string' || !options.detachedTakeId.trim())) {
    throw Error('音声確認情報が不正です。');
  }
  if (isObject(original.voiceReview) && original.voiceReview.status !== undefined) {
    // Validate existing metadata before replacing it.
    const r = original.voiceReview;
    if (typeof r.originalText !== 'string'
      || !['pending', 'keep', 'detach'].includes(r.status)
      || (r.reviewedText !== undefined && typeof r.reviewedText !== 'string')
      || (r.originalSpeaker !== undefined && (typeof r.originalSpeaker !== 'string' || !r.originalSpeaker.trim()))
      || (r.reviewedSpeaker !== undefined && (typeof r.reviewedSpeaker !== 'string' || !r.reviewedSpeaker.trim()))
      || (r.detachedTakeId !== undefined && (typeof r.detachedTakeId !== 'string' || !r.detachedTakeId.trim()))) {
      throw Error('音声確認情報が不正です。');
    }
  }
  const next = structuredClone(script);
  const line = next.lines[index];
  const oldSpeaker = original.speaker;
  const oldText = typeof line.text === 'string' ? line.text : '';
  const meta = speakerReviewMeta(original.voiceReview, oldSpeaker, oldText, speaker, decision, options.detachedTakeId);
  line.speaker = speaker;
  line.voiceReview = {
    originalText: meta.originalText,
    status: decision,
    reviewedText: oldText,
    originalSpeaker: meta.originalSpeaker,
    reviewedSpeaker: meta.reviewedSpeaker,
    ...(meta.detachedTakeId ? { detachedTakeId: meta.detachedTakeId } : {}),
  };
  return next;
}

/**
 * Apply the speaker change and its final audio decision to a standalone
 * script clone. Persistence goes through scriptPersist's planner, which uses
 * the same metadata shape and additionally handles adopted takes.
 */
export function applySpeakerChange(
  script: any,
  index: number,
  speaker: string,
  decision: SpeakerDecision,
  options: SpeakerChangeOptions = {},
): any {
  const next = changeSpeakerDraft(script, index, speaker, decision, options);
  const line = next.lines[index];
  const live = stringList(line.audioParts);
  const detached = stringList(line.detachedAudioParts);
  if (decision === 'detach') {
    const finalDetached = unique([...detached, ...live]);
    delete line.audioParts;
    if (finalDetached.length) line.detachedAudioParts = finalDetached;
    else delete line.detachedAudioParts;
  } else if (decision === 'keep') {
    const finalLive = unique([...live, ...detached]);
    if (finalLive.length) line.audioParts = finalLive;
    else delete line.audioParts;
    delete line.detachedAudioParts;
  }
  return next;
}

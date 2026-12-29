/**
 * Pure helpers for the 台本「登退場」 compact cue editor.
 *
 * Existing line.enter / line.exit / line.replace are the cue applied at the
 * START of the line; line.afterCast holds the cue for the END of the line.
 * Every option is validated with planCastCue, so the buttons disabled in the
 * UI are exactly the edits the core chronology check rejects.
 */
import {castIds, planCastCue} from '../../core/castCue.ts';
import type {CastCue, CastPhase, CastTiming} from '../../core/castCue.ts';
import {
  CAST_ANIM_LABELS,
  CAST_ANIM_MAX_MS,
  CAST_ANIM_MIN_MS,
  CAST_EXIT_ANIM_LABELS,
  castAnimSpecIssue,
  isCastAnimKind,
  replaceAnimSpecIssue,
} from '../../core/castAnim.ts';
import type {CastAnimSpec, CastCueAnims, ReplaceAnimSpec} from '../../core/castAnim.ts';
import {offstageSpeakerWarnings} from '../../core/structurePlan.ts';
import type {OffstageSpeakerWarning} from '../../core/structurePlan.ts';

export type EditableCastCue = CastCue & CastCueAnims;

export const DEFAULT_TIMING: CastTiming = 'start';

export function timingLabel(timing: CastTiming): string {
  return timing === 'end' ? '終了時' : '開始時';
}

export function timingFullLabel(timing: CastTiming): string {
  return timing === 'end' ? '行の終了時' : '行の開始時';
}

export function timingNote(timing: CastTiming): string {
  return timing === 'end'
    ? 'この行の台詞と音声が終わった後に、登場・退場・交代を反映します。'
    : 'この行の台詞が始まる前に、登場・退場・交代を反映します。';
}

export function otherTiming(timing: CastTiming): CastTiming {
  return timing === 'end' ? 'start' : 'end';
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const hasOwn = (value: object, key: string): boolean => Object.hasOwn(value, key);

function actorNameFrom(cast: Record<string, any> | undefined, id: string): string {
  const name = cast?.[id]?.name;
  return typeof name === 'string' && name.trim() ? name : id;
}

/** Replace raw actor IDs wrapped in 「id」 with their Japanese display names. */
export function formatCastReason(message: string, cast: Record<string, any> | undefined): string {
  if (!message || !isObject(cast)) return message;
  return message.replace(/「([^」]+)」/g, (full, rawId: string) =>
    hasOwn(cast, rawId) ? `「${actorNameFrom(cast, rawId)}」` : full,
  );
}

function cleanAnimSpec(raw: unknown): CastAnimSpec | undefined {
  if (!isObject(raw) || !isCastAnimKind(raw.kind)) return undefined;
  if (raw.kind === 'none') return {kind: 'none'};
  if (typeof raw.ms === 'number' && Number.isFinite(raw.ms)) {
    const ms = Math.max(CAST_ANIM_MIN_MS, Math.min(CAST_ANIM_MAX_MS, Math.round(raw.ms)));
    return {kind: raw.kind, ms};
  }
  return {kind: raw.kind};
}

function cleanReplaceAnim(raw: unknown): ReplaceAnimSpec | undefined {
  if (!isObject(raw)) return undefined;
  const out = cleanAnimSpec(raw.out);
  const inSpec = cleanAnimSpec(raw.in);
  const next: ReplaceAnimSpec = {};
  if (out) next.out = out;
  if (inSpec) next.in = inSpec;
  return Object.keys(next).length ? next : undefined;
}

/** Copy only valid, non-empty cue fields in a stable shape. */
export function cleanCue(raw: unknown): EditableCastCue {
  if (!isObject(raw)) return {};
  const out: EditableCastCue = {};
  for (const field of ['enter', 'exit'] as const) {
    const list = raw[field];
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    const next: string[] = [];
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      next.push(id);
    }
    if (next.length) out[field] = next;
  }
  if (isObject(raw.replace)) {
    const replace: Record<string, string> = {};
    for (const [from, to] of Object.entries(raw.replace)) {
      const source = typeof from === 'string' ? from.trim() : '';
      const target = typeof to === 'string' ? to.trim() : '';
      if (source && target) replace[source] = target;
    }
    if (Object.keys(replace).length) out.replace = replace;
  }
  if (out.enter?.length) {
    const enterAnim = cleanAnimSpec(raw.enterAnim);
    if (enterAnim) out.enterAnim = enterAnim;
  }
  if (out.exit?.length) {
    const exitAnim = cleanAnimSpec(raw.exitAnim);
    if (exitAnim) out.exitAnim = exitAnim;
  }
  if (out.replace && Object.keys(out.replace).length) {
    const replaceAnim = cleanReplaceAnim(raw.replaceAnim);
    if (replaceAnim) out.replaceAnim = replaceAnim;
  }
  return out;
}

function stripCueAnims(cue: EditableCastCue): CastCue {
  const out: CastCue = {};
  if (cue.enter?.length) out.enter = [...cue.enter];
  if (cue.exit?.length) out.exit = [...cue.exit];
  if (cue.replace && Object.keys(cue.replace).length) out.replace = {...cue.replace};
  return out;
}

function hasCueAnims(cue: EditableCastCue): boolean {
  return cue.enterAnim !== undefined || cue.exitAnim !== undefined || cue.replaceAnim !== undefined;
}

function planCueWithAnims(script: any, index: number, timing: CastTiming, cue: EditableCastCue): any {
  const cleaned = cleanCue(cue);
  const enterIssue = castAnimSpecIssue(cleaned.enterAnim, '登場');
  if (enterIssue) throw Error(enterIssue);
  const exitIssue = castAnimSpecIssue(cleaned.exitAnim, '退場');
  if (exitIssue) throw Error(exitIssue);
  const replaceIssue = replaceAnimSpecIssue(cleaned.replaceAnim);
  if (replaceIssue) throw Error(replaceIssue);
  try {
    return planCastCue(script, index, timing, cleaned);
  } catch (err) {
    if (!hasCueAnims(cleaned)) throw err;
    // Compatibility fallback while core castCue.ts is updated to accept anim fields.
    const next = planCastCue(script, index, timing, stripCueAnims(cleaned));
    const line = Array.isArray(next?.lines) ? next.lines[index] : undefined;
    if (isObject(line)) {
      const target = timing === 'end' ? line.afterCast : line;
      if (isObject(target)) {
        if (cleaned.enterAnim) target.enterAnim = cleaned.enterAnim;
        else delete target.enterAnim;
        if (cleaned.exitAnim) target.exitAnim = cleaned.exitAnim;
        else delete target.exitAnim;
        if (cleaned.replaceAnim) target.replaceAnim = cleaned.replaceAnim;
        else delete target.replaceAnim;
      }
    }
    return next;
  }
}

/** Read the saved cue for one timing of a line as an independent copy. */
export function cueFromLine(line: any, timing: CastTiming): EditableCastCue {
  if (!isObject(line)) return {};
  if (timing === 'end') return cleanCue(line.afterCast);
  const raw: EditableCastCue = {};
  if (line.enter !== undefined) raw.enter = line.enter;
  if (line.exit !== undefined) raw.exit = line.exit;
  if (line.replace !== undefined) raw.replace = line.replace;
  if (line.enterAnim !== undefined) raw.enterAnim = line.enterAnim;
  if (line.exitAnim !== undefined) raw.exitAnim = line.exitAnim;
  if (line.replaceAnim !== undefined) raw.replaceAnim = line.replaceAnim;
  return cleanCue(raw);
}

export function emptyCue(cue: EditableCastCue | null | undefined): boolean {
  if (!isObject(cue)) return true;
  return !(Array.isArray(cue.enter) && cue.enter.length)
    && !(Array.isArray(cue.exit) && cue.exit.length)
    && !(isObject(cue.replace) && Object.keys(cue.replace).length);
}

export function sameCue(a: unknown, b: unknown): boolean {
  return JSON.stringify(cleanCue(a)) === JSON.stringify(cleanCue(b));
}

export function formatAnimSpec(spec: CastAnimSpec | undefined, mode: 'enter' | 'exit'): string {
  if (!spec) return '';
  const label = mode === 'exit' ? CAST_EXIT_ANIM_LABELS[spec.kind] : CAST_ANIM_LABELS[spec.kind];
  if (spec.kind === 'none') return label;
  return spec.ms !== undefined ? `${label} ${spec.ms}ms` : label;
}

export function formatCue(cue: EditableCastCue | null | undefined, cast: Record<string, any> | undefined): string {
  const value = cleanCue(cue);
  const parts: string[] = [];
  if (value.enter?.length) {
    const anim = formatAnimSpec(value.enterAnim, 'enter');
    parts.push(`登場：${value.enter.map(id => actorNameFrom(cast, id)).join('、')}${anim ? `（${anim}）` : ''}`);
  }
  if (value.exit?.length) {
    const anim = formatAnimSpec(value.exitAnim, 'exit');
    parts.push(`退場：${value.exit.map(id => actorNameFrom(cast, id)).join('、')}${anim ? `（${anim}）` : ''}`);
  }
  if (value.replace && Object.keys(value.replace).length) {
    const swaps = Object.entries(value.replace)
      .map(([from, to]) => `${actorNameFrom(cast, from)}→${actorNameFrom(cast, to)}`);
    const animParts: string[] = [];
    const outAnim = formatAnimSpec(value.replaceAnim?.out, 'exit');
    const inAnim = formatAnimSpec(value.replaceAnim?.in, 'enter');
    if (outAnim) animParts.push(`出：${outAnim}`);
    if (inAnim) animParts.push(`入：${inAnim}`);
    parts.push(`交代：${swaps.join('、')}${animParts.length ? `（${animParts.join('／')}）` : ''}`);
  }
  return parts.length ? parts.join(' ／ ') : '指定なし';
}

/** Real performable cast members (narrator and voice-only slot 0 excluded). */
export function realCastIds(script: any): string[] {
  const cast = isObject(script?.cast) ? script.cast : {};
  const ids: string[] = [];
  for (const [id, actor] of Object.entries(cast)) {
    if (id === 'narrator' || !isObject(actor)) continue;
    const slot = actor.slot;
    if (Number.isInteger(slot) && slot >= 1) ids.push(id);
  }
  return ids;
}

/** Phase immediately BEFORE the cue for `timing` applies. */
export function cuePointPhase(timing: CastTiming): CastPhase {
  return timing === 'end' ? 'start' : 'before';
}

/** Actor IDs on stage just before the cue for `timing` is applied. */
export function onstageAtCue(script: any, index: number, timing: CastTiming): string[] {
  try {
    return castIds(script, index, cuePointPhase(timing));
  } catch {
    return [];
  }
}

/** Actor IDs on stage after the draft cue applies at `timing`. */
export function onstageAfterCue(script: any, index: number, timing: CastTiming): string[] {
  try {
    return castIds(script, index, timing === 'end' ? 'end' : 'start');
  } catch {
    return [];
  }
}

export function setEnter(cue: EditableCastCue, id: string, on: boolean): EditableCastCue {
  const next = cleanCue(cue);
  const list = new Set(next.enter ?? []);
  if (on) list.add(id);
  else list.delete(id);
  const enter = [...list];
  if (enter.length) next.enter = enter;
  else delete next.enter;
  return cleanCue(next);
}

export function setExit(cue: EditableCastCue, id: string, on: boolean): EditableCastCue {
  const next = cleanCue(cue);
  const list = new Set(next.exit ?? []);
  if (on) list.add(id);
  else list.delete(id);
  const exit = [...list];
  if (exit.length) next.exit = exit;
  else delete next.exit;
  return cleanCue(next);
}

export function setReplace(cue: EditableCastCue, from: string, to: string | undefined): EditableCastCue {
  const next = cleanCue(cue);
  const replace = {...(next.replace ?? {})};
  if (to === undefined || to === '') delete replace[from];
  else replace[from] = to;
  if (Object.keys(replace).length) next.replace = replace;
  else delete next.replace;
  return cleanCue(next);
}

export function setEnterAnim(cue: EditableCastCue, spec: CastAnimSpec | undefined): EditableCastCue {
  const next = cleanCue(cue);
  if (spec) next.enterAnim = spec;
  else delete next.enterAnim;
  return cleanCue(next);
}

export function setExitAnim(cue: EditableCastCue, spec: CastAnimSpec | undefined): EditableCastCue {
  const next = cleanCue(cue);
  if (spec) next.exitAnim = spec;
  else delete next.exitAnim;
  return cleanCue(next);
}

export function setReplaceAnim(
  cue: EditableCastCue,
  side: 'out' | 'in',
  spec: CastAnimSpec | undefined,
): EditableCastCue {
  const next = cleanCue(cue);
  const replaceAnim: ReplaceAnimSpec = {...(next.replaceAnim ?? {})};
  if (spec) replaceAnim[side] = spec;
  else delete replaceAnim[side];
  if (Object.keys(replaceAnim).length) next.replaceAnim = replaceAnim;
  else delete next.replaceAnim;
  return cleanCue(next);
}

export type CastCueStep = {
  index: number;
  timing: CastTiming;
  cue: EditableCastCue;
};

export type CastCueSuggestion = {
  id: string;
  kind: 'move-exit' | 'exit-to-replace';
  label: string;
  summary: string;
  actorId: string;
  actorName: string;
  conflictIndex: number;
  conflictTiming: CastTiming;
  targetIndex: number;
  targetTiming: CastTiming;
  steps: CastCueStep[];
  nextScript: any;
  warnings: OffstageSpeakerWarning[];
};

export type CombinedMoveExitPlan = {
  ok: boolean;
  count: number;
  actorIds: string[];
  actorNames: string[];
  label: string;
  summary: string;
  targetIndex: number;
  targetTiming: CastTiming;
  steps: CastCueStep[];
  nextScript: any | null;
  warnings: OffstageSpeakerWarning[];
  error: string;
};

type CheckedCue = {disabled: boolean; reason: string; nextCue: EditableCastCue};

function checkCue(
  script: any,
  index: number,
  timing: CastTiming,
  current: EditableCastCue,
  candidate: EditableCastCue,
): CheckedCue {
  if (sameCue(current, candidate)) return {disabled: false, reason: '', nextCue: candidate};
  try {
    planCueWithAnims(script, index, timing, candidate);
    return {disabled: false, reason: '', nextCue: candidate};
  } catch (e) {
    const raw = e instanceof Error && e.message ? e.message : 'この指定は保存できません。';
    return {disabled: true, reason: formatCastReason(raw, script?.cast), nextCue: candidate};
  }
}

type ExitLocation = {index: number; timing: CastTiming; cue: EditableCastCue};

function cuePointOrder(index: number, timing: CastTiming): number {
  return index * 2 + (timing === 'end' ? 1 : 0);
}

function findOtherExits(script: any, actorId: string, index: number, timing: CastTiming): ExitLocation[] {
  const lines = Array.isArray(script?.lines) ? script.lines : [];
  const here = cuePointOrder(index, timing);
  const found: ExitLocation[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    for (const t of ['start', 'end'] as const) {
      if (i === index && t === timing) continue;
      const c = cueFromLine(lines[i], t);
      if (c.exit?.includes(actorId)) found.push({index: i, timing: t, cue: c});
    }
  }
  // Prefer the nearest downstream exit first, then nearest upstream exit.
  found.sort((a, b) => {
    const da = cuePointOrder(a.index, a.timing) - here;
    const db = cuePointOrder(b.index, b.timing) - here;
    if ((da > 0) !== (db > 0)) return da > 0 ? -1 : 1;
    return Math.abs(da) - Math.abs(db);
  });
  return found;
}

function findExitMoveSuggestion(
  script: any,
  index: number,
  timing: CastTiming,
  current: EditableCastCue,
  id: string,
  candidate: EditableCastCue,
): CastCueSuggestion | undefined {
  if (current.replace && hasOwn(current.replace, id)) return undefined;
  const conflicts = findOtherExits(script, id, index, timing);
  const actorName = actorNameFrom(script?.cast, id);
  const toLine = index + 1;
  const toTimingLabel = timingLabel(timing);
  for (const conflict of conflicts) {
    const clearedConflict = setExit(conflict.cue, id, false);
    try {
      const afterClear = planCueWithAnims(script, conflict.index, conflict.timing, clearedConflict);
      const afterMove = planCueWithAnims(afterClear, index, timing, candidate);
      const fromLine = conflict.index + 1;
      const fromTimingLabel = timingLabel(conflict.timing);
      const label = conflict.index === index
        ? `${toLine}行目${fromTimingLabel}の退場を${toTimingLabel}へ移す`
        : `${fromLine}行目の退場を${toLine}行目へ移す`;
      const summary = `${fromLine}行目${fromTimingLabel}の${actorName}の退場を解除し、${toLine}行目${toTimingLabel}へ設定します。`;
      return {
        id: `move-exit:${id}:${conflict.index}:${conflict.timing}->${index}:${timing}`,
        kind: 'move-exit',
        label,
        summary,
        actorId: id,
        actorName,
        conflictIndex: conflict.index,
        conflictTiming: conflict.timing,
        targetIndex: index,
        targetTiming: timing,
        steps: [
          {index: conflict.index, timing: conflict.timing, cue: clearedConflict},
          {index, timing, cue: candidate},
        ],
        nextScript: afterMove,
        warnings: offstageSpeakerWarnings(script, afterMove),
      };
    } catch {
      // Try next conflicting exit if this one still fails chronology.
    }
  }
  return undefined;
}

function findReplaceConflictSuggestion(
  script: any,
  index: number,
  timing: CastTiming,
  current: EditableCastCue,
  from: string,
  to: string,
  candidate: EditableCastCue,
): CastCueSuggestion | undefined {
  if (!to) return undefined;
  const fromName = actorNameFrom(script?.cast, from);
  const toName = actorNameFrom(script?.cast, to);
  const toLine = index + 1;
  const toTimingLabel = timingLabel(timing);

  // Case 1: Same line & same timing already exits `from`.
  if (current.exit?.includes(from)) {
    const combined = setReplace(setExit(current, from, false), from, to);
    try {
      const planned = planCueWithAnims(script, index, timing, combined);
      return {
        id: `exit-to-replace:${from}->${to}:${index}:${timing}`,
        kind: 'exit-to-replace',
        label: `${toLine}行目の退場を交代に変更`,
        summary: `${toLine}行目${toTimingLabel}の${fromName}の退場を解除し、${fromName}→${toName}の交代へ変更します。`,
        actorId: from,
        actorName: fromName,
        conflictIndex: index,
        conflictTiming: timing,
        targetIndex: index,
        targetTiming: timing,
        steps: [{index, timing, cue: combined}],
        nextScript: planned,
        warnings: offstageSpeakerWarnings(script, planned),
      };
    } catch {
      // Fall through to check other exits.
    }
  }

  // Case 2: Another line or timing exits `from`.
  const conflicts = findOtherExits(script, from, index, timing);
  for (const conflict of conflicts) {
    const clearedConflict = setExit(conflict.cue, from, false);
    try {
      const afterClear = planCueWithAnims(script, conflict.index, conflict.timing, clearedConflict);
      const afterReplace = planCueWithAnims(afterClear, index, timing, candidate);
      const fromLine = conflict.index + 1;
      const fromTimingLabel = timingLabel(conflict.timing);
      const label = conflict.index === index
        ? `${toLine}行目${fromTimingLabel}の退場を${toTimingLabel}の交代に変更`
        : `${fromLine}行目の退場を解除して${toLine}行目で交代`;
      const summary = `${fromLine}行目${fromTimingLabel}の${fromName}の退場を解除し、${toLine}行目${toTimingLabel}に${fromName}→${toName}の交代を設定します。`;
      return {
        id: `exit-to-replace:${from}->${to}:${conflict.index}:${conflict.timing}->${index}:${timing}`,
        kind: 'exit-to-replace',
        label,
        summary,
        actorId: from,
        actorName: fromName,
        conflictIndex: conflict.index,
        conflictTiming: conflict.timing,
        targetIndex: index,
        targetTiming: timing,
        steps: [
          {index: conflict.index, timing: conflict.timing, cue: clearedConflict},
          {index, timing, cue: candidate},
        ],
        nextScript: afterReplace,
        warnings: offstageSpeakerWarnings(script, afterReplace),
      };
    } catch {
      // Try next conflicting exit.
    }
  }
  return undefined;
}

/**
 * Combine 1 or more toggled `move-exit` suggestions targeting (index, timing)
 * into one validated multi-actor plan, preserving unrelated cues on every line.
 */
export function combineMoveExitSuggestions(
  script: any,
  index: number,
  timing: CastTiming,
  currentCue: EditableCastCue,
  suggestions: CastCueSuggestion[],
): CombinedMoveExitPlan | null {
  const seen = new Set<string>();
  const moves: CastCueSuggestion[] = [];
  for (const s of suggestions) {
    if (s.kind !== 'move-exit' || seen.has(s.actorId)) continue;
    seen.add(s.actorId);
    moves.push(s);
  }
  if (!moves.length) return null;

  const lines = Array.isArray(script?.lines) ? script.lines : [];
  const conflictMap = new Map<string, {index: number; timing: CastTiming; cue: EditableCastCue}>();
  let targetCue = cleanCue(currentCue);

  for (const move of moves) {
    const key = `${move.conflictIndex}:${move.conflictTiming}`;
    let entry = conflictMap.get(key);
    if (!entry) {
      entry = {
        index: move.conflictIndex,
        timing: move.conflictTiming,
        cue: cueFromLine(lines[move.conflictIndex], move.conflictTiming),
      };
      conflictMap.set(key, entry);
    }
    entry.cue = setExit(entry.cue, move.actorId, false);
    targetCue = setExit(targetCue, move.actorId, true);
  }

  const conflictSteps: CastCueStep[] = [...conflictMap.values()]
    .sort((a, b) => cuePointOrder(a.index, a.timing) - cuePointOrder(b.index, b.timing))
    .map(({index: idx, timing: t, cue}) => ({index: idx, timing: t, cue: cleanCue(cue)}));

  const steps: CastCueStep[] = [
    ...conflictSteps,
    {index, timing, cue: cleanCue(targetCue)},
  ];

  const actorIds = moves.map(m => m.actorId);
  const actorNames = moves.map(m => m.actorName);
  const count = moves.length;
  const label = count === 1
    ? moves[0].label
    : `選択した${count}件の退場をまとめて移す`;
  const summary = count === 1
    ? moves[0].summary
    : `${actorNames.join('・')}（${count}件）の退場を解除し、${index + 1}行目${timingLabel(timing)}へまとめて設定します。`;

  try {
    let nextScript = script;
    for (const step of steps) {
      nextScript = planCueWithAnims(nextScript, step.index, step.timing, step.cue);
    }
    return {
      ok: true,
      count,
      actorIds,
      actorNames,
      label,
      summary,
      targetIndex: index,
      targetTiming: timing,
      steps,
      nextScript,
      warnings: offstageSpeakerWarnings(script, nextScript),
      error: '',
    };
  } catch (e) {
    const raw = e instanceof Error && e.message ? e.message : '選択した退場の移動をまとめて適用できません。';
    return {
      ok: false,
      count,
      actorIds,
      actorNames,
      label,
      summary,
      targetIndex: index,
      targetTiming: timing,
      steps,
      nextScript: null,
      warnings: [],
      error: formatCastReason(raw, script?.cast),
    };
  }
}

/** Concise one-line warning for the inline offstage permission block above [適用]. */
export function formatOffstageInlineSummary(warnings: OffstageSpeakerWarning[]): string {
  if (!warnings.length) return '';
  const first = warnings[0];
  const head = `${first.afterLine}行目 ${first.speakerName}`;
  const detail = warnings.length === 1 ? head : `${head} ほか${warnings.length - 1}件`;
  return `舞台にいない話者（${detail}）がいます。舞台外発話を許可してから保存してください。`;
}

export type EnterOptionState = CheckedCue & {id: string; selected: boolean; name: string};
export type ExitOptionState = CheckedCue & {id: string; selected: boolean; name: string; suggestion?: CastCueSuggestion};

export function enterOptionState(
  script: any,
  index: number,
  timing: CastTiming,
  cue: EditableCastCue,
  id: string,
): EnterOptionState {
  const current = cleanCue(cue);
  const selected = Array.isArray(current.enter) && current.enter.includes(id);
  const candidate = setEnter(current, id, !selected);
  const checked = checkCue(script, index, timing, current, candidate);
  return {id, name: actorNameFrom(script?.cast, id), selected, ...checked};
}

export function exitOptionState(
  script: any,
  index: number,
  timing: CastTiming,
  cue: EditableCastCue,
  id: string,
): ExitOptionState {
  const current = cleanCue(cue);
  const selected = Array.isArray(current.exit) && current.exit.includes(id);
  const candidate = setExit(current, id, !selected);
  const checked = checkCue(script, index, timing, current, candidate);
  const suggestion = !selected && checked.disabled
    ? findExitMoveSuggestion(script, index, timing, current, id, candidate)
    : undefined;
  return {id, name: actorNameFrom(script?.cast, id), selected, ...checked, ...(suggestion ? {suggestion} : {})};
}

export type ReplaceTargetOption = CheckedCue & {
  to: string;
  toName: string;
  current: boolean;
  selected: boolean;
  suggestion?: CastCueSuggestion;
};

export type ReplaceSourceOption = {
  from: string;
  name: string;
  target: string;
  targets: ReplaceTargetOption[];
};

/**
 * Same-slot replacement rows: each on-stage source actor with at least one
 * same-slot alternative offers a target select (including "交代なし").
 */
export function replaceSourceOptions(
  script: any,
  index: number,
  timing: CastTiming,
  cue: EditableCastCue,
): ReplaceSourceOption[] {
  const current = cleanCue(cue);
  const cast = isObject(script?.cast) ? script.cast : {};
  const ids = realCastIds(script);
  const onstage = new Set(onstageAtCue(script, index, timing));
  const existing = current.replace ?? {};
  const sourceIds = ids.filter(id => onstage.has(id) || hasOwn(existing, id));
  const rows: ReplaceSourceOption[] = [];
  for (const from of sourceIds) {
    const slot = cast[from]?.slot;
    const mates = ids.filter(id => id !== from && cast[id]?.slot === slot);
    if (!mates.length) continue;
    const target = existing[from] ?? '';
    const targets: ReplaceTargetOption[] = [];
    for (const to of ['', ...mates]) {
      const nextCue = setReplace(current, from, to === '' ? undefined : to);
      const isCurrent = target === to;
      const checked = checkCue(script, index, timing, current, nextCue);
      const suggestion = !isCurrent && checked.disabled && to !== ''
        ? findReplaceConflictSuggestion(script, index, timing, current, from, to, nextCue)
        : undefined;
      targets.push({
        to,
        toName: to === '' ? '交代なし' : actorNameFrom(cast, to),
        current: isCurrent,
        selected: isCurrent,
        ...checked,
        ...(suggestion ? {suggestion} : {}),
      });
    }
    rows.push({from, name: actorNameFrom(cast, from), target, targets});
  }
  return rows;
}

/** Warnings for a draft cue, or [] when the draft is invalid. */
export function offstageWarningsFor(
  script: any,
  index: number,
  timing: CastTiming,
  cue: EditableCastCue,
): OffstageSpeakerWarning[] {
  try {
    const next = planCueWithAnims(script, index, timing, cleanCue(cue));
    return offstageSpeakerWarnings(script, next);
  } catch {
    return [];
  }
}

export type ApplyStateInput = {
  script: any;
  index: number;
  timing: CastTiming;
  cue: EditableCastCue;
  allowOffstage: boolean;
  saving?: boolean;
  busy?: boolean;
};

export type ApplyState = {
  saved: EditableCastCue;
  normalized: EditableCastCue;
  changed: boolean;
  next: any | null;
  error: string;
  warnings: OffstageSpeakerWarning[];
  needsOffstageOptIn: boolean;
  disabled: boolean;
  reason: string;
};

/** Evaluate the current draft against the real planner and offstage guard. */
export function applyState(input: ApplyStateInput): ApplyState {
  const {script, index, timing, allowOffstage, saving, busy} = input;
  const line = Array.isArray(script?.lines) ? script.lines[index] : undefined;
  const saved = cueFromLine(line, timing);
  const normalized = cleanCue(input.cue);
  const changed = !sameCue(saved, normalized);
  let next: any | null = null;
  let error = '';
  try {
    next = planCueWithAnims(script, index, timing, normalized);
  } catch (e) {
    const raw = e instanceof Error && e.message ? e.message : 'この指定は保存できません。';
    error = formatCastReason(raw, script?.cast);
  }
  const warnings = next ? offstageSpeakerWarnings(script, next) : [];
  const needsOffstageOptIn = warnings.length > 0 && !allowOffstage;
  let reason = '';
  if (saving || busy) reason = '保存中です。';
  else if (error) reason = error;
  else if (!changed) reason = '変更はありません。';
  else if (emptyCue(normalized) && !emptyCue(saved)) reason = '解除は「指定を解除」から行えます。';
  else if (needsOffstageOptIn) reason = '舞台にいない話者の確認に同意してください。';
  return {
    saved,
    normalized,
    changed,
    next,
    error,
    warnings,
    needsOffstageOptIn,
    disabled: !!reason,
    reason,
  };
}

export type ClearStateInput = {
  script: any;
  index: number;
  timing: CastTiming;
  allowOffstage: boolean;
  saving?: boolean;
  busy?: boolean;
};

export type ClearState = {
  saved: EditableCastCue;
  next: any | null;
  error: string;
  warnings: OffstageSpeakerWarning[];
  needsOffstageOptIn: boolean;
  disabled: boolean;
  reason: string;
};

/** Evaluate clearing the saved cue for one timing (with confirmation/guard). */
export function clearState(input: ClearStateInput): ClearState {
  const {script, index, timing, allowOffstage, saving, busy} = input;
  const line = Array.isArray(script?.lines) ? script.lines[index] : undefined;
  const saved = cueFromLine(line, timing);
  let next: any | null = null;
  let error = '';
  let hasSaved = !emptyCue(saved);
  if (hasSaved) {
    try {
      next = planCueWithAnims(script, index, timing, {});
    } catch (e) {
      const raw = e instanceof Error && e.message ? e.message : 'この指定は解除できません。';
      error = formatCastReason(raw, script?.cast);
    }
  }
  const warnings = next ? offstageSpeakerWarnings(script, next) : [];
  const needsOffstageOptIn = warnings.length > 0 && !allowOffstage;
  let reason = '';
  if (saving || busy) reason = '保存中です。';
  else if (!hasSaved) reason = '解除する指定がありません。';
  else if (error) reason = error;
  else if (needsOffstageOptIn) reason = '舞台にいない話者の確認に同意してください。';
  return {
    saved,
    next,
    error,
    warnings,
    needsOffstageOptIn,
    disabled: !!reason,
    reason,
  };
}

export function formatCastNotice(index: number, timing: CastTiming, cleared: boolean): string {
  const line = Number.isFinite(index) ? Math.max(0, Math.floor(index)) + 1 : 1;
  return `${line}行目の${timingLabel(timing)}の登退場${cleared ? 'を解除' : 'を保存'}しました。`;
}

export function lineHasOtherTiming(line: any, timing: CastTiming): boolean {
  return !emptyCue(cueFromLine(line, otherTiming(timing)));
}

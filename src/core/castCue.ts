/**
 * Cast event (entrance / exit / replacement) chronology and safe cue editing.
 *
 * Existing line fields `enter`, `exit` and `replace` are the cue applied at
 * the START of the line. `line.afterCast` carries the same shape for the END of
 * the line (after the line's speech has finished).
 *
 * Shared public API:
 *   export type CastCue = {enter?: string[]; exit?: string[]; replace?: Record<string, string>}
 *   castIds(script, index, phase: 'before' | 'start' | 'end'): string[]
 *   planCastCue(script, index, timing: 'start' | 'end', cue: CastCue): any
 *   castIdsAtPosition(script, position): string[]  // after `position` full lines
 *   afterCastIssue(cast, rawAfterCast, prefix): string | null
 *
 * Chronology is validated across the WHOLE script for planCastCue: entrance
 * cannot duplicate an on-stage actor, cannot evict an occupant of the same
 * slot, exit/replace sources must be on-stage, replace targets must share the
 * source slot and be off-stage, and later cues must remain consistent.
 */

import {
  castAnimSpecIssue,
  replaceAnimSpecIssue,
  cloneCastAnimSpec,
  cloneReplaceAnimSpec,
  type CastAnimSpec,
  type ReplaceAnimSpec,
} from './castAnim.ts';
import { MAX_STAGE_ACTORS, isStageSlot } from '../types/cast.ts';

export {
  MAX_STAGE_ACTORS,
  MAX_STAGE_SLOT,
  STAGE_SLOTS,
  isStageSlot,
  isActorSlot,
} from '../types/cast.ts';

export type CastCue = {
  enter?: string[];
  exit?: string[];
  replace?: Record<string, string>;
  enterAnim?: CastAnimSpec;
  exitAnim?: CastAnimSpec;
  replaceAnim?: ReplaceAnimSpec;
};

export type CastTiming = 'start' | 'end';
export type CastPhase = 'before' | 'start' | 'end';

type Obj = Record<string, any>;

const isObject = (value: unknown): value is Obj =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value: object, key: string): boolean => Object.hasOwn(value, key);
const CUE_FIELDS = ['enter', 'exit', 'replace', 'enterAnim', 'exitAnim', 'replaceAnim'] as const;
const CUE_KEY_SET = new Set<string>(CUE_FIELDS);

function assertBaseScript(script: any): void {
  if (!isObject(script) || !Array.isArray(script.lines) || !script.lines.length) {
    throw Error('台本がありません。');
  }
  if (!isObject(script.cast)) throw Error('台本の配役がありません。');
  if (script.initialCast !== undefined) {
    if (!Array.isArray(script.initialCast)) {
      throw Error('initialCast は登場人物IDの配列で指定してください。');
    }
    for (const id of script.initialCast) {
      if (typeof id !== 'string' || !hasOwn(script.cast, id)) {
        throw Error(`initialCast に未登録の人物「${String(id)}」がいます。`);
      }
    }
  }
}

function collectStartCue(line: any): CastCue {
  const raw: any = {};
  for (const field of CUE_FIELDS) {
    if (line[field] !== undefined) raw[field] = line[field];
  }
  return raw;
}

/**
 * Validate the optional afterCast shape/references on one line. Returns a
 * Japanese issue message or null. Non-chronological, so legacy scripts with
 * unusual order remain loadable while malformed saved data is rejected.
 */
export function afterCastIssue(cast: unknown, raw: unknown, prefix = ''): string | null {
  if (raw === undefined) return null;
  if (!isObject(cast) || !isObject(raw)) {
    return `${prefix}終了時の登場・退場・交代の指定が不正です。`;
  }
  for (const key of Object.keys(raw)) {
    if (!CUE_KEY_SET.has(key)) {
      return `${prefix}終了時の登場・退場・交代の指定が不正です。`;
    }
  }
  for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
    const list = raw[field];
    if (list === undefined) continue;
    if (!Array.isArray(list)) return `${prefix}終了時の${label}指定を確認してください。`;
    const seen = new Set<string>();
    for (const id of list) {
      if (typeof id !== 'string' || !id.trim() || !hasOwn(cast, id) || !isObject(cast[id]) || seen.has(id)) {
        return `${prefix}終了時の${label}指定を確認してください。`;
      }
      seen.add(id);
    }
  }
  if (raw.replace !== undefined) {
    if (!isObject(raw.replace)) return `${prefix}終了時の交代指定を確認してください。`;
    for (const [from, to] of Object.entries(raw.replace)) {
      const source = cast[from];
      const target = typeof to === 'string' ? cast[to] : undefined;
      const slotsComparable = Number.isInteger(source?.slot) && Number.isInteger(target?.slot);
      if (typeof to !== 'string' || !hasOwn(cast, from) || !isObject(source) || !isObject(target) || from === to
        || (slotsComparable && (source.slot <= 0 || source.slot !== target.slot))) {
        return `${prefix}終了時の交代指定を確認してください。`;
      }
    }
  }
  const enterAnimErr = castAnimSpecIssue(raw.enterAnim, '登場', `${prefix}終了時の`);
  if (enterAnimErr) return enterAnimErr;
  const exitAnimErr = castAnimSpecIssue(raw.exitAnim, '退場', `${prefix}終了時の`);
  if (exitAnimErr) return exitAnimErr;
  const replaceAnimErr = replaceAnimSpecIssue(raw.replaceAnim, `${prefix}終了時の`);
  if (replaceAnimErr) return replaceAnimErr;
  return null;
}

function cloneCastCue(raw: unknown, prefix: string): CastCue {
  if (!isObject(raw)) throw Error(`${prefix}登場・退場・交代の指定が不正です。`);
  for (const key of Object.keys(raw)) {
    if (!CUE_KEY_SET.has(key)) {
      throw Error(`${prefix}登場・退場・交代の指定が不正です。`);
    }
  }
  const out: CastCue = {};
  for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
    const rawList = raw[field];
    if (rawList === undefined) continue;
    if (!Array.isArray(rawList) || rawList.some((id: unknown) => typeof id !== 'string' || !id.trim())) {
      throw Error(`${prefix}${label}指定が不正です。`);
    }
    const seen = new Set<string>();
    for (const id of rawList) {
      if (seen.has(id)) throw Error(`${prefix}${label}指定が重複しています。`);
      seen.add(id);
    }
    if (rawList.length) out[field] = [...rawList];
  }
  if (raw.replace !== undefined) {
    if (!isObject(raw.replace)) throw Error(`${prefix}交代指定が不正です。`);
    const replace: Record<string, string> = {};
    for (const [from, to] of Object.entries(raw.replace)) {
      if (!from.trim() || typeof to !== 'string' || !to.trim() || from === to) {
        throw Error(`${prefix}交代指定が不正です。`);
      }
      replace[from] = to;
    }
    if (Object.keys(replace).length) out.replace = replace;
  }
  const enterAnim = cloneCastAnimSpec(raw.enterAnim, '登場', prefix);
  const exitAnim = cloneCastAnimSpec(raw.exitAnim, '退場', prefix);
  const replaceAnim = cloneReplaceAnimSpec(raw.replaceAnim, prefix);
  if (out.enter && enterAnim) out.enterAnim = enterAnim;
  if (out.exit && exitAnim) out.exitAnim = exitAnim;
  if (out.replace && replaceAnim) out.replaceAnim = replaceAnim;
  return out;
}

function stageSlot(cast: Obj, id: string, prefix: string, label: string): number {
  const actor = cast[id];
  const slot = actor?.slot;
  if (!isObject(actor) || !isStageSlot(slot)) {
    throw Error(`${prefix}${label}指定を確認してください。`);
  }
  return slot;
}

function strictCue(cast: Obj, raw: unknown, prefix: string): CastCue {
  if (raw === undefined) return {};
  if (!isObject(raw)) throw Error(`${prefix}登場・退場・交代の指定が不正です。`);
  for (const key of Object.keys(raw)) {
    if (!CUE_KEY_SET.has(key)) {
      throw Error(`${prefix}登場・退場・交代の指定が不正です。`);
    }
  }
  const out: CastCue = {};
  for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
    const list = raw[field];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw Error(`${prefix}${label}指定を確認してください。`);
    const seen = new Set<string>();
    for (const id of list) {
      if (typeof id !== 'string' || !id.trim() || !hasOwn(cast, id) || !isObject(cast[id]) || seen.has(id)) {
        throw Error(`${prefix}${label}指定を確認してください。`);
      }
      seen.add(id);
      if (field === 'enter') stageSlot(cast, id, prefix, label);
    }
    if (list.length) out[field] = [...list];
  }
  if (raw.replace !== undefined) {
    if (!isObject(raw.replace)) throw Error(`${prefix}交代指定を確認してください。`);
    const replace: Record<string, string> = {};
    for (const [from, to] of Object.entries(raw.replace)) {
      const source = cast[from];
      const target = typeof to === 'string' ? cast[to] : undefined;
      if (typeof to !== 'string' || !to.trim() || !hasOwn(cast, from) || !isObject(source)
        || !isObject(target) || from === to) {
        throw Error(`${prefix}交代指定を確認してください。`);
      }
      const sourceSlot = source.slot;
      const targetSlot = target.slot;
      if (!isStageSlot(sourceSlot) || targetSlot !== sourceSlot) {
        throw Error(`${prefix}交代指定を確認してください。`);
      }
      replace[from] = to;
    }
    if (Object.keys(replace).length) out.replace = replace;
  }
  const enterAnim = cloneCastAnimSpec(raw.enterAnim, '登場', prefix);
  const exitAnim = cloneCastAnimSpec(raw.exitAnim, '退場', prefix);
  const replaceAnim = cloneReplaceAnimSpec(raw.replaceAnim, prefix);
  if (out.enter && enterAnim) out.enterAnim = enterAnim;
  if (out.exit && exitAnim) out.exitAnim = exitAnim;
  if (out.replace && replaceAnim) out.replaceAnim = replaceAnim;
  return out;
}

type StageState = { onstage: Set<string>; occupants: Map<number, string> };

function replaceTargets(script: any): Set<string> {
  const targets = new Set<string>();
  for (const line of Array.isArray(script?.lines) ? script.lines : []) {
    if (!isObject(line)) continue;
    for (const cue of [line, line.afterCast]) {
      if (!isObject(cue) || !isObject(cue.replace)) continue;
      for (const to of Object.values(cue.replace)) {
        if (typeof to === 'string' && to) targets.add(to);
      }
    }
  }
  return targets;
}

function mechanicalInitial(script: any): Set<string> {
  const cast = script.cast as Obj;
  const onstage = new Set<string>();
  if (Array.isArray(script.initialCast)) {
    for (const id of script.initialCast) {
      if (typeof id === 'string' && hasOwn(cast, id)) onstage.add(id);
    }
  } else {
    const targets = replaceTargets(script);
    for (const [id, actor] of Object.entries(cast)) {
      if (isObject(actor) && Number.isInteger(actor.slot) && actor.slot > 0 && !targets.has(id)) {
        onstage.add(id);
      }
    }
  }
  return onstage;
}

function applyMechanicalCue(onstage: Set<string>, raw: unknown, cast: Obj): void {
  if (!isObject(raw)) return;
  if (Array.isArray(raw.enter)) {
    for (const id of raw.enter) {
      if (typeof id === 'string' && hasOwn(cast, id)) onstage.add(id);
    }
  }
  if (Array.isArray(raw.exit)) {
    for (const id of raw.exit) {
      if (typeof id === 'string') onstage.delete(id);
    }
  }
  if (isObject(raw.replace)) {
    for (const [from, to] of Object.entries(raw.replace)) {
      onstage.delete(from);
      if (typeof to === 'string' && hasOwn(cast, to)) onstage.add(to);
    }
  }
}

function orderedIds(script: any, onstage: Set<string>): string[] {
  return Object.keys(script.cast as Obj).filter((id) => onstage.has(id));
}

/** Stage membership before / after the start cue / after the end cue of `index`. */
export function castIds(script: any, index: number, phase: CastPhase): string[] {
  assertBaseScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (phase !== 'before' && phase !== 'start' && phase !== 'end') {
    throw Error('舞台位置が不正です。');
  }
  const cast = script.cast as Obj;
  const onstage = mechanicalInitial(script);
  for (let i = 0; i <= index; i += 1) {
    if (i === index && phase === 'before') break;
    const line = script.lines[i];
    if (isObject(line)) applyMechanicalCue(onstage, collectStartCue(line), cast);
    if (i === index && phase === 'start') break;
    if (isObject(line)) applyMechanicalCue(onstage, line.afterCast, cast);
    if (i === index && phase === 'end') break;
  }
  return orderedIds(script, onstage);
}

/** Stage membership after applying all cues of the first `position` lines. */
export function castIdsAtPosition(script: any, position: number): string[] {
  assertBaseScript(script);
  if (!Number.isInteger(position) || position < 0 || position > script.lines.length) {
    throw Error('挿入位置が不正です。');
  }
  const cast = script.cast as Obj;
  const onstage = mechanicalInitial(script);
  for (let i = 0; i < position; i += 1) {
    const line = script.lines[i];
    if (!isObject(line)) continue;
    applyMechanicalCue(onstage, collectStartCue(line), cast);
    applyMechanicalCue(onstage, line.afterCast, cast);
  }
  return orderedIds(script, onstage);
}

function actorName(cast: Obj, id: unknown): string {
  if (typeof id !== 'string') return String(id ?? '');
  const name = cast[id]?.name;
  return typeof name === 'string' && name.trim() ? name : id;
}

function strictInitial(script: any): StageState {
  const cast = script.cast as Obj;
  const onstage = new Set<string>();
  const occupants = new Map<number, string>();
  const add = (id: string, prefix: string): void => {
    const actor = cast[id];
    if (!isObject(actor)) throw Error(`${prefix}配役「${id}」が不正です。`);
    if (onstage.has(id)) throw Error(`${prefix}「${actorName(cast, id)}」が重複して舞台にいます。`);
    const slot = actor.slot;
    if (Number.isInteger(slot) && slot > 0) {
      if (!isStageSlot(slot)) throw Error(`${prefix}枠番号は${MAX_STAGE_ACTORS}までです。`);
      if (occupants.has(slot)) {
        throw Error(`${prefix}枠${slot}には既に「${actorName(cast, occupants.get(slot))}」がいます（最大${MAX_STAGE_ACTORS}人）。`);
      }
      occupants.set(slot, id);
    }
    onstage.add(id);
  };
  if (Array.isArray(script.initialCast)) {
    for (const id of script.initialCast) add(id, 'initialCast: ');
  } else {
    const targets = replaceTargets(script);
    for (const [id, actor] of Object.entries(cast)) {
      if (isObject(actor) && Number.isInteger(actor.slot) && actor.slot > 0 && !targets.has(id)) {
        add(id, '初期配置: ');
      }
    }
  }
  return { onstage, occupants };
}

function applyStrictCue(state: StageState, cast: Obj, cue: CastCue, prefix: string): void {
  for (const id of cue.enter ?? []) {
    const slot = stageSlot(cast, id, prefix, '登場');
    if (state.onstage.has(id)) {
      throw Error(`${prefix}「${actorName(cast, id)}」は既に舞台にいるため登場できません。`);
    }
    if (state.occupants.has(slot)) {
      throw Error(`${prefix}枠${slot}には既に「${actorName(cast, state.occupants.get(slot))}」がいるため「${actorName(cast, id)}」を登場させられません（最大${MAX_STAGE_ACTORS}人）。`);
    }
    state.onstage.add(id);
    state.occupants.set(slot, id);
  }
  for (const id of cue.exit ?? []) {
    if (!state.onstage.has(id)) {
      throw Error(`${prefix}「${actorName(cast, id)}」は舞台にいないため退場できません。`);
    }
    state.onstage.delete(id);
    const slot = cast[id]?.slot;
    if (Number.isInteger(slot) && state.occupants.get(slot) === id) state.occupants.delete(slot);
  }
  for (const [from, to] of Object.entries(cue.replace ?? {})) {
    if (!state.onstage.has(from)) {
      throw Error(`${prefix}交代元「${actorName(cast, from)}」は舞台にいません。`);
    }
    if (state.onstage.has(to)) {
      throw Error(`${prefix}交代先「${actorName(cast, to)}」は既に舞台にいます。`);
    }
    const slot = cast[from].slot;
    if (state.occupants.has(slot) && state.occupants.get(slot) !== from) {
      throw Error(`${prefix}枠${slot}には既に「${actorName(cast, state.occupants.get(slot))}」がいます（最大${MAX_STAGE_ACTORS}人）。`);
    }
    state.onstage.delete(from);
    state.occupants.delete(slot);
    state.onstage.add(to);
    state.occupants.set(slot, to);
  }
}

export function validateChronology(script: any): void {
  assertBaseScript(script);
  const cast = script.cast as Obj;
  const state = strictInitial(script);
  for (const [i, line] of script.lines.entries()) {
    if (!isObject(line)) throw Error(`${i + 1}行目の行データが不正です。`);
    const prefix = `${i + 1}行目の`;
    const start = strictCue(cast, collectStartCue(line), prefix);
    applyStrictCue(state, cast, start, prefix);
    if (line.afterCast !== undefined) {
      const endPrefix = `${i + 1}行目の終了時の`;
      const end = strictCue(cast, line.afterCast, endPrefix);
      applyStrictCue(state, cast, end, endPrefix);
    }
  }
}

/**
 * Return a cloned script with the full cue for `timing` replaced by `cue`.
 * Existing fields of that timing are cleared first, so unspecified fields are
 * removed; `{}` clears the timing completely. The input is never mutated and
 * the whole resulting chronology is validated.
 */
export function planCastCue(script: any, index: number, timing: CastTiming, cue: CastCue): any {
  assertBaseScript(script);
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) {
    throw Error('行番号が不正です。');
  }
  if (timing !== 'start' && timing !== 'end') {
    throw Error('演出のタイミングが不正です。');
  }
  const prefix = timing === 'start' ? '' : '終了時の';
  const normalized = cloneCastCue(cue, `${prefix}`);
  const original = script.lines[index];
  if (!isObject(original)) throw Error('行データが不正です。');
  const next = structuredClone(script);
  const line = next.lines[index];
  if (timing === 'start') {
    delete line.enter;
    delete line.exit;
    delete line.replace;
    delete line.enterAnim;
    delete line.exitAnim;
    delete line.replaceAnim;
    if (normalized.enter) line.enter = [...normalized.enter];
    if (normalized.exit) line.exit = [...normalized.exit];
    if (normalized.replace) line.replace = { ...normalized.replace };
    if (normalized.enterAnim) line.enterAnim = { ...normalized.enterAnim };
    if (normalized.exitAnim) line.exitAnim = { ...normalized.exitAnim };
    if (normalized.replaceAnim) line.replaceAnim = structuredClone(normalized.replaceAnim);
  } else {
    delete line.afterCast;
    if (normalized.enter || normalized.exit || normalized.replace) {
      line.afterCast = {
        ...(normalized.enter ? { enter: [...normalized.enter] } : {}),
        ...(normalized.exit ? { exit: [...normalized.exit] } : {}),
        ...(normalized.replace ? { replace: { ...normalized.replace } } : {}),
        ...(normalized.enterAnim ? { enterAnim: { ...normalized.enterAnim } } : {}),
        ...(normalized.exitAnim ? { exitAnim: { ...normalized.exitAnim } } : {}),
        ...(normalized.replaceAnim ? { replaceAnim: structuredClone(normalized.replaceAnim) } : {}),
      };
    }
  }
  validateChronology(next);
  return next;
}

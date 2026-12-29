/**
 * Cast cue animation types, presets, validation, and normalization.
 *
 * Supported animation kinds:
 * - 'none'        : 即時 (instant)
 * - 'fade'        : フェード (opacity fade)
 * - 'slide-left'  : 左から / 左へ (horizontal slide from/to left)
 * - 'slide-right' : 右から / 右へ (horizontal slide from/to right)
 * - 'slide-up'    : 下から / 下へ (vertical slide anchored at bottom so feet never float)
 * - 'scale'       : 拡大・縮小 (scale anchored at bottom center so feet never float)
 *
 * When omitted (`undefined`), existing default visual behavior is preserved.
 */

export const CAST_ANIM_KINDS = [
  'none',
  'fade',
  'slide-left',
  'slide-right',
  'slide-up',
  'scale',
] as const;

export type CastAnimKind = (typeof CAST_ANIM_KINDS)[number];

export type CastAnimSpec = {
  kind: CastAnimKind;
  ms?: number;
};

export type ReplaceAnimSpec = {
  out?: CastAnimSpec;
  in?: CastAnimSpec;
};

export type CastCueAnims = {
  enterAnim?: CastAnimSpec;
  exitAnim?: CastAnimSpec;
  replaceAnim?: ReplaceAnimSpec;
};

export const CAST_ANIM_MIN_MS = 0;
export const CAST_ANIM_MAX_MS = 3000;
export const CAST_ANIM_DEFAULT_MS = 400;

export const CAST_ANIM_LABELS: Record<CastAnimKind, string> = {
  none: '即時',
  fade: 'フェード',
  'slide-left': '左から',
  'slide-right': '右から',
  'slide-up': '下から',
  scale: '拡大・縮小',
};

export const CAST_EXIT_ANIM_LABELS: Record<CastAnimKind, string> = {
  none: '即時',
  fade: 'フェード',
  'slide-left': '左へ',
  'slide-right': '右へ',
  'slide-up': '下へ',
  scale: '縮小',
};

const VALID_KINDS = new Set<string>(CAST_ANIM_KINDS);

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function isCastAnimKind(value: unknown): value is CastAnimKind {
  return typeof value === 'string' && VALID_KINDS.has(value);
}

export function resolveAnimMs(spec: CastAnimSpec | undefined): number {
  if (!spec) return CAST_ANIM_DEFAULT_MS;
  if (spec.kind === 'none') return 0;
  if (typeof spec.ms === 'number' && Number.isFinite(spec.ms)) {
    return Math.max(CAST_ANIM_MIN_MS, Math.min(CAST_ANIM_MAX_MS, Math.round(spec.ms)));
  }
  return CAST_ANIM_DEFAULT_MS;
}

export function castAnimSpecIssue(raw: unknown, label: string, prefix = ''): string | null {
  if (raw === undefined) return null;
  if (!isObj(raw)) return `${prefix}${label}のアニメーション指定が不正です。`;
  for (const key of Object.keys(raw)) {
    if (key !== 'kind' && key !== 'ms') {
      return `${prefix}${label}のアニメーション指定が不正です。`;
    }
  }
  if (!isCastAnimKind(raw.kind)) {
    return `${prefix}${label}のアニメーション種別が不正です。`;
  }
  if (raw.ms !== undefined) {
    if (typeof raw.ms !== 'number' || !Number.isInteger(raw.ms)
      || raw.ms < CAST_ANIM_MIN_MS || raw.ms > CAST_ANIM_MAX_MS) {
      return `${prefix}${label}のアニメーション時間は ${CAST_ANIM_MIN_MS}〜${CAST_ANIM_MAX_MS}ms の整数で指定してください。`;
    }
  }
  return null;
}

export function replaceAnimSpecIssue(raw: unknown, prefix = ''): string | null {
  if (raw === undefined) return null;
  if (!isObj(raw)) return `${prefix}交代のアニメーション指定が不正です。`;
  for (const key of Object.keys(raw)) {
    if (key !== 'out' && key !== 'in') {
      return `${prefix}交代のアニメーション指定が不正です。`;
    }
  }
  if (raw.out !== undefined) {
    const issue = castAnimSpecIssue(raw.out, '交代（出る人）', prefix);
    if (issue) return issue;
  }
  if (raw.in !== undefined) {
    const issue = castAnimSpecIssue(raw.in, '交代（入る人）', prefix);
    if (issue) return issue;
  }
  return null;
}

export function cloneCastAnimSpec(raw: unknown, label: string, prefix = ''): CastAnimSpec | undefined {
  if (raw === undefined) return undefined;
  const issue = castAnimSpecIssue(raw, label, prefix);
  if (issue) throw Error(issue);
  const obj = raw as CastAnimSpec;
  const out: CastAnimSpec = { kind: obj.kind };
  if (obj.ms !== undefined) out.ms = obj.ms;
  return out;
}

export function cloneReplaceAnimSpec(raw: unknown, prefix = ''): ReplaceAnimSpec | undefined {
  if (raw === undefined) return undefined;
  const issue = replaceAnimSpecIssue(raw, prefix);
  if (issue) throw Error(issue);
  const obj = raw as ReplaceAnimSpec;
  const out: ReplaceAnimSpec = {};
  if (obj.out !== undefined) out.out = cloneCastAnimSpec(obj.out, '交代（出る人）', prefix);
  if (obj.in !== undefined) out.in = cloneCastAnimSpec(obj.in, '交代（入る人）', prefix);
  return Object.keys(out).length ? out : undefined;
}

export const CAST_ANIM_FIELDS = ['enterAnim', 'exitAnim', 'replaceAnim'] as const;

export type ResolvedActorAnim = {
  kind: CastAnimKind;
  ms: number;
};

/**
 * Resolve the explicit cast cue animation for one actor entering or exiting
 * across one or more cues (applied in order, later cue wins).
 * Returns `undefined` when no animation was specified so callers preserve
 * existing default visual behavior.
 */
export function resolveCueActorAnim(
  cues: ReadonlyArray<unknown>,
  actorId: string,
  direction: 'enter' | 'exit',
): ResolvedActorAnim | undefined {
  let matched: CastAnimSpec | undefined;
  for (const cue of cues) {
    if (!isObj(cue)) continue;
    if (direction === 'enter') {
      if (Array.isArray(cue.enter) && cue.enter.includes(actorId)
        && isObj(cue.enterAnim) && isCastAnimKind(cue.enterAnim.kind)) {
        matched = cue.enterAnim as CastAnimSpec;
      }
      if (isObj(cue.replace) && Object.values(cue.replace).includes(actorId)
        && isObj(cue.replaceAnim) && isObj(cue.replaceAnim.in) && isCastAnimKind(cue.replaceAnim.in.kind)) {
        matched = cue.replaceAnim.in as CastAnimSpec;
      }
    } else {
      if (Array.isArray(cue.exit) && cue.exit.includes(actorId)
        && isObj(cue.exitAnim) && isCastAnimKind(cue.exitAnim.kind)) {
        matched = cue.exitAnim as CastAnimSpec;
      }
      if (isObj(cue.replace) && Object.hasOwn(cue.replace, actorId)
        && isObj(cue.replaceAnim) && isObj(cue.replaceAnim.out) && isCastAnimKind(cue.replaceAnim.out.kind)) {
        matched = cue.replaceAnim.out as CastAnimSpec;
      }
    }
  }
  if (!matched) return undefined;
  return { kind: matched.kind, ms: resolveAnimMs(matched) };
}

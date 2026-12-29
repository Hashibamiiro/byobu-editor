/**
 * Pure helpers for the 台本「表情・衣装」look editor.
 *
 * Keeps actor selection, option grouping, Japanese labels and preview-state
 * formatting testable without React or the cartridge store. Stage presence
 * follows the same rule as the speaker-change dialog: initial cast (or every
 * assigned slot for legacy scripts) plus enter / exit / replace cues through
 * the selected line, including non-speaking actors.
 */
import {OUTFIT_KEYS} from '../../core/appearance.ts';
import {castIds} from '../../core/castCue.ts';
import {speakerGroupsAtPosition} from '../../core/speakerEdit.ts';

export type LookScope = 'line' | 'forward';
export type LookView = 'upper' | 'face' | 'full';
export type LookLike = {expression?: string; outfit?: string};
export type LookOption = {expression: string; outfit?: string; asset: string};

/** 顔 mode: zoom further into the head than 上半身 (CSS scale 1.12). */
export const LOOK_FACE_ZOOM = 1.75;
export const LOOK_VIEWS: readonly LookView[] = ['upper', 'face', 'full'];
/** Thumbnail box aspect ratio (4:5) used when aligning the local face crop. */
export const LOOK_THUMB_ASPECT = 0.8;
/** Alpha level below which pixels are treated as transparent padding. */
const LOOK_OPAQUE_ALPHA = 48;
/** Share of the opaque content height treated as the head band. */
const LOOK_HEAD_BAND = 0.30;

export type LookImageAlign = {
  /** Alpha-weighted horizontal center (0..1) of the opaque head band. */
  x: number;
  /** Top edge (0..1) of the opaque content, ignoring transparent padding. */
  top: number;
  left: number;
  right: number;
  bottom: number;
};

export type LookFaceCrop = {tx: number; ty: number; zoom: number};

const EXPRESSION_LABELS: Record<string, string> = {
  normal: '平常',
  happy: '微笑',
  angry: '怒り',
  annoyed: '呆れ',
  blush: '照れ',
  surprised: '驚き',
  sad: '悲しみ',
};

export function expressionLabel(key: string): string {
  if (typeof key !== 'string' || !key.trim()) return '—';
  return Object.hasOwn(EXPRESSION_LABELS, key) ? EXPRESSION_LABELS[key] : key;
}

export function lookViewLabel(view: LookView): string {
  return view === 'full' ? '全身' : view === 'face' ? '顔' : '上半身';
}

function clamp01(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}
function round2(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Local-only thumbnail analysis for the 顔 crop (no network, no dependency).
 * Reads RGBA pixels from a small canvas: the opaque bounds remove transparent
 * padding, and the alpha-weighted centroid of the top head band compensates
 * for off-center poses. Returns null when the image has no opaque pixels.
 */
export function analyzeLookPixels(
  data: ArrayLike<number> | null | undefined,
  width: number,
  height: number,
): LookImageAlign | null {
  if (!data || !Number.isFinite(width) || !Number.isFinite(height) || width < 2 || height < 2) return null;
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (data.length < w * h * 4) return null;
  let left = w, right = -1, top = h, bottom = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[row + x * 4 + 3] >= LOOK_OPAQUE_ALPHA) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (right < left || bottom < top) return null;
  const opaqueHeight = bottom - top + 1;
  const limit = Math.min(bottom, top + Math.max(1, Math.floor(opaqueHeight * LOOK_HEAD_BAND)));
  let weightedX = 0, weight = 0;
  for (let y = top; y <= limit; y++) {
    const row = y * w * 4;
    for (let x = left; x <= right; x++) {
      const alpha = data[row + x * 4 + 3];
      if (alpha >= LOOK_OPAQUE_ALPHA) {
        weightedX += x * alpha;
        weight += alpha;
      }
    }
  }
  const x = weight > 0 ? (weightedX / weight + 0.5) / w : ((left + right) / 2 + 0.5) / w;
  return {
    x: clamp01(x),
    top: clamp01(top / h),
    left: clamp01(left / w),
    right: clamp01((right + 1) / w),
    bottom: clamp01((bottom + 1) / h),
  };
}

/**
 * CSS transform for the 顔 thumbnail (`transform: translate(tx%, ty%) scale(zoom)`,
 * `transform-origin: 0 0`, `object-fit: cover`, `object-position: 50% 0%`).
 * The head band x is centered, the opaque content top sits flush at y=0 and the
 * translation is clamped so the image always covers the 4:5 thumb (no gaps).
 */
export function faceCropTransform(
  align: Pick<LookImageAlign, 'x' | 'top'> | null | undefined,
  imageWidth: number,
  imageHeight: number,
  boxAspect = LOOK_THUMB_ASPECT,
  zoom = LOOK_FACE_ZOOM,
): LookFaceCrop {
  const aspect = imageWidth > 0 && imageHeight > 0 && Number.isFinite(imageWidth / imageHeight)
    ? imageWidth / imageHeight
    : 0.683;
  const box = boxAspect > 0 ? boxAspect : LOOK_THUMB_ASPECT;
  const k = Number.isFinite(zoom) && zoom > 0 ? zoom : LOOK_FACE_ZOOM;
  // object-fit: cover, object-position: 50% 0%
  const dw = aspect <= box ? 1 : aspect / box;
  const dh = aspect <= box ? box / aspect : 1;
  const faceX = align && Number.isFinite(align.x) ? clamp01(align.x) : 0.5;
  const contentTop = align && Number.isFinite(align.top) ? clamp01(align.top) : 0;
  const centerX = (1 - dw) * 0.5 + faceX * dw;
  let tx = 50 - k * centerX * 100;
  let ty = -k * contentTop * dh * 100;
  tx = Math.min(0, Math.max(100 - k * dw * 100, tx));
  ty = Math.min(0, Math.max(100 - k * dh * 100, ty));
  return {tx: round2(tx), ty: round2(ty), zoom: k};
}

export function lookScopeLabel(scope: LookScope): string {
  return scope === 'forward' ? 'ここから次の指定まで' : 'この行だけ';
}

export function lookScopeNote(scope: LookScope): string {
  return scope === 'forward'
    ? 'この行から、次に表情・衣装を指定した行や、退場・交代の手前まで、同じ見た目を続けます。'
    : 'この行にだけ指定します。次の行以降は元の見た目に戻ります。';
}

function clean(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function normalizeLook(look: LookLike | null | undefined): LookLike | null {
  if (!look || typeof look !== 'object') return null;
  const expression = clean(look.expression);
  const outfit = clean(look.outfit);
  if (!expression && !outfit) return null;
  return {
    ...(expression ? {expression} : {}),
    ...(outfit ? {outfit} : {}),
  };
}

export function sameLook(a: LookLike | null | undefined, b: LookLike | null | undefined): boolean {
  const left = normalizeLook(a);
  const right = normalizeLook(b);
  if (!left && !right) return true;
  if (!left || !right) return false;
  return left.expression === right.expression && left.outfit === right.outfit;
}

export function formatLook(look: LookLike | null | undefined): string {
  const value = normalizeLook(look);
  if (!value) return '指定なし';
  const parts: string[] = [];
  if (value.expression) parts.push(`表情：${expressionLabel(value.expression)}`);
  if (value.outfit) parts.push(`衣装：${value.outfit}`);
  return parts.join('・');
}

export function lookOptionLabel(option: LookOption): string {
  const base = expressionLabel(option?.expression ?? '');
  const outfit = clean(option?.outfit);
  return outfit ? `${base}・${outfit}` : base;
}

export function optionLook(option: LookOption): LookLike {
  const expression = clean(option?.expression);
  const outfit = clean(option?.outfit);
  return {
    ...(expression ? {expression} : {}),
    ...(outfit ? {outfit} : {}),
  };
}

export function optionsForOutfit(options: LookOption[], outfit: string | undefined): LookOption[] {
  const list = Array.isArray(options) ? options : [];
  const target = clean(outfit);
  return list.filter(option => clean(option?.outfit) === target);
}

/** Partition outfit options into selectable ones and those whose asset cannot be resolved. */
export function splitOutfitOptions(
  options: LookOption[],
  available: (asset: string) => boolean,
): {usable: LookOption[]; missing: LookOption[]} {
  const usable: LookOption[] = [];
  const missing: LookOption[] = [];
  for (const option of Array.isArray(options) ? options : []) {
    if (!clean(option?.outfit)) continue;
    let ok = true;
    try { ok = !!available(option.asset); } catch { ok = true; }
    (ok ? usable : missing).push(option);
  }
  return {usable, missing};
}

/** Which outfit group the visible expression thumbnails should come from. */
export function resolveOutfitGroup(options: LookOption[], currentOutfit: string | undefined): string | undefined {
  const list = Array.isArray(options) ? options : [];
  const target = clean(currentOutfit);
  if (optionsForOutfit(list, target).length > 0) return target;
  if (optionsForOutfit(list, undefined).length > 0) return undefined;
  const first = list.map(option => clean(option?.outfit)).find(value => value !== undefined);
  return first;
}

/** Keep the same expression when switching outfits if that outfit offers it. */
export function lookForOutfit(options: LookOption[], outfit: string | undefined, expression: string | undefined): LookLike | null {
  const group = optionsForOutfit(options, outfit);
  if (!group.length) return null;
  const wanted = clean(expression);
  const picked = (wanted ? group.find(option => option.expression === wanted) : undefined)
    ?? group.find(option => option.expression === 'normal')
    ?? group[0];
  return optionLook(picked);
}

export function actorNameOf(cast: Record<string, any> | undefined, id: string): string {
  const actor = cast && typeof cast === 'object' ? cast[id] : undefined;
  const name = typeof actor?.name === 'string' ? actor.name.trim() : '';
  return name || id || '';
}

/** On-stage cast IDs at a line: includes non-speakers, excludes narrator / voice-only.
 *  Uses the line's start phase so end-of-line (afterCast) cues do not change who is
 *  on stage while the line's own appearance is being edited. */
export function onstageActorIds(script: any, index: number): string[] {
  if (!script || typeof script !== 'object') return [];
  const lines = Array.isArray(script.lines) ? script.lines : [];
  if (!lines.length || !Number.isFinite(index)) {
    try {
      const onstage = speakerGroupsAtPosition(script, 0).onstage;
      return Array.isArray(onstage) ? onstage : [];
    } catch {
      return [];
    }
  }
  const lineIndex = Math.max(0, Math.min(Math.floor(index), lines.length - 1));
  try {
    const ids = castIds(script, lineIndex, 'start');
    return Array.isArray(ids)
      ? ids.filter(id => id !== 'narrator' && script.cast?.[id]?.slot > 0)
      : [];
  } catch {
    try {
      const onstage = speakerGroupsAtPosition(script, lineIndex + 1).onstage;
      return Array.isArray(onstage) ? onstage : [];
    } catch {
      return [];
    }
  }
}

export function defaultLookActor(script: any, index: number): string {
  const onstage = onstageActorIds(script, index);
  if (!onstage.length) return '';
  const lines = Array.isArray(script?.lines) ? script.lines : [];
  const clamped = Number.isFinite(index) ? Math.max(0, Math.min(Math.floor(index), lines.length - 1)) : -1;
  const line = clamped >= 0 ? lines[clamped] : undefined;
  const speaker = line?.speaker;
  if (typeof speaker === 'string') {
    if (onstage.includes(speaker)) return speaker;
    // A replacement on the same line puts the incoming actor on stage instead of the speaker.
    const replacement = line?.replace && typeof line.replace === 'object' ? line.replace[speaker] : undefined;
    if (typeof replacement === 'string' && onstage.includes(replacement)) return replacement;
  }
  return onstage[0];
}

export function actorHasOutfits(actor: any): boolean {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) return false;
  for (const key of OUTFIT_KEYS) {
    const outfits = actor[key];
    if (!outfits || typeof outfits !== 'object' || Array.isArray(outfits)) continue;
    if (Object.entries(outfits).some(([name, asset]) => !!clean(name) && !!clean(asset))) {
      return true;
    }
  }
  return false;
}

/** Empty string when outfits can be chosen; otherwise a short Japanese explanation. */
export function outfitAbsenceNote(actor: any, options: LookOption[]): string {
  const usable = (Array.isArray(options) ? options : []).some(option => !!clean(option?.outfit));
  if (usable) return '';
  if (actorHasOutfits(actor)) return '衣装の差分素材が見つからないため、衣装は変更できません。';
  return 'この人物には衣装の差分がありません。表情のみ変更できます。';
}

export function formatApplyNotice(actorName: string, index: number, look: LookLike | null): string {
  const line = Number.isFinite(index) ? Math.max(0, Math.floor(index)) + 1 : 1;
  const name = actorName || '人物';
  if (!look) return `「${name}」の${line}行目の指定を解除しました。`;
  return `「${name}」の表情・衣装を${line}行目に指定しました（${formatLook(look)}）。`;
}

/** Roving arrow-key focus in the thumbnail grid. Returns null for other keys. */
export function nextGridIndex(current: number, count: number, key: string, columns: number): number | null {
  if (!Number.isInteger(count) || count <= 0) return null;
  const at = Math.max(0, Math.min(Number.isFinite(current) ? Math.floor(current) : 0, count - 1));
  switch (key) {
    case 'ArrowRight': return Math.min(count - 1, at + 1);
    case 'ArrowLeft': return Math.max(0, at - 1);
    case 'ArrowDown': return Number.isInteger(columns) && columns > 0 ? Math.min(count - 1, at + columns) : null;
    case 'ArrowUp': return Number.isInteger(columns) && columns > 0 ? Math.max(0, at - columns) : null;
    case 'Home': return 0;
    case 'End': return count - 1;
    default: return null;
  }
}

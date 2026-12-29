/**
 * Shared reference checks for archived deleted lines.
 *
 * The archived line keeps the original script references (`audioParts`,
 * `detachedAudioParts`, `image`, `art.asset`, cast cues and reactions). Both
 * backup validation and direct restore validate those references against the
 * owner's assets (with MIME kind) and the current cast so a restore can never
 * put back a line that would break production export.
 */
import { lineBackdropAssets, lineBackdropIssue } from './backdrop.ts';
import { assetFallbacks } from '../adapters/fuf/assets.ts';
import { nativeVars } from './native.ts';
import { lineAppearanceIssue } from './appearance.ts';
import { afterCastIssue } from './castCue.ts';

const VARIANT_SUFFIXES = ['_01', '_02', '_03', '_04', '_05', '_06'] as const;

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const hasOwn = (value: object, key: string): boolean => Object.hasOwn(value, key);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export type ArchivedAssetKind = 'image' | 'audio';
export type ArchivedAssetMimeLookup = (name: string) => string | undefined;

/** Match checkWorks: native-variable scripts do not use asset fallback names. */
export function allowArchivedAssetFallback(script: any): boolean {
  try {
    return !nativeVars(script);
  } catch {
    return true;
  }
}

function assetState(
  name: string,
  kind: ArchivedAssetKind,
  mimeOf: ArchivedAssetMimeLookup,
  allowFallback: boolean,
): 'none' | 'ok' | 'bad' {
  const matches = (candidate: string) => {
    if (!isText(candidate)) return 'none' as const;
    const found = [candidate, ...VARIANT_SUFFIXES.map((suffix) => candidate + suffix)]
      .map((item) => mimeOf(item))
      .filter((mime): mime is string => mime !== undefined);
    if (!found.length) return 'none' as const;
    return found.every((mime) => mime.startsWith(`${kind}/`)) ? 'ok' as const : 'bad' as const;
  };
  if (!isText(name)) return 'none';
  const direct = matches(name);
  if (direct !== 'none') return direct;
  if (allowFallback) {
    for (const fallback of assetFallbacks(name)) {
      const state = matches(fallback);
      if (state !== 'none') return state;
    }
  }
  return 'none';
}

/** Collect every asset name the archived line references (for trash guards). */
export function archivedLineAssetRefs(line: any): { audio: string[]; image: string[] } {
  const audio: string[] = [];
  const image: string[] = [];
  if (!isObject(line)) return { audio, image };
  for (const field of ['audioParts', 'detachedAudioParts'] as const) {
    const list = line[field];
    if (!Array.isArray(list)) continue;
    for (const item of list) if (typeof item === 'string' && item.trim()) audio.push(item);
  }
  if (typeof line.image === 'string' && line.image.trim()) image.push(line.image);
  if (isObject(line.art) && typeof line.art.asset === 'string' && line.art.asset.trim()) {
    image.push(line.art.asset);
  }
  image.push(...lineBackdropAssets(line));
  return { audio, image };
}

export interface ValidateArchivedLineRefsOptions {
  line: any;
  cast: Record<string, any>;
  mimeOf: ArchivedAssetMimeLookup;
  allowFallback?: boolean;
}

/**
 * Throw when the archived line references an unknown asset, an asset of the
 * wrong MIME kind, or a cast id / reaction that is not in the current cast.
 */
export function validateArchivedLineReferences(options: ValidateArchivedLineRefsOptions): void {
  const { line, cast, mimeOf } = options;
  const allowFallback = options.allowFallback ?? true;
  const invalid = () => new Error('削除した行の情報が不正です。');
  if (!isObject(line) || !isObject(cast)) throw invalid();

  if (!isText(line.speaker) || typeof line.text !== 'string' || !hasOwn(cast, line.speaker)) {
    throw new Error('削除した行の話者または本文を確認してください。');
  }
  if (line.infoOnly !== undefined && typeof line.infoOnly !== 'boolean') throw invalid();
  if (line.reading !== undefined && (typeof line.reading !== 'string' || !line.reading.trim())) throw invalid();

  const checkAsset = (name: unknown, kind: ArchivedAssetKind, label: string, required: boolean) => {
    if (name === undefined) {
      if (required) throw invalid();
      return;
    }
    if (!isText(name)) throw invalid();
    const state = assetState(name, kind, mimeOf, allowFallback);
    if (state === 'none') throw new Error(`${label}「${name}」が素材一覧にありません。`);
    if (state === 'bad') {
      throw new Error(`${label}「${name}」が${kind === 'audio' ? '音声' : '画像'}素材ではありません。`);
    }
  };
  checkAsset(line.image, 'image', '削除した行の画像', false);

  for (const [field, label] of [['audioParts', '同梱音声'], ['detachedAudioParts', '同梱音声（切り離し分）']] as const) {
    const names = line[field];
    if (names === undefined) continue;
    if (!Array.isArray(names)) throw invalid();
    for (const name of names) checkAsset(name, 'audio', `削除した行の${label}`, true);
  }

  if (line.art !== undefined) {
    if (!isObject(line.art)) throw invalid();
    checkAsset(line.art.asset, 'image', '削除した行のCG', true);
  }
  const backdropIssue = lineBackdropIssue(line.backdrop, '削除した行の');
  if (backdropIssue) throw new Error(backdropIssue);
  for (const name of lineBackdropAssets(line)) checkAsset(name, 'image', '削除した行の背景', true);

  for (const [field, label] of [['enter', '登場'], ['exit', '退場']] as const) {
    const cues = line[field];
    if (cues === undefined) continue;
    if (!Array.isArray(cues)
      || cues.some((id: unknown) => typeof id !== 'string' || !hasOwn(cast, id))) {
      throw new Error(`削除した行の${label}指定を確認してください。`);
    }
  }
  if (line.replace !== undefined) {
    if (!isObject(line.replace)) throw new Error('削除した行の交代指定を確認してください。');
    for (const [from, to] of Object.entries(line.replace)) {
      const source = cast[from];
      const target = typeof to === 'string' ? cast[to] : undefined;
      const slotsComparable = Number.isInteger(source?.slot) && Number.isInteger(target?.slot);
      if (typeof to !== 'string' || !hasOwn(cast, from) || !target || from === to
        || (slotsComparable && (source.slot <= 0 || source.slot !== target.slot))) {
        throw new Error('削除した行の交代指定を確認してください。');
      }
    }
  }
  const afterIssue = afterCastIssue(cast, line.afterCast, '削除した行の');
  if (afterIssue) throw new Error(afterIssue);
  if (line.reaction !== undefined) {
    if (!isObject(line.reaction)) throw new Error('削除した行のリアクションが不正です。');
    for (const [id, emotion] of Object.entries(line.reaction)) {
      const actor = cast[id];
      const expressions = actor?.expressions;
      if (!hasOwn(cast, id) || !isText(emotion)
        || !isObject(expressions) || !isText(expressions[emotion])) {
        throw new Error('削除した行のリアクションが不正です。');
      }
    }
  }
  const lookIssue = lineAppearanceIssue({cast}, line);
  if (lookIssue) throw new Error(lookIssue.replace(/^1行目の/, '削除した行の'));
}

import {availableSpeakerGroups, availableSpeakers, planStructure} from '../../core/structurePlan.ts';
import type {SpeakerGroups} from '../../core/speakerEdit.ts';
import {emptySpeakerGroups} from './speakerModel.ts';

export type ImpactChoice = 'next' | 'drop';
export type ImpactKind = 'cast' | 'cg' | 'backdrop' | 'scene' | 'direction' | 'sound';

export type InsertOp = {
  kind: 'insert';
  before: boolean;
  speaker: string;
  text: string;
  includeOffstage?: boolean;
};

export type DeleteOp = {
  kind: 'delete';
  cast: ImpactChoice;
  cg: ImpactChoice;
  scene: ImpactChoice;
  direction: ImpactChoice;
  sounds: Record<string, ImpactChoice>;
  backdrop?: ImpactChoice;
};

export type StructureOp = InsertOp | DeleteOp;

export interface DeleteAnchor {
  key: string;
  kind: ImpactKind;
  label: string;
  detail: string;
  /** Dictionary keys with values, for details that need a proper translation. */
  texts?: Array<[key: string, values: string[]]>;
  soundId?: string;
}

export interface StructurePreview {
  next: any | null;
  error: string;
}

export type ImpactChoices = Record<string, ImpactChoice | undefined>;

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function actorName(cast: Record<string, any>, id: string): string {
  const name = cast?.[id]?.name;
  return typeof name === 'string' && name.trim() ? name : id;
}

/** Same speaker is the default only while the backend still offers it; otherwise narrator. */
export function defaultInsertSpeaker(available: string[], currentSpeaker: string): string {
  if (!Array.isArray(available) || available.length === 0) return '';
  if (available.includes(currentSpeaker)) return currentSpeaker;
  if (available.includes('narrator')) return 'narrator';
  return available[0];
}

export function safeAvailableSpeakers(
  script: any,
  index: number,
  before: boolean,
  includeOffstage = false,
): string[] {
  try {
    const list = availableSpeakers(script, index, before, {includeOffstage});
    return Array.isArray(list) ? list.filter((id: unknown): id is string => typeof id === 'string' && !!id) : [];
  } catch {
    return [];
  }
}

export function safeInsertSpeakerGroups(script: any, index: number, before: boolean): SpeakerGroups {
  try {
    return availableSpeakerGroups(script, index, before);
  } catch {
    return emptySpeakerGroups();
  }
}

export function insertTargetIndex(index: number, before: boolean): number {
  return before ? index : index + 1;
}

/**
 * Pick the line a structural undo/redo should select: the inserted line after
 * a restored insertion, or the following line after removing a line.
 */
export function structureTargetIndex(beforeLines: any[], afterLines: any[], fallback: number): number {
  const before = Array.isArray(beforeLines) ? beforeLines : [];
  const after = Array.isArray(afterLines) ? afterLines : [];
  const max = Math.max(0, after.length - 1);
  const clamp = (value: number) => Math.max(0, Math.min(value, max));
  if (after.length === before.length + 1) {
    const beforeIds = new Set(before
      .map(line => (isObject(line) && typeof line.lineId === 'string' ? line.lineId : null))
      .filter((id): id is string => id !== null));
    if (beforeIds.size > 0) {
      const added = after.findIndex(line =>
        isObject(line) && typeof line.lineId === 'string' && !beforeIds.has(line.lineId));
      if (added >= 0) return clamp(added);
    }
    for (let i = 0; i < before.length; i += 1) {
      if (before[i]?.speaker !== after[i]?.speaker || before[i]?.text !== after[i]?.text) return clamp(i);
    }
    return clamp(before.length);
  }
  if (after.length === before.length - 1) {
    const afterIds = new Set(after
      .map(line => (isObject(line) && typeof line.lineId === 'string' ? line.lineId : null))
      .filter((id): id is string => id !== null));
    if (afterIds.size > 0) {
      const removed = before.findIndex(line =>
        isObject(line) && typeof line.lineId === 'string' && !afterIds.has(line.lineId));
      if (removed >= 0) return clamp(removed);
    }
    for (let i = 0; i < after.length; i += 1) {
      if (before[i]?.speaker !== after[i]?.speaker || before[i]?.text !== after[i]?.text) return clamp(i);
    }
    return clamp(before.length - 1);
  }
  return clamp(Number.isFinite(fallback) ? fallback : 0);
}

export function afterDeleteIndex(index: number, lineCountBefore: number): number {
  const remaining = lineCountBefore - 1;
  if (remaining <= 0) return 0;
  return Math.max(0, Math.min(index, remaining - 1));
}

/** Enumerate every anchor stored on the selected line that deletion must resolve. */
export function collectDeleteAnchors(script: any, index: number): DeleteAnchor[] {
  if (!isObject(script) || !Array.isArray(script.lines)) return [];
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) return [];
  const line = script.lines[index];
  if (!isObject(line)) return [];
  const cast = isObject(script.cast) ? script.cast : {};
  const anchors: DeleteAnchor[] = [];

  const castParts: string[] = [];
  const describeCastCue = (cue: any, prefix: string) => {
    if (!isObject(cue)) return;
    if (Array.isArray(cue.enter) && cue.enter.length > 0) {
      castParts.push(`${prefix}登場：${cue.enter.map((id: string) => actorName(cast, id)).join('、')}`);
    }
    if (Array.isArray(cue.exit) && cue.exit.length > 0) {
      castParts.push(`${prefix}退場：${cue.exit.map((id: string) => actorName(cast, id)).join('、')}`);
    }
    if (isObject(cue.replace) && Object.keys(cue.replace).length > 0) {
      const swaps = Object.entries(cue.replace).map(([from, to]) =>
        `${actorName(cast, from)}→${actorName(cast, String(to))}`);
      castParts.push(`${prefix}入れ替え：${swaps.join('、')}`);
    }
  };
  // Start-of-line cues and end-of-line (afterCast) cues are separate decisions
  // in the planner but move/drop together as the line's cast track.
  describeCastCue(line, '');
  describeCastCue(line.afterCast, '終了時 ');
  if (castParts.length > 0) {
    anchors.push({
      key: 'cast',
      kind: 'cast',
      label: line.afterCast !== undefined ? '登場・退場・入れ替え（開始時・終了時）' : '登場・退場・入れ替え',
      detail: castParts.join(' / '),
    });
  }

  const art = line.art;
  if (isObject(art) && typeof art.asset === 'string' && art.asset.trim()) {
    const range = Number.isSafeInteger(art.endLine) && art.endLine > index + 1
      ? `（${index + 1}〜${art.endLine}行目）`
      : '';
    anchors.push({key: 'cg', kind: 'cg', label: 'CG表示', detail: `画像「${art.asset}」${range}`});
  }

  if (isObject(line.backdrop)) {
    const texts: Array<[string, string[]]> = [];
    for (const [cue, when] of [[line.backdrop.start, '開始時'], [line.backdrop.end, '終了時']]) {
      if (cue) texts.push(cue.op === 'show' ? [`${when} 「{0}」`, [String(cue.asset)]] : [`${when} ${cue.op === 'hide' ? '背景なし' : '基本の背景に戻す'}`, []]);
    }
    anchors.push({key: 'backdrop', kind: 'backdrop', label: '背景の切り替え', texts,
      detail: texts.map(([key, values]) => key.replace('{0}', () => values[0])).join(' / ')});
  }

  const book = script.book;
  if (isObject(book)) {
    if (isObject(book.scenes) && book.scenes[index] !== undefined) {
      anchors.push({
        key: 'scene',
        kind: 'scene',
        label: '場面',
        detail: `${index + 1}行目からの場面指定（配置・演出）`,
      });
    }
    if (isObject(book.lines) && book.lines[index] !== undefined) {
      anchors.push({
        key: 'direction',
        kind: 'direction',
        label: '行の演出',
        detail: `${index + 1}行目の行指定（配置・演出）`,
      });
    }
  }

  if (Array.isArray(script.sounds)) {
    for (const track of script.sounds) {
      if (!isObject(track) || typeof track.id !== 'string' || !track.id) continue;
      if (track.start !== index + 1) continue;
      const kindLabel = track.kind === 'bgm' ? 'BGM'
        : track.kind === 'ambient' ? '環境音'
          : track.kind === 'se' ? '効果音' : '音響';
      anchors.push({
        key: `sound:${track.id}`,
        kind: 'sound',
        label: kindLabel,
        detail: `「${String(track.asset ?? '')}」 ${track.start}〜${track.end}行目`,
        soundId: track.id,
      });
    }
  }

  return anchors;
}

function deleteOpWith(anchors: DeleteAnchor[], nextKey: string | null): DeleteOp {
  const op: DeleteOp = {kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}};
  for (const anchor of anchors) {
    const choice: ImpactChoice = anchor.key === nextKey ? 'next' : 'drop';
    if (anchor.kind === 'sound') op.sounds[anchor.soundId ?? anchor.key.slice('sound:'.length)] = choice;
    else op[anchor.kind] = choice;
  }
  return op;
}

/**
 * Validate each anchor's "next" option with planStructure itself so conflicts
 * (last line, overlapping next-line state, ...) are never silently resolved as
 * a destructive drop. The UI leaves conflicting anchors unselected.
 */
export function probeNextAvailability(script: any, index: number, anchors: DeleteAnchor[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const count = Array.isArray(script?.lines) ? script.lines.length : 0;
  for (const anchor of anchors) {
    // The planner keeps the next line's own start cue, so ours would be lost.
    const ignored = anchor.kind === 'backdrop' && !!script.lines[index + 1]?.backdrop?.start;
    if (index >= count - 1 || ignored) {
      out[anchor.key] = false;
      continue;
    }
    try {
      planStructure(script, index, deleteOpWith(anchors, anchor.key));
      out[anchor.key] = true;
    } catch {
      out[anchor.key] = false;
    }
  }
  return out;
}

export function defaultDeleteChoices(anchors: DeleteAnchor[], nextAvailable: Record<string, boolean>): ImpactChoices {
  const choices: ImpactChoices = {};
  for (const anchor of anchors) {
    choices[anchor.key] = nextAvailable[anchor.key] ? 'next' : undefined;
  }
  return choices;
}

export function deleteChoicesComplete(anchors: DeleteAnchor[], choices: ImpactChoices): boolean {
  return anchors.every(anchor => choices[anchor.key] === 'next' || choices[anchor.key] === 'drop');
}

export function buildDeleteOp(anchors: DeleteAnchor[], choices: ImpactChoices): DeleteOp | null {
  if (!deleteChoicesComplete(anchors, choices)) return null;
  const op: DeleteOp = {kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}};
  for (const anchor of anchors) {
    const choice = choices[anchor.key] as ImpactChoice;
    if (anchor.kind === 'sound') op.sounds[anchor.soundId ?? anchor.key.slice('sound:'.length)] = choice;
    else op[anchor.kind] = choice;
  }
  return op;
}

/** Every preview in the dialog is validated by the real structure planner. */
export function previewStructure(script: any, index: number, op: StructureOp): StructurePreview {
  try {
    const next = planStructure(script, index, op as any);
    if (!next || !Array.isArray(next.lines)) {
      return {next: null, error: 'プレビューを計算できませんでした。'};
    }
    return {next, error: ''};
  } catch (e) {
    const message = e instanceof Error && e.message ? e.message : 'プレビューを検証できませんでした。';
    return {next: null, error: message};
  }
}

import {moveImpact} from '../../core/structurePlan.ts';
import {previewStructure} from './structureModel.ts';
import type {StructurePreview} from './structureModel.ts';

export type MoveOp = {kind: 'move'; to: number};
export type MovePosition = 'before' | 'after';
export interface MoveSelection {
  target: number;
  position: MovePosition;
}

export interface MovePreview {
  to: number;
  valid: boolean;
  error: string;
  impacts: string[];
  next: any | null;
}

const isObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Translate "before/after target line" (in the original list) into the final
 * zero-based index used by planStructure({kind:'move', to}). Removing the
 * source first shifts every later insertion slot left by one.
 */
export function moveFinalIndex(index: number, target: number, position: MovePosition): number {
  const slot = position === 'before' ? target : target + 1;
  return slot > index ? slot - 1 : slot;
}

/** Pick one canonical before/after representation for a final index. */
export function moveSelectionForFinal(index: number, to: number): MoveSelection {
  if (!Number.isInteger(index) || !Number.isInteger(to)) return {target: to, position: 'before'};
  if (to < index) return {target: to, position: 'before'};
  return {target: to, position: 'after'};
}

/** Default destination: one line down, or one line up when already last. */
export function defaultMoveFinal(index: number, count: number): number {
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 2) return index;
  if (index < count - 1) return index + 1;
  return Math.max(0, index - 1);
}

export function defaultMoveSelection(index: number, count: number): MoveSelection {
  return moveSelectionForFinal(index, defaultMoveFinal(index, count));
}

function snippet(text: string, max = 22): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

function speakerName(script: any, id: string): string {
  const name = script?.cast?.[id]?.name;
  return typeof name === 'string' && name.trim() ? name : id;
}

/** Destination lines for the "before/after" selector (the source stays selectable and previews as invalid). */
export function moveTargetOptions(script: any, index: number): Array<{value: number; label: string}> {
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  return lines.map((line, i) => {
    const speaker = isObject(line) && typeof line.speaker === 'string' ? line.speaker : '';
    const text = isObject(line) && typeof line.text === 'string' ? line.text : '';
    const current = i === index ? '（現在の行）' : '';
    return {
      value: i,
      label: `${i + 1}行目${current}：${speakerName(script, speaker)}「${snippet(text)}」`,
    };
  });
}

/** Validate a destination with the real planner and collect its human-readable impacts. */
export function movePreview(script: any, index: number, selection: MoveSelection): MovePreview {
  const count = Array.isArray(script?.lines) ? script.lines.length : 0;
  if (!Number.isInteger(index) || index < 0 || index >= count || !isObject(selection)) {
    return {to: Number.NaN, valid: false, error: '行番号が不正です。', impacts: [], next: null};
  }
  const target = selection.target;
  const position = selection.position;
  if (!Number.isInteger(target) || target < 0 || target >= count || (position !== 'before' && position !== 'after')) {
    return {to: Number.NaN, valid: false, error: '移動先が不正です。', impacts: [], next: null};
  }
  const to = moveFinalIndex(index, target, position);
  if (!Number.isInteger(to) || to < 0 || to >= count) {
    return {to, valid: false, error: '移動先が不正です。', impacts: [], next: null};
  }
  if (to === index) {
    return {
      to,
      valid: false,
      error: '現在と同じ位置のため移動できません。別の移動先を選んでください。',
      impacts: [],
      next: null,
    };
  }
  let preview: StructurePreview;
  try {
    preview = previewStructure(script, index, {kind: 'move', to} as any);
  } catch (e) {
    preview = {next: null, error: e instanceof Error && e.message ? e.message : '移動先を検証できませんでした。'};
  }
  let impacts: string[] = [];
  try {
    const list = moveImpact(script, index, to);
    impacts = Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string' && item.length > 0) : [];
  } catch (e) {
    const message = e instanceof Error && e.message ? e.message : '移動の影響を確認できませんでした。';
    if (!preview.error) return {to, valid: false, error: message, impacts: [], next: null};
  }
  if (!preview.next || preview.error) {
    return {to, valid: false, error: preview.error || '移動先を検証できませんでした。', impacts, next: null};
  }
  return {to, valid: true, error: '', impacts, next: preview.next};
}

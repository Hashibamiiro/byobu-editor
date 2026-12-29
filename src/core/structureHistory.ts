import { STRUCTURE_HISTORY_LIMIT, type StructureAudioRow, type StructureAudioSnapshot, type StructureChange } from './structureAudio.ts';
import type { StructureOp } from './structurePlan.ts';

/** Delete decision snapshot kept so redo can archive with the same effects/IDs. */
export type StructureDeleteOp = Extract<StructureOp, { kind: 'delete' }>;

export interface StructureCursorState {
  stageIndex: number | null;
  scriptIndex: number;
  takeLine: number | null;
  soundLine: number | null;
  soundPreview: { line: number; active: boolean; paused: boolean; continuous: boolean } | null;
}

export interface StructureHistoryEntry {
  workId: string;
  beforeScript: any;
  afterScript: any;
  beforeRows: StructureAudioRow[];
  afterRows: StructureAudioRow[];
  beforeLive: StructureAudioSnapshot;
  afterLive: StructureAudioSnapshot;
  beforeCursor: StructureCursorState;
  afterCursor: StructureCursorState;
  /** Durable trash entry created for a delete (undo consumes it, redo re-archives). */
  trashId?: string | null;
  /** Zero-based deleted line slot used when restoring the archive entry. */
  trashIndex?: number;
  /** Original delete decisions; redo passes them to archiveDeletedLine again. */
  trashOp?: StructureDeleteOp;
  /** Materials that the lines put in again would need. */
  sceneAssets?: string[];
}

export interface StructureHistoryPushResult {
  dropped: boolean;
}

/**
 * Session-only, bounded undo/redo history for structural script edits.
 * Entries keep removed takes/memos via in-memory snapshots; nothing is written
 * to the database beyond the current script/audio state.
 */
export class StructureHistory {
  private undoStack: StructureHistoryEntry[] = [];
  private redoStack: StructureHistoryEntry[] = [];
  private workId: string | null = null;
  readonly limit: number;

  constructor(limit: number = STRUCTURE_HISTORY_LIMIT) {
    this.limit = Math.max(1, Math.floor(limit));
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoSize(): number {
    return this.undoStack.length;
  }

  get redoSize(): number {
    return this.redoStack.length;
  }

  get currentWorkId(): string | null {
    return this.workId;
  }

  reset(workId: string | null = null): void {
    this.undoStack = [];
    this.redoStack = [];
    this.workId = workId;
  }

  push(entry: StructureHistoryEntry): StructureHistoryPushResult {
    if (this.workId !== entry.workId) {
      this.undoStack = [];
      this.redoStack = [];
      this.workId = entry.workId;
    }
    let dropped = false;
    this.undoStack.push(entry);
    while (this.undoStack.length > this.limit) {
      this.undoStack.shift();
      dropped = true;
    }
    this.redoStack = [];
    return { dropped };
  }

  peekUndo(): StructureHistoryEntry | null {
    return this.undoStack.length ? this.undoStack[this.undoStack.length - 1] : null;
  }

  peekRedo(): StructureHistoryEntry | null {
    return this.redoStack.length ? this.redoStack[this.redoStack.length - 1] : null;
  }

  commitUndo(): StructureHistoryEntry | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push(entry);
    return entry;
  }

  commitRedo(): StructureHistoryEntry | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push(entry);
    return entry;
  }
}

function sameLine(a: any, b: any): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const aId = typeof a.lineId === 'string' ? a.lineId : null;
  const bId = typeof b.lineId === 'string' ? b.lineId : null;
  if (aId !== null && bId === null) return false;
  if (aId !== null && bId !== null) return aId === bId;
  // Legacy lines have no ID until planStructure adds one. Its structural edits
  // may also move art/CG ranges, but speaker and text stay untouched.
  return a.speaker === b.speaker && a.text === b.text;
}

/**
 * Validate the planStructure result against the stored script and infer the
 * concrete line insertion position / deleted index used for audio remapping.
 * Rejects plans that changed anything other than a single inserted/deleted line.
 */
export function inferStructureChange(before: any, after: any, index: number, op: any): StructureChange {
  if (!op || typeof op !== 'object' || Array.isArray(op)) throw Error('構造変更の指定が不正です。');
  if (!before || !Array.isArray(before.lines) || !after || !Array.isArray(after.lines)) {
    throw Error('台本の形式が不正です。');
  }
  if (!Number.isInteger(index) || index < 0 || index >= before.lines.length) throw Error('行番号が不正です。');
  const oldCount = before.lines.length;
  const newCount = after.lines.length;
  if (op.kind === 'insert' || op.kind === 'scene') {
    if (typeof op.before !== 'boolean') throw Error('挿入位置の指定が不正です。');
    const count = op.kind === 'scene' ? op.rows.length : 1;
    if (newCount !== oldCount + count) throw Error('行の挿入結果を確認できませんでした。');
    const position = op.before ? index : index + 1;
    for (let i = 0; i < position; i += 1) {
      if (!sameLine(before.lines[i], after.lines[i])) throw Error('行の挿入結果を確認できませんでした。');
    }
    for (let i = position; i < oldCount; i += 1) {
      if (!sameLine(before.lines[i], after.lines[i + count])) throw Error('行の挿入結果を確認できませんでした。');
    }
    return { kind: 'insert', position, ...(count > 1 ? { count } : {}) };
  }
  if (op.kind === 'delete') {
    if (newCount !== oldCount - 1) throw Error('行の削除結果を確認できませんでした。');
    for (let i = 0; i < index; i += 1) {
      if (!sameLine(before.lines[i], after.lines[i])) throw Error('行の削除結果を確認できませんでした。');
    }
    for (let i = index; i < newCount; i += 1) {
      if (!sameLine(before.lines[i + 1], after.lines[i])) throw Error('行の削除結果を確認できませんでした。');
    }
    return { kind: 'delete', index };
  }
  if (op.kind === 'move') {
    if (!Number.isInteger(op.to) || op.to < 0 || op.to >= oldCount) throw Error('移動先の行番号が不正です。');
    if (newCount !== oldCount) throw Error('行の移動結果を確認できませんでした。');
    const order: number[] = [];
    for (let i = 0; i < oldCount; i += 1) {
      if (i !== index) order.push(i);
    }
    order.splice(op.to, 0, index);
    for (let i = 0; i < newCount; i += 1) {
      if (!sameLine(before.lines[order[i]], after.lines[i])) throw Error('行の移動結果を確認できませんでした。');
    }
    return { kind: 'move', index, to: op.to } as unknown as StructureChange;
  }
  if (op.kind === 'dramatize') {
    if (typeof op.source !== 'string') throw Error('分割元の本文が指定されていません。');
    if (!Array.isArray(op.parts) || op.parts.length < 2) {
      throw Error('行の分割結果を確認できませんでした。');
    }
    const parts = op.parts;
    const extra = parts.length - 1;
    if (newCount !== oldCount + extra) throw Error('行の分割結果を確認できませんでした。');
    const sourceLine = before.lines[index];
    if (!sourceLine || op.source !== sourceLine.text) {
      throw Error('分割元の本文が現在の行と一致しません。台本を読み込み直してください。');
    }
    if (sourceLine.infoOnly === true) {
      throw Error('情報のみの行は分割できません。先に情報のみを解除してください。');
    }
    for (const [partIndex, part] of parts.entries()) {
      if (!part || typeof part !== 'object' || Array.isArray(part)
        || typeof part.text !== 'string' || typeof part.speaker !== 'string'
        || (part.reading !== undefined && typeof part.reading !== 'string')) {
        throw Error('行の分割結果を確認できませんでした。');
      }
      const line = after.lines[index + partIndex];
      if (!line || typeof line !== 'object'
        || line.speaker !== part.speaker
        || line.text !== part.text
        || line.reading !== part.reading) {
        throw Error('行の分割結果を確認できませんでした。');
      }
    }
    if (parts.map((part: any) => part.text).join('') !== sourceLine.text) {
      throw Error('行の分割結果を確認できませんでした。');
    }
    const sameUnchangedLine = (a: any, b: any): boolean =>
      sameLine(a, b) && a?.speaker === b?.speaker && a?.text === b?.text
      && a?.reading === b?.reading && a?.infoOnly === b?.infoOnly;
    for (let i = 0; i < index; i += 1) {
      if (!sameUnchangedLine(before.lines[i], after.lines[i])) throw Error('行の分割結果を確認できませんでした。');
    }
    for (let i = index + 1; i < oldCount; i += 1) {
      if (!sameUnchangedLine(before.lines[i], after.lines[i + extra])) {
        throw Error('行の分割結果を確認できませんでした。');
      }
    }
    const ids = new Set<string>();
    for (let i = 0; i < newCount; i += 1) {
      const id = after.lines[i]?.lineId;
      if (id === undefined) continue;
      if (typeof id !== 'string' || !id.trim() || ids.has(id)) {
        throw Error('行の分割結果を確認できませんでした。');
      }
      ids.add(id);
    }
    if (typeof sourceLine.lineId === 'string' && after.lines[index].lineId !== sourceLine.lineId) {
      throw Error('行の分割結果を確認できませんでした。');
    }
    return { kind: 'dramatize', index, count: parts.length };
  }
  if (op.kind === 'dramaBatch') {
    if (!Array.isArray(op.rows) || op.rows.length === 0) {
      throw Error('一括分割する行が指定されていません。');
    }
    const entries: Array<{ index: number; parts: any[] }> = [];
    const seen = new Set<number>();
    for (const row of op.rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw Error('行の分割結果を確認できませんでした。');
      }
      if (!Number.isInteger(row.index) || row.index < 0 || row.index >= oldCount) {
        throw Error('一括分割する行の行番号が不正です。');
      }
      if (seen.has(row.index)) throw Error('一括分割する行が重複しています。');
      seen.add(row.index);
      if (typeof row.source !== 'string') throw Error('分割元の本文が指定されていません。');
      const sourceLine = before.lines[row.index];
      if (!sourceLine || row.source !== sourceLine.text) {
        throw Error('分割元の本文が現在の行と一致しません。台本を読み込み直してください。');
      }
      if (row.lineId !== undefined) {
        if (typeof row.lineId !== 'string' || !row.lineId.trim()) throw Error('分割元の行IDが不正です。');
        if (row.lineId !== sourceLine.lineId) {
          throw Error('分割元の行IDが現在の行と一致しません。台本を読み込み直してください。');
        }
      }
      if (sourceLine.infoOnly === true) {
        throw Error('情報のみの行は分割できません。先に情報のみを解除してください。');
      }
      if (!Array.isArray(row.parts) || row.parts.length < 1) {
        throw Error('分割後の行が指定されていません。');
      }
      for (const part of row.parts) {
        if (!part || typeof part !== 'object' || Array.isArray(part)
          || typeof part.text !== 'string' || typeof part.speaker !== 'string'
          || (part.reading !== undefined && typeof part.reading !== 'string')) {
          throw Error('行の分割結果を確認できませんでした。');
        }
      }
      if (row.parts.map((part: any) => part.text).join('') !== sourceLine.text) {
        throw Error('分割後の本文を合わせると元の本文と一致しません。');
      }
      entries.push({ index: row.index, parts: row.parts });
    }
    entries.sort((a, b) => a.index - b.index);
    const newLen: number[] = before.lines.map(() => 1);
    for (const entry of entries) newLen[entry.index] = entry.parts.length;
    let added = 0;
    for (const entry of entries) added += entry.parts.length - 1;
    if (newCount !== oldCount + added) throw Error('行の分割結果を確認できませんでした。');
    const newStart: number[] = new Array(oldCount);
    let cursor = 0;
    for (let i = 0; i < oldCount; i += 1) {
      newStart[i] = cursor;
      cursor += newLen[i];
    }
    const beforeIds = new Set<string>();
    for (const line of before.lines) {
      if (line && typeof line.lineId === 'string') beforeIds.add(line.lineId);
    }
    const entryByIndex = new Map(entries.map((entry) => [entry.index, entry]));
    const sameUnchangedLine = (a: any, b: any): boolean =>
      sameLine(a, b) && a?.speaker === b?.speaker && a?.text === b?.text
      && a?.reading === b?.reading && a?.infoOnly === b?.infoOnly;
    for (let i = 0; i < oldCount; i += 1) {
      const sourceLine = before.lines[i];
      const entry = entryByIndex.get(i);
      if (!entry) {
        const line = after.lines[newStart[i]];
        if (!line || !sameUnchangedLine(sourceLine, line)) {
          throw Error('行の分割結果を確認できませんでした。');
        }
        continue;
      }
      for (let p = 0; p < entry.parts.length; p += 1) {
        const part = entry.parts[p];
        const line = after.lines[newStart[i] + p];
        if (!line || typeof line !== 'object'
          || line.speaker !== part.speaker
          || line.text !== part.text
          || line.reading !== part.reading) {
          throw Error('行の分割結果を確認できませんでした。');
        }
        if (line.lineId !== undefined) {
          if (typeof line.lineId !== 'string' || !line.lineId.trim() || beforeIds.has(line.lineId)) {
            throw Error('行の分割結果を確認できませんでした。');
          }
        }
        if (typeof sourceLine.lineId === 'string'
          && (typeof line.lineId !== 'string' || !line.lineId.trim() || line.lineId === sourceLine.lineId)) {
          throw Error('行の分割結果を確認できませんでした。');
        }
      }
    }
    const ids = new Set<string>();
    for (let i = 0; i < newCount; i += 1) {
      const id = after.lines[i]?.lineId;
      if (id === undefined) continue;
      if (typeof id !== 'string' || !id.trim() || ids.has(id)) {
        throw Error('行の分割結果を確認できませんでした。');
      }
      ids.add(id);
    }
    return {
      kind: 'dramaBatch',
      rows: entries.map((entry) => ({ index: entry.index, count: entry.parts.length })),
    };
  }
  throw Error('構造変更の指定が不正です。');
}

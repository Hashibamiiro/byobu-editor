/**
 * Three-way merge for world manifests and engine manifests.
 *
 * The world editor keeps the manifest it loaded when editing started (base) and
 * the manifest the user is currently editing (draft). Before saving, the store
 * reads the latest saved record in a write transaction and merges only the
 * changes made in this editor over the latest data. Unchanged items/fields are
 * taken from the latest record so a stale tab can never overwrite another tab.
 *
 * Conflicts (both sides changed the same field/item to different values, or two
 * boards end up claiming the same I/M shortcut) stop the save entirely.
 */
import {
  sanitizeByobuEngineManifest,
  sanitizeWorldManifest,
  type ByobuEngineManifest,
  type ByobuWorldManifest,
} from './interactiveBoard.ts';
import { MAX_SCENE_AXES, MAX_SCENE_OPTIONS, MAX_WORLD_SCENES, SCENE_VOICE_LABELS } from './worldScene.ts';

export type WorldMergeConflictKind = 'field' | 'item' | 'hotkey' | 'engine';
export type WorldMergeConflictReason = 'field' | 'item' | 'limit' | 'hotkey' | 'engine';

export type WorldMergeConflict = {
  kind: WorldMergeConflictKind;
  path: string;
  message: string;
  /** Optional structured cause so the UI can localize each line. */
  reason?: WorldMergeConflictReason;
  hotkey?: string;
  boardIds?: string[];
  boardLabels?: string[];
};

export type WorldMergeResult =
  | { ok: true; manifest: ByobuWorldManifest; mergedLatest: boolean }
  | { ok: false; conflicts: WorldMergeConflict[] };

export type EngineMergeResult =
  | { ok: true; engine: ByobuEngineManifest | null; mergedLatest: boolean }
  | { ok: false; conflicts: WorldMergeConflict[] };

export const WORLD_MERGE_CONFLICT_NOTICE = '他のタブと競合したため保存を停止しました。';
export const WORLD_MERGE_APPLIED_NOTICE = '他のタブの変更を引き継いで保存しました。';
export const ENGINE_MERGE_CONFLICT_MESSAGE = 'エンジン（Lua）が他のタブで別の内容に変更されています。';

export const COLLECTION_LABELS: Record<string, string> = {
  boards: 'ボード',
  axes: 'カスタム軸',
  statusItems: 'ステータス項目',
  buttons: '汎用ボタン',
  rosterNotes: '人物名簿',
  pins: 'ピン',
  cards: 'カード',
  options: '選択肢',
  scenes: '場面',
};

export const FIELD_LABELS: Record<string, string> = {
  label: '名前',
  kind: '種別',
  defaultLayout: '既定の表示形式',
  mapZoom: '表示倍率',
  hotkey: 'キーボード割当',
  backgroundImage: '背景画像',
  pins: 'ピン',
  cards: 'カード',
  timeOptions: '時刻候補',
  actionOptions: '行動候補',
  targetOptions: '対象候補',
  actionTemplate: '行動テンプレート',
  title: 'タイトル',
  subtitle: 'サブタイトル',
  description: '説明',
  image: '画像',
  badge: 'バッジ',
  tags: 'タグ',
  actionLabel: '実行ボタン名',
  actionText: '行動文',
  locked: 'ロック',
  lockReason: 'ロック理由',
  visibleWhen: '表示条件',
  lockedWhen: 'ロック条件',
  disabledWhen: '無効条件',
  group: 'グループ',
  dock: '表示位置',
  reveal: '表示タイミング',
  surfaces: '表示場所',
  applyMode: '適用方法',
  target: '対象',
  options: '選択肢',
  x: 'X位置',
  y: 'Y位置',
  previewImage: 'プレビュー画像',
  stageBackdrop: '確定時の舞台背景',
  schedule: 'スケジュール',
  value: '表示値',
  max: '最大値',
  role: '肩書き',
  profile: 'プロフィール',
  version: 'バージョン',
  axes: 'カスタム軸',
  boards: 'ボード',
  statusItems: 'ステータス項目',
  buttons: '汎用ボタン',
  rosterNotes: '人物名簿',
  scenes: '場面',
  actor: '人物',
  exitLabel: '終わるボタンの名前',
  report: '勝負のたびに送る文',
  voices: '声',
  ...SCENE_VOICE_LABELS,
  text: '読み上げ文（TTS）',
  audio: '音声素材',
  summary: 'チャットに残す文',
  backdrop: '背景',
  expression: '表情',
  outfit: '衣装',
  steps: '流れ',
  stays: '先の選択を残すか',
  needs: '先に済ませるもの',
  picture: '絵',
  act: '選択の種類',
  after: '先に選ぶもの',
  tell: 'チャットへ送る文',
  beats: '勝てる相手の手',
  versus: '勝負',
};

/** Human-readable Japanese path for conflict details. */
export function describeMergePath(path: string): string {
  if (!path) return '世界設定';
  if (path === 'engine') return 'エンジン（Lua）';
  const segs = path.split('/');
  if (segs[0] === 'hotkeys') return `ショートカット ${segs[1] ?? ''}`.trim();
  let desc = '';
  let i = 0;
  while (i < segs.length) {
    const key = segs[i];
    if (COLLECTION_LABELS[key] && i + 1 < segs.length) {
      desc += `${desc ? 'の' : ''}${COLLECTION_LABELS[key]}「${segs[i + 1]}」`;
      i += 2;
      if (i < segs.length - 1 && COLLECTION_LABELS[segs[i]]) continue;
      continue;
    }
    desc += `${desc ? 'の' : ''}${Object.hasOwn(FIELD_LABELS, key) ? FIELD_LABELS[key] : key}`;
    i += 1;
  }
  return desc || path;
}

function fieldConflict(path: string): WorldMergeConflict {
  return {
    kind: 'field',
    reason: 'field',
    path,
    message: `${describeMergePath(path)}が他のタブで別の内容に変更されています。`,
  };
}

function itemConflict(path: string): WorldMergeConflict {
  return {
    kind: 'item',
    reason: 'item',
    path,
    message: `${describeMergePath(path)}が他のタブで変更または削除されています。`,
  };
}

/** One message per unique conflict so the UI can translate/render each line. */
export function listWorldMergeConflictMessages(conflicts: ReadonlyArray<WorldMergeConflict>): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const conflict of conflicts) {
    if (seen.has(conflict.message)) continue;
    seen.add(conflict.message);
    lines.push(conflict.message);
  }
  return lines;
}

export function formatWorldMergeConflicts(conflicts: ReadonlyArray<WorldMergeConflict>): string {
  return listWorldMergeConflictMessages(conflicts).join(' ');
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(aObj), ...Object.keys(bObj)]);
  for (const key of keys) {
    if (!deepEqual(aObj[key], bObj[key])) return false;
  }
  return true;
}

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as unknown as T;
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = cloneValue(item);
    }
    return out as T;
  }
  return value;
}

/**
 * Lists the paths that sanitizeWorldManifest would silently drop from a merged
 * manifest (over-cap collections or map entries), so the save can stop before
 * the other tab's already saved items disappear.
 */
function collectDroppedPaths(
  merged: unknown,
  final: unknown,
  path = '',
  out: string[] = [],
): string[] {
  if (Array.isArray(merged)) {
    const finalArr = Array.isArray(final) ? final : [];
    const finalById = new Map<string, unknown>();
    let keyedItems = false;
    for (const item of merged) {
      if (isPlainObject(item) && typeof item.id === 'string' && item.id) {
        keyedItems = true;
        break;
      }
    }
    if (keyedItems) {
      for (const item of finalArr) {
        if (isPlainObject(item) && typeof item.id === 'string') finalById.set(item.id, item);
      }
      for (const item of merged) {
        if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) continue;
        const itemPath = path ? `${path}/${item.id}` : item.id;
        if (!finalById.has(item.id)) out.push(itemPath);
        else collectDroppedPaths(item, finalById.get(item.id), itemPath, out);
      }
      return out;
    }
    if (merged.length > finalArr.length) {
      if (path) out.push(path);
      return out;
    }
    for (let i = 0; i < merged.length; i += 1) {
      if (!deepEqual(merged[i], finalArr[i])) {
        collectDroppedPaths(merged[i], finalArr[i], path, out);
      }
    }
    return out;
  }
  if (isPlainObject(merged)) {
    const finalObj = isPlainObject(final) ? final : {};
    for (const [key, value] of Object.entries(merged)) {
      const childPath = path ? `${path}/${key}` : key;
      if (!Object.hasOwn(finalObj, key)) out.push(childPath);
      else collectDroppedPaths(value, finalObj[key], childPath, out);
    }
    return out;
  }
  if (!deepEqual(merged, final) && path) out.push(path);
  return out;
}

const LIMIT_SAVE_BLOCKED_MESSAGE = 'が件数の上限を超えるため保存できません。';
const LIMIT_FALLBACK_MESSAGE =
  '統合すると世界設定の上限や整合性条件を満たせないため保存を停止しました。';

function isKeyedArrayList(arrays: ReadonlyArray<unknown>): boolean {
  let sawItem = false;
  for (const value of arrays) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      if (item === undefined) continue;
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) return false;
      sawItem = true;
    }
  }
  return sawItem;
}

type MergeRole = 'scene' | 'voices' | 'cue' | 'board' | 'actionList' | 'action' | 'backdrop';
function childRole(role: MergeRole | undefined, key: string): MergeRole | undefined {
  if (role === 'scene' && key === 'voices') return 'voices';
  if (role === 'voices' && Object.hasOwn(SCENE_VOICE_LABELS, key)) return 'cue';
  if (role === 'board' && (key === 'pins' || key === 'cards')) return 'actionList';
  if (role === 'action' && key === 'stageBackdrop') return 'backdrop';
  return undefined;
}

function mergeKeyedArrays(
  baseArr: ReadonlyArray<Record<string, unknown>>,
  latestArr: ReadonlyArray<Record<string, unknown>>,
  draftArr: ReadonlyArray<Record<string, unknown>>,
  path: string,
  conflicts: WorldMergeConflict[],
  itemRole?: MergeRole,
): Record<string, unknown>[] {
  const toMap = (arr: ReadonlyArray<Record<string, unknown>>) => {
    const map = new Map<string, Record<string, unknown>>();
    for (const item of arr) {
      const id = item.id;
      if (typeof id === 'string' && id && !map.has(id)) map.set(id, item);
    }
    return map;
  };
  const baseMap = toMap(baseArr);
  const latestMap = toMap(latestArr);
  const draftMap = toMap(draftArr);

  // Keep base order, then draft additions, then latest additions. Deletions and
  // reorders are handled per id; B's newly added 3rd board is appended.
  const order: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    order.push(id);
  };
  for (const item of baseArr) if (typeof item.id === 'string') add(item.id);
  for (const item of draftArr) if (typeof item.id === 'string') add(item.id);
  for (const item of latestArr) if (typeof item.id === 'string') add(item.id);

  const result: Record<string, unknown>[] = [];
  for (const id of order) {
    const b = baseMap.get(id);
    const l = latestMap.get(id);
    const d = draftMap.get(id);
    const itemPath = `${path}/${id}`;
    if (b === undefined) {
      if (l === undefined) {
        if (d !== undefined) result.push(cloneValue(d));
      } else if (d === undefined) {
        result.push(cloneValue(l));
      } else if (deepEqual(d, l)) {
        result.push(cloneValue(d));
      } else {
        conflicts.push(itemConflict(itemPath));
      }
      continue;
    }
    if (deepEqual(d, b)) {
      if (l !== undefined) result.push(cloneValue(l));
      continue;
    }
    if (deepEqual(l, b)) {
      if (d !== undefined) result.push(cloneValue(d));
      continue;
    }
    if (deepEqual(d, l)) {
      if (d !== undefined) result.push(cloneValue(d));
      continue;
    }
    if (l === undefined || d === undefined) {
      conflicts.push(itemConflict(itemPath));
      continue;
    }
    const merged = mergeThreeWay(b, l, d, itemPath, conflicts, itemRole);
    if (isPlainObject(merged)) result.push(merged);
  }
  return result;
}

function mergeThreeWay(
  base: unknown,
  latest: unknown,
  draft: unknown,
  path: string,
  conflicts: WorldMergeConflict[],
  role?: MergeRole,
): unknown {
  if (deepEqual(draft, base)) return cloneValue(latest);
  if (deepEqual(latest, base)) return cloneValue(draft);
  if (deepEqual(draft, latest)) return cloneValue(draft);

  if (
    Array.isArray(latest) &&
    Array.isArray(draft) &&
    (base === undefined || Array.isArray(base))
  ) {
    const baseArr = (base ?? []) as unknown[];
    if (deepEqual(draft, baseArr)) return cloneValue(latest);
    if (deepEqual(latest, baseArr)) return cloneValue(draft);
    if (deepEqual(draft, latest)) return cloneValue(draft);
    if (isKeyedArrayList([baseArr, latest, draft])) {
      return mergeKeyedArrays(
        baseArr as Record<string, unknown>[],
        latest as Record<string, unknown>[],
        draft as Record<string, unknown>[],
        path,
        conflicts,
        path === 'scenes' ? 'scene' : path === 'boards' ? 'board' : role === 'actionList' ? 'action' : undefined,
      );
    }
    conflicts.push(fieldConflict(path));
    return cloneValue(latest);
  }

  // One backdrop instruction is a single value: mixing the image of one tab with
  // the operation of another would create something neither author chose.
  if (role !== 'backdrop' && isPlainObject(base) && isPlainObject(latest) && isPlainObject(draft)) {
    const out: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(base), ...Object.keys(latest), ...Object.keys(draft)]);
    // So is a sound together with the part of it that is played.
    if (role === 'cue') {
      const [b, l, d] = [base, latest, draft].map(({ audio, startMs, endMs }) => ({ audio, startMs, endMs }));
      if (!deepEqual(b, l) && !deepEqual(b, d) && !deepEqual(l, d)) conflicts.push(fieldConflict(`${path}/audio`));
      for (const [key, value] of Object.entries(deepEqual(b, d) ? l : d)) {
        keys.delete(key);
        if (value !== undefined) out[key] = value;
      }
    }
    for (const key of keys) {
      const merged = mergeThreeWay(
        base[key],
        latest[key],
        draft[key],
        path ? `${path}/${key}` : key,
        conflicts,
        childRole(role, key),
      );
      if (merged !== undefined) out[key] = merged;
    }
    return out;
  }

  conflicts.push(fieldConflict(path));
  return cloneValue(latest);
}

function collectHotkeyConflicts(manifest: ByobuWorldManifest, conflicts: WorldMergeConflict[]): void {
  const byKey = new Map<string, string[]>();
  const labels = new Map<string, string>();
  for (const board of manifest.boards) {
    labels.set(board.id, board.label);
    if (!board.hotkey) continue;
    const list = byKey.get(board.hotkey) ?? [];
    list.push(board.id);
    byKey.set(board.hotkey, list);
  }
  for (const [key, boardIds] of byKey) {
    if (boardIds.length <= 1) continue;
    const names = boardIds.map((id) => `「${labels.get(id) ?? id}」`).join('、');
    conflicts.push({
      kind: 'hotkey',
      reason: 'hotkey',
      path: `hotkeys/${key}`,
      hotkey: key,
      boardIds: [...boardIds],
      boardLabels: boardIds.map((id) => labels.get(id) ?? id),
      message: `ショートカット ${key} が複数のボード（${names}）に割り当てられています。`,
    });
  }
}

/**
 * Merge `draft` (this editor) over `latest` (fresh DB value) using `base`
 * (the manifest loaded when editing began). Returns `{ok:false}` with conflict
 * details when both tabs changed the same field/item differently, or when the
 * merged manifest would assign the same I/M shortcut to more than one board.
 */
export function mergeWorldManifests(
  base: unknown,
  latest: unknown,
  draft: unknown,
): WorldMergeResult {
  // Legacy works may store more than 64 memos. Compare all of them by id here;
  // the limit applies to the merged result below, never to one input.
  const uncapped = { rosterLimit: Number.POSITIVE_INFINITY, preserveRosterText: true };
  const baseClean = sanitizeWorldManifest(base, uncapped);
  const latestClean = sanitizeWorldManifest(latest, uncapped);
  const draftClean = sanitizeWorldManifest(draft, uncapped);
  // No scenes at all is an empty list, so that removing the last one is a change like others.
  const sides = [baseClean, latestClean, draftClean];
  if (sides.some((m) => m.scenes)) for (const m of sides) m.scenes ??= [];
  // Nor does a work without a world differ from one without buttons.
  for (const m of sides) m.buttons ??= [];
  const conflicts: WorldMergeConflict[] = [];
  const mergedRaw = mergeThreeWay(baseClean, latestClean, draftClean, '', conflicts) as ByobuWorldManifest;
  if (mergedRaw?.scenes && !mergedRaw.scenes.length) delete mergedRaw.scenes;
  if (!draftClean.scenes?.length) delete draftClean.scenes;
  for (const m of [mergedRaw, draftClean]) if (m?.buttons && !m.buttons.length) delete m.buttons;
  // Two tabs may not exceed together what the editor allows; what was already there stays.
  const limit = (path: string, limitOf: number, list: ReadonlyArray<{ id: string }> = [], ...before: Array<ReadonlyArray<unknown> | undefined>) => {
    for (const { id } of list.slice(Math.max(limitOf, ...before.map((l) => l?.length ?? 0)))) {
      const at = `${path}/${id}`;
      conflicts.push({ kind: 'item', reason: 'limit', path: at, message: `${describeMergePath(at)}${LIMIT_SAVE_BLOCKED_MESSAGE}` });
    }
  };
  const saved = [baseClean, latestClean];
  limit('scenes', MAX_WORLD_SCENES, mergedRaw?.scenes, ...saved.map((m) => m.scenes));
  for (const scene of mergedRaw?.scenes ?? []) {
    const own = saved.map((m) => m.scenes?.find((s) => s.id === scene.id));
    limit(`scenes/${scene.id}/axes`, MAX_SCENE_AXES, scene.axes, ...own.map((s) => s?.axes));
    for (const axis of scene.axes) {
      limit(`scenes/${scene.id}/axes/${axis.id}/options`, MAX_SCENE_OPTIONS, axis.options, ...own.map((s) => s?.axes.find((a) => a.id === axis.id)?.options));
    }
  }
  const merged = mergedRaw && typeof mergedRaw === 'object'
    ? mergedRaw
    : sanitizeWorldManifest(null);
  collectHotkeyConflicts(merged, conflicts);
  if (conflicts.length > 0) return { ok: false, conflicts };
  const finalManifest = sanitizeWorldManifest(merged, { preserveRosterText: true });
  // A merge may exceed a collection limit even when each tab is valid alone.
  // Stop the save rather than let sanitizeWorldManifest silently drop an item
  // (for example the board the other tab saved first).
  if (!deepEqual(merged, finalManifest)) {
    const dropped = [...new Set(collectDroppedPaths(merged, finalManifest))];
    const paths = dropped.length > 0 ? dropped : [''];
    return {
      ok: false,
      conflicts: paths.map((path) => ({
        kind: 'item' as const,
        reason: 'limit' as const,
        path,
        message: path
          ? `${describeMergePath(path)}${LIMIT_SAVE_BLOCKED_MESSAGE}`
          : LIMIT_FALLBACK_MESSAGE,
      })),
    };
  }
  return {
    ok: true,
    manifest: finalManifest,
    mergedLatest: !deepEqual(finalManifest, draftClean),
  };
}

/**
 * Three-way merge for the single engine manifest field. An editor that did not
 * touch Lua adopts the latest engine; both tabs changing Lua differently stops
 * the save with an engine conflict.
 */
export function mergeEngineManifests(
  base: unknown,
  latest: unknown,
  draft: unknown,
): EngineMergeResult {
  const baseClean = base ? sanitizeByobuEngineManifest(base) : null;
  const latestClean = latest ? sanitizeByobuEngineManifest(latest) : null;
  const draftClean = draft ? sanitizeByobuEngineManifest(draft) : null;
  if (deepEqual(draftClean, baseClean)) {
    return {
      ok: true,
      engine: cloneValue(latestClean),
      mergedLatest: !deepEqual(latestClean, draftClean),
    };
  }
  if (deepEqual(latestClean, baseClean)) {
    return { ok: true, engine: cloneValue(draftClean), mergedLatest: false };
  }
  if (deepEqual(draftClean, latestClean)) {
    return { ok: true, engine: cloneValue(draftClean), mergedLatest: false };
  }
  return {
    ok: false,
    conflicts: [
      {
        kind: 'engine',
        reason: 'engine',
        path: 'engine',
        message: ENGINE_MERGE_CONFLICT_MESSAGE,
      },
    ],
  };
}

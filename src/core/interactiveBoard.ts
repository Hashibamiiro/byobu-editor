/**
 * Generic Interactive Stage & Board Model (Phase 4.0a).
 *
 * - Stores work-defined interactive world elements (axes, pin/map boards,
 *   mini status strip items, and roster notes) inside `card.data.extensions.byobuWorld`.
 * - Fully neutral vocabulary in the core engine; works define their own labels,
 *   options, pins, and actions freely (compatible with both scratch-built works
 *   and adapted existing `.charx` / FUF works).
 * - Direct-send consent for board/axis actions is strictly device-local
 *   (`byobu:board-autosend:v1`, default OFF = insert as draft into ChatComposer)
 *   and is NEVER exported into `.charx` or `.byobu`.
 */
import { wearKey, wearValue, wornIn } from './appearance.ts';
import { cleanMotionNow, type MotionNow } from './motionNow.ts';
import {
  sanitizeBackdropCue,
  sanitizeSessionBackdrop,
  type BackdropCue,
  type SessionBackdropEvent,
} from './backdrop.ts';

import { SCENE_VOICES, SCENE_VOICE_LABELS, sanitizeWorldScenes, type WorldScene } from './worldScene.ts';

export const BOARD_AUTOSEND_STORAGE_KEY = 'byobu:board-autosend:v1';

export type WorldAxisTarget = 'stage' | 'character' | 'focus';
export type WorldAxisApplyMode = 'immediate' | 'confirm';
export type WorldAxisDock = 'bottom' | 'left' | 'right';
export type WorldAxisReveal = 'always' | 'hover';
export type WorldAxisSurface = 'stage' | 'cutin' | 'solo' | 'boards' | `board:${string}`;
export type WorldBoardKind = 'pin' | 'cards';
export type WorldBoardCardLayout = 'grid' | 'list';
export const WORLD_BOARD_HOTKEYS = ['I', 'M'] as const;
export type WorldBoardHotkey = (typeof WORLD_BOARD_HOTKEYS)[number];

/** Normalize a user/import supplied board shortcut to the supported I/M keys. */
export function normalizeBoardHotkey(raw: unknown): WorldBoardHotkey | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toUpperCase();
  return key === 'I' || key === 'M' ? key : null;
}

/**
 * Declarative, eval-free visibility/lock condition for pins, cards, axes, options, and buttons.
 * All specified fields are combined with logical AND. Supports `all` (AND list), `not` (negation),
 * and `flagValue: false` for checking unset/false flags.
 */
export type WorldCondition = {
  axis?: string;
  equals?: string;
  notEquals?: string;
  location?: string;
  statusId?: string;
  min?: number;
  max?: number;
  flag?: string;
  flagValue?: boolean;
  all?: WorldCondition[];
  not?: WorldCondition;
};

export type WorldAxisOption = {
  id: string;
  label: string;
  image?: string;
  actionText?: string;
  locked?: boolean;
  lockedWhen?: WorldCondition;
  disabledWhen?: WorldCondition;
  lockReason?: string;
  group?: 'normal' | 'bonus';
  visibleWhen?: WorldCondition;
};

export type WorldAxis = {
  id: string;
  label: string;
  target: WorldAxisTarget;
  applyMode: WorldAxisApplyMode;
  surfaces?: WorldAxisSurface[];
  dock?: WorldAxisDock;
  reveal?: WorldAxisReveal;
  visibleWhen?: WorldCondition;
  options: WorldAxisOption[];
};

export type WorldButton = {
  id: string;
  label: string;
  title?: string;
  dock?: WorldAxisDock;
  surfaces?: WorldAxisSurface[];
  visibleWhen?: WorldCondition;
  disabled?: boolean;
  disabledWhen?: WorldCondition;
  disabledReason?: string;
  actionText?: string;
  clearPending?: boolean;
};

export type WorldManualEvent = {
  atMessageId: string | null;
  axes: Record<string, string>;
  createdAt?: number;
};

export const MAX_BYOBU_ENGINE_LUA_BYTES = 512 * 1024; // 512KB limit for extensions.byobuEngine.lua

export type ByobuEngineManifest = {
  api: 1;
  lua: string;
  assets?: string[];
};

export type WorldPinScheduleSlot = {
  period: string;
  text: string;
};

export type WorldMapPin = {
  id: string;
  label: string;
  subtitle?: string;
  description?: string;
  previewImage?: string;
  /** Stage backdrop applied when this place is confirmed (never on preview). */
  stageBackdrop?: BackdropCue;
  x: number; // 0..100 (%)
  y: number; // 0..100 (%)
  schedule?: WorldPinScheduleSlot[];
  visibleWhen?: WorldCondition;
};

export type WorldBoardCard = {
  id: string;
  title: string;
  subtitle?: string;
  description?: string;
  image?: string;
  badge?: string;
  tags?: string[];
  actionLabel?: string;
  actionText?: string;
  locked?: boolean;
  lockReason?: string;
  /** Stage backdrop applied when this card's action is confirmed. */
  stageBackdrop?: BackdropCue;
  visibleWhen?: WorldCondition;
};

export type WorldPinBoard = {
  id: string;
  label: string;
  kind?: WorldBoardKind;
  defaultLayout?: WorldBoardCardLayout;
  mapZoom?: number;
  /** Optional per-work keyboard shortcut (I or M). Omitted when unassigned. */
  hotkey?: WorldBoardHotkey;
  backgroundImage: string;
  pins: WorldMapPin[];
  cards?: WorldBoardCard[];
  timeOptions?: string[];
  actionOptions?: string[];
  targetOptions?: string[];
  actionTemplate?: string;
};

export type WorldStatusItem = {
  id: string;
  label: string;
  value: string;
  kind?: 'text' | 'gauge';
  max?: number;
};

export type WorldRosterNote = {
  role?: string;
  profile?: string;
  tags?: string[];
};

export type ByobuWorldManifest = {
  version: 2;
  axes: WorldAxis[];
  boards: WorldPinBoard[];
  statusItems: WorldStatusItem[];
  buttons?: WorldButton[];
  /** Scenes entered from a character's picture; see worldScene.ts. */
  scenes?: WorldScene[];
  rosterNotes?: Record<string, WorldRosterNote>;
};

export function emptyWorldManifest(): ByobuWorldManifest {
  return {
    version: 2,
    axes: [],
    boards: [],
    statusItems: [],
    buttons: [],
    rosterNotes: {},
  };
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function safeKey(v: unknown, fallback: string, maxLen = 80): string {
  const s = typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
  if (!s || FORBIDDEN_KEYS.has(s)) return fallback;
  return s;
}

function clampStr(v: unknown, maxLen: number): string {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

export const MAX_WORLD_ROSTER_NOTES = 64;

/**
 * Roster memo keys are actor ids and are only ever read as own properties, so a
 * legacy actor called `constructor` keeps its memo. `__proto__` stays forbidden.
 */
const isRosterKey = (key: string): boolean => !!key && key !== '__proto__';

/** True when a roster memo has no role, profile, or tag after trimming. */
export function isRosterNoteEmpty(note: WorldRosterNote | null | undefined): boolean {
  if (!note || typeof note !== 'object') return true;
  const role = typeof note.role === 'string' ? note.role.trim() : '';
  const profile = typeof note.profile === 'string' ? note.profile.trim() : '';
  const tags = Array.isArray(note.tags)
    ? note.tags.filter((tag) => typeof tag === 'string' && tag.trim().length > 0)
    : [];
  return !role && !profile && tags.length === 0;
}

function sanitizeRosterNote(raw: unknown, preserveText = false): WorldRosterNote | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const val = raw as Record<string, unknown>;
  const tags: string[] = [];
  if (Array.isArray(val.tags)) {
    for (let t = 0; t < val.tags.length && (preserveText || tags.length < 12); t += 1) {
      const tag = clampStr(val.tags[t], preserveText ? Infinity : 60);
      if (tag) tags.push(tag);
    }
  }
  const role = clampStr(val.role, preserveText ? Infinity : 160);
  const profile = clampStr(val.profile, preserveText ? Infinity : 1000);
  if (!role && !profile && tags.length === 0) return null;
  return {
    ...(role ? { role } : {}),
    ...(profile ? { profile } : {}),
    ...(tags.length ? { tags } : {}),
  };
}

/** Counts non-empty roster memos keyed by a valid actor id. */
export function countRosterNotes(
  notes: Record<string, WorldRosterNote> | null | undefined,
): number {
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return 0;
  let count = 0;
  for (const [rawKey, note] of Object.entries(notes)) {
    const key = rawKey.trim();
    if (!isRosterKey(key) || isRosterNoteEmpty(note)) continue;
    count += 1;
  }
  return count;
}

/**
 * Keeps only non-empty memos keyed by actors that exist in the current cast.
 * Orphan memos (removed cast) and emptied memos are excluded from the editor
 * draft/base so the store's save path can archive orphans instead of them
 * travelling inside byobuWorld.
 */
export function filterRosterNotesForCast(
  notes: Record<string, WorldRosterNote> | null | undefined,
  castIds: Iterable<string>,
): Record<string, WorldRosterNote> {
  const allowed = new Set<string>();
  for (const rawId of castIds) {
    if (typeof rawId !== 'string') continue;
    const id = rawId.trim().slice(0, 80);
    if (isRosterKey(id)) allowed.add(id);
  }
  const out: Record<string, WorldRosterNote> = {};
  if (!notes || typeof notes !== 'object' || Array.isArray(notes)) return out;
  for (const [rawKey, rawNote] of Object.entries(notes)) {
    const key = rawKey.trim().slice(0, 80);
    if (!isRosterKey(key) || !allowed.has(key)) continue;
    // This is editable source; never replace legacy text with its display excerpt.
    const note = sanitizeRosterNote(rawNote, true);
    // `" a "` may exist next to `"a"`; saving keeps the exact id, so show that one.
    if (note && (rawKey === key || !Object.hasOwn(out, key))) out[key] = note;
  }
  return out;
}

export function filterWorldRosterNotesForCast(
  manifest: ByobuWorldManifest,
  castIds: Iterable<string>,
): ByobuWorldManifest {
  return { ...manifest, rosterNotes: filterRosterNotesForCast(manifest.rosterNotes, castIds) };
}

function clampPct(v: unknown, fallback = 50): number {
  if (v === null || v === undefined || typeof v === 'boolean' || typeof v === 'object') return fallback;
  if (typeof v === 'string' && !v.trim()) return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n * 10) / 10));
}

export function sanitizeWorldCondition(raw: unknown, depth = 0): WorldCondition | undefined {
  if (depth > 8 || !raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const c = raw as Record<string, any>;
  const out: WorldCondition = {};
  const axis = safeKey(c.axis, '', 80);
  if (axis) {
    out.axis = axis;
    const equals = clampStr(c.equals, 80);
    if (equals) out.equals = equals;
    const notEquals = clampStr(c.notEquals, 80);
    if (notEquals) out.notEquals = notEquals;
  }
  const location = safeKey(c.location, '', 80);
  if (location) out.location = location;
  const statusId = safeKey(c.statusId, '', 80);
  if (statusId) {
    out.statusId = statusId;
    if (typeof c.min === 'number' && Number.isFinite(c.min)) out.min = c.min;
    if (typeof c.max === 'number' && Number.isFinite(c.max)) out.max = c.max;
  }
  const flag = safeKey(c.flag, '', 80);
  if (flag) {
    out.flag = flag;
    if (typeof c.flagValue === 'boolean') out.flagValue = c.flagValue;
  }
  if (Array.isArray(c.all)) {
    const subs = c.all
      .slice(0, 16)
      .map((item) => sanitizeWorldCondition(item, depth + 1))
      .filter((x): x is WorldCondition => !!x);
    if (subs.length > 0) out.all = subs;
  }
  if (c.not && typeof c.not === 'object') {
    const sub = sanitizeWorldCondition(c.not, depth + 1);
    if (sub) out.not = sub;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export type WorldEvalState = {
  axes: Record<string, string>;
  location: string | null;
  flags: Record<string, boolean>;
  statusValues: Record<string, string>;
};

export function evalWorldCondition(
  cond: WorldCondition | undefined,
  state: WorldEvalState,
  depth = 0,
): boolean {
  if (!cond) return true;
  if (depth > 8) return false;
  if ((cond.equals !== undefined || cond.notEquals !== undefined) && !cond.axis) return false;
  if ((cond.min !== undefined || cond.max !== undefined) && !cond.statusId) return false;
  if (cond.axis) {
    const cur = Object.hasOwn(state.axes, cond.axis) ? state.axes[cond.axis] : '';
    if (cond.equals !== undefined && cur !== cond.equals) return false;
    if (cond.notEquals !== undefined && cur === cond.notEquals) return false;
  }
  if (cond.location && state.location !== cond.location) return false;
  if (cond.flag) {
    const expected = cond.flagValue ?? true;
    const actual = Object.hasOwn(state.flags, cond.flag) ? state.flags[cond.flag] === true : false;
    if (actual !== expected) return false;
  }
  if (cond.statusId && (cond.min !== undefined || cond.max !== undefined)) {
    const rawVal = Object.hasOwn(state.statusValues, cond.statusId) ? state.statusValues[cond.statusId] : undefined;
    if (typeof rawVal !== 'string' || rawVal.trim() === '') return false;
    const num = Number(rawVal);
    if (!Number.isFinite(num)) return false;
    if (cond.min !== undefined && num < cond.min) return false;
    if (cond.max !== undefined && num > cond.max) return false;
  }
  if (Array.isArray(cond.all)) {
    for (const sub of cond.all) {
      if (!evalWorldCondition(sub, state, depth + 1)) return false;
    }
  }
  if (cond.not) {
    if (evalWorldCondition(cond.not, state, depth + 1)) return false;
  }
  return true;
}

export function isOptionLocked(opt: WorldAxisOption, state: WorldEvalState): boolean {
  if (opt.locked) return true;
  if (opt.lockedWhen && evalWorldCondition(opt.lockedWhen, state)) return true;
  if (opt.disabledWhen && evalWorldCondition(opt.disabledWhen, state)) return true;
  return false;
}

export function sanitizeWorldManifest(
  raw: unknown,
  options?: { rosterLimit?: number; preserveRosterText?: boolean },
): ByobuWorldManifest {
  const rosterLimit = options?.rosterLimit ?? MAX_WORLD_ROSTER_NOTES;
  if (!raw || typeof raw !== 'object') return emptyWorldManifest();
  const obj = raw as Record<string, any>;

  const axes: WorldAxis[] = [];
  if (Array.isArray(obj.axes)) {
    const seenAxis = new Set<string>();
    for (let i = 0; i < Math.min(obj.axes.length, 24); i++) {
      const a = obj.axes[i];
      if (!a || typeof a !== 'object') continue;
      const id = safeKey(a.id, `axis_${i + 1}`);
      if (seenAxis.has(id)) continue;
      seenAxis.add(id);
      const target: WorldAxisTarget =
        a.target === 'character' || a.target === 'focus' ? a.target : 'stage';
      const applyMode: WorldAxisApplyMode = a.applyMode === 'confirm' ? 'confirm' : 'immediate';
      const options: WorldAxisOption[] = [];
      if (Array.isArray(a.options)) {
        const seenOpt = new Set<string>();
        for (let j = 0; j < Math.min(a.options.length, 48); j++) {
          const o = a.options[j];
          if (!o || typeof o !== 'object') continue;
          const oid = safeKey(o.id, `opt_${j + 1}`);
          if (seenOpt.has(oid)) continue;
          seenOpt.add(oid);
          const image = clampStr(o.image, 260);
          const actionText = clampStr(o.actionText, 1000);
          const lockReason = clampStr(o.lockReason, 240);
          const visibleWhen = sanitizeWorldCondition(o.visibleWhen);
          const lockedWhen = sanitizeWorldCondition(o.lockedWhen);
          const disabledWhen = sanitizeWorldCondition(o.disabledWhen);
          options.push({
            id: oid,
            label: clampStr(o.label, 120) || oid,
            ...(image ? { image } : {}),
            ...(actionText ? { actionText } : {}),
            ...(o.locked === true ? { locked: true } : {}),
            ...(lockedWhen ? { lockedWhen } : {}),
            ...(disabledWhen ? { disabledWhen } : {}),
            ...(lockReason ? { lockReason } : {}),
            ...(o.group === 'bonus' ? { group: 'bonus' } : {}),
            ...(visibleWhen ? { visibleWhen } : {}),
          });
        }
      }
      const dock: WorldAxisDock =
        a.dock === 'left' || a.dock === 'right' ? a.dock : 'bottom';
      const reveal: WorldAxisReveal = a.reveal === 'hover' ? 'hover' : 'always';
      const surfaces: WorldAxisSurface[] = [];
      if (Array.isArray(a.surfaces)) {
        const seenSurf = new Set<string>();
        for (let sIdx = 0; sIdx < a.surfaces.length && surfaces.length < 16; sIdx++) {
          const sv = typeof a.surfaces[sIdx] === 'string' ? a.surfaces[sIdx].trim() : '';
          if (!sv || seenSurf.has(sv)) continue;
          if (sv === 'stage' || sv === 'cutin' || sv === 'solo' || sv === 'boards') {
            seenSurf.add(sv);
            surfaces.push(sv);
          } else if (sv.startsWith('board:') && sv.length > 6 && sv.length <= 86) {
            const bid = sv.slice(6);
            if (!FORBIDDEN_KEYS.has(bid)) {
              seenSurf.add(sv);
              surfaces.push(`board:${bid}`);
            }
          }
        }
      }
      const axisVisibleWhen = sanitizeWorldCondition(a.visibleWhen);
      axes.push({
        id,
        label: clampStr(a.label, 120) || `軸 ${i + 1}`,
        target,
        applyMode,
        ...(surfaces.length ? { surfaces } : {}),
        ...(dock !== 'bottom' ? { dock } : {}),
        ...(reveal !== 'always' ? { reveal } : {}),
        ...(axisVisibleWhen ? { visibleWhen: axisVisibleWhen } : {}),
        options,
      });
    }
  }

  const boards: WorldPinBoard[] = [];
  const seenBoardHotkeys = new Set<WorldBoardHotkey>();
  if (Array.isArray(obj.boards)) {
    const seenBoard = new Set<string>();
    for (let i = 0; i < Math.min(obj.boards.length, 12); i++) {
      const b = obj.boards[i];
      if (!b || typeof b !== 'object') continue;
      const id = safeKey(b.id, `board_${i + 1}`);
      if (seenBoard.has(id)) continue;
      seenBoard.add(id);
      const pins: WorldMapPin[] = [];
      if (Array.isArray(b.pins)) {
        const seenPin = new Set<string>();
        for (let j = 0; j < Math.min(b.pins.length, 64); j++) {
          const p = b.pins[j];
          if (!p || typeof p !== 'object') continue;
          const pid = safeKey(p.id, `pin_${j + 1}`);
          if (seenPin.has(pid)) continue;
          seenPin.add(pid);
          const schedule: WorldPinScheduleSlot[] = [];
          if (Array.isArray(p.schedule)) {
            for (let k = 0; k < p.schedule.length && schedule.length < 8; k++) {
              const s = p.schedule[k];
              if (!s || typeof s !== 'object') continue;
              const period = clampStr(s.period, 80);
              if (!period) continue;
              schedule.push({ period, text: clampStr(s.text, 400) });
            }
          }
          const subtitle = clampStr(p.subtitle, 160);
          const description = clampStr(p.description, 1000);
          const previewImage = clampStr(p.previewImage, 260);
          const stageBackdrop = sanitizeBackdropCue(p.stageBackdrop);
          const visibleWhen = sanitizeWorldCondition(p.visibleWhen);
          pins.push({
            id: pid,
            label: clampStr(p.label, 120) || `場所 ${j + 1}`,
            ...(subtitle ? { subtitle } : {}),
            ...(description ? { description } : {}),
            ...(previewImage ? { previewImage } : {}),
            ...(stageBackdrop ? { stageBackdrop } : {}),
            x: clampPct(p.x, 50),
            y: clampPct(p.y, 50),
            ...(schedule.length ? { schedule } : {}),
            ...(visibleWhen ? { visibleWhen } : {}),
          });
        }
      }
      const cards: WorldBoardCard[] = [];
      if (Array.isArray(b.cards)) {
        const seenCard = new Set<string>();
        for (let j = 0; j < Math.min(b.cards.length, 64); j++) {
          const c = b.cards[j];
          if (!c || typeof c !== 'object') continue;
          const cid = safeKey(c.id, `card_${j + 1}`);
          if (seenCard.has(cid)) continue;
          seenCard.add(cid);
          const tags: string[] = [];
          if (Array.isArray(c.tags)) {
            const seenTag = new Set<string>();
            for (let t = 0; t < c.tags.length && tags.length < 8; t++) {
              const tg = clampStr(c.tags[t], 40);
              if (tg && !seenTag.has(tg)) {
                seenTag.add(tg);
                tags.push(tg);
              }
            }
          }
          const subtitle = clampStr(c.subtitle, 160);
          const description = clampStr(c.description, 1000);
          const image = clampStr(c.image, 260);
          const badge = clampStr(c.badge, 60);
          const actionLabel = clampStr(c.actionLabel, 60);
          const actionText = clampStr(c.actionText, 1000);
          const lockReason = clampStr(c.lockReason, 240);
          const stageBackdrop = sanitizeBackdropCue(c.stageBackdrop);
          const visibleWhen = sanitizeWorldCondition(c.visibleWhen);
          cards.push({
            id: cid,
            title: clampStr(c.title, 120) || `項目 ${j + 1}`,
            ...(subtitle ? { subtitle } : {}),
            ...(description ? { description } : {}),
            ...(image ? { image } : {}),
            ...(badge ? { badge } : {}),
            ...(tags.length ? { tags } : {}),
            ...(actionLabel ? { actionLabel } : {}),
            ...(actionText ? { actionText } : {}),
            ...(c.locked === true ? { locked: true } : {}),
            ...(lockReason ? { lockReason } : {}),
            ...(stageBackdrop ? { stageBackdrop } : {}),
            ...(visibleWhen ? { visibleWhen } : {}),
          });
        }
      }
      const cleanStrList = (arr: unknown, limit = 24, maxItemLen = 120): string[] => {
        if (!Array.isArray(arr)) return [];
        const out: string[] = [];
        for (let k = 0; k < arr.length && out.length < limit; k++) {
          const s = clampStr(arr[k], maxItemLen);
          if (s) out.push(s);
        }
        return out;
      };
      const timeOptions = cleanStrList(b.timeOptions, 24, 60);
      const actionOptions = cleanStrList(b.actionOptions, 24, 120);
      const targetOptions = cleanStrList(b.targetOptions, 24, 120);
      const actionTemplate = clampStr(b.actionTemplate, 1000);
      const kind: WorldBoardKind = b.kind === 'cards' ? 'cards' : 'pin';
      const defaultLayout: WorldBoardCardLayout = b.defaultLayout === 'list' ? 'list' : 'grid';
      const rawZoom = typeof b.mapZoom === 'number' ? b.mapZoom : Number(b.mapZoom);
      const mapZoom =
        Number.isFinite(rawZoom) && rawZoom > 0
          ? Math.max(0.5, Math.min(2.5, Math.round(rawZoom * 100) / 100))
          : 1;
      const hotkey = normalizeBoardHotkey(b.hotkey);
      const uniqueHotkey = hotkey && !seenBoardHotkeys.has(hotkey) ? hotkey : null;
      if (uniqueHotkey) seenBoardHotkeys.add(uniqueHotkey);
      boards.push({
        id,
        label: clampStr(b.label, 120) || `ボード ${i + 1}`,
        ...(kind === 'cards' ? { kind: 'cards' } : {}),
        ...(kind === 'cards' && defaultLayout === 'list' ? { defaultLayout: 'list' } : {}),
        ...(mapZoom !== 1 ? { mapZoom } : {}),
        ...(uniqueHotkey ? { hotkey: uniqueHotkey } : {}),
        backgroundImage: clampStr(b.backgroundImage, 260),
        pins,
        ...(cards.length ? { cards } : {}),
        ...(timeOptions.length ? { timeOptions } : {}),
        ...(actionOptions.length ? { actionOptions } : {}),
        ...(targetOptions.length ? { targetOptions } : {}),
        ...(actionTemplate ? { actionTemplate } : {}),
      });
    }
  }

  const statusItems: WorldStatusItem[] = [];
  if (Array.isArray(obj.statusItems)) {
    const seenSt = new Set<string>();
    for (let i = 0; i < Math.min(obj.statusItems.length, 16); i++) {
      const s = obj.statusItems[i];
      if (!s || typeof s !== 'object') continue;
      const id = safeKey(s.id, `st_${i + 1}`);
      if (seenSt.has(id)) continue;
      seenSt.add(id);
      statusItems.push({
        id,
        label: clampStr(s.label, 80) || id,
        value: typeof s.value === 'string' || typeof s.value === 'number' ? String(s.value).slice(0, 120) : '',
        ...(s.kind === 'gauge' ? { kind: 'gauge' } : { kind: 'text' }),
        ...(typeof s.max === 'number' && Number.isFinite(s.max) && s.max > 0 ? { max: s.max } : {}),
      });
    }
  }

  const rosterNotes: Record<string, WorldRosterNote> = {};
  if (obj.rosterNotes && typeof obj.rosterNotes === 'object' && !Array.isArray(obj.rosterNotes)) {
    let count = 0;
    for (const [k, val] of Object.entries<any>(obj.rosterNotes)) {
      if (count >= rosterLimit) break;
      const key = k.trim().slice(0, 80);
      if (!isRosterKey(key) || !val || typeof val !== 'object') continue;
      // Emptied notes must not occupy one of the 64 slots.
      const note = sanitizeRosterNote(val, options?.preserveRosterText);
      if (!note) continue;
      rosterNotes[key] = note;
      count++;
    }
  }

  const buttons: WorldButton[] = [];
  if (Array.isArray(obj.buttons)) {
    const seenBtn = new Set<string>();
    for (let i = 0; i < Math.min(obj.buttons.length, 32); i++) {
      const b = obj.buttons[i];
      if (!b || typeof b !== 'object') continue;
      const bid = safeKey(b.id, `btn_${i + 1}`);
      if (seenBtn.has(bid)) continue;
      seenBtn.add(bid);
      const dock: WorldAxisDock = b.dock === 'left' || b.dock === 'right' ? b.dock : 'bottom';
      const bSurfaces: WorldAxisSurface[] = [];
      if (Array.isArray(b.surfaces)) {
        const seenS = new Set<string>();
        for (const rawS of b.surfaces.slice(0, 16)) {
          if (typeof rawS !== 'string') continue;
          const s = rawS.trim();
          const valid = s === 'stage' || s === 'cutin' || s === 'solo' || s === 'boards' || /^board:[a-zA-Z0-9_-]{1,80}$/.test(s);
          if (valid && !seenS.has(s)) {
            seenS.add(s);
            bSurfaces.push(s as WorldAxisSurface);
          }
        }
      }
      const visibleWhen = sanitizeWorldCondition(b.visibleWhen);
      const disabledWhen = sanitizeWorldCondition(b.disabledWhen);
      const title = clampStr(b.title, 240);
      const disabledReason = clampStr(b.disabledReason, 240);
      const actionText = clampStr(b.actionText, 1000);
      buttons.push({
        id: bid,
        label: clampStr(b.label, 80) || bid,
        ...(title ? { title } : {}),
        ...(dock !== 'bottom' ? { dock } : {}),
        ...(bSurfaces.length > 0 ? { surfaces: bSurfaces } : {}),
        ...(visibleWhen ? { visibleWhen } : {}),
        ...(b.disabled === true ? { disabled: true } : {}),
        ...(disabledWhen ? { disabledWhen } : {}),
        ...(disabledReason ? { disabledReason } : {}),
        ...(actionText ? { actionText } : {}),
        ...(b.clearPending === true ? { clearPending: true } : {}),
      });
    }
  }

  const scenes = sanitizeWorldScenes(obj.scenes);

  return {
    version: 2,
    axes,
    boards,
    statusItems,
    ...(buttons.length > 0 ? { buttons } : {}),
    ...(scenes.length > 0 ? { scenes } : {}),
    rosterNotes,
  };
}

export function buttonVisibleOnSurface(
  button: WorldButton,
  surface: 'stage' | 'cutin' | 'solo' | `board:${string}`,
): boolean {
  const list: ReadonlyArray<WorldAxisSurface> =
    button.surfaces && button.surfaces.length > 0 ? button.surfaces : ['stage', 'solo'];
  if (list.includes(surface)) return true;
  if (surface.startsWith('board:') && list.includes('boards')) return true;
  return false;
}

export function formatWorldActionText(
  template: string,
  ctx: {
    axes?: Record<string, string>;
    axisLabels?: Record<string, string>;
    location?: string | null;
    locationLabel?: string;
    stats?: Record<string, string>;
  },
): string {
  if (!template) return '';
  return template.replace(/\{\{?([a-zA-Z0-9_:-]+)\}?\}/g, (match, token: string) => {
    if (token === 'location') return ctx.locationLabel ?? ctx.location ?? '';
    if (token.startsWith('axis:')) {
      const id = token.slice(5);
      return ctx.axisLabels?.[id] ?? ctx.axes?.[id] ?? '';
    }
    if (token.startsWith('stat:')) {
      const id = token.slice(5);
      return ctx.stats?.[id] ?? '';
    }
    if (ctx.axisLabels && Object.hasOwn(ctx.axisLabels, token)) return ctx.axisLabels[token];
    if (ctx.axes && Object.hasOwn(ctx.axes, token)) return ctx.axes[token];
    if (ctx.stats && Object.hasOwn(ctx.stats, token)) return ctx.stats[token];
    return match;
  }).trim();
}

export function sanitizeByobuEngineManifest(raw: unknown): ByobuEngineManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (obj.api !== 1) return null;
  if (typeof obj.lua !== 'string' || !obj.lua.trim()) return null;
  if (new TextEncoder().encode(obj.lua).byteLength > MAX_BYOBU_ENGINE_LUA_BYTES) return null;
  const assets: string[] = [];
  if (Array.isArray(obj.assets)) {
    const seen = new Set<string>();
    for (const a of obj.assets.slice(0, 500)) {
      if (typeof a !== 'string') continue;
      const clean = a.trim().slice(0, 260);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        assets.push(clean);
      }
    }
  }
  return {
    api: 1,
    lua: obj.lua,
    ...(assets.length > 0 ? { assets } : {}),
  };
}

export function collectEngineAssetRefs(rawEngine: unknown): Array<{ asset: string; label: string }> {
  const eng = sanitizeByobuEngineManifest(rawEngine);
  if (!eng?.assets?.length) return [];
  return eng.assets.map((asset) => ({ asset, label: 'エンジン参照素材' }));
}

/**
 * Check whether an axis should appear on the current visual surface.
 * When `axis.surfaces` is omitted, defaults to `['stage', 'solo']` for backward compatibility.
 */
export function axisVisibleOnSurface(
  axis: WorldAxis,
  surface: 'stage' | 'cutin' | 'solo' | `board:${string}`,
): boolean {
  const list: ReadonlyArray<WorldAxisSurface> =
    axis.surfaces && axis.surfaces.length > 0 ? axis.surfaces : ['stage', 'solo'];
  if (list.includes(surface)) return true;
  if (surface.startsWith('board:') && list.includes('boards')) return true;
  return false;
}

/**
 * Assign (or clear, when key is empty/invalid) the optional I/M shortcut for one board.
 * A key can point to at most one board per work, so assigning it to the target board
 * clears the same key from any previous owner. Returns a new manifest without mutating input.
 */
export function assignBoardHotkey(
  manifest: ByobuWorldManifest,
  boardId: string,
  rawKey: unknown,
): ByobuWorldManifest {
  if (!manifest.boards.some((b) => b.id === boardId)) {
    return { ...manifest, boards: [...manifest.boards] };
  }
  const key = normalizeBoardHotkey(rawKey);
  return {
    ...manifest,
    boards: manifest.boards.map((b) => {
      if (b.id === boardId) {
        if ((b.hotkey ?? null) === key) return b;
        const next = { ...b };
        if (key) next.hotkey = key;
        else delete next.hotkey;
        return next;
      }
      if (key && b.hotkey === key) {
        const next = { ...b };
        delete next.hotkey;
        return next;
      }
      return b;
    }),
  };
}

/** Resolve the board assigned to I/M in the active work's manifest, or null when unassigned. */
export function findBoardForHotkey(
  manifest: ByobuWorldManifest | null | undefined,
  rawKey: unknown,
): WorldPinBoard | null {
  const key = normalizeBoardHotkey(rawKey);
  if (!key || !manifest || !Array.isArray(manifest.boards)) return null;
  return manifest.boards.find((b) => b && b.hotkey === key) ?? null;
}

export function extractWorldManifest(card: any): ByobuWorldManifest {
  const raw = card?.data?.extensions?.byobuWorld;
  if (!raw) return emptyWorldManifest();
  return sanitizeWorldManifest(raw);
}

/**
 * Collect all image asset names referenced by a byobuWorld manifest
 * (board backgrounds, pin preview images, and axis option images).
 */
export function collectWorldImageRefs(rawWorld: unknown): Array<{ asset: string; label: string; use?: 'stageBackdrop' }> {
  if (!rawWorld || typeof rawWorld !== 'object') return [];
  const manifest = sanitizeWorldManifest(rawWorld);
  const refs: ReturnType<typeof collectWorldImageRefs> = [];
  for (const board of manifest.boards) {
    if (board.backgroundImage) {
      refs.push({ asset: board.backgroundImage, label: `ボード背景（${board.label}）` });
    }
    for (const pin of board.pins) {
      if (pin.previewImage) {
        refs.push({ asset: pin.previewImage, label: `ピン画像（${board.label}／${pin.label}）` });
      }
      if (pin.stageBackdrop?.op === 'show') {
        refs.push({ asset: pin.stageBackdrop.asset, label: `舞台背景（${board.label}／${pin.label}）`, use: 'stageBackdrop' });
      }
    }
    for (const card of board.cards ?? []) {
      if (card.image) {
        refs.push({ asset: card.image, label: `カード画像（${board.label}／${card.title}）` });
      }
      if (card.stageBackdrop?.op === 'show') {
        refs.push({ asset: card.stageBackdrop.asset, label: `舞台背景（${board.label}／${card.title}）`, use: 'stageBackdrop' });
      }
    }
  }
  for (const axis of manifest.axes) {
    for (const opt of axis.options) {
      if (opt.image) {
        refs.push({ asset: opt.image, label: `軸画像（${axis.label}／${opt.label}）` });
      }
    }
  }
  for (const scene of manifest.scenes ?? []) {
    if (scene.backdrop) refs.push({ asset: scene.backdrop, label: `場面の背景（${scene.label}）` });
    if (scene.picture) refs.push({ asset: scene.picture, label: `場面の絵（${scene.label}）` });
    for (const axis of scene.axes) for (const opt of axis.options) {
      if (opt.backdrop) refs.push({ asset: opt.backdrop, label: `場面の背景（${scene.label}／${opt.label}）` });
      for (const s of opt.steps ?? []) if (s.picture) refs.push({ asset: s.picture, label: `場面の絵（${scene.label}／${opt.label}）` });
    }
  }
  return refs;
}

/** Every sound the scenes of a world play. */
export function collectWorldAudioRefs(rawWorld: unknown): Array<{ asset: string; label: string; startMs?: number; endMs?: number }> {
  if (!rawWorld || typeof rawWorld !== 'object') return [];
  return sanitizeWorldScenes((rawWorld as { scenes?: unknown }).scenes).flatMap((scene) => [
    ...SCENE_VOICES.flatMap((name) => {
      const cue = scene.voices?.[name];
      return cue?.audio ? [{ asset: cue.audio, label: `場面の声（${scene.label}／${SCENE_VOICE_LABELS[name]}）`, startMs: cue.startMs, endMs: cue.endMs }] : [];
    }),
    ...scene.axes.flatMap((axis) => axis.options.flatMap((opt) => (opt.steps ?? []).flatMap((s) => [
      ...(s.voice?.audio ? [{ asset: s.voice.audio, label: `場面の声（${scene.label}／${opt.label}）`, startMs: s.voice.startMs, endMs: s.voice.endMs }] : []),
      ...(s.sounds ?? []).map((x) => ({ asset: x.audio, label: `場面の効果音（${scene.label}／${opt.label}）`, startMs: x.startMs, endMs: x.endMs })),
    ]))),
  ]);
}

/**
 * First image a board or axis needs that the work does not contain, as an error
 * message. Boards draw numbered variants (`name_01`) too; a stage backdrop is
 * confirmed by its exact name.
 */
export function missingWorldImage(rawWorld: unknown, has: (name: string) => boolean): string | null {
  for (const { asset, label, use } of collectWorldImageRefs(rawWorld)) {
    if (has(asset)) continue;
    if (use !== 'stageBackdrop' && [1, 2, 3, 4, 5, 6].some((n) => has(`${asset}_0${n}`))) continue;
    return `${label}の画像「${asset}」が見つかりません。`;
  }
  return null;
}

/**
 * Format an action text for a card-list board item using single-pass placeholder replacement.
 */
export function formatCardBoardActionText(board: WorldPinBoard, card: WorldBoardCard): string {
  const tpl = card.actionText?.trim() || board.actionTemplate?.trim();
  if (!tpl) {
    return `「${card.title}」を選ぶ。`;
  }
  const values: Record<string, string> = {
    title: card.title,
    subtitle: card.subtitle ?? '',
    badge: card.badge ?? '',
    board: board.label,
  };
  return tpl.replace(/\{(title|subtitle|badge|board)\}/g, (_m, k: string) => values[k] ?? '').trim();
}

export type WorldSnapshotLike = {
  axes?: Record<string, string>;
  location?: string;
  flags?: Record<string, boolean>;
  stats?: Record<string, string>;
  motions?: MotionNow;
};

/**
 * Validate LLM-emitted [[byobu:axis=...]], [[byobu:loc=...]], [[byobu:flag=...]], and [[byobu:stat=...]]
 * updates against the work's manifest. Rejects unknown IDs, prototype-polluting keys, and locked options.
 */
export function validateWorldSnapshotUpdates(
  rawWorld: unknown,
  snapshot: WorldSnapshotLike | null | undefined,
  opts?: { extraOptions?: Record<string, ReadonlyArray<string>> | null },
): {
  axes: Record<string, string>;
  location?: string;
  flags: Record<string, boolean>;
  stats: Record<string, string>;
  motions: MotionNow;
} {
  const safeAxes: Record<string, string> = {};
  const safeFlags: Record<string, boolean> = {};
  const safeStats: Record<string, string> = {};
  // Told apart by character when they were read; a work without a world has them too.
  const motions = cleanMotionNow(snapshot?.motions);
  if (!snapshot) return { axes: safeAxes, flags: safeFlags, stats: safeStats, motions };

  // Flags are neutral booleans (up to 64 keys per snapshot, prototype keys excluded)
  if (snapshot.flags && typeof snapshot.flags === 'object') {
    let fCount = 0;
    for (const [k, v] of Object.entries(snapshot.flags)) {
      if (fCount >= 64) break;
      const key = k.trim().slice(0, 80);
      if (!key || FORBIDDEN_KEYS.has(key) || typeof v !== 'boolean') continue;
      safeFlags[key] = v;
      fCount++;
    }
  }

  const extraOptions = opts?.extraOptions ?? null;
  if (!rawWorld && !extraOptions) return { axes: safeAxes, flags: safeFlags, stats: safeStats, motions };
  const manifest = rawWorld ? sanitizeWorldManifest(rawWorld) : null;
  if (snapshot.axes && typeof snapshot.axes === 'object') {
    let aCount = 0;
    for (const [axisId, optId] of Object.entries(snapshot.axes)) {
      if (aCount >= 32) break;
      if (!axisId || FORBIDDEN_KEYS.has(axisId) || typeof optId !== 'string' || !optId || FORBIDDEN_KEYS.has(optId)) {
        continue;
      }
      const axis = manifest?.axes.find((a) => a.id === axisId);
      const manifestOpt = axis?.options.find((o) => o.id === optId);
      if (manifestOpt) {
        if (manifestOpt.locked) continue;
        safeAxes[axisId] = manifestOpt.id;
        aCount++;
        continue;
      }
      const extraList =
        extraOptions && Object.hasOwn(extraOptions, axisId) ? extraOptions[axisId] : undefined;
      if (Array.isArray(extraList) && extraList.includes(optId)) {
        safeAxes[axisId] = optId;
        aCount++;
      }
    }
  }
  let safeLocation: string | undefined;
  if (manifest && typeof snapshot.location === 'string' && snapshot.location && !FORBIDDEN_KEYS.has(snapshot.location)) {
    const exists = manifest.boards.some((b) => b.pins.some((p) => p.id === snapshot.location));
    if (exists) safeLocation = snapshot.location;
  }
  if (manifest && snapshot.stats && typeof snapshot.stats === 'object') {
    const validStatusIds = new Set(manifest.statusItems.map((s) => s.id));
    for (const [sid, val] of Object.entries(snapshot.stats)) {
      if (!sid || FORBIDDEN_KEYS.has(sid) || !validStatusIds.has(sid)) continue;
      if (typeof val === 'string' || typeof val === 'number') {
        safeStats[sid] = String(val).trim().slice(0, 120);
      }
    }
  }
  return {
    axes: safeAxes,
    ...(safeLocation ? { location: safeLocation } : {}),
    flags: safeFlags,
    stats: safeStats,
    motions,
  };
}

/**
 * Deterministically replay validated world-state updates across a session's active message snapshots.
 * Ensures reopening a work or switching sessions never resurrects locked options or loses state
 * when later assistant replies omit world markers.
 */
export function replayWorldStateFromSnapshots(
  rawWorld: unknown,
  snapshots: ReadonlyArray<WorldSnapshotLike | null | undefined>,
  opts?: { extraOptions?: Record<string, ReadonlyArray<string>> | null },
): {
  axes: Record<string, string>;
  location: string | null;
  flags: Record<string, boolean>;
  stats: Record<string, string>;
  motions: MotionNow;
} {
  const axes: Record<string, string> = {};
  let location: string | null = null;
  const flags: Record<string, boolean> = {};
  const stats: Record<string, string> = {};
  const motions: MotionNow = {};
  for (const snap of snapshots) {
    if (!snap) continue;
    const v = validateWorldSnapshotUpdates(rawWorld, snap, opts);
    Object.assign(axes, v.axes);
    if (v.location) location = v.location;
    Object.assign(flags, v.flags);
    Object.assign(stats, v.stats);
    Object.assign(motions, v.motions);
  }
  return { axes, location, flags, stats, motions };
}

/**
 * Chronologically replay message snapshots interleaved with session-persisted manual axis events
 * (`{ atMessageId, axes }`). Newer explicit LLM tags after `atMessageId` naturally override older
 * manual selections (fixing multi-tab races), while untagged replies preserve manual selections.
 */
export function replayWorldStateWithManual(
  rawWorld: unknown,
  messages: ReadonlyArray<{ id?: string; role: string; activeSwipe?: number; stageSnapshots?: ReadonlyArray<WorldSnapshotLike | undefined>; backdrop?: unknown; locationId?: unknown }>,
  manualEvents?: ReadonlyArray<WorldManualEvent> | null,
  opts?: {
    extraOptions?: Record<string, ReadonlyArray<string>> | null;
    /** Board confirmations made without a message; their place is replayed too. */
    backdropEvents?: ReadonlyArray<SessionBackdropEvent> | null;
  },
): {
  axes: Record<string, string>;
  location: string | null;
  flags: Record<string, boolean>;
  stats: Record<string, string>;
  motions: MotionNow;
} {
  const axes: Record<string, string> = {};
  let location: string | null = null;
  const flags: Record<string, boolean> = {};
  const stats: Record<string, string> = {};
  const motions: MotionNow = {};

  const eventsByMsgId = new Map<string | null, WorldManualEvent[]>();
  const knownMsgIds = new Set<string>();
  for (const m of messages) {
    if (typeof m.id === 'string' && m.id) knownMsgIds.add(m.id);
  }
  const trailingOrphans: WorldManualEvent[] = [];
  for (const ev of manualEvents ?? []) {
    if (!ev || typeof ev !== 'object' || !ev.axes || typeof ev.axes !== 'object') continue;
    const key = typeof ev.atMessageId === 'string' && ev.atMessageId ? ev.atMessageId : null;
    if (key !== null && !knownMsgIds.has(key)) {
      trailingOrphans.push(ev);
      continue;
    }
    const list = eventsByMsgId.get(key) ?? [];
    list.push(ev);
    eventsByMsgId.set(key, list);
  }

  const applyManualList = (list: ReadonlyArray<WorldManualEvent> | undefined) => {
    if (!list?.length) return;
    for (const ev of list) {
      const valid = validateWorldSnapshotUpdates(rawWorld, { axes: ev.axes }, opts);
      Object.assign(axes, valid.axes);
      // Clothes are no axis of the world; who wears what is looked up when it is shown.
      for (const [id, outfit] of Object.entries(wornIn(ev.axes))) axes[wearKey(id)] = wearValue(outfit);
    }
  };

  // A place confirmed on a board counts from that point on, with or without a backdrop.
  const moveTo = (id: unknown) => {
    const valid = typeof id === 'string' && id ? validateWorldSnapshotUpdates(rawWorld, { location: id }, opts).location : undefined;
    if (valid) location = valid;
  };
  const confirmPlace = (raw: unknown) => moveTo(sanitizeSessionBackdrop(raw)?.locationId);
  const confirmPlacesAt = (anchor: string | null) => {
    for (const ev of opts?.backdropEvents ?? []) if ((ev?.atMessageId ?? null) === anchor) moveTo(ev.locationId);
  };

  // Manual events recorded before any message (atMessageId === null)
  applyManualList(eventsByMsgId.get(null));
  confirmPlacesAt(null);

  for (const m of messages) {
    const idx = typeof m.activeSwipe === 'number' ? m.activeSwipe : 0;
    const snap = m.stageSnapshots?.[idx];
    if (snap) {
      const valid = validateWorldSnapshotUpdates(rawWorld, snap, opts);
      Object.assign(axes, valid.axes);
      if (valid.location) location = valid.location;
      Object.assign(flags, valid.flags);
      Object.assign(stats, valid.stats);
      Object.assign(motions, valid.motions);
    }
    if (m.backdrop) confirmPlace(m.backdrop);
    else moveTo(m.locationId);
    if (typeof m.id === 'string' && m.id) {
      applyManualList(eventsByMsgId.get(m.id));
      confirmPlacesAt(m.id);
    }
  }

  // Fallback for manual events whose anchor message was deleted/pruned
  applyManualList(trailingOrphans);

  return { axes, location, flags, stats, motions };
}

/** Present place and axis selections as the reader sees them, one per line. */
export function describeWorldState(world: ByobuWorldManifest, location: string | null, axes: Record<string, string>): string {
  const out: string[] = [];
  const pin = location ? world.boards.flatMap((b) => b.pins).find((p) => p.id === location) : undefined;
  if (pin) out.push(`場所：${pin.label}`);
  for (const axis of world.axes) {
    const chosen = Object.hasOwn(axes, axis.id) ? axis.options.find((o) => o.id === axes[axis.id]) : undefined;
    if (chosen) out.push(`${axis.label}：${chosen.label}`);
  }
  return out.join('\n');
}

/**
 * Format an action text from a pin board selection using single-pass template replacement.
 */
export function formatPinBoardActionText(args: {
  board: WorldPinBoard;
  pin: WorldMapPin;
  time?: string;
  action?: string;
  target?: string;
}): string {
  const { board, pin, time = '', action = '', target = '' } = args;
  const template =
    board.actionTemplate?.trim() ||
    (time && action && target
      ? `{time}に「{pin}」へ行き、{target}と{action}。`
      : time && action
        ? `{time}に「{pin}」で{action}。`
        : action && target
          ? `「{pin}」で{target}と{action}。`
          : action
            ? `「{pin}」で{action}。`
            : `「{pin}」へ移動する。`);

  return template.replace(/\{(pin|time|action|target|board)\}/g, (_m, key: string) => {
    switch (key) {
      case 'pin':
        return pin.label;
      case 'time':
        return time;
      case 'action':
        return action;
      case 'target':
        return target;
      case 'board':
        return board.label;
      default:
        return '';
    }
  }).trim();
}

// ---- Per-work opt-in consent for direct-send from interactive boards/axes ----
// Default is ALWAYS false (insert into ChatComposer draft for user review).

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readConsentMap(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): Record<string, boolean> {
  const st = getStorage(storage);
  if (!st) return {};
  try {
    const raw = st.getItem(BOARD_AUTOSEND_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === 'string' && k && v === true) out[k] = true;
    }
    return out;
  } catch {
    return {};
  }
}

export function getBoardAutoSendConsent(
  workId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): boolean {
  if (!workId) return false;
  return readConsentMap(storage)[workId] === true;
}

export function setBoardAutoSendConsent(
  workId: string,
  allowed: boolean,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  if (!workId) return;
  const st = getStorage(storage);
  if (!st) return;
  const map = readConsentMap(st);
  if (allowed) map[workId] = true;
  else delete map[workId];
  try {
    if (Object.keys(map).length === 0) st.removeItem(BOARD_AUTOSEND_STORAGE_KEY);
    else st.setItem(BOARD_AUTOSEND_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function pruneBoardAutoSendConsent(
  validWorkIds: ReadonlySet<string>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  const map = readConsentMap(st);
  let changed = false;
  for (const id of Object.keys(map)) {
    if (!validWorkIds.has(id)) {
      delete map[id];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    if (Object.keys(map).length === 0) st.removeItem(BOARD_AUTOSEND_STORAGE_KEY);
    else st.setItem(BOARD_AUTOSEND_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore
  }
}

export function clearAllBoardAutoSendConsent(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.removeItem(BOARD_AUTOSEND_STORAGE_KEY);
  } catch {
    // ignore
  }
}

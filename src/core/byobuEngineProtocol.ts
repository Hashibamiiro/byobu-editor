/**
 * Phase 5.1: byobuEngine v1 protocol types, JSON Merge Patch, deterministic PRNG,
 * and per-work device-local execution consent (default ALWAYS false, never exported).
 */

import type { WorldAxis, WorldButton, WorldStatusItem } from './interactiveBoard.ts';

export const ENGINE_CONSENT_STORAGE_KEY = 'byobu_engine_exec_consent_v1';

export interface WorldEngineState {
  axes: Record<string, string>;
  location: string | null;
  flags: Record<string, boolean>;
  stats: Record<string, string>;
  vars: Record<string, unknown>;
  /** Per character, how many times its usual movement: `{ gofun = { breath = 2 } }`. */
  motion?: Record<string, Record<string, number>>;
}

export interface EngineUiAxisOverride extends Partial<WorldAxis> {
  id: string;
  visible?: boolean;
  active?: string;
}

export interface EngineUiOverride {
  axes?: EngineUiAxisOverride[];
  buttons?: WorldButton[];
  status?: WorldStatusItem[];
}

export interface EngineImageDecision {
  asset: string;
  fallbacks?: string[];
}

export interface EngineCallContext {
  api: 1;
  surface: string;
  state: WorldEngineState;
  pending: Record<string, string>;
  text?: string;
  event?: string;
  seed?: number;
}

export type EngineHookName =
  | 'init'
  | 'on_reply'
  | 'on_input'
  | 'ui'
  | 'on_select'
  | 'on_button'
  | 'confirm'
  | 'image';

export type FufHookName = 'onStart' | 'onInput' | 'onOutput' | 'onButtonClick';

export interface FufChatMessageView {
  role: 'user' | 'char';
  data: string;
}

export interface FufHostEvent {
  type: 'setChat' | 'addChat' | 'sendChat' | 'reloadDisplay';
  index?: number;
  role?: 'user' | 'char';
  data?: string;
}

export interface EngineCallSuccess {
  ok: true;
  handled: boolean;
  text?: string;
  statePatch?: Record<string, unknown>;
  pendingPatch?: Record<string, string>;
  ui?: EngineUiOverride;
  image?: EngineImageDecision;
  send?: string;
  clearPending?: boolean;
  logs: string[];
  elapsedMs: number;
  fufVars?: Record<string, string>;
  fufEvents?: FufHostEvent[];
}

export interface EngineCallFailure {
  ok: false;
  error: string;
  logs: string[];
  elapsedMs: number;
}

export type EngineCallResult = EngineCallSuccess | EngineCallFailure;

const FORBIDDEN_PATCH_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/**
 * RFC 7396 JSON Merge Patch with prototype-pollution protection and recursion depth guard.
 */
export function applyJsonMergePatch(
  target: unknown,
  patch: unknown,
  depth = 0,
): unknown {
  if (depth > 16) return target;
  if (!isPlainObject(patch)) return patch;
  const out: Record<string, unknown> = isPlainObject(target) ? { ...target } : {};
  for (const [key, val] of Object.entries(patch)) {
    if (FORBIDDEN_PATCH_KEYS.has(key)) continue;
    if (val === null) {
      delete out[key];
    } else if (isPlainObject(val)) {
      out[key] = applyJsonMergePatch(out[key], val, depth + 1);
    } else {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Compute a deterministic uint32 seed from (msgIndex, swipe, counter).
 */
export function deterministicRngSeed(msgIndex: number, swipe = 0, counter = 0): number {
  let h = 2166136261 >>> 0;
  const mix = (n: number) => {
    const v = Math.trunc(Number.isFinite(n) ? n : 0) >>> 0;
    h ^= v;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(msgIndex);
  mix(swipe);
  mix(counter);
  return h >>> 0;
}

/**
 * Mulberry32 deterministic PRNG returning a float in [0, 1).
 */
export function createDeterministicRng(seed: number): () => number {
  let a = (Math.trunc(Number.isFinite(seed) ? seed : 0) >>> 0) || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fast deterministic 64-bit hex hash (dual FNV-1a 32-bit) over the full Lua source string.
 */
export function hashLuaSource(lua: string): string {
  let h1 = 0x811c9dc5 >>> 0;
  let h2 = 0x9e3779b9 >>> 0;
  for (let i = 0; i < lua.length; i++) {
    const c = lua.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xffff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

// ---- Per-work device-local Lua engine execution consent ----
// Default is ALWAYS false. Never exported into .charx / .byobu / backups.
// Persists both 'granted' and 'denied' decisions bound to the Lua source hash so
// edits to Lua re-prompt, while unchanged denied scripts do not re-prompt every load.

export interface EngineConsentEntry {
  decision: 'granted' | 'denied';
  hash?: string;
}

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readConsentMap(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): Record<string, EngineConsentEntry> {
  const st = getStorage(storage);
  if (!st) return {};
  try {
    const raw = st.getItem(ENGINE_CONSENT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, EngineConsentEntry> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k !== 'string' || !k || FORBIDDEN_PATCH_KEYS.has(k)) continue;
      if (v === true) {
        out[k] = { decision: 'granted' };
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        const rec = v as Record<string, unknown>;
        if (rec.decision === 'granted' || rec.decision === 'denied') {
          out[k] = {
            decision: rec.decision,
            ...(typeof rec.hash === 'string' && rec.hash ? { hash: rec.hash } : {}),
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeConsentMap(
  map: Record<string, EngineConsentEntry>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) st.removeItem(ENGINE_CONSENT_STORAGE_KEY);
    else st.setItem(ENGINE_CONSENT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota/private-mode storage errors
  }
}

export function getEngineConsentState(
  workId: string,
  luaHash?: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): 'prompt' | 'granted' | 'denied' {
  if (!workId) return 'prompt';
  const entry = readConsentMap(storage)[workId];
  if (!entry) return 'prompt';
  if (luaHash && entry.hash !== luaHash) {
    return 'prompt';
  }
  return entry.decision;
}

export function getEngineExecConsent(
  workId: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  luaHash?: string,
): boolean {
  return getEngineConsentState(workId, luaHash, storage) === 'granted';
}

export function setEngineExecConsent(
  workId: string,
  allowed: boolean,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  luaHash?: string,
): void {
  if (!workId || FORBIDDEN_PATCH_KEYS.has(workId)) return;
  const map = readConsentMap(storage);
  map[workId] = {
    decision: allowed ? 'granted' : 'denied',
    ...(luaHash ? { hash: luaHash } : {}),
  };
  writeConsentMap(map, storage);
}

export function pruneEngineExecConsent(
  validWorkIds: Iterable<string>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const keep = new Set(validWorkIds);
  const map = readConsentMap(storage);
  let changed = false;
  for (const id of Object.keys(map)) {
    if (!keep.has(id)) {
      delete map[id];
      changed = true;
    }
  }
  if (changed) writeConsentMap(map, storage);
}

export function clearAllEngineExecConsent(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.removeItem(ENGINE_CONSENT_STORAGE_KEY);
  } catch {
    // ignore
  }
}

/**
 * Strip FUF inline display markers (`<<act:...>>`) that RisuAI hides via display regex,
 * while preserving `[[FUF]]` and normal prose.
 */
export function stripFufDisplayMarkers(text: string): string {
  if (!text) return '';
  return text.replace(/<<\s*act\s*:[^>]*>>/gi, '').replace(/\n{3,}/g, '\n\n');
}

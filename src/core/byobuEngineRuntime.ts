/**
 * Phase 5.1: Sandboxed Lua 5.4 runtime powered by wasmoon 1.16.0.
 *
 * Security hardening:
 *  - Strips os, io, package, require, loadfile, dofile globals before running user code.
 *  - Installs a hidden debug.sethook instruction + time budget guard, then strips debug.
 *  - Enforces WASM Lua memory ceiling via engine.global.setMemoryMax (default 16 MiB).
 *  - Exposes ONLY the minimal `host` table ({ assetExists, log, rng }) for native byobuEngine,
 *    plus the 9 thin RisuAI FUF shim functions (getChatVar, setChatVar, getChatData,
 *    getChatRole, getChatLength, setChat, reloadDisplay, addChat, sendChat) and json.encode/decode.
 *
 * Runs identically inside Web Worker (browser) and Node.js 24 (automated tests).
 */

import { LuaFactory, type LuaEngine } from 'wasmoon';
import {
  createDeterministicRng,
  type EngineCallContext,
  type EngineCallResult,
  type EngineHookName,
  type EngineImageDecision,
  type EngineUiOverride,
  type FufChatMessageView,
  type FufHookName,
  type FufHostEvent,
} from './byobuEngineProtocol.ts';
import { MAX_BYOBU_ENGINE_LUA_BYTES, sanitizeWorldCondition } from './interactiveBoard.ts';

export const DEFAULT_ENGINE_MEMORY_MAX_BYTES = 16 * 1024 * 1024; // 16 MiB
export const DEFAULT_ENGINE_INSTRUCTION_BUDGET = 200_000;
export const DEFAULT_ENGINE_TIMEOUT_MS = 600;
const MAX_LOGS_PER_CALL = 64;
const MAX_LOG_CHARS = 500;

export interface SandboxedLuaOptions {
  wasmUrl?: string;
  memoryMaxBytes?: number;
  instructionBudget?: number;
  timeoutMs?: number;
  assetList?: ReadonlyArray<string>;
}

export interface FufCallPayload {
  vars: Record<string, string>;
  messages: FufChatMessageView[];
  buttonCode?: string;
  draft?: string;
  seed?: number;
}

export interface SandboxedLuaRuntime {
  callHook(
    hook: EngineHookName,
    ctx: EngineCallContext,
    extraArg1?: unknown,
    extraArg2?: unknown,
  ): Promise<EngineCallResult>;
  callFufHook(hook: FufHookName, payload: FufCallPayload): Promise<EngineCallResult>;
  updateAssets(assetList: ReadonlyArray<string>): void;
  close(): void;
}

/**
 * Bootstrap script that captures `debug.sethook` in a private local upvalue,
 * then strips all dangerous standard library globals (`os`, `io`, `package`,
 * `require`, `loadfile`, `dofile`, `debug`) before any untrusted Lua code executes.
 */
const SANDBOX_BOOTSTRAP_LUA = `
local _sethook = debug and debug.sethook
local _error = error
local _raw_pcall = pcall
local _raw_xpcall = xpcall
local _raw_load = load
local _pack = table.pack
local _unpack = table.unpack
local _tostring = tostring
local _str_find = string.find
local _type = type
local _budget_remaining = 0
local _hook_check_time = __byobu_check_time
local _init_budget = __byobu_init_budget or 200000

local function _is_fatal_budget_error(err)
  if _type(err) ~= "string" then return false end
  return _str_find(err, "byobuEngine:", 1, true) ~= nil
    or _str_find(err, "thread timeout exceeded", 1, true) ~= nil
end

local function _check_pcall_packed(packed)
  if not packed[1] and _is_fatal_budget_error(packed[2]) then
    _error(packed[2], 0)
  end
  return _unpack(packed, 1, packed.n)
end

-- Wrap pcall / xpcall so user code cannot swallow instruction or time budget errors
-- while preserving arbitrary multi-return values and trailing nils.
pcall = function(fn, ...)
  return _check_pcall_packed(_pack(_raw_pcall(fn, ...)))
end

xpcall = function(fn, msgh, ...)
  local guarded_msgh = function(err)
    if _is_fatal_budget_error(err) then
      return err
    end
    if msgh ~= nil then
      local ok_m, res_m = _raw_pcall(msgh, err)
      if not ok_m and _is_fatal_budget_error(res_m) then
        return res_m
      end
      if ok_m then return res_m end
    end
    return err
  end
  return _check_pcall_packed(_pack(_raw_xpcall(fn, guarded_msgh, ...)))
end

-- Restrict user load() to text chunks only (block Lua bytecode loading)
load = function(chunk, chunkname, _mode, env)
  if env ~= nil then
    return _raw_load(chunk, chunkname, "t", env)
  end
  return _raw_load(chunk, chunkname, "t")
end

local function _budget_hook()
  _budget_remaining = _budget_remaining - 2000
  if _budget_remaining <= 0 then
    _error("byobuEngine: instruction budget exceeded", 0)
  end
  if _hook_check_time and _hook_check_time() then
    _error("byobuEngine: execution time budget exceeded", 0)
  end
end

local function _run_guarded(budget, fn, ...)
  _budget_remaining = budget
  if _sethook then
    _sethook(_budget_hook, "", 2000)
  end
  local ok, res = _raw_pcall(fn, ...)
  if _sethook then
    _sethook()
  end
  if not ok then
    _error(res, 0)
  end
  return res
end

local function _call_named(budget, name, ...)
  local fn = rawget(_G, name)
  if _type(fn) ~= "function" then
    return { __handled = false }
  end
  local res = _run_guarded(budget, fn, ...)
  return { __handled = true, __v = res }
end

local function _load_user_chunk(code)
  local chunk, err = _raw_load(code, "byobuEngine", "t")
  if not chunk then
    _error("syntax error: " .. _tostring(err), 0)
  end
  return _run_guarded(_init_budget, chunk)
end

-- Strip dangerous standard libraries & internal bootstrap globals permanently
os = nil
io = nil
package = nil
require = nil
loadfile = nil
dofile = nil
debug = nil
coroutine = nil
if string then string.dump = nil end
__byobu_check_time = nil
__byobu_init_budget = nil

return {
  load_chunk = _load_user_chunk,
  call_named = _call_named,
}
`;

function safeStringifyLogArg(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || v === null || v === undefined) {
    return String(v);
  }
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function stripNullsForLua(v: unknown, depth = 0): unknown {
  if (depth > 12 || v === null || v === undefined) return undefined;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) {
    return v.map((x) => stripNullsForLua(x, depth + 1)).filter((x) => x !== undefined);
  }
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const clean = stripNullsForLua(val, depth + 1);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
}

const FORBIDDEN_UI_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeEngineUiOverride(raw: unknown): EngineUiOverride | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: EngineUiOverride = {};
  if (Array.isArray(obj.axes)) {
    const axes: NonNullable<EngineUiOverride['axes']> = [];
    for (const item of obj.axes.slice(0, 32)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const a = item as Record<string, unknown>;
      const axisId = typeof a.id === 'string' ? a.id.trim().slice(0, 80) : '';
      if (!axisId || FORBIDDEN_UI_KEYS.has(axisId)) continue;
      const axisVis = sanitizeWorldCondition(a.visibleWhen);
      const cleanAxis: NonNullable<EngineUiOverride['axes']>[number] = {
        id: axisId,
        ...(typeof a.label === 'string' ? { label: a.label.slice(0, 120) } : {}),
        ...(a.target === 'stage' || a.target === 'character' || a.target === 'focus'
          ? { target: a.target }
          : {}),
        ...(a.dock === 'left' || a.dock === 'right' || a.dock === 'bottom' ? { dock: a.dock } : {}),
        ...(a.reveal === 'hover' || a.reveal === 'always' ? { reveal: a.reveal } : {}),
        ...(a.applyMode === 'immediate' || a.applyMode === 'confirm' ? { applyMode: a.applyMode } : {}),
        ...(typeof a.visible === 'boolean' ? { visible: a.visible } : {}),
        ...(typeof a.active === 'string' && a.active.trim() ? { active: a.active.trim().slice(0, 80) } : {}),
        ...(axisVis ? { visibleWhen: axisVis } : {}),
        ...(Array.isArray(a.surfaces)
          ? { surfaces: a.surfaces.filter((s): s is string => typeof s === 'string').slice(0, 16) as any }
          : {}),
      };
      if (Array.isArray(a.options)) {
        const opts = [];
        for (const o of a.options.slice(0, 64)) {
          if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
          const opt = o as Record<string, unknown>;
          const optId = typeof opt.id === 'string' ? opt.id.trim().slice(0, 80) : '';
          if (!optId || FORBIDDEN_UI_KEYS.has(optId)) continue;
          const optVis = sanitizeWorldCondition(opt.visibleWhen);
          const optLock = sanitizeWorldCondition(opt.lockedWhen);
          const optDis = sanitizeWorldCondition(opt.disabledWhen);
          opts.push({
            id: optId,
            label: typeof opt.label === 'string' ? opt.label.slice(0, 120) : optId,
            ...(typeof opt.image === 'string' ? { image: opt.image.slice(0, 260) } : {}),
            ...(typeof opt.actionText === 'string' ? { actionText: opt.actionText.slice(0, 1000) } : {}),
            ...(opt.locked === true ? { locked: true } : {}),
            ...(typeof opt.lockReason === 'string' ? { lockReason: opt.lockReason.slice(0, 240) } : {}),
            ...(opt.group === 'bonus' ? { group: 'bonus' as const } : opt.group === 'normal' ? { group: 'normal' as const } : {}),
            ...(optVis ? { visibleWhen: optVis } : {}),
            ...(optLock ? { lockedWhen: optLock } : {}),
            ...(optDis ? { disabledWhen: optDis } : {}),
          });
        }
        cleanAxis.options = opts;
      }
      axes.push(cleanAxis);
    }
    out.axes = axes;
  }
  if (Array.isArray(obj.buttons)) {
    const buttons: NonNullable<EngineUiOverride['buttons']> = [];
    for (const item of obj.buttons.slice(0, 32)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const b = item as Record<string, unknown>;
      const btnId = typeof b.id === 'string' ? b.id.trim().slice(0, 80) : '';
      if (!btnId || FORBIDDEN_UI_KEYS.has(btnId)) continue;
      const btnVis = sanitizeWorldCondition(b.visibleWhen);
      const btnDis = sanitizeWorldCondition(b.disabledWhen);
      buttons.push({
        id: btnId,
        label: typeof b.label === 'string' ? b.label.slice(0, 120) : btnId,
        ...(typeof b.title === 'string' ? { title: b.title.slice(0, 240) } : {}),
        ...(b.dock === 'left' || b.dock === 'right' || b.dock === 'bottom' ? { dock: b.dock } : {}),
        ...(Array.isArray(b.surfaces)
          ? { surfaces: b.surfaces.filter((s): s is string => typeof s === 'string').slice(0, 16) as any }
          : {}),
        ...(btnVis ? { visibleWhen: btnVis } : {}),
        ...(b.disabled === true ? { disabled: true } : {}),
        ...(btnDis ? { disabledWhen: btnDis } : {}),
        ...(typeof b.disabledReason === 'string' ? { disabledReason: b.disabledReason.slice(0, 240) } : {}),
        ...(typeof b.actionText === 'string' ? { actionText: b.actionText.slice(0, 1000) } : {}),
        ...(b.clearPending === true ? { clearPending: true } : {}),
      });
    }
    out.buttons = buttons;
  }
  if (Array.isArray(obj.status)) {
    const status: NonNullable<EngineUiOverride['status']> = [];
    for (const item of obj.status.slice(0, 16)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const s = item as Record<string, unknown>;
      const statId = typeof s.id === 'string' ? s.id.trim().slice(0, 80) : '';
      if (!statId || FORBIDDEN_UI_KEYS.has(statId)) continue;
      const val =
        typeof s.value === 'string' || typeof s.value === 'number' || typeof s.value === 'boolean'
          ? String(s.value).slice(0, 120)
          : '';
      status.push({
        id: statId,
        label: typeof s.label === 'string' ? s.label.slice(0, 80) : statId,
        value: val,
        kind: s.kind === 'gauge' ? 'gauge' : 'text',
        ...(typeof s.max === 'number' && Number.isFinite(s.max) && s.max > 0 ? { max: s.max } : {}),
      });
    }
    out.status = status;
  }
  return out.axes || out.buttons || out.status ? out : undefined;
}

function sanitizeJsonValue(v: unknown, depth = 0): unknown {
  if (depth > 12) return undefined;
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
    return typeof v === 'number' && !Number.isFinite(v) ? 0 : v;
  }
  if (Array.isArray(v)) {
    return v.slice(0, 256).map((x) => sanitizeJsonValue(x, depth + 1));
  }
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const clean = sanitizeJsonValue(val, depth + 1);
      if (clean !== undefined) out[k] = clean;
    }
    return out;
  }
  return undefined;
}

export async function createSandboxedLuaRuntime(
  luaCode: string,
  options: SandboxedLuaOptions = {},
): Promise<SandboxedLuaRuntime> {
  if (typeof luaCode !== 'string' || !luaCode.trim()) {
    throw Error('byobuEngine: Lua コードが空です。');
  }
  const byteLen = new TextEncoder().encode(luaCode).byteLength;
  if (byteLen > MAX_BYOBU_ENGINE_LUA_BYTES) {
    throw Error(`byobuEngine: Lua コードが上限（${MAX_BYOBU_ENGINE_LUA_BYTES} bytes）を超えています。`);
  }

  const memoryMaxBytes = options.memoryMaxBytes ?? DEFAULT_ENGINE_MEMORY_MAX_BYTES;
  const instructionBudget = options.instructionBudget ?? DEFAULT_ENGINE_INSTRUCTION_BUDGET;
  const timeoutMs = options.timeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS;

  const factory = new LuaFactory(options.wasmUrl);
  const engine: LuaEngine = await factory.createEngine({
    openStandardLibs: true,
    traceAllocations: true,
    enableProxy: false,
    functionTimeout: timeoutMs,
  });
  engine.global.setMemoryMax(memoryMaxBytes);

  let closed = false;
  let assetSet = new Set<string>(options.assetList ?? []);
  let currentLogs: string[] = [];
  let currentDeadlineMs = Number.POSITIVE_INFINITY;
  let currentRng = createDeterministicRng(1);

  // Per-call FUF shim mutable state
  let fufVars: Record<string, string> = {};
  let fufMessages: FufChatMessageView[] = [];
  let fufEvents: FufHostEvent[] = [];

  const pushLog = (...args: unknown[]) => {
    if (currentLogs.length >= MAX_LOGS_PER_CALL) return;
    const line = args.map(safeStringifyLogArg).join(' ').slice(0, MAX_LOG_CHARS);
    currentLogs.push(line);
  };

  // Expose time budget check before bootstrap hides it inside closure
  engine.global.set('__byobu_check_time', () => performance.now() > currentDeadlineMs);
  engine.global.set('__byobu_init_budget', instructionBudget * 2);

  // Expose minimal `host` table for native byobuEngine scripts
  engine.global.set('host', {
    assetExists: (name: unknown) => typeof name === 'string' && assetSet.has(name),
    log: (...args: unknown[]) => pushLog(...args),
    rng: () => currentRng(),
  });

  // Expose lightweight json.encode / json.decode helper (common in RisuAI / Lua scripts)
  engine.global.set('json', {
    encode: (val: unknown) => JSON.stringify(sanitizeJsonValue(val) ?? null),
    decode: (str: unknown) => {
      if (typeof str !== 'string') return null;
      return JSON.parse(str);
    },
  });

  // Expose the 9 thin RisuAI FUF shim host functions
  engine.global.set('getChatVar', (_triggerId: unknown, key: unknown) => {
    const k = String(key ?? '');
    return Object.hasOwn(fufVars, k) ? fufVars[k] : '';
  });
  engine.global.set('setChatVar', (_triggerId: unknown, key: unknown, val: unknown) => {
    const k = String(key ?? '');
    if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
    fufVars[k] = val === null || val === undefined ? '' : String(val);
    return true;
  });
  engine.global.set('getChatLength', (_triggerId: unknown) => fufMessages.length);
  engine.global.set('getChatData', (_triggerId: unknown, idx: unknown) => {
    const i = Math.trunc(Number(idx));
    if (!Number.isFinite(i) || i < 0 || i >= fufMessages.length) return '';
    return fufMessages[i].data;
  });
  engine.global.set('getChatRole', (_triggerId: unknown, idx: unknown) => {
    const i = Math.trunc(Number(idx));
    if (!Number.isFinite(i) || i < 0 || i >= fufMessages.length) return '';
    return fufMessages[i].role;
  });
  engine.global.set('setChat', (_triggerId: unknown, idx: unknown, data: unknown) => {
    const i = Math.trunc(Number(idx));
    const text = String(data ?? '');
    if (Number.isFinite(i) && i >= 0 && i < fufMessages.length) {
      fufMessages[i] = { ...fufMessages[i], data: text };
    }
    fufEvents.push({ type: 'setChat', index: i, data: text });
    return true;
  });
  engine.global.set('addChat', (_triggerId: unknown, role: unknown, data: unknown) => {
    const r: 'user' | 'char' = String(role) === 'user' ? 'user' : 'char';
    const text = String(data ?? '');
    fufMessages.push({ role: r, data: text });
    fufEvents.push({ type: 'addChat', role: r, data: text });
    return true;
  });
  engine.global.set('sendChat', (_triggerId: unknown, text?: unknown) => {
    if (typeof text === 'string' && text.length > 0) {
      fufEvents.push({ type: 'sendChat', data: text });
    } else {
      fufEvents.push({ type: 'sendChat' });
    }
    return true;
  });
  engine.global.set('reloadDisplay', (_triggerId: unknown) => {
    fufEvents.push({ type: 'reloadDisplay' });
    return true;
  });

  // Override print to capture into host logs
  engine.global.set('print', (...args: unknown[]) => {
    pushLog(...args);
    return true;
  });

  let callNamed: (
    budget: number,
    name: string,
    ...args: unknown[]
  ) => { __handled?: boolean; __v?: unknown } | null;

  try {
    // 1. Run sandbox bootstrap (arms private hook closures & strips dangerous globals)
    const bridge = (await engine.doString(SANDBOX_BOOTSTRAP_LUA)) as {
      load_chunk: (code: string) => unknown;
      call_named: (
        budget: number,
        name: string,
        ...args: unknown[]
      ) => { __handled?: boolean; __v?: unknown } | null;
    };
    callNamed = bridge.call_named;

    // 2. Load user Lua code under instruction + time budget
    currentLogs = [];
    currentDeadlineMs = performance.now() + Math.max(timeoutMs * 4, 200);
    bridge.load_chunk(luaCode);
  } catch (e) {
    engine.global.close();
    closed = true;
    throw e instanceof Error ? e : Error(String(e));
  } finally {
    currentDeadlineMs = Number.POSITIVE_INFINITY;
  }

  const ensureOpen = () => {
    if (closed) throw Error('byobuEngine: runtime is closed');
  };

  return {
    async callHook(
      hook: EngineHookName,
      ctx: EngineCallContext,
      extraArg1?: unknown,
      extraArg2?: unknown,
    ): Promise<EngineCallResult> {
      const startedAt = performance.now();
      currentLogs = [];
      try {
        ensureOpen();
        // Reset and sync FUF shim state from the current call's snapshot so stale
        // vars from a previous session or deleted keys can never leak across calls.
        const nextFufVars: Record<string, string> = {};
        const snapVars = ctx.state?.vars;
        if (snapVars && typeof snapVars === 'object') {
          for (const [k, v] of Object.entries(snapVars)) {
            if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
            if (typeof v === 'string') nextFufVars[k] = v;
            else if (typeof v === 'number' || typeof v === 'boolean') nextFufVars[k] = String(v);
          }
        }
        fufVars = nextFufVars;
        fufMessages = [];
        fufEvents = [];
        currentRng = createDeterministicRng(ctx.seed ?? 1);
        currentDeadlineMs = performance.now() + timeoutMs;

        const args: unknown[] = [stripNullsForLua(ctx) ?? {}];
        if (extraArg1 !== undefined) args.push(stripNullsForLua(extraArg1));
        if (extraArg2 !== undefined) args.push(stripNullsForLua(extraArg2));

        const wrapped = callNamed(instructionBudget, hook, ...args);
        const elapsedMs = performance.now() - startedAt;
        if (!wrapped || !wrapped.__handled) {
          return {
            ok: true,
            handled: false,
            logs: currentLogs.slice(),
            elapsedMs,
          };
        }
        const rawResult = wrapped.__v;
        if (rawResult === null || rawResult === undefined) {
          return {
            ok: true,
            handled: false,
            logs: currentLogs.slice(),
            elapsedMs,
          };
        }

        const clean = sanitizeJsonValue(rawResult);
        if (!clean || typeof clean !== 'object' || Array.isArray(clean)) {
          return {
            ok: true,
            handled: true,
            ...(typeof clean === 'string' ? { text: clean } : {}),
            logs: currentLogs.slice(),
            elapsedMs,
          };
        }

        const obj = clean as Record<string, unknown>;
        const rawPending =
          obj.pending && typeof obj.pending === 'object' && !Array.isArray(obj.pending)
            ? Object.fromEntries(
                Object.entries(obj.pending as Record<string, unknown>)
                  .filter(([, v]) => typeof v === 'string')
                  .map(([k, v]) => [k, v as string]),
              )
            : undefined;
        const sanitizedUi =
          hook === 'ui' && (Array.isArray(obj.axes) || Array.isArray(obj.buttons) || Array.isArray(obj.status))
            ? sanitizeEngineUiOverride(obj)
            : obj.ui && typeof obj.ui === 'object' && !Array.isArray(obj.ui)
              ? sanitizeEngineUiOverride(obj.ui)
              : undefined;
        return {
          ok: true,
          handled: true,
          ...(typeof obj.text === 'string' ? { text: obj.text } : {}),
          ...(obj.state && typeof obj.state === 'object' && !Array.isArray(obj.state)
            ? { statePatch: obj.state as Record<string, unknown> }
            : {}),
          ...(rawPending && Object.keys(rawPending).length > 0 ? { pendingPatch: rawPending } : {}),
          ...(sanitizedUi ? { ui: sanitizedUi } : {}),
          ...(obj.image && typeof obj.image === 'object' && !Array.isArray(obj.image)
            ? { image: obj.image as EngineImageDecision }
            : {}),
          ...(typeof obj.asset === 'string' && hook === 'image'
            ? {
                image: {
                  asset: obj.asset,
                  ...(Array.isArray(obj.fallbacks)
                    ? { fallbacks: obj.fallbacks.filter((x): x is string => typeof x === 'string') }
                    : {}),
                },
              }
            : {}),
          ...(typeof obj.send === 'string' ? { send: obj.send } : {}),
          ...(obj.clearPending === true ? { clearPending: true } : {}),
          logs: currentLogs.slice(),
          elapsedMs,
        };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          logs: currentLogs.slice(),
          elapsedMs: performance.now() - startedAt,
        };
      } finally {
        currentDeadlineMs = Number.POSITIVE_INFINITY;
      }
    },

    async callFufHook(hook: FufHookName, payload: FufCallPayload): Promise<EngineCallResult> {
      const startedAt = performance.now();
      currentLogs = [];
      try {
        ensureOpen();
        fufVars = { ...payload.vars };
        fufMessages = payload.messages.map((m) => ({ role: m.role, data: m.data }));
        fufEvents = [];
        currentRng = createDeterministicRng(payload.seed ?? 1);
        currentDeadlineMs = performance.now() + timeoutMs;

        const wrapped =
          hook === 'onButtonClick'
            ? callNamed(instructionBudget, hook, 'byobu', payload.buttonCode ?? '', payload.draft ?? '')
            : callNamed(instructionBudget, hook, 'byobu');

        if (!wrapped || !wrapped.__handled) {
          return {
            ok: true,
            handled: false,
            logs: currentLogs.slice(),
            elapsedMs: performance.now() - startedAt,
          };
        }

        return {
          ok: true,
          handled: true,
          logs: currentLogs.slice(),
          elapsedMs: performance.now() - startedAt,
          fufVars: { ...fufVars },
          fufEvents: fufEvents.slice(),
        };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
          logs: currentLogs.slice(),
          elapsedMs: performance.now() - startedAt,
        };
      } finally {
        currentDeadlineMs = Number.POSITIVE_INFINITY;
      }
    },

    updateAssets(assetList: ReadonlyArray<string>) {
      assetSet = new Set<string>(assetList);
    },

    close() {
      if (closed) return;
      closed = true;
      try {
        engine.global.close();
      } catch {
        // ignore
      }
    },
  };
}

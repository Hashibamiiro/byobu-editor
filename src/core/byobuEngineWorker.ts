/**
 * Phase 5.1: Dedicated Web Worker hosting a single sandboxed Lua 5.4 (wasmoon) instance.
 * Loaded lazily ONLY when a work has extensions.byobuEngine AND the user explicitly granted consent.
 */

import wasmUrl from 'wasmoon/dist/glue.wasm?url';
import {
  createSandboxedLuaRuntime,
  type FufCallPayload,
  type SandboxedLuaRuntime,
} from './byobuEngineRuntime';
import type {
  EngineCallContext,
  EngineCallResult,
  EngineHookName,
  FufHookName,
} from './byobuEngineProtocol';

type WorkerRequest =
  | {
      id: number;
      type: 'load';
      lua: string;
      assetList: string[];
      instructionBudget?: number;
      timeoutMs?: number;
      memoryMaxBytes?: number;
    }
  | {
      id: number;
      type: 'call';
      hook: EngineHookName;
      ctx: EngineCallContext;
      extraArg1?: unknown;
      extraArg2?: unknown;
    }
  | {
      id: number;
      type: 'fuf';
      hook: FufHookName;
      payload: FufCallPayload;
    }
  | {
      id: number;
      type: 'updateAssets';
      assetList: string[];
    }
  | {
      id: number;
      type: 'dispose';
    };

type WorkerResponse =
  | { id: number; ok: true; result?: EngineCallResult }
  | { id: number; ok: false; error: string };

let runtime: SandboxedLuaRuntime | null = null;

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  const reply = (res: WorkerResponse) => {
    (self as unknown as { postMessage: (v: WorkerResponse) => void }).postMessage(res);
  };

  try {
    if (msg.type === 'dispose') {
      runtime?.close();
      runtime = null;
      reply({ id: msg.id, ok: true });
      return;
    }

    if (msg.type === 'load') {
      runtime?.close();
      runtime = null;
      runtime = await createSandboxedLuaRuntime(msg.lua, {
        wasmUrl,
        assetList: msg.assetList,
        instructionBudget: msg.instructionBudget,
        timeoutMs: msg.timeoutMs,
        memoryMaxBytes: msg.memoryMaxBytes,
      });
      reply({ id: msg.id, ok: true });
      return;
    }

    if (!runtime) {
      reply({ id: msg.id, ok: false, error: 'byobuEngine: Worker にスクリプトが読み込まれていません。' });
      return;
    }

    if (msg.type === 'updateAssets') {
      runtime.updateAssets(msg.assetList);
      reply({ id: msg.id, ok: true });
      return;
    }

    if (msg.type === 'call') {
      const result = await runtime.callHook(msg.hook, msg.ctx, msg.extraArg1, msg.extraArg2);
      reply({ id: msg.id, ok: true, result });
      return;
    }

    if (msg.type === 'fuf') {
      const result = await runtime.callFufHook(msg.hook, msg.payload);
      reply({ id: msg.id, ok: true, result });
      return;
    }
  } catch (e) {
    reply({
      id: msg.id,
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
};

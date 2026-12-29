/**
 * Phase 5.1: Main-thread manager for the single byobuEngine Lua Web Worker.
 *
 * - Lazy-instantiates the Worker only when load() is called.
 * - Serializes calls and enforces a hard wall-clock kill timeout (worker.terminate())
 *   so infinite loops or runaway scripts can never freeze the UI.
 */

import {
  hashLuaSource,
  type EngineCallContext,
  type EngineCallResult,
  type EngineHookName,
  type FufHookName,
} from './byobuEngineProtocol';
import type { FufCallPayload } from './byobuEngineRuntime';

const HARD_LOAD_TIMEOUT_MS = 3_000;
const HARD_CALL_TIMEOUT_MS = 1_200;

interface PendingReq {
  resolve: (value: { ok: true; result?: EngineCallResult } | { ok: false; error: string }) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class ByobuEngineClient {
  private worker: Worker | null = null;
  private reqSeq = 1;
  private pending = new Map<number, PendingReq>();
  private loadedKey: string | null = null;
  private queue: Promise<void> = Promise.resolve();

  private spawnWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./byobuEngineWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<{ id: number; ok: boolean; result?: EngineCallResult; error?: string }>) => {
      const msg = ev.data;
      if (!msg || typeof msg.id !== 'number') return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) {
        entry.resolve({ ok: true, result: msg.result });
      } else {
        entry.resolve({ ok: false, error: msg.error || 'byobuEngine worker error' });
      }
    };
    w.onerror = (err) => {
      this.killWorker(`byobuEngine Worker エラー: ${err.message || 'unknown error'}`);
    };
    this.worker = w;
    return w;
  }

  private killWorker(reason: string) {
    const w = this.worker;
    this.worker = null;
    this.loadedKey = null;
    if (w) {
      try {
        w.terminate();
      } catch {
        // ignore
      }
    }
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.resolve({ ok: false, error: reason });
      this.pending.delete(id);
    }
  }

  private enqueue<R>(fn: () => Promise<R>): Promise<R> {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private sendNow<T extends Record<string, unknown>>(
    payload: T,
    timeoutMs: number,
  ): Promise<{ ok: true; result?: EngineCallResult } | { ok: false; error: string }> {
    return new Promise((resolve) => {
      if (typeof Worker === 'undefined') {
        resolve({ ok: false, error: 'この環境では Web Worker が利用できません。' });
        return;
      }
      const w = this.spawnWorker();
      const id = this.reqSeq++;
      const timer = setTimeout(() => {
        this.killWorker(`byobuEngine: 実行タイムアウト（${timeoutMs}ms）により Worker を強制終了しました。`);
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      w.postMessage({ ...payload, id });
    });
  }

  private post<T extends Record<string, unknown>>(
    payload: T,
    timeoutMs: number,
  ): Promise<{ ok: true; result?: EngineCallResult } | { ok: false; error: string }> {
    return this.enqueue(() => this.sendNow(payload, timeoutMs));
  }

  async ensureLoaded(workId: string, lua: string, assetList: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
    const key = `${workId}::${hashLuaSource(lua)}`;
    return this.enqueue(async () => {
      if (this.worker && this.loadedKey === key) {
        const upd = await this.sendNow({ type: 'updateAssets', assetList }, HARD_CALL_TIMEOUT_MS);
        if (upd.ok) return { ok: true as const };
        this.loadedKey = null;
      }
      const res = await this.sendNow(
        {
          type: 'load',
          lua,
          assetList,
        },
        HARD_LOAD_TIMEOUT_MS,
      );
      if (!res.ok) {
        this.loadedKey = null;
        return { ok: false as const, error: res.error };
      }
      this.loadedKey = key;
      return { ok: true as const };
    });
  }

  async callHook(
    hook: EngineHookName,
    ctx: EngineCallContext,
    extraArg1?: unknown,
    extraArg2?: unknown,
  ): Promise<EngineCallResult> {
    const res = await this.post(
      { type: 'call', hook, ctx, extraArg1, extraArg2 },
      HARD_CALL_TIMEOUT_MS,
    );
    if (!res.ok) {
      return { ok: false, error: res.error, logs: [], elapsedMs: 0 };
    }
    return (
      res.result ?? {
        ok: true,
        handled: false,
        logs: [],
        elapsedMs: 0,
      }
    );
  }

  async callFufHook(hook: FufHookName, payload: FufCallPayload): Promise<EngineCallResult> {
    const res = await this.post({ type: 'fuf', hook, payload }, HARD_CALL_TIMEOUT_MS);
    if (!res.ok) {
      return { ok: false, error: res.error, logs: [], elapsedMs: 0 };
    }
    return (
      res.result ?? {
        ok: true,
        handled: false,
        logs: [],
        elapsedMs: 0,
      }
    );
  }

  dispose() {
    this.killWorker('byobuEngine disposed');
  }
}

export const byobuEngineClient = new ByobuEngineClient();

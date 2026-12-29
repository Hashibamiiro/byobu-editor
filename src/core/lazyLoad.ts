export type LazyLoader<T> = {
  load: () => Promise<T>;
  preload: () => void;
  peek: () => T | null;
  reset: () => void;
};

// Coalesce imports, cache successes, and let failures or stale attempts be retried.
export function createLazyLoader<T>(loader: () => Promise<T>): LazyLoader<T> {
  let loaded: T | null = null;
  let pending: Promise<T> | null = null;
  let generation = 0;

  function reset() {
    if (loaded !== null) return;
    generation++;
    pending = null;
  }

  function load(): Promise<T> {
    if (loaded !== null) return Promise.resolve(loaded);
    if (pending) return pending;
    const current = generation;
    let request: Promise<T>;
    request = loader().then(
      (value) => {
        if (current === generation && pending === request) {
          loaded = value;
          pending = null;
        }
        return value;
      },
      (error) => {
        if (current === generation && pending === request) pending = null;
        throw error;
      },
    );
    pending = request;
    return request;
  }

  function preload() { void load().catch(() => {}); }
  function peek() { return loaded; }

  return {load, preload, peek, reset};
}

/** Convert raw English chunk/network errors from lazy imports into clear Japanese guidance. */
export function formatLazyError(err: unknown, feature?: string): string {
  if (err instanceof Error && err.message && /[\u3040-\u30ff\u4e00-\u9fff]/.test(err.message)) {
    return err.message;
  }
  const label = typeof feature === 'string' && feature.trim() ? feature.trim() : '機能';
  return `${label}の読み込みに失敗しました。通信状況や再読み込みを確認してください。`;
}

import React, { useEffect, useRef, useSyncExternalStore } from 'react';
import { t, useLanguage } from '../i18n/runtime';
import {
  createByobuInkEngine,
  INK_STORAGE_KEY,
  readStoredInkEnabled,
  writeStoredInkEnabled,
} from './byobuInkEngine';
import './byobuInk.css';

let inkEnabled = readStoredInkEnabled();
const inkListeners = new Set<() => void>();

function emitInkChange() {
  for (const listener of [...inkListeners]) {
    try {
      listener();
    } catch {
      /* one broken subscriber must not stop the toggle */
    }
  }
}

function subscribeInk(listener: () => void): () => void {
  inkListeners.add(listener);
  return () => {
    inkListeners.delete(listener);
  };
}

function getInkSnapshot(): boolean {
  return inkEnabled;
}

/** Persists the on/off state and keeps every mounted ink view in sync. */
export function setInkCoverEnabled(next: boolean): void {
  inkEnabled = !!next;
  writeStoredInkEnabled(inkEnabled);
  emitInkChange();
}

export function useInkCoverEnabled(): readonly [boolean, () => void] {
  const enabled = useSyncExternalStore(subscribeInk, getInkSnapshot, getInkSnapshot);
  const toggle = React.useCallback(() => setInkCoverEnabled(!inkEnabled), []);
  return [enabled, toggle] as const;
}

// Keep multiple tabs/windows in sync with the persisted preference.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== INK_STORAGE_KEY) return;
    const next = readStoredInkEnabled();
    if (next === inkEnabled) return;
    inkEnabled = next;
    emitInkChange();
  });
}

/**
 * Square water-drop toggle. Intended to sit immediately left of the shelf's
 * day/night paper buttons and keep the same 32px control height.
 */
export const ByobuInkToggle: React.FC<{ className?: string }> = ({ className }) => {
  useLanguage();
  const [enabled, toggle] = useInkCoverEnabled();
  const label = enabled ? t('墨のアニメーションを隠す') : t('墨のアニメーションを表示');
  return (
    <button
      type="button"
      className={`byobu-ink-toggle${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={enabled}
      data-byobu-ink-toggle
      data-ink-enabled={enabled ? 'true' : 'false'}
      onClick={toggle}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M12 3.2c3.6 4.8 6.7 8.4 6.7 12.3a6.7 6.7 0 0 1-13.4 0c0-3.9 3.1-7.5 6.7-12.3Z" />
        <path d="M9.1 14.6a2.9 2.9 0 0 0 2.9 2.9" opacity=".7" />
      </svg>
    </button>
  );
};

/**
 * Fixed shelf background layer: ink canvas plus the grain/fiber paper texture.
 * Unmounting or turning the toggle off removes every listener and RC frame.
 */
export const ByobuInkLayer: React.FC = () => {
  const [enabled] = useInkCoverEnabled();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!enabled || !canvas) return;
    const engine = createByobuInkEngine(canvas);
    return () => engine.destroy();
  }, [enabled]);

  return (
    <>
      <canvas
        ref={canvasRef}
        className="byobu-ink-canvas"
        aria-hidden="true"
        data-byobu-ink-canvas
        data-ink-enabled={enabled ? 'true' : 'false'}
      />
      {enabled ? (
        <>
          <div className="byobu-ink-grain" aria-hidden="true" data-byobu-ink-grain />
          <div className="byobu-ink-fiber" aria-hidden="true" data-byobu-ink-fiber />
        </>
      ) : null}
    </>
  );
};

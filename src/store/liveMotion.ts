import { useSyncExternalStore } from 'react';

/**
 * Whether figures breathe and blink in this browser. Whoever has asked the system for less motion
 * gets still ones, unless they want these all the same: phones also ask for it to save power.
 */
const KEY = 'byobu.liveSprites', ANYWAY = 'byobu.liveSpritesAnyway';
const calm = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
let on = read(KEY) !== 'off', anyway = read(ANYWAY) === 'on';
const listeners = new Set<() => void>();
const tell = () => { for (const l of [...listeners]) l(); };
calm?.addEventListener?.('change', tell);

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const keep = (key: string, value: boolean) => { try { localStorage.setItem(key, value ? 'on' : 'off'); } catch { /* for as long as the page is open */ } };
export function setLiveSprites(next: boolean): void { on = next; keep(KEY, next); tell(); }
export function setLiveAnyway(next: boolean): void { anyway = next; keep(ANYWAY, next); tell(); }
export const useLiveChoice = (): { on: boolean; calm: boolean; anyway: boolean } => ({
  on: useSyncExternalStore(subscribe, () => on, () => false),
  calm: useSyncExternalStore(subscribe, () => !!calm?.matches, () => false),
  anyway: useSyncExternalStore(subscribe, () => anyway, () => false),
});
export const useLiveSprites = (): boolean => { const c = useLiveChoice(); return c.on && (!c.calm || c.anyway); };

import { create } from 'zustand';
import { browserLocalStorage } from '../core/browserLocalStorage';

declare const __BYOBU_VERSION__: string;
declare const __BYOBU_PWA__: boolean;
export const VERSION: string = __BYOBU_VERSION__;
export const OFFERED: boolean = __BYOBU_PWA__;

type InstallPrompt = Event & { prompt(): Promise<unknown> };
type Pwa = {
  /** This page, at this address and in this browser, can be kept at all. */
  can: boolean;
  on: boolean;
  state: 'off' | 'getting' | 'ready' | 'failed';
  /** The version that is waiting to be used. */
  next: string | null;
  /** Another window has gone on to a newer version. */
  replaced: boolean;
  later: boolean;
  install: InstallPrompt | null;
};
const KEY = 'byobu.offline', built = import.meta.env.PROD;
const here = (): string => new URL('./', document.baseURI).href;
const worker = (): ServiceWorkerContainer | null => (built && /^https?:$/.test(location.protocol) && typeof isSecureContext !== 'undefined' && isSecureContext && 'serviceWorker' in navigator && typeof caches !== 'undefined' ? navigator.serviceWorker : null);
const saved = (): string | null => { try { return browserLocalStorage()?.getItem(KEY) ?? null; } catch { return null; } };
/** Only for those who have asked for it. */
const wanted = (): boolean => saved() === 'on';

export const usePwa = create<Pwa>(() => ({ can: false, on: false, state: 'off', next: null, replaced: false, later: false, install: null }));
const set = usePwa.setState, HOUR = 3_600_000;
let kept: ServiceWorkerRegistration | null = null, asked = false, looked = 0, turn = 0;
let line: Promise<unknown> = Promise.resolve();

const tell = (sw: ServiceWorker, type: string, ms: number): Promise<unknown> => new Promise((resolve) => { const { port1, port2 } = new MessageChannel(); const t = setTimeout(() => resolve(undefined), ms); port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); }; sw.postMessage({ type }, [port2]); });
const offer = async (sw: ServiceWorker): Promise<void> => { const next = String((await tell(sw, 'version', 2000)) ?? ''); if (kept?.waiting === sw && usePwa.getState().next !== next) set({ next, later: false }); };
/** That there is a worker says nothing of the files: a browser may have thrown them away. It looks for itself, and gets what is missing. */
async function check(sw: ServiceWorker): Promise<void> {
  const mine = turn, whole = await tell(sw, 'fill', 900_000);
  if (mine === turn && usePwa.getState().on) set({ state: whole === true ? 'ready' : 'failed' });
}
/** Another version has taken over. This window is opened anew once, if that was asked for here; an editor may still say no. */
function takenOver(): void {
  set({ replaced: true });
  if (!asked) return;
  asked = false; location.reload();
}
function watch(reg: ServiceWorkerRegistration): void {
  if (reg.active && usePwa.getState().state !== 'ready') void check(reg.active);
  if (reg.waiting && reg.active) void offer(reg.waiting);
  if (kept === reg) return;
  kept = reg;
  const follow = (sw: ServiceWorker | null) => {
    const newer = !!reg.active;
    sw?.addEventListener('statechange', () => {
      if (kept !== reg) return;
      if (sw.state === 'installed' && newer) void offer(sw);
      // Also for a window the worker does not serve, as the one it was first asked for in: there is no `controllerchange` in it.
      if (sw.state === 'activated') { if (newer) takenOver(); else void check(sw); }
      if (sw.state === 'redundant' && !newer) set({ state: 'failed' });
    });
  };
  follow(reg.installing); follow(reg.waiting); reg.addEventListener('updatefound', () => follow(reg.installing));
}
async function keep(): Promise<void> {
  const sw = worker(); if (!sw) return;
  try { watch(await sw.register(new URL('sw.js', here()), { scope: here(), updateViaCache: 'none' })); looked = Date.now(); } catch {
    const old = await sw.getRegistration(here()).catch(() => undefined);
    // Without a network it cannot be asked for, and is there all the same.
    if (old?.active && old.scope === here()) watch(old); else set({ state: 'failed' });
  }
}
async function drop(): Promise<void> {
  kept = null;
  const reg = await worker()?.getRegistration(here());
  if (reg?.scope === here()) { for (const sw of [reg.installing, reg.waiting, reg.active]) sw?.postMessage({ type: 'stop' }); await reg.unregister(); }
  for (const k of await caches.keys()) if (k.startsWith(`byobu-app|${here()}|`)) await caches.delete(k);
}
/** One after the other, and always to what is wanted by then: it may have been changed while something was being waited for. */
const settle = (): Promise<unknown> => (line = line.then(() => (usePwa.getState().on ? keep() : drop())).catch(() => {}));
const change = (on: boolean): Promise<unknown> => { turn += 1; set({ on, next: null, state: on ? 'getting' : 'off' }); return settle(); };

export function startPwa(): void {
  const sw = worker(); if (!sw) return;
  if (!__BYOBU_PWA__) { void drop().catch(() => {}); return; }
  const before = sw.controller, on = wanted();
  set({ can: true, on, state: on ? 'getting' : 'off' });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set({ install: e as InstallPrompt }); });
  window.addEventListener('appinstalled', () => set({ install: null }));
  window.addEventListener('storage', (e) => { if ((e.key === KEY || e.key === null) && wanted() !== usePwa.getState().on) void change(wanted()); });
  sw.addEventListener('controllerchange', () => { if (before || asked) takenOver(); });
  // Left over when a window was closed too soon, or its settings were deleted.
  if (!on) { void settle(); } else if (before) { before.postMessage({ type: 'opened', stamp: VERSION }); void check(before); }
  // A window may be open for days.
  const look = () => { if (document.visibilityState === 'visible' && kept && Date.now() - looked > HOUR) { looked = Date.now(); kept.update().catch(() => {}); } };
  document.addEventListener('visibilitychange', look); setInterval(look, HOUR / 4);
  if (!on) return;
  // After the app itself, which needs the network first.
  const go = () => setTimeout(() => { if (usePwa.getState().on && !kept) void settle(); }, 1500);
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
}
export async function setOffline(on: boolean): Promise<void> {
  try { browserLocalStorage()?.setItem(KEY, on ? 'on' : 'off'); } catch { /* for this time only */ }
  await change(on);
}
/** The window is opened anew with the version that waits. An editor with something unsaved in it asks first, as always. */
export function useNext(): void {
  const sw = kept?.waiting; if (!sw) { location.reload(); return; }
  asked = true; sw.postMessage({ type: 'use' });
}
/** `broken`: there is one, and it could not be had whole. */
export async function lookForNext(): Promise<'newest' | 'found' | 'broken' | 'no'> {
  if (!kept) await settle();
  const reg = kept as ServiceWorkerRegistration | null; if (!reg) return 'no';
  try { await reg.update(); looked = Date.now(); } catch { return 'no'; }
  const sw = reg.installing;
  if (sw) await new Promise<void>((done) => { const see = () => { if (sw.state !== 'installing') done(); }; sw.addEventListener('statechange', see); see(); });
  return reg.waiting ? 'found' : sw ? 'broken' : 'newest';
}
export async function installApp(): Promise<void> { const e = usePwa.getState().install; if (!e) return; set({ install: null }); await e.prompt().catch(() => {}); }
export const asApp = (): boolean => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** There the app on the home screen has a storage of its own. */
export const onApplePhone = (): boolean => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

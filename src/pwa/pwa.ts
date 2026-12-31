import { create } from 'zustand';
import { browserLocalStorage } from '../core/browserLocalStorage';
import { BEFORE, isAsked, isOurs, keepAsked, nameFor } from './asked';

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
const built = import.meta.env.PROD;
const here = (): string => new URL('./', document.baseURI).href;
const worker = (): ServiceWorkerContainer | null => (built && /^https?:$/.test(location.protocol) && typeof isSecureContext !== 'undefined' && isSecureContext && 'serviceWorker' in navigator && typeof caches !== 'undefined' ? navigator.serviceWorker : null);
/** Only for those who have asked for it. */
const wanted = (): boolean => isAsked(browserLocalStorage(), here());

export const usePwa = create<Pwa>(() => ({ can: false, on: false, state: 'off', next: null, replaced: false, later: false, install: null }));
const set = usePwa.setState, HOUR = 3_600_000;
let kept: ServiceWorkerRegistration | null = null, asked = false, looked = 0, turn = 0;
let line: Promise<unknown> = Promise.resolve();
const followed = new WeakSet<object>(), isOn = (): boolean => usePwa.getState().on;

const tell = (sw: ServiceWorker, type: string, ms: number): Promise<unknown> => new Promise((resolve) => { const { port1, port2 } = new MessageChannel(); const t = setTimeout(() => resolve(undefined), ms); port1.onmessage = (e) => { clearTimeout(t); resolve(e.data); }; sw.postMessage({ type }, [port2]); });
const offer = async (sw: ServiceWorker): Promise<void> => { const next = String((await tell(sw, 'version', 2000)) ?? ''); if (kept?.waiting === sw && usePwa.getState().next !== next) set({ next, later: false }); };
/** That there is a worker says nothing of the files: a browser may have thrown them away. It looks for itself, and gets what is missing. */
function check(sw: ServiceWorker): void {
  const mine = turn, { port1, port2 } = new MessageChannel(), say = (whole: unknown) => { if (mine === turn && isOn()) set({ state: whole === true ? 'ready' : 'failed' }); };
  // On a very slow line the answer may still come after it was given up.
  const t = setTimeout(say, 900_000, false);
  port1.onmessage = (e) => { clearTimeout(t); say(e.data); }; sw.postMessage({ type: 'fill' }, [port2]);
}
/** Another version has taken over. This window is opened anew once, if that was asked for here; an editor may still say no. */
function takenOver(): void {
  set({ replaced: true });
  if (!asked) return;
  asked = false; location.reload();
}
function watch(reg: ServiceWorkerRegistration): void {
  if (reg.active && usePwa.getState().state !== 'ready') check(reg.active);
  if (reg.waiting && reg.active) void offer(reg.waiting);
  kept = reg;
  // Turned off and on again, it may be the very same one.
  const follow = (sw: ServiceWorker | null) => {
    if (!sw || followed.has(sw)) return;
    followed.add(sw);
    const newer = !!reg.active;
    sw.addEventListener('statechange', () => {
      if (kept !== reg || !isOn()) return;
      if (sw.state === 'installed' && newer) void offer(sw);
      // Also for a window the worker does not serve, as the one it was first asked for in: there is no `controllerchange` in it.
      if (sw.state === 'activated') { if (newer) takenOver(); else check(sw); }
      if (sw.state === 'redundant' && !newer) set({ state: 'failed' });
    });
  };
  follow(reg.installing); follow(reg.waiting);
  if (followed.has(reg)) return;
  followed.add(reg); reg.addEventListener('updatefound', () => follow(reg.installing));
}
async function keep(): Promise<void> {
  const sw = worker(); if (!sw) return;
  const there = async () => { const reg = await sw.getRegistration(here()).catch(() => undefined); return reg?.scope === here() ? reg : undefined; };
  const before = await there(); let reg: ServiceWorkerRegistration | undefined;
  // Another app looks after this very folder. It is not put out.
  if (!before || isOurs(before, here())) {
    // Without a network it cannot be asked for, and is there all the same.
    try { reg = await sw.register(new URL('sw.js', here()), { scope: here(), updateViaCache: 'none' }); looked = Date.now(); } catch { const old = await there(); if (old?.active && isOurs(old, here())) reg = old; }
  }
  if (!isOn()) return;
  if (reg) watch(reg); else set({ state: 'failed' });
}
async function drop(): Promise<void> {
  kept = null;
  const reg = await worker()?.getRegistration(here());
  if (reg && isOurs(reg, here())) { for (const sw of [reg.installing, reg.waiting, reg.active]) sw?.postMessage({ type: 'stop' }); await reg.unregister(); }
  for (const k of await caches.keys()) if (k.startsWith(`byobu-app|${here()}|`)) await caches.delete(k);
}
/** One after the other, and always to what is wanted by then: it may have been changed while something was being waited for. */
const settle = (): Promise<unknown> => (line = line.then(() => (usePwa.getState().on ? keep() : drop())).catch(() => {}));
const change = (on: boolean): Promise<unknown> => { turn += 1; set({ on, next: null, state: on ? 'getting' : 'off' }); return settle(); };

export function startPwa(): void {
  const sw = worker(); if (!sw) return;
  if (!__BYOBU_PWA__) { void drop().catch(() => {}); return; }
  const before = sw.controller?.scriptURL === new URL('sw.js', here()).href ? sw.controller : null, on = wanted();
  // Taken over from 7.0.1, so that turning it off in another folder does not turn it off here.
  if (on) keepAsked(browserLocalStorage(), here(), true);
  set({ can: true, on, state: on ? 'getting' : 'off' });
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); set({ install: e as InstallPrompt }); });
  window.addEventListener('appinstalled', () => set({ install: null }));
  window.addEventListener('storage', (e) => { if ([nameFor(here()), BEFORE, null].includes(e.key) && wanted() !== usePwa.getState().on) void change(wanted()); });
  sw.addEventListener('controllerchange', () => { if (before || asked) takenOver(); });
  // Left over when a window was closed too soon, or its settings were deleted.
  if (!on) { void settle(); } else if (before) { before.postMessage({ type: 'opened', stamp: VERSION }); check(before); }
  // A window may be open for days.
  const look = () => { if (document.visibilityState === 'visible' && kept && Date.now() - looked > HOUR) { looked = Date.now(); kept.update().catch(() => {}); } };
  document.addEventListener('visibilitychange', look); setInterval(look, HOUR / 4);
  if (!on) return;
  // After the app itself, which needs the network first.
  const go = () => setTimeout(() => { if (usePwa.getState().on && !kept) void settle(); }, 1500);
  if (document.readyState === 'complete') go(); else window.addEventListener('load', go, { once: true });
}
/** False if the browser would not store the choice. It is not turned on then: the next time it would be gone again. */
export async function setOffline(on: boolean): Promise<boolean> {
  const stored = keepAsked(browserLocalStorage(), here(), on);
  if (stored || !on) await change(on);
  return stored;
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

/**
 * Shared stacking order for floating tool windows.
 *
 * Every open floating window registers an element here (FloatingPane, script
 * editor, look/cast/sound editors). Activation is observed with native DOM
 * listeners so clicks, drags and keyboard focus work across React portals:
 * the manager only updates inline z-index on the window roots, never moves
 * nodes between portals or into another parent.
 *
 * Blocking modals win over the active-window order. A modal rendered inside a
 * managed window (for example the script editor's unsaved-changes confirm)
 * raises that host to the top of the floating band, and any external blocking
 * modal caps the whole band below its own z-index.
 */

export const FLOATING_WINDOW_SELECTOR = [
  '.byobu-floating-pane',
  'dialog.script-editor',
  'dialog.look-editor',
  'dialog.cast-editor',
  'dialog.sound-editor',
].join(',');

const BLOCKING_MODAL_SELECTOR = 'dialog[open][aria-modal="true"], [role="alertdialog"][aria-modal="true"], .script-confirm, .settings-shade, [data-asr-modal]';
const EXTERNAL_MODAL_SELECTOR = '.settings-shade, [data-asr-modal], dialog[open][aria-modal="true"], [role="alertdialog"][aria-modal="true"], .script-confirm';
const BASE_Z = 5011;
const MAX_Z = 5049; // Modals start at 5050, ASR modal 5200.
const MIN_Z = 30;

let order: HTMLElement[] = [];
let installed = false;
let modalObserver: MutationObserver | null = null;
let applying = false;
const escapeHandlers = new WeakMap<HTMLElement, () => void>();

function isElement(value: unknown): value is HTMLElement {
  return typeof HTMLElement !== 'undefined' && value instanceof HTMLElement;
}

function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement) || !el.isConnected) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  return el.getClientRects().length > 0;
}

function resolveModalZ(el: Element): number | null {
  let node: Element | null = el;
  while (node && node !== document.documentElement) {
    if (node instanceof HTMLElement) {
      const style = getComputedStyle(node);
      if (style.position !== 'static') {
        const z = Number.parseInt(style.zIndex, 10);
        if (Number.isFinite(z)) return z;
      }
    }
    node = node.parentElement;
  }
  return null;
}

function install(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  const activateFromEvent = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const win = target.closest(FLOATING_WINDOW_SELECTOR);
    if (isElement(win)) activate(win);
  };
  document.addEventListener('pointerdown', activateFromEvent, true);
  document.addEventListener('mousedown', activateFromEvent, true);
  document.addEventListener('touchstart', activateFromEvent, {capture: true, passive: true});
  document.addEventListener('click', activateFromEvent, true);
  document.addEventListener('focusin', activateFromEvent, true);
  document.addEventListener('focus', activateFromEvent, true);

  modalObserver = new MutationObserver(records => {
    let refresh = false;
    for (const record of records) {
      if (record.type === 'attributes') {
        const target = record.target;
        if (target instanceof Element && (
          target.matches(BLOCKING_MODAL_SELECTOR)
          || target.matches('dialog')
          || Boolean(target.closest(BLOCKING_MODAL_SELECTOR))
        )) {
          refresh = true;
        }
        continue;
      }
      if (record.type !== 'childList') continue;
      for (const node of Array.from(record.addedNodes)) {
        if (!(node instanceof Element)) continue;
        if (node.matches(BLOCKING_MODAL_SELECTOR) || node.querySelector(BLOCKING_MODAL_SELECTOR)) refresh = true;
        if (node.matches(FLOATING_WINDOW_SELECTOR) && !order.includes(node as HTMLElement)) {
          registerFloatingWindow(node as HTMLElement);
          refresh = false;
        }
      }
      for (const node of Array.from(record.removedNodes)) {
        if (!(node instanceof Element)) continue;
        if (node.matches(BLOCKING_MODAL_SELECTOR) || node.querySelector(BLOCKING_MODAL_SELECTOR)) refresh = true;
      }
    }
    const stale = order.filter(el => !el.isConnected);
    if (stale.length) {
      for (const el of stale) order = order.filter(item => item !== el);
      refresh = true;
    }
    if (refresh) applyZ();
  });
  modalObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['open', 'style', 'class', 'hidden', 'aria-hidden'],
  });
}

function applyZ(): void {
  if (applying || typeof document === 'undefined') return;
  applying = true;
  try {
    const windows = order.filter(el => el.isConnected);
    if (!windows.length) return;

    const hosts = new Set<HTMLElement>();
    for (const win of windows) {
      if (Array.from(win.querySelectorAll(BLOCKING_MODAL_SELECTOR)).some(isVisible)) hosts.add(win);
    }

    let ceiling = MAX_Z;
    for (const modal of Array.from(document.querySelectorAll(EXTERNAL_MODAL_SELECTOR))) {
      if (!isVisible(modal)) continue;
      const host = modal.closest(FLOATING_WINDOW_SELECTOR);
      if (host && order.includes(host as HTMLElement)) {
        hosts.add(host as HTMLElement);
        continue;
      }
      const z = resolveModalZ(modal);
      if (z !== null && z > 0) ceiling = Math.min(ceiling, z - 1);
    }

    const hostList = windows.filter(win => hosts.has(win));
    const normal = windows.filter(win => !hosts.has(win));
    let normalCeiling = ceiling;
    if (hostList.length) {
      // Reserve the top slots for blocking-modal hosts.
      let hostZ = Math.max(MIN_Z, ceiling - hostList.length + 1);
      for (const host of hostList) {
        if (host.style.zIndex !== String(hostZ)) host.style.zIndex = String(hostZ);
        hostZ += 1;
      }
      normalCeiling = Math.min(normalCeiling, Math.max(MIN_Z, ceiling - hostList.length));
    }
    if (normal.length) {
      const base = Math.max(MIN_Z, Math.min(BASE_Z, normalCeiling - (normal.length - 1)));
      normal.forEach((win, index) => {
        const z = base + index;
        if (win.style.zIndex !== String(z)) win.style.zIndex = String(z);
      });
    }
  } finally {
    applying = false;
  }
}

function activate(el: HTMLElement | null): void {
  if (!el || typeof document === 'undefined') return;
  install();
  if (!order.includes(el)) {
    order.push(el);
  } else if (order[order.length - 1] !== el) {
    order = order.filter(item => item !== el);
    order.push(el);
  }
  applyZ();
}

/** Register a floating window and bring it to the front (used on open/mount). */
export function registerFloatingWindow(el: HTMLElement | null): () => void {
  if (!el) return () => {};
  install();
  if (!order.includes(el)) order.push(el);
  activate(el);
  return () => {
    order = order.filter(item => item !== el);
    applyZ();
  };
}

/** Bring an already registered window to the front (e.g. restore from minimized). */
export function activateFloatingWindow(el: HTMLElement | null): void {
  activate(el);
}

/**
 * Register this window's Escape handler. The topmost visible floating window
 * owns the key, so child windows (for example the lore translation window)
 * can consume Escape before the script editor closes its parent.
 */
export function registerFloatingEscape(el: HTMLElement | null, handler: () => void): () => void {
  if (!el || typeof handler !== 'function') return () => {};
  const wrapped = () => handler();
  escapeHandlers.set(el, wrapped);
  return () => {
    if (escapeHandlers.get(el) === wrapped) escapeHandlers.delete(el);
  };
}

/** Last registered, connected and visible floating window. */
export function topFloatingWindow(): HTMLElement | null {
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const el = order[i];
    if (el && el.isConnected && isVisible(el)) return el;
  }
  return null;
}

/**
 * The window Escape belongs to: none while a modal is open over all of them, the one that
 * asks something before the others, and not one of which only a title bar without a
 * handler of its own is left.
 */
function escapeWindow(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const modal of Array.from(document.querySelectorAll(EXTERNAL_MODAL_SELECTOR))) {
    if (modal.matches('[data-asr-minimized="true"]') || !isVisible(modal)) continue;
    const host = modal.closest(FLOATING_WINDOW_SELECTOR);
    if (!host || !order.includes(host as HTMLElement)) return null;
  }
  const windows = order.filter(el => el.isConnected && isVisible(el)
    && (escapeHandlers.has(el) || !el.classList.contains('byobu-floating-pane--min')));
  const asking = windows.filter(el => Array.from(el.querySelectorAll(BLOCKING_MODAL_SELECTOR))
    .some(modal => !modal.matches('[data-asr-minimized="true"]') && isVisible(modal)));
  return asking[asking.length - 1] ?? windows[windows.length - 1] ?? null;
}

/** True when Escape belongs to `el` and it registered a handler for it. */
export function isTopFloatingEscape(el: HTMLElement | null): boolean {
  if (!el) return false;
  return escapeWindow() === el && escapeHandlers.has(el);
}

/**
 * Invoke the topmost floating window's Escape handler unless it is `exclude`.
 * Returns true when the key was consumed by another floating window.
 */
export function handleFloatingEscape(exclude: HTMLElement | null = null): boolean {
  const top = escapeWindow();
  if (!top || (exclude && top === exclude)) return false;
  const handler = escapeHandlers.get(top);
  if (!handler) return false;
  handler();
  return true;
}

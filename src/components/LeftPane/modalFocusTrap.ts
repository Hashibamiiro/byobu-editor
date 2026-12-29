/**
 * Focus trap + inert background for translation confirmation dialogs.
 *
 * The script editor's `.script-confirm` dialogs have scriptModalLifecycle;
 * the lore/translation confirmations live in portals or inside the panel, so
 * they use this small shared trap instead. It mirrors the same rules:
 * - background siblings become inert while the confirmation is open,
 * - Tab / Shift+Tab cycle inside the confirmation,
 * - focus that escapes is pulled back,
 * - closing restores focus to the originating field and releases inert,
 * - Escape dismisses the topmost registered confirmation.
 */
import {tabWrapIndex} from './scriptModalLifecycle';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]',
].join(',');

const dismissers = new WeakMap<HTMLElement, () => void>();

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

function isFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.closest('[inert]')) return false;
  const tabindex = el.getAttribute('tabindex');
  if (tabindex !== null && Number(tabindex) < 0) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

function focusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusable);
}

function focusEl(el: HTMLElement | null | undefined): boolean {
  if (!el || !el.isConnected) return false;
  try {
    el.focus({preventScroll: true});
  } catch {
    try { el.focus(); } catch { return false; }
  }
  return document.activeElement === el;
}

const PREFERRED_FOCUS = [
  '[data-draft-confirm-cancel]',
  '[data-lore-close-cancel]',
  '[data-lore-selection-cancel]',
  '[data-lore-change-cancel]',
  '[data-translation-confirm-cancel]',
  '[autofocus]',
];

function focusInitial(dialog: HTMLElement): void {
  for (const selector of PREFERRED_FOCUS) {
    const candidate = dialog.querySelector<HTMLElement>(selector);
    if (candidate && isFocusable(candidate)) {
      if (focusEl(candidate)) return;
    }
  }
  const items = focusableElements(dialog);
  if (items.length && focusEl(items[0])) return;
  if (!dialog.hasAttribute('tabindex')) dialog.setAttribute('tabindex', '-1');
  focusEl(dialog);
}

/** Find the topmost registered translation confirmation, if any. */
export function findOpenDraftConfirm(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[data-draft-confirm-dialog]'));
  for (let i = dialogs.length - 1; i >= 0; i -= 1) {
    if (isVisible(dialogs[i])) return dialogs[i];
  }
  return null;
}

/** Dismiss the topmost translation confirmation (used by the parent Escape handler). */
export function dismissOpenDraftConfirm(): boolean {
  const top = findOpenDraftConfirm();
  if (!top) return false;
  const dismiss = dismissers.get(top);
  if (!dismiss) return false;
  dismiss();
  return true;
}

export type DraftConfirmTrapOptions = {
  onEscape?: () => void;
  /** Focus target captured when the action was requested (before the dialog mounted). */
  returnFocus?: HTMLElement | null;
};

export function installDraftConfirmTrap(dialog: HTMLElement, options: DraftConfirmTrapOptions = {}): () => void {
  if (typeof document === 'undefined' || !dialog) return () => {};
  let disposed = false;
  const returnFocus = options.returnFocus && options.returnFocus.isConnected
    ? options.returnFocus
    : (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement) ? document.activeElement : null);
  const inertState = new Map<HTMLElement, boolean>();

  function desiredInert(top: HTMLElement): Set<HTMLElement> {
    const desired = new Set<HTMLElement>();
    let node: HTMLElement | null = top;
    while (node && node !== document.body && node !== document.documentElement) {
      const parent: HTMLElement | null = node.parentElement;
      if (!parent) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node || !(sibling instanceof HTMLElement)) continue;
        desired.add(sibling);
      }
      node = parent;
    }
    return desired;
  }

  function applyInert(active: boolean): void {
    const desired = active ? desiredInert(dialog) : new Set<HTMLElement>();
    for (const [el, original] of Array.from(inertState.entries())) {
      if (desired.has(el)) continue;
      el.inert = original;
      inertState.delete(el);
    }
    for (const el of desired) {
      if (!inertState.has(el)) inertState.set(el, el.inert);
      if (!el.inert) el.inert = true;
    }
  }

  function activeTop(): HTMLElement | null {
    const top = findOpenDraftConfirm();
    return top === dialog ? top : null;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (disposed || event.defaultPrevented || event.isComposing) return;
    if (activeTop() !== dialog) return;
    if (event.key === 'Escape') {
      if (options.onEscape) {
        event.preventDefault();
        event.stopImmediatePropagation();
        options.onEscape();
      }
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusableElements(dialog);
    if (!items.length) {
      event.preventDefault();
      focusInitial(dialog);
      return;
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const index = active ? items.indexOf(active) : -1;
    const wrap = tabWrapIndex(index, items.length, event.shiftKey);
    event.preventDefault();
    if (wrap !== null) {
      focusEl(items[wrap]);
    } else if (index >= 0) {
      const nextIndex = Math.max(0, Math.min(items.length - 1, index + (event.shiftKey ? -1 : 1)));
      focusEl(items[nextIndex]);
    } else {
      focusEl(event.shiftKey ? items[items.length - 1] : items[0]);
    }
  }

  function onFocusIn(event: FocusEvent): void {
    if (disposed || activeTop() !== dialog) return;
    const target = event.target;
    if (target instanceof Node && dialog.contains(target)) return;
    focusInitial(dialog);
  }

  function onPointerDown(event: Event): void {
    if (disposed || activeTop() !== dialog) return;
    const target = event.target;
    if (target instanceof Node && dialog.contains(target)) return;
    // Background is already inert; also block synthetic/programmatic clicks.
    event.preventDefault();
    event.stopPropagation();
    focusInitial(dialog);
  }

  function applyFocusSoon(): void {
    if (disposed) return;
    focusInitial(dialog);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => { if (!disposed && !dialog.contains(document.activeElement)) focusInitial(dialog); });
    }
    if (typeof setTimeout === 'function') {
      setTimeout(() => { if (!disposed && !dialog.contains(document.activeElement)) focusInitial(dialog); }, 40);
    }
  }

  // A minimized floating window shows its body only after the parent adds the
  // confirming class; retry focus whenever that visibility changes.
  let visibilityObserver: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined' && document.body) {
    visibilityObserver = new MutationObserver(() => {
      if (disposed || findOpenDraftConfirm() !== dialog) return;
      if (dialog.contains(document.activeElement)) return;
      focusInitial(dialog);
    });
    visibilityObserver.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'style'],
    });
  }

  dismissers.set(dialog, () => options.onEscape?.());
  applyInert(true);
  applyFocusSoon();
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('pointerdown', onPointerDown, true);

  return () => {
    if (disposed) return;
    disposed = true;
    visibilityObserver?.disconnect();
    dismissers.delete(dialog);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('pointerdown', onPointerDown, true);
    applyInert(false);
    if (returnFocus && returnFocus.isConnected && !returnFocus.closest('[inert]')) {
      focusEl(returnFocus);
    }
  };
}

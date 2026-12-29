/**
 * Shared keyboard/focus lifecycle for script editor child dialogs.
 *
 * Every `.script-confirm` descendant (existing and future) is treated as the
 * topmost modal: background siblings are made inert, Tab/Shift+Tab cycles
 * inside it, focus that escapes is brought back, and closing restores focus to
 * the originating control. Nested modals (for example the trash purge
 * confirmation) stack so Escape can close only the innermost one.
 */
export const SCRIPT_CONFIRM_SELECTOR = '.script-confirm';

/** Return the wrap target when Tab/Shift+Tab would leave the dialog, else null. */
export function tabWrapIndex(currentIndex: number, count: number, shift: boolean): number | null {
  if (!Number.isInteger(count) || count <= 0) return null;
  if (currentIndex < 0 || currentIndex >= count) return shift ? count - 1 : 0;
  if (!shift && currentIndex === count - 1) return 0;
  if (shift && currentIndex === 0) return count - 1;
  return null;
}

const dismissers = new WeakMap<Element, () => void>();

export function registerScriptModalDismiss(modal: Element, dismiss: () => void): () => void {
  dismissers.set(modal, dismiss);
  return () => {
    if (dismissers.get(modal) === dismiss) dismissers.delete(modal);
  };
}

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  return el.getClientRects().length > 0;
}

export function findTopScriptModal(root?: ParentNode | null): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const scope = root ?? document;
  const modals = Array.from(scope.querySelectorAll<HTMLElement>(SCRIPT_CONFIRM_SELECTOR));
  for (let i = modals.length - 1; i >= 0; i -= 1) {
    if (isVisible(modals[i])) return modals[i];
  }
  return null;
}

/** Run the registered dismiss handler of the topmost nested child dialog, if any. */
export function dismissTopScriptModal(root?: ParentNode | null): boolean {
  const top = findTopScriptModal(root ?? null);
  if (!top) return false;
  const dismiss = dismissers.get(top);
  if (!dismiss) return false;
  dismiss();
  return true;
}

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
  const raw = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isFocusable);
  const radioGroups = new Map<string, HTMLInputElement[]>();
  for (const el of raw) {
    if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) continue;
    const list = radioGroups.get(el.name) ?? [];
    list.push(el);
    radioGroups.set(el.name, list);
  }
  return raw.filter(el => {
    if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true;
    const group = radioGroups.get(el.name) ?? [];
    return el.checked || !group.some(item => item.checked);
  });
}

const PREFERRED_FOCUS = [
  '[autofocus]',
  '[data-confirm-cancel]',
  '[data-dup-cancel]',
  '[data-move-cancel]',
  '[data-structure-cancel]',
  '[data-speaker-cancel]',
  '[data-trash-purge-cancel]',
  '[data-trash-close]',
];

function focusEl(el: HTMLElement): void {
  try {
    el.focus({preventScroll: true});
  } catch {
    try { el.focus(); } catch { /* detached or inert */ }
  }
}

function focusInitial(modal: HTMLElement): void {
  for (const selector of PREFERRED_FOCUS) {
    const candidate = modal.querySelector<HTMLElement>(selector);
    if (candidate && isFocusable(candidate)) {
      focusEl(candidate);
      return;
    }
  }
  const first = focusableElements(modal)[0];
  if (first) {
    focusEl(first);
    return;
  }
  if (!modal.hasAttribute('tabindex')) modal.setAttribute('tabindex', '-1');
  focusEl(modal);
}

export function installScriptModalLifecycle(dialog: HTMLElement): () => void {
  if (typeof document === 'undefined') return () => {};
  let disposed = false;
  let stack: Array<{modal: HTMLElement; returnTo: HTMLElement | null}> = [];
  let lastFocusedOutside: HTMLElement | null =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let lastFocusInModal: HTMLElement | null = null;
  const inertState = new Map<HTMLElement, boolean>();

  function currentTop(): HTMLElement | null {
    const entry = stack[stack.length - 1];
    return entry && entry.modal.isConnected ? entry.modal : null;
  }

  function desiredInert(top: HTMLElement | null): Set<HTMLElement> {
    const desired = new Set<HTMLElement>();
    let node: Element | null = top;
    while (node && node !== document.body && node !== document.documentElement) {
      const parent = node.parentElement;
      if (!parent) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node || !(sibling instanceof HTMLElement)) continue;
        desired.add(sibling);
      }
      node = parent;
    }
    return desired;
  }

  function applyInert(top: HTMLElement | null): void {
    const desired = top ? desiredInert(top) : new Set<HTMLElement>();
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

  function reconcile(): void {
    if (disposed) return;
    const top = findTopScriptModal(dialog);
    const currentEntry = stack[stack.length - 1];
    const current = currentEntry?.modal ?? null;

    if (!top) {
      if (!stack.length) {
        applyInert(null);
        return;
      }
      let restore: HTMLElement | null = null;
      while (stack.length) {
        const entry = stack.pop()!;
        if (entry.returnTo && entry.returnTo.isConnected) restore = entry.returnTo;
      }
      applyInert(null);
      lastFocusInModal = null;
      if (restore && !restore.closest('[inert]')) focusEl(restore);
      return;
    }

    if (top === current) {
      applyInert(top);
      return;
    }

    const existingIndex = stack.findIndex(entry => entry.modal === top);
    if (existingIndex >= 0) {
      let restore: HTMLElement | null = null;
      while (stack.length > existingIndex + 1) {
        const popped = stack.pop()!;
        if (popped.returnTo && popped.returnTo.isConnected) restore = popped.returnTo;
      }
      applyInert(top);
      if (restore && top.contains(restore)) {
        focusEl(restore);
        lastFocusInModal = restore;
      } else if (!top.contains(document.activeElement)) {
        focusInitial(top);
        if (document.activeElement instanceof HTMLElement && top.contains(document.activeElement)) {
          lastFocusInModal = document.activeElement;
        }
      }
      return;
    }

    if (current && current.isConnected) {
      const returnTo = lastFocusInModal && current.contains(lastFocusInModal) ? lastFocusInModal : current;
      stack.push({modal: top, returnTo});
    } else if (current && currentEntry) {
      // Same dialog replaced its DOM node (for example moving between stages).
      currentEntry.modal = top;
    } else {
      stack.push({modal: top, returnTo: lastFocusedOutside});
    }
    lastFocusInModal = null;
    applyInert(top);
    if (!top.contains(document.activeElement)) focusInitial(top);
    if (document.activeElement instanceof HTMLElement && top.contains(document.activeElement)) {
      lastFocusInModal = document.activeElement;
    }
  }

  function eventElement(event: Event): HTMLElement | null {
    return event.target instanceof HTMLElement ? event.target : null;
  }

  function onFocusIn(event: FocusEvent): void {
    const target = eventElement(event);
    if (!target) return;
    const top = currentTop();
    if (top) {
      if (top.contains(target)) {
        lastFocusInModal = target;
        return;
      }
      // A newly mounted nested modal may autofocus before the observer reconciles.
      if (target.closest(SCRIPT_CONFIRM_SELECTOR)) return;
      focusInitial(top);
      return;
    }
    if (!target.closest(SCRIPT_CONFIRM_SELECTOR)) lastFocusedOutside = target;
  }

  function onClickCapture(event: MouseEvent): void {
    const target = eventElement(event);
    if (!target) return;
    const trigger = target.closest<HTMLElement>('button, a[href], input, select, textarea, [tabindex]') ?? target;
    const top = currentTop();
    if (top) {
      if (top.contains(trigger)) lastFocusInModal = trigger;
      return;
    }
    if (!trigger.closest(SCRIPT_CONFIRM_SELECTOR)) lastFocusedOutside = trigger;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || event.isComposing || event.defaultPrevented) return;
    const top = currentTop();
    if (!top) return;
    const items = focusableElements(top);
    if (!items.length) {
      event.preventDefault();
      focusInitial(top);
      return;
    }
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const index = active ? items.indexOf(active) : -1;
    const wrap = tabWrapIndex(index, items.length, event.shiftKey);
    if (wrap === null) return;
    event.preventDefault();
    focusEl(items[wrap]);
  }

  const observer = new MutationObserver(() => reconcile());
  observer.observe(dialog, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
  });
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('click', onClickCapture, true);
  document.addEventListener('keydown', onKeyDown, true);
  reconcile();

  return () => {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    document.removeEventListener('focusin', onFocusIn, true);
    document.removeEventListener('click', onClickCapture, true);
    document.removeEventListener('keydown', onKeyDown, true);
    for (const [el, original] of Array.from(inertState.entries())) el.inert = original;
    inertState.clear();
    stack = [];
  };
}

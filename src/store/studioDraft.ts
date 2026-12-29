import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * What has been written and chosen in the windows that make pictures and sounds, so that it is there
 * again when one is opened anew. Kept for each work while the page is open; what `plain` returns also
 * survives a reload, which a phone does by itself. Never part of the work.
 */
const KEY = 'byobu.studio';
/**
 * Deleting a work deletes its drafts in every tab. A tab that slept meanwhile sees by these marks that
 * they are to go, even if the work has been restored since. They hold a random value, nothing else.
 */
const ALL = 'byobu.studio.rev.all', ONE = 'byobu.studio.rev.work.', MARK = '@revision';
type Box = Record<string, unknown>;
const boxes = new Map<string, Box>();
const revisions = new Map<string, string>();
/** What is to be written down next; not with every letter. */
const waiting = new Map<string, Box>();
/** How a value is written down, by work and name; a window need not be open for that. */
const writers = new Map<string, (value: any) => unknown>();
/** The windows that show a value just now. */
const shownIn = new Map<string, Set<(change: (value: any) => any) => void>>();
let timer = 0;

const revision = (work: string): string => {
  try { return `${localStorage.getItem(ALL) ?? ''}/${localStorage.getItem(ONE + work) ?? ''}`; } catch { return '/'; }
};
const stored = (): Record<string, Box> => {
  try {
    const all = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  } catch { return {}; }
};
const store = (all: Record<string, Box>): void => {
  try { if (Object.keys(all).length) sessionStorage.setItem(KEY, JSON.stringify(all)); else sessionStorage.removeItem(KEY); } catch { /* until the page is closed or reloaded */ }
};

function drop(work?: string): void {
  if (work === undefined) { boxes.clear(); waiting.clear(); revisions.clear(); store({}); }
  else {
    boxes.delete(work); waiting.delete(work); revisions.delete(work);
    const { [work]: _gone, ...all } = stored();
    store(all);
  }
  window.dispatchEvent(new CustomEvent('byobu-studio-forgot', { detail: work ?? null }));
}
function reconcile(): void {
  const all = stored();
  for (const work of new Set([...Object.keys(all), ...revisions.keys()])) {
    const now = revision(work);
    if ((all[work] && (all[work][MARK] ?? '/') !== now) || (revisions.has(work) && revisions.get(work) !== now)) drop(work);
  }
}
function writeDown(): void {
  window.clearTimeout(timer);
  timer = 0;
  if (!waiting.size) return;
  const all = stored();
  for (const [work, box] of waiting) {
    const mark = revisions.get(work);
    if (mark === revision(work)) all[work] = { ...all[work], ...box, [MARK]: mark };
  }
  waiting.clear();
  store(all);
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', writeDown);
  window.addEventListener('pageshow', reconcile);
  window.addEventListener('storage', (e) => { if (e.key === null || e.key === ALL || e.key.startsWith(ONE)) reconcile(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reconcile(); });
}
const boxOf = (work: string): Box => {
  const now = revision(work);
  if (revisions.get(work) !== now) { boxes.delete(work); waiting.delete(work); revisions.set(work, now); }
  let box = boxes.get(work);
  if (!box) {
    const before = stored()[work];
    boxes.set(work, box = before && typeof before === 'object' && (before[MARK] ?? '/') === now ? { ...before } : {});
  }
  return box;
};

export type Keep<T> = {
  /** The part to be kept over a reload; without it nothing is. */
  plain?: (value: T) => unknown;
  /** Makes what was kept usable again. */
  wake?: (value: T) => T;
  /** What the value was made for, such as a service. Under another one it begins anew. */
  under?: string;
};
/** A text, number or choice as it is. */
export const asItIs = { plain: (value: unknown) => value };

export function useKept<T>(work: string, name: string, first: T | (() => T), { plain, wake, under }: Keep<NoInfer<T>> = {}): [T, Dispatch<SetStateAction<T>>] {
  const [mark] = useState(() => revision(work));
  const [value, setValue] = useState<T>(() => {
    const box = boxOf(work);
    if (!(name in box) || (under !== undefined && box[`${name}@`] !== under)) return typeof first === 'function' ? (first as () => T)() : first;
    return wake ? wake(box[name] as T) : (box[name] as T);
  });
  useEffect(() => {
    if (!work || mark !== revision(work)) return;
    const also = under === undefined ? {} : { [`${name}@`]: under };
    Object.assign(boxOf(work), { [name]: value, ...also });
    if (!plain) return;
    writers.set(`${work}\n${name}`, plain);
    waiting.set(work, { ...waiting.get(work), [name]: plain(value), ...also });
    timer ||= window.setTimeout(writeDown, 300);
  }, [work, name, value, under, mark]);
  useEffect(() => {
    const key = `${work}\n${name}`, all = shownIn.get(key) ?? new Set();
    shownIn.set(key, all.add(setValue));
    return () => { all.delete(setValue); };
  }, [work, name]);
  return [value, setValue];
}

/** Changes what is kept also after its window has been closed, or closed and opened again. */
export function changeKept<T>(work: string, name: string, change: (value: T) => T): void {
  const box = boxes.get(work);
  if (box && name in box && revisions.get(work) === revision(work)) {
    box[name] = change(box[name] as T);
    const plain = writers.get(`${work}\n${name}`);
    if (plain) { waiting.set(work, { ...waiting.get(work), [name]: plain(box[name]) }); timer ||= window.setTimeout(writeDown, 300); }
  }
  for (const set of shownIn.get(`${work}\n${name}`) ?? []) set(change);
}

/** Hands something to a window that may not be open yet. Not kept over a reload. */
export function putKept<T>(work: string, name: string, value: T): void {
  boxOf(work)[name] = value;
  for (const set of shownIn.get(`${work}\n${name}`) ?? []) set(() => value);
}

/** Of a work that is no more; without one, everything. */
export function forgetStudio(work?: string): void {
  try {
    // First out with those of single works: storage may be full.
    if (work === undefined) for (const k of Object.keys(localStorage)) if (k.startsWith(ONE)) localStorage.removeItem(k);
    localStorage.setItem(work === undefined ? ALL : ONE + work, crypto.randomUUID?.() ?? `${Date.now()}.${Math.random()}`);
  } catch { /* the other tabs keep theirs until they are closed */ }
  drop(work);
}

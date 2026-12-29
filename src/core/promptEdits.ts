import { onLeaving } from './browserLocalStorage.ts';
/**
 * Settings that shape the prompt are typed next to the chat and saved a moment later.
 * Whoever asks the AI has them saved first, so that it gets what is on screen. What could
 * not be saved is remembered and tried again then: the screen still shows it as changed.
 */
const editors = new Set<() => void>();
onLeaving(() => { for (const flush of [...editors]) flush(); });
/** Under way, with the work or chat they belong to. `item`: remembered by itself if it fails. */
const writes = new Map<Promise<unknown>, { owner: string; item: boolean }>();

export const loreOwner = (workId: string) => `lore:${workId}`;
export const regexOwner = (workId: string) => `regex:${workId}`;
export const memoryOwner = (sessionId: string) => `memory:${sessionId}`;

export type ItemChange<T> = { patch: Partial<T> } | { create: T } | { remove: true };
type Enqueue = (run: () => Promise<void>) => Promise<void>;
type Unsaved = { owner: string; id: string; change: ItemChange<any>; write: (change: ItemChange<any>) => Promise<void>; enqueue: Enqueue };
const unsaved = new Map<string, Unsaved>();
const listeners = new Set<() => void>();

const tell = (): void => { for (const listener of [...listeners]) listener(); };

/** `flush` hands over at once what still waits to be saved. */
export function registerPromptEditor(flush: () => void): () => void {
  editors.add(flush);
  return () => { editors.delete(flush); };
}

export function trackPromptWrite<T>(write: Promise<T>, owner = '', item = false): Promise<T> {
  writes.set(write, { owner, item });
  tell();
  const done = () => { writes.delete(write); tell(); };
  write.then(done, done);
  return write;
}

/** Told when what could not be saved, or is being saved, has changed. */
export function onUnsavedChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Whether something of this list is being saved. It cannot be taken back meanwhile. */
export const isSaving = (owner: string): boolean => [...writes.values()].some((w) => w.owner === owner);
export const hasUnsaved = (owner: string): boolean => [...unsaved.values()].some((u) => u.owner === owner);

function remember(key: string, entry: Unsaved | null): void {
  if (entry) unsaved.set(key, entry); else if (!unsaved.delete(key)) return;
  tell();
}

/** `asked` together with what an earlier write of the item left undone. Null when nothing is to be done. */
function together(left: ItemChange<any> | undefined, asked: ItemChange<any>): ItemChange<any> | null {
  if (!left || !('patch' in asked)) return asked;
  // An item that never got in is put in with what was typed since; one that is to go still goes.
  if ('create' in left) return { create: { ...left.create, ...asked.patch } };
  return 'remove' in left ? null : { patch: { ...left.patch, ...asked.patch } };
}

/** At its turn in the queue, when it is known what those before it have left undone. */
async function writeItem(key: string, next: Unsaved | null): Promise<void> {
  if (!next) return;
  try {
    await next.write(next.change);
  } catch (e) {
    remember(key, next);
    throw e;
  }
  remember(key, null);
}

/** Save a change to one item of a list. `enqueue` has the writes of one owner run one after another. */
export function saveItem<T extends { id: string }>(
  owner: string,
  id: string,
  asked: ItemChange<T>,
  write: (change: ItemChange<T>) => Promise<void>,
  enqueue: Enqueue = (run) => run(),
): Promise<void> {
  const key = `${owner}\n${id}`;
  return trackPromptWrite(enqueue(() => {
    const left = unsaved.get(key)?.change;
    // It never got in, so there is nothing left to be done when it cannot be taken out either.
    if (left && 'create' in left && 'remove' in asked) return write(asked).catch(() => {}).then(() => remember(key, null));
    const change = together(left, asked);
    return writeItem(key, change && { owner, id, change, write, enqueue });
  }), owner, true);
}

/** The list as it was left on screen, with what could not be saved. */
export function withUnsaved<T extends { id: string }>(owner: string, items: ReadonlyArray<T>): T[] {
  let out = [...items];
  for (const u of unsaved.values()) {
    if (u.owner !== owner) continue;
    const { change } = u;
    if ('remove' in change) out = out.filter((x) => x.id !== u.id);
    else if ('patch' in change) out = out.map((x) => (x.id === u.id ? { ...x, ...change.patch } : x));
    else out = [...out.filter((x) => x.id !== u.id), change.create];
  }
  return out;
}

export function forgetUnsaved(owner: string): void {
  for (const [key, u] of [...unsaved]) if (u.owner === owner) remember(key, null);
}

/** Saves what is being typed. False when something of these owners (or of anyone) could not be saved. */
export async function savePromptEdits(owners?: ReadonlyArray<string>): Promise<boolean> {
  const counts = (owner: string) => !owners || !owner || owners.includes(owner);
  let kept = true;
  for (const flush of [...editors]) { try { flush(); } catch { kept = false; } }
  const settle = async () => {
    for (;;) {
      const mine = [...writes].filter(([, w]) => counts(w.owner));
      if (!mine.length) return;
      const results = await Promise.allSettled(mine.map(([write]) => write));
      if (results.some((r, i) => r.status === 'rejected' && !mine[i][1].item)) kept = false;
    }
  };
  await settle();
  // What is left by the time it is written, and nothing that has been changed again since.
  for (const [key, u] of unsaved) if (counts(u.owner)) trackPromptWrite(u.enqueue(() => writeItem(key, unsaved.get(key) ?? null)), u.owner, true).catch(() => {});
  await settle();
  return kept && ![...unsaved.values()].some((u) => counts(u.owner));
}

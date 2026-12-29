import { uuid } from './stable.ts';

/** Site policy can throw on the property getter itself, before any Storage method runs. */
export function browserLocalStorage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

// A removal of an absent key produces no storage event. A global erase has a
// separate, non-personal generation so it can invalidate even never-stored drafts.
const WIPE_KEY = 'byobu:setting-wipe-generation:v1';
export const settingsWipeGeneration = () => readRawSetting(WIPE_KEY);
/** Whether everything was deleted since. */
export const wipedSince = (wipe: string | null | undefined): boolean => { const now = settingsWipeGeneration(); return now !== undefined && wipe !== undefined && now !== wipe; };
const ROOM = `${WIPE_KEY}:room`;
/**
 * Keeps room for the sign that everything was deleted. Were storage too full for it, other tabs would never hear of it, and
 * store again what they still hold. False only if storage is full; where nothing can be stored at all, nothing comes back.
 */
export function roomForWipe(): boolean {
  const st = browserLocalStorage();
  try {
    // One that is there is written over with another of the same length.
    if (!st || st.getItem(WIPE_KEY) !== null) return true;
    try { st.setItem(ROOM, uuid()); return true; } catch { return !st.length; }
  } catch { return true; }
}
/**
 * The same where storage is full: the settings go before the sign is written, and leave room enough for it if they are as long.
 * Nothing is taken out until the works are gone. Were it, other tabs would take it for deleted, or fill the room, and it could not be put back.
 */
export function canTellOfWipe(keys: ReadonlyArray<string>): boolean {
  if (roomForWipe()) return true;
  let room = -WIPE_KEY.length - uuid().length;
  for (const key of [...keys, ...leftKeys()]) { const text = readRawSetting(key); if (typeof text === 'string') room += key.length + text.length; }
  return room >= 0;
}
export function leaveRoom(): void { try { browserLocalStorage()?.removeItem(ROOM); } catch { /* as above */ } }
/** `again`: what may have come in late is taken out once more. It is still the same deletion: what others have made since stays. False if the others could not be told. */
export function noteSharedSettingsWipe(again = false): boolean {
  // Scene grants belong to the old settings, including the reusable built-in preset ID.
  for (const key of ['byobu:scene-own-prompt', 'byobu:scene-own-slots', 'byobu:scene-image-preset']) {
    try { browserLocalStorage()?.removeItem(key); } catch { /* site may no longer allow writes */ }
  }
  if (again) return true;
  for (const key of leftKeys()) { try { browserLocalStorage()?.removeItem(key); } catch { /* as above */ } }
  leaveRoom();
  const st = browserLocalStorage(), sign = uuid();
  try { st?.setItem(WIPE_KEY, sign); return !st || st.getItem(WIPE_KEY) === sign; } catch { return false; }
}
export const CHANGED_ELSEWHERE = 'ほかの画面で設定が変わっていたので、その内容を読み込みました。同じ項目を両方で変えていたときは、ほかの画面の内容を残しています。';
export const NOT_STORED = '設定をブラウザに保存できませんでした。今は使えますが、再読み込みすると元に戻ります。空き容量か、サイトデータの許可を確かめてください。';

export function readRawSetting(key: string): string | null | undefined {
  try { return browserLocalStorage()?.getItem(key); } catch { return undefined; }
}

export const LEFT_UNSTORED = '閉じたタブで変えた設定を、ブラウザの空き容量が足りないため、まだ保存できていません。空き容量を増やすと保存されます。';
/** Of these the browser would not store the last change. */
export const unstored = new Set<string>();
/** False if the browser would not store it. */
export function storeSetting(key: string, text: string): boolean {
  try {
    const st = browserLocalStorage();
    if (st) { st.setItem(key, text); unstored.delete(key); return true; }
  } catch { /* full, or forbidden */ }
  unstored.add(key);
  return false;
}

const same = (a: any, b: any): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k]));
};
const listed = (v: any): v is Array<{ id: string }> => Array.isArray(v) && v.every((x) => typeof x?.id === 'string') && new Set(v.map((x) => x.id)).size === v.length;
const plain = (v: any): boolean => !!v && typeof v === 'object' && !Array.isArray(v);
/**
 * Three-way order for unique IDs. Reorder only surviving baseline IDs; an insertion
 * keeps its next surviving neighbour as an anchor (or stays at the end).
 * A permutation decomposes into the smallest contiguous moved intervals. Apply
 * local intervals disjoint from the other tab's; an overlapping interval is a
 * conflict and the previously saved order wins. Linear time/space.
 */
function mergedOrder(before: string[], mine: string[], theirs: string[]): string[] {
  const was = new Set(before), here = new Set(mine), there = new Set(theirs);
  const common = before.filter((id) => here.has(id) && there.has(id));
  const rank = new Map(common.map((id, i) => [id, i]));
  const local = mine.filter((id) => rank.has(id)), remote = theirs.filter((id) => rank.has(id));
  function blocks(seq: string[]) {
    const changes: [number, number][] = [];
    let start = 0, end = -1;
    for (let i = 0; i < seq.length; i++) {
      end = Math.max(end, rank.get(seq[i])!);
      if (end === i) { if (i > start) changes.push([start, i]); start = i + 1; }
    }
    return changes;
  }
  const order = [...remote], remoteMoves = blocks(remote);
  let i = 0;
  for (const [lo, hi] of blocks(local)) {
    while (i < remoteMoves.length && remoteMoves[i][1] < lo) i++;
    if (i < remoteMoves.length && remoteMoves[i][0] <= hi) continue;
    for (let j = lo; j <= hi; j++) order[j] = local[j];
  }
  const inserts = new Map<string | null, string[]>();
  function additions(seq: string[], remoteSide: boolean) {
    let pending: string[] = [];
    const flush = (anchor: string | null) => {
      if (pending.length) inserts.set(anchor, (inserts.get(anchor) ?? []).concat(pending));
      pending = [];
    };
    for (const id of seq) {
      if (rank.has(id)) flush(id);
      else if (!was.has(id) && (remoteSide || !there.has(id))) pending.push(id);
    }
    flush(null);
  }
  additions(theirs, true); additions(mine, false);
  return order.flatMap((id) => [...(inserts.get(id) ?? []), id]).concat(inserts.get(null) ?? []);
}

/**
 * What was edited here, on what another tab has stored since. Only what was changed here alone is taken from here: an old
 * window must not bring back what has been switched off or taken out elsewhere. What is gone in either of them stays gone.
 */
export function mergeEdits<T>(before: T, mine: T, theirs: T): T {
  return mergeField(before, mine, theirs);
}
function mergeField<T>(before: T, mine: T, theirs: T, key?: string): T {
  if (same(mine, before)) return theirs;
  if (same(theirs, before)) return mine;
  // The four regex checkboxes represent separate flags, not one editable string.
  // For an explicit empty selection, the regex serializer must retain [].
  const isScopes = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => ['display', 'tts', 'input', 'import'].includes(x));
  if (key === 'scopes' && isScopes(before) && isScopes(mine) && isScopes(theirs)) {
    const was = new Set(before), here = new Set(mine), there = new Set(theirs);
    return [...new Set([...theirs, ...mine])].filter((x) => !was.has(x) || (here.has(x) && there.has(x))) as T;
  }
  if (listed(before) && listed(mine) && listed(theirs)) {
    const was = new Map(before.map((x) => [x.id, x])), here = new Map(mine.map((x) => [x.id, x])), there = new Map(theirs.map((x) => [x.id, x]));
    return mergedOrder([...was.keys()], [...here.keys()], [...there.keys()])
      .map((id) => (here.has(id) && there.has(id) ? mergeEdits(was.get(id), here.get(id), there.get(id)) : there.get(id) ?? here.get(id))) as T;
  }
  if (plain(before) && plain(mine) && plain(theirs)) {
    const out: any = {};
    for (const k of new Set([...Object.keys(theirs as object), ...Object.keys(mine as object)])) out[k] = mergeField((before as any)[k], (mine as any)[k], (theirs as any)[k], k);
    return out;
  }
  return theirs;
}

/** Over all tabs one after the other. Measured with two real tabs: when a lock is granted, what the last one has written may not be readable yet (68 of 600 writes were lost), so it is kept for a moment behind the writing. */
const TURN = 'byobu-settings', HOLD = 50, PATIENCE = 3000;
const waiting = new Set<Promise<unknown>>();
/** `leaving`: what to leave behind if the page goes before its turn, or right behind it. `check`: whether what was written is still there a moment later; true if it had to be written again. */
type Turn = {
  leaving?: () => Left | null; check?: () => boolean; done?: () => void;
  /** The page is back, and what it was about to store was left for whoever came first: `back` at once, `returned` in turn instead of the job, with what could not be taken in yet. */
  back?: () => void; returned?: (left: Left | null) => void;
  starting?: boolean;
};
/** `halt`: the page goes, and may be kept frozen for the back button: it must not stand in the queue, or be given a turn it cannot take. `resume`: it is back. */
type Queued = { leaving?: () => Left | null; /** The name of its note. */ noted: string; halt: () => void; resume: () => void };
const queued = new Set<Queued>();
export function inTurn<T>(job: () => T, { leaving, check, done, back, returned, starting = false }: Turn = {}): Promise<T> {
  let halt = () => {}, resume = () => {};
  const turn: Queued = { leaving, noted: '', halt: () => halt(), resume: () => resume() };
  const result = new Promise<T>((resolve, reject) => {
    let ran = false, halted = false;
    let handedOver = '';
    const run = () => {
      if (ran) return;
      ran = true;
      // What a closed tab has left is older than anything stored from here on. Taken in later, it would undo it.
      takeNotes(starting);
      try { if (handedOver) { returned?.(noteOf(handedOver)); resolve(undefined as T); } else resolve(job()); } catch (e) { reject(e); }
    };
    const locks = globalThis.navigator?.locks;
    // Only on a page without https: edits are still merged, but two at the very same moment are not told apart.
    if (!locks) { run(); done?.(); return; }
    queued.add(turn);
    // A timeout cannot grant the lock. Keep the edit queued, and never send with
    // a partially merged result. Even lock-service errors must not bypass it.
    const warn = () => {
      if (typeof window !== 'undefined') window.dispatchEvent(new Event('byobu-settings-delayed'));
    };
    const late = setTimeout(warn, PATIENCE);
    const attempt = () => {
      const queue = new AbortController(), gone = new Promise<void>((r) => { halt = () => { halted = true; r(); queue.abort(); }; });
      const pause = (ms: number) => Promise.race([gone, new Promise<void>((r) => setTimeout(r, ms))]);
      void locks.request(TURN, { signal: queue.signal }, async () => {
        await pause(0);
        if (halted) return;
        clearTimeout(late); run();
        await pause(HOLD);
        // What a tab wrote right before it was closed can arrive behind this, although its turn was earlier.
        for (let n = 0; n < 3 && !halted && check?.(); n += 1) await pause(HOLD);
        queued.delete(turn); done?.();
      }).catch(() => { if (!ran && !halted) { warn(); setTimeout(() => { if (!halted) attempt(); }, PATIENCE); } });
    };
    resume = () => {
      if (!halted || ran) return;
      halted = false;
      // Stored a second time, it would undo what others have made of it meanwhile.
      if (turn.noted) { handedOver = turn.noted; turn.noted = ''; back?.(); }
      attempt();
    };
    attempt();
  });
  watchPage();
  waiting.add(result);
  const gone = () => { waiting.delete(result); };
  result.then(gone, gone);
  return result;
}
export const settingsWaiting = (): boolean => waiting.size > 0;

/** An edit whose turn did not come before the page was left: what it was made from, and what became of it. */
type Left = { key: string; before: string | null; next: string; /** Edited again right behind that. */ more?: [before: string | null, next: string]; wipe: string | null | undefined };
const LEFT = 'byobu:setting-left:';
/** The oldest first: of two edits of the same thing the last one counts. */
const leftKeys = (): string[] => { try { const st = browserLocalStorage(); return st ? Object.keys(st).filter((k) => k.startsWith(LEFT)).sort() : []; } catch { return []; } };
let leftSoFar = 0;
const leftName = (): string => `${LEFT}${String(Date.now()).padStart(15, '0')}:${String(++leftSoFar).padStart(6, '0')}:${uuid()}`;
/** Takes in what was left, by the key of the setting. Those that are plain maps need no entry. */
const takers = new Map<string, (left: Left, starting: boolean) => boolean>();
type Tidy<T> = (value: T, theirs: T, before: T) => T;
/** What becomes of `now` with what was left. */
function withLeft<T>({ before, next, more }: Left, now: T, read: (raw: string | null) => T, tidy: Tidy<T>): T {
  const base = read(before), value = tidy(mergeEdits(base, read(next), now), now, base);
  if (!more) return value;
  const from = read(more[0]);
  return tidy(mergeEdits(from, read(more[1]), value), value, from);
}
const readMap = (raw: string | null): any => { try { return JSON.parse(raw || '{}'); } catch { return {}; } };
const takeMap = (left: Left): boolean => {
  const now = readRawSetting(left.key);
  return now !== undefined && storeSetting(left.key, JSON.stringify(withLeft(left, readMap(now), readMap, (v) => v)));
};
/** In turn, like any other edit. `starting`: the page has just been opened, and nothing was edited in it yet. */
export function takeLeft(starting = false): void {
  watchPage();
  if (leftKeys().length) void inTurn(() => {}, { starting });
}
const noteOf = (name: string): Left | null => { try { return JSON.parse(readRawSetting(name) ?? 'null'); } catch { return null; } };
const dropNote = (name: string): void => { try { browserLocalStorage()?.removeItem(name); } catch { /* tried again next time */ } };
/** The reader was told of these. */
const toldOf = new Set<string>();
function takeNotes(starting: boolean): void {
  for (const name of leftKeys()) {
    try {
      const left = noteOf(name);
      // From before everything was deleted: nothing of it comes back.
      const valid = left && typeof left.key === 'string' && typeof left.next === 'string' && (left.wipe ?? null) === (settingsWipeGeneration() ?? null);
      if (valid && !(takers.get(left!.key) ?? takeMap)(left!, starting)) {
        if (!toldOf.has(name) && typeof window !== 'undefined') { toldOf.add(name); window.dispatchEvent(new Event('byobu-settings-left')); }
        continue;
      }
    } catch { /* not one of ours */ }
    dropNote(name);
  }
}
/**
 * The setting has been stored again, over `was`, while something of it could not be taken in, storage being full. What was
 * chosen just now is newer: of what is left there stays only what that has not touched.
 */
export function settleLeft<T = any>(key: string, was: string | null | undefined, read: (raw: string | null) => T = readMap, tidy: Tidy<T> = (v) => v): void {
  const now = readRawSetting(key);
  for (const name of leftKeys()) {
    const left = noteOf(name);
    if (left?.key !== key) continue;
    if (typeof now === 'string' && was !== undefined && (left.wipe ?? null) === (settingsWipeGeneration() ?? null)) {
      try {
        const before = read(was), here = read(now), all = tidy(mergeEdits(before, withLeft(left, before, read, tidy), here), here, before);
        if (!same(all, here)) { browserLocalStorage()!.setItem(name, JSON.stringify({ key, before: now, next: JSON.stringify(all), wipe: left.wipe } satisfies Left)); continue; }
      } catch { /* there is no room even for that */ }
    }
    dropNote(name);
  }
}
const beforeLeaving = new Set<() => void>();
/** For editors that hand over what is typed a moment later. */
export const onLeaving = (flush: () => void): void => { beforeLeaving.add(flush); };
const watched = new WeakSet<object>();
function watchPage(): void {
  if (typeof window === 'undefined' || watched.has(window)) return;
  watched.add(window);
  window.addEventListener('pagehide', () => {
    for (const flush of beforeLeaving) { try { flush(); } catch { /* the others still can */ } }
    const asked = new Map<unknown, string>();
    for (const turn of [...queued]) {
      turn.halt();
      const { leaving } = turn;
      if (!leaving) continue;
      // One note for each setting, though it may stand in the queue again right behind its own writing.
      if (!asked.has(leaving)) {
        const left = leaving(); let noted = '';
        if (left && (left.wipe ?? null) === (settingsWipeGeneration() ?? null)) { try { const st = browserLocalStorage(); if (st) { const name = leftName(); st.setItem(name, JSON.stringify(left)); noted = name; } } catch { /* full, or forbidden */ } }
        asked.set(leaving, noted);
      }
      turn.noted = asked.get(leaving)!;
    }
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) for (const { resume } of [...queued]) resume(); });
  // A tab that is still open does it, if the reader is there: timers of hidden ones are slow, and would hold up the others.
  window.addEventListener('storage', (event) => { if (event.key?.startsWith(LEFT) && event.newValue && document.visibilityState !== 'hidden') takeLeft(); });
  window.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'hidden') takeLeft(); });
}
/** Once everything edited in this tab is stored, or known not to be. */
export async function settingsKept(): Promise<void> { while (waiting.size) await Promise.allSettled([...waiting]); }

/** `mine`: what was edited here; `value`: what came of it. */
export type SettingResult<T> = { value: T; mine: T; saved: boolean; merged: boolean };
/** One of the list is chosen: the choice of the other tab, if the one chosen here is gone. */
export const chosenOf = <T>(list: keyof T, active: keyof T, none: () => T) => (value: T, theirs: T): T => {
  const all = value[list] as unknown as Array<{ id: string }>, has = (id: unknown) => all.some((x) => x.id === id);
  if (!all.length) return none();
  return has(value[active]) ? value : { ...value, [active]: has(theirs[active]) ? theirs[active] : all[0].id };
};

let closedFor: string | null | undefined;
/** Once for each deletion, by whichever setting hears of it first. */
function closeWindows(): void {
  const wipe = settingsWipeGeneration();
  if (typeof window === 'undefined' || closedFor === wipe) return;
  closedFor = wipe;
  window.dispatchEvent(new Event('byobu-settings-wiped'));
}

/** A setting that every open tab may change. `read` makes one of what is stored, `write` stores it, given what it was made from. */
export function sharedSetting<T>(key: string, read: (raw: string | null) => T, write: (value: T, basis: string | null | undefined) => boolean,
  { tidy = (v: T) => v, hold }: { tidy?: Tidy<T>; hold?: (value: T) => void } = {}) {
  let shown = readRawSetting(key);
  /** What is on screen here is from before, or after, everything was last deleted. */
  let seen = settingsWipeGeneration(), clearing = false;
  // A failed write leaves more in the form than is durable. Once another writer
  // changes its basis, do not interpret all of that old form as a fresh edit.
  // Remember the displayed value to distinguish the *next* edit from its stale
  // siblings, including A→B→A where final serialized strings alone are equal.
  let temporary: { form: T; raw: string | null | undefined; wipe: string | null | undefined; invalidated: boolean } | undefined;
  if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
    // A successor which explicitly replaced our own stored value (e.g. a still-open
    // pre-Web-Locks build) is not proof that the previous writer arrived late.
    if (recent && event.key === key && event.storageArea === browserLocalStorage() && typeof event.newValue === 'string' &&
        (event.oldValue === recent.raw || event.oldValue === recent.successor)) {
      // A foreign write that already includes every surviving local change acknowledges this turn.
      // Do not assert it again over a later observed edit in the same chain.
      const base = read(recent.before), mine = read(recent.raw), theirs = read(event.newValue);
      recent.acknowledged ||= same(tidy(mergeEdits(base, mine, theirs), theirs, base), theirs);
      recent.successor = event.newValue;
    }
    if (temporary && event.storageArea === browserLocalStorage() &&
        (event.key === null || event.key === WIPE_KEY || (event.key === key && event.newValue !== temporary.raw))) temporary.invalidated = true;
    if (event.storageArea === browserLocalStorage() && (event.key === null || event.key === WIPE_KEY)) clearNow();
  });
  // A page that was kept for the back button has not heard of it.
  if (typeof window !== 'undefined') window.addEventListener('pageshow', (event) => { if (event.persisted) clearNow(); });
  const listeners = new Set<(result: SettingResult<T>) => void>();
  let form: { value: T; wipe: string | null | undefined } | null = null;
  const tell = (result: SettingResult<T>) => { for (const listener of [...listeners]) listener(result); };
  /** Another tab has deleted everything. The windows for settings close, and what they hand over while they do is from before; whatever is edited from here on is new. There is no time between the two in which an edit could be taken for the wrong one. */
  const clearNow = () => {
    if (clearing || !wipedSince(seen)) return;
    clearing = true;
    try { closeWindows(); } finally { clearing = false; }
    const was = form?.value ?? temporary?.form ?? read(shown ?? null), value = read(readRawSetting(key) ?? null);
    self.accepted();
    if (!same(was, value)) tell({ value, mine: was, saved: true, merged: true });
  };
  const commit = () => {
    if (!form) return;
    // Made on a screen that had not heard of it.
    if (wipedSince(form.wipe)) { clearNow(); form = null; return; }
    const { value: mine } = form; form = null;
    const was = readRawSetting(key), result = { ...self.put(mine), mine };
    if (result.saved) settleLeft(key, was, read, tidy);
    tell(result);
  };
  /** Written a moment ago: from what, and what. */
  let recent: { before: string | null; raw: string; wipe: string | null | undefined; successor?: string; acknowledged?: boolean } | null = null;
  const leaving = (): Left | null => {
    const succeeded = !!recent?.successor && readRawSetting(key) === recent.successor && (recent.acknowledged || same(read(recent.successor), read(recent.before)));
    const last: Left['more'] = form ? [temporary?.invalidated ? JSON.stringify(temporary.form) : shown ?? null, JSON.stringify(form.value)] : undefined;
    // Two edits stay two: taken for one, what the second takes back, or goes on with, would be lost against the first, which is stored already.
    if (recent && !succeeded) return { key, before: recent.before, next: recent.raw, ...(last ? { more: last } : {}), wipe: form ? form.wipe : recent.wipe };
    return last ? { key, before: last[0], next: last[1], wipe: form!.wipe } : null;
  };
  const check = (): boolean => {
    const now = readRawSetting(key);
    if (!recent || now == null || now === recent.raw || settingsWipeGeneration() !== recent.wipe) return false;
    const base = read(recent.before), mine = read(recent.raw), theirs = read(now);
    if (recent.successor === now && (recent.acknowledged || same(theirs, base))) {
      // A witnessed reversal with no independent edit is ambiguous: prefer the
      // durable settings. An unrelated remote edit still takes the normal merge.
      if (!form) { shown = now; tell({ value: theirs, mine, saved: true, merged: true }); }
      recent = null;
      return false;
    }
    const value = tidy(mergeEdits(base, mine, theirs), theirs, base);
    if (!write(value, now)) return false;
    // Still told from what it was at first: a third tab's may arrive later yet.
    recent = { before: recent.before, raw: readRawSetting(key) ?? now, wipe: recent.wipe };
    // With another edit under way here, that one takes it in.
    if (!form) { shown = recent.raw; tell({ value, mine, saved: true, merged: !same(base, theirs) }); }
    return true;
  };
  const turn: Turn = {
    leaving, check, done: () => { recent = null; },
    // The screen shows it still; what is edited next is made from that.
    back: () => { if (form) shown = JSON.stringify(form.value); form = null; recent = null; temporary = undefined; },
    returned: (left) => {
      if (wipedSince(seen)) { clearNow(); return; }
      const now = readRawSetting(key);
      if (form || now === undefined) return;
      const mine = read(shown ?? null), value = read(now);
      if (left?.key === key) {
        // Storage was full: it is in use here all the same, like anything else that could not be stored.
        const all = withLeft(left, value, read, tidy);
        shown = now; unstored.add(key);
        temporary = { form: all, raw: now, wipe: settingsWipeGeneration(), invalidated: false };
        tell({ value: all, mine, saved: false, merged: !same(mine, all) });
        return;
      }
      if (now === shown) return;
      shown = now;
      if (!same(mine, value)) tell({ value, mine, saved: true, merged: true });
    },
  };
  takers.set(key, (left, starting) => {
    const now = readRawSetting(key);
    if (now === undefined) return false;
    const value = withLeft(left, read(now), read, tidy);
    const fresh = starting && !form && !temporary && now === shown, mine = fresh ? read(now) : value;
    if (!write(value, now)) return false;
    // A page just opened shows it. In one that is in use the next edit is put on it, as on what any other tab has stored.
    if (fresh) { shown = readRawSetting(key); tell({ value, mine, saved: true, merged: false }); }
    return true;
  });
  const self = {
    /** Shown at once, stored in turn; `listen` tells what came of it. Edits made while waiting are stored together. */
    edit(next: T): void { const queued = !!form; if (seen === undefined) seen = settingsWipeGeneration(); form = { value: next, wipe: queued ? form!.wipe : seen }; if (!queued) void inTurn(commit, turn); },
    listen(listener: (result: SettingResult<T>) => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** A consumer can inspect the in-tab choice without moving the editor's merge baseline. */
    current(): T {
      if (form) return form.value;
      const now = readRawSetting(key);
      if (temporary && !temporary.invalidated && (now === undefined || now === temporary.raw) && readRawSetting(WIPE_KEY) === temporary.wipe) return temporary.form;
      return read(now ?? null);
    },
    notStored: () => unstored.has(key),
    /** For a window that is opened: what is stored now, or what could not be stored. */
    open(): T {
      if (form) return form.value;
      const now = readRawSetting(key);
      if (temporary && !temporary.invalidated && (now === undefined || now === temporary.raw) && readRawSetting(WIPE_KEY) === temporary.wipe) return temporary.form;
      if (now !== undefined) { shown = now; seen = settingsWipeGeneration(); temporary = undefined; unstored.delete(key); }
      return read(now ?? null);
    },
    /** At once, without waiting for one's turn. */
    put(next: T): { value: T; saved: boolean; merged: boolean } {
      const now = readRawSetting(key);
      let value = next, merged = false;
      const wipe = readRawSetting(WIPE_KEY);
      if (now !== undefined && temporary && (temporary.invalidated || now !== temporary.raw || wipe !== temporary.wipe)) {
        const theirs = read(now);
        value = tidy(mergeEdits(temporary.form, next, theirs), theirs, temporary.form);
        merged = !same(temporary.form, theirs); shown = now;
      } else if (now !== undefined && now !== shown) {
        const before = read(shown ?? null), theirs = read(now);
        value = tidy(mergeEdits(before, next, theirs), theirs, before); merged = !same(before, theirs); shown = now;
      }
      // One that cannot be read may hold what this tab does not know of: it is not written over.
      const saved = now !== undefined && write(value, shown);
      if (saved) { shown = readRawSetting(key); temporary = undefined; recent = typeof shown === 'string' ? { before: now ?? null, raw: shown, wipe } : null; }
      else {
        if (now === undefined) hold?.(value);
        unstored.add(key);
        // Do not turn a new unreadable attempt into an authorization with an
        // unknown basis: compare against the last known snapshot on recovery.
        temporary = { form: value, raw: shown, wipe, invalidated: !!temporary?.invalidated && now === undefined };
      }
      return { value, saved, merged };
    },
    /** What is stored now is what this tab shows. */
    accepted: () => { form = null; recent = null; shown = readRawSetting(key); seen = settingsWipeGeneration(); temporary = undefined; unstored.delete(key); },
  };
  return self;
}

/**
 * Settings that may not be stored: storage is full, or forbidden. They are in use here all the same, until what is stored
 * is another than when that was found out: then someone has changed it in another tab.
 */
export function keeper<T>(key: string) {
  let held: { was: string | null | undefined; wipe: string | null | undefined; value: T } | null = null;
  const stored = () => readRawSetting(key);
  if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
    if (held && event.storageArea === browserLocalStorage() && (event.key === null || event.key === WIPE_KEY || (key === event.key && held.was !== event.newValue))) held = null;
  });
  const at = (now: string | null | undefined): T | undefined => {
      if (!held) return undefined;
      const wipe = readRawSetting(WIPE_KEY);
      // A transient read denial is not evidence of a wipe. Suppress an
      // established draft until it is readable again; scene readers separately
      // reject unknown settings. A wholly unavailable store may still use the
      // local-only value in ordinary settings/translation views.
      if (wipe === undefined) return held.wipe === undefined && now === held.was ? held.value : undefined;
      if (wipe !== held.wipe) { held = null; return undefined; }
      if (now === held.was) return held.value;
      if (now !== undefined) held = null;
      return undefined;
  };
  return {
    put(value: T, text: string, basis = stored()): boolean {
      if (storeSetting(key, text)) { held = null; return true; }
      held = { was: basis, wipe: readRawSetting(WIPE_KEY), value };
      return false;
    },
    hold(value: T): void { held = { was: stored(), wipe: readRawSetting(WIPE_KEY), value }; },
    /** What is in use although it could not be stored. */
    held: () => at(stored()),
    at,
    forget: () => { held = null; },
  };
}

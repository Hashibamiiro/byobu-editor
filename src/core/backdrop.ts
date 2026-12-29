/**
 * Stage backdrop: the single image at the very back of the stage.
 *
 * Lines carry instructions (`line.backdrop.start` / `.end`); what is shown is
 * always computed from them, so seeking, rewinding, undo and reload can never
 * drift. Three outcomes are kept apart on purpose:
 *   (no cue) keep what is there / hide: show no image / reset: back to the layer below.
 *
 * Layers, bottom to top: `script.background`, script cues, and — only while
 * chatting — the last board action confirmed in the current session.
 */
export const BACKDROP_MAX_MS = 3000;
export const BACKDROP_DEFAULT_MS = 600;

export type BackdropFx = 'cut' | 'fade';
export type BackdropCue =
  | { op: 'show'; asset: string; fx?: BackdropFx; ms?: number }
  | { op: 'hide' | 'reset'; fx?: BackdropFx; ms?: number };
export type LineBackdrop = { start?: BackdropCue; end?: BackdropCue };
export type BackdropTiming = 'start' | 'end';

/** A confirmed board action, stamped on the user message that was sent. */
export type SessionBackdrop = {
  cue: BackdropCue;
  boardId?: string;
  itemId?: string;
  /** Pin confirmed together with the backdrop, so place and picture stay in step. */
  locationId?: string;
};
/** A confirmation made without sending a message. */
export type SessionBackdropEvent = Omit<SessionBackdrop, 'cue'> & {
  /** Missing where only a place was confirmed. */
  cue?: BackdropCue;
  id: string;
  atMessageId: string | null;
  createdAt?: number;
};

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
/** Cues name images stored in the work. URLs are never accepted. */
const isRemote = (name: string): boolean => /^\s*(?:[a-z][a-z0-9+.-]*:\/\/|data:|blob:|javascript:|\/\/)/i.test(name);

export function backdropCueIssue(raw: unknown, prefix = ''): string | null {
  const invalid = `${prefix}背景の指定が不正です。`;
  if (!isObj(raw)) return invalid;
  if (raw.op !== 'show' && raw.op !== 'hide' && raw.op !== 'reset') return invalid;
  for (const key of Object.keys(raw)) {
    if (key !== 'op' && key !== 'fx' && key !== 'ms' && !(key === 'asset' && raw.op === 'show')) return invalid;
  }
  if (raw.op === 'show' && (!text(raw.asset) || isRemote(raw.asset))) return `${prefix}背景の画像を作品の素材から選んでください。`;
  if (raw.fx !== undefined && raw.fx !== 'cut' && raw.fx !== 'fade') return invalid;
  if (raw.ms !== undefined && (!Number.isInteger(raw.ms) || raw.ms < 0 || raw.ms > BACKDROP_MAX_MS)) {
    return `${prefix}背景の切り替え時間は 0〜${BACKDROP_MAX_MS}ms の整数で指定してください。`;
  }
  return null;
}

export function lineBackdropIssue(raw: unknown, prefix = ''): string | null {
  if (raw === undefined) return null;
  if (!isObj(raw)) return `${prefix}背景の指定が不正です。`;
  const keys = Object.keys(raw);
  if (!keys.length || keys.some((key) => key !== 'start' && key !== 'end')) return `${prefix}背景の指定が不正です。`;
  for (const key of keys) {
    const issue = backdropCueIssue(raw[key], prefix);
    if (issue) return issue;
  }
  return null;
}

/** Lenient form for board settings and logs: a broken cue simply does not exist. */
export function sanitizeBackdropCue(raw: unknown): BackdropCue | undefined {
  if (!isObj(raw)) return undefined;
  const timing: { fx?: BackdropFx; ms?: number } = {};
  if (raw.fx === 'cut' || raw.fx === 'fade') timing.fx = raw.fx;
  if (typeof raw.ms === 'number' && Number.isFinite(raw.ms)) {
    timing.ms = Math.max(0, Math.min(BACKDROP_MAX_MS, Math.round(raw.ms)));
  }
  if (raw.op === 'hide' || raw.op === 'reset') return { op: raw.op, ...timing };
  if (raw.op !== 'show' || !text(raw.asset) || isRemote(raw.asset)) return undefined;
  return { op: 'show', asset: raw.asset.trim().slice(0, 260), ...timing };
}

function baseBackdrop(script: any): string {
  return text(script?.background) ? script.background.trim() : '';
}

function apply(current: string, base: string, cue: BackdropCue | undefined): string {
  if (!isObj(cue)) return current;
  if (cue.op === 'show') return text(cue.asset) ? cue.asset : current;
  return cue.op === 'hide' ? '' : cue.op === 'reset' ? base : current;
}

/** Image on stage at the start or end of a line. '' means no image. */
export function backdropAt(script: any, index: number, timing: BackdropTiming): string {
  const base = baseBackdrop(script);
  if (index < 0) return base; // Nothing has been reached yet; the cast works the same way.
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  const last = Math.min(Math.max(0, Math.floor(Number(index)) || 0), lines.length - 1);
  let current = base;
  for (let i = 0; i <= last; i += 1) {
    current = apply(current, base, lines[i]?.backdrop?.start);
    if (i < last || timing === 'end') current = apply(current, base, lines[i]?.backdrop?.end);
  }
  return current;
}

/** Assets named by one line's cues. */
export function lineBackdropAssets(line: any): string[] {
  const out: string[] = [];
  for (const cue of [line?.backdrop?.start, line?.backdrop?.end]) {
    if (cue?.op === 'show' && text(cue.asset)) out.push(cue.asset);
  }
  return out;
}

export function scriptBackdropAssets(script: any): string[] {
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  return [...new Set(lines.flatMap(lineBackdropAssets))];
}

/** Whether the work ever shows a backdrop (the current moment may still be empty). */
export function hasBackdrop(script: any): boolean {
  return !!baseBackdrop(script) || scriptBackdropAssets(script).length > 0;
}

/** Clone with one timing replaced; `null` removes the instruction itself. */
export function planBackdropCue(script: any, index: number, timing: BackdropTiming, cue: BackdropCue | null): any {
  if (!isObj(script) || !Array.isArray(script.lines) || !script.lines.length) throw Error('台本がありません。');
  if (!Number.isInteger(index) || index < 0 || index >= script.lines.length) throw Error('行番号が不正です。');
  if (timing !== 'start' && timing !== 'end') throw Error('演出のタイミングが不正です。');
  if (cue !== null) {
    const issue = backdropCueIssue(cue);
    if (issue) throw Error(issue);
  }
  const next = structuredClone(script);
  const line = next.lines[index];
  if (!isObj(line)) throw Error('行データが不正です。');
  const backdrop: LineBackdrop = isObj(line.backdrop) ? { ...line.backdrop } : {};
  if (cue) backdrop[timing] = structuredClone(cue);
  else delete backdrop[timing];
  if (backdrop.start || backdrop.end) line.backdrop = backdrop;
  else delete line.backdrop;
  return next;
}

export function backdropEffect(cue: BackdropCue | undefined): { fx: 'fade'; ms: number } | null {
  if (cue?.fx !== 'fade') return null;
  const ms = typeof cue.ms === 'number' && Number.isFinite(cue.ms) ? cue.ms : BACKDROP_DEFAULT_MS;
  return ms > 0 ? { fx: 'fade', ms: Math.min(BACKDROP_MAX_MS, ms) } : null;
}

export type BackdropMoment = {
  line: number;
  timing: BackdropTiming;
  playing: boolean;
  /** Playback run. Lines skipped inside one run were played through, not jumped over. */
  run?: number;
};

/** Effect for moving between two moments; null for seeks, which land finished. */
export function backdropTransition(script: any, from: BackdropMoment, to: BackdropMoment): { fx: 'fade'; ms: number } | null {
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  const cues = lines[to.line]?.backdrop;
  if (from.line === to.line) {
    if (from.timing === 'start' && to.timing === 'end' && (from.playing || to.playing)) return backdropEffect(cues?.end);
    return null;
  }
  if (!to.playing || to.timing !== 'start' || from.line > to.line) return null;
  if (from.line !== to.line - 1 && (from.run === undefined || from.run !== to.run)) return null;
  // The last cue passed on the way is the one that decided the picture.
  if (cues?.start) return backdropEffect(cues.start);
  for (let i = to.line - 1; i >= from.line; i -= 1) {
    const passed = lines[i]?.backdrop;
    if (passed?.end && (i > from.line || from.timing === 'start')) return backdropEffect(passed.end);
    if (passed?.start && i > from.line) return backdropEffect(passed.start);
  }
  return null;
}

/* ---------- board actions confirmed while chatting ---------- */

export function sanitizeSessionBackdrop(raw: unknown): SessionBackdrop | null {
  if (!isObj(raw)) return null;
  const cue = sanitizeBackdropCue(raw.cue);
  if (!cue) return null;
  const out: SessionBackdrop = { cue };
  for (const key of ['boardId', 'itemId', 'locationId'] as const) if (text(raw[key])) out[key] = raw[key];
  return out;
}

/** Confirmations kept with a chat. */
export const MAX_BACKDROP_EVENTS = 64;

/**
 * Confirmations in the order of the conversation, down to their number. What the chat comes
 * to in the end stays: a later one at the same point takes the place over, and where there is
 * none, the last backdrop and the last place are kept.
 */
export function trimBackdropEvents(events: ReadonlyArray<SessionBackdropEvent>): SessionBackdropEvent[] {
  const out = [...events];
  while (out.length > MAX_BACKDROP_EVENTS) {
    // A later pin can cease to exist in the work. Replaying then ignores that pin,
    // so a different, earlier one is not necessarily superseded.
    const same = out.findIndex((e, i) => {
      const n = out[i + 1];
      return n && n.atMessageId === e.atMessageId && (!e.cue || !!n.cue)
        && (!e.locationId || !n.locationId || e.locationId === n.locationId);
    });
    if (same >= 0) {
      const [gone] = out.splice(same, 1);
      if (gone.locationId && !out[same].locationId) out[same] = { ...out[same], locationId: gone.locationId };
      continue;
    }
    const last = (has: (e: SessionBackdropEvent) => boolean) => out.reduce((at, e, i) => (has(e) ? i : at), -1);
    const keep = [last((e) => !!e.cue), last((e) => !!e.locationId)];
    // Preserve the latest occurrence of each location if the cap permits. This
    // retains the final valid location even after one or more pins are removed.
    const lastAt = new Map<string, number>();
    out.forEach((e, i) => { if (e.locationId) lastAt.set(e.locationId, i); });
    const spare = out.findIndex((e, i) => i !== keep[0] && (!e.locationId || lastAt.get(e.locationId) !== i));
    out.splice(spare >= 0 ? spare : out.findIndex((_, i) => !keep.includes(i)), 1);
  }
  return out;
}

export type ResolvedSessionBackdrop = SessionBackdrop & { key: string; messageIndex: number };

/**
 * Last confirmation that still belongs to this conversation. Each one hangs on
 * a message, so deleting or rewinding messages withdraws it automatically.
 */
export function resolveSessionBackdrop(
  messages: ReadonlyArray<any> | undefined,
  events: ReadonlyArray<any> | undefined,
): ResolvedSessionBackdrop | null {
  const list = Array.isArray(messages) ? messages : [];
  const byAnchor = new Map<string | null, any[]>();
  for (const event of Array.isArray(events) ? events : []) {
    if (!isObj(event)) continue;
    const anchor = typeof event.atMessageId === 'string' ? event.atMessageId : null;
    byAnchor.set(anchor, [...(byAnchor.get(anchor) ?? []), event]);
  }
  const lastOf = (rows: any[] | undefined, messageIndex: number): ResolvedSessionBackdrop | null => {
    for (const row of [...(rows ?? [])].reverse()) {
      const clean = sanitizeSessionBackdrop(row);
      if (clean) return { ...clean, key: `event:${String(row.id ?? '')}`, messageIndex };
    }
    return null;
  };
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const message = list[i];
    const manual = typeof message?.id === 'string' ? lastOf(byAnchor.get(message.id), i) : null;
    if (manual) return manual;
    const stamped = sanitizeSessionBackdrop(message?.backdrop);
    if (stamped) return { ...stamped, key: `message:${String(message.id ?? i)}`, messageIndex: i };
  }
  return lastOf(byAnchor.get(null), -1);
}

export function applySessionBackdrop(scriptBackdrop: string, session: { cue: BackdropCue } | null | undefined): string {
  return session ? apply(scriptBackdrop, scriptBackdrop, session.cue) : scriptBackdrop;
}

/**
 * The cue a chat message needs when it is added to the end of the script, so that
 * the stage there looks as it did in the chat. Null when it already does.
 * `base` is the script's own picture beneath the chat, at the line being read.
 */
export function carriedBackdropCue(
  script: any,
  messages: ReadonlyArray<any>,
  events: ReadonlyArray<any> | undefined,
  index: number,
  base: string,
): BackdropCue | null {
  const until = messages.slice(0, index + 1);
  const id = until[index]?.id;
  // Confirmed after this message: it belongs to the next one.
  const session = resolveSessionBackdrop(until, (events ?? []).filter((e) => typeof id !== 'string' || e?.atMessageId !== id));
  if (!session) return null;
  const now = backdropAt(script, (Array.isArray(script?.lines) ? script.lines.length : 0) - 1, 'end');
  if (session.cue.op === 'reset') {
    if (now === base) return null;
    if (base === baseBackdrop(script)) return structuredClone(session.cue);
    const { fx, ms } = session.cue;
    return { ...(base ? { op: 'show' as const, asset: base } : { op: 'hide' as const }), ...(fx ? { fx } : {}), ...(ms !== undefined ? { ms } : {}) };
  }
  return applySessionBackdrop(now, session) === now ? null : structuredClone(session.cue);
}

/** Look the rule up by id in the saved work; labels and free text never decide it. */
export function findBoardBackdrop(
  world: any,
  boardId: string,
  itemId: string,
): { cue: BackdropCue; label: string; isPin: boolean } | null {
  const board = Array.isArray(world?.boards) ? world.boards.find((b: any) => b?.id === boardId) : undefined;
  if (!board) return null;
  const isPin = board.kind !== 'cards';
  const items: any[] = (isPin ? board.pins : board.cards) ?? [];
  const item = items.find((x) => x?.id === itemId);
  const cue = item && item.locked !== true ? sanitizeBackdropCue(item.stageBackdrop) : undefined;
  return cue ? { cue, label: String((isPin ? item.label : item.title) ?? ''), isPin } : null;
}

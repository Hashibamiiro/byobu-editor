/**
 * Production-only cast archive ("B案"): when a cast member is deleted, the
 * actor and its roster note are moved together into
 * `card.data.extensions.byobuCastArchive` in the same transaction so they can
 * be restored later. Legacy orphan roster notes (keys not present in the
 * latest cast) are archived before a world save instead of being silently
 * dropped, and notes for non-cast ids can never be added back to the world.
 *
 * The archive is production-only data and must never be emitted into an
 * audience export.
 */
import { isActorSlot } from '../types/cast.ts';
import { generateActorId, planDeleteActor } from './castManager.ts';
import { validateChronology } from './castCue.ts';

export const CAST_ARCHIVE_EXTENSION_KEY = 'byobuCastArchive';
export const MAX_CAST_ARCHIVE_ENTRIES = 64;
export const MAX_WORLD_ROSTER_NOTES = 64;

const MAX_ACTOR_ID_LENGTH = 120;

export type CastRosterNote = {
  role?: string;
  profile?: string;
  tags?: string[];
};

export type CastArchiveActor = Record<string, unknown>;

export type CastArchiveEntry = {
  actorId: string;
  actor?: CastArchiveActor;
  note?: CastRosterNote;
  archivedAt: number;
  reason: 'actor-delete' | 'orphan-note';
  /** Whether the actor was in initialCast (or implicitly on stage) when archived. */
  initialCast?: boolean;
};

export type RestoreCastArchiveResult = {
  card: any;
  script: any;
  actorId: string;
  actorRestored: boolean;
  noteRestored: boolean;
  initialCastRestored: boolean;
  createdMinimalActor: boolean;
};

const isObj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

const hasOwn = (o: object, k: string): boolean => Object.hasOwn(o, k);

/** Ids that exist on Object.prototype; kept as data but never reused as an archive id. */
const UNSAFE_ACTOR_IDS = new Set(['__proto__', 'constructor', 'prototype', 'narrator']);

function sanitizeActorId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const id = raw.trim();
  if (!id || id.length > MAX_ACTOR_ID_LENGTH || UNSAFE_ACTOR_IDS.has(id)) return '';
  return id;
}

/**
 * Archive id for an actor/memo key. Deletion requires that nothing in the
 * script refers to the actor any more, so an id that cannot be stored safely
 * (`constructor`, over-long, padded) may be replaced by a new unique one.
 */
function archiveIdFor(rawId: string, taken: Iterable<string>): string {
  const reserved = [...taken];
  const safe = sanitizeActorId(rawId);
  return safe === rawId ? safe : generateActorId(undefined, rawId, reserved);
}

const MAX_CLONE_DEPTH = 200;

/**
 * Lossless JSON clone. Archived data already lives in the saved work, so
 * nothing is shortened here: a value that cannot be copied completely throws
 * and the caller must leave the original untouched.
 */
function cloneLossless(value: unknown, depth = 0): any {
  if (value === null || typeof value !== 'object') {
    return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
  }
  if (depth > MAX_CLONE_DEPTH) throw Error('too deep');
  if (Array.isArray(value)) return value.map((item) => cloneLossless(item, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__proto__' || item === undefined) continue;
    out[key] = cloneLossless(item, depth + 1);
  }
  return out;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const key of keys) {
    if (!deepEqual(ao[key], bo[key])) return false;
  }
  return true;
}

/** Normalize one roster note (role/profile/tags) without shortening it. Empty notes return undefined. */
export function sanitizeCastRosterNote(raw: unknown): CastRosterNote | undefined {
  if (!isObj(raw)) return undefined;
  const role = typeof raw.role === 'string' ? raw.role.trim() : '';
  const profile = typeof raw.profile === 'string' ? raw.profile.trim() : '';
  const tags: string[] = [];
  if (Array.isArray(raw.tags)) {
    const seen = new Set<string>();
    for (const item of raw.tags) {
      const tag = typeof item === 'string' ? item.trim() : '';
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        tags.push(tag);
      }
    }
  }
  const out: CastRosterNote = {};
  if (role) out.role = role;
  if (profile) out.profile = profile;
  if (tags.length > 0) out.tags = tags;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function sanitizeCastArchiveActor(raw: unknown): CastArchiveActor | undefined {
  if (!isObj(raw)) return undefined;
  const clean = cloneLossless(raw);
  if (!isObj(clean) || Object.keys(clean).length === 0) return undefined;
  return clean as CastArchiveActor;
}

function sanitizeCastArchiveEntry(raw: unknown): CastArchiveEntry | undefined {
  if (!isObj(raw)) return undefined;
  const rawId = typeof raw.actorId === 'string' ? raw.actorId.trim() : '';
  if (!rawId || rawId === '__proto__' || rawId === 'narrator') return undefined;
  const actorId = archiveIdFor(rawId, []);
  let actor: CastArchiveActor | undefined;
  try {
    actor = sanitizeCastArchiveActor(raw.actor);
  } catch {
    // Pathologically deep imported data: keep the stored value as it is.
    actor = raw.actor as CastArchiveActor;
  }
  const note = sanitizeCastRosterNote(raw.note);
  if (!actor && !note) return undefined;
  const archivedAt =
    typeof raw.archivedAt === 'number' && Number.isFinite(raw.archivedAt) && raw.archivedAt > 0
      ? Math.trunc(raw.archivedAt)
      : 0;
  const reason: CastArchiveEntry['reason'] =
    actor || raw.reason === 'actor-delete' ? 'actor-delete' : 'orphan-note';
  return {
    actorId,
    ...(actor ? { actor } : {}),
    ...(note ? { note } : {}),
    archivedAt,
    reason,
    ...(actor && raw.initialCast === true ? { initialCast: true } : {}),
  };
}

const notesCompatible = (a?: CastRosterNote, b?: CastRosterNote): boolean =>
  !a || !b || (
    (!a.role || !b.role || a.role === b.role) &&
    (!a.profile || !b.profile || a.profile === b.profile)
  );

/** Two rows describe the same entry only when nothing in them contradicts. */
function sameArchivedEntry(a: CastArchiveEntry, b: CastArchiveEntry): boolean {
  if (a.actor && b.actor) {
    return deepEqual(a.actor, b.actor) && notesCompatible(a.note, b.note);
  }
  return notesCompatible(a.note, b.note);
}

function mergeCompatibleNotes(a: CastRosterNote, b: CastRosterNote): CastRosterNote {
  const role = a.role || b.role;
  const profile = a.profile || b.profile;
  const tags = [...new Set([...(a.tags ?? []), ...(b.tags ?? [])])];
  return {
    ...(role ? { role } : {}),
    ...(profile ? { profile } : {}),
    ...(tags.length > 0 ? { tags } : {}),
  };
}

function mergeArchivePair(
  existing: CastArchiveEntry,
  incoming: CastArchiveEntry,
  strict: boolean,
): CastArchiveEntry {
  if (existing.actor && incoming.actor && !deepEqual(existing.actor, incoming.actor)) {
    if (strict) {
      throw Error(
        `退避データに同じ人物ID「${existing.actorId}」の異なる人物が重複しているため保存できません。`,
      );
    }
  }
  if (existing.note && incoming.note && !deepEqual(existing.note, incoming.note)) {
    if (strict) {
      throw Error(
        `退避データに同じ人物ID「${existing.actorId}」の異なる名簿メモが重複しているため保存できません。`,
      );
    }
  }
  const actor = existing.actor ?? incoming.actor;
  let note: CastRosterNote | undefined;
  if (existing.note && incoming.note) {
    note = strict ? existing.note : mergeCompatibleNotes(existing.note, incoming.note);
  } else {
    note = existing.note ?? incoming.note;
  }
  const initialCast = actor
    ? existing.initialCast === true || incoming.initialCast === true || undefined
    : undefined;
  return {
    actorId: existing.actorId,
    ...(actor ? { actor } : {}),
    ...(note ? { note } : {}),
    archivedAt: existing.archivedAt || incoming.archivedAt,
    reason: actor ? 'actor-delete' : 'orphan-note',
    ...(initialCast ? { initialCast: true } : {}),
  };
}

/**
 * Normalize the archive array. No row is ever dropped for being a duplicate or
 * for exceeding the 64-entry cap: identical rows collapse, and a different
 * person stored under the same id is kept under a new unique id.
 */
export function sanitizeCastArchive(raw: unknown): CastArchiveEntry[] {
  if (!Array.isArray(raw)) return [];
  const rows = raw
    .map((item) => sanitizeCastArchiveEntry(item))
    .filter((entry): entry is CastArchiveEntry => !!entry);
  const taken = new Set(rows.map((entry) => entry.actorId));
  const variants = new Map<string, string[]>();
  const byId = new Map<string, CastArchiveEntry>();
  for (const entry of rows) {
    const ids = variants.get(entry.actorId) ?? [];
    const same = ids.find((id) => sameArchivedEntry(byId.get(id) as CastArchiveEntry, entry));
    if (same !== undefined) {
      byId.set(same, mergeArchivePair(byId.get(same) as CastArchiveEntry, entry, false));
      continue;
    }
    const id = ids.length === 0 ? entry.actorId : generateActorId(undefined, `${entry.actorId}_dup`, taken);
    taken.add(id);
    variants.set(entry.actorId, [...ids, id]);
    byId.set(id, { ...entry, actorId: id });
  }
  return [...byId.values()];
}

/** Count distinct meaningful archive entries. */
export function countMeaningfulCastArchiveEntries(raw: unknown): number {
  return sanitizeCastArchive(raw).length;
}

/** Every string stored in archived actors, for matching against image asset names. */
export function collectCastArchiveImageRefs(raw: unknown): Set<string> {
  const refs = new Set<string>();
  const collect = (value: unknown, depth = 0): void => {
    if (typeof value === 'string') refs.add(value);
    else if (value && typeof value === 'object' && depth < MAX_CLONE_DEPTH) {
      for (const item of Object.values(value)) collect(item, depth + 1);
    }
  };
  for (const entry of sanitizeCastArchive(raw)) collect(entry.actor);
  return refs;
}

export function getCastArchiveRaw(card: any): unknown {
  return card?.data?.extensions?.[CAST_ARCHIVE_EXTENSION_KEY];
}

export function readCastArchive(card: any): CastArchiveEntry[] {
  return sanitizeCastArchive(getCastArchiveRaw(card));
}

export function countMeaningfulRosterNotes(raw: unknown): number {
  if (!isObj(raw)) return 0;
  let count = 0;
  for (const [rawKey, value] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!key || key === '__proto__') continue;
    if (sanitizeCastRosterNote(value)) count += 1;
  }
  return count;
}

/** Actor IDs already reserved by the archive or by existing roster notes. */
export function collectReservedCastActorIds(card: any): string[] {
  const reserved = new Set<string>();
  const ext = card?.data?.extensions;
  const rawArchive = ext?.[CAST_ARCHIVE_EXTENSION_KEY];
  if (Array.isArray(rawArchive)) {
    for (const item of rawArchive) {
      if (isObj(item) && typeof item.actorId === 'string' && item.actorId.trim()) {
        reserved.add(item.actorId.trim());
      }
    }
    for (const entry of sanitizeCastArchive(rawArchive)) reserved.add(entry.actorId);
  }
  const rawNotes = ext?.byobuWorld?.rosterNotes;
  if (isObj(rawNotes)) {
    for (const [rawKey, value] of Object.entries(rawNotes)) {
      const key = rawKey.trim();
      if (!key || key === '__proto__') continue;
      if (sanitizeCastRosterNote(value)) reserved.add(key);
    }
  }
  return [...reserved];
}

function archiveFullError(): Error {
  return Error(
    `退避データが上限（${MAX_CAST_ARCHIVE_ENTRIES}件）に達しているため、これ以上退避できません。人物管理の退避一覧から復元して空きを作ってください。`,
  );
}

/** Append one entry, deduplicating by actorId and enforcing the 64-entry cap. */
export function appendCastArchiveEntry(
  rawArchive: unknown,
  entry: CastArchiveEntry,
): CastArchiveEntry[] {
  const cleanEntry = sanitizeCastArchiveEntry(entry);
  if (!cleanEntry) throw Error('退避する人物データが不正です。');
  const entries = sanitizeCastArchive(rawArchive);
  const idx = entries.findIndex((e) => e.actorId === cleanEntry.actorId);
  if (idx >= 0) {
    const next = [...entries];
    next[idx] = mergeArchivePair(entries[idx], cleanEntry, true);
    return next;
  }
  if (entries.length >= MAX_CAST_ARCHIVE_ENTRIES) throw archiveFullError();
  return [...entries, cleanEntry];
}

function replaceTargets(script: any): Set<string> {
  const targets = new Set<string>();
  for (const line of Array.isArray(script?.lines) ? script.lines : []) {
    if (!isObj(line)) continue;
    for (const cue of [line, line.afterCast]) {
      if (!isObj(cue) || !isObj(cue.replace)) continue;
      for (const to of Object.values(cue.replace)) {
        if (typeof to === 'string' && to) targets.add(to);
      }
    }
  }
  return targets;
}

function wasInitialCastActor(script: any, actorId: string): boolean {
  if (Array.isArray(script.initialCast)) return script.initialCast.includes(actorId);
  const actor = script.cast?.[actorId];
  if (!isObj(actor) || !Number.isInteger(actor.slot) || actor.slot < 1) return false;
  return !replaceTargets(script).has(actorId);
}

function materializeInitialCastIds(script: any): string[] {
  if (Array.isArray(script.initialCast)) {
    return script.initialCast.filter((id: unknown): id is string => typeof id === 'string');
  }
  const targets = replaceTargets(script);
  return Object.entries(script?.cast ?? {})
    .filter(
      ([id, actor]: [string, any]) =>
        id !== 'narrator' &&
        isObj(actor) &&
        Number.isInteger(actor.slot) &&
        actor.slot > 0 &&
        !targets.has(id),
    )
    .map(([id]) => id);
}

export type ArchiveOrphanResult = {
  world: any;
  archive: CastArchiveEntry[];
  archived: CastArchiveEntry[];
};

/**
 * Remove roster notes that cannot attach to the given cast:
 * - empty notes are dropped (they carry no data and must not consume 64 slots)
 * - notes for non-cast ids are moved into the archive (preserving data)
 * - cast notes are kept, with the 64-person limit checked before sanitize.
 *   `allowOverCap` is for the already stored side of a merge: legacy works may
 *   hold more, and the limit belongs to the result the user is saving.
 */
export function stripAndArchiveNonCastNotes(
  rawWorld: unknown,
  rawArchive: unknown,
  cast: unknown,
  now: number = Date.now(),
  options: { allowOverCap?: boolean } = {},
): ArchiveOrphanResult {
  let archive = sanitizeCastArchive(rawArchive);
  if (!isObj(rawWorld)) return { world: rawWorld, archive, archived: [] };
  const world: Record<string, any> = { ...rawWorld };
  const archived: CastArchiveEntry[] = [];
  if (!isObj(rawWorld.rosterNotes)) return { world, archive, archived };

  const kept: Record<string, CastRosterNote> = Object.create(null);
  let castNoteCount = 0;
  for (const [rawKey, value] of Object.entries(rawWorld.rosterNotes)) {
    if (rawKey === '__proto__') continue;
    const note = sanitizeCastRosterNote(value);
    if (!note) continue;
    const trimmed = rawKey.trim();
    if (!trimmed) continue;
    const isLive = (id: string) => isObj(cast) && hasOwn(cast, id) && isObj(cast[id]);
    const key = isLive(rawKey) ? rawKey : trimmed;
    // `" a "` and `"a"` name the same person; the exact key wins, the other is archived.
    const twin = key !== rawKey && hasOwn(rawWorld.rosterNotes, key)
      ? sanitizeCastRosterNote(rawWorld.rosterNotes[key])
      : kept[key];
    if (isLive(key) && twin && deepEqual(twin, note)) {
      kept[key] ??= note;
      continue;
    }
    if (isLive(key) && !twin) {
      castNoteCount += 1;
      if (castNoteCount > MAX_WORLD_ROSTER_NOTES && !options.allowOverCap) {
        throw Error(
          `名簿メモは${MAX_WORLD_ROSTER_NOTES}人までです（空のメモは数えません）。不要なメモを整理してから保存してください。`,
        );
      }
      kept[key] = note;
    } else {
      const entry: CastArchiveEntry = {
        actorId: archiveIdFor(key, [
          ...(isObj(cast) ? Object.keys(cast) : []),
          ...archive.map((e) => e.actorId),
          ...Object.keys(rawWorld.rosterNotes),
        ]),
        note,
        archivedAt: now,
        reason: 'orphan-note',
      };
      archive = appendCastArchiveEntry(archive, entry);
      archived.push(entry);
    }
  }
  world.rosterNotes = { ...kept };
  return { world, archive, archived };
}

/** Plan the same-transaction archive + delete of one cast member. */
export function planArchiveDeletedActor(
  card: any,
  actorId: string,
  archivedLines: ReadonlyArray<any> = [],
  now: number = Date.now(),
): { card: any; script: any; entry: CastArchiveEntry } {
  if (!isObj(card) || !isObj(card.data) || !isObj(card.data.extensions)) {
    throw Error('作品データがありません。');
  }
  const ext = card.data.extensions;
  const script = ext.byobu;
  if (!isObj(script) || !isObj(script.cast)) throw Error('台本がありません。');
  if (typeof actorId !== 'string' || !actorId || actorId === 'narrator' || actorId === '__proto__') {
    throw Error('この人物は削除できません。');
  }
  if (!hasOwn(script.cast, actorId) || !isObj(script.cast[actorId])) {
    throw Error('指定された人物が見つかりません。');
  }
  const archiveId = archiveIdFor(actorId, [...Object.keys(script.cast), ...collectReservedCastActorIds(card)]);

  const planned = planDeleteActor(script, actorId, archivedLines);
  let actor: CastArchiveActor | undefined;
  try {
    actor = sanitizeCastArchiveActor(script.cast[actorId]);
  } catch {
    throw Error('人物設定の構造が深すぎて退避できません。内容を失わないため、人物は削除しませんでした。');
  }
  if (!actor) throw Error('人物データを退避できませんでした。');
  const rawWorld = ext.byobuWorld;
  const note = sanitizeCastRosterNote(
    isObj(rawWorld) && isObj(rawWorld.rosterNotes) && hasOwn(rawWorld.rosterNotes, actorId)
      ? rawWorld.rosterNotes[actorId]
      : undefined,
  );
  const entry: CastArchiveEntry = {
    actorId: archiveId,
    actor,
    ...(note ? { note } : {}),
    archivedAt: now,
    reason: 'actor-delete',
    ...(wasInitialCastActor(script, actorId) ? { initialCast: true } : {}),
  };
  const archive = appendCastArchiveEntry(ext[CAST_ARCHIVE_EXTENSION_KEY], entry);

  let nextWorld: Record<string, any> | undefined;
  if (isObj(rawWorld)) {
    const world: Record<string, any> = { ...rawWorld };
    if (isObj(rawWorld.rosterNotes) && hasOwn(rawWorld.rosterNotes, actorId)) {
      const notes = { ...rawWorld.rosterNotes };
      delete notes[actorId];
      world.rosterNotes = notes;
    }
    nextWorld = world;
  }

  const nextExt: Record<string, any> = {
    ...ext,
    byobu: planned.script,
    [CAST_ARCHIVE_EXTENSION_KEY]: archive,
  };
  if (nextWorld !== undefined) nextExt.byobuWorld = nextWorld;

  const nextCard = {
    ...card,
    data: {
      ...card.data,
      extensions: nextExt,
    },
  };
  return { card: nextCard, script: planned.script, entry };
}

/**
 * Plan restoring one archived actor (and its note) or an archived orphan note.
 * Refuses when the id is already used by a different/live actor, when restore
 * would overwrite a different roster note, or when it would exceed 64 notes.
 */
export function planRestoreCastArchiveEntry(
  card: any,
  actorId: string,
): RestoreCastArchiveResult {
  if (!isObj(card) || !isObj(card.data) || !isObj(card.data.extensions)) {
    throw Error('作品データがありません。');
  }
  const ext = card.data.extensions;
  const script = ext.byobu;
  if (!isObj(script) || !isObj(script.cast)) throw Error('台本がありません。');
  const safeId = sanitizeActorId(actorId);
  if (!safeId) throw Error('この人物IDは復元できません。');

  const entries = sanitizeCastArchive(ext[CAST_ARCHIVE_EXTENSION_KEY]);
  const idx = entries.findIndex((e) => e.actorId === safeId);
  if (idx < 0) {
    throw Error(
      `退避データに人物ID「${safeId}」が見つかりません（すでに復元された可能性があります）。`,
    );
  }
  const entry = entries[idx];

  const nextScript = structuredClone(script);
  let actorRestored = false;
  let noteRestored = false;
  let initialCastRestored = false;
  let createdMinimalActor = false;
  let nextWorld: Record<string, any> | undefined;

  if (entry.actor) {
    if (hasOwn(nextScript.cast, safeId)) {
      throw Error(
        `人物ID「${safeId}」はすでに使われています。別人と取り違えないため復元できません。`,
      );
    }
    let actorObj: CastArchiveActor | undefined;
    try {
      actorObj = sanitizeCastArchiveActor(entry.actor);
    } catch {
      actorObj = undefined;
    }
    if (!actorObj) throw Error('退避された人物データが不正なため復元できません。');
    actorObj.name =
      typeof actorObj.name === 'string' && actorObj.name.trim()
        ? actorObj.name.trim()
        : safeId;
    actorObj.slot = isActorSlot(actorObj.slot) ? actorObj.slot : 0;
    actorObj.voice = typeof actorObj.voice === 'string' ? actorObj.voice : '';
    if (!isObj(actorObj.expressions) && !isObj(actorObj.sprites)) {
      actorObj.expressions = {};
    }
    nextScript.cast = { ...nextScript.cast, [safeId]: actorObj };

    const explicitInit = Array.isArray(script.initialCast)
      ? script.initialCast.filter((id: unknown): id is string => typeof id === 'string' && id !== safeId)
      : null;
    const baseInit = explicitInit ?? materializeInitialCastIds(script);
    const slot = actorObj.slot as number;
    if (entry.initialCast === true && slot >= 1) {
      const slotTaken = baseInit.some((id) => {
        const other = nextScript.cast[id];
        return id !== safeId && isObj(other) && other.slot === slot;
      });
      if (!slotTaken) {
        nextScript.initialCast = [...baseInit, safeId];
        initialCastRestored = true;
      } else if (explicitInit === null) {
        nextScript.initialCast = baseInit;
      } else {
        nextScript.initialCast = explicitInit;
      }
    } else if (explicitInit === null) {
      // Materialize the old implicit initial cast so a restored non-initial
      // actor does not silently join the opening stage.
      if (slot >= 1) nextScript.initialCast = baseInit;
    } else if (explicitInit.length !== script.initialCast.length) {
      nextScript.initialCast = explicitInit;
    }
    actorRestored = true;
  } else if (hasOwn(nextScript.cast, safeId)) {
    if (!isObj(nextScript.cast[safeId])) throw Error('対応する人物データが不正です。');
  } else {
    // Note-only orphan entry with no actor data: restore explicitly as a
    // minimal offstage actor so the memo remains restorable and the archive
    // slot can be freed without discarding data.
    nextScript.cast = {
      ...nextScript.cast,
      [safeId]: { name: safeId, slot: 0, voice: '', expressions: {} },
    };
    createdMinimalActor = true;
    actorRestored = true;
  }

  if (entry.note) {
    const rawWorld = ext.byobuWorld;
    const world: Record<string, any> = isObj(rawWorld)
      ? structuredClone(rawWorld)
      : { version: 2, axes: [], boards: [], statusItems: [], rosterNotes: {} };
    if (!isObj(world.rosterNotes)) world.rosterNotes = {};
    const existingNote = sanitizeCastRosterNote(world.rosterNotes[safeId]);
    if (existingNote && !deepEqual(existingNote, entry.note)) {
      throw Error(
        `人物ID「${safeId}」の名簿メモがすでに保存されているため、上書きせず復元を中止しました。`,
      );
    }
    if (!existingNote) {
      let otherNotes = 0;
      for (const [key, value] of Object.entries(world.rosterNotes)) {
        if (key === safeId) continue;
        if (sanitizeCastRosterNote(value)) otherNotes += 1;
      }
      if (otherNotes + 1 > MAX_WORLD_ROSTER_NOTES) {
        throw Error(
          `名簿メモは${MAX_WORLD_ROSTER_NOTES}人までです。不要なメモを整理してから復元してください。`,
        );
      }
      world.rosterNotes = { ...world.rosterNotes, [safeId]: { ...entry.note } };
    }
    nextWorld = world;
    noteRestored = true;
  }

  try {
    validateChronology(nextScript);
  } catch (e) {
    const detail = e instanceof Error && e.message ? e.message : '';
    throw Error(`復元すると舞台の構成が矛盾するため復元できません。${detail}`);
  }

  const nextArchive = entries.filter((_, i) => i !== idx);
  const nextExt: Record<string, any> = {
    ...ext,
    byobu: nextScript,
    [CAST_ARCHIVE_EXTENSION_KEY]: nextArchive,
  };
  if (nextWorld !== undefined) nextExt.byobuWorld = nextWorld;

  const nextCard = {
    ...card,
    data: {
      ...card.data,
      extensions: nextExt,
    },
  };
  return {
    card: nextCard,
    script: nextScript,
    actorId: safeId,
    actorRestored,
    noteRestored,
    initialCastRestored,
    createdMinimalActor,
  };
}

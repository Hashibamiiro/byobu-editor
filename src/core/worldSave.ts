/**
 * Pure plan for one world-editor save. The store runs it inside the write
 * transaction with the freshly read record.
 */
import { stripAndArchiveNonCastNotes, type CastArchiveEntry } from './castArchive.ts';
import { sanitizeWorldManifest, type ByobuWorldManifest } from './interactiveBoard.ts';
import { mergeWorldManifests, type WorldMergeConflict } from './worldManifestMerge.ts';

export type WorldSavePlan =
  | { ok: true; world: ByobuWorldManifest; archive: CastArchiveEntry[]; mergedLatest: boolean }
  | { ok: false; conflicts: WorldMergeConflict[] };

export function planWorldSave(input: {
  storedWorld: unknown;
  rawArchive: unknown;
  cast: unknown;
  draft: unknown;
  /** Manifest loaded when editing began; omit to replace without merging. */
  base?: unknown;
  now?: number;
}): WorldSavePlan {
  const { cast, now } = input;

  // 1. Orphan memos already stored in the work are archived first. The stored
  //    side may legitimately hold more than 64 memos (imports, old versions).
  const stored = stripAndArchiveNonCastNotes(input.storedWorld, input.rawArchive, cast, now, {
    allowOverCap: true,
  });

  // 2. Draft memos for ids that left the cast (stale tab) are archived, never
  //    saved back. More than 64 meaningful memos is refused, not truncated.
  const drafted = stripAndArchiveNonCastNotes(input.draft, stored.archive, cast, now);
  const draft = sanitizeWorldManifest(drafted.world, { preserveRosterText: true });
  if (input.base === undefined) {
    return { ok: true, world: draft, archive: drafted.archive, mergedLatest: false };
  }

  // 3. Three-way merge by id against everything that is stored.
  const merged = mergeWorldManifests(input.base, stored.world, draft);
  if (!merged.ok) return merged;
  const post = stripAndArchiveNonCastNotes(merged.manifest, drafted.archive, cast, now);
  const world = sanitizeWorldManifest(post.world, { preserveRosterText: true });
  return {
    ok: true,
    world,
    archive: post.archive,
    mergedLatest: merged.mergedLatest || JSON.stringify(world) !== JSON.stringify(draft),
  };
}

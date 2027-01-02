// Audience distribution sanitizer. Only call on the structured clone that is
// written to the audience ZIP, never on the production work/script.
//
// This is an ALLOWLIST rebuild, not a delete-list: the audience viewer only
// needs the card spec, the display name, the embedded asset table and the
// playback/boards/engine extensions. Every other card/data field (raw prompts,
// greetings, lore, author notes, imported snapshots, terms, regex...) is dropped.
// What the author chooses to give along for chats is put back afterwards, by audienceExtras.ts.

import { addExtras, type AudienceExtras } from './audienceExtras.ts';
import { liveScenes } from './worldScene.ts';
import { EPISODES_KEY, workEpisodes } from './episodes.ts';

/** Top-level card keys kept for an audience export. */
export const AUDIENCE_CARD_KEYS = ['spec', 'spec_version', 'data'] as const;

/** `card.data` keys kept for an audience export. */
export const AUDIENCE_DATA_KEYS = ['name', 'assets', 'extensions'] as const;

/** Playback (byobu), interactive boards (byobuWorld), stage/engine (byobuEngine) and the episodes of the work. */
export const AUDIENCE_EXTENSION_KEYS = ['byobu', 'byobuWorld', 'byobuEngine', EPISODES_KEY] as const;

/** Production-only cast prompts/profile fields. Unknown/cast credit fields are preserved. */
const PRIVATE_CAST_KEYS = ['guestProfile', 'shareGuestProfile', 'imagePrompt', 'imageNegativePrompt'] as const;

/** Production-only per-line fields. `reading` is only needed while TTS is being generated. */
const PRIVATE_LINE_KEYS = ['reading', 'takeDraft', 'voiceReview', 'detachedAudioParts'] as const;

function pruneToAllowlist(holder: any, allowed: readonly string[]): void {
  if (!holder || typeof holder !== 'object' || Array.isArray(holder)) return;
  const keep = new Set(allowed);
  for (const key of Object.keys(holder)) {
    if (!keep.has(key)) delete holder[key];
  }
}

function prunePrivateKeys(holder: any, privateKeys: readonly string[]): void {
  if (!holder || typeof holder !== 'object' || Array.isArray(holder)) return;
  for (const key of privateKeys) delete holder[key];
}

export function stripPrivateForAudience(card: any): any {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return card;

  const data = card.data;
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    pruneToAllowlist(data, AUDIENCE_DATA_KEYS);

    const extensions = data.extensions;
    if (extensions && typeof extensions === 'object' && !Array.isArray(extensions)) {
      pruneToAllowlist(extensions, AUDIENCE_EXTENSION_KEYS);

      if (EPISODES_KEY in extensions) {
        // Only what playing them needs, whatever else the file they came from had in them.
        const items = workEpisodes(card).map(({ id, kind, title, group, date, createdAt, cover, who, script: own }) => {
          const lines = structuredClone(own.lines);
          for (const line of lines) prunePrivateKeys(line, PRIVATE_LINE_KEYS);
          return { id, kind, title, ...(group ? { group } : {}), ...(date ? { date } : {}), createdAt, ...(cover ? { cover } : {}), who, script: { ...structuredClone(own), lines } };
        });
        if (items.length) extensions[EPISODES_KEY] = { version: 1, items };
        else delete extensions[EPISODES_KEY];
      }

      const script = extensions.byobu;
      // Only notes for real, current cast members are visible in the roster.
      // Legacy orphan notes must never travel in a public archive.
      const world = extensions.byobuWorld;
      if (world && typeof world === 'object' && 'rosterNotes' in world) {
        const notes = world.rosterNotes;
        const cast = script?.cast;
        const live = cast && typeof cast === 'object' && !Array.isArray(cast);
        // This map can come from an external card. The audience roster reads only
        // role, profile and tags: never pass through private extension data on a live entry.
        const kept = notes && typeof notes === 'object' && !Array.isArray(notes)
          ? Object.fromEntries(Object.entries(notes).flatMap(([id, raw]) => {
              if (!live || id === 'narrator' || !Object.hasOwn(cast, id) || !cast[id] || typeof cast[id] !== 'object' ||
                  Array.isArray(cast[id]) || !raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
              const value = raw as Record<string, unknown>, shown: Record<string, unknown> = {};
              for (const key of ['role', 'profile']) {
                if (typeof value[key] === 'string' && value[key].trim()) shown[key] = value[key];
              }
              if (Array.isArray(value.tags)) {
                const tags = value.tags.filter((t): t is string => typeof t === 'string' && !!t.trim());
                if (tags.length) shown.tags = tags;
              }
              // Do not clamp legacy text or rename the actor while exporting.
              return Object.keys(shown).length ? [[id, shown]] : [];
            }))
          : {};
        // An empty list and none at all are the same to the audience.
        if (Object.keys(kept).length) world.rosterNotes = kept;
        else delete world.rosterNotes;
      }
      if (world && typeof world === 'object' && 'scenes' in world) {
        const scenes = liveScenes(world.scenes, script);
        if (scenes.length) world.scenes = scenes;
        else delete world.scenes;
      }
      if (script && typeof script === 'object' && !Array.isArray(script)) {
        delete script.regexRules;
        if (script.book && typeof script.book === 'object' && !Array.isArray(script.book)) {
          delete script.book.presets;
        }
        if (script.cast && typeof script.cast === 'object' && !Array.isArray(script.cast)) {
          for (const actor of Object.values(script.cast)) prunePrivateKeys(actor, PRIVATE_CAST_KEYS);
        }
        if (Array.isArray(script.lines)) {
          for (const line of script.lines) prunePrivateKeys(line, PRIVATE_LINE_KEYS);
        }
      }
    }
  }

  pruneToAllowlist(card, AUDIENCE_CARD_KEYS);
  return card;
}

const sorted = (_key: string, v: unknown) => (v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);

/**
 * What an audience copy says about a work, for telling whether it has changed.
 * Notes and drafts that never leave the work do not count, nor does the
 * bookkeeping an export rebuilds; the materials are compared by themselves.
 * `keep`: what goes along for chats counts as well, and only that.
 */
export function audienceContent({ card, sceneManifest }: { card: any; sceneManifest?: unknown }, keep?: AudienceExtras): string {
  const copy = addExtras(stripPrivateForAudience(structuredClone(card)), card, keep);
  delete copy.data?.assets;
  const script = copy.data?.extensions?.byobu;
  for (const key of ['addedSounds', 'addedImages']) delete script?.[key];
  for (const line of Array.isArray(script?.lines) ? script.lines : []) {
    delete line?.lineId;
    delete line?.art?.savedCamera;
  }
  return JSON.stringify([copy, sceneManifest ?? null], sorted);
}

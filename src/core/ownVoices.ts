import { declaredAssets } from './assetAliases.ts';
import { assetUsages } from './assetTrashModel.ts';
import { EPISODE_VOICE, episodeVoices, readEpisode } from './episodes.ts';

const MADE = new RegExp(`^${EPISODE_VOICE}[0-9a-f]{32}$`);
/**
 * Sounds that were copied for the memories of the reader and that nothing in the work uses. What is given away without the chats
 * goes without them, too. Also one whose memory is no more: an earlier version, which takes it for an empty chat, leaves its sound behind.
 */
export function ownVoices(card: any, scenes: unknown, names: Iterable<string>, sessions: readonly { episode?: unknown }[]): Set<string> {
  const mine = new Set(sessions.flatMap((s) => { const e = s.episode ? readEpisode(s.episode) : null; return e ? episodeVoices(e) : []; }));
  const found = [...names].filter((name) => name.startsWith(EPISODE_VOICE) && (mine.has(name) || MADE.test(name)));
  if (!found.length) return new Set();
  const used = assetUsages(card, scenes), declared = new Set(declaredAssets(card).map((a) => a.name));
  return new Set(found.filter((name) => !used.has(name) && !declared.has(name)));
}

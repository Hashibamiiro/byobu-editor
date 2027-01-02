import type { Episode } from '../core/episodes';

/** The day that stands on it: what the author wrote, or when it was kept. */
export const dayOf = (episode: Episode, lang: string): string =>
  episode.date ?? (episode.createdAt ? new Date(episode.createdAt).toLocaleDateString(lang, { year: 'numeric', month: 'long', day: 'numeric' }) : '');

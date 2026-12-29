import { extractWorkLorebook, serializeWorkLorebookEntries, type LorebookEntry } from './lorebook.ts';
import { extractWorkRegexRules, type RegexRule } from './regexEngine.ts';

/**
 * What a work has for talking with its characters. None of it is in an audience copy by itself: the sanitizer
 * takes all of it out, and only what the author has chosen for this export is put back, item by item.
 */
export type AudienceExtras = { lore?: boolean; profiles?: boolean; regex?: boolean; prompts?: boolean };

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const filled = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const castOf = (card: any): Array<[string, Record<string, any>]> => {
  const cast = card?.data?.extensions?.byobu?.cast;
  return isObj(cast) ? Object.entries(cast).filter((e): e is [string, Record<string, any>] => isObj(e[1])) : [];
};
/** Only a profile that is sent to the model does anything for the audience; another one is a note of the author. */
const isShared = (actor: Record<string, any>) => filled(actor.guestProfile) && actor.shareGuestProfile === true;
const PROMPTS = ['imagePrompt', 'imageNegativePrompt'] as const;

export type ExtrasFound = {
  lore: LorebookEntry[];
  regex: RegexRule[];
  /** Names of the characters whose profile, or whose prompts, there are. */
  profiles: string[];
  prompts: string[];
  /** Those whose profile is not sent to the model, and so never goes along. */
  keptProfiles: string[];
};

export function extrasIn(card: any): ExtrasFound {
  const cast = castOf(card), names = (of: (actor: Record<string, any>) => boolean, talks = false) => cast.filter(([id, a]) => of(a) && !(talks && id === 'narrator')).map(([id, a]) => (filled(a.name) ? a.name.trim() : id));
  return {
    lore: extractWorkLorebook(card),
    regex: extractWorkRegexRules(card),
    profiles: names(isShared, true),
    prompts: names((a) => PROMPTS.some((k) => filled(a[k])), true),
    keptProfiles: names((a) => filled(a.guestProfile) && !isShared(a), true),
  };
}

/** Puts what was chosen from the work into its sanitized copy. Changes the copy only. */
export function addExtras(copy: any, card: any, keep: AudienceExtras = {}): any {
  const extensions = copy?.data?.extensions;
  if (!isObj(extensions)) return copy;
  // As the app reads them, wherever they came from: fields it does not know stay behind.
  if (keep.lore) { const all = extractWorkLorebook(card); if (all.length) extensions.byobuLore = serializeWorkLorebookEntries(all); }
  if (keep.regex) { const all = extractWorkRegexRules(card); if (all.length) extensions.byobuRegex = structuredClone(all); }
  const cast = new Map(castOf(copy));
  for (const [id, actor] of castOf(card)) {
    const to = cast.get(id);
    if (!to) continue;
    // The narrator is nobody, to a chat model or in a picture.
    if (id === 'narrator') continue;
    if (keep.profiles && isShared(actor)) { to.guestProfile = actor.guestProfile; to.shareGuestProfile = true; }
    if (keep.prompts) for (const k of PROMPTS) if (filled(actor[k])) to[k] = actor[k];
  }
  return copy;
}

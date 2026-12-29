import { OUTFIT_KEYS } from './appearance.ts';
import { blinksFor, facesOn, lipsFor } from './faceParts.ts';
import { cleanMotion, type Motion } from './poise.ts';

/**
 * A character may move otherwise in one of its outfits: a long skirt, bare arms. `cast[id].outfitMotions`
 * has such settings by the name of the outfit, each complete in itself; one that has none moves as usual.
 */
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The outfit a picture shows, by its name: its own picture, or one with a face laid over it. */
export function outfitOf(actor: any, picture: string): string | undefined {
  if (!picture) return undefined;
  const all = OUTFIT_KEYS.flatMap((k) => (isObj(actor?.[k]) ? Object.entries(actor[k]) : [])).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]);
  return (all.find(([, asset]) => asset === picture) ?? all.find(([, asset]) => facesOn(actor, asset).some((f) => f.name === picture)))?.[0];
}

/** What is written down for one outfit; undefined when it moves as usual. An empty one is one that goes by the standard. */
export const motionIn = (actor: any, outfit: string): Motion | undefined =>
  (isObj(actor?.outfitMotions) && Object.hasOwn(actor.outfitMotions, outfit) && isObj(actor.outfitMotions[outfit]) ? cleanMotion(actor.outfitMotions[outfit]) ?? {} : undefined);

/** How a character moves in the picture that is shown. `worn`: the outfit it has on, '' the usual clothes, where that is known; one picture may be of both. */
export function motionOf(actor: any, picture: string, worn?: string): Motion {
  const isOf = (asset: unknown) => typeof asset === 'string' && !!asset && (asset === picture || facesOn(actor, asset).some((f) => f.name === picture));
  const shown = worn ? OUTFIT_KEYS.some((k) => isObj(actor?.[k]) && Object.hasOwn(actor[k], worn) && isOf(actor[k][worn]))
    : worn === '' && [actor?.expressions, actor?.sprites].some((all) => isObj(all) && Object.values(all).some(isOf));
  const outfit = !isObj(actor?.outfitMotions) ? undefined : shown ? worn || undefined : outfitOf(actor, picture);
  return (outfit !== undefined ? motionIn(actor, outfit) : undefined) ?? cleanMotion(actor?.motion) ?? {};
}

/** Faces, eyes and mouths among these pictures that go on this one, by their names. */
export function partsAmong(names: ReadonlyArray<string>, picture: string): string[] {
  const all = { faces: [...names] }, faces = facesOn(all, picture).map((f) => f.name);
  return [...new Set([...faces, ...[picture, ...faces].flatMap((n) => [...Object.values(blinksFor(all, n)), ...Object.values(lipsFor(all, n))])])].filter((n): n is string => !!n && n !== picture);
}

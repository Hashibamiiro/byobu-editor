/**
 * A card may name one file twice. The second name gets a material of its own only when the
 * work uses it: nothing would be shown (or heard) under it otherwise, while an unused one
 * would only be stored twice.
 */
const VARIANT = /_0[1-6]$/;

/** Where a file of the package lies, however the card writes it. */
export const packedPath = (uri: string): string => uri.replace(/^embedd?ed:\/\//i, '').replace(/^\.?\//, '');
/** "ccdefault:", an address on the web or data in the card itself: no file of the package. */
const ELSEWHERE = /^(?!embedd?ed:)[a-z][a-z0-9+.-]*:/i;

type Declared = { name: string; uri: string };
/** Every file the card names, in both of the lists a card may have. */
export function declaredAssets(card: any): Declared[] {
  const { assets, extensions } = card?.data ?? {}, more = extensions?.risuai?.additionalAssets;
  return [
    ...(Array.isArray(assets) ? assets.map((a: any) => ({ name: a?.name, uri: a?.uri })) : []),
    ...(Array.isArray(more) ? more.map((a: any) => ({ name: a?.[0], uri: a?.[1] })) : []),
  ].filter((a): a is Declared => typeof a.name === 'string' && !!a.name && typeof a.uri === 'string' && !!a.uri);
}

/** In these the author names the entries: "text" may be an expression. */
const NAMED_BY_AUTHOR = ['expressions', 'sprites', 'outfits', 'outfit', 'costume'];
/** Every text in the work that could be the name of a material; what is read or said is none. */
export function namesInUse(...parts: unknown[]): Set<string> {
  const names = new Set<string>();
  const visit = (value: unknown, named = false): void => {
    if (typeof value === 'string') { if (value.length <= 300) names.add(value); }
    else if (value && typeof value === 'object') for (const [key, v] of Object.entries(value)) if (named || key !== 'text' || typeof v !== 'string') visit(v, NAMED_BY_AUTHOR.includes(key));
  };
  parts.forEach((part) => visit(part));
  return names;
}

export const usesName = (names: ReadonlySet<string>, name: string): boolean =>
  names.has(name) || names.has(name.replace(VARIANT, ''));

/** Second names in use that no material answers to, by the material that is the same file. */
export function missingAliases(
  declared: ReadonlyArray<{ name?: unknown; uri?: unknown }>,
  available: ReadonlySet<string>,
  names: ReadonlySet<string>,
  /** A DB row carries a name, not the ZIP path whose bytes were imported. */
  purpose: 'reference' | 'materialize' = 'reference',
): Map<string, string[]> {
  const out = new Map<string, string[]>(), done = new Set<string>();
  const files = declared.flatMap((a) => (typeof a.name === 'string' && typeof a.uri === 'string' && !ELSEWHERE.test(a.uri) && packedPath(a.uri) ? [{ name: a.name, path: packedPath(a.uri) }] : []));
  const paths = new Map<string, Set<string>>();
  if (purpose === 'materialize') for (const {name, path} of files) {
    if (!paths.has(name)) paths.set(name, new Set());
    paths.get(name)!.add(path);
  }
  // Keep possible references for deletion protection, but never manufacture bytes
  // from a declaration the reader may have skipped after a duplicate name.
  const definite = (name: string) => purpose === 'reference' || paths.get(name)?.size === 1;
  const there = files.filter((a) => available.has(a.name) && definite(a.name));
  // The reader also finds a file with or without "assets/". Two files of that kind are told apart.
  const short = (path: string) => path.replace(/^assets\//, '');
  const same = (path: string) => {
    const exact = there.find((a) => a.path === path);
    if (exact) return exact;
    const near = there.filter((a) => short(a.path) === short(path));
    return new Set(near.map((a) => a.path)).size === 1 ? near[0] : undefined;
  };
  for (const a of files) {
    if (!definite(a.name) || available.has(a.name) || done.has(a.name) || !usesName(names, a.name)) continue;
    done.add(a.name);
    const real = same(a.path)?.name;
    if (real !== undefined) out.set(real, [...(out.get(real) ?? []), a.name]);
  }
  return out;
}

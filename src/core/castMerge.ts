/**
 * A form for a character holds what was there when it was opened. Other windows go on meanwhile and may
 * give the same character faces or eyes; those stay. Only what both have changed cannot be settled here.
 */
export class CastConflict extends Error {}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** `mine` is in the form, `was` when it was opened, `is` in the work now. */
export function settleValue<T>(mine: T, was: T, is: T, what: string): T {
  if (same(is, was) || same(mine, is)) return mine;
  if (same(mine, was)) return is;
  throw new CastConflict(what);
}

/** The rows of the form with what has been added, exchanged or taken away elsewhere. A row with a file is a new picture. */
export function settleRows<R extends { key: string; assetName: string; file?: File | null }>(
  rows: ReadonlyArray<R>, was: Record<string, string>, is: Record<string, string>, make: (key: string, assetName: string) => R,
): R[] {
  let out = [...rows];
  for (const key of new Set([...Object.keys(was), ...Object.keys(is)])) {
    if (was[key] === is[key]) continue;
    const row = out.find((r) => r.key.trim() === key), mine = row ? (row.file ? row.file : row.assetName) : undefined;
    if (mine === is[key]) continue;
    if (mine !== was[key]) throw new CastConflict(key);
    if (is[key] === undefined) out = out.filter((r) => r !== row);
    else if (row) out = out.map((r) => (r === row ? { ...r, assetName: is[key] } : r));
    else out.push(make(key, is[key]));
  }
  return out;
}

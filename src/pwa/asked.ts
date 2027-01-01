/** What the reader has asked for, and whose worker it is: both for this folder of the site alone. Others may hold an app as well, or this one once more. */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Worker = { scriptURL: string } | null;

/** Until 7.0.1 there was one name for the whole site. It holds until it is taken over under the name of this folder. */
export const BEFORE = 'byobu.offline';
export const nameFor = (scope: string): string => `${BEFORE}|${scope}`;
export function isAsked(st: Store | null, scope: string): boolean {
  try { return (st?.getItem(nameFor(scope)) ?? st?.getItem(BEFORE)) === 'on'; } catch { return false; }
}
/** False if the browser would not store it: from the next time on it would be as before. */
export function keepAsked(st: Store | null, scope: string, on: boolean): boolean {
  try {
    if (on) st?.setItem(nameFor(scope), 'on');
    // The page of the version before may still come out of the browser's own cache, and goes by the old name.
    // Turned off is written down: asked for anew under the old name, in another folder, it is not on again here.
    else { st?.removeItem(nameFor(scope)); st?.removeItem(BEFORE); st?.setItem(nameFor(scope), 'off'); }
  } catch { /* told below */ }
  return isAsked(st, scope) === on;
}
export const isOurs = (reg: { scope: string; installing: Worker; waiting: Worker; active: Worker }, scope: string): boolean =>
  reg.scope === scope && [reg.installing, reg.waiting, reg.active].every((sw) => !sw || sw.scriptURL === new URL('sw.js', scope).href);

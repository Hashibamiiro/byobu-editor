import Dexie, { type DBCore, type DBCoreKeyRange, type DBCoreMutateRequest, type DBCoreTransaction, type Middleware } from 'dexie';
import { type FileOwner, stillTheWork } from '../core/settingsImportText.ts';

/** Which work a row belongs to. What is not listed here belongs to none. */
const OF_ROW: Record<string, (row: any) => string> = {
  cartridges: (row) => row.id, assets: (row) => row.cartridgeId, sessions: (row) => row.cartridgeId,
  audio: (row) => row.owner, assetTrash: (row) => row.owner, lineTrash: (row) => row.owner, lineTrashAudio: (row) => row.owner,
};
/** The same from the key alone, where it is part of it. */
const OF_KEY: Record<string, (key: any) => string> = { cartridges: (key) => key, assets: (key) => key[0], audio: (key) => key[0] };

let shown: (id: string) => FileOwner | undefined = () => undefined;
let moved: (error: Error) => void = () => {};
/** `look`: the work of that id as this tab shows it, if it does. `tell`: something was not written. */
export function showsWorks(look: typeof shown, tell: typeof moved): void { shown = look; moved = tell; }

const free = new WeakSet<object>();
/** For what puts works in the place of others, and knows it: nothing in this transaction is looked at. */
export function takesTheirPlace(tx: { idbtrans: object }): void { free.add(tx.idbtrans); }

const EVERYTHING: DBCoreKeyRange['type'] = 3;
/**
 * A backup restored in another tab may have put another work here, under the very same id. Whatever this tab then does to it, with
 * the one of before on its screen, was not meant for this one. So every write is looked at here, on its way to the database, and not
 * where it is made: there are more than a hundred such places. It is compared once in each transaction, with the work as it is stored.
 */
export const sameWork: Middleware<DBCore> = {
  stack: 'dbcore',
  name: 'sameWork',
  create(down) {
    // Dexie's own promises throughout: with others its transaction would be lost track of.
    const { resolve, all } = { resolve: <T>(value: T) => Dexie.Promise.resolve(value), all: (list: unknown[]) => Dexie.Promise.all(list) };
    const looked = new WeakMap<DBCoreTransaction, Map<string, PromiseLike<unknown>>>();
    const check = (trans: DBCoreTransaction, id: string): PromiseLike<unknown> => {
      let known = looked.get(trans);
      if (!known) looked.set(trans, known = new Map());
      let result = known.get(id);
      if (!result) {
        const here = shown(id);
        // Not compared again further on: by then it may have been changed, or deleted, by this very transaction.
        known.set(id, result = here ? down.table('cartridges').get({ trans, key: id }).then((stored: FileOwner | undefined) => {
          try { stillTheWork(here, stored); } catch (e) { moved(e as Error); throw e; }
        }) : resolve(null));
      }
      return result;
    };
    const ofKeys = (name: string, trans: DBCoreTransaction, all: readonly any[]): PromiseLike<string[]> => {
      if (OF_KEY[name]) return resolve(all.map(OF_KEY[name]));
      // Its sound may be large; the line it was deleted with is not.
      const sound = name === 'lineTrashAudio', table = sound ? 'lineTrash' : name, keys = sound ? [...new Set(all.map((key) => key[0]))] : [...all];
      return down.table(table).getMany({ trans, keys }).then((rows) => rows.filter(Boolean).map(OF_ROW[table]));
    };
    const owners = (name: string, req: DBCoreMutateRequest): PromiseLike<string[]> => {
      if (req.type === 'add' || req.type === 'put') return resolve(req.values.map(OF_ROW[name]));
      if (req.type === 'delete') return ofKeys(name, req.trans, req.keys);
      // A whole table that is emptied is meant to be.
      if (req.range.type === EVERYTHING) return resolve([]);
      const table = down.table(name);
      return table.query({ trans: req.trans, values: false, query: { index: table.schema.primaryKey, range: req.range } }).then(({ result }) => ofKeys(name, req.trans, result));
    };
    return {
      ...down,
      transaction(stores, mode, options) {
        const more = mode === 'readwrite' && stores.some((name) => OF_ROW[name]) ? ['cartridges', ...(stores.includes('lineTrashAudio') ? ['lineTrash'] : [])] : [];
        return down.transaction([...new Set([...stores, ...more])], mode, options);
      },
      table(name) {
        const table = down.table(name);
        if (!OF_ROW[name]) return table;
        return {
          ...table,
          mutate(req) {
            if (free.has(req.trans)) return table.mutate(req);
            return resolve(null).then(() => owners(name, req)).then((ids) => all([...new Set(ids)].map((id) => check(req.trans, id)))).then(() => table.mutate(req));
          },
        };
      },
    };
  },
};

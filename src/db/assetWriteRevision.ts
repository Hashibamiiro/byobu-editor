import type { DBCore, Middleware } from 'dexie';
import { uuid } from '../core/stable.ts';

/** Authoring identity, independent of MIME, name and bytes. Assign inside each local write,
 * including backup imports and batch swaps. Legacy rows gain a mark the first time they change.
 * Does not read blobs or add an IndexedDB store/index. */
export const assetWriteRevision: Middleware<DBCore> = {
  stack: 'dbcore', name: 'assetWriteRevision',
  create(down) {
    return { ...down, table(name) {
      const table = down.table(name);
      if (name !== 'assets') return table;
      return { ...table, mutate(req) {
        return table.mutate(req.type === 'add' || req.type === 'put'
          ? { ...req, values: req.values.map(row => ({...row, annotationRevision: uuid()})) }
          : req);
      }};
    }};
  },
};

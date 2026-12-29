import { db } from '../db/database';
import { takesTheirPlace } from '../db/sameWork.ts';
import { startMaterials, withMeta } from './assetTrash';
import { stillTheWork } from './settingsImportText.ts';
import type { CartridgeRecord } from '../types/storage';
import { declaredAssets, missingAliases } from './assetAliases.ts';
import { assetUsages, lineAssetRefs } from './assetTrashModel.ts';

/**
 * Up to 6.5.4 a file with two names became a material under the first one only, and what the
 * work showed or played under the second was missing. Such a work gets it when it is opened,
 * as it would if it were read anew.
 */
export async function addMissingAliases(work: CartridgeRecord): Promise<CartridgeRecord> {
  const declared = declaredAssets(work.card);
  if (new Set(declared.map((a) => a.name)).size < 2) return work;
  const missing = async (record: CartridgeRecord) => {
    const available = new Set((await db.assets.where('cartridgeId').equals(record.id).primaryKeys()).map(([, name]) => name));
    if (declared.every((a) => available.has(a.name))) return [];
    // Just what could not be deleted either: a material the author has thrown away does not come back.
    const deleted = await db.lineTrash.where('owner').equals(record.id).toArray();
    const used = new Set([...assetUsages(record.card, record.sceneManifest).keys(), ...deleted.flatMap((row) => lineAssetRefs(row.line).map((ref) => ref.name))]);
    return [...missingAliases(declaredAssets(record.card), available, used, 'materialize')];
  };
  if (!(await missing(work)).length) return work;
  return withMeta((moved) => db.transaction('rw', db.cartridges, db.assets, db.lineTrash, db.assetTrash, async (tx) => {
    const fresh = await db.cartridges.get(work.id);
    if (!fresh) return work;
    // It is being opened: this tab may still show the one that was here before.
    stillTheWork(work, fresh); takesTheirPlace(tx);
    const added: string[] = [];
    for (const [real, names] of await missing(fresh)) {
      const material = await db.assets.get([work.id, real]);
      if (!material) continue;
      await db.assets.bulkAdd(names.map((name) => ({ ...material, name })));
      added.push(...names);
    }
    await startMaterials(work.id, added, moved);
    const filled = { ...fresh, assetCount: await db.assets.where('cartridgeId').equals(work.id).count() };
    await db.cartridges.put(filled);
    return filled;
  }));
}

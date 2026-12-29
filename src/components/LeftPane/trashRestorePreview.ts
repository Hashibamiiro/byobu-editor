import {db} from '../../db/database';
import {planLineTrashRestore} from '../../core/lineTrash';

/**
 * Plan the restored script for warning previews from the stored line-trash
 * metadata. Audio rows are irrelevant to staging and are intentionally not read.
 */
export async function previewDeletedLineRestoreScript(id: string, script: any, slot: number): Promise<any | null> {
  if (typeof id !== 'string' || !id) return null;
  const record = await db.lineTrash.get(id);
  if (!record) return null;
  try {
    return planLineTrashRestore(record.owner, record, [], script, slot, []).script;
  } catch {
    return null;
  }
}

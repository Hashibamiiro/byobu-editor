// UI confirmations must stay bound to the row the person actually saw. A restore
// reuses its ID for a different blob. Normal app swaps advance createdAfter().
import type { AssetTrashRecord } from '../db/database';

export const TRASH_CHANGED = 'ごみ箱が更新されました。選び直してください。';

export function sameShownTrash(a: AssetTrashRecord, b: AssetTrashRecord): boolean {
  return a.id === b.id && a.owner === b.owner && a.name === b.name && a.created === b.created &&
    a.blob.size === b.blob.size && a.blob.type === b.blob.type && a.reason === b.reason &&
    a.materialFamily === b.materialFamily && a.alias === b.alias && a.memo === b.memo &&
    a.groupId === b.groupId && a.groupSize === b.groupSize && a.groupIndex === b.groupIndex;
}

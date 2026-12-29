/**
 * DB-backed preflight for optional line-trash export. Queries only selected
 * works, reads metadata before audio, and skips audio entirely when the option
 * is off/light or the selected works have no archived deleted lines.
 */
import { db } from '../db/database.ts';
import {
  loadLineTrashPreflight,
  type LineTrashPreflightSource,
  type LineTrashPreflightSummary,
} from '../components/backupLineTrashModel.ts';

export const lineTrashDbSource: LineTrashPreflightSource = {
  async listTrash(workIds) {
    const ids = [...new Set(workIds)];
    if (!ids.length) return [];
    const rows = await db.lineTrash.where('owner').anyOf(ids).toArray();
    return rows.slice().sort((a, b) => a.id.localeCompare(b.id));
  },
  async listAudio(trashIds) {
    const ids = [...new Set(trashIds)];
    if (!ids.length) return [];
    const rows = await db.lineTrashAudio.where('trashId').anyOf(ids).toArray();
    return rows.slice().sort((a, b) => `${a.trashId}\u0000${a.key}`.localeCompare(`${b.trashId}\u0000${b.key}`));
  },
};

export function preflightLineTrashForWorks(
  kind: 'light' | 'full',
  includeLineTrash: boolean,
  workIds: string[],
): Promise<LineTrashPreflightSummary> {
  return loadLineTrashPreflight(lineTrashDbSource, { kind, includeLineTrash, workIds });
}

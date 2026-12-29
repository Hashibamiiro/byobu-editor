// Pure grouping rules for trash rows created by one batch replacement.
export type TrashGroupable = {
  id: string;
  created: number;
  groupId?: string;
  groupSize?: number;
  groupIndex?: number;
};

export type TrashBucket<T extends TrashGroupable> = {
  key: string;
  groupId: string;
  rows: T[];
  groupSize: number;
  remaining: number;
};

/** Collect rows by optional groupId while preserving the list's first-seen order. */
export function groupTrashRows<T extends TrashGroupable>(rows: T[]): TrashBucket<T>[] {
  const buckets: TrashBucket<T>[] = [];
  const byGroup = new Map<string, TrashBucket<T>>();
  for (const row of rows) {
    const groupId = typeof row.groupId === 'string' ? row.groupId : '';
    if (!groupId) {
      buckets.push({key: row.id, groupId: '', rows: [row], groupSize: 1, remaining: 1});
      continue;
    }
    let bucket = byGroup.get(groupId);
    if (!bucket) {
      bucket = {key: `group:${groupId}`, groupId, rows: [], groupSize: 1, remaining: 0};
      byGroup.set(groupId, bucket);
      buckets.push(bucket);
    }
    bucket.rows.push(row);
  }
  for (const bucket of buckets) {
    if (!bucket.groupId) continue;
    bucket.rows.sort((a, b) => {
      const ai = Number.isInteger(a.groupIndex) ? a.groupIndex! : Number.MAX_SAFE_INTEGER;
      const bi = Number.isInteger(b.groupIndex) ? b.groupIndex! : Number.MAX_SAFE_INTEGER;
      if (ai !== bi) return ai - bi;
      return a.created - b.created;
    });
    const declared = bucket.rows.reduce((n, r) => (
      Number.isInteger(r.groupSize) && (r.groupSize ?? 0) > n ? r.groupSize! : n
    ), 0);
    bucket.remaining = bucket.rows.length;
    bucket.groupSize = Math.max(declared, bucket.rows.length);
  }
  return buckets;
}

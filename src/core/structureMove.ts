/**
 * Pure line-index math shared by script structure planning and audio remapping.
 *
 * `index` and `to` are zero-based line indices and `to` is the FINAL index of
 * the moved line after removal (e.g. moving line 0 to `to: 1` swaps lines 0
 * and 1). Every helper here maps references by line identity, never by
 * recomputing ranges independently.
 */

/** Map an old zero-based line index to its new index when `index` moves to `to`. */
export function moveLineIndex(value: number, index: number, to: number): number {
  if (value === index) return to;
  if (index < to && value > index && value <= to) return value - 1;
  if (to < index && value >= to && value < index) return value + 1;
  return value;
}

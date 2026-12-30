/** So many times as wide as the others at most: with many side by side, they are still to be seen. */
export const OPEN_MOST = 6;
/**
 * How much of a row goes to the one who speaks, where each of the `others` has 1: as much as its picture, drawn
 * as high as the row, is wide. `ratio`: the width of the picture by its height. Where all have that much room anyway, nobody gets more.
 */
export function openTo(width: number, height: number, ratio: number, others: number): number {
  const wide = height * ratio;
  if (!others || !(wide > 0) || wide >= width) return OPEN_MOST;
  return Math.round(Math.max(1, Math.min(OPEN_MOST, (wide * others) / (width - wide))) * 1000) / 1000;
}

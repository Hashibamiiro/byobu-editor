export interface DeletedLineItem {
  id: string;
  index: number;
  speaker: string;
  text: string;
  created: number;
  takeCount: number;
  memoCount: number;
  suggestedIndex?: number;
  backdropUnverified?: boolean;
}

const isInt = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);

export function clampRestoreSlot(value: number, lineCount: number): number {
  const max = Number.isSafeInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(Math.trunc(value), max));
}

/** restoreScriptTrash takes a zero-based insertion slot: 0..lineCount inclusive. */
export function isValidRestoreSlot(value: unknown, lineCount: number): value is number {
  const max = Number.isSafeInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  return isInt(value) && value >= 0 && value <= max;
}

export function defaultRestoreSlot(item: Pick<DeletedLineItem, 'index' | 'suggestedIndex'>, lineCount: number): number {
  const max = Number.isSafeInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  const preferred = isInt(item?.suggestedIndex) ? item.suggestedIndex : item?.index;
  return clampRestoreSlot(typeof preferred === 'number' ? preferred : 0, max);
}

export function restoreSlotLabel(slot: number, lineCount: number): string {
  const max = Number.isSafeInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  const value = clampRestoreSlot(slot, max);
  if (value >= max) return max === 0 ? '先頭（末尾）' : `末尾（${max}行目の後）`;
  return value === 0 ? `先頭（1行目の前）` : `${value + 1}行目の前`;
}

export function restoreSlotOptions(lineCount: number): Array<{value: number; label: string}> {
  const max = Number.isSafeInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  return Array.from({length: max + 1}, (_, slot) => ({value: slot, label: restoreSlotLabel(slot, max)}));
}

function snippet(text: string, max = 34): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function trashItemTitle(item: DeletedLineItem, cast?: Record<string, any>): string {
  const raw = typeof item.speaker === 'string' && item.speaker ? item.speaker : '（話者不明）';
  const name = cast?.[raw]?.name;
  const speaker = typeof name === 'string' && name.trim() ? name : raw;
  const text = typeof item.text === 'string' ? item.text : '';
  return `${speaker}「${snippet(text)}」`;
}

export function trashItemCounts(item: DeletedLineItem): string {
  const takes = Number.isSafeInteger(item.takeCount) && item.takeCount > 0 ? item.takeCount : 0;
  const memos = Number.isSafeInteger(item.memoCount) && item.memoCount > 0 ? item.memoCount : 0;
  return `テイク ${takes}件 ・ メモ ${memos}件`;
}

export function trashRestoreNote(): string {
  return '復元すると、削除時に端末へ保存されていたテイクとメモも行と一緒に戻ります。行番号は現在の台本に合わせて調整されます。削除時に他の行へ引き継いだ登場・退場・CG・場面・演出・音響は、この行と一緒には戻りません。';
}

export function trashPurgeWarning(item: DeletedLineItem): string {
  return `この行と保存済みのテイク・メモ（テイク ${Math.max(0, item.takeCount | 0)}件、メモ ${Math.max(0, item.memoCount | 0)}件）を端末から完全に削除します。完全に削除すると元に戻せません。`;
}

export function trashEmptyNote(): string {
  return '削除した行はありません。行を削除すると、その行と端末に保存されていたテイク・メモがこの端末のごみ箱に保存されます。';
}

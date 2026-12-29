import { readRawSetting, settingsWipeGeneration } from './browserLocalStorage.ts';

/** A global import belongs to the settings generation in which the file was selected. */
export async function settingsImportText(file: Pick<File, 'text'>, generation = settingsWipeGeneration): Promise<string> {
  const before = generation();
  if (before === undefined) throw new Error('保存設定を確認できません。読み込みを中止しました。');
  const text = await file.text();
  if (generation() !== before) throw new Error('読み込み中に保存設定が変わったため、取り込みませんでした。必要ならファイルを選び直してください。');
  return text;
}

/** The work has been deleted or replaced since. */
export class WorkMoved extends Error {}
export type FileOwner = { id: string; workFileInstance?: string };
/** `fresh`: the work as it is stored now, null if it is no more. Not given while that is not known yet. */
export type CheckFileOwner = (fresh?: FileOwner | null) => void;
/**
 * Whether `fresh`, read within the transaction that is to change it, is still the work this tab shows: a backup may have put another
 * in its place, with the very same id. One that is not there any more has been deleted, and what is written for it now would belong to
 * whatever a backup brings back under that id.
 */
export function stillTheWork(shown: FileOwner, fresh: FileOwner | null | undefined): void {
  if (!fresh) throw new WorkMoved('作品がほかの画面で削除されたため、変更しませんでした。作品棚に戻って確かめてください。');
  if (fresh.workFileInstance !== shown.workFileInstance) throw new WorkMoved('作品がほかの画面で復元されたため、変更しませんでした。作品を開き直してから、もう一度操作してください。');
}
/**
 * A file chosen for a work is for that work as it is now. Everything may be deleted in another tab while it is being read, and
 * a backup restored that has a work of the very same id. What this gives throws if so: to be called once the text is there, and
 * again, with the work as it is stored, within the transaction that stores it. The mark in the work is changed together with the
 * work; those in storage are there earlier, but not where storage is full. Where they cannot be read, nothing is taken in.
 */
export function workFileGuard(work: string, read = readRawSetting, shown?: FileOwner): CheckFileOwner {
  const marks = () => ['byobu:setting-wipe-generation:v1', 'byobu.studio.rev.all', `byobu.studio.rev.work.${work}`].map(read), before = marks(), instance = shown?.workFileInstance;
  if (before.includes(undefined)) throw new WorkMoved('作品の保存状態を確認できないため、読み込みを中止しました。');
  return (fresh) => {
    if (marks().some((mark, i) => mark !== before[i]) || (fresh !== undefined && (fresh?.id !== work || (shown && fresh.workFileInstance !== instance)))) {
      throw new WorkMoved('読み込み中に作品が削除または復元されたため、取り込みませんでした。必要ならファイルを選び直してください。');
    }
  };
}

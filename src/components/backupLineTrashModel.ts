/**
 * Pure model for optional deleted-line ("line trash") backup export/restore UI.
 * Keeping this module free of Dexie/browser imports makes the lazy preflight
 * and restore-copy rules directly testable.
 */

export const DEFAULT_INCLUDE_LINE_TRASH = false;
export const DEFAULT_INCLUDE_TAKE_DRAFT = false;

export type BackupKindLike = 'light' | 'full' | string;

export interface LineTrashMetaLike {
  id: string;
  owner: string;
  index?: number;
  created?: number;
  speaker?: string;
  text?: string;
  line?: unknown;
  lineId?: string;
  prevLineId?: string;
  nextLineId?: string;
  takeCount?: number;
  memoCount?: number;
}

export interface LineTrashAudioLike {
  trashId: string;
  owner?: string;
  key: string;
  data?: ArrayBuffer | ArrayBufferView | null;
  /** Optional precomputed size; DB rows carry data instead. */
  size?: number;
}

export interface LineTrashPreflightSummary {
  included: boolean;
  recordCount: number;
  audioCount: number;
  metadataBytes: number;
  audioBytes: number;
  extraBytes: number;
}

export interface LineTrashPreflightSource {
  listTrash(workIds: string[]): Promise<LineTrashMetaLike[]>;
  listAudio(trashIds: string[]): Promise<LineTrashAudioLike[]>;
}

export interface LineTrashPreflightOptions {
  kind: BackupKindLike;
  includeLineTrash: boolean;
  workIds: string[];
}

export interface LineTrashBackupInfoLike {
  kind?: BackupKindLike;
  /** Backend-provided count of archived deleted lines in the backup. */
  lineTrash?: number;
  /** Backend-provided inclusion flag. */
  includeLineTrash?: boolean;
}

export interface LineTrashPreviewView {
  included: boolean;
  count: number;
  label: string;
  restoreNote: string;
}

const encoder = new TextEncoder();

/** Line trash is an opt-in full-backup-only option, independent of meta/trash. */
export function lineTrashExportEnabled(kind: BackupKindLike, checked: boolean): boolean {
  return kind === 'full' && checked === true;
}

/** Take drafts are an opt-in full-backup-only option, independent of meta/trash/lineTrash. */
export function takeDraftExportEnabled(kind: BackupKindLike, checked: boolean): boolean {
  return kind === 'full' && checked === true;
}

export function emptyLineTrashPreflight(included = false): LineTrashPreflightSummary {
  return {
    included,
    recordCount: 0,
    audioCount: 0,
    metadataBytes: 0,
    audioBytes: 0,
    extraBytes: 0,
  };
}

export function lineTrashAudioSize(row: LineTrashAudioLike): number {
  if (typeof row?.size === 'number' && Number.isSafeInteger(row.size) && row.size >= 0) return row.size;
  const data = row?.data;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return 0;
}

/**
 * Estimate the bytes added to a full ZIP by included line trash:
 * manifest metadata JSON (archived line records + audio metadata entries) and
 * the stored take/choice/memo audio bytes themselves.
 */
export function summarizeLineTrashPreflight(
  records: LineTrashMetaLike[],
  audioRows: LineTrashAudioLike[],
  included = true,
): LineTrashPreflightSummary {
  const list = Array.isArray(records) ? records : [];
  const audio = Array.isArray(audioRows) ? audioRows : [];
  if (!list.length && !audio.length) return emptyLineTrashPreflight(included);
  const audioMeta = audio.map((row) => ({
    trashId: row.trashId,
    owner: row.owner,
    key: row.key,
    size: lineTrashAudioSize(row),
  }));
  const metadataText = JSON.stringify(list) + JSON.stringify(audioMeta);
  const metadataBytes = encoder.encode(metadataText).byteLength;
  const audioBytes = audioMeta.reduce((sum, row) => sum + row.size, 0);
  return {
    included,
    recordCount: list.length,
    audioCount: audio.length,
    metadataBytes,
    audioBytes,
    extraBytes: metadataBytes + audioBytes,
  };
}

/**
 * Preflight selected works. Returns before calling the source when the option
 * is off, the backup is light, or no works are selected, so audio rows are
 * never read eagerly. Audio is also skipped when there are no trash records.
 */
export async function loadLineTrashPreflight(
  source: LineTrashPreflightSource,
  options: LineTrashPreflightOptions,
): Promise<LineTrashPreflightSummary> {
  const included = lineTrashExportEnabled(options?.kind ?? '', options?.includeLineTrash === true);
  const workIds = Array.isArray(options?.workIds) ? options.workIds.filter((id) => typeof id === 'string' && id.length > 0) : [];
  if (!included || !workIds.length) return emptyLineTrashPreflight(included);
  const records = await source.listTrash(workIds.slice());
  if (!Array.isArray(records) || !records.length) return emptyLineTrashPreflight(true);
  const trashIds = records.map((row) => row.id).filter((id) => typeof id === 'string' && id.length > 0);
  const audioRows = trashIds.length ? await source.listAudio(trashIds) : [];
  return summarizeLineTrashPreflight(records, Array.isArray(audioRows) ? audioRows : [], true);
}

export function formatLineTrashBytes(n: number): string {
  const bytes = Number.isFinite(n) && n > 0 ? n : 0;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

export function lineTrashPreflightMessage(summary: LineTrashPreflightSummary): string {
  if (!summary?.included) return '';
  if (!summary.recordCount && !summary.audioCount) {
    return '選択した作品に削除した台詞の保管分はありません。';
  }
  return (
    `選択した作品の削除した台詞 ${summary.recordCount}件・保存音声 ${summary.audioCount}件を追加します` +
    `（目安 +${formatLineTrashBytes(summary.extraBytes)}：情報 ${formatLineTrashBytes(summary.metadataBytes)}・` +
    `音声 ${formatLineTrashBytes(summary.audioBytes)}）。`
  );
}

function lineTrashCount(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/**
 * Restore preview count/note from the backend's optional opened.info fields.
 * Older backups and light backups simply show "なし" and zero.
 */
export function lineTrashPreviewView(info: LineTrashBackupInfoLike | null | undefined): LineTrashPreviewView {
  if (!info) {
    return {
      included: false,
      count: 0,
      label: '削除した台詞：なし',
      restoreNote: 'このバックアップには削除した台詞の保管分が含まれていません。',
    };
  }
  const light = info.kind === 'light';
  const included = !light && info.includeLineTrash === true;
  const count = included ? lineTrashCount(info.lineTrash) : 0;
  return {
    included,
    count,
    label: included ? `削除した台詞：収録（${count}件）` : '削除した台詞：なし',
    restoreNote: light
      ? '軽量版には削除した台詞の保管分は含まれません。'
      : included
        ? `バックアップに含まれる削除した台詞の保管分（${count}件）も、選択した作品と一緒に復元します。`
        : 'このバックアップには削除した台詞の保管分が含まれていません。',
  };
}

export function lineTrashOptionHint(): string {
  return (
    '制作バックアップ（ZIP）でだけ選べます。削除した台詞と、その行に保存されたテイク・採用・メモの音声を追加します。' +
    '軽量版・制作保存（.byobu）・設定画面のバックアップには入りません。'
  );
}

export function lineTrashBackupHelpText(): string {
  return (
    '削除した台詞の保管分は、制作バックアップで「削除した台詞を含める」を選んだときだけ収録されます' +
    '（軽量版・制作保存（.byobu）・設定画面のバックアップには入りません）。'
  );
}

export function lineTrashReplaceGuardText(): string {
  return (
    '端末に削除した台詞の保管分がある場合は「すべて置き換える」復元を実行できません。' +
    '先に「削除した行」から保管分を復元・完全削除するか、「別作品として追加」を使用してください。'
  );
}

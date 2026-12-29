import {useCallback, useMemo, useState} from 'react';
import {db, type AssetTrashRecord} from '../../db/database';
import type {CartridgeRecord} from '../../types/storage';
import {assetMeta} from '../../core/assetMeta';
import {trashMime, restoreTrash, purgeTrash, ofAnother} from '../../core/assetTrash';
import {restoreBatch} from '../../core/batchAssets';
import { TRASH_CHANGED } from '../../core/shownTrash.ts';
import {groupTrashRows, type TrashBucket} from '../../core/trashGroups';
import type {SoundTrackLike} from '../../core/assetTrashModel';
import {BlobPreview} from './BlobPreview';
import './assetBatch.css';

type Props = {
  work: CartridgeRecord;
  trash: AssetTrashRecord[];
  rows?: SoundTrackLike[];
  onRestored: (names: string[], swapped: boolean) => Promise<void> | void;
  onPurged: () => Promise<void> | void;
};

const bytes = (n: number) => `${n.toLocaleString('ja-JP')} バイト`;
const reasonLabel = (reason: AssetTrashRecord['reason']) => reason === 'delete' ? '削除' : '置き換え前';

/** Trash list with preview, swap-restore, grouped undo and explicit permanent deletion. */
export function AssetTrash({work, trash, rows, onRestored, onPurged}: Props) {
  const [activeId, setActiveId] = useState<string>();
  const [busyId, setBusyId] = useState('');
  const [busyGroup, setBusyGroup] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const closePreview = useCallback(() => setActiveId(undefined), []);
  const total = trash.reduce((n, row) => n + row.blob.size, 0);
  const buckets = useMemo(() => groupTrashRows(trash), [trash]);
  const busy = !!busyId || !!busyGroup;
  // Of one that was deleted, what is under its name now is about another.
  const aliasOf = (row: AssetTrashRecord) => row.alias || (ofAnother(row, trash, true) ? '' : assetMeta(work.id, row.name).alias);
  const labelOf = (row: AssetTrashRecord) => aliasOf(row) || row.name;

  async function restore(row: AssetTrashRecord) {
    if (busy) return;
    setError('');
    setNotice('');
    window.dispatchEvent(new Event('byobu-preview-stop'));
    setActiveId(undefined);
    setBusyId(row.id);
    try {
      const result = await restoreTrash(work.id, row.id, rows, row);
      const alias = aliasOf(row);
      setNotice(result.swapped
        ? `「${alias || row.name}」を元に戻し、現在の素材をごみ箱へ入れ替えました。`
        : `「${alias || row.name}」をごみ箱から元に戻しました。`);
      await onRestored([result.name], result.swapped);
    } catch (e) {
      if (e instanceof Error && e.message === TRASH_CHANGED) await onPurged();
      setError(e instanceof Error ? e.message : '元に戻せませんでした。');
    } finally {
      setBusyId('');
    }
  }

  async function restoreGroup(bucket: TrashBucket<AssetTrashRecord>) {
    if (busy || !bucket.groupId) return;
    const groupRows = bucket.rows;
    const names = groupRows.map(r => r.name);
    setError('');
    setNotice('');
    window.dispatchEvent(new Event('byobu-preview-stop'));
    setActiveId(undefined);
    setBusyGroup(bucket.groupId);
    try {
      const live = await Promise.all(groupRows.map(r => db.assets.get([work.id, r.name])));
      const anyLive = live.some(Boolean);
      await restoreBatch(work.id, bucket.groupId, rows, groupRows);
      setNotice(anyLive
        ? `一括差し替え前の素材 ${groupRows.length}件をまとめて元に戻し、現在の素材をごみ箱へ入れ替えました。`
        : `一括差し替え前の素材 ${groupRows.length}件をまとめて元に戻しました。`);
      await onRestored(names, anyLive);
    } catch (e) {
      if (e instanceof Error && e.message === TRASH_CHANGED) await onPurged();
      setError(e instanceof Error ? e.message : 'まとめて元に戻せませんでした。');
    } finally {
      setBusyGroup('');
    }
  }

  async function remove(row: AssetTrashRecord) {
    if (busy) return;
    const alias = labelOf(row);
    if (!window.confirm(`ごみ箱の「${alias}」を完全に削除しますか？\nこの操作は取り消せません。`)) return;
    setError('');
    setNotice('');
    window.dispatchEvent(new Event('byobu-preview-stop'));
    setActiveId(undefined);
    setBusyId(row.id);
    try {
      await purgeTrash(work.id, row.id, row);
      setNotice(`「${alias}」を完全に削除しました。`);
      await onPurged();
    } catch (e) {
      if (e instanceof Error && e.message === TRASH_CHANGED) await onPurged();
      setError(e instanceof Error ? e.message : '完全に削除できませんでした。');
    } finally {
      setBusyId('');
    }
  }

  function renderRow(row: AssetTrashRecord) {
    const mime = trashMime(row);
    const alias = aliasOf(row);
    const label = alias || row.name;
    const selected = activeId === row.id;
    const rowBusy = busyId === row.id;
    const groupBadge = row.groupId
      ? `一括${Number.isInteger(row.groupIndex) && Number.isInteger(row.groupSize) ? ` ${row.groupIndex! + 1}/${row.groupSize}` : ''}`
      : '';
    return <div
      key={row.id}
      className="sound-trash-row"
      data-trash-id={row.id}
      data-reason={row.reason}
      data-group-id={row.groupId ?? ''}
      style={{borderTop:'1px solid var(--fuf-border)',padding:'7px 0',display:'flow-root'}}
    >
      <button
        type="button"
        style={{float:'right',marginLeft:6}}
        aria-label={`完全に削除：${row.name}`}
        title="完全に削除（取り消せません）"
        disabled={rowBusy || busy}
        onClick={() => void remove(row)}
      >完全削除</button>
      <button
        type="button"
        style={{float:'right',marginLeft:6}}
        aria-label={`元に戻す：${row.name}`}
        title="現在の素材がある場合は、ごみ箱と入れ替えます"
        disabled={rowBusy || busy}
        onClick={() => void restore(row)}
      >元に戻す</button>
      <button
        type="button"
        style={{float:'right',marginLeft:6}}
        aria-label={`${selected ? '閉じる' : 'プレビュー'}：ごみ箱 ${row.name}`}
        disabled={rowBusy || busy}
        onClick={() => {
          if (selected) return closePreview();
          window.dispatchEvent(new Event('byobu-preview-stop'));
          setActiveId(row.id);
        }}
      >{selected ? '閉じる' : 'プレビュー'}</button>
      <strong data-i18n-ignore="">{label}</strong>{alias && <small data-i18n-ignore=""><br/>{row.name}</small>}<br/>
      <small>
        {groupBadge && <span className="sound-trash-badge">{groupBadge}</span>}
        {reasonLabel(row.reason)}・{bytes(row.blob.size)}・{(mime.startsWith('audio/') ? '音声' : '画像')}
        <br/>{new Date(row.created).toLocaleString('ja-JP', {hour12: false})}
      </small>
      {row.memo && <div data-i18n-ignore="" style={{whiteSpace:'pre-wrap',marginTop:4}}>{row.memo}</div>}
      {selected && <BlobPreview name={row.name} mime={mime} blob={row.blob} close={closePreview} />}
    </div>;
  }

  return <section className="sound-trash" aria-label="ごみ箱" style={{display:'grid',gap:6,minWidth:0,marginTop:10}}>
    <strong>ごみ箱（{trash.length}件・{bytes(total)}）</strong>
    <small>置き換え前・削除した素材を保管します。作品棚の制作バックアップZIPでのみ選択して収録できます。鑑賞版・制作保存・軽量版には入りません。</small>
    <small>一括差し替えで保存された素材は、まとめて元に戻せます。元に戻すと現在の素材と入れ替わり、ごみ箱の素材が復元されます（現在の素材はごみ箱に残ります）。</small>
    {error && <small role="alert">{error}</small>}
    {notice && <small role="status">{notice}</small>}
    <div
      className="sound-trash-list"
      style={{maxHeight:'28dvh',overflow:'auto',overscrollBehavior:'contain',overflowWrap:'anywhere'}}
    >
      {!trash.length && <small>ごみ箱は空です。</small>}
      {buckets.map(bucket => {
        if (!bucket.groupId) return renderRow(bucket.rows[0]);
        const groupLabel = bucket.rows.map(labelOf).join('、');
        const countLabel = bucket.remaining === bucket.groupSize
          ? `${bucket.groupSize}件`
          : `${bucket.remaining}/${bucket.groupSize}件`;
        return <div key={bucket.key} className="sound-trash-group" data-group-id={bucket.groupId}>
          <div className="sound-trash-group-head">
            <strong>一括差し替え（{countLabel}）</strong>
            <button
              type="button"
              aria-label={`まとめて元に戻す：${groupLabel}`}
              title="この一括差し替え前の素材をまとめて元に戻します（現在の素材はごみ箱へ入れ替えます）"
              disabled={busy}
              onClick={() => void restoreGroup(bucket)}
            >{busyGroup === bucket.groupId ? '戻しています…' : 'まとめて元に戻す'}</button>
          </div>
          {bucket.rows.map(renderRow)}
        </div>;
      })}
    </div>
  </section>;
}
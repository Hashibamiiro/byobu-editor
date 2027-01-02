import {useEffect, useMemo, useRef, useState} from 'react';
import type {AssetRecord, CartridgeRecord} from '../../types/storage';
import type {SoundTrack} from '../../core/sound';
import {
  BATCH_LIMITS,
  assignBatchFiles,
  assignFolderFiles,
  batchSelectionError,
  batchAudioDurationError,
  filterFolderBatchFiles,
  findDuplicateTargets,
  validateBatchRows,
  type BatchKind,
  type BatchPreparedState,
  type BatchRow,
} from '../../core/batchAssign';
import {prepareReplacement, type PreparedReplacement} from '../../core/assetReplace';
import {
  assetReferenceSummary,
  formatDurationMs,
  tracksForAsset,
  type ArchivedLineLike,
  type AssetReferenceSummary,
  type SessionLike,
} from '../../core/assetTrashModel';
import {replaceBatch} from '../../core/batchAssets';
import {workFileGuard, type CheckFileOwner} from '../../core/settingsImportText';
import {useIsMobile} from '../../hooks/useIsMobile';
import './assetBatch.css';

type Props = {
  work: CartridgeRecord;
  assets: AssetRecord[];
  rows: SoundTrack[];
  archivedLines?: readonly ArchivedLineLike[];
  sessions?: SessionLike[];
  onDone: (names: string[]) => Promise<void> | void;
  onClose: () => void;
};

type BatchItem = {
  key: string;
  file: File;
  row: BatchRow;
  target: string;
  auto: boolean;
  state: 'idle' | 'pending' | 'ready' | 'error';
  prepared?: PreparedReplacement;
  error: string;
};

type FolderPick = {
  file: File;
  fileName: string;
  relativePath: string;
};

const bytes = (n: number) => `${n.toLocaleString('ja-JP')} バイト`;
const kindLabel = (kind: BatchKind | '') => kind === 'image' ? '画像' : kind === 'audio' ? '音声' : '不明';
const ACCEPT = '.png,.jpg,.jpeg,.webp,.avif,.wav,.mp3,.ogg,.m4a,.flac,.opus,.aac';

/** Folder picking is an optional desktop enhancement; mobile and older engines keep the files picker. */
function folderPickSupported(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const el = document.createElement('input');
    return 'webkitdirectory' in el
      && typeof (el as HTMLInputElement & {webkitdirectory?: unknown}).webkitdirectory !== 'undefined';
  } catch {
    return false;
  }
}

function BatchCompare({asset, prepared, fileName}: {asset: AssetRecord; prepared: PreparedReplacement; fileName: string}) {
  const [beforeUrl, setBeforeUrl] = useState('');
  const [afterUrl, setAfterUrl] = useState('');
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    window.dispatchEvent(new Event('byobu-preview-stop'));
    const before = URL.createObjectURL(asset.blob);
    const after = URL.createObjectURL(prepared.blob);
    setBeforeUrl(before);
    setAfterUrl(after);
    return () => {
      el?.querySelectorAll('audio').forEach(audio => {
        audio.pause();
        audio.removeAttribute('src');
        audio.load();
      });
      URL.revokeObjectURL(before);
      URL.revokeObjectURL(after);
    };
  }, [asset, prepared]);

  const audio = prepared.kind === 'audio';
  return <div className="sound-batch-compare" ref={box} aria-label={`比較：${asset.name}`}>
    <strong>比較：<span data-i18n-ignore="">{asset.name}</span></strong>
    <div className="sound-batch-compare-grid">
      <figure>
        <figcaption>置き換え前：<span data-i18n-ignore="">{asset.name}</span></figcaption>
        {beforeUrl
          ? (audio
            ? <audio controls preload="metadata" aria-label={`置き換え前の音声：${asset.name}`} src={beforeUrl}/>
            : <img alt={`置き換え前：${asset.name}`} src={beforeUrl}/>)
          : <small>読み込み中…</small>}
        <small>{asset.mime}・{bytes(asset.blob.size)}</small>
      </figure>
      <figure>
        <figcaption>置き換え後：<span data-i18n-ignore="">{fileName}</span></figcaption>
        {afterUrl
          ? (audio
            ? <audio controls preload="metadata" aria-label={`置き換え後の音声：${fileName}`} src={afterUrl}/>
            : <img alt={`置き換え後：${fileName}`} src={afterUrl}/>)
          : <small>読み込み中…</small>}
        <small>{prepared.kind === 'audio'
          ? `${formatDurationMs(prepared.durationMs)}・${prepared.mime}・${bytes(prepared.size)}`
          : `${prepared.width}×${prepared.height}px・${prepared.mime}・${bytes(prepared.size)}`}</small>
      </figure>
    </div>
  </div>;
}

/** Multi-file replacement: exact-name mapping, manual overrides, comparison and explicit confirm. */
export function BatchReplace({work, assets, rows, archivedLines, sessions, onDone, onClose}: Props) {
  const [items, setItems] = useState<BatchItem[]>([]);
  /** The work as it was when the files were chosen. */
  const owner = useRef<CheckFileOwner | undefined>(undefined);
  const [folderMode,setFolderMode]=useState<import('../../core/batchAssign').FolderMode>('auto');
  const [selectionError, setSelectionError] = useState('');
  const [selectionNotice, setSelectionNotice] = useState('');
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const [confirmError, setConfirmError] = useState('');
  const [saving, setSaving] = useState(false);
  const [activeKey, setActiveKey] = useState('');
  const [tick, setTick] = useState(0);
  const mobile = useIsMobile();
  const folderAvailable = useMemo(() => folderPickSupported(), []) && !mobile;
  const working = useRef(false);
  const run = useRef(0);
  const mounted = useRef(true);
  const stepRef = useRef(step);
  const closeRef = useRef(onClose);
  stepRef.current = step;
  closeRef.current = onClose;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      run.current++;
    };
  }, []);

  const assetLikes = useMemo(() => assets.map(a => ({name: a.name, mime: a.mime})), [assets]);
  const sameName = useMemo(() => {
    const totals = new Map<string, number>();
    for (const it of items) totals.set(it.file.name, (totals.get(it.file.name) ?? 0) + 1);
    const seen = new Map<string, number>();
    const map = new Map<string, {order: number; total: number}>();
    for (const it of items) {
      const total = totals.get(it.file.name) ?? 1;
      const order = (seen.get(it.file.name) ?? 0) + 1;
      seen.set(it.file.name, order);
      if (total > 1) map.set(it.key, {order, total});
    }
    return map;
  }, [items]);
  const choices = useMemo(() => ({
    image: assets.filter(a => a.mime.startsWith('image/')).sort((a, b) => a.name.localeCompare(b.name, 'ja')),
    audio: assets.filter(a => a.mime.startsWith('audio/')).sort((a, b) => a.name.localeCompare(b.name, 'ja')),
  }), [assets]);

  // Deleted-line reference metadata for the currently selected targets (never reads archived audio bytes).
  const targetSummaries = useMemo(() => {
    const map = new Map<string, AssetReferenceSummary>();
    if (!archivedLines?.length) return map;
    for (const it of items) {
      if (!it.target || map.has(it.target)) continue;
      map.set(it.target, assetReferenceSummary(work.card, it.target, {
        scenes: work.sceneManifest,
        rows,
        sessions,
        archivedLines,
      }));
    }
    return map;
  }, [items, work.card, work.sceneManifest, rows, sessions, archivedLines]);
  const refAffected = useMemo(() => {
    const out: Array<{ key: string; target: string; summary: AssetReferenceSummary }> = [];
    for (const it of items) {
      if (!it.target) continue;
      const summary = targetSummaries.get(it.target);
      if (summary?.deletedCount) out.push({ key: it.key, target: it.target, summary });
    }
    return out;
  }, [items, targetSummaries]);
  const refDeletedTotal = refAffected.reduce((n, r) => n + r.summary.deletedCount, 0);
  const refDeletedLineIds = new Set<string>();
  for (const r of refAffected) {
    for (const ref of r.summary.deleted) refDeletedLineIds.add(ref.trashId || `${r.target}:${ref.index ?? ''}`);
  }
  const refDeletedLineCount = refDeletedLineIds.size;
  const refSharedAny = refAffected.some(r => r.summary.shared);

  // Prepare one file at a time so decoded audio does not pile up in memory.
  useEffect(() => {
    if (working.current) return;
    const next = items.find(it => it.state === 'pending');
    if (!next) return;
    const target = next.target;
    const asset = assets.find(a => a.name === target);
    if (!asset) {
      setItems(prev => prev.map(it => it.key === next.key && it.target === target
        ? {...it, state: 'error', prepared: undefined, error: '置き換え先の素材が見つかりません。'}
        : it));
      return;
    }
    working.current = true;
    const generation = run.current;
    const key = next.key;
    const tracks = tracksForAsset(work.card, rows, target, sessions);
    prepareReplacement(asset, next.file, tracks)
      .then(prepared => {
        if (!mounted.current || generation !== run.current) return;
        setItems(prev => prev.map(it => it.key === key && it.target === target
          ? {...it, state: 'ready', prepared, error: ''}
          : it));
      })
      .catch(e => {
        if (!mounted.current || generation !== run.current) return;
        const error = e instanceof Error ? e.message : '素材を確認できませんでした。';
        setItems(prev => prev.map(it => it.key === key && it.target === target
          ? {...it, state: 'error', prepared: undefined, error}
          : it));
      })
      .finally(() => {
        working.current = false;
        if (mounted.current) setTick(t => t + 1);
      });
  }, [items, tick, assets, work.card, rows, sessions]);

  // Escape closes the batch panel (or returns from confirm) without closing the materials pane.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || saving) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (stepRef.current === 'confirm') {
        setStep('edit');
        setConfirmError('');
      } else {
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [saving]);

  const modelRows = useMemo<BatchRow[]>(() => items.map(it => ({...it.row, target: it.target})), [items]);
  const preparedByKey = useMemo(() => {
    const map = new Map<string, BatchPreparedState>();
    for (const it of items) {
      if (it.state === 'pending') map.set(it.key, {pending: true});
      else if (it.state === 'error') map.set(it.key, {error: it.error});
      else map.set(it.key, {});
    }
    return map;
  }, [items]);
  const duplicates = useMemo(() => findDuplicateTargets(modelRows), [modelRows]);
  const validation = useMemo(
    () => items.length ? validateBatchRows(modelRows, assetLikes, {preparedByKey}) : {ok: false, errors: []},
    [items.length, modelRows, assetLikes, preparedByKey],
  );
  const readyAudioMs = useMemo(
    () => items.reduce((n, it) => n + (it.state === 'ready' && it.prepared?.kind === 'audio' ? it.prepared.durationMs : 0), 0),
    [items],
  );
  const budgetError = batchAudioDurationError(readyAudioMs);
  const batchErrors = budgetError ? [...validation.errors, budgetError] : validation.errors;
  const canConfirm = validation.ok && !budgetError && !saving;

  function onPick(files: File[]) {
    if (saving || !files.length) return;
    setStep('edit');
    setConfirmError('');
    try { owner.current = workFileGuard(work.id, undefined, work); } catch (e) { setItems([]); setSelectionError((e as Error).message); return; }
    setActiveKey('');
    setSelectionNotice('');
    const limit = batchSelectionError(files.map(f => ({size: f.size})));
    if (limit) {
      setSelectionError(limit);
      return;
    }
    run.current++;
    const assigned = assignBatchFiles(files.map(f => ({fileName: f.name})), assetLikes);
    setSelectionError('');
    setItems(assigned.map((row, i) => ({
      key: row.key,
      file: files[i],
      row,
      target: row.target,
      auto: row.auto,
      state: !row.kind ? 'error' : row.target ? 'pending' : 'idle',
      error: row.kind ? '' : row.error,
    })));
  }

  // Folder picks stay path-free: relativePath is only used transiently for naming/ignoring,
  // never stored on items, rendered, or persisted.
  function onPickFolder(files: File[]) {
    if (saving) return;
    setStep('edit');
    setConfirmError('');
    setActiveKey('');
    try { owner.current = workFileGuard(work.id, undefined, work); } catch (e) { setItems([]); setSelectionError((e as Error).message); return; }
    if (!files.length) {
      setSelectionError('フォルダにファイルが見つかりませんでした。');
      setSelectionNotice('');
      return;
    }
    const picked: FolderPick[] = files.map(file => ({
      file,
      fileName: file.name,
      relativePath: file.webkitRelativePath || '',
    }));
    const filtered = filterFolderBatchFiles(picked);
    const ignored = filtered.ignoredHidden + filtered.ignoredUnsupported;
    const notice = ignored
      ? `フォルダ内の隠しファイル${filtered.ignoredHidden}件・対象外${filtered.ignoredUnsupported}件を無視しました。`
      : '';
    if (!filtered.files.length) {
      setSelectionError('差し替え対象の画像・音声ファイルが見つかりませんでした。');
      setSelectionNotice(notice);
      return;
    }
    const limit = batchSelectionError(filtered.files.map(x => ({size: x.file.size})));
    if (limit) {
      setSelectionError(limit);
      setSelectionNotice(notice);
      return;
    }
    run.current++;
    const assigned = assignFolderFiles(
      filtered.files.map(x => ({fileName: x.fileName, relativePath: x.relativePath})),
      assetLikes, folderMode,
    );
    setSelectionError('');
    setSelectionNotice(notice);
    setItems(assigned.map((row, i) => ({
      key: row.key,
      file: filtered.files[i].file,
      row,
      target: row.target,
      auto: row.auto,
      state: !row.kind ? 'error' : row.target ? 'pending' : 'idle',
      error: row.kind ? '' : row.error,
    })));
  }

  function changeTarget(key: string, target: string) {
    if (saving) return;
    setStep('edit');
    setConfirmError('');
    setActiveKey(k => k === key ? '' : k);
    setItems(prev => prev.map(it => {
      if (it.key !== key || !it.row.kind) return it;
      if (!target) return {...it, target: '', auto: false, state: 'idle', prepared: undefined, error: ''};
      const asset = assets.find(a => a.name === target);
      if (!asset || !asset.mime.startsWith(`${it.row.kind}/`)) {
        return {...it, target, auto: false, state: 'error', prepared: undefined, error: '素材の種類が一致しません。'};
      }
      return {...it, target, auto: false, state: 'pending', prepared: undefined, error: ''};
    }));
  }

  function removeItem(key: string) {
    if (saving) return;
    setActiveKey(k => k === key ? '' : k);
    setItems(prev => prev.filter(it => it.key !== key));
  }

  function cancel() {
    if (saving) return;
    window.dispatchEvent(new Event('byobu-preview-stop'));
    run.current++;
    onClose();
  }

  async function confirm() {
    if (!canConfirm || step !== 'confirm') return;
    const list: {name: string; prepared: PreparedReplacement}[] = [];
    for (const it of items) {
      if (!it.target || it.state !== 'ready' || !it.prepared) {
        setStep('edit');
        setConfirmError('ファイルの確認が完了していません。');
        return;
      }
      list.push({name: it.target, prepared: it.prepared});
    }
    setSaving(true);
    setConfirmError('');
    window.dispatchEvent(new Event('byobu-preview-stop'));
    try {
      await replaceBatch(work.id, list, owner.current);
      const names = list.map(x => x.name);
      run.current++;
      if (mounted.current) {
        setItems([]);
        setActiveKey('');
        setStep('edit');
      }
      await onDone(names);
    } catch (e) {
      if (mounted.current) setConfirmError(e instanceof Error ? e.message : '一括で置き換えできませんでした。');
    } finally {
      if (mounted.current) setSaving(false);
    }
  }

  const activeItem = activeKey ? items.find(it => it.key === activeKey && it.state === 'ready' && it.prepared && it.target) : undefined;
  const activeAsset = activeItem ? assets.find(a => a.name === activeItem.target) : undefined;

  return <section className="sound-batch" aria-label="一括差し替え" role="region">
    <div className="sound-batch-head">
      <strong>一括差し替え</strong>
      <button type="button" aria-label="一括差し替えパネルを閉じる" disabled={saving} onClick={cancel}>閉じる</button>
    </div>

    {step === 'confirm'
      ? <div className="sound-batch-confirm">
        <strong>確認：{items.length}件を一括で置き換えます</strong>
        <ul className="sound-batch-confirm-list">
          {items.map(it => {
            const same = sameName.get(it.key);
            return <li key={it.key}>
              <strong data-i18n-ignore="">{it.target}</strong> ← <span data-i18n-ignore="">{it.file.name}</span>{same ? `（同名ファイル ${same.order}/${same.total}）` : ''}（{kindLabel(it.row.kind)}・{bytes(it.file.size)}）
            </li>;
          })}
        </ul>
        <small>元の素材はごみ箱へまとめて保存されます。台本の参照と配置は変わりません。ごみ箱からまとめて元に戻せます（元に戻すと現在の素材と入れ替わります）。</small>
        {refAffected.length > 0 && <div
          className="asset-ref-warning sound-batch-ref-warning"
          role="note"
          data-ref-warning="batch"
          data-affected-count={refAffected.length}
          data-deleted-refs={refDeletedTotal}
          data-deleted-lines={refDeletedLineCount}
          data-shared-refs={refSharedAny ? 'true' : 'false'}
        >
          <strong>削除した行が参照している素材 {refAffected.length}件（削除した行 合計 {refDeletedLineCount}件）を置き換えます</strong>
          <ul>
            {refAffected.map(r => <li key={r.key}>
              <span data-i18n-ignore="">{r.target}</span>：削除した行 {r.summary.deletedCount}件（{r.summary.deletedKinds.join('・')}）{r.summary.shared ? `・使用中の参照 ${r.summary.liveCount}件と共有` : ''}
            </li>)}
          </ul>
          <small>置き換えても素材名は変わらないため、削除した行を復元した場合も新しい素材が使われます。</small>
          <small>元の素材 {refAffected.length}件はごみ箱にまとめて保存されます。「まとめて元に戻す」を選ぶと、現在の素材と入れ替わって元の素材が復元されます。</small>
        </div>}
        {confirmError && <small role="alert">{confirmError}</small>}
        <div className="sound-batch-actions">
          <button type="button" className="primary" aria-label="一括差し替えを実行" disabled={saving} onClick={() => void confirm()}>
            {saving ? '置き換え中…' : '置き換える'}
          </button>
          <button type="button" aria-label="一括差し替えの確認を戻る" disabled={saving} onClick={() => { setStep('edit'); setConfirmError(''); }}>戻る</button>
          <button type="button" aria-label="一括差し替えをキャンセル" disabled={saving} onClick={cancel}>キャンセル</button>
        </div>
      </div>
      : <>
        <small>複数ファイルを選ぶと、拡張子を除いた名前が完全に一致し、種類が同じ素材だけを自動で割り当てます。似た名前は候補として表示され、自動では選ばれません。</small>
        <label className="sound-batch-pick">
          <span>差し替えるファイルを選択（複数可）</span>
          <input
            type="file"
            multiple
            accept={ACCEPT}
            aria-label="一括差し替えファイル"
            disabled={saving}
            onChange={e => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              onPick(files);
            }}
          />
        </label>
        {folderAvailable
          ? <div className="sound-batch-folder">
            <label>次に選ぶフォルダの照合方法{' '}
              <select value={folderMode} disabled={saving} onChange={e=>setFolderMode(e.target.value as typeof folderMode)}>
                <option value="auto">自動（両方から一意に一致）</option>
                <option value="base">ファイル名のみ</option>
                <option value="parent">親フォルダ名＋ファイル名</option>
                <option value="manual">手動で指定</option>
              </select>
            </label>
            <label className="sound-batch-pick">
              <span>フォルダを選択（中の画像・音声をまとめて確認）</span>
              <input
                type="file"
                aria-label="一括差し替えフォルダ"
                disabled={saving}
                ref={el => {
                  if (!el) return;
                  el.setAttribute('webkitdirectory', '');
                  el.setAttribute('directory', '');
                }}
                onChange={e => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  onPickFolder(files);
                }}
              />
            </label>
            <small>フォルダでは、ファイル名、または直前のフォルダ名＋「_」＋ファイル名が素材名と一致する場合だけ自動で割り当てます。候補が複数ある場合と似た名前は自動で選ばず、手動で選べます。隠しファイルと画像・音声以外のファイルは無視します。</small>
          </div>
          : <small role="note">この環境ではフォルダ選択を利用できません。上のファイル選択（複数可）をご利用ください。</small>}
        {selectionError && <small className="sound-batch-selection-error" role="alert">{selectionError}</small>}
        {selectionNotice && <small className="sound-batch-selection-notice" role="status">{selectionNotice}</small>}
        <small>一度に最大{BATCH_LIMITS.maxFiles}件・合計{Math.round(BATCH_LIMITS.maxTotalBytes / 1024 / 1024)}MBまで。{items.length ? `${items.length}件を選択中。` : 'ファイルはまだ選択されていません。'}</small>

        {items.length > 0 && <>
          {sameName.size > 0 && <small className="sound-batch-ordinal-note">同じ名前のファイルは、フォルダ名やパスを表示せず「同名ファイル 1/2」のような番号で区別します。</small>}
          <div className="sound-batch-list" role="list">
            {items.map(it => {
              const duplicate = !!it.target && duplicates.has(it.target);
              const options = it.row.kind === 'image' ? choices.image : it.row.kind === 'audio' ? choices.audio : [];
              const candidateList = (it.row.candidates ?? []).filter(s => s !== it.target);
              const suggestions = it.row.suggestions.filter(s => s !== it.target && !(it.row.candidates ?? []).includes(s));
              const ambiguous = !it.target && !it.auto && candidateList.length > 0;
              const isActive = activeKey === it.key && it.state === 'ready' && !!it.prepared;
              const rowError = it.state === 'error' ? (it.error || it.row.error) : '';
              const same = sameName.get(it.key);
              return <div
                key={it.key}
                className="sound-batch-row"
                role="listitem"
                data-file={it.file.name}
                data-target={it.target}
                data-state={it.state}
                data-auto={it.auto ? 'true' : 'false'}
                data-mapping={it.row.mapping || ''}
                data-duplicate={duplicate ? 'true' : 'false'}
                data-same-name={same ? `${same.order}/${same.total}` : ''}
                aria-label={`差し替えファイル：${it.file.name}${same ? `（同名ファイル ${same.order}/${same.total}）` : ''}`}
              >
                <div className="sound-batch-file">
                  <strong data-i18n-ignore="">{it.file.name}</strong>
                  {same && <small className="sound-batch-ordinal">同名ファイル {same.order}/{same.total}</small>}
                  <small>{kindLabel(it.row.kind)}・{bytes(it.file.size)}</small>
                </div>
                <label className="sound-batch-target">
                  <span>置き換え先の素材</span>
                  <select
                    aria-label={`置き換え先：${it.file.name}`}
                    value={it.target}
                    disabled={saving || !it.row.kind}
                    onChange={e => changeTarget(it.key, e.target.value)}
                  >
                    <option value="">未選択</option>
                    {options.map(a => <option data-i18n-ignore="" key={a.name} value={a.name}>{a.name}</option>)}
                  </select>
                </label>
                <div className="sound-batch-row-meta">
                  {it.target && <small className="sound-batch-tag">{it.auto
                    ? (it.row.mapping === 'parent' ? 'フォルダ名＋ファイル名で自動割り当て'
                      : it.row.mapping === 'base' ? 'ファイル名で自動割り当て'
                        : '完全一致で自動割り当て')
                    : '手動で選択'}</small>}
                  {it.target && (() => {
                    const ref = targetSummaries.get(it.target);
                    if (!ref?.deletedCount) return null;
                    return <small
                      className="sound-batch-tag sound-batch-ref-tag"
                      data-batch-ref-tag={it.target}
                      data-deleted-refs={ref.deletedCount}
                      data-shared-refs={ref.shared ? 'true' : 'false'}
                    >削除した行 {ref.deletedCount}件（{ref.deletedKinds.join('・')}）が参照{ref.shared ? '（使用中と共有）' : ''}</small>;
                  })()}
                  {it.state === 'pending' && <small role="status">ファイルを確認中…</small>}
                  {it.state === 'ready' && it.prepared?.kind === 'audio' && <small>{formatDurationMs(it.prepared.durationMs)}</small>}
                  {it.state === 'ready' && it.prepared?.kind === 'image' && <small>{it.prepared.width}×{it.prepared.height}px</small>}
                </div>
                {ambiguous && <small className="sound-batch-ambiguous">一致する候補が複数または重複するため、自動では選びません。候補から手動で選んでください。</small>}
                {candidateList.length > 0 && <div className="sound-batch-candidates">
                  <small>一致した候補（自動では選びません）：</small>
                  {candidateList.map(name => <button
                    type="button"
                    key={name}
                    aria-label={`候補として選ぶ：${it.file.name} → ${name}`}
                    disabled={saving}
                    onClick={() => changeTarget(it.key, name)}
                  ><span data-i18n-ignore="">{name}</span></button>)}
                </div>}
                {suggestions.length > 0 && <div className="sound-batch-suggest">
                  <small>似た名前の候補（自動では選びません）：</small>
                  {suggestions.map(name => <button
                    type="button"
                    key={name}
                    aria-label={`候補として選ぶ：${it.file.name} → ${name}`}
                    disabled={saving}
                    onClick={() => changeTarget(it.key, name)}
                  ><span data-i18n-ignore="">{name}</span></button>)}
                </div>}
                {duplicate && <small role="alert">同じ素材「<span data-i18n-ignore="">{it.target}</span>」が重複しています。</small>}
                {rowError && <small role="alert">{rowError}</small>}
                <div className="sound-batch-row-actions">
                  <button
                    type="button"
                    aria-label={`${isActive ? '比較を閉じる' : '比較'}：${it.file.name}`}
                    disabled={saving || it.state !== 'ready'}
                    onClick={() => setActiveKey(k => k === it.key ? '' : it.key)}
                  >{isActive ? '比較を閉じる' : '比較'}</button>
                  <button
                    type="button"
                    aria-label={`一括から外す：${it.file.name}`}
                    disabled={saving}
                    onClick={() => removeItem(it.key)}
                  >外す</button>
                </div>
              </div>;
            })}
          </div>

          {activeItem && activeAsset && activeItem.prepared && <BatchCompare
            asset={activeAsset}
            prepared={activeItem.prepared}
            fileName={activeItem.file.name}
          />}

          {batchErrors.length > 0 && <ul className="sound-batch-errors" role="alert">
            {batchErrors.map((error, i) => <li key={i}>{error}</li>)}
          </ul>}

          <div className="sound-batch-actions">
            <button
              type="button"
              className="primary"
              aria-label="一括差し替えの確認へ"
              disabled={!canConfirm}
              onClick={() => { setStep('confirm'); setConfirmError(''); }}
            >確認へ</button>
            <button type="button" aria-label="一括差し替えをキャンセル" disabled={saving} onClick={cancel}>キャンセル</button>
          </div>
        </>}
      </>}
  </section>;
}

export default BatchReplace;

import {useEffect, useMemo, useRef, useState} from 'react';
import {
  defaultRestoreSlot,
  isValidRestoreSlot,
  restoreSlotLabel,
  restoreSlotOptions,
  trashEmptyNote,
  trashItemCounts,
  trashItemTitle,
  trashPurgeWarning,
  trashRestoreNote,
  clampRestoreSlot,
} from './lineTrashModel';
import type {DeletedLineItem} from './lineTrashModel';
import type {OffstageSpeakerWarning} from '../../core/structurePlan';
import {offstageSpeakerWarnings} from '../../core/structurePlan';
import {OffstageWarning} from './OffstageWarning';
import {previewDeletedLineRestoreScript} from './trashRestorePreview';
import {registerScriptModalDismiss} from './scriptModalLifecycle';
import './lineTrash.css';

interface Props {
  script: any;
  cast: Record<string, any>;
  dirty: boolean;
  busy: boolean;
  onCancel: () => void;
  onSaveFirst: () => Promise<void>;
  onList: (script: any) => Promise<DeletedLineItem[]>;
  onRestore: (id: string, slot: number) => Promise<void>;
  onPurge: (id: string) => Promise<void>;
}

const errorMessage = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

function formatDate(value: number): string {
  if (!Number.isFinite(value)) return '時刻不明';
  try {
    return new Date(value).toLocaleString('ja-JP', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '時刻不明';
  }
}

/**
 * Device-local trash for deleted script lines. The list loads only when this
 * panel mounts; nothing is read from storage while the panel is closed.
 */
export function LineTrashDialog({
  script, cast, dirty, busy, onCancel, onSaveFirst, onList, onRestore, onPurge,
}: Props) {
  const lineCount = Array.isArray(script?.lines) ? script.lines.length : 0;
  const [items, setItems] = useState<DeletedLineItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mode, setMode] = useState<'suggested' | 'custom'>('suggested');
  const [customSlot, setCustomSlot] = useState(0);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [pendingRestore, setPendingRestore] = useState(false);
  const [purgeId, setPurgeId] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [offstageChecked, setOffstageChecked] = useState(false);
  const [offstagePreview, setOffstagePreview] = useState<{key: string; warnings: OffstageSpeakerWarning[]}>({key: '', warnings: []});
  const purgeRef = useRef<HTMLDivElement>(null);

  // Lazy: fetch once on open, and again only after an explicit purge.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    Promise.resolve()
      .then(() => onList(script))
      .then(list => {
        if (cancelled) return;
        const next = Array.isArray(list) ? list : [];
        setItems(next);
        setSelectedId(prev => (prev && next.some(item => item.id === prev) ? prev : (next[0]?.id ?? null)));
      })
      .catch(e => {
        if (cancelled) return;
        setLoadError(errorMessage(e, '削除した行を読み込めませんでした。'));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadTick]);

  const selected = useMemo(
    () => items.find(item => item.id === selectedId) ?? null,
    [items, selectedId],
  );
  const suggestedSlot = selected ? defaultRestoreSlot(selected, lineCount) : 0;
  const slot = mode === 'custom' ? customSlot : suggestedSlot;

  useEffect(() => {
    if (!selected) return;
    setMode('suggested');
    setCustomSlot(defaultRestoreSlot(selected, lineCount));
    setPendingRestore(false);
    setError('');
  }, [selectedId, lineCount]);

  const disabled = working || busy;
  const slotValid = selected ? isValidRestoreSlot(slot, lineCount) : false;
  const previewKey = selected && slotValid ? `${selected.id}:${slot}:${lineCount}` : '';
  const offstageChecking = !!previewKey && offstagePreview.key !== previewKey;
  const offstageWarnings = previewKey && offstagePreview.key === previewKey ? offstagePreview.warnings : [];
  const needsOffstageOptIn = offstageWarnings.length > 0 && !offstageChecked;

  useEffect(() => {
    setOffstageChecked(false);
    if (!selected || !slotValid || !previewKey) {
      setOffstagePreview({key: '', warnings: []});
      return;
    }
    let cancelled = false;
    setOffstagePreview(prev => (prev.key === previewKey ? prev : {key: '', warnings: []}));
    previewDeletedLineRestoreScript(selected.id, script, slot)
      .then(afterScript => {
        if (cancelled) return;
        setOffstagePreview({
          key: previewKey,
          warnings: afterScript ? offstageSpeakerWarnings(script, afterScript) : [],
        });
      })
      .catch(() => {
        if (!cancelled) setOffstagePreview({key: previewKey, warnings: []});
      });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey, script]);

  function selectItem(id: string) {
    if (disabled) return;
    setSelectedId(id);
    setPurgeId(null);
    setPendingRestore(false);
    setError('');
  }

  function requestRestore() {
    if (disabled || !selected || !slotValid || offstageChecking || needsOffstageOptIn) return;
    setError('');
    if (dirty) {
      setPendingRestore(true);
      return;
    }
    void executeRestore(selected.id, slot);
  }

  async function executeRestore(id: string, at: number) {
    if (disabled) return;
    setWorking(true);
    setError('');
    try {
      await onRestore(id, at);
    } catch (e) {
      setError(errorMessage(e, '削除した行を復元できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  async function saveThenRestore() {
    if (disabled || !selected) return;
    setWorking(true);
    setError('');
    try {
      await onSaveFirst();
      setPendingRestore(false);
      const id = selected.id;
      const at = slot;
      setWorking(false);
      await executeRestore(id, at);
    } catch (e) {
      setError(errorMessage(e, '本文を保存できませんでした。'));
      setWorking(false);
    }
  }

  async function confirmPurge() {
    if (disabled || !purgeId) return;
    setWorking(true);
    setError('');
    try {
      await onPurge(purgeId);
      setPurgeId(null);
      setPendingRestore(false);
      setReloadTick(tick => tick + 1);
    } catch (e) {
      setError(errorMessage(e, '削除した行を完全に削除できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  const purgeTarget = purgeId ? items.find(item => item.id === purgeId) ?? null : null;

  useEffect(() => {
    const el = purgeRef.current;
    if (!purgeTarget || !el) return;
    return registerScriptModalDismiss(el, () => {
      if (disabled) return;
      setPurgeId(null);
      setError('');
    });
  }, [purgeTarget, disabled]);

  return (
    <>
      <div
        className="script-confirm script-trash"
        role="alertdialog"
        aria-modal="true"
        aria-label="削除した行"
        data-line-trash-dialog
        data-items={items.length}
        data-loading={loading ? 'true' : 'false'}
      >
        <div>
          <div className="script-trash-head">
            <strong>削除した行</strong>
            <button type="button" data-trash-close aria-label="削除した行を閉じる" disabled={disabled} onClick={onCancel}>
              閉じる
            </button>
          </div>
          <p className="script-trash-lead">
            行を削除すると、その行と端末に保存されていたテイク・メモがこの端末のごみ箱に保存されます。復元する位置は、近い位置か指定した位置から選べます。
          </p>

          {loading ? (
            <p className="script-trash-loading" data-trash-loading role="status">削除した行を読み込んでいます…</p>
          ) : loadError ? (
            <div className="script-trash-load-error" data-trash-load-error>
              <p role="alert">{loadError}</p>
              <button type="button" data-trash-reload disabled={working} onClick={() => setReloadTick(tick => tick + 1)}>再試行</button>
            </div>
          ) : items.length === 0 ? (
            <p className="script-trash-empty" data-trash-empty>{trashEmptyNote()}</p>
          ) : (
            <div className="script-trash-layout">
              <ul className="script-trash-list" data-trash-list aria-label="削除した行の一覧">
                {items.map(item => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="script-trash-item"
                      data-trash-item={item.id}
                      aria-pressed={item.id === selectedId}
                      disabled={disabled}
                      onClick={() => selectItem(item.id)}
                    >
                      <span className="script-trash-item-title">{trashItemTitle(item, cast)}</span>
                      <small>元 {item.index + 1}行目 ・ {trashItemCounts(item)}</small>
                      <small>{formatDate(item.created)}</small>
                    </button>
                  </li>
                ))}
              </ul>

              {selected && (
                <section
                  className="script-trash-detail"
                  data-trash-preview
                  data-item={selected.id}
                  aria-label="削除した行のプレビュー"
                >
                  <div className="script-trash-detail-head">
                    <strong data-trash-preview-title>{trashItemTitle(selected, cast)}</strong>
                    <small>削除時の位置：{selected.index + 1}行目 ・ {trashItemCounts(selected)}</small>
                    <small>削除日時：{formatDate(selected.created)}</small>
                  </div>
                  <p className="script-trash-text" data-trash-preview-text>{selected.text}</p>

                  <div className="script-trash-insert">
                    <strong>復元する位置</strong>
                    <div className="script-impact-choices script-trash-slots" role="radiogroup" aria-label="復元する位置">
                      <label>
                        <input
                          type="radio"
                          name="trash-insert"
                          data-trash-insert-suggested
                          checked={mode === 'suggested'}
                          disabled={disabled}
                          onChange={() => { setMode('suggested'); setError(''); }}
                        />
                        <span>近い位置（{restoreSlotLabel(suggestedSlot, lineCount)}）</span>
                      </label>
                      <label>
                        <input
                          type="radio"
                          name="trash-insert"
                          data-trash-insert-custom
                          checked={mode === 'custom'}
                          disabled={disabled}
                          onChange={() => {
                            setMode('custom');
                            setCustomSlot(clampRestoreSlot(suggestedSlot, lineCount));
                            setError('');
                          }}
                        />
                        <span>位置を指定</span>
                      </label>
                    </div>
                    {mode === 'custom' && (
                      <label className="script-structure-field">
                        <span>挿入位置（現在 {lineCount}行）</span>
                        <select
                          data-trash-slot
                          aria-label="挿入位置"
                          value={customSlot}
                          disabled={disabled}
                          onChange={e => { setCustomSlot(Number(e.target.value)); setError(''); }}
                        >
                          {restoreSlotOptions(lineCount).map(option => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                      </label>
                    )}
                    <small data-trash-slot-note>挿入位置：{restoreSlotLabel(slot, lineCount)}</small>
                    <small data-trash-restore-note>{trashRestoreNote()}</small>
                    {selected.backdropUnverified && (
                      <small data-trash-backdrop-note>以前の版で削除した行です。背景の切り替えが次の行にも残ることがあるため、復元後に確認してください。</small>
                    )}
                    <small data-trash-no-export>制作バックアップ（ZIP）で「削除した台詞を含める」を選んだときだけ収録されます（既定は含めません）。軽量版・制作保存（.byobu）・鑑賞版には含まれません。</small>
                  </div>

                  {offstageChecking && (
                    <small className="script-offstage-checking" data-offstage-checking role="status">舞台にいない話者になる行を確認しています…</small>
                  )}
                  <OffstageWarning
                    warnings={offstageWarnings}
                    checked={offstageChecked}
                    onCheckedChange={setOffstageChecked}
                    actionLabel="復元後"
                  />

                  {pendingRestore ? (
                    <div className="script-trash-guard" data-trash-guard role="alert">
                      <strong>未保存の変更があります</strong>
                      <p>削除した行を復元するには、先に本文の変更を保存してください。保存せずに復元することはできません。</p>
                      <div className="script-confirm-actions">
                        <button type="button" className="primary" data-trash-save disabled={disabled} onClick={() => void saveThenRestore()}>
                          {disabled ? '保存中…' : '保存して復元'}
                        </button>
                        <button type="button" data-trash-guard-cancel disabled={disabled} onClick={() => setPendingRestore(false)}>
                          戻る
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="script-confirm-actions script-trash-actions">
                      <button
                        type="button"
                        className="primary"
                        data-trash-restore
                        disabled={disabled || !slotValid || offstageChecking || needsOffstageOptIn}
                        onClick={requestRestore}
                      >
                        {disabled ? '処理中…' : 'この位置に復元'}
                      </button>
                      <button
                        type="button"
                        data-trash-purge
                        disabled={disabled}
                        onClick={() => { setPurgeId(selected.id); setError(''); }}
                      >
                        完全に削除…
                      </button>
                    </div>
                  )}

                  {error && <div role="alert" className="script-error" data-trash-error>{error}</div>}
                </section>
              )}
            </div>
          )}

          {error && !selected && <div role="alert" className="script-error" data-trash-error>{error}</div>}
          {!selected && !loading && (
            <div className="script-confirm-actions">
              <button type="button" data-trash-close onClick={onCancel} disabled={disabled}>閉じる</button>
            </div>
          )}
        </div>
      </div>

      {purgeTarget && (
        <div
          ref={purgeRef}
          className="script-confirm script-trash-purge"
          role="alertdialog"
          aria-modal="true"
          aria-label="完全に削除"
          data-trash-purge-dialog
        >
          <div>
            <strong>完全に削除しますか？</strong>
            <p data-trash-purge-warning>{trashPurgeWarning(purgeTarget)}</p>
            {error && <div role="alert" className="script-error" data-trash-error>{error}</div>}
            <div className="script-confirm-actions">
              <button type="button" className="primary" data-trash-purge-confirm disabled={disabled} onClick={() => void confirmPurge()}>
                {disabled ? '削除中…' : '完全に削除する'}
              </button>
              <button type="button" data-trash-purge-cancel disabled={disabled} autoFocus onClick={() => setPurgeId(null)}>
                やめる
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

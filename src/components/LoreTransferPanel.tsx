import React, { useEffect, useMemo, useState } from 'react';
import { useViewerStore } from '../store/useViewerStore';
import { t, useLanguage } from '../i18n/runtime';
import type { LorebookEntry } from '../core/lorebook';
import {
  confirmLoreTransfer,
  createLoreTransferPlan,
  getWorkLore,
  LoreTransferError,
  loreTransferSignature,
  type LoreTransferPlan,
  type WorkLoreSource,
} from '../core/loreTransfer';

export type LoreTransferPanelProps = {
  /** Current destination lore entries (including unsaved local drafts). */
  existing: ReadonlyArray<LorebookEntry>;
  /** Current work id; used to exclude the open work from the source shelf list. */
  currentWorkId?: string;
  /** Destination scope shown in the panel caption. */
  scope: 'work' | 'global';
  /** Persist/append the confirmed entries to the current lore destination. */
  onAppend: (entries: LorebookEntry[]) => Promise<void> | void;
};

const previewBoxStyle: React.CSSProperties = {
  border: '1px dashed var(--fuf-border)',
  borderRadius: 8,
  background: 'var(--fuf-bg)',
  padding: 10,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  minWidth: 0,
};

const checklistStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  minWidth: 0,
};

const entryRowStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 8,
  minWidth: 0,
  cursor: 'pointer',
};

const entryBodyStyle: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  minWidth: 0,
  flex: 1,
};

export const LoreTransferPanel: React.FC<LoreTransferPanelProps> = ({
  existing,
  currentWorkId,
  scope,
  onAppend,
}) => {
  useLanguage();
  const cartridges = useViewerStore((s) => s.cartridges);
  const sources = useMemo<WorkLoreSource[]>(() => {
    const list = Array.isArray(cartridges) ? cartridges : [];
    const out: WorkLoreSource[] = [];
    for (const cartridge of list) {
      if (!cartridge || typeof cartridge.id !== 'string' || !cartridge.id) continue;
      if (currentWorkId && cartridge.id === currentWorkId) continue;
      const rawName = cartridge.name ?? cartridge.card?.data?.name ?? cartridge.fileName ?? cartridge.id;
      const name =
        typeof rawName === 'string' && rawName.trim() ? rawName.trim() : cartridge.id;
      out.push({ id: cartridge.id, name, entries: getWorkLore(cartridge.card) });
    }
    return out;
  }, [cartridges, currentWorkId]);
  const [sourceWorkId, setSourceWorkId] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [preview, setPreview] = useState<LoreTransferPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  const existingSignature = useMemo(() => loreTransferSignature(existing), [existing]);

  useEffect(() => {
    if (!sources.some((source) => source.id === sourceWorkId)) {
      setSourceWorkId(sources[0]?.id ?? '');
    }
  }, [sources, sourceWorkId]);

  useEffect(() => {
    setSelectedIds(new Set());
    setPreview(null);
    setError('');
    setStatus('');
  }, [sourceWorkId]);

  useEffect(() => {
    setPreview(null);
  }, [existingSignature]);

  const source = sources.find((item) => item.id === sourceWorkId) ?? null;
  const sourceEntries = source?.entries ?? [];

  const selectedEntries = useMemo(
    () => sourceEntries.filter((entry) => selectedIds.has(entry.id)),
    [sourceEntries, selectedIds],
  );

  function toggleEntry(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setPreview(null);
    setError('');
    setStatus('');
  }

  function selectAll() {
    setSelectedIds(new Set(sourceEntries.map((entry) => entry.id)));
    setPreview(null);
    setError('');
    setStatus('');
  }

  function clearSelection() {
    setSelectedIds(new Set());
    setPreview(null);
    setError('');
    setStatus('');
  }

  function handlePreview() {
    setError('');
    setStatus('');
    if (!selectedEntries.length) {
      setPreview(null);
      setError(t('追加する項目を1つ以上選択してください。'));
      return;
    }
    setPreview(createLoreTransferPlan(existing, selectedEntries));
  }

  async function handleApply() {
    if (!preview || busy) return;
    setError('');
    setStatus('');
    setBusy(true);
    try {
      const confirmed = confirmLoreTransfer(preview, { existing, selected: selectedEntries });
      await onAppend(confirmed.appendedEntries);
      setSelectedIds(new Set());
      setPreview(null);
      setStatus(
        t('ロア {0} 件を追加しました。既存の項目はそのまま保持しています。', [confirmed.addedCount]),
      );
    } catch (e) {
      if (e instanceof LoreTransferError) {
        if (e.code === 'stalePreview') {
          setPreview(null);
          setError(t('プレビュー後にロアブックが変更されました。もう一度プレビューしてください。'));
        } else {
          setError(t('追加する項目を1つ以上選択してください。'));
        }
      } else if (e instanceof Error && e.message) {
        setError(t(e.message));
      } else {
        setError(t('ロアの追加に失敗しました。'));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="llm-settings-card" data-lore-transfer>
      <div className="llm-settings-section-title">
        <span>{t('他の作品からロアを追加')}</span>
      </div>
      <p className="llm-settings-help">
        {t(
          'ローカルに保存されている別の作品のロアブック項目を選んで、いまのロアへ追加できます。既存の項目は変更せず、IDが重複する場合は自動で付け替えます。',
        )}
      </p>
      <p className="llm-settings-help">
        {scope === 'work'
          ? t('追加先: この作品専用')
          : t('追加先: 共通（すべての作品）')}
      </p>

      {sources.length === 0 ? (
        <p className="llm-settings-help">
          {t(
            '他の作品がまだありません。作品棚に作品を追加すると、ここからロアブック項目を選んで追加できます。',
          )}
        </p>
      ) : (
        <>
          <label className="llm-settings-field">
            <span>{t('追加元の作品')}</span>
            <select
              className="llm-settings-select"
              data-lore-transfer-work
              value={sourceWorkId}
              disabled={busy}
              onChange={(e) => setSourceWorkId(e.target.value)}
            >
              {sources.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}（{t('{0} 件のロア項目', [item.entries.length])}）
                </option>
              ))}
            </select>
          </label>

          {sourceEntries.length === 0 ? (
            <p className="llm-settings-help">{t('この作品にはロアブック項目がありません。')}</p>
          ) : (
            <>
              <div className="llm-settings-row">
                <button
                  type="button"
                  className="llm-settings-btn"
                  data-lore-transfer-select-all
                  disabled={busy || sourceEntries.length === 0}
                  onClick={selectAll}
                >
                  {t('すべて選択')}
                </button>
                <button
                  type="button"
                  className="llm-settings-btn"
                  data-lore-transfer-clear
                  disabled={busy || selectedIds.size === 0}
                  onClick={clearSelection}
                >
                  {t('チェックをすべて外す')}
                </button>
                <span style={{ fontSize: 12, color: 'var(--fuf-prose)' }}>
                  {t('{0} 件選択中', [selectedIds.size])}
                </span>
              </div>

              <div style={checklistStyle} data-lore-transfer-list role="group" aria-label={t('追加元の作品')}>
                {sourceEntries.map((entry) => (
                  <label key={entry.id} className="llm-slot-card" data-lore-transfer-entry style={entryRowStyle}>
                    <input
                      type="checkbox"
                      data-lore-transfer-check
                      checked={selectedIds.has(entry.id)}
                      disabled={busy}
                      aria-label={t('この項目を追加対象にする: {0}', [entry.name || entry.id])}
                      onChange={() => toggleEntry(entry.id)}
                    />
                    <span style={entryBodyStyle}>
                      <strong data-i18n-ignore>{entry.name || entry.id}</strong>
                      {entry.keys.length > 0 ? (
                        <small data-i18n-ignore style={{ color: 'var(--fuf-prose)' }}>
                          {entry.keys.join(', ')}
                        </small>
                      ) : null}
                      <small
                        data-i18n-ignore
                        style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', color: 'var(--fuf-prose)' }}
                      >
                        {entry.content.slice(0, 120)}
                        {entry.content.length > 120 ? '…' : ''}
                      </small>
                    </span>
                  </label>
                ))}
              </div>

              <div className="llm-settings-row">
                <button
                  type="button"
                  className="llm-settings-btn llm-settings-btn--primary"
                  data-lore-transfer-preview-btn
                  disabled={busy || selectedIds.size === 0}
                  onClick={handlePreview}
                >
                  {t('追加内容をプレビュー')}
                </button>
              </div>

              {preview ? (
                <div style={previewBoxStyle} data-lore-transfer-preview>
                  <strong>{t('追加内容の確認')}</strong>
                  <p className="llm-settings-help" style={{ margin: 0 }}>
                    {t('既存 {0} 件 ／ 追加 {1} 件 ／ 追加後 {2} 件', [
                      preview.existingCount,
                      preview.addedCount,
                      preview.resultCount,
                    ])}
                  </p>
                  {preview.renamedCount > 0 ? (
                    <p className="llm-settings-help" style={{ margin: 0 }}>
                      {t('IDの重複を避けるため {0} 件のIDを付け替えます。', [preview.renamedCount])}
                    </p>
                  ) : null}
                  {preview.renamed.length > 0 ? (
                    <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>
                      {preview.renamed.map((rename) => (
                        <li key={`${rename.index}_${rename.from}_${rename.to}`} data-lore-transfer-rename>
                          {t('ID: {0} → {1}', [rename.from, rename.to])}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {preview.appendedEntries.map((entry, index) => (
                      <li key={`${entry.id}_${index}`} data-lore-transfer-preview-item style={{ minWidth: 0 }}>
                        <strong data-i18n-ignore>{entry.name || entry.id}</strong>{' '}
                        <code data-i18n-ignore>{entry.id}</code>
                        <div
                          data-i18n-ignore
                          style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, color: 'var(--fuf-prose)' }}
                        >
                          {entry.content.slice(0, 100)}
                          {entry.content.length > 100 ? '…' : ''}
                        </div>
                      </li>
                    ))}
                  </ul>
                  <div className="llm-settings-row">
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--primary"
                      data-lore-transfer-apply
                      disabled={busy || preview.appendedEntries.length === 0}
                      onClick={() => void handleApply()}
                    >
                      {busy ? t('追加しています…') : t('この内容をロアへ追加')}
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </>
      )}

      {error ? (
        <div className="llm-settings-error" data-lore-transfer-error role="alert">
          {error}
        </div>
      ) : null}
      {status ? (
        <div className="llm-settings-status" data-lore-transfer-status role="status">
          {status}
        </div>
      ) : null}
    </div>
  );
};

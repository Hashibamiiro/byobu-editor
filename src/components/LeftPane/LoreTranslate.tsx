/**
 * Lore translation panel content.
 *
 * Translates only selected lore entry content into the requested language and
 * creates a separate translated work copy on the shelf. Entry names and
 * original trigger keys are preserved; the saved updates carry only new
 * trigger-key additions (optional glossary suggestions + manual input).
 *
 * Layout: two independently scrolling panes. The left pane lists the original
 * lore entries and their selection; the right pane holds the translation
 * controls, prompt/API helpers, and the editable review/result list. The
 * surrounding floating window (LoreTranslateWindow) supplies the portal,
 * dragging, reset-position, minimize and close chrome.
 *
 * No external AI is called here: the external path copies a prompt for manual
 * pasting, the API path goes through the confirmed TranslationApi component,
 * and the local path uses the PLaMo Japanese panel only.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {LANGUAGE_LABELS, t, type Language} from '../../i18n/runtime';
import {getWorkLore} from '../../core/loreTransfer';
import {getWorkTerms, loreSignature} from '../../core/workTerms';
import {relevantTerms} from '../../core/termSelection';
import {useViewerStore} from '../../store/useViewerStore';
import {TranslationApi} from './TranslationApi';
import {PlamoPanel} from './PlamoPanel';
import {
  LORE_BAD_CONTENT,
  LORE_BAD_REPLY,
  LORE_EMPTY_SELECTION,
  buildLorePrompt,
  createLoreDrafts,
  draftValid,
  effectiveAddedKeys,
  loreDraftBaseline,
  loreDraftTouched,
  parseLoreReply,
  retainLoreDraftsOnRetry,
  selectableLoreIndexes,
  sharedTermPairs,
  validateLoreDrafts,
  type LoreDraft,
  type LoreDraftBaseline,
} from './loreTranslateModel';
import type {DraftGuard} from './draftGuard';
import {installDraftConfirmTrap} from './modalFocusTrap';
import './loreTranslate.css';

type Method = 'external' | 'api' | 'plamo';
type PendingChange =
  | {kind: 'method'; value: Method}
  | {kind: 'notes'; value: string}
  | {kind: 'inspect'; value: string};

export function LoreTranslate({
  workId,
  card,
  language,
  uiLanguage,
  onClose,
  closeRef,
  registerGuard,
  onConfirmOpenChange,
}: {
  workId: string;
  card: any;
  language: Language;
  uiLanguage?: Language;
  onClose?: () => void;
  closeRef?: {current: (() => void) | null};
  registerGuard?: (guard: DraftGuard | null) => void;
  onConfirmOpenChange?: (open: boolean) => void;
}) {
  const uiLang = uiLanguage ?? language;
  const tr = (key: string, params?: readonly (string | number)[]) => t(key, params, uiLang);

  const entries = useMemo(() => getWorkLore(card), [card]);
  const terms = useMemo(() => getWorkTerms(card, language), [card, language]);
  const signature = useMemo(() => loreSignature(card), [card]);
  const selectable = useMemo(() => selectableLoreIndexes(entries), [entries]);

  const [selected, setSelected] = useState<Set<number>>(() => new Set(selectable));
  const [method, setMethod] = useState<Method>('external');
  const [notes, setNotes] = useState('');
  const [reply, setReply] = useState('');
  const [drafts, setDrafts] = useState<LoreDraft[]>([]);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [pendingSelection, setPendingSelection] = useState<Set<number> | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(null);
  const [keptRows, setKeptRows] = useState<string[]>([]);
  const baselineRef = useRef<Map<number, LoreDraftBaseline>>(new Map());
  const draftsRef = useRef<LoreDraft[]>([]);
  draftsRef.current = drafts;
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const confirmProceedRef = useRef<(() => void) | null>(null);

  const local = method === 'plamo' && language === 'ja';

  const promptState = useMemo(
    () => buildLorePrompt(entries, selected, terms, language, uiLang, notes),
    [entries, selected, terms, language, uiLang, notes],
  );
  const rows = promptState.rows;
  const prompt = promptState.prompt;
  const savedTerms = useMemo(
    () => relevantTerms(sharedTermPairs(terms), rows),
    [terms, rows],
  );
  const validation = useMemo(() => validateLoreDrafts(drafts), [drafts]);

  function resetPreview(raw = '') {
    setReply(raw);
    setDrafts([]);
    draftsRef.current = [];
    baselineRef.current = new Map();
    setError('');
    setCopied(false);
    setDone(false);
    setKeptRows([]);
  }

  function captureFocus(target?: HTMLElement | null) {
    if (typeof document === 'undefined') return;
    returnFocusRef.current = target
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  }

  function discardAll() {
    setReply('');
    setDrafts([]);
    draftsRef.current = [];
    baselineRef.current = new Map();
    setNotes('');
    setError('');
    setCopied(false);
    setDone(false);
    setKeptRows([]);
    setPendingSelection(null);
    setPendingChange(null);
    setConfirmClose(false);
    confirmProceedRef.current = null;
  }

  function hasUnsavedLore(): boolean {
    return drafts.length > 0 || running || reply.trim().length > 0 || notes.trim().length > 0;
  }

  // A different card/lore resets the selection and any pending preview.
  useEffect(() => {
    setSelected(new Set(selectable));
    setReply('');
    setDrafts([]);
    draftsRef.current = [];
    baselineRef.current = new Map();
    setError('');
    setCopied(false);
    setDone(false);
    setKeptRows([]);
    setRunning(false);
    setPendingSelection(null);
    setPendingChange(null);
    setConfirmClose(false);
  }, [signature]);

  // Switching target language discards stale drafts and leaves PLaMo (ja only).
  useEffect(() => {
    setReply('');
    setDrafts([]);
    draftsRef.current = [];
    baselineRef.current = new Map();
    setError('');
    setCopied(false);
    setDone(false);
    setKeptRows([]);
    setRunning(false);
    setPendingSelection(null);
    setPendingChange(null);
    setConfirmClose(false);
    if (language !== 'ja') setMethod((prev) => (prev === 'plamo' ? 'external' : prev));
  }, [language]);

  const hasPendingPreview = drafts.length > 0 || reply.trim().length > 0;

  function sameSelection(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
    return a.size === b.size && Array.from(a).every((index) => b.has(index));
  }

  function applySelection(next: Set<number>) {
    setPendingSelection(null);
    setSelected(next);
    resetPreview();
  }

  function requestSelection(next: Set<number>, source?: HTMLElement | null) {
    if (sameSelection(selected, next)) return;
    if (hasPendingPreview) {
      captureFocus(source);
      setPendingChange(null);
      setPendingSelection(next);
      return;
    }
    applySelection(next);
  }

  function toggleEntry(index: number, source?: HTMLElement | null) {
    const next = new Set(selected);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    requestSelection(next, source);
  }

  function selectAll(source?: HTMLElement | null) {
    const next = new Set(selectable);
    if (sameSelection(selected, next)) return;
    requestSelection(next, source);
  }

  function clearSelection(source?: HTMLElement | null) {
    const next = new Set<number>();
    if (sameSelection(selected, next)) return;
    requestSelection(next, source);
  }

  function confirmSelectionChange() {
    if (pendingSelection) applySelection(pendingSelection);
  }

  function requestClose() {
    if (busy) return;
    if (pendingSelection) {
      setPendingSelection(null);
      return;
    }
    if (pendingChange) {
      cancelPendingChange();
      return;
    }
    if (confirmClose) {
      setConfirmClose(false);
      confirmProceedRef.current = null;
      return;
    }
    if (drafts.length > 0 || running || reply.trim().length > 0 || notes.trim().length > 0) {
      captureFocus();
      confirmProceedRef.current = null;
      setConfirmClose(true);
      return;
    }
    onClose?.();
  }

  useEffect(() => {
    if (!closeRef) return;
    closeRef.current = requestClose;
    return () => {
      if (closeRef.current === requestClose) closeRef.current = null;
    };
  });

  function changeMethod(value: string, source?: HTMLElement | null) {
    const next: Method = value === 'api' || value === 'plamo' ? value : 'external';
    if (next === 'plamo' && language !== 'ja') return;
    if (next === method) return;
    if (hasPendingPreview) {
      captureFocus(source);
      setPendingSelection(null);
      setPendingChange({kind: 'method', value: next});
      return;
    }
    resetPreview();
    setMethod(next);
  }

  function requestNotesChange(value: string, source?: HTMLElement | null) {
    if (value === notes) return;
    if (hasPendingPreview) {
      captureFocus(source);
      setPendingSelection(null);
      setPendingChange({kind: 'notes', value});
      return;
    }
    setNotes(value);
  }

  function confirmPendingChange() {
    const change = pendingChange;
    if (!change) return;
    setPendingChange(null);
    if (change.kind === 'inspect') {
      // Replaces the drafts only when the new reply parses; a failed parse
      // keeps the previous edited drafts and keys untouched.
      applyInspect(change.value);
      return;
    }
    resetPreview();
    if (change.kind === 'method') setMethod(change.value);
    else setNotes(change.value);
  }

  function cancelPendingChange() {
    // Keep the reply so it can still be checked later without another request.
    if (pendingChange?.kind === 'inspect') setReply(pendingChange.value);
    setPendingChange(null);
  }

  useEffect(() => {
    if (!registerGuard) return;
    const guard: DraftGuard = {
      hasPending: () => hasUnsavedLore(),
      requestDiscard: (_reason, proceed) => {
        captureFocus();
        confirmProceedRef.current = proceed;
        setPendingSelection(null);
        setPendingChange(null);
        setConfirmClose(true);
      },
      discard: () => discardAll(),
    };
    registerGuard(guard);
    return () => registerGuard(null);
  });

  const confirmOpen = !!(confirmClose || pendingSelection || pendingChange);
  useEffect(() => {
    onConfirmOpenChange?.(confirmOpen);
  }, [confirmOpen, onConfirmOpenChange]);

  useEffect(() => {
    if (typeof document === 'undefined' || !confirmOpen) return;
    const selector = pendingSelection
      ? '[data-lore-selection-confirm-dialog]'
      : pendingChange
        ? '[data-lore-change-confirm-dialog]'
        : '[data-lore-close-confirm-dialog]';
    const dialogEl = document.querySelector<HTMLElement>(selector);
    if (!dialogEl) return;
    return installDraftConfirmTrap(dialogEl, {
      returnFocus: returnFocusRef.current,
      onEscape: () => {
        if (pendingSelection) setPendingSelection(null);
        else if (pendingChange) cancelPendingChange();
        else {
          setConfirmClose(false);
          confirmProceedRef.current = null;
        }
      },
    });
  }, [confirmOpen, pendingSelection, pendingChange]);

  async function copyPrompt() {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopied(true);
      setError('');
    } catch {
      setError(tr('上の指示文を選択してコピーしてください。'));
    }
  }

  function applyInspect(raw: string) {
    setReply(raw);
    setCopied(false);
    setError('');
    setDone(false);
    if (!rows.length) {
      setError(tr(LORE_EMPTY_SELECTION));
      return;
    }
    try {
      const texts = parseLoreReply(raw, rows);
      const created = createLoreDrafts(entries, rows, texts, terms);
      baselineRef.current = new Map(created.map((draft) => [draft.index, loreDraftBaseline(draft)]));
      draftsRef.current = created;
      setDrafts(created);
      setKeptRows([]);
    } catch {
      // Keep any previous unsaved review drafts when a retry reply is invalid.
      setError(tr(LORE_BAD_REPLY));
    }
  }

  function inspect(raw: string, source?: HTMLElement | null, manual = true) {
    // Re-checking (external-AI manual check) with existing drafts must ask
    // first; cancel keeps the edited drafts and keys. An invalid reply cannot
    // replace them, so it reports the error directly without a confirmation.
    // An API retry asks only when it would erase edits or key additions.
    const replacesWork = manual
      ? drafts.length > 0 || running
      : draftsRef.current.some((draft) => loreDraftTouched(draft, baselineRef.current.get(draft.index)));
    if (replacesWork) {
      let replaceable = false;
      try {
        if (rows.length) {
          parseLoreReply(raw, rows);
          replaceable = true;
        }
      } catch { /* invalid replies fall through to the error path */ }
      if (replaceable) {
        captureFocus(source);
        setPendingSelection(null);
        setPendingChange({kind: 'inspect', value: raw});
        return;
      }
    }
    applyInspect(raw);
  }

  function patchDraft(index: number, patch: (draft: LoreDraft) => LoreDraft) {
    setDrafts((prev) => prev.map((draft) => (draft.index === index ? patch(draft) : draft)));
    setDone(false);
    setError('');
  }

  async function save() {
    if (busy || done || validation.invalid || validation.updates.length === 0) return;
    setBusy(true);
    setError('');
    try {
      await useViewerStore.getState().createLoreTranslationCopy({
        workId,
        language,
        sourceSignature: signature,
        updates: validation.updates,
      });
      setDone(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="drama-assist lore-translate" data-lore-translate data-lore-panes>
      <div className="lore-pane lore-pane--source" data-lore-pane="source" data-lore-left-pane data-lore-left>
        <header className="lore-pane-head">
          <h3 data-lore-title>{tr('ロア翻訳')}</h3>
          <small>{tr('ロアの本文だけを翻訳し、名前と元のトリガーキーはそのまま残します。')}</small>
        </header>

        {entries.length === 0 ? (
          <small data-lore-empty>{tr('ロアブックの項目がありません。')}</small>
        ) : (
          <fieldset className="lore-source" disabled={busy || running}>
            <legend>{tr('翻訳するロアを選択')}</legend>
            <div className="lore-inline lore-selection-actions">
              <button type="button" data-lore-select-all onClick={(e) => selectAll(e?.currentTarget)}>
                {tr('すべて選択')}
              </button>
              <button type="button" data-lore-select-none onClick={(e) => clearSelection(e?.currentTarget)}>
                {tr('選択を解除')}
              </button>
              <small data-lore-selected-count>{tr('{0}件を選択中', [rows.length])}</small>
            </div>
            <div className="lore-entries">
              {entries.map((entry, index) => {
                const hasContent = entry.content.trim().length > 0;
                return (
                  <div
                    className={`lore-entry${selected.has(index) && hasContent ? ' lore-entry--selected' : ''}`}
                    key={`${index}:${entry.id}`}
                    data-lore-entry={index}
                  >
                    <input
                      type="checkbox"
                      data-lore-select={index}
                      checked={selected.has(index)}
                      disabled={!hasContent}
                      aria-label={tr('#{0} を翻訳', [index + 1])}
                      onChange={(e) => toggleEntry(index, e?.currentTarget)}
                    />
                    <div className="lore-entry-body">
                      <div className="lore-inline">
                        <strong data-lore-entry-name data-i18n-ignore>
                          {entry.name || tr('#{0}', [index + 1])}
                        </strong>
                        {!hasContent && <small data-lore-no-content>{tr('本文なし')}</small>}
                      </div>
                      <small>
                        {tr('元のトリガーキー:')}{' '}
                        <span data-lore-original-keys data-i18n-ignore>
                          {entry.keys.length ? entry.keys.join(', ') : '—'}
                        </span>
                      </small>
                      {hasContent && (
                        <p data-lore-source data-i18n-ignore>
                          {entry.content}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </fieldset>
        )}
      </div>

      {entries.length > 0 && (
        <div className="lore-pane lore-pane--work" data-lore-pane="work" data-lore-right-pane data-lore-right>
          <header className="lore-pane-head">
            <h4>{tr('翻訳の設定と結果')}</h4>
          </header>

          <fieldset className="lore-method" disabled={busy || running}>
            <legend>{tr('翻訳方法')}</legend>
            <div className="lore-inline">
              <select
                data-lore-method
                aria-label={tr('翻訳方法')}
                value={method}
                onChange={(e) => changeMethod(e.target.value, e?.currentTarget)}
              >
                <option value="external">{tr('外部AI（コピー＆貼り付け）')}</option>
                <option value="api">{tr('LLM APIで翻訳')}</option>
                {language === 'ja' && <option value="plamo">{tr('PLaMo（ローカル翻訳サーバー）')}</option>}
              </select>
              <small data-lore-target>
                {tr('翻訳先:')}{' '}
                <span data-i18n-ignore>{LANGUAGE_LABELS[language]}</span>
              </small>
            </div>
            {!local && (
              <label>
                {tr('追加の指定（任意）')}
                <textarea
                  data-lore-notes
                  rows={2}
                  maxLength={1500}
                  value={notes}
                  onChange={(e) => requestNotesChange(e.target.value, e?.currentTarget)}
                />
              </label>
            )}
            <small>{tr('保存済みの用語のうち、選択したロアに一致するものだけを共有します。')}</small>
          </fieldset>

          {local && rows.length > 0 && (
            <PlamoPanel
              key={signature}
              rows={rows.map((row) => ({index: row.index, text: row.text}))}
              saved={savedTerms}
              lore={true}
              uiLanguage={uiLang}
              running={running}
              begin={() => {
                setRunning(true);
                setError('');
                setDone(false);
              }}
              finish={(texts, meta) => {
                setRunning(false);
                if (!texts || texts.length !== rows.length) return;
                const created = createLoreDrafts(entries, rows, texts, terms);
                const failed = new Set(meta?.failed ?? []);
                const skipped = new Set(meta?.skipped ?? []);
                if (draftsRef.current.length === 0) {
                  baselineRef.current = new Map(created.map((draft) => [draft.index, loreDraftBaseline(draft)]));
                  draftsRef.current = created;
                  setDrafts(createLoreDrafts(entries, rows, texts, terms));
                  setKeptRows([]);
                } else {
                  const merged = retainLoreDraftsOnRetry({
                    previous: draftsRef.current,
                    baselines: baselineRef.current,
                    next: created,
                    failed,
                    skipped,
                  });
                  baselineRef.current = merged.baselines;
                  draftsRef.current = merged.drafts;
                  setDrafts(merged.drafts);
                  setKeptRows(merged.userKept.map((index) => String(index + 1)));
                }
                setError('');
                setDone(false);
              }}
            />
          )}

          {local && rows.length === 0 && (
            <small role="alert" data-lore-prompt-error>
              {tr(LORE_EMPTY_SELECTION)}
            </small>
          )}

          {!local && prompt === '' && (
            <small role="alert" data-lore-prompt-error>
              {tr(promptState.error || LORE_EMPTY_SELECTION)}
            </small>
          )}

          {!local && prompt !== '' && (
            <div className="lore-request">
              <label>
                {tr('AIへの指示と送信内容')}
                <textarea data-lore-prompt data-i18n-ignore rows={5} readOnly value={prompt} />
              </label>
              {method === 'api' ? (
                <TranslationApi prompt={prompt} disabled={busy || running} onReply={(raw) => inspect(raw, null, false)} />
              ) : (
                <div className="lore-inline">
                  <button type="button" data-lore-copy onClick={copyPrompt}>
                    {copied ? tr('指示文をコピーしました。') : tr('外部AI用にコピー')}
                  </button>
                </div>
              )}
              <label>
                {tr('AIの回答（JSON）')}
                <textarea
                  data-lore-reply
                  data-i18n-ignore
                  rows={3}
                  value={reply}
                  onChange={(e) => {
                    setReply(e.target.value);
                    setCopied(false);
                    setError('');
                    setDone(false);
                  }}
                />
              </label>
              <div className="lore-inline">
                <button type="button" data-lore-check disabled={!reply.trim()} onClick={(e) => inspect(reply, e?.currentTarget)}>
                  {tr('対訳を確認')}
                </button>
              </div>
            </div>
          )}

          {drafts.length > 0 && (
            <section className="lore-preview" data-lore-preview aria-label={tr('対訳の確認')}>
              <h4>{tr('対訳の確認')}</h4>
              {keptRows.length > 0 && (
                <small role="status" data-lore-kept-rows>
                  {tr('手修正のため更新しなかった行: {0}', [keptRows.join(', ')])}
                </small>
              )}
              {drafts.map((draft) => {
                const valid = draftValid(draft);
                const additions = effectiveAddedKeys(draft);
                return (
                  <div className="lore-draft" key={draft.index} data-lore-draft={draft.index}>
                    <div className="lore-inline">
                      <strong>{tr('#{0}', [draft.index + 1])}</strong>
                      <span data-lore-entry-name data-i18n-ignore>
                        {draft.name}
                      </span>
                      <small>
                        {tr('元のトリガーキー:')}{' '}
                        <span data-lore-original-keys data-i18n-ignore>
                          {draft.originalKeys.length ? draft.originalKeys.join(', ') : '—'}
                        </span>
                      </small>
                    </div>
                    <p data-lore-draft-source data-i18n-ignore>
                      {draft.source}
                    </p>
                    <label>
                      {tr('訳文（編集できます）')}
                      <textarea
                        data-lore-content
                        data-i18n-ignore
                        lang={language}
                        rows={3}
                        aria-invalid={!valid}
                        value={draft.content}
                        onChange={(e) =>
                          patchDraft(draft.index, (d) => ({...d, content: e.target.value}))
                        }
                      />
                    </label>
                    {!valid && (
                      <small role="alert" data-lore-draft-invalid>
                        {tr(LORE_BAD_CONTENT)}
                      </small>
                    )}
                    {draft.suggestions.length > 0 && (
                      <div className="lore-suggestions">
                        <small>{tr('訳語のトリガーキー候補（任意）')}</small>
                        <div className="lore-inline">
                          {draft.suggestions.map((key) => (
                            <label className="lore-suggestion" key={key}>
                              <input
                                type="checkbox"
                                data-lore-suggestion={key}
                                checked={draft.chosen.includes(key)}
                                onChange={(e) =>
                                  patchDraft(draft.index, (d) => ({
                                    ...d,
                                    chosen: e.target.checked
                                      ? [...d.chosen.filter((item) => item !== key), key]
                                      : d.chosen.filter((item) => item !== key),
                                  }))
                                }
                              />
                              <span data-i18n-ignore>{key}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                    <label>
                      {tr('追加するトリガーキー（任意・カンマ区切り）')}
                      <input
                        type="text"
                        data-lore-key-add
                        data-i18n-ignore
                        maxLength={500}
                        value={draft.manual}
                        onChange={(e) =>
                          patchDraft(draft.index, (d) => ({...d, manual: e.target.value}))
                        }
                      />
                    </label>
                    {additions.length > 0 && (
                      <small>
                        {tr('追加されるキー:')}{' '}
                        <span data-lore-additions data-i18n-ignore>
                          {additions.join(', ')}
                        </span>
                      </small>
                    )}
                  </div>
                );
              })}
              <small>
                {tr('追加キーは元のキーに追加だけされ、元のキーや名前は変更されません。')}
              </small>
              {validation.invalid && (
                <small role="alert" data-lore-invalid>
                  {tr('プレースホルダー・マクロ・改行が原文と一致しないロアがあります。')}
                </small>
              )}
              <div className="lore-inline lore-save-row">
                <button
                  type="button"
                  className="primary"
                  data-lore-save
                  disabled={busy || done || validation.invalid || validation.updates.length === 0}
                  onClick={save}
                >
                  {busy ? tr('保存中…') : tr('ロア翻訳版を作品棚に追加')} ({validation.updates.length})
                </button>
              </div>
              <small>
                {tr('名前・元のトリガーキー・ロアの種類は翻訳版でも保持されます。')}
              </small>
              {done && (
                <div role="status" data-lore-done>
                  {tr('ロア翻訳版を作品棚に追加しました。原作は変更していません。')}
                </div>
              )}
            </section>
          )}

          <small className="lore-footnote">
            {tr('選択・翻訳方法・翻訳先を変えると対訳はリセットされます。')}
          </small>
          {error && (
            <div role="alert" data-lore-error>
              {tr(error)}
            </div>
          )}
        </div>
      )}
      {pendingSelection && (
        <div
          className="lore-confirm"
          role="alertdialog"
          aria-modal="true"
          aria-label={tr('選択を変更して対訳を破棄しますか？')}
          data-lore-selection-confirm-dialog
          data-draft-confirm-dialog
        >
          <strong>{tr('未保存の対訳があります')}</strong>
          <p>{tr('選択を変更すると、未保存の対訳は破棄されます。')}</p>
          <div className="lore-inline">
            <button
              type="button"
              className="primary"
              data-lore-selection-confirm
              onClick={confirmSelectionChange}
            >
              {tr('破棄して変更')}
            </button>
            <button
              type="button"
              data-lore-selection-cancel
              data-draft-confirm-cancel
              autoFocus
              onClick={() => setPendingSelection(null)}
            >
              {tr('キャンセル')}
            </button>
          </div>
        </div>
      )}
      {pendingChange && (
        <div
          className="lore-confirm"
          role="alertdialog"
          aria-modal="true"
          aria-label={tr('未保存の対訳があります')}
          data-lore-change-confirm-dialog
          data-draft-confirm-dialog
        >
          <strong>{tr('未保存の対訳があります')}</strong>
          <p>
            {pendingChange.kind === 'inspect'
              ? tr('対訳を確認し直すと、未保存の対訳は破棄されます。')
              : tr('翻訳方法や追加の指定を変えると、未保存の対訳は破棄されます。')}
          </p>
          <div className="lore-inline">
            <button
              type="button"
              className="primary"
              data-lore-change-confirm
              onClick={confirmPendingChange}
            >
              {pendingChange.kind === 'inspect' ? tr('破棄して確認') : tr('破棄して変更')}
            </button>
            <button
              type="button"
              data-lore-change-cancel
              data-draft-confirm-cancel
              autoFocus
              onClick={cancelPendingChange}
            >
              {tr('キャンセル')}
            </button>
          </div>
        </div>
      )}
      {confirmClose && (
        <div
          className="lore-confirm"
          role="alertdialog"
          aria-modal="true"
          aria-label={tr('未保存の対訳があります')}
          data-lore-close-confirm-dialog
          data-draft-confirm-dialog
        >
          <strong>{tr('未保存の対訳があります')}</strong>
          <p>{tr('下書きを残すには「キャンセル」で戻り、ウィンドウを最小化してください。')}</p>
          <p>
            {running
              ? tr('翻訳を実行中です。中止して閉じますか？')
              : tr('閉じると未保存の対訳は破棄されます。')}
          </p>
          <div className="lore-inline">
            <button
              type="button"
              className="primary"
              data-lore-close-confirm
              onClick={() => {
                const proceed = confirmProceedRef.current;
                confirmProceedRef.current = null;
                setConfirmClose(false);
                discardAll();
                if (proceed) proceed();
                else onClose?.();
              }}
            >
              {running ? tr('中止して閉じる') : tr('破棄して閉じる')}
            </button>
            <button
              type="button"
              data-lore-close-cancel
              data-draft-confirm-cancel
              autoFocus
              onClick={() => {
                setConfirmClose(false);
                confirmProceedRef.current = null;
              }}
            >
              {tr('キャンセル')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export default LoreTranslate;

/**
 * Glossary editor for one target language inside the script translation panel.
 *
 * Terms load from the work card through getWorkTerms() and are persisted only
 * when the user explicitly presses Save (saveWorkTerms). Candidates come from
 * cast names and lorebook keys/names. The optional external-AI path only
 * copies a prompt and strictly validates pasted JSON; it never uses network.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { getWorkTerms } from '../../core/workTerms';
import { getWorkLore } from '../../core/loreTransfer';
import { useViewerStore } from '../../store/useViewerStore';
import { LANGUAGE_LABELS, t, useLanguage, type Language } from '../../i18n/runtime';
import {
  TERM_MAX_COUNT,
  TERM_MAX_READING,
  TERM_MAX_SOURCE,
  TERM_MAX_TARGET,
  analyzeTermDrafts,
  collectTermCandidates,
  draftFromTerm,
  draftsFromTerms,
  draftsSignature,
  filterTermCandidates,
  termKey,
  termsSignature,
  type TermCandidate,
  type TermDraft,
  type TermIssue,
  type TermOrigin,
  type WorkTerm,
} from './workTermsModel';
import {
  TERM_SUGGESTION_MAX,
  TermSuggestionError,
  buildTermSuggestionPrompt,
  parseTermSuggestions,
  type TermSuggestionErrorCode,
} from './workTermsAi';
import './workTerms.css';

type Notice = { key: string; params?: readonly (string | number)[] };
type SuggestionRow = {
  id: string;
  source: string;
  target: string;
  reading: string;
  checked: boolean;
};

const AI_ERROR_KEYS: Record<TermSuggestionErrorCode, string> = {
  empty: '候補のJSONは空です。',
  invalidJson: '候補のJSONを読み取れません。JSONだけを貼り付けてください。',
  invalidShape: '候補のJSONは terms 配列だけを持つオブジェクトにしてください。',
  tooLarge: '候補のJSONが大きすぎます。',
  tooMany: '候補は{0}件までです。',
  invalidItem: '候補には source と target を文字列で指定してください。',
  extraKeys: '候補に使える項目は source・target・reading だけです。',
  tooLong: '候補の文字数が上限を超えています。',
  duplicate: '候補の原語が重複しています。',
};

const AI_ERROR_PARAMS: Partial<Record<TermSuggestionErrorCode, readonly (string | number)[]>> = {
  tooMany: [TERM_SUGGESTION_MAX],
};

export function WorkTerms({
  workId,
  card,
  language,
  uiLanguage,
}: {
  workId: string;
  card: any;
  language: Language;
  uiLanguage?: Language;
}) {
  const displayLanguage = useLanguage();
  const uiLang = uiLanguage ?? displayLanguage;
  const tr = (key: string, params?: readonly (string | number)[]) => t(key, params, uiLang);

  const seq = useRef(0);
  const nextId = () => {
    seq.current += 1;
    return `wt-${seq.current}`;
  };

  const savedTerms = useMemo<WorkTerm[]>(() => {
    try {
      const list = getWorkTerms(card, language);
      return Array.isArray(list) ? list.map((term) => ({ ...term })) : [];
    } catch {
      return [];
    }
  }, [card, language]);

  const [rows, setRows] = useState<TermDraft[]>(() => draftsFromTerms(savedTerms, () => nextId()));
  const [candidatePick, setCandidatePick] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [localSaved, setLocalSaved] = useState<{ sig: string; terms: WorkTerm[] } | null>(null);

  const [aiReply, setAiReply] = useState('');
  const [aiError, setAiError] = useState<Notice | null>(null);
  const [aiStatus, setAiStatus] = useState<Notice[]>([]);
  const [aiCopied, setAiCopied] = useState(false);
  const [suggestions, setSuggestions] = useState<SuggestionRow[]>([]);

  const savedSig = useMemo(() => termsSignature(savedTerms), [savedTerms]);
  const baselineSig = localSaved?.sig ?? savedSig;
  const baselineTerms = localSaved?.terms ?? savedTerms;
  const rowsSig = useMemo(() => draftsSignature(rows), [rows]);
  const dirty = rowsSig !== baselineSig;

  const analysis = useMemo(() => analyzeTermDrafts(rows), [rows]);
  const { terms, issues } = analysis;
  const issuesByRow = useMemo(() => {
    const map = new Map<number, TermIssue[]>();
    for (const issue of issues) {
      const list = map.get(issue.row) ?? [];
      list.push(issue);
      map.set(issue.row, list);
    }
    return map;
  }, [issues]);

  const lore = useMemo(() => {
    try {
      const list = getWorkLore(card);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }, [card]);

  const allCandidates = useMemo(() => collectTermCandidates(card, lore), [card, lore]);
  const missingCandidates = useMemo(
    () => filterTermCandidates(allCandidates, rows.map((row) => row.source)),
    [allCandidates, rows],
  );
  const candidateGroups = useMemo(() => {
    const groups: Record<TermOrigin, TermCandidate[]> = { cast: [], loreName: [], loreKey: [] };
    for (const candidate of missingCandidates) groups[candidate.origin].push(candidate);
    return groups;
  }, [missingCandidates]);

  const prompt = useMemo(() => {
    try {
      return buildTermSuggestionPrompt({
        target: language,
        ui: uiLang,
        terms,
        candidates: missingCandidates,
        card,
        lore,
      });
    } catch {
      return '';
    }
  }, [language, uiLang, terms, missingCandidates, card, lore]);

  // Reset drafts and external-AI state when switching work or target language.
  useEffect(() => {
    setRows(draftsFromTerms(savedTerms, () => nextId()));
    setLocalSaved(null);
    setDone(false);
    setSaveError('');
    setCandidatePick('');
    setAiReply('');
    setAiError(null);
    setAiStatus([]);
    setAiCopied(false);
    setSuggestions([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workId, language]);

  // Adopt saved data changed elsewhere only when the user has no local edits.
  const prevSavedSig = useRef(savedSig);
  useEffect(() => {
    const prev = prevSavedSig.current;
    if (prev === savedSig) return;
    prevSavedSig.current = savedSig;
    if (localSaved !== null) {
      if (savedSig === localSaved.sig) {
        setLocalSaved(null);
        return;
      }
      setLocalSaved(null);
    }
    setRows((current) =>
      draftsSignature(current) === prev ? draftsFromTerms(savedTerms, () => nextId()) : current,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSig, localSaved]);

  function patchRow(id: string, field: 'source' | 'target' | 'reading', value: string) {
    setRows((prev) => prev.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
    setDone(false);
    setSaveError('');
  }

  function addBlankRow() {
    setRows((prev) => [...prev, draftFromTerm({}, nextId())]);
    setDone(false);
    setSaveError('');
  }

  function addCandidate(source: string) {
    const value = source.trim();
    if (!value) return;
    const key = termKey(value);
    setRows((prev) => {
      if (prev.some((row) => termKey(row.source) === key)) return prev;
      return [...prev, draftFromTerm({ source: value }, nextId())];
    });
    setDone(false);
    setSaveError('');
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((row) => row.id !== id));
    setDone(false);
    setSaveError('');
  }

  function discardChanges() {
    if (!dirty || busy) return;
    setRows(draftsFromTerms(baselineTerms, () => nextId()));
    setDone(false);
    setSaveError('');
  }

  async function saveTerms() {
    if (!workId || !dirty || !analysis.valid || busy) return;
    setBusy(true);
    setSaveError('');
    setDone(false);
    try {
      const store = useViewerStore.getState();
      if (typeof store.saveWorkTerms !== 'function') {
        throw Error('用語を保存できませんでした。');
      }
      const nextTerms = analysis.terms.map((term) => ({ ...term }));
      await store.saveWorkTerms(workId, language, nextTerms);
      setRows(draftsFromTerms(nextTerms, () => nextId()));
      setLocalSaved({ sig: termsSignature(nextTerms), terms: nextTerms });
      setDone(true);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function copyPrompt() {
    if (!prompt) return;
    setAiError(null);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw Error('clipboard unavailable');
      }
      await navigator.clipboard.writeText(prompt);
      setAiCopied(true);
    } catch {
      setAiCopied(false);
      setAiError({ key: 'コピーできませんでした。上の指示文を選択してコピーしてください。' });
    }
  }

  function changeReply(value: string) {
    setAiReply(value);
    setAiCopied(false);
    setAiError(null);
    setAiStatus([]);
    setSuggestions([]);
  }

  function checkSuggestions() {
    if (!aiReply.trim()) return;
    setAiError(null);
    setAiStatus([]);
    try {
      const result = parseTermSuggestions(
        aiReply,
        rows.map((row) => ({ source: row.source })),
      );
      const next: SuggestionRow[] = result.suggestions.map((term) => ({
        id: nextId(),
        source: term.source,
        target: term.target,
        reading: term.reading ?? '',
        checked: true,
      }));
      setSuggestions(next);
      if (result.skipped > 0) {
        setAiStatus([
          { key: '{0}件は既存の用語と同じため除外しました。', params: [result.skipped] },
        ]);
      } else if (next.length === 0) {
        setAiStatus([{ key: '追加できる候補がありません。' }]);
      }
    } catch (e) {
      setSuggestions([]);
      if (e instanceof TermSuggestionError) {
        setAiError({ key: AI_ERROR_KEYS[e.code], params: AI_ERROR_PARAMS[e.code] });
      } else {
        setAiError({ key: '候補の確認に失敗しました。' });
      }
    }
  }

  function toggleSuggestion(id: string) {
    setSuggestions((prev) =>
      prev.map((item) => (item.id === id ? { ...item, checked: !item.checked } : item)),
    );
  }

  function addSelectedSuggestions() {
    const chosen = suggestions.filter((item) => item.checked);
    if (chosen.length === 0) return;
    const used = new Set(rows.map((row) => termKey(row.source)).filter(Boolean));
    const added: TermDraft[] = [];
    let duplicate = 0;
    for (const suggestion of chosen) {
      const key = termKey(suggestion.source);
      if (!key) continue;
      if (used.has(key)) {
        duplicate += 1;
        continue;
      }
      used.add(key);
      added.push(
        draftFromTerm(
          {
            source: suggestion.source,
            target: suggestion.target,
            reading: suggestion.reading,
          },
          nextId(),
        ),
      );
    }
    if (added.length > 0) {
      setRows((prev) => [...prev, ...added]);
      setDone(false);
      setSaveError('');
    }
    setSuggestions((prev) => prev.filter((item) => !item.checked));
    const nextStatus: Notice[] = [];
    if (added.length > 0) {
      nextStatus.push({
        key: '候補を{0}件追加しました。保存するまで反映されません。',
        params: [added.length],
      });
    }
    if (duplicate > 0) {
      nextStatus.push({
        key: '{0}件は既存の用語と同じため除外しました。',
        params: [duplicate],
      });
    }
    if (nextStatus.length === 0) nextStatus.push({ key: '追加できる候補がありません。' });
    setAiStatus(nextStatus);
  }

  function issueNotice(issue: TermIssue): Notice {
    switch (issue.code) {
      case 'sourceRequired':
        return { key: '原語を入力してください。' };
      case 'targetRequired':
        return { key: '訳語を入力してください。' };
      case 'sourceTooLong':
        return { key: '原語・訳語・読みは{0}文字以内で入力してください。', params: [TERM_MAX_SOURCE] };
      case 'targetTooLong':
        return { key: '原語・訳語・読みは{0}文字以内で入力してください。', params: [TERM_MAX_TARGET] };
      case 'readingTooLong':
        return { key: '原語・訳語・読みは{0}文字以内で入力してください。', params: [TERM_MAX_READING] };
      case 'duplicateSource':
        return { key: '同じ原語が重複しています。' };
      case 'tooManyTerms':
        return { key: '用語は{0}件まで登録できます。', params: [TERM_MAX_COUNT] };
    }
  }

  function rowInvalid(rowIndex: number, field: 'source' | 'target' | 'reading'): boolean {
    const list = issuesByRow.get(rowIndex);
    if (!list) return false;
    return list.some((issue) => issue.field === field || issue.field === 'row');
  }

  const canSave = !!workId && dirty && analysis.valid && !busy;

  return (
    <details className="work-terms" data-work-terms data-term-language={language}>
      <summary>
        <span data-term-title>{tr('用語集')}</span>
        <span className="work-terms-lang">
          （<span data-i18n-ignore>{LANGUAGE_LABELS[language]}</span>）
        </span>
        <span className="work-terms-count" data-term-count>
          ({analysis.count})
        </span>
        {dirty && (
          <span className="work-terms-badge" data-term-dirty>
            {tr('未保存')}
          </span>
        )}
      </summary>
      <div className="work-terms-body">
        <small>{tr('原語と訳語の用語集です。保存するまで翻訳には使われません。')}</small>

        {rows.length === 0 && <small data-term-empty>{tr('用語はまだありません。')}</small>}

        <div className="work-terms-rows">
          {rows.map((row, index) => {
            const rowIssues = issuesByRow.get(index) ?? [];
            return (
              <div className="work-terms-row" data-term-row key={row.id}>
                <input
                  type="text"
                  data-term-source
                  data-i18n-ignore
                  autoComplete="off"
                  maxLength={TERM_MAX_SOURCE}
                  value={row.source}
                  placeholder={tr('原語')}
                  aria-label={tr('原語')}
                  aria-invalid={rowInvalid(index, 'source')}
                  disabled={busy}
                  onChange={(e) => patchRow(row.id, 'source', e.target.value)}
                />
                <input
                  type="text"
                  data-term-target
                  data-i18n-ignore
                  autoComplete="off"
                  maxLength={TERM_MAX_TARGET}
                  lang={language}
                  value={row.target}
                  placeholder={tr('訳語')}
                  aria-label={tr('訳語')}
                  aria-invalid={rowInvalid(index, 'target')}
                  disabled={busy}
                  onChange={(e) => patchRow(row.id, 'target', e.target.value)}
                />
                <input
                  type="text"
                  data-term-reading
                  data-i18n-ignore
                  autoComplete="off"
                  maxLength={TERM_MAX_READING}
                  value={row.reading}
                  placeholder={tr('読み（任意）')}
                  aria-label={tr('読み（任意）')}
                  aria-invalid={rowInvalid(index, 'reading')}
                  disabled={busy}
                  onChange={(e) => patchRow(row.id, 'reading', e.target.value)}
                />
                <button
                  type="button"
                  data-term-delete
                  aria-label={tr('この用語を削除')}
                  title={tr('この用語を削除')}
                  disabled={busy}
                  onClick={() => removeRow(row.id)}
                >
                  ×
                </button>
                {rowIssues.length > 0 && (
                  <div className="work-terms-issues">
                    {rowIssues.map((issue, issueIndex) => {
                      const notice = issueNotice(issue);
                      return (
                        <small
                          key={`${issue.code}:${issueIndex}`}
                          role="alert"
                          data-term-issue={issue.code}
                        >
                          {tr(notice.key, notice.params)}
                        </small>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="work-terms-actions">
          <button type="button" data-term-add disabled={busy} onClick={addBlankRow}>
            {tr('用語を追加')}
          </button>
          <label className="work-terms-candidate">
            <span>{tr('候補から追加')}</span>
            <select
              data-term-candidate
              value={candidatePick}
              disabled={busy || missingCandidates.length === 0}
              aria-label={tr('候補から追加')}
              onChange={(e) => {
                const value = e.target.value;
                setCandidatePick('');
                if (value) addCandidate(value);
              }}
            >
              <option value="">
                {missingCandidates.length > 0 ? tr('候補を選択') : tr('候補はありません')}
              </option>
              {candidateGroups.cast.length > 0 && (
                <optgroup label={tr('人物')}>
                  {candidateGroups.cast.map((candidate) => (
                    <option
                      key={`cast:${candidate.source}`}
                      value={candidate.source}
                      data-i18n-ignore
                    >
                      {candidate.source}
                    </option>
                  ))}
                </optgroup>
              )}
              {candidateGroups.loreName.length > 0 && (
                <optgroup label={tr('ロアの名前')}>
                  {candidateGroups.loreName.map((candidate) => (
                    <option
                      key={`loreName:${candidate.source}`}
                      value={candidate.source}
                      data-i18n-ignore
                    >
                      {candidate.source}
                    </option>
                  ))}
                </optgroup>
              )}
              {candidateGroups.loreKey.length > 0 && (
                <optgroup label={tr('ロアのキー')}>
                  {candidateGroups.loreKey.map((candidate) => (
                    <option
                      key={`loreKey:${candidate.source}`}
                      value={candidate.source}
                      data-i18n-ignore
                    >
                      {candidate.source}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        </div>

        {!analysis.valid && (
          <small role="alert" data-term-invalid>
            {tr('未入力または重複した項目を直してください。')}
          </small>
        )}

        <div className="work-terms-actions work-terms-savebar">
          <button
            type="button"
            className="primary"
            data-term-save
            disabled={!canSave}
            onClick={saveTerms}
          >
            <span>{busy ? tr('保存中…') : tr('用語を保存')}</span> ({terms.length})
          </button>
          <button
            type="button"
            data-term-reset
            disabled={!dirty || busy}
            onClick={discardChanges}
          >
            {tr('元に戻す')}
          </button>
          {dirty && analysis.valid && (
            <small data-term-unsaved>{tr('変更はまだ保存されていません。')}</small>
          )}
        </div>

        {!workId && (
          <small role="alert" data-term-no-work>
            {tr('この作品では用語を保存できません。')}
          </small>
        )}
        {done && (
          <div role="status" data-term-saved>
            {tr('用語を保存しました。')}
          </div>
        )}
        {saveError && (
          <div role="alert" data-term-save-error>
            <span>{tr('用語を保存できませんでした。')}</span>{' '}
            <span data-i18n-ignore>{tr(saveError)}</span>
          </div>
        )}

        <details className="work-terms-ai" data-term-ai>
          <summary>{tr('不足用語を外部AIで提案')}</summary>
          <div className="work-terms-body">
            <small>
              {tr(
                '外部AIに渡す指示文をコピーし、返ったJSONだけを下に貼り付けます。この画面からは送信せず、入力内容は保存されません。',
              )}
            </small>
            <small>
              {tr(
                '外部AIに渡す指示文には、作品の本文・ロア・登場人物・既存の用語が含まれます。送信先で扱ってよい内容か確認してください。',
              )}
            </small>
            <label>
              <span>{tr('AIへの指示文')}</span>
              <textarea
                data-term-ai-prompt
                data-i18n-ignore
                rows={4}
                readOnly
                value={prompt}
              />
            </label>
            <div className="work-terms-actions">
              <button type="button" data-term-ai-copy disabled={!prompt} onClick={copyPrompt}>
                {aiCopied ? tr('指示文をコピーしました。') : tr('指示文をコピー')}
              </button>
            </div>
            <label>
              <span>{tr('AIの回答（JSON）')}</span>
              <textarea
                data-term-ai-reply
                data-i18n-ignore
                rows={3}
                value={aiReply}
                onChange={(e) => changeReply(e.target.value)}
              />
            </label>
            <div className="work-terms-actions">
              <button
                type="button"
                data-term-ai-check
                disabled={!aiReply.trim()}
                onClick={checkSuggestions}
              >
                {tr('候補を確認')}
              </button>
            </div>
            {aiError && (
              <div role="alert" data-term-ai-error>
                {tr(aiError.key, aiError.params)}
              </div>
            )}
            {aiStatus.length > 0 && (
              <div role="status" data-term-ai-status>
                {aiStatus.map((notice, index) => (
                  <div key={index}>{tr(notice.key, notice.params)}</div>
                ))}
              </div>
            )}
            {suggestions.length > 0 && (
              <section
                className="work-terms-suggestions"
                data-term-ai-suggestions
                aria-label={tr('追加する候補')}
              >
                <small>{tr('追加する候補')}</small>
                {suggestions.map((suggestion) => (
                  <label className="work-terms-suggestion" key={suggestion.id}>
                    <input
                      type="checkbox"
                      data-term-suggestion-check
                      checked={suggestion.checked}
                      onChange={() => toggleSuggestion(suggestion.id)}
                    />
                    <span data-i18n-ignore data-term-suggestion-source>
                      {suggestion.source}
                    </span>
                    <span aria-hidden="true">→</span>
                    <span data-i18n-ignore lang={language} data-term-suggestion-target>
                      {suggestion.target}
                    </span>
                    {suggestion.reading && (
                      <small data-i18n-ignore data-term-suggestion-reading>
                        ({suggestion.reading})
                      </small>
                    )}
                  </label>
                ))}
                <div className="work-terms-actions">
                  <button
                    type="button"
                    data-term-ai-add
                    disabled={!suggestions.some((item) => item.checked)}
                    onClick={addSelectedSuggestions}
                  >
                    {tr('候補を用語集に追加')}
                  </button>
                </div>
              </section>
            )}
          </div>
        </details>
      </div>
    </details>
  );
}

export default WorkTerms;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/database';
import { extractWorkLorebook, type LorebookEntry } from '../core/lorebook';
import {
  ST_HISTORY_LIMITS,
  StHistoryError,
  buildStChatSessionPlan,
  confirmStLoreImport,
  createStLoreImportPlan,
  parseStChatJsonl,
  parseStWorldInfoJson,
  type StChatParseResult,
  type StLoreImportMode,
  type StWarning,
  type StWorldInfoParseResult,
} from '../core/stHistory';
import { WorkMoved, workFileGuard, type CheckFileOwner } from '../core/settingsImportText';
import { t, useLanguage } from '../i18n/runtime';
import { useViewerStore } from '../store/useViewerStore';

type LorePreviewState = {
  readonly fileName: string;
  readonly workId: string;
  readonly parsed: StWorldInfoParseResult;
  readonly existing: LorebookEntry[];
  /** Throws once the work has been deleted or replaced since the file was chosen. */
  readonly guard: CheckFileOwner;
};

type ChatPreviewState = {
  readonly fileName: string;
  readonly workId: string;
  readonly parsed: StChatParseResult;
  readonly guard: CheckFileOwner;
};

const ERROR_KEYS: Record<string, string> = {
  tooLarge: 'ファイルが大きすぎます（上限 {maxMb}MB）。',
  emptyFile: 'ファイルが空です。',
  invalidJson: 'JSON を読み取れませんでした。形式を確認してください。',
  notWorldInfo: 'SillyTavern の World Info JSON として認識できませんでした（entries がありません）。',
  noEntries: '取り込める World Info の項目がありません。',
  tooManyEntries: 'World Info の項目数が上限（{max} 件）を超えています。',
  tooManyMessages: 'チャットメッセージ数が上限（{max} 件）を超えています。',
  noMessages: '取り込めるチャットメッセージがありません。',
  workMissing: '取り込み先の作品が見つかりません。作品を開き直してください。',
  replaceConsentRequired: '既存のロアブックを置き換えるには同意が必要です。',
  stalePreview: 'プレビュー後に作品のロアブックが変更されました。ファイルを選び直して確認してください。',
};

const panelStyle: React.CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  maxWidth: '100%',
  minWidth: 0,
  padding: 14,
  borderRadius: 12,
  border: '1px solid var(--fuf-border, #3b3746)',
  background: 'var(--fuf-surface, #1f1d24)',
  color: 'var(--fuf-text, #f1eef7)',
  fontSize: 13,
  lineHeight: 1.55,
};

const cardStyle: React.CSSProperties = {
  boxSizing: 'border-box',
  minWidth: 0,
  padding: 12,
  borderRadius: 10,
  border: '1px solid var(--fuf-border, #3b3746)',
  background: 'var(--fuf-surface2, #27242e)',
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};

const buttonStyle: React.CSSProperties = {
  minHeight: 40,
  padding: '7px 12px',
  borderRadius: 8,
  border: '1px solid var(--fuf-border, #4a4556)',
  background: 'var(--fuf-bg, #17151b)',
  color: 'var(--fuf-text, #f1eef7)',
  fontWeight: 600,
  cursor: 'pointer',
  maxWidth: '100%',
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
};

const primaryButtonStyle: React.CSSProperties = {
  ...buttonStyle,
  borderColor: 'var(--fuf-accent, #8f7bff)',
  background: 'color-mix(in srgb, var(--fuf-accent, #8f7bff) 22%, var(--fuf-bg, #17151b))',
};

const dangerButtonStyle: React.CSSProperties = {
  ...buttonStyle,
  borderColor: 'color-mix(in srgb, #d64545 65%, var(--fuf-border, #4a4556))',
};

const labelStyle: React.CSSProperties = {
  fontWeight: 700,
  overflowWrap: 'anywhere',
};

const hintStyle: React.CSSProperties = {
  margin: 0,
  color: 'var(--fuf-prose, #c9c3d6)',
  fontSize: 12,
  overflowWrap: 'anywhere',
};

const previewBoxStyle: React.CSSProperties = {
  boxSizing: 'border-box',
  minWidth: 0,
  padding: 10,
  borderRadius: 8,
  border: '1px dashed var(--fuf-border, #4a4556)',
  background: 'var(--fuf-bg, #17151b)',
  display: 'flex',
  flexDirection: 'column',
  gap: 6,
};

const warningStyle: React.CSSProperties = {
  margin: 0,
  color: 'color-mix(in srgb, #e0a64a 75%, var(--fuf-text, #f1eef7))',
  fontSize: 12,
  overflowWrap: 'anywhere',
};

const errorStyle: React.CSSProperties = {
  margin: 0,
  color: 'color-mix(in srgb, #ff8080 72%, var(--fuf-text, #f1eef7))',
  fontSize: 12.5,
  overflowWrap: 'anywhere',
};

const successStyle: React.CSSProperties = {
  margin: 0,
  color: 'color-mix(in srgb, #74d69c 75%, var(--fuf-text, #f1eef7))',
  fontSize: 12.5,
  overflowWrap: 'anywhere',
};

const disabledButtonStyle: React.CSSProperties = {
  opacity: 0.5,
  cursor: 'not-allowed',
};

function buttonStyleFor(base: React.CSSProperties, disabled: boolean): React.CSSProperties {
  return disabled ? { ...base, ...disabledButtonStyle } : base;
}

const rowStyle: React.CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 8,
  alignItems: 'center',
  minWidth: 0,
};

const radioLabelStyle: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  minHeight: 34,
  padding: '4px 8px',
  borderRadius: 8,
  border: '1px solid var(--fuf-border, #4a4556)',
  background: 'var(--fuf-surface, #1f1d24)',
  cursor: 'pointer',
  overflowWrap: 'anywhere',
  maxWidth: '100%',
};

function snippet(text: string, limit = 90): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  return normalized.length > limit ? `${normalized.slice(0, limit)}…` : normalized;
}

function errorMessage(error: unknown): string {
  if (error instanceof StHistoryError) {
    const key = ERROR_KEYS[error.code] ?? ERROR_KEYS.noEntries;
    return t(key, error.params);
  }
  if (error instanceof WorkMoved) return t(error.message);
  const candidate = error as { name?: unknown; message?: unknown } | null;
  if (
    candidate?.name === 'QuotaExceededError' ||
    /quota/i.test(typeof candidate?.message === 'string' ? candidate.message : '')
  ) {
    return t('端末の保存容量が不足しているため保存できませんでした。');
  }
  return t('処理に失敗しました。ファイルの内容と端末の保存状態を確認してください。');
}

function warningMessage(warning: StWarning): string {
  switch (warning.code) {
    case 'worldEntrySkipped':
      return warning.reason === 'emptyContent'
        ? t('World Info の {0} 件目は内容が空のためスキップしました。', [warning.index])
        : t('World Info の {0} 件目は形式が不正なためスキップしました。', [warning.index]);
    case 'worldEntryTruncated':
      return t('World Info の {0} 件目は長すぎるため一部を切り詰めました。', [warning.index]);
    case 'jsonlLineSkipped':
      return t('JSONL の {0} 行目は解釈できないためスキップしました。', [warning.line]);
    case 'systemMessageSkipped':
      return t('JSONL の {0} 行目はシステムメッセージのためスキップしました。', [warning.line]);
    case 'emptyMessageSkipped':
      return t('JSONL の {0} 行目は空のメッセージのためスキップしました。', [warning.line]);
    case 'messageTruncated':
      return t('JSONL の {0} 行目は長すぎるため一部を切り詰めました。', [warning.line]);
    default:
      return '';
  }
}

function WarningList({ warnings }: { warnings: readonly StWarning[] }) {
  if (!warnings.length) return null;
  const shown = warnings.slice(0, 4);
  const remaining = warnings.length - shown.length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div style={{ ...labelStyle, fontSize: 12 }}>
        {t('警告 {0} 件', [warnings.length])}
      </div>
      {shown.map((warning, index) => (
        <p key={index} style={warningStyle}>
          {warningMessage(warning)}
        </p>
      ))}
      {remaining > 0 ? (
        <p style={warningStyle}>{t('ほか {0} 件', [remaining])}</p>
      ) : null}
    </div>
  );
}

export default function StHistory() {
  useLanguage();
  const activeCartridge = useViewerStore((state) => state.activeCartridge);
  const sessions = useViewerStore((state) => state.sessions);
  const saveWorkLorebook = useViewerStore((state) => state.saveWorkLorebook);

  const workId = activeCartridge?.id ?? '';
  const [busy, setBusy] = useState<'' | 'lore' | 'chat'>('');
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [lorePreview, setLorePreview] = useState<LorePreviewState | null>(null);
  const [loreMode, setLoreMode] = useState<StLoreImportMode>('append');
  const [replaceConsent, setReplaceConsent] = useState(false);
  const [chatPreview, setChatPreview] = useState<ChatPreviewState | null>(null);

  const worldInputRef = useRef<HTMLInputElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const aliveRef = useRef(true);
  const previousWorkRef = useRef(workId);
  const pickEpoch = useRef({ lore: 0, chat: 0 });

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (previousWorkRef.current === workId) return;
    previousWorkRef.current = workId;
    pickEpoch.current.lore++; pickEpoch.current.chat++;
    setLorePreview(null);
    setLoreMode('append');
    setReplaceConsent(false);
    setChatPreview(null);
    setErrorMsg('');
    setStatusMsg('');
  }, [workId]);

  const lorePlan = useMemo(() => {
    if (!lorePreview) return null;
    return createStLoreImportPlan(lorePreview.existing, lorePreview.parsed.entries, loreMode);
  }, [lorePreview, loreMode]);

  const existingLoreCount = useMemo(
    () => (activeCartridge ? extractWorkLorebook(activeCartridge.card).length : 0),
    [activeCartridge],
  );

  const resetMessages = () => {
    setErrorMsg('');
    setStatusMsg('');
  };

  const handleWorldFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    const pick = ++pickEpoch.current.lore;
    resetMessages();
    setLorePreview(null);
    setLoreMode('append');
    setReplaceConsent(false);
    if (!activeCartridge) {
      setErrorMsg(t('作品を開いてから取り込んでください。'));
      return;
    }
    const targetWorkId = activeCartridge.id;
    if (file.size > ST_HISTORY_LIMITS.worldInfoBytes) {
      setErrorMsg(errorMessage(new StHistoryError('tooLarge', {
        maxMb: Math.round(ST_HISTORY_LIMITS.worldInfoBytes / (1024 * 1024)),
      })));
      return;
    }
    try {
      const guard = workFileGuard(targetWorkId, undefined, activeCartridge), text = await file.text();
      if (pick !== pickEpoch.current.lore) return;
      guard();
      const parsed = parseStWorldInfoJson(text, { fileName: file.name });
      const latestCart = useViewerStore.getState().activeCartridge;
      if (!aliveRef.current || !latestCart || latestCart.id !== targetWorkId) return;
      setLorePreview({
        fileName: file.name,
        workId: targetWorkId,
        parsed,
        existing: extractWorkLorebook(latestCart.card),
        guard,
      });
      setLoreMode('append');
      setReplaceConsent(false);
    } catch (error) {
      if (aliveRef.current && pick === pickEpoch.current.lore) setErrorMsg(errorMessage(error));
    }
  };

  const handleChatFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    const pick = ++pickEpoch.current.chat;
    resetMessages();
    setChatPreview(null);
    if (!activeCartridge) {
      setErrorMsg(t('作品を開いてから取り込んでください。'));
      return;
    }
    const targetWorkId = activeCartridge.id;
    if (file.size > ST_HISTORY_LIMITS.chatJsonlBytes) {
      setErrorMsg(errorMessage(new StHistoryError('tooLarge', {
        maxMb: Math.round(ST_HISTORY_LIMITS.chatJsonlBytes / (1024 * 1024)),
      })));
      return;
    }
    try {
      const guard = workFileGuard(targetWorkId, undefined, activeCartridge), text = await file.text();
      if (pick !== pickEpoch.current.chat) return;
      guard();
      const parsed = parseStChatJsonl(text, { fileName: file.name });
      if (!aliveRef.current) return;
      if (useViewerStore.getState().activeCartridge?.id !== targetWorkId) return;
      setChatPreview({ fileName: file.name, workId: targetWorkId, parsed, guard });
    } catch (error) {
      if (aliveRef.current && pick === pickEpoch.current.chat) setErrorMsg(errorMessage(error));
    }
  };

  const handleConfirmLore = async () => {
    if (!lorePreview || !lorePlan || !workId || busy) return;
    if (lorePreview.workId !== workId) {
      setErrorMsg(t('取り込み先の作品が見つかりません。作品を開き直してください。'));
      return;
    }
    if (lorePlan.mode === 'replace' && !replaceConsent) {
      setErrorMsg(t('既存のロアブックを置き換えるには同意チェックが必要です。'));
      return;
    }
    setBusy('lore');
    resetMessages();
    const targetWorkId = lorePreview.workId;
    try {
      const freshCartridge = await db.cartridges.get(targetWorkId);
      if (!freshCartridge) throw new StHistoryError('workMissing');
      if (useViewerStore.getState().activeCartridge?.id !== targetWorkId) {
        throw new StHistoryError('workMissing');
      }
      const freshExisting = extractWorkLorebook(freshCartridge.card);
      const confirmed = confirmStLoreImport(lorePlan, {
        existing: freshExisting,
        imported: lorePreview.parsed.entries,
        allowReplace: lorePlan.mode === 'replace' && replaceConsent,
      });
      if (confirmed.mode === 'replace') {
        await saveWorkLorebook(confirmed.entries, targetWorkId, lorePreview.guard);
      } else {
        await saveWorkLorebook({ appendItems: confirmed.appendedEntries }, targetWorkId, lorePreview.guard);
      }
      if (!aliveRef.current) return;
      setLorePreview(null);
      setLoreMode('append');
      setReplaceConsent(false);
      setStatusMsg(
        confirmed.mode === 'replace'
          ? t('作品のロアブックを {0} 件に置き換えました。', [confirmed.entries.length])
          : t('作品のロアブックへ {0} 件追加しました。既存のロアブックは保持しています。', [
              confirmed.appendedEntries.length,
            ]),
      );
    } catch (error) {
      if (aliveRef.current) setErrorMsg(errorMessage(error));
    } finally {
      if (aliveRef.current) setBusy('');
    }
  };

  const handleConfirmChat = async () => {
    if (!chatPreview || busy) return;
    const latestCart = useViewerStore.getState().activeCartridge;
    if (!latestCart || latestCart.id !== chatPreview.workId || latestCart.id !== workId) {
      setErrorMsg(t('取り込み先の作品が見つかりません。作品を開き直してください。'));
      return;
    }
    setBusy('chat');
    resetMessages();
    const targetWorkId = chatPreview.workId;
    try {
      const existingSessions = await db.sessions.where('cartridgeId').equals(targetWorkId).toArray();
      const baseTitle = t('SillyTavern履歴：{0}', [chatPreview.parsed.suggestedTitle]);
      const plan = buildStChatSessionPlan({
        workId: targetWorkId,
        title: baseTitle,
        messages: chatPreview.parsed.messages,
        existingTitles: existingSessions.map((session) => session.title),
      });
      let saved = false;
      await db.transaction('rw', [db.cartridges, db.sessions], async () => {
        const owner = await db.cartridges.get(targetWorkId);
        chatPreview.guard(owner ?? null);
        if (!owner) return;
        await db.sessions.put(plan.session);
        saved = true;
      });
      if (!saved) throw new StHistoryError('workMissing');

      if (useViewerStore.getState().activeCartridge?.id === targetWorkId) {
        const nextSessions = (await db.sessions
          .where('cartridgeId')
          .equals(targetWorkId)
          .reverse()
          .sortBy('updatedAt')).filter((session) => session.kind !== 'memory');
        useViewerStore.setState({ sessions: nextSessions, chatMode: true });
        await useViewerStore.getState().selectSession(plan.session.id);
      }
      if (!aliveRef.current) return;
      setChatPreview(null);
      setStatusMsg(
        t('「{0}」として {1} 件のメッセージを別の新しいチャットへ取り込みました。既存のチャットは変更していません。', [
          plan.title,
          plan.messageCount,
        ]),
      );
    } catch (error) {
      if (aliveRef.current) setErrorMsg(errorMessage(error));
    } finally {
      if (aliveRef.current) setBusy('');
    }
  };

  const canPick = !!activeCartridge && !busy;
  const canConfirmLore =
    !!hasActiveWork(activeCartridge) &&
    !!lorePlan &&
    !!lorePreview &&
    lorePreview.workId === workId &&
    !busy &&
    (lorePlan.mode === 'append' || replaceConsent);
  const canConfirmChat =
    !!hasActiveWork(activeCartridge) &&
    !!chatPreview &&
    chatPreview.workId === workId &&
    !busy;

  return (
    <section
      data-st-history
      aria-label={t('SillyTavern 履歴インポート')}
      style={panelStyle}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
        <h3 style={{ margin: 0, fontSize: 15, lineHeight: 1.4 }}>
          {t('SillyTavern 履歴インポート')}
        </h3>
        <p style={hintStyle}>
          {t('SillyTavern の World Info JSON と過去チャット JSONL を、いま開いている作品へ取り込みます。ファイルはブラウザ内だけで処理し、外部へ送信しません。')}
        </p>
        <p style={hintStyle}>
          {t('SillyTavern のスクリプト・コマンド・拡張機能は実行せず、本文とロアブックの項目だけをデータとして取り込みます。')}
        </p>
        {!activeCartridge ? (
          <p role="status" style={{ ...hintStyle, color: 'var(--fuf-text, #f1eef7)' }}>
            {t('作品を開くと取り込めます。')}
          </p>
        ) : null}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
          gap: 12,
          alignItems: 'start',
        }}
      >
        <div style={cardStyle} data-st-lore-section>
          <div style={labelStyle}>{t('World Info JSON（ロアブック）')}</div>
          <p style={hintStyle}>
            {t('SillyTavern の World Info 単体 JSON に対応します。既存のロアブックは保持し、追加または同意のうえ置き換えます。')}
          </p>
          <input
            ref={worldInputRef}
            type="file"
            accept=".json,application/json,text/json"
            aria-label={t('World Info JSON を選ぶ')}
            data-st-world-input
            style={{ display: 'none' }}
            disabled={!canPick}
            onChange={(event) => void handleWorldFile(event)}
          />
          <div style={rowStyle}>
            <button
              type="button"
              style={buttonStyleFor(buttonStyle, !canPick)}
              data-st-world-pick
              disabled={!canPick}
              onClick={() => worldInputRef.current?.click()}
            >
              {t('World Info JSON を選ぶ')}
            </button>
            <span style={hintStyle}>
              {t('既存のロアブック {0} 件', [existingLoreCount])}
            </span>
          </div>

          {lorePreview && lorePlan ? (
            <div style={previewBoxStyle} data-st-lore-preview>
              <div style={{ ...labelStyle, fontSize: 12 }}>{t('取り込みプレビュー')}</div>
              <div style={{ ...hintStyle, overflowWrap: 'anywhere' }} data-i18n-ignore>
                {lorePreview.fileName}
                {lorePreview.parsed.worldName ? ` / ${lorePreview.parsed.worldName}` : ''}
              </div>
              <div style={{ fontSize: 12 }}>
                {t('既存 {0} 件 / 取り込み {1} 件 / 結果 {2} 件', [
                  lorePlan.existingCount,
                  lorePlan.importedCount,
                  lorePlan.resultCount,
                ])}
              </div>
              {lorePreview.parsed.skipped > 0 ? (
                <div style={{ ...hintStyle, fontSize: 12 }}>
                  {t('スキップ {0} 件', [lorePreview.parsed.skipped])}
                </div>
              ) : null}
              <WarningList warnings={lorePreview.parsed.warnings} />

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ ...labelStyle, fontSize: 12 }}>{t('取り込み方法')}</div>
                <label style={radioLabelStyle}>
                  <input
                    type="radio"
                    name="st-lore-mode"
                    value="append"
                    checked={loreMode === 'append'}
                    onChange={() => {
                      setLoreMode('append');
                      setReplaceConsent(false);
                      resetMessages();
                    }}
                  />
                  <span>{t('既存のロアブックに追加（保持）')}</span>
                </label>
                <label style={radioLabelStyle}>
                  <input
                    type="radio"
                    name="st-lore-mode"
                    value="replace"
                    checked={loreMode === 'replace'}
                    onChange={() => {
                      setLoreMode('replace');
                      setReplaceConsent(false);
                      resetMessages();
                    }}
                  />
                  <span>{t('既存のロアブックを置き換える')}</span>
                </label>
                {loreMode === 'replace' ? (
                  <>
                    <p style={warningStyle}>
                      {t('置き換えると、この作品の既存ロアブック {0} 件は削除されます。元に戻せません。', [
                        lorePlan.existingCount,
                      ])}
                    </p>
                    <label style={radioLabelStyle}>
                      <input
                        type="checkbox"
                        checked={replaceConsent}
                        data-st-lore-consent
                        onChange={(event) => {
                          setReplaceConsent(event.currentTarget.checked);
                          resetMessages();
                        }}
                      />
                      <span>{t('既存のロアブックを置き換えることに同意します')}</span>
                    </label>
                  </>
                ) : null}
              </div>

              {lorePreview.parsed.entries.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {lorePreview.parsed.entries.slice(0, 3).map((entry) => (
                    <div
                      key={entry.id}
                      data-i18n-ignore
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        border: '1px solid var(--fuf-border, #4a4556)',
                        background: 'var(--fuf-surface, #1f1d24)',
                        fontSize: 12,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      <div style={{ fontWeight: 700 }}>{entry.name}</div>
                      <div style={{ ...hintStyle, fontSize: 11 }}>
                        {entry.keys.length
                          ? `${t('キーワード：{0}', [entry.keys.join(', ')])}`
                          : t('キーワードなし')}
                        {' · '}
                        {entry.enabled ? t('有効な項目') : t('無効な項目')}
                        {' · '}
                        {entry.constant ? t('常時発動') : t('キーワード')}
                      </div>
                      <div style={{ ...hintStyle, fontSize: 11 }}>{snippet(entry.content)}</div>
                    </div>
                  ))}
                  {lorePreview.parsed.entries.length > 3 ? (
                    <div style={{ ...hintStyle, fontSize: 11 }}>
                      {t('ほか {0} 件', [lorePreview.parsed.entries.length - 3])}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div style={rowStyle}>
                <button
                  type="button"
                  style={buttonStyleFor(
                    loreMode === 'replace' ? dangerButtonStyle : primaryButtonStyle,
                    !canConfirmLore,
                  )}
                  data-st-lore-confirm
                  disabled={!canConfirmLore}
                  onClick={() => void handleConfirmLore()}
                >
                  {loreMode === 'replace'
                    ? t('ロアブックを置き換える')
                    : t('ロアブックに追加')}
                </button>
                <button
                  type="button"
                  style={buttonStyleFor(buttonStyle, busy === 'lore')}
                  data-st-lore-clear
                  disabled={busy === 'lore'}
                  onClick={() => {
                    setLorePreview(null);
                    setLoreMode('append');
                    setReplaceConsent(false);
                    resetMessages();
                  }}
                >
                  {t('プレビューを消去')}
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div style={cardStyle} data-st-chat-section>
          <div style={labelStyle}>{t('過去チャット JSONL')}</div>
          <p style={hintStyle}>
            {t('SillyTavern のチャット履歴 JSONL を、既存の発言を変更せず別の新しいチャットとして追加します。')}
          </p>
          <input
            ref={chatInputRef}
            type="file"
            accept=".jsonl,.json,application/x-ndjson,text/plain"
            aria-label={t('過去チャット JSONL を選ぶ')}
            data-st-chat-input
            style={{ display: 'none' }}
            disabled={!canPick}
            onChange={(event) => void handleChatFile(event)}
          />
          <div style={rowStyle}>
            <button
              type="button"
              style={buttonStyleFor(buttonStyle, !canPick)}
              data-st-chat-pick
              disabled={!canPick}
              onClick={() => chatInputRef.current?.click()}
            >
              {t('過去チャット JSONL を選ぶ')}
            </button>
            <span style={hintStyle}>
              {t('既存のチャット {0} 件', [sessions.length])}
            </span>
          </div>

          {chatPreview ? (
            <div style={previewBoxStyle} data-st-chat-preview>
              <div style={{ ...labelStyle, fontSize: 12 }}>{t('取り込みプレビュー')}</div>
              <div style={{ ...hintStyle, overflowWrap: 'anywhere' }} data-i18n-ignore>
                {chatPreview.fileName}
              </div>
              <div style={{ fontSize: 12 }}>
                {t('メッセージ {0} 件（ユーザー {1} / キャラ {2}）', [
                  chatPreview.parsed.messages.length,
                  chatPreview.parsed.messages.filter((message) => message.role === 'user').length,
                  chatPreview.parsed.messages.filter((message) => message.role === 'char').length,
                ])}
              </div>
              {chatPreview.parsed.skipped > 0 ? (
                <div style={{ ...hintStyle, fontSize: 12 }}>
                  {t('スキップ {0} 件', [chatPreview.parsed.skipped])}
                </div>
              ) : null}
              <WarningList warnings={chatPreview.parsed.warnings} />
              <p style={hintStyle}>
                {t('既存のチャット {0} 件は変更しません。', [sessions.length])}
              </p>
              {chatPreview.parsed.messages.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {chatPreview.parsed.messages.slice(0, 3).map((message, index) => (
                    <div
                      key={index}
                      data-i18n-ignore
                      style={{
                        padding: '6px 8px',
                        borderRadius: 6,
                        border: '1px solid var(--fuf-border, #4a4556)',
                        background: 'var(--fuf-surface, #1f1d24)',
                        fontSize: 12,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      <div style={{ ...hintStyle, fontSize: 11 }}>
                        {message.role === 'user' ? t('ユーザー発言') : t('キャラ発言')}
                      </div>
                      <div>{snippet(message.data)}</div>
                    </div>
                  ))}
                  {chatPreview.parsed.messages.length > 3 ? (
                    <div style={{ ...hintStyle, fontSize: 11 }}>
                      {t('ほか {0} 件', [chatPreview.parsed.messages.length - 3])}
                    </div>
                  ) : null}
                </div>
              ) : null}
              <div style={rowStyle}>
                <button
                  type="button"
                  style={buttonStyleFor(primaryButtonStyle, !canConfirmChat)}
                  data-st-chat-confirm
                  disabled={!canConfirmChat}
                  onClick={() => void handleConfirmChat()}
                >
                  {t('新しいチャットとして取り込む')}
                </button>
                <button
                  type="button"
                  style={buttonStyleFor(buttonStyle, busy === 'chat')}
                  data-st-chat-clear
                  disabled={busy === 'chat'}
                  onClick={() => {
                    setChatPreview(null);
                    resetMessages();
                  }}
                >
                  {t('プレビューを消去')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
        {errorMsg ? (
          <p role="alert" data-st-error style={errorStyle}>
            {errorMsg}
          </p>
        ) : null}
        {statusMsg ? (
          <p role="status" data-st-status style={successStyle}>
            {statusMsg}
          </p>
        ) : null}
        {busy ? (
          <p role="status" style={hintStyle}>
            {t('取り込み処理中…')}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function hasActiveWork(cartridge: unknown): boolean {
  return !!cartridge;
}

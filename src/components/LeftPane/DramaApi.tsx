/**
 * Drama API: explicitly confirmed, single-prompt LLM request panel.
 *
 * Security / privacy boundaries:
 * - Uses the saved LLM preset (llmConfig) and the saved endpoint/model only.
 * - Sends ONLY the prompt text prop, with no chat history or preset prompts.
 * - Never performs network I/O on mount or render; every send needs a click
 *   followed by an explicit confirmation click.
 * - API keys are read from secretVault only at send time and are never put in
 *   state, rendered, logged, or written to storage.
 * - Aborts in-flight requests on abort click, prompt prop change, and unmount;
 *   responses/errors from superseded or changed-prompt requests are ignored.
 * - Shared request logic is exported for other single-prompt panels (for
 *   example TranslationApi) so every panel keeps the same security invariants.
 */
import { useEffect, useRef, useState } from 'react';
import { settingsKept, settingsWaiting } from '../../core/browserLocalStorage';
import { currentLlmConfig, type LlmPreset } from '../../core/llmConfig';
import { sendChatCompletion } from '../../core/llmClient';
import {
  getSecret,
  hasEncryptedVault,
  isVaultUnlocked,
  normalizeOrigin,
} from '../../core/secretVault';
import { t, useLanguage } from '../../i18n/runtime';
import './dramaAssistant.css';

type PendingSend = {
  prompt: string;
  preset: LlmPreset;
  endpoint: string;
  model: string;
};

type Notice = {
  kind: 'done' | 'aborted' | 'error';
  text: string;
};

export type PromptApiTexts = {
  legend: string;
  hint: string;
  endpointLabel: string;
  modelLabel: string;
  notSetOrInvalidUrl: string;
  modelNotSet: string;
  costWarning: string;
  noPreset: string;
  invalidEndpoint: string;
  missingModel: string;
  vaultLocked: string;
  confirmGroupLabel: string;
  confirmQuestion: string;
  confirmCostWarning: string;
  confirmSend: string;
  cancelSend: string;
  sending: string;
  abort: string;
  sendButton: string;
  promptChangedConfirmInvalid: string;
  promptChangedWhileSending: string;
  emptyResponse: string;
  replyReceived: string;
  aborted: string;
  failure: string;
  truncated: string;
};

export type PromptApiOptions = {
  prompt: string;
  onReply: (reply: string) => void;
  disabled: boolean;
  texts: PromptApiTexts;
  /** DOM attribute/class scope, e.g. `drama` or `translation`. */
  scope: string;
};

/** Returns the saved active preset without exposing or mutating any secret. */
export function loadActivePreset(): LlmPreset | null {
  const config = currentLlmConfig();
  if (!config.presets.length) return null;
  return config.presets.find((p) => p.id === config.activePresetId) ?? config.presets[0] ?? null;
}

/**
 * Builds a display-only endpoint for the saved base URL. Credentials, query
 * strings, and fragments are stripped so tokens embedded in a URL are never
 * shown in the UI. Invalid or non-http(s) URLs return an empty string.
 */
export function safeEndpointForDisplay(baseUrl: string): string {
  const trimmed = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  if (!trimmed) return '';
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
  if (url.username || url.password) return '';
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  const cleanPath = url.pathname.replace(/\/+$/, '');
  url.pathname = /\/chat\/completions$/i.test(cleanPath)
    ? cleanPath
    : `${cleanPath}/chat/completions`;
  return url.toString();
}

/** Redacts likely secrets from error text before it can be displayed. */
export function sanitizeApiError(error: unknown, apiKey = '', fallback = t('LLM への送信に失敗しました。')): string {
  let message = error instanceof Error && error.message
    ? error.message
    : typeof error === 'string'
      ? error
      : '';
  message = message
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-[REDACTED]')
    .replace(/([?&](?:api[_-]?key|key|token)=)[^&\s]+/gi, '$1[REDACTED]');
  const secret = apiKey.trim();
  if (secret) message = message.split(secret).join('[REDACTED]');
  message = message.replace(/\s+/g, ' ').trim().slice(0, 200);
  return message || fallback;
}

function apiAttr(scope: string, name?: string, value: string | boolean = true): Record<string, string | boolean> {
  return { [`data-${scope}-api${name ? `-${name}` : ''}`]: value };
}

/**
 * Shared confirmed-send panel used by DramaApi and TranslationApi.
 * Callers supply all user-facing strings so each panel stays domain-specific.
 */
export function usePromptApi({ prompt, onReply, disabled, texts, scope }: PromptApiOptions) {
  useLanguage();
  const [preset, setPreset] = useState<LlmPreset | null>(() => loadActivePreset());
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const promptRef = useRef(prompt);
  promptRef.current = prompt;
  const onReplyRef = useRef(onReply);
  onReplyRef.current = onReply;
  const previousPromptRef = useRef(prompt);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const deferred = useRef<symbol | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;

  // A click owns only its own prompt/confirmation. A deferred click cannot
  // survive cancellation, panel removal, or turn into two requests.
  function afterSettings(again: () => void) {
    if (deferred.current) return;
    const owner = Symbol();
    deferred.current = owner;
    void settingsKept().then(() => {
      if (!mounted.current || deferred.current !== owner) return;
      deferred.current = null;
      again();
    });
  }

  // Prompt changes abort any in-flight request and invalidate stale replies.
  useEffect(() => {
    if (previousPromptRef.current === prompt) return;
    previousPromptRef.current = prompt;
    deferred.current = null;
    const wasSending = abortRef.current !== null;
    requestSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setPending(null);
    setSending(false);
    setNotice(
      wasSending
        ? { kind: 'aborted', text: texts.promptChangedWhileSending }
        : null,
    );
  }, [prompt]);

  // Unmount always aborts and invalidates pending completions.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      deferred.current = null;
      requestSeqRef.current += 1;
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, []);

  // Set in the window for it, while this one is open.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const read = () => {
      const now = loadActivePreset();
      setPreset(now);
      // Nothing goes to a connection that has been changed since it was shown.
      setPending((asked) => (asked && JSON.stringify(asked.preset) !== JSON.stringify(now) ? null : asked));
    };
    window.addEventListener('byobu-llm-config', read);
    return () => window.removeEventListener('byobu-llm-config', read);
  }, []);

  const latest = useRef({ prepare: () => {}, confirm: () => {} });
  latest.current = { prepare: handlePrepare, confirm: handleConfirm };

  const endpoint = preset ? safeEndpointForDisplay(preset.baseUrl) : '';
  const model = preset ? preset.model.trim() : '';
  const presetReady = !!preset && !!endpoint && !!model;
  const canPrepare = !disabled && !sending && !pending && !!prompt.trim() && presetReady;

  function handlePrepare() {
    if (!mounted.current || disabled || sending || abortRef.current || pendingRef.current) return;
    const input = promptRef.current;
    if (!input.trim()) return;
    if (settingsWaiting()) { afterSettings(() => { if (promptRef.current === input && !pendingRef.current) latest.current.prepare(); }); return; }
    const fresh = loadActivePreset();
    setPreset(fresh);
    setNotice(null);
    setPending(null);
    if (!fresh) {
      setNotice({ kind: 'error', text: texts.noPreset });
      return;
    }
    const safeEndpoint = safeEndpointForDisplay(fresh.baseUrl);
    const freshModel = fresh.model.trim();
    if (!safeEndpoint) {
      setNotice({ kind: 'error', text: texts.invalidEndpoint });
      return;
    }
    if (!freshModel) {
      setNotice({ kind: 'error', text: texts.missingModel });
      return;
    }
    if (hasEncryptedVault() && !isVaultUnlocked()) {
      setNotice({ kind: 'error', text: texts.vaultLocked });
      return;
    }
    setPending({ prompt: input, preset: fresh, endpoint: safeEndpoint, model: freshModel });
  }

  function handleCancel() {
    if (sending) return;
    deferred.current = null;
    pendingRef.current = null;
    setPending(null);
    setNotice(null);
  }

  function handleConfirm() {
    if (!mounted.current || disabled || sending || abortRef.current) return;
    const target = pendingRef.current;
    if (!target) return;
    if (settingsWaiting()) {
      afterSettings(() => { if (pendingRef.current === target && promptRef.current === target.prompt) latest.current.confirm(); });
      return;
    }
    // The event that clears the rendered confirmation may not yet have painted.
    if (JSON.stringify(loadActivePreset()) !== JSON.stringify(target.preset)) {
      pendingRef.current = null;
      setPending(null);
      return;
    }
    if (promptRef.current !== target.prompt) {
      setPending(null);
      setNotice({ kind: 'error', text: texts.promptChangedConfirmInvalid });
      return;
    }
    if (hasEncryptedVault() && !isVaultUnlocked()) {
      setPending(null);
      setNotice({ kind: 'error', text: texts.vaultLocked });
      return;
    }

    pendingRef.current = null;
    const seq = ++requestSeqRef.current;
    const ac = new AbortController();
    abortRef.current = ac;
    const sentPrompt = target.prompt;
    const sentPreset = target.preset;
    const apiKey = getSecret(sentPreset.id, normalizeOrigin(sentPreset.baseUrl)) ?? '';

    setPending(null);
    setSending(true);
    setNotice(null);

    void sendChatCompletion({
      preset: sentPreset,
      apiKey,
      messages: [{ role: 'user', content: sentPrompt }],
      signal: ac.signal,
    })
      .then((result) => {
        if (ac.signal.aborted || seq !== requestSeqRef.current || promptRef.current !== sentPrompt) return;
        const finishReason = result?.finishReason ?? (result as { finish_reason?: unknown } | null)?.finish_reason;
        if (result?.truncated === true || finishReason === 'length') {
          setNotice({ kind: 'error', text: texts.truncated });
          return;
        }
        const reply = typeof result?.text === 'string' ? result.text : '';
        if (!reply.trim()) {
          setNotice({ kind: 'error', text: texts.emptyResponse });
          return;
        }
        onReplyRef.current(reply);
        setNotice({ kind: 'done', text: texts.replyReceived });
      })
      .catch((error: unknown) => {
        if (ac.signal.aborted || seq !== requestSeqRef.current || promptRef.current !== sentPrompt) return;
        if (error instanceof Error && error.name === 'AbortError') {
          setNotice({ kind: 'aborted', text: texts.aborted });
          return;
        }
        setNotice({ kind: 'error', text: sanitizeApiError(error, apiKey, texts.failure) });
      })
      .finally(() => {
        if (abortRef.current === ac) abortRef.current = null;
        if (seq === requestSeqRef.current) setSending(false);
      });
  }

  function handleAbort() {
    if (!abortRef.current) return;
    requestSeqRef.current += 1;
    const ac = abortRef.current;
    abortRef.current = null;
    ac.abort();
    setPending(null);
    setSending(false);
    setNotice({ kind: 'aborted', text: texts.aborted });
  }

  return (
    <section className={`${scope}-assist ${scope}-api`} {...apiAttr(scope)} aria-busy={sending}>
      <fieldset>
        <legend>{texts.legend}</legend>
        <small>{texts.hint}</small>
        <dl className={`${scope}-api-meta`}>
          <div>
            <dt>{texts.endpointLabel}</dt>
            <dd {...apiAttr(scope, 'endpoint')} data-i18n-ignore>
              {endpoint || texts.notSetOrInvalidUrl}
            </dd>
          </div>
          <div>
            <dt>{texts.modelLabel}</dt>
            <dd {...apiAttr(scope, 'model')} data-i18n-ignore>
              {model || texts.modelNotSet}
            </dd>
          </div>
        </dl>
        <p role="note" {...apiAttr(scope, 'cost-warning')}>
          {texts.costWarning}
        </p>
        {!preset && (
          <p role="alert" {...apiAttr(scope, 'no-preset')}>
            {texts.noPreset}
          </p>
        )}
        {preset && !endpoint && (
          <p role="alert" {...apiAttr(scope, 'invalid-endpoint')}>
            {texts.invalidEndpoint}
          </p>
        )}
        {preset && endpoint && !model && (
          <p role="alert" {...apiAttr(scope, 'missing-model')}>
            {texts.missingModel}
          </p>
        )}
        {pending ? (
          <div role="group" aria-label={texts.confirmGroupLabel} {...apiAttr(scope, 'confirm')}>
            <p><strong>{texts.confirmQuestion}</strong></p>
            <dl className={`${scope}-api-meta`}>
              <div>
                <dt>{texts.endpointLabel}</dt>
                <dd {...apiAttr(scope, 'confirm-endpoint')} data-i18n-ignore>{pending.endpoint}</dd>
              </div>
              <div>
                <dt>{texts.modelLabel}</dt>
                <dd {...apiAttr(scope, 'confirm-model')} data-i18n-ignore>{pending.model}</dd>
              </div>
            </dl>
            <p {...apiAttr(scope, 'confirm-warning')}>
              {texts.confirmCostWarning}
            </p>
            <div className={`${scope}-api-actions`}>
              <button
                type="button"
                className="primary"
                {...apiAttr(scope, 'confirm-send')}
                disabled={disabled}
                onClick={handleConfirm}
              >
                {texts.confirmSend}
              </button>
              <button type="button" {...apiAttr(scope, 'cancel')} onClick={handleCancel}>
                {texts.cancelSend}
              </button>
            </div>
          </div>
        ) : sending ? (
          <div className={`${scope}-api-actions`} {...apiAttr(scope, 'sending')}>
            <span role="status">{texts.sending}</span>
            <button type="button" {...apiAttr(scope, 'abort')} onClick={handleAbort}>
              {texts.abort}
            </button>
          </div>
        ) : (
          <button
            type="button"
            {...apiAttr(scope, 'send')}
            disabled={!canPrepare}
            onClick={handlePrepare}
          >
            {texts.sendButton}
          </button>
        )}
        {notice && (
          <div
            role={notice.kind === 'error' ? 'alert' : 'status'}
            {...apiAttr(scope, 'notice', notice.kind)}
          >
            {notice.text}
          </div>
        )}
      </fieldset>
    </section>
  );
}

function dramaApiTexts(): PromptApiTexts {
  return {
    legend: t('LLM へ送信'),
    hint: t('保存済みの LLM プリセットと、入力中のプロンプト本文だけを使います。'),
    endpointLabel: t('接続先'),
    modelLabel: t('LLM モデル'),
    notSetOrInvalidUrl: t('未設定または不正な URL'),
    modelNotSet: t('LLM 未設定'),
    costWarning: t('送信すると、入力中のプロンプト本文だけが上記の接続先へ送信されます（会話履歴や追加のプロンプトは送信しません）。内容は外部の API 事業者に渡り、モデルに応じて従量課金などの利用料金が発生する場合があります。機密情報や個人情報は入力しないでください。'),
    noPreset: t('保存済みの LLM プリセットがありません。LLM 設定から保存してください。'),
    invalidEndpoint: t('接続先 URL が不正です。LLM 設定を確認してください。'),
    missingModel: t('モデル名が未設定です。LLM 設定を確認してください。'),
    vaultLocked: t('LLM 設定の API キー保管庫がロックされています。解除してから送信してください。'),
    confirmGroupLabel: t('送信の確認'),
    confirmQuestion: t('この内容で送信しますか？'),
    confirmCostWarning: t('送信すると API 利用料金が発生する場合があります。'),
    confirmSend: t('確認して送信'),
    cancelSend: t('送信をキャンセル'),
    sending: t('送信中…'),
    abort: t('送信を中止'),
    sendButton: t('LLM に送信…'),
    promptChangedConfirmInvalid: t('プロンプトが変更されたため確認を無効にしました。'),
    promptChangedWhileSending: t('プロンプトが変更されたため送信を中止しました。'),
    emptyResponse: t('LLM から空の応答が返りました。'),
    replyReceived: t('返信を受け取りました。'),
    aborted: t('送信を中止しました。'),
    failure: t('LLM への送信に失敗しました。'),
    truncated: t('ドラマの応答が出力上限に達したため途中で切れました。対象を分割するか、LLM 設定で最大トークン数を増やして再試行してください。'),
  };
}

export function DramaApi({prompt,onReply,disabled}:{prompt:string;onReply:(reply:string)=>void;disabled:boolean}) {
  return usePromptApi({ prompt, onReply, disabled, texts: dramaApiTexts(), scope: 'drama' });
}

export default DramaApi;

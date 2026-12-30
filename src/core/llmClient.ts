/**
 * OpenAI-compatible LLM Chat Client for Byobu Editor (Phase 3.0).
 *
 * Supports Ollama Cloud, local Ollama, LM Studio, OpenRouter, OpenAI, and
 * any OpenAI-compatible `/chat/completions` endpoint with SSE streaming,
 * non-streaming JSON fallback, AbortController cancellation, and LNA hints.
 */

import { isStandardOllamaCloud, type ChatApiMessage, type ChatImageMessage, type LlmPreset } from './llmConfig.ts';
import { inferTargetAddressSpace, isLocalOrPrivateUrl } from './lnaPermission.ts';
import { reach, unanswered } from './reach.ts';

export type ChatCompletionResult = {
  text: string;
  /** The same with the blanks around it, which tell how a continuation goes on. */
  raw: string;
  elapsedMs: number;
  truncated: boolean;
  finishReason?: string | null;
  /** SSE body ended without a finish reason or [DONE]. Some adapters omit these even on success. */
  streamEndUnconfirmed?: true;
};

function parseValidatedEndpointUrl(baseUrl: string): URL {
  const trimmed = baseUrl.trim();
  if (!trimmed) throw new Error('接続先URLを入力してください。');
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error('接続先URLの形式が正しくありません。');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('接続先URLは http:// または https:// で指定してください。');
  }
  if (url.username || url.password) {
    throw new Error('接続先URLに認証情報（ユーザー名・パスワード）を含めることはできません。');
  }
  url.hash = '';
  return url;
}

export function normalizeChatEndpoint(baseUrl: string): string {
  const url = parseValidatedEndpointUrl(baseUrl);
  const cleanPath = url.pathname.replace(/\/+$/, '');
  url.pathname = /\/chat\/completions$/i.test(cleanPath)
    ? cleanPath
    : `${cleanPath}/chat/completions`;
  return url.toString();
}

export function normalizeModelsEndpoint(baseUrl: string): string {
  const url = parseValidatedEndpointUrl(baseUrl);
  const cleanPath = url.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(cleanPath)) {
    url.pathname = cleanPath.replace(/\/chat\/completions$/i, '/models');
  } else if (/\/models$/i.test(cleanPath)) {
    url.pathname = cleanPath;
  } else {
    url.pathname = `${cleanPath}/models`;
  }
  return url.toString();
}

function assertSafeApiKeyTransport(endpointUrl: string, apiKey: string): void {
  if (!apiKey.trim()) return;
  const u = new URL(endpointUrl);
  if (u.protocol === 'http:' && !isLocalOrPrivateUrl(u.toString())) {
    throw new Error('ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS の URL を指定してください。');
  }
}

/** Address and model as they will be used; throws what the author has to correct. */
export function checkedChatEndpoint(preset: Pick<LlmPreset, 'baseUrl' | 'model'>, apiKey: string): string {
  const url = normalizeChatEndpoint(preset.baseUrl);
  assertSafeApiKeyTransport(url, apiKey);
  if (!preset.model.trim()) throw Error('モデル名を入力してください。');
  return url;
}

function redactSecrets(text: string, apiKey = ''): string {
  let out = text
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-[REDACTED]');
  const trimmedKey = apiKey.trim();
  if (trimmedKey.length >= 6) {
    out = out.split(trimmedKey).join('[REDACTED]');
  }
  return out;
}

function extractSafeErrorMessage(bodyText: string, apiKey = ''): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed);
    const msg =
      typeof parsed?.error?.message === 'string'
        ? parsed.error.message
        : typeof parsed?.error === 'string'
          ? parsed.error
          : typeof parsed?.message === 'string'
            ? parsed.message
            : '';
    if (!msg) return '';
    return redactSecrets(msg, apiKey).replace(/\s+/g, ' ').trim().slice(0, 120);
  } catch {
    return '';
  }
}

function formatHttpError(status: number, bodyText: string, apiKey = '', ollamaCloud = false): string {
  if (status === 401 || status === 403) {
    // The Ollama on this PC signs in by itself; there is no key to check.
    if (ollamaCloud) return `Ollamaのクラウドを使えませんでした（HTTP ${status}）：PCのOllamaでサインインしているか、契約で使えるモデルかを確認してください。`;
    return `認証エラー（HTTP ${status}）：APIキーを確認してください。`;
  }
  if (status === 404) {
    return `接続先またはモデルが見つかりません（HTTP 404）：URLとモデル名を確認してください。`;
  }
  if (status === 429) {
    return `リクエスト上限に達しました（HTTP 429）：少し待ってから再試行してください。`;
  }
  const safeDetail = extractSafeErrorMessage(bodyText, apiKey);
  return `LLM応答エラー（HTTP ${status}）${safeDetail ? `：${safeDetail}` : ''}`;
}

function formatNetworkError(err: unknown, url: string): Error {
  if (err instanceof Error && err.name === 'AbortError') {
    return Error('生成を中止しました。');
  }
  if (err instanceof Error && err.cause && unanswered(err.cause)) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (/Failed to fetch|NetworkError|Load failed|CORS/i.test(msg)) {
    const isLocal = isLocalOrPrivateUrl(url);
    return Error(
      isLocal
        ? 'ローカルLLMサーバーに接続できませんでした。起動状態とURLを確認してください。'
        : 'APIサーバーに接続できませんでした。通信状況、またはブラウザのCORS制限（必要に応じてローカル中継プロキシ）を確認してください。',
    );
  }
  return err instanceof Error ? err : Error(msg);
}

/**
 * Parse a single OpenAI SSE `data:` JSON line and extract delta content.
 */
export function extractSseDelta(
  line: string,
  apiKey = '',
): { content?: string; done?: boolean; error?: string; finishReason?: string; truncated?: boolean } {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return {};
  const payload = trimmed.slice(5).trim();
  if (!payload) return {};
  if (payload === '[DONE]') return { done: true };
  try {
    const obj = JSON.parse(payload);
    if (obj?.error) {
      const errMsg =
        typeof obj.error === 'string'
          ? obj.error
          : typeof obj.error?.message === 'string'
            ? obj.error.message
            : 'ストリーム応答でエラーが発生しました。';
      return { error: redactSecrets(errMsg, apiKey).replace(/\s+/g, ' ').trim().slice(0, 120) };
    }
    const choice = obj?.choices?.[0];
    const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : undefined;
    const result: { content?: string; finishReason?: string; truncated?: boolean } = {};
    const delta = choice?.delta?.content;
    if (typeof delta === 'string') result.content = delta;
    else {
      const msg = choice?.message?.content;
      if (typeof msg === 'string') result.content = msg;
    }
    if (finishReason) {
      result.finishReason = finishReason;
      if (finishReason === 'length') result.truncated = true;
    }
    return result;
  } catch {
    // ignore partial or keepalive chunks
  }
  return {};
}

export async function sendChatCompletion(args: {
  preset: LlmPreset;
  apiKey: string;
  messages: ReadonlyArray<ChatApiMessage | ChatImageMessage>;
  signal?: AbortSignal;
  onToken?: (accumulated: string, delta: string) => void;
  fetchImpl?: typeof fetch;
}): Promise<ChatCompletionResult> {
  const { preset, apiKey, messages, signal, onToken, fetchImpl = fetch } = args;
  const url = checkedChatEndpoint(preset, apiKey);
  if (!messages.length) throw Error('送信するメッセージがありません。');

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }

  const body = JSON.stringify({
    model: preset.model.trim(),
    messages,
    temperature: preset.temperature,
    max_tokens: preset.maxTokens,
    stream: preset.stream !== false,
  });

  const targetAddressSpace = inferTargetAddressSpace(url);
  const init: RequestInit & { targetAddressSpace?: string } = {
    method: 'POST',
    headers,
    body,
    signal,
    credentials: 'omit',
  };
  if (targetAddressSpace) init.targetAddressSpace = targetAddressSpace;

  const startedAt = Date.now();
  let res: Response;
  try {
    res = await reach(url, init, { fetchImpl });
  } catch (e) {
    throw formatNetworkError(e, url);
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw Error(formatHttpError(res.status, errText, apiKey, isStandardOllamaCloud(preset)));
  }

  const contentType = res.headers?.get?.('content-type') || '';
  if (preset.stream !== false && res.body && !contentType.toLowerCase().includes('application/json')) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let acc = '';
    let doneStreaming = false;
    let truncated = false;
    let finishReason: string | null = null;
    try {
      while (!doneStreaming) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const parsed = extractSseDelta(line, apiKey);
          if (parsed.error) {
            reader.cancel().catch(() => {});
            throw new Error(`LLMストリームエラー：${parsed.error}`);
          }
          if (parsed.content) {
            acc += parsed.content;
            onToken?.(acc, parsed.content);
          }
          if (parsed.finishReason) {
            finishReason = parsed.finishReason;
            if (parsed.finishReason === 'length' || parsed.truncated) truncated = true;
            doneStreaming = true;
            reader.cancel().catch(() => {});
            break;
          }
          if (parsed.done) {
            doneStreaming = true;
            reader.cancel().catch(() => {});
            break;
          }
        }
        if (doneStreaming) break;
      }
      if (!doneStreaming && buffer.trim()) {
        const parsed = extractSseDelta(buffer, apiKey);
        if (parsed.done || parsed.finishReason) doneStreaming = true;
        if (parsed.error) {
          throw new Error(`LLMストリームエラー：${parsed.error}`);
        }
        if (parsed.content) {
          acc += parsed.content;
          onToken?.(acc, parsed.content);
        }
        if (parsed.finishReason) {
          finishReason = parsed.finishReason;
          if (parsed.finishReason === 'length' || parsed.truncated) truncated = true;
        }
      }
      if (!acc.trim() && !contentType.toLowerCase().includes('text/event-stream')) {
        throw Error('LLM API のストリーム応答形式ではありません（URLをご確認ください）。');
      }
    } catch (e) {
      throw formatNetworkError(e, url);
    }
    return { text: acc.trim(), raw: acc, elapsedMs: Date.now() - startedAt, truncated, finishReason, ...(!doneStreaming ? { streamEndUnconfirmed: true as const } : {}) };
  }

  // Non-streaming JSON response
  const data = await res.json().catch(() => null);
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  if (typeof content !== 'string') {
    throw Error('LLMからテキスト応答を取得できませんでした。');
  }
  const finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : null;
  const trimmed = content.trim();
  onToken?.(trimmed, trimmed);
  return {
    text: trimmed,
    raw: content,
    elapsedMs: Date.now() - startedAt,
    truncated: finishReason === 'length',
    finishReason,
  };
}

/**
 * Lightweight user-triggered connection test against `/models` (or fallback).
 */
export async function testLlmConnection(args: {
  baseUrl: string;
  model?: string;
  apiKey: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; models: string[]; message: string }> {
  const { baseUrl, apiKey, signal, fetchImpl = fetch } = args;
  const url = normalizeModelsEndpoint(baseUrl);
  assertSafeApiKeyTransport(url, apiKey);
  const headers: Record<string, string> = {};
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  const targetAddressSpace = inferTargetAddressSpace(url);
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const onExternalAbort = () => ac?.abort();
  if (signal && ac) {
    if (signal.aborted) ac.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = ac
    ? setTimeout(() => {
        timedOut = true;
        ac.abort();
      }, 8000)
    : null;
  try {
    const init: RequestInit & { targetAddressSpace?: string } = {
      method: 'GET',
      headers,
      signal: ac?.signal,
      credentials: 'omit',
    };
    if (targetAddressSpace) init.targetAddressSpace = targetAddressSpace;
    const res = await reach(url, init, { fetchImpl });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, models: [], message: formatHttpError(res.status, txt, apiKey, isStandardOllamaCloud({ baseUrl, model: args.model ?? '' })) };
    }
    const json = await res.json().catch(() => null);
    if (!json || typeof json !== 'object' || (!Array.isArray(json.data) && !Array.isArray(json.models))) {
      return { ok: false, models: [], message: 'モデル一覧APIの応答形式ではありません（URLをご確認ください）。' };
    }
    const list: string[] = [];
    const arr = Array.isArray(json.data) ? json.data : json.models;
    for (const item of arr) {
      const id = typeof item === 'string' ? item : typeof item?.id === 'string' ? item.id : typeof item?.name === 'string' ? item.name : '';
      if (id) list.push(id);
    }
    return {
      ok: true,
      models: [...new Set(list)].sort(),
      message: list.length ? `接続成功（モデル ${list.length} 件取得）` : '接続に成功しました。',
    };
  } catch (e) {
    if (timedOut) {
      return { ok: false, models: [], message: '接続テストがタイムアウトしました（8秒）。URLとサーバーの稼働状態を確認してください。' };
    }
    return { ok: false, models: [], message: formatNetworkError(e, url).message };
  } finally {
    if (timer) clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

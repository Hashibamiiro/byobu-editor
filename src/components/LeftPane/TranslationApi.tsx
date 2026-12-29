/**
 * Translation API: explicitly confirmed, single-prompt LLM translation panel.
 *
 * Reuses the shared confirmed-send workflow from DramaApi so the same security
 * and privacy guarantees apply:
 * - Uses only the saved LLM preset and sends only the text prop.
 * - No network I/O on render; every send needs a click plus confirmation.
 * - The API key is read from secretVault only at send time and never rendered.
 * - In-flight requests abort on abort click, text change, and unmount.
 * - finish_reason=length is reported with a translation-specific message.
 */
import { t } from '../../i18n/runtime';
import { usePromptApi, type PromptApiTexts } from './DramaApi';

function translationApiTexts(): PromptApiTexts {
  return {
    legend: t('LLM で翻訳'),
    hint: t('保存済みの LLM プリセットと、翻訳するテキストだけを使います。'),
    endpointLabel: t('翻訳の接続先'),
    modelLabel: t('翻訳に使うモデル'),
    notSetOrInvalidUrl: t('翻訳の接続先が未設定または不正です'),
    modelNotSet: t('翻訳に使うモデルが未設定です'),
    costWarning: t('翻訳を送信すると、翻訳するテキストだけが上記の接続先へ送信されます（会話履歴や追加のプロンプトは送信しません）。内容は外部の API 事業者に渡り、モデルに応じて従量課金などの利用料金が発生する場合があります。機密情報や個人情報は入力しないでください。'),
    noPreset: t('翻訳に使う LLM プリセットがありません。LLM 設定から保存してください。'),
    invalidEndpoint: t('翻訳の接続先 URL が不正です。LLM 設定を確認してください。'),
    missingModel: t('翻訳に使うモデル名が未設定です。LLM 設定を確認してください。'),
    vaultLocked: t('LLM 設定の API キー保管庫がロックされています。解除してから翻訳を送信してください。'),
    confirmGroupLabel: t('翻訳送信の確認'),
    confirmQuestion: t('この内容で翻訳を送信しますか？'),
    confirmCostWarning: t('翻訳を送信すると API 利用料金が発生する場合があります。'),
    confirmSend: t('確認して翻訳を送信'),
    cancelSend: t('翻訳の送信をキャンセル'),
    sending: t('翻訳を送信中…'),
    abort: t('翻訳の送信を中止'),
    sendButton: t('LLM に翻訳を依頼…'),
    promptChangedConfirmInvalid: t('テキストが変更されたため確認を無効にしました。'),
    promptChangedWhileSending: t('テキストが変更されたため翻訳を中止しました。'),
    emptyResponse: t('LLM から空の翻訳応答が返りました。'),
    replyReceived: t('翻訳を受け取りました。'),
    aborted: t('翻訳の送信を中止しました。'),
    failure: t('LLM への翻訳依頼に失敗しました。'),
    truncated: t('翻訳の応答が出力上限に達したため途中で切れました。翻訳するテキストを分割するか、LLM 設定で最大トークン数を増やして再試行してください。'),
  };
}

export function TranslationApi({prompt,onReply,disabled}:{prompt:string;onReply:(reply:string)=>void;disabled:boolean}) {
  return usePromptApi({ prompt, onReply, disabled, texts: translationApiTexts(), scope: 'translation' });
}

export default TranslationApi;

import React, { useEffect, useRef, useState } from 'react';
import { useTtsPermission } from '../hooks/useTtsPermission';
import { ttsClient } from '../core/ttsClient';
import {
  TTS_MODEL_SUGGESTIONS,
  TTS_PROVIDER_LABELS,
  TTS_PROVIDER_LIMITATIONS,
  TTS_PROVIDER_ORDER,
  TTS_PROVIDER_STORAGE_KEY,
  TTS_VOICE_SUGGESTIONS,
  getTtsCapabilities,
  loadTtsProvidersConfigForPrefs,
  mergeTtsProviders,
  runtimePatchFromTtsConfig,
  saveTtsProvidersConfig,
  ttsKeyPolicy,
  validateTtsEndpointUrl,
  type TtsProviderId,
  type TtsProviderSettings,
  type TtsProvidersConfig,
} from '../core/ttsProviders';
import { t, useLanguage } from '../i18n/runtime';
import { deleteTtsSessionKey, getTtsSessionKey, setTtsSessionKey } from '../core/ttsSecrets';

type TtsPrefs = { ttsEndpoint: string; ttsModel: string };

type Props = {
  prefs: TtsPrefs;
  setTtsConfig: (endpoint: string, model: string) => Promise<void>;
};

function nullableNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function nullableSeed(raw: string): number | null {
  const n = nullableNumber(raw);
  if (n === null) return null;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

export const TtsSettingsSection: React.FC<Props> = ({ prefs, setTtsConfig }) => {
  const lang = useLanguage();
  const [config, setConfig] = useState<TtsProvidersConfig>(() =>
    loadTtsProvidersConfigForPrefs(prefs.ttsEndpoint, prefs.ttsModel),
  );
  const activeProvider = config.activeProvider;
  const settings = config.providers[activeProvider];
  const caps = getTtsCapabilities(activeProvider, settings.model);
  const keyPolicy = ttsKeyPolicy(activeProvider);
  const [keyDraft, showKeyDraft] = useState('');
  const [keyTick, setKeyTick] = useState(0);
  const [status, setStatus] = useState('');
  const [testText, setTestText] = useState('');
  const [saving, setSaving] = useState(false);
  const testEpoch = useRef(0);
  /** Something was changed here and is not saved yet: then it is not replaced by what another tab stores. */
  const touched = useRef(false);
  /** A key is for the server on show: once one was typed, that stays, also while the field is emptied to put it in again. */
  const typingKey = useRef(false);
  /** The settings as they were read here, to tell what was changed since. */
  const read = useRef(config);
  const [behind, setBehind] = useState(false);
  const takeOver = () => {
    touched.current = false;
    typingKey.current = false;
    read.current = loadTtsProvidersConfigForPrefs(prefs.ttsEndpoint, prefs.ttsModel);
    setBehind(false);
    showKeyDraft('');
    setConfig(read.current);
    setStatus('');
    setTestText('');
  };
  const ttsPermission = useTtsPermission(settings.endpointUrl);

  const keyConfigured =
    keyTick >= 0 && Boolean(getTtsSessionKey(activeProvider, settings.endpointUrl));

  useEffect(() => {
    return () => {
      testEpoch.current++;
    };
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== TTS_PROVIDER_STORAGE_KEY) return;
      if (touched.current || typingKey.current) setBehind(true); else takeOver();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [prefs.ttsEndpoint, prefs.ttsModel]);

  function patchSettings(partial: Partial<TtsProviderSettings>) {
    touched.current = true;
    setConfig((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [prev.activeProvider]: { ...prev.providers[prev.activeProvider], ...partial },
      },
    }));
    setStatus('');
    setTestText('');
  }

  function switchProvider(next: TtsProviderId) {
    touched.current = true;
    typingKey.current = false;
    setConfig((prev) => ({ ...prev, activeProvider: next }));
    showKeyDraft('');
    setStatus('');
    setTestText('');
    setKeyTick((t) => t + 1);
  }

  async function applyCurrent(): Promise<boolean> {
    const endpointCheck = validateTtsEndpointUrl(settings.endpointUrl);
    if (!endpointCheck.ok) {
      setStatus(endpointCheck.error);
      return false;
    }
    const model = settings.model.trim();
    if (!model) {
      setStatus('モデル名を入力してください。');
      return false;
    }
    const nextConfig: TtsProvidersConfig = {
      ...config,
      providers: {
        ...config.providers,
        [activeProvider]: { ...settings, endpointUrl: endpointCheck.url, model },
      },
    };
    let clean: TtsProvidersConfig;
    try {
      clean = saveTtsProvidersConfig(mergeTtsProviders(nextConfig, read.current));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '保存に失敗しました。');
      return false;
    }
    touched.current = false;
    typingKey.current = false;
    read.current = clean;
    setBehind(false);
    if (keyDraft.trim()) {
      setTtsSessionKey(activeProvider, keyDraft, endpointCheck.url);
      setKeyTick((t) => t + 1);
    }
    showKeyDraft('');
    setConfig(clean);
    // Before anything is waited for: another tab may store others meanwhile, and those are the later ones.
    ttsClient.configure(runtimePatchFromTtsConfig(clean));
    const cleanSettings = clean.providers[clean.activeProvider];
    // Stored it is by now, and read from there next time. The copy in the preferences is only for those who never stored any.
    try { await setTtsConfig(cleanSettings.endpointUrl, cleanSettings.model); } catch { /* as above */ }
    return true;
  }

  async function handleSave() {
    setSaving(true);
    try {
      const ok = await applyCurrent();
      if (ok) setStatus('保存しました。');
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setSaving(true);
    const epoch = ++testEpoch.current;
    setTestText('接続確認中…');
    setStatus('');
    try {
      const ok = await applyCurrent();
      if (!ok) {
        if (epoch === testEpoch.current) setTestText('');
        return;
      }
      if (epoch !== testEpoch.current) return;
      const why = await ttsPermission.requestAndTest();
      if (epoch !== testEpoch.current) return;
      setTestText(why === null ? '接続できました。' : why);
    } finally {
      if (epoch === testEpoch.current) setSaving(false);
    }
  }

  function handleDeleteKey() {
    deleteTtsSessionKey(activeProvider);
    typingKey.current = false;
    showKeyDraft('');
    setKeyTick((t) => t + 1);
    setStatus('APIキーを削除しました。');
  }

  const captionHelp =
    caps.captionMode === 'voice_caption'
      ? '声ID欄に「caption:説明」を入れると voice_caption として送信します。'
      : caps.captionMode === 'instructions'
        ? '声ID欄に「caption:説明」を入れると instructions として送信します。'
        : caps.captionMode === 'text_cue'
          ? '声ID欄に「caption:説明」を入れると本文先頭に [説明] を付け、voice=none で送ります。'
          : 'このモデルは caption: による声指定に対応していません。通常の音声IDを指定してください。';

  const featureBadges: string[] = [];
  if (caps.seed) featureBadges.push('シード');
  if (caps.captionMode === 'voice_caption') featureBadges.push('caption: / voice_caption');
  if (caps.captionMode === 'instructions') featureBadges.push('caption: / instructions');
  if (caps.captionMode === 'text_cue') featureBadges.push('caption: / 本文キュー');
  if (caps.periodMode) featureBadges.push('句点変換・読み辞書（Irodori）');
  if (caps.instructions) featureBadges.push('instructions');
  if (caps.speed) featureBadges.push('speed');
  if (caps.voiceSettings) featureBadges.push('音声設定');

  const modelListId = `tts-models-${activeProvider}`;
  const voiceListId = `tts-voices-${activeProvider}`;
  const voiceSuggestions = TTS_VOICE_SUGGESTIONS[activeProvider];

  return (
    <div
      data-tts-settings
      style={{ background: 'var(--fuf-surface2)', border: '1px solid var(--fuf-border)', borderRadius: 8, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <div style={{ fontSize: 12, fontWeight: 700 }}>音声生成（TTS）</div>
      <div style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55 }}>
        同梱音声が無い台詞・場面で使います。接続先へ読み上げ文が送られます。Irodori が既定で、ローカルネットワーク権限: {ttsPermission.permState}
      </div>

      <label style={{ display: 'block', fontSize: 11 }}>
        プロバイダ
        <select
          data-tts-provider
          value={activeProvider}
          onChange={(e) => switchProvider(e.target.value as TtsProviderId)}
          style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
        >
          {TTS_PROVIDER_ORDER.map((id) => (
            <option key={id} value={id}>
              {TTS_PROVIDER_LABELS[id]}
            </option>
          ))}
        </select>
      </label>

      <label style={{ display: 'block', fontSize: 11 }}>
        接続先URL
        <input
          data-tts-endpoint
          value={settings.endpointUrl}
          onChange={(e) => patchSettings({ endpointUrl: e.target.value })}
          style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
        />
      </label>

      <label style={{ display: 'block', fontSize: 11 }}>
        モデル
        <input
          data-tts-model
          list={modelListId}
          value={settings.model}
          onChange={(e) => patchSettings({ model: e.target.value })}
          style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
        />
        <datalist id={modelListId}>
          {TTS_MODEL_SUGGESTIONS[activeProvider].map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>

      <div data-tts-capabilities style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55 }}>
        {t('このモデルで使える機能：{0}', [(featureBadges.length ? featureBadges : ['基本合成のみ']).map((b) => t(b, [], lang)).join(' / ')], lang)}
        <br />
        {captionHelp}
      </div>

      <label style={{ display: 'block', fontSize: 11 }}>
        {activeProvider === 'elevenlabs' ? '既定の音声ID（接続テスト用）' : '既定の声（接続テスト用 / caption 時）'}
        <input
          data-tts-default-voice
          list={voiceListId}
          value={settings.defaultVoice}
          onChange={(e) => patchSettings({ defaultVoice: e.target.value })}
          style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
        />
        {voiceSuggestions.length > 0 ? (
          <datalist id={voiceListId}>
            {voiceSuggestions.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        ) : null}
      </label>

      {caps.seed ? (
        <label style={{ display: 'block', fontSize: 11 }}>
          シード（任意・空欄はサーバー任せ）
          <input
            data-tts-seed
            type="number"
            min={0}
            step={1}
            value={settings.seed ?? ''}
            onChange={(e) => patchSettings({ seed: nullableSeed(e.target.value) })}
            style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
          />
        </label>
      ) : null}

      {caps.instructions ? (
        <label style={{ display: 'block', fontSize: 11 }}>
          声の指示（instructions・任意）
          <textarea
            data-tts-instructions
            rows={2}
            value={settings.instructions}
            onChange={(e) => patchSettings({ instructions: e.target.value })}
            style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
          />
        </label>
      ) : null}

      {caps.speed ? (
        <label style={{ display: 'block', fontSize: 11 }}>
          速度（speed・0.25〜4.0、空欄は既定）
          <input
            data-tts-speed
            type="number"
            min={0.25}
            max={4}
            step={0.05}
            value={settings.speed ?? ''}
            onChange={(e) => patchSettings({ speed: nullableNumber(e.target.value) })}
            style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
          />
        </label>
      ) : null}

      {activeProvider === 'elevenlabs' && caps.voiceSettings ? (
        <div data-tts-eleven-settings style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ display: 'block', fontSize: 11 }}>
            出力形式（PCM を WAV に変換）
            <select
              data-tts-output-format
              value={settings.outputFormat || 'pcm_44100'}
              onChange={(e) => patchSettings({ outputFormat: e.target.value })}
              style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
            >
              {caps.outputFormats.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: 'block', fontSize: 11 }}>
            stability（0〜1・空欄は既定）
            <input
              data-tts-stability
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={settings.stability ?? ''}
              onChange={(e) => patchSettings({ stability: nullableNumber(e.target.value) })}
              style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
            />
          </label>
          <label style={{ display: 'block', fontSize: 11 }}>
            similarity_boost（0〜1・空欄は既定）
            <input
              data-tts-similarity
              type="number"
              min={0}
              max={1}
              step={0.05}
              value={settings.similarity ?? ''}
              onChange={(e) => patchSettings({ similarity: nullableNumber(e.target.value) })}
              style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
            />
          </label>
          {caps.style ? (
            <label style={{ display: 'block', fontSize: 11 }}>
              style（0〜1・空欄は既定）
              <input
                data-tts-style
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={settings.style ?? ''}
                onChange={(e) => patchSettings({ style: nullableNumber(e.target.value) })}
                style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
              />
            </label>
          ) : null}
          {caps.speakerBoost ? (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
              <input
                data-tts-speaker-boost
                type="checkbox"
                checked={settings.speakerBoost === true}
                onChange={(e) => patchSettings({ speakerBoost: e.target.checked })}
              />
              use_speaker_boost
            </label>
          ) : null}
        </div>
      ) : null}

      {keyPolicy !== 'hidden' ? (
        <div
          data-tts-key-panel
          style={{ border: '1px solid var(--fuf-border)', borderRadius: 6, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          <label style={{ display: 'block', fontSize: 11 }}>
            {activeProvider === 'elevenlabs'
              ? 'ElevenLabs APIキー（必須）'
              : 'OpenAI APIキー（公式エンドポイントでは必須・ローカル互換は空欄可）'}
            <input
              data-tts-api-key
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={keyDraft}
              placeholder={keyConfigured ? '登録済み（変更する場合のみ入力）' : '未設定'}
              onChange={(e) => { typingKey.current = true; showKeyDraft(e.target.value); }}
              style={{ display: 'block', width: '100%', marginTop: 3, boxSizing: 'border-box' }}
            />
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11 }}>
            <span data-tts-key-state>{keyConfigured ? '登録済み（このタブのみ）' : '未設定'}</span>
            <button type="button" data-tts-key-delete onClick={handleDeleteKey} disabled={!keyConfigured && !keyDraft}>
              キーの削除
            </button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55 }}>
            APIキーはこのタブのメモリだけに保持し、作品・バックアップ・端末保存には含めません。タブを閉じると消えます。接続先のオリジンに紐付け、変更時は再入力が必要です。
          </div>
        </div>
      ) : null}

      {behind ? (
        <div data-tts-behind role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11, lineHeight: 1.55 }}>
          <span>{t('別のタブでTTSの設定が変わりました。この画面にはまだ反映していません。読み込むと、ここで入力中の内容は消えます。', [], lang)}</span>
          <button type="button" data-tts-take-over onClick={takeOver}>{t('変更を読み込む', [], lang)}</button>
        </div>
      ) : null}
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" data-tts-save disabled={saving} onClick={() => void handleSave()}>
          保存
        </button>
        <button type="button" data-tts-test disabled={saving} onClick={() => void handleTest()}>
          接続テスト
        </button>
        {status ? <span data-tts-status role="status" style={{ fontSize: 11 }}>{status}</span> : null}
        {testText ? <span data-tts-test-result role="status" style={{ fontSize: 11, lineHeight: 1.55 }}>{testText}</span> : null}
        {ttsPermission.isDenied ? (
          <div style={{ fontSize: 11, color: 'color-mix(in srgb, #d64545 55%, var(--fuf-text))', lineHeight: 1.55 }}>
            ローカルネットワーク接続が拒否されています。ブラウザのサイト設定でローカルネットワーク／ループバック接続を許可してから、もう一度接続テストしてください。同梱音声はこの権限なしで再生できます。
          </div>
        ) : null}
        {ttsPermission.permState === 'unsupported' ? (
          <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>
            このブラウザでは権限状態を確認できません。接続テストで実際に届くか確認してください。
          </div>
        ) : null}
      </div>

      <details data-tts-limitations style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>
        <summary style={{ cursor: 'pointer' }}>残っている制限</summary>
        <ul style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.55 }}>
          {TTS_PROVIDER_LIMITATIONS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </details>
    </div>
  );
};

export default TtsSettingsSection;

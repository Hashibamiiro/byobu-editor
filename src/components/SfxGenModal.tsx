import React, { useEffect, useRef, useState } from 'react';
import { sfxGenSetting } from '../core/studioSettings';
import { SETTING_CHANGED, SettingNote, useSharedSetting } from './useSharedSetting';
import { useViewerStore } from '../store/useViewerStore';
import { asItIs, changeKept, useKept } from '../store/studioDraft';
import { isValidHttpUrl, isValidImageGenEndpoint } from '../core/imageGenConfig';
import {
  sanitizeSfxGenConfig,
  sfxGenSecretId,
  type SfxGenConfig,
  type SfxGenPreset,
  type SfxGenProviderKind,
} from '../core/sfxGenConfig';
import {
  bytesToValidatedAudioBlob,
  generateSfx,
  SFX_QUICK_TEMPLATES,
} from '../core/sfxGenClient';
import {
  deleteSecret,
  getSecret,
  hasEncryptedVault,
  isVaultUnlocked,
  setSessionSecret, normalizeOrigin } from '../core/secretVault';
import { FloatingPane } from './FloatingPane';
import { RangeInput } from './RangeInput';
import './llmSettings.css';
import { COMFY_URL } from '../core/comfy';
import { ComfyHelp } from './ComfyHelp';
import { CopyButton, type Copied } from './CopyButton';

type SfxTab = 'generate' | 'providers';

function sanitizeAudioSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'sfx'
  );
}

function audioExtFromMime(mime: string | undefined): string {
  const m = (mime ?? '').toLowerCase();
  if (m === 'audio/wav' || m === 'audio/x-wav') return 'wav';
  if (m === 'audio/ogg') return 'ogg';
  if (m === 'audio/mp4' || m === 'audio/x-m4a') return 'm4a';
  if (m === 'audio/flac') return 'flac';
  if (m === 'audio/aac') return 'aac';
  return 'mp3';
}

function triggerAudioDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export const SfxGenModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const addAudioAsset = useViewerStore((s) => s.addAudioAsset);
  const setImageGenOpen = useViewerStore((s) => s.setImageGenOpen);
  const setSceneGenOpen = useViewerStore((s) => s.setSceneGenOpen);
  const setSfxGenOpen = useViewerStore((s) => s.setSfxGenOpen);

  const workKey = activeCartridge?.id ?? '';
  const [tab, setTab] = useKept<SfxTab>(workKey, 'sound.tab', 'generate', asItIs);
  const { value: config, update: updateConfig, note: settingNote, settle } = useSharedSetting<SfxGenConfig>(sfxGenSetting, sanitizeSfxGenConfig, (next, mine) => {
    // Only the fields another tab has changed: the others may be half typed.
    const p = next.presets.find((x) => x.id === next.activePresetId) ?? next.presets[0], was = mine.presets.find((x) => x.id === p.id);
    if (!was || mine.activePresetId !== next.activePresetId) return;
    if (p.baseUrl !== was.baseUrl) setBaseUrlDraft(p.baseUrl);
    if (p.name !== was.name) setNameDraft(p.name);
  });
  const activePreset: SfxGenPreset =
    config.presets.find((p) => p.id === config.activePresetId) ?? config.presets[0];

  const [prompt, setPrompt] = useKept(workKey, 'sound.prompt', '', asItIs);
  const [durationSec, setDurationSec] = useKept<number>(workKey, 'sound.durationSec', activePreset.defaultDurationSec ?? 3.0, { ...asItIs, under: activePreset.id });
  const [promptInfluence, setPromptInfluence] = useKept<number>(workKey, 'sound.promptInfluence', activePreset.defaultPromptInfluence ?? 0.3, { ...asItIs, under: activePreset.id });
  const [saveFileName, setSaveFileName] = useKept(workKey, 'sound.saveFileName', 'se_generated', asItIs);

  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveNote, setSaveNote] = useState('');
  const [resultBlob, setResultBlob] = useKept<Blob | null>(workKey, 'sound.resultBlob', null);
  const [resultUrl, setResultUrl] = useState('');

  // Provider drafts (preserve spaces / incomplete URLs while typing)
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  // A key typed but not registered belongs to the settings shown at the time of entry.
  useEffect(() => { setApiKeyDraft(''); }, [activePreset.id, activePreset.provider, normalizeOrigin(activePreset.baseUrl)]);
  const [baseUrlDraft, setBaseUrlDraft] = useState(() => activePreset.baseUrl);
  const [nameDraft, setNameDraft] = useState(() => activePreset.name);
  const [secretTick, setSecretTick] = useState(0);

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const dropInputRef = useRef<HTMLInputElement>(null);
  const saveFlashTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const [resultStaleAfterError, setResultStaleAfterError] = useKept(workKey, 'sound.resultStaleAfterError', false);

  useEffect(() => {
    if (!resultBlob) {
      setResultUrl('');
      return;
    }
    const url = URL.createObjectURL(resultBlob);
    setResultUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [resultBlob]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (saveFlashTimerRef.current !== null) window.clearTimeout(saveFlashTimerRef.current);
    };
  }, []);

  const presetShown = useRef(activePreset.id);
  useEffect(() => {
    if (presetShown.current === activePreset.id) return;
    presetShown.current = activePreset.id;
    setDurationSec(activePreset.defaultDurationSec ?? 3.0);
    setPromptInfluence(activePreset.defaultPromptInfluence ?? 0.3);
    setApiKeyDraft('');
    setBaseUrlDraft(activePreset.baseUrl);
    setNameDraft(activePreset.name);
  }, [activePreset.id]);

  useEffect(() => {
    setSaveNote('');
    setJustSaved(false);
  }, [resultBlob, saveFileName]);

  if (!activeCartridge) return null;

  const patchActivePreset = (patch: Partial<SfxGenPreset>) => {
    updateConfig({
      ...config,
      presets: config.presets.map((p) => (p.id === activePreset.id ? { ...p, ...patch } : p)),
    });
  };

  const handleGenerate = async () => {
    const settled = await settle();
    if (settled !== 'same') { if (settled === 'changed') setErrorMsg(SETTING_CHANGED); return; }
    setErrorMsg('');
    setStatusMsg('');
    if (baseUrlInvalid) {
      setErrorMsg(`接続先 URL「${baseUrlDraft}」の形式が無効です。接続先タブで正しい URL を設定してください。`);
      return;
    }
    if (!prompt.trim()) {
      setErrorMsg('効果音の説明（プロンプト）を入力するか、下の定番チップを選んでください。');
      return;
    }
    const key = getSecret(sfxGenSecretId(activePreset.id), activePreset.baseUrl) ?? '';
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setGenerating(true);
    // The sound that is left was made for something else, also when the window is opened again.
    const old = () => { if (resultBlob) changeKept<boolean>(workKey, 'sound.resultStaleAfterError', () => true); };
    try {
      const res = await generateSfx(
        activePreset,
        key,
        { prompt: prompt.trim(), durationSec, promptInfluence },
        ac.signal,
      );
      if (ac.signal.aborted || !mountedRef.current) { old(); return; }
      setResultBlob(res.blob);
      setResultStaleAfterError(false);
      setStatusMsg(`効果音を生成しました（${(res.elapsedMs / 1000).toFixed(1)}秒・${res.mime}）。試聴して保存できます。`);
    } catch (e) {
      old();
      if (mountedRef.current) {
        if (!ac.signal.aborted) {
          setErrorMsg(e instanceof Error ? e.message : '効果音生成に失敗しました。');
        }
      }
    } finally {
      if (mountedRef.current) setGenerating(false);
      if (abortRef.current === ac) abortRef.current = null;
    }
  };

  const handleImportExternalAudio = async (file: File | null) => {
    if (!file) return;
    setErrorMsg('');
    setStatusMsg('');
    if (file.size > 128 * 1024 * 1024) {
      setErrorMsg('音声ファイルが大きすぎます（上限 128MB）。');
      return;
    }
    try {
      const arr = new Uint8Array(await file.arrayBuffer());
      const validated = bytesToValidatedAudioBlob(arr);
      setResultBlob(validated.blob);
      setResultStaleAfterError(false);
      setSaveFileName(sanitizeAudioSlug(file.name.replace(/\.[^.]+$/, '')));
      setStatusMsg(`外部音声「${file.name}」を試聴プレビューへ読み込みました（${validated.mime}）。`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '音声ファイルの読み込みに失敗しました。');
    }
  };

  const handleSaveToWork = async () => {
    if (!resultBlob || saving) return;
    const expectedWorkId = activeCartridge.id;
    setErrorMsg('');
    setStatusMsg('');
    setSaveNote('');
    setSaving(true);
    try {
      if (useViewerStore.getState().activeCartridge?.id !== expectedWorkId) {
        throw Error('保存中に作品が切り替わったため保存を中止しました。');
      }
      const ext = audioExtFromMime(resultBlob.type);
      const slug = sanitizeAudioSlug(saveFileName || 'se_generated');
      const file = new File([resultBlob], `${slug}.${ext}`, { type: resultBlob.type || 'audio/mpeg' });
      const savedName = await addAudioAsset(file, expectedWorkId);
      const doneMsg = `作品素材（音響）「${savedName}」として保存しました。音響編集から任意の行へ配置できます。`;
      setStatusMsg(doneMsg);
      setSaveNote(doneMsg);
      setJustSaved(true);
      if (saveFlashTimerRef.current !== null) window.clearTimeout(saveFlashTimerRef.current);
      saveFlashTimerRef.current = window.setTimeout(() => {
        setJustSaved(false);
        saveFlashTimerRef.current = null;
      }, 2400);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : '音声素材の保存に失敗しました。');
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadResult = () => {
    if (!resultBlob) return;
    const ext = audioExtFromMime(resultBlob.type);
    const slug = sanitizeAudioSlug(saveFileName || 'se_generated');
    triggerAudioDownload(resultBlob, `${slug}.${ext}`);
    setStatusMsg(`音声「${slug}.${ext}」をダウンロード保存しました。`);
  };

  const copyPrompt = async (): Promise<Copied> => {
    if (!prompt.trim()) {
      const failed = 'コピーするプロンプトを入力してください。';
      setErrorMsg(failed);
      return { failed };
    }
    try {
      await navigator.clipboard.writeText(prompt.trim());
      setStatusMsg('効果音プロンプトをクリップボードへコピーしました。');
    } catch {
      const failed = 'クリップボードへのコピーに失敗しました。手動で選択してコピーしてください。';
      setErrorMsg(failed);
      return { failed };
    }
  };

  const trimmedBaseDraft = baseUrlDraft.trim().replace(/\/+$/, '');
  const baseUrlInvalid =
    activePreset.provider !== 'external' &&
    trimmedBaseDraft !== '' &&
    !(activePreset.provider === 'comfyui_audio'
      ? isValidImageGenEndpoint(trimmedBaseDraft)
      : isValidHttpUrl(trimmedBaseDraft));
  const vaultLocked = secretTick >= 0 && hasEncryptedVault() && !isVaultUnlocked();
  const hasSavedKey = secretTick >= 0 && Boolean(getSecret(sfxGenSecretId(activePreset.id), activePreset.baseUrl));

  return (
    <FloatingPane
      title={`生成スタジオ：効果音（${activeCartridge.name}）`}
      ariaLabel="効果音生成スタジオ"
      defaultSide="center"
      onClose={onClose}
      onEscape={onClose}
      escapeOnlyOpen
    >
      <div data-sfx-gen-modal style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <div style={{ display: 'inline-flex', gap: 4 }}>
            <button
              type="button"
              className="llm-settings-btn"
              data-switch-to-image
              aria-pressed="false"
              style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={() => {
                setSfxGenOpen(false);
                setImageGenOpen(true);
              }}
            >
              🎨 画像
            </button>
            <button
              type="button"
              className="llm-settings-btn llm-settings-btn--primary"
              aria-pressed="true"
              style={{ fontSize: 12, padding: '4px 10px' }}
            >
              🔊 効果音
            </button>
            <button
              type="button"
              className="llm-settings-btn"
              data-switch-to-scene
              aria-pressed="false"
              style={{ fontSize: 12, padding: '4px 10px' }}
              onClick={() => {
                setSfxGenOpen(false);
                setSceneGenOpen(true);
              }}
            >
              📖 場面
            </button>
          </div>
          <select
            className="llm-settings-select"
            aria-label="効果音生成プリセット"
            data-sfxgen-preset-select
            style={{ width: 'auto', maxWidth: 280 }}
            value={activePreset.id}
            onChange={(e) => updateConfig({ ...config, activePresetId: e.target.value })}
          >
            {config.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="llm-settings-tabs" role="tablist" style={{ padding: 0, borderBottom: 'none' }}>
          <button type="button" role="tab" className="llm-settings-tab" aria-selected={tab === 'generate'} onClick={() => setTab('generate')}>
            🔊 効果音を生成
          </button>
          <button type="button" role="tab" className="llm-settings-tab" aria-selected={tab === 'providers'} onClick={() => setTab('providers')}>
            ⚙ 接続先・APIキー
          </button>
        </div>

        <SettingNote note={settingNote} />
        {errorMsg ? <div className="llm-settings-error">{errorMsg}</div> : null}
        {statusMsg ? <div className="llm-settings-status">{statusMsg}</div> : null}

        {tab === 'generate' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {SFX_QUICK_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="llm-settings-btn"
                    style={{ fontSize: 12, padding: '4px 8px' }}
                    onClick={() => {
                      setPrompt(tpl.prompt);
                      setDurationSec(tpl.durationSec);
                      setSaveFileName(`se_${tpl.id}`);
                    }}
                  >
                    {tpl.labelJa}
                  </button>
                ))}
              </div>

              <label className="llm-settings-field">
                <span>効果音プロンプト（英語の方が高精度ですが日本語も可）</span>
                <textarea
                  className="llm-settings-textarea"
                  data-sfxgen-prompt
                  rows={3}
                  placeholder="例: wooden room door opening slowly with soft creak, clear foley"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
              </label>

              <div className="llm-settings-grid">
                <label className="llm-settings-field">
                  <span>長さの目安（{durationSec.toFixed(1)} 秒）</span>
                  <RangeInput
                    min={0.5}
                    max={22}
                    step={0.5}
                    value={durationSec}
                    onChange={(e) => setDurationSec(Number(e.target.value))}
                  />
                </label>
                {activePreset.provider === 'elevenlabs' ? (
                  <label className="llm-settings-field">
                    <span>プロンプト忠実度（{promptInfluence.toFixed(2)}）</span>
                    <RangeInput
                      min={0}
                      max={1}
                      step={0.05}
                      value={promptInfluence}
                      onChange={(e) => setPromptInfluence(Number(e.target.value))}
                    />
                  </label>
                ) : null}
              </div>

              {activePreset.provider === 'external' ? (
                <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
                  <CopyButton copy={copyPrompt}>📋 プロンプトをコピー</CopyButton>
                  <button type="button" className="llm-settings-btn" onClick={() => dropInputRef.current?.click()}>
                    📂 生成音声ファイルを取り込む
                  </button>
                  <input
                    ref={dropInputRef}
                    type="file"
                    accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/flac,audio/aac,.mp3,.wav,.ogg,.m4a,.flac,.aac"
                    hidden
                    onChange={(e) => {
                      void handleImportExternalAudio(e.target.files?.[0] ?? null);
                      e.target.value = '';
                    }}
                  />
                </div>
              ) : (
                <>
                  <div className="llm-settings-row">
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--primary"
                      data-sfxgen-run
                      disabled={generating || baseUrlInvalid}
                      onClick={() => void handleGenerate()}
                    >
                      {generating ? '生成中…' : '🔊 効果音を生成'}
                    </button>
                    {generating ? (
                      <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => abortRef.current?.abort()}>
                        中止
                      </button>
                    ) : null}
                  </div>
                  {baseUrlInvalid ? (
                    <p className="llm-settings-error" style={{ margin: 0 }}>
                      接続先 URL「{baseUrlDraft}」の形式が無効です（http:// または https:// から入力してください）。
                    </p>
                  ) : null}
                </>
              )}
            </div>

            {resultUrl ? (
              <div className="llm-settings-card" data-sfxgen-result style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="llm-settings-section-title">
                  <span>{resultStaleAfterError ? '試聴＆採用（前回の生成結果）' : '試聴＆採用'}</span>
                </div>
                {resultStaleAfterError ? (
                  <p className="llm-settings-help" style={{ margin: 0 }}>
                    ※ 直近の生成に失敗または中止したため、前回の音声をそのまま表示しています。
                  </p>
                ) : null}
                <audio controls src={resultUrl} style={{ width: '100%' }} />
                <label className="llm-settings-field">
                  <span>保存ファイル名（拡張子自動付与）</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    value={saveFileName}
                    onChange={(e) => setSaveFileName(e.target.value)}
                  />
                </label>
                <div className="llm-settings-row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--primary"
                    data-sfxgen-save
                    disabled={saving || generating}
                    onClick={() => void handleSaveToWork()}
                  >
                    {saving ? '⏳ 保存中…' : justSaved ? '✔ 保存しました！' : '✔ 作品素材（音響）へ保存'}
                  </button>
                  <button
                    type="button"
                    className="llm-settings-btn"
                    data-sfxgen-download
                    disabled={saving || generating}
                    onClick={handleDownloadResult}
                  >
                    ⬇ 音声をダウンロード保存
                  </button>
                </div>
                {saveNote ? (
                  <div
                    role="status"
                    aria-live="polite"
                    style={{
                      padding: '6px 10px',
                      borderRadius: 8,
                      fontSize: 12,
                      background: 'color-mix(in srgb, var(--fuf-accent) 16%, var(--fuf-surface2))',
                      border: '1px solid color-mix(in srgb, var(--fuf-accent) 55%, var(--fuf-border))',
                      color: 'var(--fuf-text)',
                    }}
                  >
                    ✔ {saveNote}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'providers' ? (
          <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="llm-settings-grid">
              <label className="llm-settings-field">
                <span>プリセット名</span>
                <input
                  type="text"
                  className="llm-settings-input"
                  value={nameDraft}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNameDraft(v);
                    if (v.trim()) patchActivePreset({ name: v });
                  }}
                  onBlur={() => {
                    const trimmed = nameDraft.trim() || activePreset.id;
                    setNameDraft(trimmed);
                    patchActivePreset({ name: trimmed });
                  }}
                />
              </label>
              <label className="llm-settings-field">
                <span>プロバイダ種別</span>
                <select
                  className="llm-settings-select"
                  value={activePreset.provider}
                  onChange={(e) => {
                    const nextProvider = e.target.value as SfxGenProviderKind;
                    if (nextProvider === 'comfyui_audio' && !baseUrlDraft.trim()) {
                      setBaseUrlDraft(COMFY_URL);
                      patchActivePreset({ provider: nextProvider, baseUrl: COMFY_URL });
                    } else {
                      patchActivePreset({ provider: nextProvider });
                    }
                  }}
                >
                  <option value="elevenlabs">ElevenLabs Sound Effects (/v1/sound-generation)</option>
                  <option value="comfyui_audio">ローカル ComfyUI Audio (/prompt API)</option>
                  <option value="local_http">ローカル HTTP SE 生成 (AudioCraft / Stable Audio 等)</option>
                  <option value="external">外部生成アシスタント (Web版・手持ち素材取込)</option>
                </select>
              </label>
            </div>

            {activePreset.provider !== 'external' ? (
              <>
                <label className="llm-settings-field">
                  <span>エンドポイント URL</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    data-sfxgen-base-url
                    placeholder={
                      activePreset.provider === 'comfyui_audio'
                        ? COMFY_URL
                        : activePreset.provider === 'elevenlabs'
                          ? 'https://api.elevenlabs.io/v1'
                          : 'http://127.0.0.1:7865/generate'
                    }
                    value={baseUrlDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setBaseUrlDraft(raw);
                      const trimmed = raw.trim().replace(/\/+$/, '');
                      const ok =
                        !trimmed ||
                        (activePreset.provider === 'comfyui_audio'
                          ? isValidImageGenEndpoint(trimmed)
                          : isValidHttpUrl(trimmed));
                      if (ok) patchActivePreset({ baseUrl: trimmed });
                    }}
                    onBlur={() => {
                      const trimmed = baseUrlDraft.trim().replace(/\/+$/, '');
                      const ok =
                        !trimmed ||
                        (activePreset.provider === 'comfyui_audio'
                          ? isValidImageGenEndpoint(trimmed)
                          : isValidHttpUrl(trimmed));
                      if (ok) {
                        patchActivePreset({ baseUrl: trimmed });
                        setBaseUrlDraft(trimmed);
                      }
                    }}
                  />
                  {baseUrlInvalid ? (
                    <span className="llm-settings-error" style={{ marginTop: 4 }}>
                      URL「{baseUrlDraft}」の形式が無効です（{activePreset.provider === 'comfyui_audio' ? '/comfy または ' : ''}http://・https:// から入力してください）。
                    </span>
                  ) : null}
                </label>

                {activePreset.provider === 'comfyui_audio' ? (
                  <><label className="llm-settings-field">
                    <span>ComfyUI Audio API形式ワークフロー (JSON)</span>
                    <textarea
                      className="llm-settings-textarea"
                      data-sfxgen-comfy-workflow
                      rows={7}
                      placeholder='{"1": {"class_type": "StableAudioOpen", "inputs": {"prompt": "{{prompt}}", "seconds_total": {{duration}}, "seed": {{seed}}}}}'
                      value={activePreset.workflowJson ?? ''}
                      onChange={(e) => patchActivePreset({ workflowJson: e.target.value })}
                      style={{ fontFamily: 'monospace', fontSize: 12 }}
                    />
                    <span className="llm-settings-help">
                      送信時に <code>{'{{prompt}}'}</code> <code>{'{{duration}}'}</code> <code>{'{{seed}}'}</code> を自動置換します。
                    </span>
                  </label>
                  <ComfyHelp /></>
                ) : null}

                {activePreset.provider !== 'comfyui_audio' ? (
                  <div className="llm-settings-field">
                    <span>
                      API キー（暗号化保管庫に安全保存・{vaultLocked ? '保管庫ロック中' : hasSavedKey ? '登録済み' : '未登録'}）
                    </span>
                    {vaultLocked ? (
                      <p className="llm-settings-help" style={{ margin: '2px 0 4px' }}>
                        🔒 暗号化保管庫がロック中です。LLM 設定からロック解除すると、保存済みの効果音生成 API キーも復元されます。
                      </p>
                    ) : null}
                    <div className="llm-settings-row">
                      <input
                        type="password"
                        className="llm-settings-input"
                        data-sfxgen-api-key
                        disabled={vaultLocked}
                        placeholder={
                          vaultLocked
                            ? '先に LLM 設定でロックを解除してください'
                            : hasSavedKey
                              ? '変更する場合のみ新しいキーを入力'
                              : 'API キーを入力（ローカル不要時は空欄可）'
                        }
                        value={apiKeyDraft}
                        onChange={(e) => setApiKeyDraft(e.target.value)}
                      />
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--primary"
                        disabled={vaultLocked || baseUrlInvalid}
                        onClick={() => {
                          if (vaultLocked || baseUrlInvalid || !apiKeyDraft.trim()) return;
                          setSessionSecret(sfxGenSecretId(activePreset.id), apiKeyDraft.trim(), activePreset.baseUrl);
                          setApiKeyDraft('');
                          setSecretTick((t) => t + 1);
                          setStatusMsg('API キーを保管庫へ登録しました（永続暗号化は LLM設定の保管庫設定と共通です）。');
                        }}
                      >
                        キー登録
                      </button>
                      {hasSavedKey ? (
                        <button
                          type="button"
                          className="llm-settings-btn llm-settings-btn--danger"
                          disabled={vaultLocked}
                          onClick={() => {
                            if (vaultLocked) return;
                            deleteSecret(sfxGenSecretId(activePreset.id));
                            setSecretTick((t) => t + 1);
                            setStatusMsg('API キーを削除しました。');
                          }}
                        >
                          削除
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <p className="llm-settings-help">
                外部生成アシスタントモードでは API キー不要です。Web 版 ElevenLabs や手元の効果音ツールで生成した音声（MP3 / WAV / OGG / M4A / FLAC）をそのまま取り込めます。
              </p>
            )}
          </div>
        ) : null}
      </div>
    </FloatingPane>
  );
};

export default SfxGenModal;

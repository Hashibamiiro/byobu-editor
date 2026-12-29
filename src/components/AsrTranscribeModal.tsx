import React, { useEffect, useRef, useState } from 'react';
import { asrSetting } from '../core/studioSettings';
import { SETTING_CHANGED, SettingNote, useSharedSetting } from './useSharedSetting';
import { createPortal } from 'react-dom';
import {
  asrSecretId,
  sanitizeAsrConfig,
  type AsrConfig,
  type AsrPreset,
} from '../core/asrConfig';
import { transcribeAudio } from '../core/asrClient';
import {
  deleteSecret,
  getSecret,
  hasEncryptedVault,
  isVaultUnlocked,
  normalizeOrigin,
  setSessionSecret,
} from '../core/secretVault';
import { useViewerStore } from '../store/useViewerStore';
import { IconButton } from './IconControls';

type Props = {
  open: boolean;
  onClose: () => void;
  /** Optional callback to insert transcribed text directly into an open editor (e.g. ScriptEditor). */
  onInsertText?: (text: string) => void;
  insertLabel?: string;
};

type TabKind = 'transcribe' | 'config';

export const AsrTranscribeModal: React.FC<Props> = ({
  open,
  onClose,
  onInsertText,
  insertLabel = '編集中の本文へ反映',
}) => {
  const [tab, setTab] = useState<TabKind>('transcribe');
  const { value: config, update: commitConfig, note: settingNote, reopen: reopenConfig, settle } = useSharedSetting<AsrConfig>(asrSetting, sanitizeAsrConfig, () => {}, open);
  const closing = useRef(onClose);
  closing.current = onClose;
  // Everything was deleted in another tab: closed, like the other windows with settings.
  useEffect(() => { const wiped = () => closing.current(); window.addEventListener('byobu-settings-wiped', wiped); return () => window.removeEventListener('byobu-settings-wiped', wiped); }, []);
  const activePreset: AsrPreset =
    config.presets.find((p) => p.id === config.activePresetId) ?? config.presets[0];

  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasKey, setHasKey] = useState(false);

  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioName, setAudioName] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [hintPrompt, setHintPrompt] = useState('');

  const [recording, setRecording] = useState(false);
  const [startingRecord, setStartingRecord] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordGenRef = useRef(0);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [transcript, setTranscript] = useState('');
  const [minimized, setMinimized] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const clampPos = (x: number, y: number) => {
    const el = panelRef.current;
    const w = el?.offsetWidth || 520;
    const h = el?.offsetHeight || (minimized ? 48 : 440);
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    return {
      x: Math.max(8, Math.min(x, maxX)),
      y: Math.max(8, Math.min(y, maxY)),
    };
  };

  const resetPosition = () => {
    const w = panelRef.current?.offsetWidth || 520;
    const h = panelRef.current?.offsetHeight || 460;
    setPos(
      clampPos(
        Math.round((window.innerWidth - w) / 2),
        Math.round((window.innerHeight - h) / 2),
      ),
    );
  };

  useEffect(() => {
    if (!open) return;
    reopenConfig();
    setError('');
    setNotice('');
    setMinimized(false);
    setPos(null);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onResize = () => {
      setPos((prev) => (prev ? clampPos(prev.x, prev.y) : prev));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open, minimized]);

  useEffect(() => {
    if (!activePreset) return;
    const origin = normalizeOrigin(activePreset.baseUrl);
    setHasKey(Boolean(origin && getSecret(asrSecretId(activePreset.id), origin)));
    setApiKeyInput('');
  }, [activePreset?.id, normalizeOrigin(activePreset?.baseUrl ?? ''), open]);

  // Clean up audio object URL
  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const stopRecordingStream = (discard = false) => {
    if (discard) {
      recordGenRef.current += 1;
      chunksRef.current = [];
    }
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    const rec = recorderRef.current;
    if (rec) {
      if (discard) {
        rec.ondataavailable = null;
        rec.onstop = null;
      }
      if (rec.state !== 'inactive') {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      }
    }
    recorderRef.current = null;
    const stream = streamRef.current;
    if (stream) {
      for (const t of stream.getTracks()) t.stop();
      streamRef.current = null;
    }
    setRecording(false);
    setStartingRecord(false);
  };

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      stopRecordingStream(true);
    }
    return () => {
      abortRef.current?.abort();
      stopRecordingStream(true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented && !minimized) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, minimized, onClose]);

  if (!open) return null;

  const setLoadedAudio = (blob: Blob, name: string) => {
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioBlob(blob);
    setAudioName(name);
    setAudioUrl(URL.createObjectURL(blob));
    setError('');
    setNotice('');
  };

  const updateActivePreset = (patch: Partial<AsrPreset>) => {
    if (!activePreset) return;
    if (typeof patch.baseUrl === 'string') {
      const prevOrigin = normalizeOrigin(activePreset.baseUrl);
      const nextOrigin = normalizeOrigin(patch.baseUrl);
      if (prevOrigin !== nextOrigin) {
        const sid = asrSecretId(activePreset.id);
        if (getSecret(sid)) {
          deleteSecret(sid);
          setHasKey(false);
          setNotice('接続先オリジンが変更されたため、安全のため登録済み API キーをクリアしました。必要に応じて再登録してください。');
        }
      }
    }
    const nextPresets = config.presets.map((p) =>
      p.id === activePreset.id ? { ...p, ...patch } : p,
    );
    commitConfig({ ...config, presets: nextPresets });
  };

  const vaultLocked = hasEncryptedVault() && !isVaultUnlocked();

  const handleSaveApiKey = () => {
    if (!activePreset) return;
    if (vaultLocked) {
      setError('暗号化保管庫がロックされています。LLM設定からロック解除してから API キーを登録してください。');
      return;
    }
    const trimmed = apiKeyInput.trim();
    const sid = asrSecretId(activePreset.id);
    if (!trimmed) {
      deleteSecret(sid);
      setHasKey(false);
      setNotice('API キーを削除しました。');
      return;
    }
    const origin = normalizeOrigin(activePreset.baseUrl);
    if (!origin) {
      setError('先に有効なエンドポイント URL を入力してから API キーを登録してください。');
      return;
    }
    setSessionSecret(sid, trimmed, origin);
    setApiKeyInput('');
    setHasKey(true);
    setError('');
    setNotice('API キーを暗号化保管庫（セッションメモリ）へ登録しました。永続化は LLM設定のボールト保存から行えます。');
  };

  const handleStartRecording = async () => {
    if (startingRecord || recording) return;
    setError('');
    setNotice('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('このブラウザ環境ではマイク録音を利用できません。音声ファイルを選択してください。');
      return;
    }
    const gen = ++recordGenRef.current;
    setStartingRecord(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (gen !== recordGenRef.current) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      streamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const rec = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (gen === recordGenRef.current && ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };
      rec.onstop = () => {
        if (streamRef.current === stream) {
          for (const t of stream.getTracks()) t.stop();
          streamRef.current = null;
        }
        if (gen !== recordGenRef.current) {
          chunksRef.current = [];
          return;
        }
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        chunksRef.current = [];
        if (blob.size > 0) {
          setLoadedAudio(blob, `mic_${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}.webm`);
        }
      };
      rec.start();
      setRecordSec(0);
      setStartingRecord(false);
      setRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSec((s) => s + 1);
      }, 1000);
    } catch (e) {
      if (gen !== recordGenRef.current) return;
      stopRecordingStream(true);
      setError(
        e instanceof Error && e.message
          ? `マイク録音を開始できませんでした: ${e.message}`
          : 'マイク録音を開始できませんでした。ブラウザのマイク権限を確認してください。',
      );
    }
  };

  const handleRunTranscribe = async () => {
    if (!open || busy || !audioBlob || !activePreset) return;
    const settled = await settle();
    if (settled !== 'same') { if (settled === 'changed') setError(SETTING_CHANGED); return; }
    setBusy(true);
    setError('');
    setNotice('');
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const origin = normalizeOrigin(activePreset.baseUrl);
      const apiKey = origin ? (getSecret(asrSecretId(activePreset.id), origin) ?? '') : '';
      const res = await transcribeAudio(
        activePreset,
        apiKey,
        {
          audioBlob,
          filename: audioName || 'audio.wav',
          language: activePreset.language,
          prompt: hintPrompt,
        },
        ac.signal,
      );
      setTranscript(res.text);
      setNotice(
        res.text
          ? `文字起こしが完了しました（${(res.elapsedMs / 1000).toFixed(1)}秒）。`
          : '文字起こし結果は空でした。音声内容や言語設定を確認してください。',
      );
    } catch (e) {
      if (ac.signal.aborted) {
        setNotice('文字起こしを中止しました。');
      } else {
        setError(e instanceof Error ? e.message : '文字起こしに失敗しました。');
      }
    } finally {
      if (abortRef.current === ac) abortRef.current = null;
      setBusy(false);
    }
  };

  const handleInsertToChat = () => {
    const text = transcript.trim();
    if (!text) return;
    useViewerStore.setState((state) => ({
      pendingComposerDraft: {
        text,
        seq: (state.pendingComposerDraft?.seq ?? 0) + 1,
      },
    }));
    setNotice('チャット入力欄へ下書き挿入しました。');
    onClose();
  };

  const handleInsertToEditor = () => {
    const text = transcript.trim();
    if (!text || !onInsertText) return;
    onInsertText(text);
    setNotice('本文へ反映しました。');
    onClose();
  };

  const handleCopy = async () => {
    const text = transcript.trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setNotice('クリップボードへコピーしました。');
    } catch {
      setError('クリップボードへコピーできませんでした。テキスト欄から直接コピーしてください。');
    }
  };

  const panelStyle: React.CSSProperties = pos
    ? {
        position: 'fixed',
        left: pos.x,
        top: pos.y,
        zIndex: 5200,
        width: minimized ? 'min(320px, calc(100vw - 16px))' : 'min(540px, calc(100vw - 16px))',
        maxHeight: '86dvh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--fuf-surface)',
        border: '1px solid var(--fuf-border)',
        borderTop: '2px solid var(--fuf-accent)',
        borderRadius: 12,
        color: 'var(--fuf-text)',
        fontSize: 13,
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.45)',
      }
    : {
        position: 'fixed',
        left: '50%',
        top: '50%',
        transform: 'translate(-50%, -50%)',
        zIndex: 5200,
        width: minimized ? 'min(320px, calc(100vw - 16px))' : 'min(540px, calc(100vw - 16px))',
        maxHeight: '86dvh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        background: 'var(--fuf-surface)',
        border: '1px solid var(--fuf-border)',
        borderTop: '2px solid var(--fuf-accent)',
        borderRadius: 12,
        color: 'var(--fuf-text)',
        fontSize: 13,
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.45)',
      };

  const headerIconBtnStyle: React.CSSProperties = {
    width: 28,
    height: 28,
    padding: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    border: '1px solid var(--fuf-border)',
    background: 'var(--fuf-surface2)',
    color: 'var(--fuf-text)',
    cursor: 'pointer',
  };

  const modalNode = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="音声から文字起こし"
      data-asr-modal
      data-asr-minimized={minimized ? 'true' : 'false'}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      style={panelStyle}
    >
      <div
        data-asr-drag-handle
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          if ((e.target as HTMLElement).closest('button')) return;
          const rect = panelRef.current?.getBoundingClientRect();
          if (!rect) return;
          setPos(clampPos(rect.left, rect.top));
          dragRef.current = { id: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore synthetic pointer events
          }
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (!d || d.id !== e.pointerId) return;
          setPos(clampPos(e.clientX - d.dx, e.clientY - d.dy));
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '8px 10px 8px 14px',
          borderBottom: minimized ? 'none' : '1px solid var(--fuf-border)',
          cursor: 'grab',
          userSelect: 'none',
          gap: 6,
        }}
      >
        <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            🎙 音声から文字起こし（ASR）
          </span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <IconButton style={headerIconBtnStyle} icon="reset" label="位置を戻す" title="位置を戻す" onClick={resetPosition} />
          <IconButton
            style={headerIconBtnStyle}
            icon={minimized ? 'restore' : 'minimize'}
            label={minimized ? '元に戻す' : '最小化'}
            title={minimized ? '元に戻す' : '最小化'}
            aria-expanded={!minimized}
            onClick={() => setMinimized((v) => !v)}
          />
          <IconButton style={headerIconBtnStyle} icon="close" label="閉じる" title="閉じる" onClick={onClose} />
        </div>
      </div>

      {!minimized ? (
      <>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 14px',
            borderBottom: '1px solid var(--fuf-border)',
            background: 'var(--fuf-surface2)',
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            aria-pressed={tab === 'transcribe'}
            onClick={() => setTab('transcribe')}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: `1px solid ${tab === 'transcribe' ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
              background:
                tab === 'transcribe'
                  ? 'color-mix(in srgb, var(--fuf-accent) 20%, transparent)'
                  : 'transparent',
              color: tab === 'transcribe' ? 'var(--fuf-accent)' : 'var(--fuf-text)',
              fontWeight: tab === 'transcribe' ? 700 : 400,
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            🎙 文字起こし
          </button>
          <button
            type="button"
            aria-pressed={tab === 'config'}
            onClick={() => setTab('config')}
            style={{
              padding: '4px 10px',
              borderRadius: 6,
              border: `1px solid ${tab === 'config' ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
              background:
                tab === 'config'
                  ? 'color-mix(in srgb, var(--fuf-accent) 20%, transparent)'
                  : 'transparent',
              color: tab === 'config' ? 'var(--fuf-accent)' : 'var(--fuf-text)',
              fontWeight: tab === 'config' ? 700 : 400,
              cursor: 'pointer',
              fontSize: 12,
            }}
          >
            ⚙ 接続先・APIキー
          </button>
          <span style={{ flex: 1 }} />
          <select
            aria-label="文字起こし接続先プリセット"
            value={activePreset?.id ?? ''}
            onChange={(e) => commitConfig({ ...config, activePresetId: e.target.value })}
            style={{
              fontSize: 11,
              padding: '3px 6px',
              borderRadius: 6,
              border: '1px solid var(--fuf-border)',
              background: 'var(--fuf-surface)',
              color: 'var(--fuf-text)',
            }}
          >
            {config.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div
          style={{
            padding: '12px 14px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <SettingNote note={settingNote} />
          {error ? (
            <div
              role="alert"
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                border: '1px solid color-mix(in srgb, #e05252 60%, var(--fuf-border))',
                background: 'color-mix(in srgb, #e05252 14%, transparent)',
                color: 'var(--fuf-text)',
                fontSize: 12,
              }}
            >
              {error}
            </div>
          ) : null}
          {notice ? (
            <div
              role="status"
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: '1px solid var(--fuf-accent)',
                background: 'color-mix(in srgb, var(--fuf-accent) 12%, transparent)',
                color: 'var(--fuf-text)',
                fontSize: 12,
              }}
            >
              {notice}
            </div>
          ) : null}

          {tab === 'transcribe' ? (
            <>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) setLoadedAudio(f, f.name);
                }}
                style={{
                  border: '1px dashed var(--fuf-border)',
                  borderRadius: 8,
                  padding: '10px 12px',
                  background: 'var(--fuf-surface2)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--fuf-prose)' }}>
                  音声ファイル（MP3 / WAV / OGG / M4A / FLAC / WebM・最大25MB）をドロップ・選択するか、マイクで録音できます。
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    disabled={busy || recording}
                    onClick={() => fileInputRef.current?.click()}
                    style={{
                      padding: '5px 10px',
                      borderRadius: 6,
                      border: '1px solid var(--fuf-border)',
                      background: 'var(--fuf-surface)',
                      color: 'var(--fuf-text)',
                      cursor: 'pointer',
                      fontSize: 12,
                    }}
                  >
                    📂 音声ファイルを選択
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac,.webm"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) setLoadedAudio(f, f.name);
                      e.target.value = '';
                    }}
                  />
                  {recording ? (
                    <button
                      type="button"
                      onClick={() => stopRecordingStream(false)}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 6,
                        border: '1px solid #e05252',
                        background: 'color-mix(in srgb, #e05252 24%, transparent)',
                        color: 'var(--fuf-text)',
                        cursor: 'pointer',
                        fontSize: 12,
                        fontWeight: 700,
                      }}
                    >
                      ■ 録音停止（{recordSec}秒）
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || startingRecord}
                      onClick={() => void handleStartRecording()}
                      style={{
                        padding: '5px 10px',
                        borderRadius: 6,
                        border: '1px solid var(--fuf-border)',
                        background: 'var(--fuf-surface)',
                        color: 'var(--fuf-text)',
                        cursor: busy || startingRecord ? 'not-allowed' : 'pointer',
                        fontSize: 12,
                      }}
                    >
                      {startingRecord ? '⏳ マイク許可待ち…' : '🔴 マイクで録音'}
                    </button>
                  )}
                  {audioName ? (
                    <span style={{ fontSize: 11, color: 'var(--fuf-accent)' }}>{audioName}</span>
                  ) : null}
                </div>
                {audioUrl ? (
                  <audio controls src={audioUrl} style={{ width: '100%', height: 34 }} />
                ) : null}
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>固有名詞・文脈ヒント（任意）</span>
                <input
                  type="text"
                  value={hintPrompt}
                  disabled={busy}
                  placeholder="例: 登場人物名や専門用語（アトラメント、ヤンタリ など）"
                  onChange={(e) => setHintPrompt(e.target.value)}
                  style={{
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: '1px solid var(--fuf-border)',
                    background: 'var(--fuf-surface2)',
                    color: 'var(--fuf-text)',
                    fontSize: 12,
                  }}
                />
              </label>

              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  data-asr-run
                  disabled={!audioBlob || recording}
                  onClick={() => (busy ? abortRef.current?.abort() : void handleRunTranscribe())}
                  style={{
                    padding: '7px 14px',
                    borderRadius: 7,
                    border: '1px solid var(--fuf-accent)',
                    background: 'var(--fuf-accent)',
                    color: 'var(--fuf-bg)',
                    fontWeight: 700,
                    cursor: !audioBlob || recording ? 'not-allowed' : 'pointer',
                    opacity: !audioBlob || recording ? 0.55 : 1,
                    fontSize: 12,
                  }}
                >
                  {busy ? '■ 中止' : '🎙 文字起こしを実行'}
                </button>
                <small style={{ color: 'var(--fuf-prose)', fontSize: 11 }}>
                  接続先: {activePreset?.baseUrl || '未設定'}
                </small>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>文字起こし結果（編集可）</span>
                <textarea
                  rows={5}
                  value={transcript}
                  data-asr-output
                  placeholder="ここに文字起こし結果が表示されます…"
                  onChange={(e) => setTranscript(e.target.value)}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 7,
                    border: '1px solid var(--fuf-border)',
                    background: 'var(--fuf-surface2)',
                    color: 'var(--fuf-text)',
                    fontSize: 13,
                    resize: 'vertical',
                  }}
                />
              </label>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  disabled={!transcript.trim()}
                  onClick={() => void handleCopy()}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--fuf-border)',
                    background: 'var(--fuf-surface2)',
                    color: 'var(--fuf-text)',
                    cursor: transcript.trim() ? 'pointer' : 'not-allowed',
                    fontSize: 12,
                  }}
                >
                  📋 コピー
                </button>
                <button
                  type="button"
                  data-asr-insert-chat
                  disabled={!transcript.trim()}
                  onClick={handleInsertToChat}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: '1px solid var(--fuf-accent)',
                    background: 'color-mix(in srgb, var(--fuf-accent) 18%, transparent)',
                    color: 'var(--fuf-accent)',
                    fontWeight: 700,
                    cursor: transcript.trim() ? 'pointer' : 'not-allowed',
                    fontSize: 12,
                  }}
                >
                  💬 チャット入力欄へ挿入
                </button>
                {onInsertText ? (
                  <button
                    type="button"
                    data-asr-insert-editor
                    disabled={!transcript.trim()}
                    onClick={handleInsertToEditor}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--fuf-accent)',
                      background: 'var(--fuf-accent)',
                      color: 'var(--fuf-bg)',
                      fontWeight: 700,
                      cursor: transcript.trim() ? 'pointer' : 'not-allowed',
                      fontSize: 12,
                    }}
                  >
                    📝 {insertLabel}
                  </button>
                ) : null}
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>エンドポイント URL（OpenAI Whisper 互換）</span>
                <input
                  type="text"
                  value={activePreset?.baseUrl ?? ''}
                  placeholder="http://127.0.0.1:8000/v1/audio/transcriptions"
                  onChange={(e) => updateActivePreset({ baseUrl: e.target.value })}
                  style={{
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: '1px solid var(--fuf-border)',
                    background: 'var(--fuf-surface2)',
                    color: 'var(--fuf-text)',
                    fontSize: 12,
                  }}
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 8 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  <span>モデル名</span>
                  <input
                    type="text"
                    value={activePreset?.model ?? ''}
                    placeholder="whisper-1 / large-v3-turbo"
                    onChange={(e) => updateActivePreset({ model: e.target.value })}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--fuf-border)',
                      background: 'var(--fuf-surface2)',
                      color: 'var(--fuf-text)',
                      fontSize: 12,
                    }}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                  <span>言語コード</span>
                  <input
                    type="text"
                    value={activePreset?.language ?? ''}
                    placeholder="ja（空で自動）"
                    onChange={(e) => updateActivePreset({ language: e.target.value })}
                    style={{
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--fuf-border)',
                      background: 'var(--fuf-surface2)',
                      color: 'var(--fuf-text)',
                      fontSize: 12,
                    }}
                  />
                </label>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                <span>
                  API キー（暗号化保管庫・{hasKey ? '登録済み' : '未登録 / ローカルは不要'}）
                </span>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="password"
                    value={apiKeyInput}
                    disabled={vaultLocked}
                    placeholder={
                      vaultLocked
                        ? '暗号化保管庫がロック中です（LLM設定から解除してください）'
                        : hasKey
                          ? '新しいキーで上書き（空で登録を押すと削除）'
                          : 'sk-...'
                    }
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    style={{
                      flex: 1,
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--fuf-border)',
                      background: 'var(--fuf-surface2)',
                      color: 'var(--fuf-text)',
                      fontSize: 12,
                    }}
                  />
                  <button
                    type="button"
                    disabled={vaultLocked}
                    onClick={handleSaveApiKey}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 6,
                      border: '1px solid var(--fuf-accent)',
                      background: 'color-mix(in srgb, var(--fuf-accent) 18%, transparent)',
                      color: 'var(--fuf-accent)',
                      fontWeight: 700,
                      cursor: vaultLocked ? 'not-allowed' : 'pointer',
                      opacity: vaultLocked ? 0.55 : 1,
                      fontSize: 12,
                    }}
                  >
                    登録
                  </button>
                </div>
                <small style={{ color: 'var(--fuf-prose)', fontSize: 11 }}>
                  API キーは localStorage に保存されず、安全な暗号化保管庫（secretVault）のみで管理されます。
                </small>
              </div>
            </div>
          )}
        </div>
      </>
      ) : null}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalNode, document.body) : modalNode;
};

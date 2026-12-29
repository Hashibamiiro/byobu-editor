import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { currentPendingBackdrop, useViewerStore } from '../../store/useViewerStore';
import { t, useLanguage } from '../../i18n/runtime';
import { LlmSettingsFeature } from '../lazyFeatures';
import { AsrTranscribeModal } from '../AsrTranscribeModal';
import './chatComposer.css';
import '../backdropEditor.css';

export const ChatComposer: React.FC = () => {
  const {
    llmConfig,
    updateLlmConfig,
    chatGenerating,
    chatElapsedMs,
    sessions,
    activeSession,
    selectSession,
    createChatSession,
    deleteChatSession,
    sendChatMessage,
    abortChatGeneration,
    setOverlayMode,
    pendingComposerDraft,
    consumeComposerDraft,
    setComposerText,
    exportChatLog,
    setChatScript,
  } = useViewerStore();

  const lang = useLanguage();
  const pendingBackdrop = useViewerStore(currentPendingBackdrop);
  const cancelPendingBackdrop = useViewerStore((s) => s.cancelPendingBackdrop);
  // The draft lives in the store alone: the roster may replace this view at any
  // moment, even while a message is being saved.
  const draft = useViewerStore((s) => s.composerText);
  const hasScript = useViewerStore((s) => !!s.activeCartridge?.card.data.extensions?.byobu?.lines?.length);
  const started = !!activeSession?.messages.length;
  const given = started ? activeSession?.scriptContext : undefined;
  const [menuOpen, setMenuOpen] = useState(false);
  const [asrOpen, setAsrOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const composingRef = useRef(false);

  const activePreset =
    llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ?? llmConfig.presets[0];
  const presetLabel = activePreset
    ? activePreset.model
      ? `${activePreset.name} · ${activePreset.model}`
      : activePreset.name
    : 'LLM未設定';

  // The menu opens above its button; on a phone, neither side has room for all of it.
  const popoverRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const place = () => {
      const menu = popoverRef.current, wrap = menuWrapRef.current;
      const pane = wrap?.closest('.byobu-chat-mode-wrap')?.getBoundingClientRect();
      if (!menu || !wrap || !pane) return;
      const button = wrap.getBoundingClientRect();
      menu.style.maxHeight = `${Math.max(120, Math.min(window.innerHeight * 0.55, button.top - Math.max(0, pane.top) - 14))}px`;
      menu.style.right = `${Math.min(0, button.right - Math.max(0, pane.left) - menu.offsetWidth - 8)}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menuWrapRef.current!.closest('.byobu-chat-mode-wrap') ?? document.body);
    window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, [menuOpen, lang]);

  const autoResize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const maxPx = Math.max(120, Math.round(window.innerHeight * 0.4));
    el.style.height = `${Math.min(el.scrollHeight, maxPx)}px`;
  };

  useLayoutEffect(() => {
    autoResize();
  }, [draft]);

  // Receive draft action text inserted from InteractiveBoardView / WorldAxisBar (safe default)
  useEffect(() => {
    if (!pendingComposerDraft) return;
    consumeComposerDraft(pendingComposerDraft.seq);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, [pendingComposerDraft, consumeComposerDraft]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  const preloadLlm = () => {
    LlmSettingsFeature.preload();
  };

  const openLlmSettings = (fromMenu = false) => {
    if (fromMenu) {
      menuBtnRef.current?.focus();
    }
    setMenuOpen(false);
    preloadLlm();
    useViewerStore.getState().openLlmSettings();
  };

  const openDisplaySettings = () => {
    menuBtnRef.current?.focus();
    setMenuOpen(false);
    setOverlayMode('settings');
  };

  const handleSend = () => {
    const text = draft.trim();
    if (!text || chatGenerating) return;
    void sendChatMessage(text);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    if (e.nativeEvent.isComposing || composingRef.current || e.keyCode === 229) return;
    e.preventDefault();
    handleSend();
  };

  const elapsedLabel = `${(Math.max(0, chatElapsedMs) / 1000).toFixed(1)}s`;

  return (
    <div className="byobu-chat-composer" role="region" aria-label="チャット入力">
      <textarea
        ref={textareaRef}
        className="byobu-chat-input"
        rows={1}
        value={draft}
        placeholder="メッセージを入力…（Enterで送信 / Shift+Enterで改行）"
        aria-label="チャットメッセージ入力"
        onChange={(e) => {
          setComposerText(e.target.value);
          // Emptying the box withdraws the board action, and its backdrop with it.
          if (!e.target.value.trim() && pendingBackdrop) cancelPendingBackdrop();
        }}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        onKeyDown={handleKeyDown}
      />

      {/* Below the text, so a long draft can never push it out of sight. */}
      {pendingBackdrop ? (
        <div className="byobu-chat-backdrop" data-pending-backdrop={pendingBackdrop.itemId} role="status">
          <span data-i18n-ignore>{t(pendingBackdrop.placeOnly ? '送信すると移動します：{0}' : '送信すると舞台の背景が変わります：{0}', [pendingBackdrop.label], lang)}</span>
          <button type="button" aria-label={pendingBackdrop.placeOnly ? '移動を取り消す' : '背景の変更を取り消す'} title={pendingBackdrop.placeOnly ? '移動を取り消す' : '背景の変更を取り消す'} onClick={cancelPendingBackdrop}>×</button>
        </div>
      ) : null}

      <div className="byobu-chat-toolbar">
        <button
          type="button"
          className="byobu-chat-preset-pill"
          title={`LLM設定を開く（現在: ${presetLabel}）`}
          onPointerEnter={preloadLlm}
          onPointerDown={preloadLlm}
          onFocus={preloadLlm}
          onClick={() => openLlmSettings(false)}
        >
          {presetLabel}
        </button>

        {chatGenerating ? (
          <span className="byobu-chat-elapsed" role="status" aria-live="polite">
            {elapsedLabel}
          </span>
        ) : null}

        <span className="byobu-chat-spacer" />

        <button
          type="button"
          className="byobu-chat-tts-toggle"
          data-chat-asr-open
          aria-label="音声から文字起こし"
          title="音声ファイル・マイクから文字起こし"
          onClick={() => setAsrOpen(true)}
        >
          🎙
        </button>

        <button
          type="button"
          className="byobu-chat-tts-toggle"
          aria-pressed={llmConfig.autoSpeak}
          title={llmConfig.autoSpeak ? '自動読み上げ ON（クリックでOFF）' : '自動読み上げ OFF（クリックでON）'}
          onClick={() => updateLlmConfig({ ...llmConfig, autoSpeak: !llmConfig.autoSpeak })}
        >
          🔊 自動
        </button>

        <div className="byobu-chat-menu-wrap" ref={menuWrapRef}>
          <button
            ref={menuBtnRef}
            type="button"
            className="byobu-chat-menu-btn"
            aria-label="チャットメニュー"
            aria-expanded={menuOpen}
            title="チャットメニュー"
            onClick={() => setMenuOpen((v) => !v)}
          >
            ≡
          </button>

          {menuOpen ? (
            <div ref={popoverRef} className="byobu-chat-popover" role="menu" aria-label="チャット操作メニュー">
              <button
                type="button"
                role="menuitem"
                className="byobu-chat-popover-item"
                onClick={() => {
                  setMenuOpen(false);
                  void createChatSession();
                }}
              >
                <span>＋ 新しいチャット</span>
              </button>

              {sessions.length > 0 ? (
                <>
                  <div className="byobu-chat-popover-sep" />
                  <div className="byobu-chat-popover-label">チャット履歴</div>
                  {sessions.map((s, i) => {
                    const isCurrent = activeSession?.id === s.id;
                    return (
                      <div key={s.id} className="byobu-chat-session-row">
                        <button
                          type="button"
                          className="byobu-chat-session-btn"
                          data-active={isCurrent || undefined}
                          title={s.title || `チャット ${i + 1}`}
                          onClick={() => {
                            setMenuOpen(false);
                            void selectSession(s.id);
                          }}
                        >
                          {s.title || `チャット ${i + 1}`}
                        </button>
                        <button
                          type="button"
                          className="byobu-chat-session-save"
                          data-chat-log-save={s.id}
                          aria-label={t('「{0}」をファイルに保存', [s.title || `チャット ${i + 1}`], lang)}
                          title="このチャットをファイルに保存"
                          onClick={() => void exportChatLog(s.id)}
                        >
                          保存
                        </button>
                        <button
                          type="button"
                          className="byobu-chat-session-del"
                          aria-label={`${s.title || `チャット ${i + 1}`}を削除`}
                          title="このチャットを削除"
                          onClick={() => {
                            if (window.confirm(`「${s.title || `チャット ${i + 1}`}」を削除しますか？`)) {
                              void deleteChatSession(s.id);
                            }
                          }}
                        >
                          ✕
                        </button>
                      </div>
                    );
                  })}
                </>
              ) : null}

              {(hasScript || given) ? (
                <>
                  <div className="byobu-chat-popover-sep" />
                  <div className="byobu-chat-popover-label">AIに渡す台本</div>
                  <div className="byobu-chat-script" data-chat-script={given ? given.lines : 0}>
                    <span>
                      {given
                        ? t('{0}行を控えています。長いときは後ろ側だけを送ります', [given.lines], lang)
                        : started || llmConfig.scriptContext === false || activeSession?.scriptContextOff
                          ? '渡していません'
                          : '最初の発言のときに、今の台本を渡します'}
                    </span>
                    {given ? (
                      <details data-chat-script-text>
                        <summary>中身を見る</summary>
                        <pre data-i18n-ignore>{given.text}</pre>
                      </details>
                    ) : null}
                    {(started || given) ? (
                      <span className="byobu-chat-script-actions">
                        {hasScript && started ? <button type="button" data-chat-script-update disabled={chatGenerating} title="今の台本の本文に差し替えます"
                          onClick={() => void setChatScript(true)}>
                          {given ? '今の台本に更新' : '今の台本を渡す'}
                        </button> : null}
                        {given ? (
                          <button type="button" data-chat-script-remove disabled={chatGenerating} onClick={() => void setChatScript(false)}>外す</button>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                </>
              ) : null}

              <div className="byobu-chat-popover-sep" />

              <button
                type="button"
                role="menuitem"
                className="byobu-chat-popover-item"
                onPointerEnter={preloadLlm}
                onFocus={preloadLlm}
                onClick={() => openLlmSettings(true)}
              >
                <span>LLM設定・APIキー</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="byobu-chat-popover-item"
                onClick={openDisplaySettings}
              >
                <span>フォント・表示設定</span>
              </button>
            </div>
          ) : null}
        </div>

        {chatGenerating ? (
          <button
            type="button"
            className="byobu-chat-send-btn"
            data-generating="true"
            aria-label="生成を停止"
            title="生成を停止"
            onClick={() => abortChatGeneration()}
          >
            ■
          </button>
        ) : (
          <button
            type="button"
            className="byobu-chat-send-btn"
            aria-label="送信"
            title="送信（Enter）"
            disabled={!draft.trim()}
            onClick={handleSend}
          >
            ➤
          </button>
        )}
      </div>
      <AsrTranscribeModal open={asrOpen} onClose={() => setAsrOpen(false)} />
    </div>
  );
};

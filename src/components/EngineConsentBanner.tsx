import React from 'react';
import { useViewerStore } from '../store/useViewerStore';

/**
 * Per-work device-local consent banner for works carrying `extensions.byobuEngine`.
 * Default is ALWAYS off until the user explicitly opts in on this device.
 */
export const EngineConsentBanner: React.FC = () => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const engineConsentStatus = useViewerStore((s) => s.engineConsentStatus);
  const setEngineConsent = useViewerStore((s) => s.setEngineConsent);

  if (!activeCartridge || engineConsentStatus !== 'prompt') return null;

  return (
    <div
      role="region"
      aria-label="カスタム Lua エンジンの実行確認"
      data-engine-consent-banner
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 14,
        transform: 'translateX(-50%)',
        zIndex: 120,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 10,
        maxWidth: 'min(92vw, 680px)',
        padding: '10px 14px',
        borderRadius: 12,
        background: 'var(--fuf-surface2)',
        border: '1px solid color-mix(in srgb, var(--fuf-accent) 55%, var(--fuf-border))',
        boxShadow: '0 8px 28px rgba(0,0,0,0.42)',
        color: 'var(--fuf-text)',
        fontSize: 12.5,
      }}
    >
      <span style={{ flex: '1 1 280px', lineHeight: 1.45 }}>
        🧩 この作品にはカスタム Lua スクリプト（<code>byobuEngine</code>）が含まれています。
        隔離されたサンドボックス（Web Worker・ネットワーク不可）で有効にしますか？
      </span>
      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          className="llm-settings-btn llm-settings-btn--primary"
          data-engine-consent-allow
          onClick={() => void setEngineConsent(activeCartridge.id, true)}
        >
          ✔ 有効にする（この端末のみ）
        </button>
        <button
          type="button"
          className="llm-settings-btn"
          data-engine-consent-deny
          onClick={() => void setEngineConsent(activeCartridge.id, false)}
        >
          ✕ 無効のまま
        </button>
      </div>
    </div>
  );
};

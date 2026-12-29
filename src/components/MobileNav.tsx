import React from 'react';
import { getVar, nonEmpty } from '../core/varParser';
import { useViewerStore } from '../store/useViewerStore';
import { isLegacyFufCompat } from '../adapters/fuf/compat';
import { StatusPanel } from './LeftPane/StatusPanel';

interface MobileNavProps {
  swButtons: Array<[string, string]>;
}

export const MobileNav: React.FC<MobileNavProps> = ({ swButtons }) => {
  const { activeCartridge, activeSession, mobDrawer, setMobDrawer, getMergedVars, clothingConfirmed, clothingPreview, previewClothing, confirmClothing } = useViewerStore();
  const legacyFuf = isLegacyFufCompat(activeCartridge?.card, activeSession);
  const vars = getMergedVars();
  if (!legacyFuf) return null;
  const isGreeting = (activeSession?.messages.length ?? 0) === 0;
  const swho = getVar(vars, 'fuf_swho');
  const posPane = getVar(vars, 'fuf_pospane');
  const actPane = getVar(vars, 'fuf_actpane');

  const hasSw = swButtons.length>0 && !isGreeting && nonEmpty(swho);
  const hasAct = nonEmpty(posPane) || nonEmpty(actPane);
  const sw = clothingPreview?.charId === swho ? clothingPreview.code : clothingConfirmed[swho] || 'auto';
  const canConfirmClothing = !!clothingPreview && clothingPreview.charId === swho && clothingPreview.code !== (clothingConfirmed[swho] || 'auto');
  const swtn = getVar(vars, 'fuf_swtn', '対象');

  const sheetStyle: React.CSSProperties = {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 44,
    maxHeight: 'calc(100% - 54px)',
    overflowY: 'auto',
    zIndex: 55,
    background: 'rgba(15,14,22,0.96)',
    backdropFilter: 'blur(10px)',
    border: '1px solid rgba(255,255,255,0.24)',
    borderRadius: 10,
    padding: 8,
    boxShadow: '0 10px 28px rgba(0,0,0,0.78)',
  };

  return (
    <>
      {mobDrawer === 'panel' && legacyFuf ? (
        <div style={sheetStyle}>
          <StatusPanel />
        </div>
      ) : null}

      {mobDrawer === 'sw' && hasSw ? (
        <div style={sheetStyle}>
          <div className="fuf-sw" style={{ border: 'none', background: 'transparent', padding: 0 }}>
            <span className="swb">👤 {swtn}</span>
            {swButtons.map(([code, lbl]) => (
              <span
                key={code}
                className={`swb ${sw === code ? 'on' : ''}`}
                onClick={() => previewClothing(code)}
              >
                {lbl}
              </span>
            ))}
            <span
              className={`swb ${canConfirmClothing ? 'on' : ''}`}
              style={{ marginLeft: 'auto', opacity: canConfirmClothing ? 1 : 0.45, cursor: canConfirmClothing ? 'pointer' : 'default' }}
              onClick={() => { if (canConfirmClothing) confirmClothing(); }}
            >
              確定
            </span>
          </div>
        </div>
      ) : null}

      {mobDrawer === 'act' && hasAct ? (
        <div style={sheetStyle}>
          <div style={{ fontSize: 12, color: 'var(--fuf-prose)', lineHeight: 1.5 }}>
            <div>場面・進行度コントロール（Phase 3 で Lua と連動）</div>
            <div style={{ marginTop: 4 }}>{posPane.replace(/<[^>]+>/g, ' ')}</div>
            <div>{actPane.replace(/<[^>]+>/g, ' ')}</div>
          </div>
        </div>
      ) : null}

      <div
        data-mobile-nav="true"
        style={{
          position: 'absolute',
          right: 10,
          bottom: 10,
          zIndex: 70,
          display: 'inline-flex',
          alignItems: 'center',
          gap: 2,
          padding: 2,
          borderRadius: 999,
          background: 'rgba(14,13,20,0.88)',
          border: '1px solid rgba(255,255,255,0.26)',
          boxShadow: '0 4px 14px rgba(0,0,0,0.65)',
        }}
      >
        {(['panel', hasSw ? 'sw' : null, hasAct ? 'act' : null] as const)
          .filter((x): x is 'panel' | 'sw' | 'act' => x !== null)
          .map((key) => {
            const on = mobDrawer === key;
            const lbl = key === 'panel' ? 'パネル' : key === 'sw' ? '服装' : '動作';
            return (
              <span
                key={key}
                onClick={() => setMobDrawer(key)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  userSelect: 'none',
                  background: on ? 'rgba(176,141,63,0.95)' : 'transparent',
                  color: on ? '#121118' : '#ece9f2',
                }}
              >
                {lbl}
                {on ? ' ▾' : ''}
              </span>
            );
          })}
      </div>
    </>
  );
};
import {AssetImg} from '../../components/AssetImg';
import {getVar,nonEmpty} from '../../core/varParser';
import {RANK_ROBE_IMG} from './catalog';
import type { FufVars } from '../../types/fuf';
export function legacyView(vars:FufVars,tab:string,toggleSubTab:(tab:'app'|'inv'|'map'|'look')=>void){
  const renderSubView = () => {
    if (tab === 'map') {
      const bg = getVar(vars, 'fuf_bg');
      const lx = getVar(vars, 'fuf_locx', '65.3');
      const ly = getVar(vars, 'fuf_locy', '68.1');
      return (
        <div className="fuf-subview">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong>
              地図: {getVar(vars, 'fuf_locname')} ({getVar(vars, 'fuf_locarea')})
            </strong>
            <button
              type="button"
              onClick={() => toggleSubTab('map')}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid var(--fuf-border)',
                background: 'var(--fuf-surface2)',
                color: 'var(--fuf-text)',
                cursor: 'pointer',
              }}
            >
              ✕ 閉じる
            </button>
          </div>
          <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden' }}>
            <AssetImg name="seoul_map" style={{ width: '100%', display: 'block' }} showMissingBadge={false} />
            <span
              style={{
                position: 'absolute',
                left: `${lx}%`,
                top: `${ly}%`,
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: '#f6d88c',
                border: '2px solid #121118',
                transform: 'translate(-50%, -50%)',
                boxShadow: '0 0 8px rgba(246,216,140,0.9)',
              }}
            />
          </div>
          {nonEmpty(bg) ? (
            <div style={{ marginTop: 10, position: 'relative', borderRadius: 8, overflow: 'hidden' }}>
              <AssetImg name={bg} style={{ width: '100%', maxHeight: 160, objectFit: 'cover', display: 'block' }} />
              <div style={{ fontSize: 11, color: 'var(--fuf-prose)', marginTop: 4 }}>
                {getVar(vars, 'fuf_bgname')} / {getVar(vars, 'fuf_bgarea')}
              </div>
            </div>
          ) : null}
        </div>
      );
    }

    if (tab === 'look') {
      const pin = getVar(vars, 'fuf_lotuspin', 'off');
      const lookAsset =
        pin === 'off'
          ? 'taehyun_private_standing'
          : pin === 'suit'
            ? 'taehyun_suit_standing'
            : RANK_ROBE_IMG[getVar(vars, 'fuf_rank', '0')] || 'taehyun_suit_standing';
      return (
        <div className="fuf-subview" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
            <strong>主人公の外見</strong>
            <button
              type="button"
              onClick={() => toggleSubTab('look')}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid var(--fuf-border)',
                background: 'var(--fuf-surface2)',
                color: 'var(--fuf-text)',
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          </div>
          <AssetImg name={lookAsset} style={{ maxHeight: '72%', maxWidth: '100%', objectFit: 'contain' }} />
          <div style={{ marginTop: 8, fontSize: 12.5 }}>
            <b data-i18n-ignore>ヤンタリ</b> — <span style={{ color: 'var(--fuf-prose)' }}>{getVar(vars, 'fuf_myoutfit')}</span>
          </div>
        </div>
      );
    }

    if (tab === 'app' || tab === 'inv') {
      const isApp = tab === 'app';
      return (
        <div className="fuf-subview">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
            <strong>{isApp ? '聖命教 会員アプリ' : '所持品 (INVENTORY)'}</strong>
            <button
              type="button"
              onClick={() => toggleSubTab(isApp ? 'app' : 'inv')}
              style={{
                padding: '2px 8px',
                borderRadius: 6,
                border: '1px solid var(--fuf-border)',
                background: 'var(--fuf-surface2)',
                color: 'var(--fuf-text)',
                cursor: 'pointer',
              }}
            >
              ✕
            </button>
          </div>
          {isApp ? (
            <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
              <div>
                会員ランク: <b>{getVar(vars, 'fuf_rankname')}</b> / EUM: <b>{getVar(vars, 'fuf_eum')}</b>
              </div>
              <div style={{ marginTop: 8, color: 'var(--fuf-prose)' }}>
                {getVar(vars, 'fuf_appbody').replace(/<[^>]+>/g, ' ') || '（予定・予約データなし）'}
              </div>
            </div>
          ) : (
            <div style={{ fontSize: 12.5, lineHeight: 1.6 }}>
              <div>{getVar(vars, 'fuf_invbar')}</div>
              <div style={{ marginTop: 8, color: 'var(--fuf-prose)' }}>
                {getVar(vars, 'fuf_invbody').replace(/<[^>]+>/g, ' ') || '（所持品データなし）'}
              </div>
            </div>
          )}
        </div>
      );
    }

    return null;
  };

return renderSubView();
}

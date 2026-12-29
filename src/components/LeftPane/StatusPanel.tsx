import React from 'react';
import { getVar, nonEmpty, OPENING_META } from '../../core/varParser';
import { useViewerStore } from '../../store/useViewerStore';

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export const StatusPanel: React.FC = () => {
  const {
    fmIndex,
    overlayMode,
    getMergedVars,
    togglePanelFold,
    toggleSubTab,
    setOverlayMode,
  } = useViewerStore();

  const vars = getMergedVars();
  const fold = getVar(vars, 'fuf_fold', 'closed');
  const robe = getVar(vars, 'fuf_robe', '#6b7280');
  const markat = getVar(vars, 'fuf_markat', '-1');
  const tab = getVar(vars, 'fuf_tab');
  const meta = OPENING_META[String(fmIndex)] ?? OPENING_META['-1'];

  const timeStr = markat !== '-1' ? getVar(vars, 'fuf_time') : meta.time;
  const dateStr =
    markat !== '-1'
      ? `${getVar(vars, 'fuf_date')}（${getVar(vars, 'fuf_dow')}）・${getVar(vars, 'fuf_season')}`
      : meta.date;
  const locStr = markat !== '-1' ? getVar(vars, 'fuf_locname') : meta.loc;
  const areaStr = markat !== '-1' ? getVar(vars, 'fuf_locarea') : meta.area;

  const susp = getVar(vars, 'fuf_susp', '0');
  const promopct = getVar(vars, 'fuf_promopct', '0');
  const faith = getVar(vars, 'fuf_faith', '0');
  const scenerow = stripHtmlTags(getVar(vars, 'fuf_scenerow'));
  const affchips = stripHtmlTags(getVar(vars, 'fuf_affchips'));
  const scene = getVar(vars, 'fuf_scene');

  return (
    <div
      className={`fufp ${fold}`}
      style={{ '--a': robe } as React.CSSProperties}
    >
      <div className="hd" onClick={togglePanelFold} title="クリックで開閉 (S)">
        <div className="r">
          <span>
            <span className="dot" />
            <span className="rank">{getVar(vars, 'fuf_rankname', '会員')}</span>
            {nonEmpty(getVar(vars, 'fuf_house')) ? (
              <span className="house">{getVar(vars, 'fuf_house')}</span>
            ) : null}
          </span>
          <span>
            <span className="k">Eum</span>
            <span className="v">{getVar(vars, 'fuf_eum', '0')}</span>
          </span>
          <span>
            <span className="k">Bul</span>
            <span className="v">{getVar(vars, 'fuf_bul', '0')}</span>
          </span>
          <span className="day">
            <span className="tm">{timeStr}</span>
            {dateStr}
          </span>
        </div>
        <div className="r2">
          <span>
            <span className="k">現在地</span>
            <span className="v">{locStr}</span>
            <span className="area">{areaStr}</span>
          </span>
          {nonEmpty(getVar(vars, 'fuf_dutyshort')) ? (
            <span style={{ marginLeft: 'auto' }}>
              <span className="k">当番</span>
              <span className="v">{getVar(vars, 'fuf_dutyshort')}</span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="togrow">
        <span
          className={`tog ${overlayMode === 'settings' ? 'on' : ''}`}
          onClick={() => setOverlayMode(overlayMode === 'settings' ? '' : 'settings')}
        >
          設定
        </span>
        <span
          className={`tog ${tab === 'look' ? 'on' : ''}`}
          onClick={() => toggleSubTab('look')}
        >
          外見
        </span>
        <span
          className={`tog ${tab === 'inv' ? 'on' : ''}`}
          onClick={() => toggleSubTab('inv')}
        >
          所持品
        </span>
        <span
          className={`tog ${tab === 'app' ? 'on' : ''}`}
          onClick={() => toggleSubTab('app')}
        >
          アプリ
        </span>
        <span
          className={`tog ${tab === 'map' ? 'on' : ''}`}
          onClick={() => toggleSubTab('map')}
        >
          地図
        </span>
      </div>

      <div className="more">
        {scenerow ? (
          <div>
            <span className="k">この場</span>
            <span className="v">{scenerow}</span>
          </div>
        ) : null}
        <div className="cols">
          <div>
            <div>
              <span className="k">昇格</span>
              <span>{susp} / 20</span>
              <div className="bar">
                <i style={{ width: `${promopct}%` }} />
              </div>
            </div>
            <div style={{ marginTop: 6 }}>
              <span className="k">抵抗</span>
              <span>{faith} / 100</span>
              <div className="bar">
                <i style={{ width: `${faith}%` }} />
              </div>
            </div>
          </div>
          <div>
            <div className="k">好意</div>
            <div className="chips">
              {affchips ? <span className="chip">{affchips}</span> : <span className="k">-</span>}
            </div>
          </div>
        </div>
        {nonEmpty(getVar(vars, 'fuf_sujin')) || nonEmpty(scene) ? (
          <div style={{ fontSize: 11 }}>
            <span className="k" data-i18n-ignore>プルプラ</span>
            <span className="v">{getVar(vars, 'fuf_sujin')}</span>
            {nonEmpty(scene) ? (
              <>
                {'　'}
                <span className="k">場面</span>
                <span className="v">{scene}</span>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
};

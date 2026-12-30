import {changeLayout,defaults,useLayout} from '../hooks/useIsMobile';
import React, { useEffect, useRef, useState } from 'react';
import { THEME_ORDER, THEMES,customPalette,applyThemeToDocument,isLightColor,type ThemePalette } from '../core/themes';
import { getEffectiveCropX, getVar, nonEmpty, normalizeCropKey, useOpeningCg } from '../core/varParser';
import { MAX_STAGE_ACTORS } from '../core/castManager';
import { useViewerStore } from '../store/useViewerStore';
import { IconButton } from './IconControls';
import { RangeInput } from './RangeInput';
import { TtsSettingsSection } from './TtsSettingsSection';
import { PwaSettings } from './PwaParts';
import { setLiveAnyway, setLiveSprites, useLiveChoice } from '../store/liveMotion';
import { liveNow } from '../core/liveSprite';
import { LanguageSelect, t, useLanguage } from '../i18n/runtime';

/** What is really going on: whether nothing moves on purpose, or because it cannot. */
function LiveNow({ on, calm }: { on: boolean; calm: boolean }) {
  const lang = useLanguage(), [now, setNow] = useState(liveNow);
  useEffect(() => { const timer = window.setInterval(() => setNow(liveNow()), 500); return () => window.clearInterval(timer); }, []);
  return <div data-live-now data-i18n-ignore role="status">{!on ? '' : t(
    calm ? '端末の「視差効果を減らす」設定や省電力のため、今は動かしていません。'
      : !now.works ? 'この端末のブラウザでは動かせないため（WebGLなし）、静止画で表示しています。'
      : now.figures ? 'いま {0} 人の立ち絵が動いています。' : 'いま動いている立ち絵はありません。', [now.figures], lang)}</div>;
}

export const SettingsModal: React.FC<{onFull:()=>void;resetSplit:()=>void}> = ({onFull,resetSplit}) => {
  const layout=useLayout();
  const live=useLiveChoice();
  useLanguage();
  const [colors,showColors]=useState(customPalette);
  const [previous,remember]=useState<ThemePalette|null>(null);
  function changeColors(next:ThemePalette){
    try{localStorage.setItem('byobu.customColors',JSON.stringify(next))}catch{alert('このブラウザで配色を保存できません。');return}
    remember(colors);showColors(next);applyThemeToDocument('Default');if(prefs.theme!=='Default')void setTheme('Default');
  }
  const labels={bg:'背景',surface:'パネル',surface2:'選択行',border:'境界線',text:'文字',accent:'アクセント',prose:'地の文'};

  const {
    overlayMode,
    activeSession, nativeStage,
    prefs,
    getMergedVars,
    setOverlayMode,
    setTheme,
    setBundleActTabs,
    setTtsConfig,
    setCropX,
    resetCropX,
    resetAllCropX,
    exportAllData,
    importAllData,
    deleteAll,
  } = useViewerStore();
  const backupInputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const testEpoch = useRef(0);
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  useEffect(() => {
    testEpoch.current++;
  }, [overlayMode]);
  useEffect(() => {
    let alive = true;
    navigator.storage?.persisted?.().then((v) => { if (alive) setStoragePersisted(v); }).catch(() => { if (alive) setStoragePersisted(false); });
    return () => { alive = false; };
  }, []);
  React.useLayoutEffect(() => {
    if (overlayMode !== 'settings') return;
    const panel = panelRef.current;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () => panel
      ? [...panel.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter((el) => el.getClientRects().length > 0)
      : [];
    const first = focusable()[0];
    (first ?? panel)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.isComposing || !panel) return;
      const items = focusable();
      if (!items.length) { e.preventDefault(); panel.focus(); return; }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? lastItem : firstItem).focus();
      } else if (e.shiftKey && active === firstItem) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && active === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      requestAnimationFrame(() => { if (previousFocus?.isConnected) previousFocus.focus(); });
    };
  }, [overlayMode]);

  if (overlayMode !== 'settings') return null;

  const vars = getMergedVars();
  const isGreeting = !nativeStage && (activeSession?.messages.length ?? 0) === 0;
  const opening = useOpeningCg(vars);
  const scnt = parseInt(getVar(vars, 'fuf_scnt', '1'), 10) || 1;
  const customKeys = Object.keys(prefs.cropX);
  const activePalette = prefs.theme === 'Default' ? colors : THEMES[prefs.theme] ?? THEMES.Byobu;
  const shadeScheme = isLightColor(activePalette.bg) ? 'light' : 'dark';

  return (
    <div
      className="settings-shade"
      onClick={() => setOverlayMode('')}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: 'rgba(0,0,0,0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 14,
        colorScheme: shadeScheme,
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="UI設定"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 580,
          maxHeight: '88dvh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--fuf-surface)',
          border: '1px solid var(--fuf-border)',
          borderTop: '2px solid var(--fuf-accent)',
          borderRadius: 12,
          color: 'var(--fuf-text)',
          fontSize: 13,
          outline: 'none',
        }}
      >
        <div
          className="settings-head"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
            <span>⚙ UI設定</span>
          </div>
          <IconButton icon="close" label="閉じる" title="閉じる" onClick={() => setOverlayMode('')} />
        </div>

        <div
          style={{
            padding: '12px 14px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {/* 表示言語 */}
          <div
            style={{
              background: 'var(--fuf-surface2)',
              border: '1px solid var(--fuf-border)',
              borderRadius: 8,
              padding: '10px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 700 }}>表示言語</div>
              <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>UIの表示言語を切り替えます（再読み込み不要）。</div>
            </div>
            <LanguageSelect ariaLabel="表示言語" title="表示言語" testId="settings-language" />
          </div>

          <PwaSettings />

          {/* カラーテーマ */}
          <div
            style={{
              background: 'var(--fuf-surface2)',
              border: '1px solid var(--fuf-border)',
              borderRadius: 8,
              padding: '10px 12px',
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>カラーテーマ</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {THEME_ORDER.map((tn) => {
                const isSel = prefs.theme === tn;
                const sw = tn !== 'Default' ? THEMES[tn] : colors;
                return (
                  <button
                    key={tn}
                    type="button"
                    data-theme={tn}
                    aria-pressed={isSel}
                    onClick={() => void setTheme(tn)}
                    style={{
                      padding: '4px 9px',
                      minHeight: 44,
                      borderRadius: 5,
                      fontSize: 11,
                      fontFamily: 'inherit',
                      lineHeight: 1.2,
                      cursor: 'pointer',
                      touchAction: 'manipulation',
                      border: `1px solid ${isSel ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                      background: isSel ? 'color-mix(in srgb,var(--fuf-accent) 22%,transparent)' : 'color-mix(in srgb,var(--fuf-text) 9%,transparent)',
                      color: isSel ? 'var(--fuf-accent)' : 'var(--fuf-text)',
                      fontWeight: isSel ? 700 : 400,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                    }}
                  >
                    {sw ? (
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: sw.accent,
                          display: 'inline-block',
                        }}
                      />
                    ) : null}
                    {tn==='Default'?'Custom':tn}
                  </button>
                );
              })}
            </div>
            {prefs.theme==='Default'&&<div style={{background:colors.bg,color:colors.text,border:'1px solid var(--fuf-border)',padding:12,borderRadius:8,marginTop:10,fontSize:12}}>
              <label>配色のコピー元　<select aria-label="配色のコピー元" value="" onChange={e=>{const k=e.target.value as keyof typeof THEMES;if(THEMES[k])changeColors({...THEMES[k]})}}><option value="" disabled>テーマを選択</option>{Object.keys(THEMES).map(k=><option data-i18n-ignore key={k} value={k}>{k}</option>)}</select></label>
              <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(144px,1fr))',gap:8,margin:'12px 0'}}>
              {(Object.keys(labels) as (keyof ThemePalette)[]).map(k=><label key={k} style={{display:'flex',alignItems:'center',gap:5}}><input type="color" aria-label={labels[k]+'の色'} value={colors[k]} style={{width:38,height:32,padding:0}} onChange={e=>changeColors({...colors,[k]:e.target.value})}/><span>{labels[k]}<br/><code>{colors[k]}</code></span></label>)}
              </div>
              <button disabled={!previous} onClick={()=>previous&&changeColors(previous)}>直前の配色と交換</button> <button onClick={()=>changeColors({...THEMES.Byobu})}>Byobuに戻す</button>
              <div style={{marginTop:8}}>変更はこのブラウザに自動保存。作品には含まれません。</div>
            </div>}
          </div>

          {/* 立ち絵の動き */}
          <div style={{ background: 'var(--fuf-surface2)', border: '1px solid var(--fuf-border)', borderRadius: 8, padding: '10px 12px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, minHeight: 32, cursor: 'pointer' }}>
              <input type="checkbox" data-live-sprites checked={live.on} onChange={(e) => setLiveSprites(e.target.checked)} />
              <span>立ち絵を動かす（呼吸・まばたき・話すときの口）</span>
            </label>
            {live.calm ? (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minHeight: 32, cursor: 'pointer' }}>
                <input type="checkbox" data-live-anyway disabled={!live.on} checked={live.anyway} onChange={(e) => setLiveAnyway(e.target.checked)} />
                <span>端末で動きを減らしていても動かす</span>
              </label>
            ) : null}
            <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>
              <LiveNow on={live.on} calm={live.calm && !live.anyway} />
              <div>まばたきと口は、それぞれの差分がある表情だけで動きます。人物ごとの設定は人物管理にあります。</div>
            </div>
          </div>

          {/* 立ち絵 cropX */}
          <div
            style={{
              background: 'var(--fuf-surface2)',
              border: '1px solid var(--fuf-border)',
              borderRadius: 8,
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>立ち絵カットイン横位置 (--fx)</span>
              {customKeys.length > 0 ? (
                <button
                  type="button"
                  onClick={resetAllCropX}
                  style={{
                    padding: '3px 8px',
                    borderRadius: 5,
                    border: '1px solid var(--fuf-border)',
                    background: 'color-mix(in srgb,var(--fuf-text) 9%,transparent)',
                    color: 'var(--fuf-text)',
                    cursor: 'pointer',
                    fontSize: 11,
                  }}
                >
                  すべてリセット
                </button>
              ) : null}
            </div>

            {opening ? (
              <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>
                導入CG表示中は立ち絵枠がありません。
              </div>
            ) : (
              Array.from({ length: Math.min(scnt, MAX_STAGE_ACTORS) }, (_, idx) => {
                const slot = idx + 1;
                const sName = getVar(vars, `fuf_s${slot}`);
                if (!nonEmpty(sName)) return null;
                const ckey = normalizeCropKey(sName);
                const snm = getVar(vars, `fuf_snm${slot}`) || `枠 ${slot}`;
                const curFx = parseInt(getEffectiveCropX(vars, slot, prefs.cropX), 10) || 50;
                const hasCustom = Object.prototype.hasOwnProperty.call(prefs.cropX, ckey);

                return (
                  <div
                    key={slot}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: 'var(--fuf-surface)',
                      border: '1px solid var(--fuf-border)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <span style={{ fontWeight: 700, fontSize: 12 }} data-i18n-ignore={getVar(vars, `fuf_snm${slot}`) ? true : undefined}>{snm}</span>
                      <span style={{ color: 'var(--fuf-accent)', fontWeight: 700, fontSize: 12 }}>
                        {curFx}%{hasCustom ? ' ★' : ''}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <RangeInput
                        type="range"
                        min={0}
                        max={100}
                        value={curFx}
                        onChange={(e) => setCropX(slot, Number(e.target.value))}
                        style={{ flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => resetCropX(slot)}
                        style={{
                          padding: '2px 8px',
                          borderRadius: 5,
                          border: '1px solid var(--fuf-border)',
                          background: 'color-mix(in srgb,var(--fuf-text) 9%,transparent)',
                          color: 'var(--fuf-text)',
                          cursor: 'pointer',
                          fontSize: 11,
                        }}
                      >
                        戻す
                      </button>
                    </div>
                  </div>
                );
              })
            )}
            {isGreeting && !opening ? (
              <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>導入状態での設定プレビュー中です。</div>
            ) : null}
          </div>

          <fieldset className="layout-choice">
            <legend>鑑賞レイアウト</legend>
            <div>{Object.entries({屏風:defaults,読書:{...defaults,art:false},画集:{...defaults,text:false,audio:false},朗読:{...defaults,art:false,text:false}}).map(([name,preset])=><button key={name} aria-pressed={layout.art===preset.art&&layout.text===preset.text&&layout.audio===preset.audio} disabled={name==='朗読'&&!nativeStage} onClick={()=>changeLayout(preset)}>{name}</button>)}</div>
            <div><select aria-label="ペイン配置" value={layout.mode} onChange={e=>changeLayout({mode:e.target.value})}><option value="auto">自動</option><option value="side">左右</option><option value="stack">上下</option></select>
            <label><input type="checkbox" checked={layout.reverse} onChange={()=>changeLayout({reverse:!layout.reverse})}/>画像を先に</label></div>
            <div>{([['art','画像'],['text','本文'],['audio','音声操作'],['fit','個別絵の比率に合わせる']] as const).map(([k,title])=><label key={k}><input type="checkbox" checked={layout[k]} disabled={layout[k]&&k!=='fit'&&[layout.art,layout.audio,layout.text].filter(Boolean).length===1} onChange={()=>changeLayout({[k]:!layout[k]})}/>{title}</label>)}</div>
            <small>端末に自動保存。幅700px未満では上下に配置します。境界を動かすと手動比率に戻ります。</small>
            <button onClick={resetSplit}>比率を初期化</button>
            <button className="enter-art" onClick={onFull}>画像を全画面で鑑賞</button>
          </fieldset>
          <label>立ち絵の名前　<select value={prefs.nameMode??'auto'} onChange={e=>void useViewerStore.getState().setNameMode(e.target.value as typeof prefs.nameMode)}>
            <option value="auto">自動（狭い枠は縦書き）</option><option value="horizontal">横書き</option><option value="vertical">縦書き</option><option value="off">非表示</option>
          </select></label>
          <p style={{fontSize:12}}>台本：Space 再生・一時停止 ／ J 前 ／ K 次 ／ R 再生し直す ／ Home 先頭 ／ Esc 停止</p>
          {/* タブ設定・ショートカット案内 */}
          <div
            style={{
              background: 'var(--fuf-surface2)',
              border: '1px solid var(--fuf-border)',
              borderRadius: 8,
              padding: '10px 12px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: 12 }}>場面タブを1つに束ねる</div>
              <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>再クリックでドロップダウン展開</div>
            </div>
            <button
              type="button"
              onClick={() => setBundleActTabs(!prefs.bundleActTabs)}
              style={{
                padding: '4px 10px',
                borderRadius: 5,
                border: '1px solid var(--fuf-accent)',
                background: prefs.bundleActTabs ? 'var(--fuf-accent)' : 'transparent',
                color: prefs.bundleActTabs ? 'var(--fuf-bg)' : 'var(--fuf-text)',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {prefs.bundleActTabs ? 'ON' : 'OFF'}
            </button>
          </div>

          <div style={{ background: 'var(--fuf-surface2)', border: '1px solid var(--fuf-border)', borderRadius: 8, padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 12, fontWeight: 700 }}>LLMチャット・プロンプト・表示フォント</div>
            <div style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.5 }}>
              接続プリセット、APIキー安全管理、システム／自由挿入／PHIプロンプト、本文フォントや文字サイズを設定します。
            </div>
            <button
              type="button"
              data-open-llm-settings
              onClick={() => useViewerStore.getState().openLlmSettings()}
              style={{
                minHeight: 44,
                padding: '0 14px',
                borderRadius: 6,
                border: '1px solid var(--fuf-accent)',
                background: 'color-mix(in srgb, var(--fuf-accent) 18%, transparent)',
                color: 'var(--fuf-accent)',
                fontWeight: 700,
                fontSize: 12,
                cursor: 'pointer',
                alignSelf: 'flex-start',
              }}
            >
              LLMチャット・プロンプト・フォント設定を開く
            </button>
          </div>

          <div style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55 }}>
            TTSプロバイダ: Irodori（既定）・OpenAI 互換・Drama 3（speech.cpp 互換）・ElevenLabs。APIキーはタブのセッション限定で保持し、作品・バックアップ・端末保存には含めません。
          </div>
          <TtsSettingsSection key={overlayMode} prefs={prefs} setTtsConfig={setTtsConfig} />

          <div style={{ background: 'var(--fuf-surface2)', border: '1px solid var(--fuf-border)', borderRadius: 8, padding: '10px 12px' }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>データ</div>
            <div style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55, marginBottom: 8 }}>
              ストレージ保護: {storagePersisted === null ? '確認中' : storagePersisted ? '永続化済み' : '未保護（定期的なバックアップ推奨）'}。ここでは全作品を一括保存し、復元時はファイル内の全作品を別作品として追加します。素材の表示名・メモやごみ箱、削除した台詞の保管分、読み上げ下書きを含める場合、選択・分割保存、全置換は作品棚から行ってください。この画面の軽量バックアップ・制作バックアップZIP・制作保存（.byobu）には削除した台詞の保管分は入りません（この画面のバックアップには読み上げ下書きも入りません）。端末に削除した台詞の保管分があると全置換はできません。軽量版は元の素材がこの端末に必要です。制作ZIPには保存済み音声・テイク・採用・メモが入ります。バックアップは暗号化されず、接続先や読み上げ文を含む場合があります。
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button type="button" onClick={() => exportAllData('light')}>軽量バックアップ</button><button type="button" onClick={() => exportAllData('full')}>制作バックアップZIP（注記・ごみ箱・削除した台詞なし）</button>
              <button type="button" onClick={() => backupInputRef.current?.click()}>バックアップから追加</button>
              <button
                type="button"
                style={{ color: 'color-mix(in srgb, #d64545 55%, var(--fuf-text))' }}
                onClick={() => {
                  if (window.confirm('カートリッジ、アセット、ログ、設定、生成音声・テイク・素材のごみ箱・削除した台詞の保管分をすべて削除します。よろしいですか？')) void deleteAll();
                }}
              >
                全データ削除
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json,.zip,application/json,application/zip"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f && window.confirm('ファイル内の全作品（含まれる場合は削除した台詞の保管分も）を別作品として追加します。現在の作品や設定は置き換えません。続けますか？')) void importAllData(f);
                }}
              />
            </div>
          </div>

          <div style={{ fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55 }}>
            ショートカット: <code>1-7</code> キャラ切替 / <code>0, Esc</code> 立ち絵に戻る /{' '}
            <code>Q, W</code> 場面切替 / <code>I, M</code> 割当ボード（世界編集） /{' '}
            <code>S</code> パネル開閉 / <code>← →</code> 導入切替
          </div>
        </div>
      </div>
    </div>
  );
};
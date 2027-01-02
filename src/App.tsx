import {useDirectionNav} from './store/directionNav';
import {validSplit} from './core/protect';
import {ratio} from './core/layout';
import {changeLayout,useLayout} from './hooks/useIsMobile';
import React, { useEffect } from 'react';
import { useIsMobile } from './hooks/useIsMobile';
import { useShortcuts } from './hooks/useShortcuts';
import { useViewerStore } from './store/useViewerStore';
import { isLegacyFufCompat } from './adapters/fuf/compat';
import {useEditorControl} from './store/editorControls';
import { ByobuEmpty } from './components/ByobuEmpty';
import { readyPainter } from './core/liveSprite';
import { useLiveSprites } from './store/liveMotion';
import {CastManagerFeature,ImageGenFeature,LlmSettingsFeature,ScriptEditorFeature,SceneGenFeature,SfxGenFeature,SoundAssetsFeature,SoundEditorFeature,WorldBoardEditorFeature} from './components/lazyFeatures';
import {useSoundNav,setSoundLine,followPreview} from './store/soundNav';
import { ChatStream } from './components/LeftPane/ChatStream';
import { RosterPanel } from './components/LeftPane/RosterPanel';
import { EpisodeView } from './components/LeftPane/EpisodeView';
import { EpisodeKeep } from './components/EpisodeKeep';
import { useEpisodes } from './store/episodes';
import { WorldStatusBar } from './components/LeftPane/WorldStatusBar';
import { useScriptNav,closeScript } from './store/scriptNav';
import { StatusPanel } from './components/LeftPane/StatusPanel';
import { ViewerBar } from './components/LeftPane/ViewerBar';
import { VisualPane } from './components/RightPane/VisualPane';
import { SettingsModal } from './components/SettingsModal';
import { FloatingPane } from './components/FloatingPane';
import { EngineConsentBanner } from './components/EngineConsentBanner';
import './styles/interactiveWorld.css';
import './styles/episodes.css';

export const App: React.FC = () => {
  const { ready, activeCartridge, activeSession, mobCompact, bootstrap, leftViewMode, boardEditorOpen, setBoardEditorOpen, imageGenOpen, setImageGenOpen, sfxGenOpen, setSfxGenOpen, sceneGenOpen, setSceneGenOpen } = useViewerStore();
  useEffect(() => {
    // Deleted here or in another tab: an open window would still show what was written for it.
    const close = (event: Event) => {
      const work = (event as CustomEvent<string | null>).detail, state = useViewerStore.getState();
      if (work === null || state.activeCartridge?.id === work) { state.setImageGenOpen(false); state.setSfxGenOpen(false); state.setSceneGenOpen(false); }
    };
    window.addEventListener('byobu-studio-forgot', close);
    return () => window.removeEventListener('byobu-studio-forgot', close);
  }, []);
  const legacyFuf = isLegacyFufCompat(activeCartridge?.card, activeSession);
  const episode=useEpisodes(s=>!!s.open);
  const soundLine=useSoundNav(s=>s.line);
  const soundOpen=soundLine!==null;
  const scriptOpen=useScriptNav(s=>s.open);
  React.useLayoutEffect(()=>{closeScript()},[activeCartridge?.id]);
  // Characters are going to be seen: what draws them is made ready now, not when the first one enters.
  const lively=useLiveSprites()&&Object.keys(activeCartridge?.card.data.extensions?.byobu?.cast??{}).length>0;
  React.useEffect(()=>{if(lively)readyPainter()},[lively]);
  const soundGuard=React.useRef<(()=>boolean)|null>(null);
  useEditorControl('sound', soundOpen ? ()=>{
    const guard=soundGuard.current;
    if(guard)return guard();
    setSoundLine(null);
    return true;
  } : null);
  React.useLayoutEffect(()=>()=>setSoundLine(null),[activeCartridge?.id]);
  React.useLayoutEffect(followPreview,[]);
  React.useLayoutEffect(()=>{
    if(activeCartridge && soundLine!==null)
      useViewerStore.setState({stagePosition:{owner:activeCartridge,index:soundLine}});
  },[activeCartridge,soundLine]);
  const [materials,setMaterials]=React.useState(false);
  React.useLayoutEffect(()=>setMaterials(false),[activeCartridge?.id]);
  React.useEffect(()=>{
    if(!materials)return;
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing)setMaterials(false)};
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[materials]);
  const [castOpen,setCastOpen]=React.useState(false);
  React.useLayoutEffect(()=>setCastOpen(false),[activeCartridge?.id]);
  React.useEffect(()=>{
    if(!castOpen)return;
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing)setCastOpen(false)};
    window.addEventListener('keydown',escape);
    return ()=>window.removeEventListener('keydown',escape);
  },[castOpen]);
  const editing=useDirectionNav(s=>!!s.nav||s.opening);
  const llmOpen=useViewerStore(s=>s.llmSettings>0);
  const modal=useViewerStore(s=>s.overlayMode==='settings');
  const [seamlessRect, setSeamlessRect] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const leftPaneRef = React.useRef<HTMLDivElement>(null);
  const leftGestureRef = React.useRef<{
    mode: 'move' | 'resize-top' | 'resize-br';
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);
  React.useLayoutEffect(()=>{
    const root=document.querySelector('.byobu-shell');if(!root)return;
    const targets=root.querySelectorAll<HTMLElement>('.byobu-right,.pane-grip,.mobile-nav,.fuf-tabs2,.audio-dock,#stage-tools,.exit-art');
    const body=root.querySelectorAll<HTMLElement>('.byobu-left>:not(.work-header)');
    const header=root.querySelectorAll<HTMLElement>('.work-header');
    body.forEach(el=>el.inert=modal);
    header.forEach(el=>el.inert=modal);
    targets.forEach(el=>el.inert=modal||(soundOpen&&!el.matches('.audio-dock'))||(editing&&!el.matches('.byobu-right')));
    return ()=>{body.forEach(el=>el.inert=false);header.forEach(el=>el.inert=false);targets.forEach(el=>el.inert=false)};
  });
  const isMobile = useIsMobile();
  const layout=useLayout();
  const clampSeamlessRect = React.useCallback((r: { x: number; y: number; w: number; h: number }) => {
    const pad = 8;
    const minW = 300;
    const minH = 220;
    const maxW = Math.max(minW, window.innerWidth - pad * 2);
    const maxH = Math.max(minH, window.innerHeight - pad * 2);
    const w = Math.round(Math.max(minW, Math.min(maxW, r.w)));
    const h = Math.round(Math.max(minH, Math.min(maxH, r.h)));
    const x = Math.round(Math.max(pad, Math.min(window.innerWidth - w - pad, r.x)));
    const y = Math.round(Math.max(pad, Math.min(window.innerHeight - h - pad, r.y)));
    return { x, y, w, h };
  }, []);

  const [full,setFull]=React.useState(false);
  const seamlessActive = !!layout.seamless && !isMobile && !full && (layout.art || editing);
  React.useEffect(() => {
    if (!seamlessActive) {
      setSeamlessRect(null);
      const el = leftPaneRef.current;
      if (el) {
        el.style.width = '';
        el.style.height = '';
        el.style.left = '';
        el.style.top = '';
      }
    }
  }, [seamlessActive, activeCartridge?.id]);

  React.useEffect(() => {
    if (!seamlessActive) return;
    const onWinResize = () => {
      setSeamlessRect((prev) => (prev ? clampSeamlessRect(prev) : prev));
    };
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, [seamlessActive, clampSeamlessRect]);

  const startSeamlessGesture = (mode: 'move' | 'resize-top' | 'resize-br', e: React.PointerEvent<HTMLElement>) => {
    if (!seamlessActive || e.button !== 0) return;
    if (mode === 'move' && (e.target as HTMLElement).closest('button,input,select,a,[data-seamless-resize-top]')) return;
    const el = leftPaneRef.current;
    if (!el) return;
    e.stopPropagation();
    const rect = el.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    leftGestureRef.current = {
      mode,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
      origW: rect.width,
      origH: rect.height,
    };
  };
  const onSeamlessGestureMove = (e: React.PointerEvent<HTMLElement>) => {
    const g = leftGestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const pad = 8;
    const minW = 300;
    const minH = 220;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (g.mode === 'move') {
      setSeamlessRect(clampSeamlessRect({ x: g.origX + dx, y: g.origY + dy, w: g.origW, h: g.origH }));
    } else if (g.mode === 'resize-top') {
      const bottom = Math.min(window.innerHeight - pad, g.origY + g.origH);
      const nextY = Math.max(pad, Math.min(bottom - minH, g.origY + dy));
      const nextH = bottom - nextY;
      setSeamlessRect(clampSeamlessRect({ x: g.origX, y: nextY, w: g.origW, h: nextH }));
    } else if (g.mode === 'resize-br') {
      const maxW = Math.max(minW, window.innerWidth - pad - g.origX);
      const maxH = Math.max(minH, window.innerHeight - pad - g.origY);
      const nextW = Math.max(minW, Math.min(maxW, g.origW + dx));
      const nextH = Math.max(minH, Math.min(maxH, g.origH + dy));
      setSeamlessRect(clampSeamlessRect({ x: g.origX, y: g.origY, w: nextW, h: nextH }));
    }
  };
  const onSeamlessGestureUp = (e: React.PointerEvent<HTMLElement>) => {
    if (leftGestureRef.current && leftGestureRef.current.pointerId === e.pointerId) {
      leftGestureRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };
  // The tools are on the text pane; windows keep clear of them.
  React.useLayoutEffect(()=>{window.dispatchEvent(new Event('byobu-pane-moved'))},[seamlessRect,seamlessActive]);
  const [aspect,setAspect]=React.useState(0);
  React.useLayoutEffect(()=>{document.documentElement.dataset.split=isMobile?'stack':'side'},[isMobile]);
  React.useEffect(()=>{
    if(!layout.fit||!activeCartridge)return;
    const host=document.querySelector('.byobu-right');if(!host)return;
    const update=()=>{const img=host.querySelector<HTMLImageElement>('.fuf-shot-single img');setAspect(img?.naturalHeight?img.naturalWidth/img.naturalHeight:0)};
    const observer=new MutationObserver(update);observer.observe(host,{childList:true,subtree:true});host.addEventListener('load',update,true);update();
    return ()=>{observer.disconnect();host.removeEventListener('load',update,true)};
  },[layout.fit,activeCartridge]);
  React.useEffect(()=>{
    const leave=()=>{if(!document.fullscreenElement)setFull(false)};
    const key=(e:KeyboardEvent)=>{if(full&&e.key==='Escape'){e.stopImmediatePropagation();setFull(false);if(document.fullscreenElement)void document.exitFullscreen()}};
    document.addEventListener('fullscreenchange',leave);window.addEventListener('keydown',key,true);
    return ()=>{document.removeEventListener('fullscreenchange',leave);window.removeEventListener('keydown',key,true)};
  },[full]);
  React.useEffect(()=>{if(!activeCartridge)setFull(false)},[activeCartridge]);
  const auto=layout.fit&&aspect>0;
  const axis=isMobile?'stack':'side';
  const [sizes,setSizes]=React.useState<Record<string,number>>(()=>{
    try{const saved=JSON.parse(localStorage.getItem('byobu.split')||'{}');const out:Record<string,number>={};for(const k of ['side','stack']){const val=validSplit(saved[k]);if(val)out[k]=val}return out}catch{return {}}
  });
  const resize=(value?:number)=>{
    if(layout.fit)changeLayout({fit:false});
    const next={...sizes};
    if(value===undefined)delete next[axis];else next[axis]=Math.max(25,Math.min(isMobile?80:72,value));
    setSizes(next);try{localStorage.setItem('byobu.split',JSON.stringify(next))}catch{/* temporary layout */}
  };
  const slide=(e:React.PointerEvent)=>resize(ratio(isMobile?e.clientY/innerHeight:e.clientX/innerWidth,layout.reverse,isMobile));
  useShortcuts();

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  if (!ready) {
    return (
      <div
        style={{
          width: '100%',
          height: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        読み込み中...
      </div>
    );
  }

  if (!activeCartridge) {
    return <ByobuEmpty />;
  }

  return (
    <><div
      className="byobu-shell" data-reverse={layout.reverse} data-seamless={layout.seamless} data-full={full} data-art={layout.art||full||editing} data-panel={materials||castOpen||modal||llmOpen||soundOpen||boardEditorOpen||imageGenOpen||sfxGenOpen||sceneGenOpen} data-text={layout.text||soundOpen} data-audio={layout.audio||soundOpen}
      style={{
        '--mob-pane-h':mobCompact?'28dvh':auto?`clamp(25dvh,calc(${100/aspect}vw + 40px),calc(100dvh - 226px))`:`min(${sizes.stack?sizes.stack+'dvh':'var(--default-stack)'}, calc(100dvh - 226px))`,
        '--art-width':`clamp(260px, ${auto?`${100*aspect}dvh`:sizes.side?`${sizes.side}vw`:'max(40vw, 69dvh)'}, calc(100vw - 380px))`,
      } as React.CSSProperties}
    >
      <div
        ref={leftPaneRef}
        className="byobu-left"
        style={
          seamlessActive && seamlessRect
            ? {
                left: seamlessRect.x,
                top: seamlessRect.y,
                width: seamlessRect.w,
                height: seamlessRect.h,
                right: 'auto',
                bottom: 'auto',
              }
            : undefined
        }
      >
        {seamlessActive ? (
          <div
            className="seamless-resize-top"
            data-seamless-resize-top="true"
            title="上下ドラッグで高さを変更"
            onPointerDown={(e) => startSeamlessGesture('resize-top', e)}
            onPointerMove={onSeamlessGestureMove}
            onPointerUp={onSeamlessGestureUp}
            onPointerCancel={onSeamlessGestureUp}
          />
        ) : null}
        <header
          className="work-header"
          onPointerDown={(e) => startSeamlessGesture('move', e)}
          onPointerMove={onSeamlessGestureMove}
          onPointerUp={onSeamlessGestureUp}
          onPointerCancel={onSeamlessGestureUp}
          title={seamlessActive ? 'ドラッグで文章ペインを移動（上縁・右下でサイズ変更可）' : undefined}
        >
          <ViewerBar materials={materials} setMaterials={setMaterials} castOpen={castOpen} setCastOpen={setCastOpen} />
        </header>
        {episode ? <EpisodeView /> : leftViewMode === 'roster' ? <RosterPanel /> : <ChatStream />}
        <WorldStatusBar />
        {!isMobile ? (
          <div className="byobu-panel-dock">
            {legacyFuf && <StatusPanel />}
            <div id="stage-tools" />
          </div>
        ) : null}
        {seamlessActive ? (
          <div
            className="seamless-resize-br"
            data-seamless-resize-br="true"
            title="ドラッグで幅・高さを変更"
            onPointerDown={(e) => startSeamlessGesture('resize-br', e)}
            onPointerMove={onSeamlessGestureMove}
            onPointerUp={onSeamlessGestureUp}
            onPointerCancel={onSeamlessGestureUp}
          />
        ) : null}
      </div>

      <div className="byobu-right">
        <VisualPane />
        {full&&<button className="exit-art" onClick={()=>{setFull(false);if(document.fullscreenElement)void document.exitFullscreen()}}>全画面を終了</button>}
        {(!isMobile||!mobCompact)&&<div className="pane-grip" role="separator" aria-label="画像の表示比率" tabIndex={0}
          aria-orientation={isMobile?'horizontal':'vertical'} title="ドラッグで幅・高さを調整、ダブルクリックで初期化"
          onPointerDown={e=>{if(e.button===0)e.currentTarget.setPointerCapture(e.pointerId)}}
          onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))slide(e)}}
          onDoubleClick={()=>resize()} onKeyDown={e=>{
            const delta=isMobile?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight'];
            if(e.key==='Home'||delta.includes(e.key)){
              e.preventDefault();e.stopPropagation();const rect=e.currentTarget.parentElement!.getBoundingClientRect();
              resize(e.key==='Home'?undefined:100*(isMobile?rect.height/innerHeight:rect.width/innerWidth)+(layout.reverse?-1:1)*(e.key===delta[0]?2:-2));
            }
          }}/>}

      </div>

      <SettingsModal resetSplit={()=>{setSizes({});changeLayout({fit:false});try{localStorage.removeItem('byobu.split')}catch{}}} onFull={()=>{useViewerStore.getState().setOverlayMode('');setFull(true);document.documentElement.requestFullscreen?.().catch(()=>{})}}/>
    </div>
    {scriptOpen&&activeCartridge&&<ScriptEditorFeature.Component work={activeCartridge}
      featureName="script-editor"
      fallback={<div className="script-editor lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="script-editor"><span>台本編集を読み込み中…</span><button type="button" onClick={()=>closeScript()}>キャンセル</button></div>}
      errorClassName="script-editor lazy-overlay-panel"
      errorTitle="台本編集を読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>closeScript()}/>}
    {materials&&<FloatingPane title="素材管理" ariaLabel="素材管理" defaultSide="center" className="material-pane" onClose={()=>setMaterials(false)}>
      <SoundAssetsFeature.Component work={activeCartridge} rows={activeCartridge.card.data.extensions?.byobu?.sounds??[]} imports={[]} standalone onClose={()=>setMaterials(false)}
        featureName="sound-assets"
        fallback={<div className="lazy-inline-panel" role="status" aria-live="polite" data-lazy-loading="sound-assets"><span>素材管理を読み込み中…</span><button type="button" onClick={()=>setMaterials(false)}>閉じる</button></div>}
        errorClassName="lazy-inline-panel"
        errorTitle="素材管理を読み込めませんでした。"
        dismissLabel="閉じる"
        onDismiss={()=>setMaterials(false)}/>
    </FloatingPane>}
    {castOpen&&<FloatingPane title="人物管理" ariaLabel="人物管理" defaultSide="center" className="material-pane cast-pane" onClose={()=>setCastOpen(false)}>
      <CastManagerFeature.Component onClose={()=>setCastOpen(false)}
        featureName="cast-manager"
        fallback={<div className="lazy-inline-panel" role="status" aria-live="polite" data-lazy-loading="cast-manager"><span>人物管理を読み込み中…</span><button type="button" onClick={()=>setCastOpen(false)}>閉じる</button></div>}
        errorClassName="lazy-inline-panel"
        errorTitle="人物管理を読み込めませんでした。"
        dismissLabel="閉じる"
        onDismiss={()=>setCastOpen(false)}/>
    </FloatingPane>}
    {soundOpen&&<SoundEditorFeature.Component work={activeCartridge} line={soundLine!} close={()=>setSoundLine(null)} guard={soundGuard}
      featureName="sound-editor"
      fallback={<div className="sound-editor lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="sound-editor"><span>音響編集を読み込み中…</span><button type="button" onClick={()=>setSoundLine(null)}>閉じる</button></div>}
      errorClassName="sound-editor lazy-overlay-panel"
      errorTitle="音響編集を読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>setSoundLine(null)}/>}
    {llmOpen&&<LlmSettingsFeature.Component onClose={()=>useViewerStore.getState().closeLlmSettings()}
      featureName="llm-settings"
      fallback={<div className="settings-shade lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="llm-settings"><span>LLM設定を読み込み中…</span><button type="button" onClick={()=>useViewerStore.getState().closeLlmSettings()}>閉じる</button></div>}
      errorClassName="settings-shade lazy-overlay-panel"
      errorTitle="LLM設定を読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>useViewerStore.getState().closeLlmSettings()}/>}
    {boardEditorOpen&&<WorldBoardEditorFeature.Component onClose={()=>setBoardEditorOpen(false)}
      featureName="world-board-editor"
      fallback={<div className="settings-shade lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="world-board-editor"><span>世界編集を読み込み中…</span><button type="button" onClick={()=>setBoardEditorOpen(false)}>閉じる</button></div>}
      errorClassName="settings-shade lazy-overlay-panel"
      errorTitle="世界編集を読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>setBoardEditorOpen(false)}/>}
    {imageGenOpen&&<ImageGenFeature.Component key={activeCartridge?.id} onClose={()=>setImageGenOpen(false)}
      featureName="image-gen"
      fallback={<div className="settings-shade lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="image-gen"><span>画像生成スタジオを読み込み中…</span><button type="button" onClick={()=>setImageGenOpen(false)}>閉じる</button></div>}
      errorClassName="settings-shade lazy-overlay-panel"
      errorTitle="画像生成スタジオを読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>setImageGenOpen(false)}/>}
    {sfxGenOpen&&<SfxGenFeature.Component key={activeCartridge?.id} onClose={()=>setSfxGenOpen(false)}
      featureName="sfx-gen"
      fallback={<div className="settings-shade lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="sfx-gen"><span>効果音生成スタジオを読み込み中…</span><button type="button" onClick={()=>setSfxGenOpen(false)}>閉じる</button></div>}
      errorClassName="settings-shade lazy-overlay-panel"
      errorTitle="効果音生成スタジオを読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>setSfxGenOpen(false)}/>}
    {sceneGenOpen&&<SceneGenFeature.Component key={activeCartridge?.id} onClose={()=>setSceneGenOpen(false)}
      featureName="scene-gen"
      fallback={<div className="settings-shade lazy-overlay-panel" role="status" aria-live="polite" data-lazy-loading="scene-gen"><span>場面の生成スタジオを読み込み中…</span><button type="button" onClick={()=>setSceneGenOpen(false)}>閉じる</button></div>}
      errorClassName="settings-shade lazy-overlay-panel"
      errorTitle="場面の生成スタジオを読み込めませんでした。"
      dismissLabel="閉じる"
      onDismiss={()=>setSceneGenOpen(false)}/>}
    <EpisodeKeep />
    <EngineConsentBanner />
    </>
  );
};

export default App;
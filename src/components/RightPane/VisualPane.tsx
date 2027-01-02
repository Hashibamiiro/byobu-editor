import {useCueLengths} from './useCueLengths';
import {CameraFrame} from './CameraFrame';
import {cueAt} from '../../core/curtain';
import {TheatreViewer} from './TheatreViewer';
import {assetResolver} from '../../core/assetResolver';
import {outfitChoices} from '../../core/editor';
import {appearanceAt, OUTFIT_KEYS} from '../../core/appearance';
import {dressedFor, lookAsset, wornBy, wornIn} from '../../core/appearance';
import {faceFor, ownsPicture} from '../../core/faceParts';
import {createPortal} from 'react-dom';
import '../../styles/stage.css';
import React from 'react';
import {
  formatCropXCss,
  getEffectiveCropX,
  getVar,
  nonEmpty,

  parseActStages,
  parsePortraitStages,

  useOpeningCg,
} from '../../core/varParser';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useViewerStore } from '../../store/useViewerStore';
import { AssetImg } from '../AssetImg';
import { MobileNav } from '../MobileNav';
import type { SceneSelection } from '../../types/fuf';

import {SW_BUTTONS,openingImage,legacyOutfitAllowed} from '../../adapters/fuf/catalog';
import {legacyView} from '../../adapters/fuf/LegacyView';
import {isLegacyFufCompat} from '../../adapters/fuf/compat';
import { stageAt } from '../../core/stage';
import { MAX_STAGE_ACTORS } from '../../core/castManager';
import { at as placementAt, type Book } from '../../core/placement';
import { nativeVars } from '../../core/native';
import { useLookPreview, lookPreviewFor, appearanceAsset } from '../../store/lookPreview';
import { useCastPreview, useCastEnd, castPreviewFor, castStageScript, castStageVars } from '../../store/castPreview';
import type { CastTiming } from '../../store/castPreview';
import { resolveCueActorAnim } from '../../core/castAnim';
import { useDirectionNav } from '../../store/directionNav';
import { useScriptNav } from '../../store/scriptNav';
import { useSoundNav } from '../../store/soundNav';
import { useSessionBackdrop } from '../../store/sessionBackdrop';
import { applySessionBackdrop, backdropAt, hasBackdrop } from '../../core/backdrop';
import { axisVisibleOnSurface, extractWorldManifest } from '../../core/interactiveBoard';
import { InteractiveBoardView } from './InteractiveBoardView';
import { WorldAxisBar, type AxisRenderSurface } from './WorldAxisBar';
import { WorldSceneStage } from './WorldSceneStage';
import { closeScene, enterScene, useWorldScene } from '../../store/worldScene';
import { openEpisode, shelfOf, useEpisodes } from '../../store/episodes';
import { shelfGroups, type StageWork } from '../../core/episodes';
import { MemoryBoard } from './MemoryBoard';
import { openTo } from '../../core/cutFrame';
// Keep the outgoing portrait and caption together while the slot collapses.
function PortraitSlot(props: React.ComponentProps<'figure'> & {'data-portrait':string}) {
  const last = React.useRef<typeof props | null>(null);
  const hidden = props['aria-hidden'] === true;
  React.useLayoutEffect(() => {
    if (!hidden) last.current = props;
  }, [hidden, props]);
  const shown = hidden && last.current ? last.current : props;
  // The frame of the one who speaks opens as far as its picture is wide, and no further.
  const frame = React.useRef<HTMLElement>(null), fit = React.useRef(() => {});
  React.useLayoutEffect(() => {
    const own = frame.current, row = own?.parentElement;
    if (!own || !row) return;
    fit.current = () => {
      const img = own.querySelector<HTMLImageElement>(':scope > img');
      if (!img?.naturalWidth || !row.clientHeight) return;
      const others = [...row.children].filter((e) => e !== own && e.matches('figure:not([aria-hidden="true"])')).length;
      own.style.setProperty('--open', String(openTo(row.clientWidth, row.clientHeight, img.naturalWidth / img.naturalHeight, others)));
    };
    const again = () => fit.current(), seen = new ResizeObserver(again);
    seen.observe(row);
    own.addEventListener('load', again, true);
    return () => { seen.disconnect(); own.removeEventListener('load', again, true); };
  }, []);
  React.useLayoutEffect(() => fit.current());
  return <figure {...props} ref={frame} data-portrait={shown['data-portrait']}>{shown.children}</figure>;
}

/** What the stage shows while an episode is played: that, and nothing of the chat or the axes around it. */
function onStage(now: ReturnType<typeof useViewerStore.getState>, work: StageWork | undefined): ReturnType<typeof useViewerStore.getState> {
  if (!work) return now;
  const script = work.card.data.extensions?.byobu;
  return {
    ...now, activeCartridge: work, activeSession: null, nativeStage: nativeVars(script), chatMode: false, chatStageSnapshot: null, leftViewMode: 'story', activeBoardId: null,
    clothingConfirmed: {}, clothingPreview: null, scenePreview: null, sceneConfirmed: null, syncOverrideImage: '', worldAxesState: {}, worldAxesPreview: {}, portraitSel: {}, actSel: {},
    getMergedVars: () => ({ ...(nativeVars(script, now.stagePosition?.owner === work ? now.stagePosition.index : -1) ?? {}), ...now.localVarOverrides }),
  };
}

export const VisualPane: React.FC = () => {
  const episode = useEpisodes((s) => s.open?.work), remembering = useEpisodes((s) => s.board && !s.open);
  const isMobile = useIsMobile();
  const [clean,setClean]=React.useState(false);
  const row=React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(()=>{
    const bar=row.current;if(!bar||isMobile)return;
    const fit=()=>{
      bar.style.setProperty('--tab-size','11.5px');
      const names=Array.from(bar.querySelectorAll<HTMLElement>('.tab-name'));
      for(let n=11.5;n>=10;n-=.5){
        bar.style.setProperty('--tab-size',`${n}px`);
        if(names.every(el=>el.scrollWidth<=el.clientWidth+1))break;
      }
      for(const menu of bar.querySelectorAll<HTMLElement>(':scope > span > div')){
        menu.style.left='0';const overflow=menu.getBoundingClientRect().right-innerWidth+6;
        if(overflow>0)menu.style.left=`-${overflow}px`;
      }
    };
    fit();const ro=new ResizeObserver(fit);ro.observe(bar.parentElement!);return ()=>ro.disconnect();
  });
  const [dock,setDock]=React.useState<HTMLElement|null>(null);
  React.useLayoutEffect(()=>setDock(document.getElementById('stage-tools')),[isMobile]);
  const {
    activeCartridge,
    activeSession, nativeStage,
    fmIndex,
    viewMode,
    activeCharSlot,
    openMenu,
    portraitSel,
    actSel,
    mobExpandSlot,
    mobCompact,
    prefs,
    getMergedVars,
    localVarOverrides,
    setViewMode,
    setOpenMenu,
    pickPortraitStage,
    pickActStage,
    setMobExpandSlot,
    toggleMobCompact,
    toggleSlotLock,
    clothingConfirmed,
    clothingPreview,
    previewClothing,
    confirmClothing,
    castTurn, stagePosition,
    scenePreview,
    sceneConfirmed,
    syncOverrideImage,
    previewScene,
    confirmScene,
    toggleSubTab,
    chatMode,
    chatStageSnapshot,
    leftViewMode,
    rosterSelectedId,
    activeBoardId,
    boardEditorOpen,
    worldAxesState,
    worldAxesPreview,
  } = onStage(useViewerStore(), episode);
  const [rosterPreviewAsset, setRosterPreviewAsset] = React.useState('');
  const [showAxesWhileEditing, setShowAxesWhileEditing] = React.useState(false);
  React.useEffect(() => {
    setRosterPreviewAsset('');
  }, [rosterSelectedId, activeCartridge?.id]);

  const lookPreview = useLookPreview(s => s.preview);
  const castPreview = useCastPreview(s => s.preview);
  const castEnd = useCastEnd(s => s.end);
  const directionEditing = useDirectionNav(s => !!s.nav || s.opening);
  const scriptEditing = useScriptNav(s => s.open);
  const soundEditing = useSoundNav(s => s.line !== null);
  const anyEditing = directionEditing || scriptEditing || soundEditing || boardEditorOpen;
  React.useEffect(() => {
    if (!anyEditing) setShowAxesWhileEditing(false);
  }, [anyEditing]);
  const storedScript = activeCartridge?.card.data.extensions?.byobu;
  // In a chat someone may have changed clothes, which the script knows nothing of.
  // What was only put on for now comes before both.
  const wornKey = JSON.stringify({ ...(chatMode ? wornIn(worldAxesState) : {}), ...clothingConfirmed }), lineSeen = Math.max(0, castTurn?.index ?? (stagePosition && stagePosition.owner === activeCartridge ? stagePosition.index : 0));
  const persistedScript = React.useMemo(() => dressedFor(storedScript, lineSeen, JSON.parse(wornKey)), [storedScript, lineSeen, wornKey]);
  const look = lookPreviewFor(lookPreview, activeCartridge?.id, persistedScript);
  const cast = castPreviewFor(castPreview, activeCartridge?.id, persistedScript);
  const lookActive = look.active;
  const castActive = !lookActive && cast.active;
  // Normal playback always shows persisted looks; preview is for stopped native stage viewing.
  const previewActive = (lookActive || castActive) && !castTurn && !!nativeStage;
  const script = previewActive ? (lookActive ? look.script : cast.script) : persistedScript;
  const pos = previewActive ? (lookActive ? look.index! : cast.index!) : (stagePosition && stagePosition.owner === activeCartridge ? stagePosition.index : -1);
  const activeIndex = previewActive ? pos : (castTurn?.index ?? pos);
  const endedHere = !previewActive && !!activeCartridge && !!castEnd
    && castEnd.owner === activeCartridge.id && castEnd.index === activeIndex;
  const renderTiming: CastTiming = previewActive
    ? (castActive ? cast.timing : 'start')
    : (endedHere ? 'end' : 'start');
  // Pure virtual script at the requested timing; start timing shares the input.
  const stageScript = castStageScript(script, activeIndex, renderTiming);
  const rawVars = previewActive
    ? (nativeVars(stageScript, pos) ?? getMergedVars())
    : getMergedVars();
  const castPatch = (previewActive || endedHere || stageScript !== script)
    ? castStageVars(script, activeIndex, renderTiming)
    : null;
  const vars = { ...(rawVars ?? {}), ...(castPatch ?? {}), ...(previewActive ? localVarOverrides : null) };
  const legacyFuf = isLegacyFufCompat(activeCartridge?.card, activeSession);
  const actorOutfits=(actor:Record<string,unknown>|undefined)=>{
    if(!actor)return undefined;
    let merged:Record<string,string>|undefined;
    for(const key of OUTFIT_KEYS){
      const map=actor[key];
      if(!map||typeof map!=='object'||Array.isArray(map))continue;
      for(const [label,val] of Object.entries(map as Record<string,unknown>)){
        if(typeof val==='string'&&val&&!(merged&&Object.hasOwn(merged,label))){
          (merged??={})[label]=val;
        }
      }
    }
    return merged;
  };
  const outfitsFor=(id:string)=>outfitChoices(id,actorOutfits(persistedScript?.cast?.[id]),nativeStage?[]:SW_BUTTONS,key=>{
    const match=assetResolver.pickActualAssetName(key);return match.exact && !!match.actual;
  });
  const clothingOverride = (cid: string, fallback: string) => {
    const previewCode = clothingPreview?.charId === cid ? clothingPreview.code : null;
    const code = previewCode ?? (clothingConfirmed[cid] || 'auto');
    const worn = cid && code && code !== 'auto' ? outfitsFor(cid).find(([key])=>key===code)?.[2] : undefined;
    // While chatting the expression is the one of the reply, otherwise the one of the line.
    return worn ? faceFor(persistedScript?.cast?.[cid], worn, chatMode ? chatStageSnapshot?.emotions?.[cid] : activeIndex >= 0 ? appearanceAt(stageScript, activeIndex, cid).expression : undefined) ?? worn : fallback;
  };
  const isGreeting = !nativeStage && (activeSession?.messages.length ?? 0) === 0;
  const opening = useOpeningCg(vars);
  const tab = getVar(vars, 'fuf_tab');
  const robe = getVar(vars, 'fuf_robe', '#c8a258');
  const scnt = parseInt(getVar(vars, 'fuf_scnt', '1'), 10) || 1;
  const [style,setStyle]=React.useState('stage');
  React.useEffect(()=>setStyle('stage'),[activeCartridge?.id]);
  const nativeAppearance = (previewActive || !!nativeStage) && script?.cast && Array.isArray(script.lines);
  const lookAssetFor = (cid: string) => nativeAppearance && cid ? appearanceAsset(stageScript, Math.max(0, activeIndex), cid) : undefined; // before the first line the stage shows that one
  const chatEmotionAssetFor = (cid: string): string | undefined => {
    if (!chatMode || !chatStageSnapshot || !cid) return undefined;
    const emo = chatStageSnapshot.emotions?.[cid];
    if (!emo) return undefined;
    const actor = script?.cast?.[cid];
    // What the character wears stays on when there is a face for it.
    const code = clothingConfirmed[cid] || 'auto';
    const outfit = code === 'auto' && nativeAppearance ? appearanceAt(stageScript, Math.max(0, activeIndex), cid).outfit : undefined;
    const worn = code !== 'auto' ? outfitsFor(cid).find(([key]) => key === code)?.[2]
      : outfit ? OUTFIT_KEYS.map((key) => actor?.[key]?.[outfit]).find((v) => typeof v === 'string' && v) : undefined;
    const img = faceFor(actor, worn, emo) ?? actor?.expressions?.[emo] ?? actor?.sprites?.[emo];
    return typeof img === 'string' && img ? img : undefined;
  };
  const visible = !isGreeting && script?.cast && Array.isArray(script.lines) ? stageAt(stageScript,activeIndex).slots : undefined;
  const slocked = castTurn ? castTurn.slot : getVar(vars, 'fuf_slocked');
  const seed = `${getVar(vars, 'fuf_markat', '-1')}|${getVar(vars, 'fuf_tick', '0')}`;

  // 単体表示対象アセットの解決
  let singleAsset = '';
  if (!opening && !isGreeting && (viewMode === 'char_portrait' || viewMode === 'char_act')) {
    const slot = activeCharSlot || 1;
    const cid = getVar(vars, `fuf_sn${slot}`);
    if (viewMode === 'char_portrait') {
      const pd = parsePortraitStages(vars, slot);
      singleAsset = previewActive
        ? (lookAssetFor(cid) ?? clothingOverride(cid, portraitSel[cid] || pd.defaultAsset))
        : clothingOverride(cid, portraitSel[cid] || lookAssetFor(cid) || pd.defaultAsset);
      const chatImg = chatEmotionAssetFor(cid);
      if (!previewActive && chatImg) singleAsset = chatImg;
    } else {
      const ad = parseActStages(vars, slot);
      singleAsset = actSel[cid] || ad.defaultAsset;
    }
  }

  const scenes: SceneSelection[] = [];
  if (!isGreeting && activeCartridge?.sceneManifest) {
    for (const scene of activeCartridge.sceneManifest.scenes) {
      let slot = nativeStage ? 0 : 1;
      for (let i = 1; i <= Math.min(scnt, MAX_STAGE_ACTORS); i++) {
        const id=getVar(vars, `fuf_sn${i}`);
        if (id === scene.charId || (nativeStage && script?.cast[id]?.voice === scene.charId)) slot = i;
      }
      if(!slot) continue;
      for (const stage of scene.stages) {
        scenes.push({
          slot,
          charId: scene.charId,
          position: scene.label,
          progress: stage.label,
          asset: stage.image,
          text: stage.text,
          audio: stage.audio,
          ttsText: stage.ttsText,
          autoNext: stage.autoNext,
          autoNextDelayMs: stage.autoNextDelayMs,
          sceneId: scene.id,
          stageIndex: stage.index,
        });
      }
    }
  }
  if (!isGreeting && scenes.length === 0) {
    for (let slot = 1; slot <= Math.min(scnt, MAX_STAGE_ACTORS); slot++) {
      const cid = getVar(vars, `fuf_sn${slot}`);
      if (!nonEmpty(cid)) continue;
      const ad = parseActStages(vars, slot);
      ad.items.forEach((item, index) => {
        scenes.push({
          slot,
          charId: cid,
          position: ad.actLabel || '場面',
          progress: item.label,
          asset: item.asset,
          text: getVar(vars, `byobu_scene_text_${cid}_${index}`) || getVar(vars, `fuf_scene_text_${cid}_${index}`) || undefined,
          audio: getVar(vars, `byobu_scene_audio_${cid}_${index}`) || getVar(vars, `fuf_scene_audio_${cid}_${index}`) || undefined,
        });
      });
    }
  }
  const scenePositions = Array.from(new Map(scenes.filter(s=>!visible || visible.includes(s.slot)).map((scene) => [`${scene.slot}:${scene.position}`, scene])).values());
  const activeScene = scenePreview ?? sceneConfirmed;
  const sceneProgress = activeScene
    ? scenes.filter((scene) => scene.slot === activeScene.slot && scene.position === activeScene.position)
    : scenes.filter((scene) => scene.slot === (scenePositions[0]?.slot ?? 1));
  if (activeScene?.asset) singleAsset = activeScene.asset;
  if (syncOverrideImage) singleAsset = syncOverrideImage;

  // Phase 4.0a/4.0b/4.1a: Roster preview & unified surface-scoped world axis image override
  // The script decides the backdrop; only while chatting does the last confirmed
  // board action of this session sit on top of it.
  const sessionBackdrop=useSessionBackdrop(), backdropSession=episode?null:sessionBackdrop;
  const bg=nativeStage?applySessionBackdrop(backdropAt(script,activeIndex,renderTiming),backdropSession):'';
  // "Backdrop only" stays available while the current moment happens to be empty.
  const bgMode=!!nativeStage&&(hasBackdrop(script)||!!backdropSession);
  const effectiveStyle=!bgMode&&style==='bg'?'stage':style;
  const worldManifest = React.useMemo(
    () => (activeCartridge ? extractWorldManifest(activeCartridge.card) : null),
    [activeCartridge],
  );
  const engineImage = useViewerStore((s) => (episode ? null : s.engineImage));
  const engineUi = useViewerStore((s) => s.engineUi);
  const setCurrentVisualSurface = useViewerStore((s) => s.setCurrentVisualSurface);
  // Scenes are entered from the picture of their character.
  const openScene = useWorldScene((s) => s.open);
  const scene = openScene && openScene.workId === activeCartridge?.id ? worldManifest?.scenes?.find((s) => s.id === openScene.sceneId && Object.hasOwn(persistedScript?.cast ?? {}, s.actor)) : undefined;
  React.useEffect(() => { if (openScene && !scene) closeScene(); }, [openScene, scene]);
  const picturedActor = leftViewMode === 'roster' ? rosterSelectedId : viewMode === 'char_portrait' ? getVar(vars, `fuf_sn${activeCharSlot || 1}`) : '';
  const enterable = picturedActor && !castTurn && !previewActive && !activeBoardId && Object.hasOwn(persistedScript?.cast ?? {}, picturedActor)
    ? (worldManifest?.scenes ?? []).filter((s) => s.actor === picturedActor) : [];
  const memories = useViewerStore((s) => s.memories);
  const shelf = React.useMemo(() => (episode ? [] : shelfOf(activeCartridge, memories)), [episode, activeCartridge, memories]);
  const remembered = React.useMemo(() => (picturedActor && !castTurn && !previewActive && !activeBoardId ? shelfGroups(shelf, picturedActor) : []), [shelf, picturedActor, castTurn, previewActive, activeBoardId]);
  const currentSurface: AxisRenderSurface = activeBoardId
    ? `board:${activeBoardId}`
    : leftViewMode === 'roster' || viewMode === 'char_portrait'
      ? 'solo'
      : viewMode === 'char_act' || effectiveStyle === 'cut' || effectiveStyle.startsWith('art')
        ? 'cutin'
        : 'stage';
  React.useEffect(() => {
    setCurrentVisualSurface(currentSurface);
  }, [currentSurface, setCurrentVisualSurface]);
  if (worldManifest) {
    for (const axis of worldManifest.axes) {
      if (!axisVisibleOnSurface(axis, currentSurface)) continue;
      const optId = worldAxesPreview[axis.id] ?? worldAxesState[axis.id];
      const opt = optId ? axis.options.find((o) => o.id === optId) : undefined;
      if (opt?.image) singleAsset = opt.image;
    }
  }
  if (engineImage?.asset) {
    const candidates = [engineImage.asset, ...(engineImage.fallbacks ?? [])];
    let resolvedEngineImg = '';
    for (const cand of candidates) {
      if (!cand) continue;
      const match = assetResolver.pickActualAssetName(cand);
      if (match.actual) {
        resolvedEngineImg = match.actual;
        break;
      }
    }
    singleAsset = resolvedEngineImg || engineImage.asset;
  }
  const rosterActor = leftViewMode === 'roster' && rosterSelectedId ? persistedScript?.cast?.[rosterSelectedId] : undefined;
  const rosterDefaultAsset = React.useMemo(() => {
    if (!rosterActor || typeof rosterActor !== 'object') return '';
    const worn = rosterSelectedId ? wornBy(persistedScript, lineSeen, rosterSelectedId, clothingConfirmed[rosterSelectedId], JSON.parse(wornKey)[rosterSelectedId]) : '';
    const dressed = worn && lookAsset(persistedScript, rosterSelectedId!, { outfit: worn });
    if (dressed) return dressed;
    const exprs = (rosterActor.expressions ?? rosterActor.sprites) as Record<string, string> | undefined;
    if (exprs?.normal) return exprs.normal;
    const firstExpr = exprs ? Object.values(exprs).find((v) => typeof v === 'string' && v) : '';
    if (firstExpr) return firstExpr;
    const outfits = rosterActor.outfits as Record<string, string> | undefined;
    return outfits ? (Object.values(outfits).find((v) => typeof v === 'string' && v) ?? '') : '';
  }, [rosterActor, persistedScript, lineSeen, rosterSelectedId, clothingConfirmed, wornKey]);
  // Only a picture of the character itself moves, not a scene shown in its place.
  const liveOf = (id: string | null | undefined, asset: string) => {
    const actor = id && Object.hasOwn(persistedScript?.cast ?? {}, id) ? persistedScript!.cast[id] : undefined;
    return id && actor && ownsPicture(actor, asset) ? { id, actor, slot: actor.slot, outfit: wornBy(persistedScript, lineSeen, id) } : undefined;
  };
  const effectiveRosterAsset = rosterPreviewAsset || rosterDefaultAsset;
  if (leftViewMode === 'roster' && effectiveRosterAsset) {
    singleAsset = effectiveRosterAsset;
  }
  React.useLayoutEffect(()=>setClean(false),[isMobile,viewMode,activeCharSlot,activeCartridge?.id,singleAsset]);
  const hiddenTabs=clean && !!singleAsset && !isMobile;
  const toggleClean=()=>{if(!isMobile){setOpenMenu('');setClean(v=>!v)}};

  // サブビュー (map / look / app / inv)
  const swho = getVar(vars, 'fuf_swho');
  const sw = clothingPreview?.charId === swho ? clothingPreview.code : clothingConfirmed[swho] || 'auto';
  const canConfirmClothing = !!clothingPreview && clothingPreview.charId === swho && clothingPreview.code !== (clothingConfirmed[swho] || 'auto');
  const swtn = getVar(vars, 'fuf_swtn', '対象');
  const outfits=swho?outfitsFor(swho).filter(([key])=>nativeStage||legacyOutfitAllowed(key,vars)):[];
  const lockedSlot=isMobile ? mobExpandSlot : Array.from({length:scnt},(_,i)=>i+1).find(i=>getVar(vars,`fuf_slk${i}`)==='lock');
  const showOutfits=!isGreeting && !castTurn && !!lockedSlot && getVar(vars,`fuf_sn${lockedSlot}`)===swho && outfits.length>0;
  const showSubView = legacyFuf && (tab === 'map' || tab === 'look' || tab === 'app' || tab === 'inv');

  const cue=castTurn ? script?.lines[castTurn.index] : undefined;
  const frame=script?.lines&&nativeStage?cueAt(script.lines,activeIndex):null;
  const theatre=!!nativeStage&&effectiveStyle!=='cut';
  const art=(theatre?effectiveStyle==='stage':!!castTurn)?frame?.art:undefined;
  const lengths=useCueLengths(activeCartridge??undefined,frame?.start??0,frame?.end??0,!!art?.camera?.sync);
  const curtain=art?.asset && !singleAsset && <div key={`${castTurn?.run??0}:${frame?.start}:${art.asset}`} className="stage-art" data-effect={castTurn?.leaving ? art.exit : art.enter} data-out={!!castTurn?.leaving} style={{animationPlayState:castTurn?.paused?'paused':undefined,animationDuration:Math.min(5000,Math.max(0,(castTurn?.leaving?art.exitMs:undefined)??art.ms??600))+'ms'}}>
            <CameraFrame turn={castTurn} lengths={lengths} start={frame?.start} value={art.camera} mode={castTurn?'play':'from'}><AssetImg name={art.asset} alt="場面絵" /></CameraFrame>
          </div>;
  const theatreWork = React.useMemo(() => {
    const plain = activeCartridge && persistedScript !== storedScript
      ? { ...activeCartridge, card: { ...activeCartridge.card, data: { ...activeCartridge.card.data, extensions: { ...activeCartridge.card.data.extensions, byobu: persistedScript } } } } : activeCartridge;
    if (!chatMode || !chatStageSnapshot || previewActive || !activeCartridge) return plain;
    const byobu = persistedScript;
    if (!byobu?.cast) return plain;
    const emotionEntries = Object.entries(chatStageSnapshot.emotions ?? {}).filter(([cid, emo]) => {
      const actor = byobu.cast[cid];
      if (!actor || !emo) return false;
      const img = actor.expressions?.[emo] ?? actor.sprites?.[emo];
      return typeof img === 'string' && !!img;
    });
    if (!emotionEntries.length) return plain;
    const theatreLine = Math.max(0, activeIndex);
    const baseBook: Book = byobu.book ?? { base: byobu.direction ?? {}, lines: {}, scenes: {} };
    const resolved = placementAt(baseBook, theatreLine);
    const nextActors: NonNullable<Book['base']['actors']> = { ...(resolved.actors ?? {}) };
    for (const [cid, emo] of emotionEntries) {
      nextActors[cid] = { ...(nextActors[cid] ?? {}), emotion: emo };
    }
    const nextBook: Book = {
      ...baseBook,
      lines: {
        ...baseBook.lines,
        [theatreLine]: { ...resolved, actors: nextActors },
      },
    };
    return {
      ...activeCartridge,
      card: {
        ...activeCartridge.card,
        data: {
          ...activeCartridge.card.data,
          extensions: {
            ...activeCartridge.card.data.extensions,
            byobu: { ...byobu, book: nextBook },
          },
        },
      },
    };
  }, [activeCartridge, storedScript, persistedScript, activeIndex, chatMode, chatStageSnapshot, previewActive]);

  const players=Array.from({length:Math.min(scnt,MAX_STAGE_ACTORS)},(_,i)=>getVar(vars,`fuf_sn${i+1}`)).filter((id,i)=>id&&(!visible||visible.includes(i+1)));
  const reactions=new Map<number,string>();
  for(const [id,emotion] of Object.entries(cue?.reaction ?? {})) {
    const actor=script?.cast[id];
    const image=actor?.expressions?.[String(emotion)] ?? actor?.expressions?.normal;
    if(actor && (!nativeStage || vars[`fuf_sn${actor.slot}`]===id) && typeof image==='string') reactions.set(actor.slot,image);
  }
  const hasMenus=!isMobile && scenes.length>0;
  const menus=(<>
              <div className="byobu-edge-tab left">
                <button className="byobu-edge-label">場面</button>
                <div className="byobu-edge-panel">
                  {scenePositions.map((scene) => {
                    const first = scenes.find((x) => x.slot === scene.slot && x.position === scene.position) ?? scene;
                    const on = activeScene?.slot === scene.slot && activeScene?.position === scene.position;
                    return (
                      <button key={`${scene.slot}:${scene.position}`} type="button" className={on ? 'on' : ''} onClick={() => previewScene(first)}>
                        {getVar(vars, `fuf_snm${scene.slot}`) ? `${getVar(vars, `fuf_snm${scene.slot}`)}・` : ''}{scene.position}
                      </button>
                    );
                  })}
                  <button type="button" className="confirm" disabled={!scenePreview} onClick={() => confirmScene()}>確定</button>
                </div>
              </div>
              <div className="byobu-edge-tab right">
                <button className="byobu-edge-label">進行度</button>
                <div className="byobu-edge-panel">
                  {sceneProgress.map((scene) => {
                    const on = activeScene?.slot === scene.slot && activeScene?.progress === scene.progress;
                    return (
                      <button key={`${scene.slot}:${scene.position}:${scene.progress}`} type="button" className={on ? 'on' : ''} onClick={() => previewScene(scene)}>
                        {scene.progress}
                      </button>
                    );
                  })}
                  <button type="button" className="confirm" disabled={!scenePreview} onClick={() => confirmScene()}>確定</button>
                </div>
              </div>
            </>);
  return (
    <div className="fuf-pane" style={{ '--a': robe } as React.CSSProperties}>
      {/* 上部タブ */}
      <div ref={row} className="fuf-tabs2" aria-hidden={hiddenTabs}>
        <span
          className={`t2 ${viewMode === 'multi' ? 'on' : ''}`}
          onClick={() => setViewMode('multi')}
        >
          立ち絵
        </span>

        {nativeStage&&<select aria-label="舞台表示" className="stage-choice" value={effectiveStyle} onChange={e=>{setStyle(e.target.value);if(viewMode!=='multi')setViewMode('multi')}}>
          <option value="stage">舞台</option><option value="cut">カットイン</option>{bgMode&&<option value="bg">背景のみ</option>}
          {script?.lines.map((line:any,i:number)=>line.art?.asset?<option key={i} value={'art'+i}>一枚絵・{i+1}{line.art.endLine?`〜${line.art.endLine}`:''}行</option>:null)}
        </select>}
        {Array.from({ length: Math.min(scnt, MAX_STAGE_ACTORS) }, (_, idx) => {
          const slot = idx + 1;
          if (visible && !visible.includes(slot)) return null;
          const cid = getVar(vars, `fuf_sn${slot}`);
          if (!nonEmpty(cid)) return null;
          const label = getVar(vars, `fuf_sgv${slot}`) || getVar(vars, `fuf_snm${slot}`) || cid;
          const pData = parsePortraitStages(vars, slot);
          const aData = parseActStages(vars, slot);
          const pActive = viewMode === 'char_portrait' && activeCharSlot === slot;
          const aActive = viewMode === 'char_act' && activeCharSlot === slot;
          const pOpen = openMenu === `portrait:${slot}`;
          const aOpen = openMenu === `act:${slot}`;
          const curP = portraitSel[cid] || lookAssetFor(cid) || pData.defaultAsset;
          const curA = actSel[cid] || aData.defaultAsset;

          return (
            <React.Fragment key={slot}>
              <span style={{ position: 'relative', display: 'inline-flex' }}>
                <span
                  className={`t2 ${pActive ? 'on' : ''}`}
                  onClick={() => {
                    if (pActive) setOpenMenu(pOpen ? '' : `portrait:${slot}`);
                    else setViewMode('char_portrait', slot);
                  }}
                >
                  <span className="tab-name" title={label}>{label}</span> <span style={{ fontSize: 9, opacity: 0.8 }}>{pOpen ? '▴' : '▾'}</span>
                </span>
                {pOpen ? (
                  <div
                    style={{
                      position: 'absolute',
                      top: 'calc(100% + 4px)',
                      left: 0,
                      minWidth: 130,
                      background: 'rgba(18,17,24,0.96)',
                      border: '1px solid rgba(255,255,255,0.18)',
                      borderRadius: 8,
                      padding: 4,
                      zIndex: 95,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    {pData.items.map((it) => (
                      <span
                        key={it.asset}
                        onClick={() => pickPortraitStage(slot, cid, it.asset)}
                        style={{
                          padding: '5px 9px',
                          borderRadius: 5,
                          fontSize: 11.5,
                          cursor: 'pointer',
                          background: curP === it.asset ? 'rgba(176,141,63,0.28)' : 'transparent',
                          color: curP === it.asset ? '#f6d88c' : '#e6e3ea',
                          fontWeight: curP === it.asset ? 700 : 400,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {it.label}
                      </span>
                    ))}
                  </div>
                ) : null}
              </span>

              {aData.items.length > 0 ? (
                <span style={{ position: 'relative', display: 'inline-flex' }}>
                  <span
                    className={`t2 ${aActive ? 'on' : ''}`}
                    onClick={() => {
                      if (aActive) setOpenMenu(aOpen ? '' : `act:${slot}`);
                      else setViewMode('char_act', slot);
                    }}
                  >
                    <span className="tab-name" title={`${label}・場面`}>場面</span> <span style={{ fontSize: 9, opacity: 0.8 }}>{aOpen ? '▴' : '▾'}</span>
                  </span>
                  {aOpen ? (
                    <div
                      style={{
                        position: 'absolute',
                        top: 'calc(100% + 4px)',
                        left: 0,
                        minWidth: 130,
                        background: 'rgba(18,17,24,0.96)',
                        border: '1px solid rgba(255,255,255,0.18)',
                        borderRadius: 8,
                        padding: 4,
                        zIndex: 95,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                      }}
                    >
                      <div style={{ padding: '2px 8px', fontSize: 10, color: '#a89ec0' }}>
                        {aData.actLabel}
                      </div>
                      {aData.items.map((it) => (
                        <span
                          key={it.asset}
                          onClick={() => pickActStage(slot, cid, it.asset)}
                          style={{
                            padding: '5px 9px',
                            borderRadius: 5,
                            fontSize: 11.5,
                            cursor: 'pointer',
                            background: curA === it.asset ? 'rgba(176,141,63,0.28)' : 'transparent',
                            color: curA === it.asset ? '#f6d88c' : '#e6e3ea',
                            fontWeight: curA === it.asset ? 700 : 400,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {it.label}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </span>
              ) : null}
            </React.Fragment>
          );
        })}

        {isMobile ? (
          <span
            className="t2"
            onClick={toggleMobCompact}
            style={{
              marginLeft: 'auto',
              color: '#f1d38a',
              borderColor: 'rgba(200,162,88,0.45)',
            }}
          >
            {mobCompact ? '拡大 ▴' : '畳む ▾'}
          </span>
        ) : null}
      </div>

      {/* メイン画像ペイン または サブビュー */}
      {scene ? (
        <div className="fuf-shots2"><WorldSceneStage scene={scene} open={openScene!} script={persistedScript} /></div>
      ) : showSubView ? (
        legacyView(vars,tab,toggleSubTab)
      ) : (
        <div className="fuf-shots2">
          {showOutfits && !singleAsset && <div key={swho} className="fuf-sw outfit-overlay">
            <b>{swtn}</b>
            {[["auto","自動"],...outfits].map(([code,label])=><button key={code} className={`swb ${sw===code?'on':''}`} onClick={()=>previewClothing(code)}>{label}</button>)}
            <button className="swb" disabled={!canConfirmClothing} onClick={confirmClothing}>確定</button>
          </div>}
          {hasMenus && dock && createPortal(<div className="scene-tools">{menus}</div>,dock)}
          {!hiddenTabs && hasMenus && (singleAsset || art?.asset) && <div className="scene-sides">{menus}</div>}
          {!theatre && curtain}
          {singleAsset ? (
            <div className="fuf-shot-single" onClick={toggleClean} role={isMobile?undefined:'button'} tabIndex={isMobile?undefined:0} aria-label={hiddenTabs?'タブを表示':'タブを隠す'} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.stopPropagation();e.preventDefault();toggleClean()}}}>
              <AssetImg key={picturedActor || 'picture'} name={singleAsset} seed={seed} live={liveOf(picturedActor, singleAsset)} />
            </div>
          ) : theatre ? (
            <TheatreViewer curtain={curtain} key={activeCartridge!.id} work={theatreWork!} players={players} index={activeIndex} kind={effectiveStyle} bg={bg} backdropSession={backdropSession} lock={Number(lockedSlot)||0} playing={!!castTurn} run={castTurn?.run} paused={!!castTurn?.paused} select={slot=>isMobile?setMobExpandSlot(slot):toggleSlotLock(slot)}/>
          ) : (
            <div
              className={`fuf-multi n${scnt} ${slocked ? 'locked' : ''} ${
                isMobile && scnt > 1 && (castTurn?.slot ?? mobExpandSlot) > 0 ? 'mob-dim' : ''
              }`}
              data-panels={scnt}
              data-actors={players.length}
              data-paused={castTurn?.paused ? 'true' : undefined}
            >
              {(() => {
                const activeCues: unknown[] = !previewActive
                  ? (endedHere
                    ? [script?.lines?.[activeIndex]?.afterCast]
                    : castTurn
                      ? (castTurn.previousIndex === castTurn.index - 1
                        ? [script?.lines?.[castTurn.index - 1]?.afterCast, cue]
                        : [cue])
                      : [])
                  : [];
                const activeReplace = endedHere
                  ? (script?.lines?.[activeIndex]?.afterCast?.replace as Record<string, string> | undefined)
                  : (cue?.replace && castTurn && castTurn.previousIndex === castTurn.index - 1 ? cue.replace : undefined);
                const activeExitIds: string[] = [];
                for (const rawCue of activeCues) {
                  if (!rawCue || typeof rawCue !== 'object') continue;
                  const c = rawCue as { exit?: unknown; replace?: unknown };
                  if (Array.isArray(c.exit)) {
                    for (const id of c.exit) {
                      if (typeof id === 'string' && !activeExitIds.includes(id)) activeExitIds.push(id);
                    }
                  }
                  if (c.replace && typeof c.replace === 'object' && !Array.isArray(c.replace)) {
                    for (const from of Object.keys(c.replace)) {
                      if (!activeExitIds.includes(from)) activeExitIds.push(from);
                    }
                  }
                }
                const pausedStyle = castTurn?.paused ? ('paused' as const) : undefined;
                return Array.from({ length: Math.min(scnt, MAX_STAGE_ACTORS) }, (_, idx) => {
                  const slot = idx + 1;
                  const fx = getEffectiveCropX(vars, slot, prefs.cropX);
                  const fxCss = formatCropXCss(fx);
                  const lk = castTurn ? (castTurn.slot === slot ? 'lock' : '') : getVar(vars, `fuf_slk${slot}`);
                  const snm = getVar(vars, `fuf_snm${slot}`);
                  const sst = getVar(vars, `fuf_sst${slot}`);
                  const cid = getVar(vars, `fuf_sn${slot}`);
                  const lookName = lookAssetFor(cid);
                  const baseName = previewActive
                    ? (lookName ?? clothingOverride(cid, getVar(vars, `fuf_s${slot}`)))
                    : clothingOverride(cid, lookName ?? getVar(vars, `fuf_s${slot}`));
                  const sName =
                    slot === 1 && opening && !script
                      ? openingImage(fmIndex)
                      : baseName;
                  const castImage = !previewActive && castTurn?.slot === slot && castTurn.image
                    && cid && script?.lines?.[castTurn.index]?.speaker === cid ? castTurn.image : undefined;
                  const chatImage = !previewActive ? chatEmotionAssetFor(cid) : undefined;
                  const portraitName = previewActive ? sName : chatImage ?? castImage ?? reactions.get(slot) ?? sName;
                  const isMobExp = isMobile && scnt > 1 && (castTurn?.slot ?? mobExpandSlot) === slot;
                  const slotHidden = visible && !visible.includes(slot);
                  const enterAnim = !slotHidden && cid && activeCues.length
                    ? resolveCueActorAnim(activeCues, cid, 'enter')
                    : undefined;
                  const useEnterAnim = !!enterAnim && enterAnim.kind !== 'none' && enterAnim.ms > 0;
                  const exitActorId = slotHidden && activeExitIds.length && script?.cast
                    ? activeExitIds.find((id) => script.cast[id]?.slot === slot && !!resolveCueActorAnim(activeCues, id, 'exit'))
                    : undefined;
                  const exitAnim = exitActorId ? resolveCueActorAnim(activeCues, exitActorId, 'exit') : undefined;
                  const useExitAnim = !!exitAnim && exitAnim.kind !== 'none' && exitAnim.ms > 0;
                  const instantExit = !!exitAnim && (exitAnim.kind === 'none' || exitAnim.ms === 0);

                  return (
                    <PortraitSlot
                      key={`${activeCartridge?.id}:${slot}`}
                      className={`${lk} ${isMobExp ? 'mob-exp' : ''}${useExitAnim ? ` cast-anim-exit cast-anim-${exitAnim!.kind}` : ''}`}
                      aria-hidden={slotHidden}
                      data-portrait={portraitName}
                      data-slot={slot}
                      style={{
                        '--fx': fxCss,
                        ...(useExitAnim
                          ? { '--cast-anim-ms': `${exitAnim!.ms}ms`, animationPlayState: pausedStyle }
                          : instantExit
                            ? { '--cast-anim-ms': '0ms' }
                            : {}),
                        ...(slotHidden ? { flexGrow: 0, pointerEvents: 'none' } : {}),
                      } as unknown as React.CSSProperties}
                      onClick={() => {
                        if (isGreeting || (scnt <= 1 && !outfitsFor(cid).length)) return;
                        if (isMobile) setMobExpandSlot(slot);
                        else toggleSlotLock(slot);
                      }}
                    >
                      {activeReplace && script &&
                        (endedHere || (castTurn && (stageAt(script, castTurn.index - 1).slots?.includes(slot) ?? true))) &&
                        Object.entries(activeReplace).map(([from, to]) => {
                          if (script.cast[String(to)]?.slot !== slot || !script.cast[from]?.expressions?.normal) return null;
                          const outAnim = resolveCueActorAnim(activeCues, from, 'exit');
                          if (outAnim && (outAnim.kind === 'none' || outAnim.ms === 0)) return null;
                          const outClass = outAnim
                            ? `swap-away cast-anim-exit cast-anim-${outAnim.kind}`
                            : 'swap-away';
                          const outStyle: React.CSSProperties | undefined = outAnim
                            ? ({ '--cast-anim-ms': `${outAnim.ms}ms`, animationPlayState: pausedStyle } as React.CSSProperties)
                            : (pausedStyle ? { animationPlayState: pausedStyle } : undefined);
                          const refIdx = endedHere ? activeIndex : (castTurn ? castTurn.index - 1 : activeIndex);
                          const prevImg = script.lines[refIdx]?.speaker === from
                            ? stageAt(script, refIdx).image ?? script.cast[from].expressions.normal
                            : script.cast[from].expressions.normal;
                          return (
                            <div key={`${from}:${activeIndex}:${endedHere ? 'end' : 'start'}`} className={outClass} style={outStyle} aria-hidden="true">
                              <AssetImg name={prevImg} />
                            </div>
                          );
                        })}
                      <AssetImg
                        key={`${getVar(vars, `fuf_sn${slot}`)}${useEnterAnim ? `:${activeIndex}:${endedHere ? 'end' : 'start'}` : ''}`}
                        name={portraitName}
                        seed={seed}
                        showMissingBadge={!isGreeting}
                        live={liveOf(getVar(vars, `fuf_sn${slot}`), portraitName)}
                        className={useEnterAnim ? `cast-anim-enter cast-anim-${enterAnim!.kind}` : undefined}
                        style={useEnterAnim ? ({ '--cast-anim-ms': `${enterAnim!.ms}ms`, animationPlayState: pausedStyle } as React.CSSProperties) : undefined}
                      />
                      {!isGreeting && nonEmpty(snm) ? (
                        <figcaption data-name-mode={prefs.nameMode??"auto"}>
                          <span>
                            <b>{snm}</b>
                            {nonEmpty(sst) ? <span className="st">{sst}</span> : null}
                          </span>
                        </figcaption>
                      ) : null}
                    </PortraitSlot>
                  );
                });
              })()}
            </div>
          )}
        </div>
      )}

      {/* Phase 4.0a/4.0b: 汎用ピン付きマップ／カード一覧ボード */}
      {activeBoardId ? <InteractiveBoardView /> : remembering ? <MemoryBoard /> : null}

      {/* Phase 4.0b: 右ペイン軸・切替バー（表示面・左/右/下ドック・ホバー表示・編集中誤爆防止トグル対応） */}
      {(() => {
        if (tab || scene || episode || remembering) return null;
        const hasAnyAxes =
          (worldManifest?.axes.length ?? 0) > 0 ||
          (engineUi?.axes?.length ?? 0) > 0 ||
          (engineUi?.buttons?.length ?? 0) > 0 ||
          (leftViewMode === 'roster' && !!rosterSelectedId);
        const allowShowAxes = !anyEditing || showAxesWhileEditing;
        return (
          <>
            {allowShowAxes ? (
              <WorldAxisBar
                surface={currentSurface}
                targetActorId={leftViewMode === 'roster' ? rosterSelectedId : undefined}
                selectedActorImage={effectiveRosterAsset}
                onSelectActorImage={(asset) => setRosterPreviewAsset(asset)}
                scenes={enterable}
                onEnterScene={(s) => enterScene(activeCartridge!.id, s)}
                memories={remembered}
                onRemember={(item) => openEpisode(item, false)}
              />
            ) : null}
            {anyEditing && hasAnyAxes ? (
              <button
                type="button"
                className="byobu-axis-edit-toggle"
                data-axis-edit-toggle
                aria-pressed={showAxesWhileEditing}
                title={showAxesWhileEditing ? '編集中は軸バーを隠す（誤爆防止）' : '編集中も軸バーを表示する'}
                onClick={() => setShowAxesWhileEditing((v) => !v)}
              >
                {showAxesWhileEditing ? '軸バーを隠す' : '軸バーを表示'}
              </button>
            ) : null}
          </>
        );
      })()}

      {/* スマホ用ボトムナビ＆ドロワー */}
      {isMobile && legacyFuf ? <MobileNav swButtons={[]} /> : null}
    </div>
  );
};
import {useEffect as useLineGesture} from 'react';
import { closeEpisode, useEpisodes } from '../../store/episodes';
import { useIsMobile } from '../../hooks/useIsMobile';
import {useEditorControls} from '../../store/editorControls';
import {useDirectionNav} from '../../store/directionNav';
import {useSoundNav,setSoundLine} from '../../store/soundNav';
import {useScriptNav,closeScript,openScript} from '../../store/scriptNav';
import {nativeVars} from '../../core/native';
import {nonEmpty} from '../../core/varParser';
import React, { useEffect, useRef } from 'react';
import {useViewerStore} from '../../store/useViewerStore';
import { IconButton,useSyncMainHeaderHeight } from '../IconControls';
import { LanguageSelect } from '../../i18n/runtime';
import {CastManagerFeature,LlmSettingsFeature,ScriptEditorFeature,SoundAssetsFeature,SoundEditorFeature,TheatreEditorFeature} from '../lazyFeatures';

export const ViewerBar: React.FC<{materials:boolean;setMaterials:(open:boolean)=>void;castOpen:boolean;setCastOpen:(open:boolean)=>void}> = ({materials,setMaterials,castOpen,setCastOpen}) => {
  const { nativeStage,castTurn,overlayMode,sessions,activeSession,selectSession,activeCartridge, closeCartridge, importChatLog, setOverlayMode, error, notice, clearNotice, chatMode, setChatMode } = useViewerStore();
  const logInputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useSyncMainHeaderHeight(barRef);

  const {stage,sound,take}=useEditorControls();
  const editing=useDirectionNav(s=>!!s.nav||s.opening);
  const mixing=useSoundNav(s=>s.line!==null);
  const scriptOpen=useScriptNav(s=>s.open);
  // Above one another there is no room among the lines for what an episode is called: it stands in the place of the work.
  const episodeTitle=useEpisodes(s=>s.open?.item.episode.title),stacked=useIsMobile(),episodeHere=stacked&&episodeTitle!==undefined;
  const settings=overlayMode==='settings';
  const preload=(label:string)=>{
    if(label==='台本')ScriptEditorFeature.preload();
    else if(label==='演出')TheatreEditorFeature.preload();
    else if(label==='音響')SoundEditorFeature.preload();
    else if(label==='素材')SoundAssetsFeature.preload();
    else if(label==='人物')CastManagerFeature.preload();
    else if(label==='チャット')LlmSettingsFeature.preload();
  };
  function toggle(next:string,open:()=>void){
    if(next==='戻る'){
      const st=useViewerStore.getState();
      if(st.boardEditorOpen&&st.boardEditorDirty&&!window.confirm('世界編集に未保存の変更があります。破棄して屏風に戻りますか？'))return;
    }
    if(editing&&!stage?.())return;
    if(mixing&&!sound?.())return;
    if(take&&!take())return;
    if(scriptOpen){
      const leave=useScriptNav.getState().leave;
      if(next==='台本'){
        if(leave){if(leave()===false)return;}
        else closeScript();
        return;
      }
      const proceed=()=>{
        if(materials)setMaterials(false);
        if(castOpen)setCastOpen(false);
        if(settings)setOverlayMode('');
        if(next!=='設定')closeEpisode(false);
    if(chatMode&&(next==='台本'||next==='演出'||next==='音響'))setChatMode(false);
        open();
      };
      // Dirty guard: the editor keeps the pending navigation and replays it after save/discard.
      if(leave){
        if(!leave(proceed))return;
        proceed();
        return;
      }
      // While the lazy editor chunk loads or failed, its leave guard is not mounted yet.
      closeScript();
      proceed();
      return;
    }
    if(materials)setMaterials(false);
    if(castOpen)setCastOpen(false);
    if(settings)setOverlayMode('');
    if(next!=='設定')closeEpisode(false);
    if(chatMode&&(next==='台本'||next==='演出'||next==='音響'))setChatMode(false);
    if((editing&&next==='演出')||(mixing&&next==='音響')||(materials&&next==='素材')||(castOpen&&next==='人物')||(settings&&next==='設定'))return;
    open();
  }
  // Asked for when it is needed: an episode that was open has just given the place in the script back.
  const lineNow=()=>{const s=useViewerStore.getState();return s.stagePosition&&s.stagePosition.owner===s.activeCartridge?s.stagePosition.index:0};
  useLineGesture(()=>{
    const handle=(event:Event)=>{
      const {index,script,voice}= (event as CustomEvent).detail;
      if(settings||editing||mixing)return;
      if(script&&scriptOpen){openScript(index);return}
      toggle(script?'台本':'音声編集',script?()=>openScript(index):voice);
    };
    window.addEventListener('byobu-line-edit',handle);
    return ()=>window.removeEventListener('byobu-line-edit',handle);
  });
  // Slots 6–7 extend the shared 1–5 shortcut path without changing legacy scripts.
  useEffect(()=>{
    const onKeyDown=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing)return;
      if(e.key!=='6'&&e.key!=='7')return;
      const layer=useViewerStore.getState();
      if(layer.overlayMode)return;
      if(document.querySelector('dialog:modal,[aria-modal="true"],[role="alertdialog"],.take-editor,.direction-panel,.sound-editor,.material-pane,.script-editor,.byobu-floating-pane:not(.byobu-floating-pane--min),[data-asr-modal]:not([data-asr-minimized="true"]),.settings-shade'))return;
      const target=e.target as HTMLElement|null;
      const active=document.activeElement as HTMLElement|null;
      const editableSelector='[role=separator], input, textarea, select, [contenteditable]:not([contenteditable="false"])';
      for(const node of [target,active]){
        if(!node||node===document.body)continue;
        if(node.closest?.(editableSelector)||node.isContentEditable||node.tagName==='INPUT'||node.tagName==='TEXTAREA'||node.tagName==='SELECT')return;
      }
      if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
      if(!layer.activeCartridge)return;
      const vars=layer.getMergedVars();
      const scnt=parseInt(vars.fuf_scnt||'0',10)||0;
      const slot=parseInt(e.key,10);
      if(slot<=scnt&&nonEmpty(vars[`fuf_sn${slot}`])){
        if(layer.viewMode==='char_portrait'&&layer.activeCharSlot===slot){
          layer.setOpenMenu(layer.openMenu===`portrait:${slot}`?'':`portrait:${slot}`);
        }else{
          layer.setViewMode('char_portrait',slot);
        }
      }
    };
    window.addEventListener('keydown',onKeyDown,true);
    return ()=>window.removeEventListener('keydown',onKeyDown,true);
  },[]);
  if (!activeCartridge) return null;
  const canEditByobu = !!nativeStage || !!activeCartridge.card.data.extensions?.byobu;

  return (
    <>
    {error || notice ? (
      <div role="status" style={{ margin: '0 10px 8px', padding: '0 0 0 10px',display:'flex',alignItems:'center',justifyContent:'space-between', borderRadius: 8, fontSize: 12, lineHeight: 1.5, color: error ? 'color-mix(in srgb, #d64545 55%, var(--fuf-text))' : 'var(--fuf-text)', background: error ? 'color-mix(in srgb, #d64545 16%, var(--fuf-surface2))' : 'var(--fuf-surface2)', border: `1px solid ${error ? 'color-mix(in srgb, #d64545 45%, var(--fuf-border))' : 'var(--fuf-border)'}` }}>
        {error || notice}
        <button type="button" aria-label="通知を閉じる" onClick={clearNotice} style={{ flex:'0 0 44px',height:44,fontSize:18, border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer' }}>✕</button>
      </div>
    ) : null}
    <div className="byobu-viewer-bar" ref={barRef}>
      <div className="work-name">
        <IconButton icon="back" label="屏風に戻る" title="屏風に戻る" onClick={()=>toggle('戻る',closeCartridge)} />
        {!!sessions.length&&nativeVars(activeCartridge.card.data.extensions?.byobu)?<select aria-label="本編・ログ切替" style={{minWidth:55,maxWidth:'15vw'}} value={activeSession?.id??''} onChange={e=>toggle('ログ',()=>void selectSession(e.target.value))}>
          <option value="">本編台本</option>{sessions.map((s,i)=><option key={s.id} value={s.id}>ログ {i+1}：{s.title}</option>)}
        </select>:null}
        {episodeHere?<span className="episode-mark">回想</span>:null}
        <span
          data-i18n-ignore=""
          style={{
            fontWeight: 700,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {episodeHere?episodeTitle:activeCartridge.name}
        </span>
      </div>

      <nav className="work-actions" aria-label="作品ツール">
        {canEditByobu&&<>
          <IconButton icon="script" label="台本" title="台本編集" aria-expanded={scriptOpen} disabled={!!castTurn&&!scriptOpen} onClick={()=>toggle('台本',()=>openScript(lineNow()))} onPointerEnter={()=>preload('台本')} onPointerDown={()=>preload('台本')} onFocus={()=>preload('台本')} />
          <IconButton icon="stage" label="演出" title={stage?'演出編集':'再生を止めて舞台を表示してください'} aria-expanded={editing} disabled={!stage} onClick={()=>toggle('演出',()=>stage?.())} onPointerEnter={()=>preload('演出')} onPointerDown={()=>preload('演出')} onFocus={()=>preload('演出')} />
          <IconButton icon="sound" label="音響" title="音響編集" aria-expanded={mixing} disabled={!!castTurn&&!mixing} onClick={()=>toggle('音響',()=>setSoundLine(lineNow()))} onPointerEnter={()=>preload('音響')} onPointerDown={()=>preload('音響')} onFocus={()=>preload('音響')} />
          <IconButton icon="assets" label="素材" title="素材管理" aria-expanded={materials} disabled={!!castTurn&&!mixing} onClick={()=>toggle('素材',()=>setMaterials(true))} onPointerEnter={()=>preload('素材')} onPointerDown={()=>preload('素材')} onFocus={()=>preload('素材')} />
          <IconButton icon="cast" label="人物" title="人物管理" aria-expanded={castOpen} disabled={!!castTurn&&!mixing} onClick={()=>toggle('人物',()=>setCastOpen(true))} onPointerEnter={()=>preload('人物')} onPointerDown={()=>preload('人物')} onFocus={()=>preload('人物')} />
        </>}
        <IconButton icon="chat" label="チャット" title="LLMチャット切替" aria-expanded={chatMode} aria-pressed={chatMode} data-active={chatMode||undefined} onClick={()=>toggle('チャット',()=>setChatMode(!chatMode))} onPointerEnter={()=>preload('チャット')} onPointerDown={()=>preload('チャット')} onFocus={()=>preload('チャット')} />
        <input
          ref={logInputRef}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importChatLog(f);
            // 同じファイルを選び直したときにも change が飛ぶように
            e.target.value = '';
          }}
        />
        <IconButton icon="import" label="読込" title="ログJSON読込" onClick={()=>toggle('読込',()=>logInputRef.current?.click())} />
        <LanguageSelect
          className="byobu-language-select byobu-header-language"
          ariaLabel="表示言語"
          title="表示言語"
          testId="header-language"
        />
        <IconButton icon="settings" label="設定" title="設定" aria-expanded={settings} onClick={()=>toggle('設定',()=>setOverlayMode('settings'))} />
      </nav>
    </div>
    </>
  );
};
// Isolated browser checks for lazy editing features (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useSoundNav,setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {useEditorControls} from '/src/store/editorControls.ts';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const failures=[];
const ok=(name,cond,detail='')=>{if(!cond)failures.push(name+(detail?`: ${detail}`:''));};
async function waitFor(fn,label,timeout=10000){
 const start=Date.now();
 while(Date.now()-start<timeout){const value=await fn();if(value)return value;await sleep(50);}
 throw Error('timeout: '+label);
}
const barButton=label=>document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const lazy=(feature,state)=>document.querySelector(`[data-lazy-${state}="${feature}"]`);
const featureInfo=feature=>{
 const loading=lazy(feature,'loading');
 const error=lazy(feature,'error');
 return {
  loading:!!loading,loadingText:loading?.textContent?.trim().replace(/\s+/g,' ').slice(0,120)??'',
  loadingRole:loading?.getAttribute('role')??null,
  error:!!error,errorText:error?.textContent?.trim().replace(/\s+/g,' ').slice(0,160)??'',
  errorRole:error?.getAttribute('role')??null,
 };
};
function setNativeValue(el,value){
 const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLTextAreaElement.prototype;
 const desc=el instanceof HTMLTextAreaElement?Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value'):el instanceof HTMLInputElement?Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value'):Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
 desc.set.call(el,value);
 el.dispatchEvent(new Event(el instanceof HTMLSelectElement?'change':'input',{bubbles:true}));
}

export async function setup(fixtureUrl){
 if(location.origin!=='http://localhost:4183')throw Error('Use isolated lazy281 origin http://localhost:4183');
 await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
 try{localStorage.clear();}catch{}
 useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null,localVarOverrides:{},castTurn:undefined,stagePosition:undefined,viewMode:'multi'});
 setSoundLine(null);
 useDirectionNav.setState({nav:null,opening:false});
 useEditorControls.setState({stage:null,sound:null,take:null});
 window.__confirmLog=[];
 window.__confirmAnswer=true;
 window.confirm=msg=>{window.__confirmLog.push(String(msg));return window.__confirmAnswer;};
 const response=await fetch(fixtureUrl);
 if(!response.ok)throw Error('fixture fetch failed: '+response.status);
 const bytes=new Uint8Array(await response.arrayBuffer());
 const {id}=await parseAndStoreCharx(new File([bytes],'bell-277c-qa.charx'));
 await useViewerStore.getState().bootstrap();
 await useViewerStore.getState().selectCartridge(id);
 await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'viewer bar',20000);
 await waitFor(()=>document.querySelector('.theatre'),'theatre stage',15000);
 await sleep(250);
 bind();
 const active=useViewerStore.getState().activeCartridge;
 return {id:active.id,name:active.name,lines:active.card.data.extensions.byobu.lines.length,theatre:!!document.querySelector('.theatre')};
}

function bind(){
 window.__lazy281={
  report,barState,focusBar,clickBar,setConfirm,soundInfo,editSoundDraft,soundDraft,closeSound,materialInfo,
  materialClose,stageInfo,stageEditDraft,stageDraft,closeStage,keyFoldValue,takeInfo,editTakeDraft,takeDraft,
  closeTake,stopPlayback,playButtonCenter,playbackInfo,soundState,directionState,editorControlsState,
  openTakeEditor,openSettings,
 };
}

export async function attach(){
 await waitFor(()=>document.querySelector('.byobu-viewer-bar')||document.querySelector('input[type=file][accept*=".charx"]'),'app ready after reload',25000);
 await sleep(200);
 window.__confirmLog=[];
 window.__confirmAnswer=true;
 window.confirm=msg=>{window.__confirmLog.push(String(msg));return window.__confirmAnswer;};
 bind();
 return true;
}
export function report(){return failures.slice();}
export function check(name,cond,detail=''){ok(name,cond,detail);return {name,cond,detail};}

export function barState(label){
 const b=barButton(label);
 return {exists:!!b,disabled:!!b?.disabled,expanded:b?.getAttribute('aria-expanded')??null,title:b?.getAttribute('title')??''};
}
export function focusBar(label){
 const b=barButton(label);if(!b)throw Error('bar button missing: '+label);
 b.focus();
 if(document.activeElement===b)b.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));
 return document.activeElement===b;
}
export function clickBar(label){
 const b=barButton(label);if(!b)throw Error('bar button missing: '+label);
 if(b.disabled)throw Error('bar button disabled: '+label);
 b.click();return true;
}
export function setConfirm(answer){window.__confirmAnswer=!!answer;return window.__confirmLog.length;}

export function soundInfo(){
 const dialog=document.querySelector('dialog.sound-editor:not([data-lazy-loading]):not([data-lazy-error])');
 const info=featureInfo('sound-editor');
 const save=dialog?.querySelector('footer button.primary');
 return {
  ...info,
  dialog:!!dialog,dialogOpen:!!dialog?.open,title:dialog?.querySelector('header strong')?.textContent??'',
  saveDisabled:save?.disabled??null,fieldsets:dialog?.querySelectorAll('fieldset').length??0,
  busy:!!dialog?.querySelector('fieldset:disabled'),
  guard:!!useEditorControls.getState().sound,line:useSoundNav.getState().line,
  shellPanel:document.querySelector('.byobu-shell')?.getAttribute('data-panel')??null,
 };
}
export async function editSoundDraft(){
 const dialog=document.querySelector('dialog.sound-editor');
 if(!dialog)throw Error('sound dialog missing');
 const field=await waitFor(()=>[...dialog.querySelectorAll('fieldset')].find(f=>f.querySelector('select[aria-label$=" 素材"]')?.value&&!f.disabled),'sound fieldset enabled');
 if(!field)throw Error('no sound track fieldset with asset');
 const box=[...field.querySelectorAll('label')].find(l=>l.textContent?.includes('作品で有効'))?.querySelector('input[type=checkbox]');
 if(!box)throw Error('sound enabled checkbox missing');
 const before=box.checked;
 box.click();
 await sleep(100);
 const save=dialog.querySelector('footer button.primary');
 return {before,after:box.checked,saveDisabled:save?.disabled??null,asset:field.querySelector('select[aria-label$=" 素材"]')?.value??''};
}
export function soundDraft(){
 const dialog=document.querySelector('dialog.sound-editor');
 if(!dialog)return {dialog:false,guard:!!useEditorControls.getState().sound};
 const fields=[...dialog.querySelectorAll('fieldset')];
 const field=fields.find(f=>f.querySelector('select[aria-label$=" 素材"]')?.value);
 const box=[...field.querySelectorAll('label')].find(l=>l.textContent?.includes('作品で有効'))?.querySelector('input[type=checkbox]');
 return {
  dialog:true,checked:box?.checked??null,saveDisabled:dialog.querySelector('footer button.primary')?.disabled??null,
  guard:!!useEditorControls.getState().sound,confirmLog:[...window.__confirmLog],
 };
}
export function closeSound(){
 window.__confirmAnswer=true;
 const dialog=document.querySelector('dialog.sound-editor');
 const btn=dialog?.querySelector('button[aria-label="閉じる"]');
 if(!btn)throw Error('sound close button missing');
 btn.click();return useSoundNav.getState().line;
}

export function materialInfo(){
 const pane=document.querySelector('.material-pane');
 const info=featureInfo('sound-assets');
 const head=pane?.querySelector('.material-head strong')?.textContent??'';
 const list=pane?.querySelector('.sound-asset-list');
 return {
  ...info,pane:!!pane,head,list:!!list,items:list?.children.length??0,
  closeButton:!!pane?.querySelector('.material-head button[aria-label="閉じる"]'),
  shellPanel:document.querySelector('.byobu-shell')?.getAttribute('data-panel')??null,
 };
}
export function materialClose(){
 const pane=document.querySelector('.material-pane');
 const btn=pane?.querySelector('.material-head button[aria-label="閉じる"]');
 if(!btn)throw Error('material close button missing');
 btn.click();return true;
}

export function stageInfo(){
 const fieldset=document.querySelector('fieldset.direction-panel');
 const info=featureInfo('theatre-editor');
 return {
  ...info,
  editing:!!fieldset,panelButtons:fieldset?.querySelectorAll('button').length??0,
  nav:!!useDirectionNav.getState().nav,opening:!!useDirectionNav.getState().opening,
  guard:!!useEditorControls.getState().stage,
  shellArt:document.querySelector('.byobu-shell')?.getAttribute('data-art')??null,
  stagePlayers:document.querySelectorAll('.theatre>button[data-sprite]').length,
 };
}
export async function stageEditDraft(){
 const select=document.querySelector('select[aria-label="配置対象"]');
 if(!select)throw Error('stage target select missing');
 setNativeValue(select,'@bg');
 await sleep(120);
 const input=document.querySelector('input[aria-label="明るさ 数値"]');
 if(!input)throw Error('brightness numeric input missing');
 input.focus();
 setNativeValue(input,'80');
 input.blur();
 await sleep(150);
 return {target:document.querySelector('select[aria-label="配置対象"]')?.value,brightness:document.querySelector('input[aria-label="明るさ 数値"]')?.value};
}
export function stageDraft(){
 const select=document.querySelector('select[aria-label="配置対象"]');
 const input=document.querySelector('input[aria-label="明るさ 数値"]');
 return {
  editing:!!document.querySelector('fieldset.direction-panel'),
  target:select?.value??null,brightness:input?.value??null,
  nav:!!useDirectionNav.getState().nav,guard:!!useEditorControls.getState().stage,
  confirmLog:[...window.__confirmLog],
 };
}
export function closeStage(){
 window.__confirmAnswer=true;
 const btn=document.querySelector('button[aria-label="演出編集を閉じる"]');
 if(!btn)throw Error('stage close button missing');
 btn.click();return true;
}
export function keyFoldValue(){
 const st=useViewerStore.getState();
 return {fold:st.localVarOverrides?.fuf_fold??null,merged:st.getMergedVars().fuf_fold??null};
}

export function takeInfo(){
 const editor=document.querySelector('section.take-editor:not([data-lazy-loading]):not([data-lazy-error])');
 const info=featureInfo('take-editor');
 return {
  ...info,editor:!!editor,header:editor?.querySelector('header strong')?.textContent??'',
  text:editor?.querySelector('textarea[aria-label="読み上げ文"]')?.value??null,
  guard:!!useEditorControls.getState().take,
 };
}
export async function openTakeEditor(){
 const btn=document.querySelector('.audio-controls button[title="この行の音声を編集"]');
 if(!btn)throw Error('take edit button missing');
 btn.click();await sleep(50);return true;
}
export async function editTakeDraft(){
 const area=document.querySelector('section.take-editor:not([data-lazy-loading]) textarea[aria-label="読み上げ文"]');
 if(!area)throw Error('take textarea missing');
 const before=area.value;
 const next=before+'（テスト）';
 area.focus();
 setNativeValue(area,next);
 await sleep(120);
 return {before,after:document.querySelector('textarea[aria-label="読み上げ文"]')?.value??null,guard:!!useEditorControls.getState().take};
}
export function takeDraft(){
 const editor=document.querySelector('section.take-editor:not([data-lazy-loading]):not([data-lazy-error])');
 return {
  editor:!!editor,text:editor?.querySelector('textarea[aria-label="読み上げ文"]')?.value??null,
  guard:!!useEditorControls.getState().take,confirmLog:[...window.__confirmLog],
 };
}
export function closeTake(){
 window.__confirmAnswer=true;
 const btn=document.querySelector('section.take-editor:not([data-lazy-loading]) button[aria-label="音声編集を閉じる"]');
 if(!btn)throw Error('take close button missing');
 btn.click();return true;
}
export function stopPlayback(){
 const btn=document.querySelector('.audio-controls button[title="停止"]');
 if(btn&&!btn.disabled)btn.click();
 return !useViewerStore.getState().castTurn;
}
export function playButtonCenter(){
 const btn=document.querySelector('.audio-controls button[data-cast-play]');
 if(!btn)throw Error('play button missing');
 const r=btn.getBoundingClientRect();
 return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,disabled:btn.disabled,label:btn.textContent?.trim()??''};
}
export function playbackInfo(){
 const st=useViewerStore.getState();
 const turn=st.castTurn;
 return {
  castTurn:turn?{index:turn.index,playing:turn.playing,paused:turn.paused,slot:turn.slot,leaving:!!turn.leaving}:null,
  status:document.querySelector('.audio-track span')?.textContent??'',
  playLabel:document.querySelector('.audio-controls button[data-cast-play]')?.textContent?.trim()??'',
  stageButtons:document.querySelectorAll('.theatre>button[data-sprite]').length,
  focused:document.querySelectorAll('.theatre>button[data-focus="true"]').length,
 };
}
export function soundState(){return {...useSoundNav.getState()};}
export function directionState(){return {nav:!!useDirectionNav.getState().nav,opening:!!useDirectionNav.getState().opening};}
export function editorControlsState(){const g=useEditorControls.getState();return {stage:!!g.stage,sound:!!g.sound,take:!!g.take};}
export function openSettings(){
 const b=barButton('設定');if(!b)throw Error('settings button missing');b.click();return true;
}

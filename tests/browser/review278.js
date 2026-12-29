// Isolated browser checks for UI review items #3-#7 (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {exportLightBackup} from '/src/core/backup.ts';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(fn,label,timeout=10000){
 const start=Date.now();
 while(Date.now()-start<timeout){const value=await fn();if(value)return value;await sleep(50);}
 throw Error('timeout: '+label);
}
const barButton=label=>document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const labelOf=el=>el?.getAttribute?.('aria-label')||el?.textContent?.trim().replace(/\s+/g,' ').slice(0,30)||'';
export function parseColor(value){
 const text=String(value);
 const m=text.match(/^rgba?\(([^)]+)\)/);
 if(m)return m[1].split(/[,\s/]+/).slice(0,3).map(Number);
 const s=text.match(/^color\(srgb\s+([^)]+)\)/);
 if(s)return s[1].split(/[\s/]+/).slice(0,3).map(v=>Math.round(Number(v)*255));
 const c=document.createElement('canvas');c.width=c.height=1;
 const ctx=c.getContext('2d');ctx.fillStyle=text;ctx.fillRect(0,0,1,1);
 return Array.from(ctx.getImageData(0,0,1,1).data.slice(0,3));
}
export function contrast(a,b){
 const lum=rgb=>{
  const [r,g,bl]=rgb.map(v=>{const s=v/255;return s<=0.03928?s/12.92:Math.pow((s+0.055)/1.055,2.4)});
  return 0.2126*r+0.7152*g+0.0722*bl;
 };
 const l1=lum(a),l2=lum(b);
 return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);
}
const tokenColor=name=>{
 const el=document.createElement('span');el.style.color=`var(${name})`;document.body.append(el);
 const color=parseColor(getComputedStyle(el).color);el.remove();return color;
};
const focusableIn=panel=>panel?[...panel.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length>0):[];
function setNativeValue(el,value){
 const proto=el instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
 el.dispatchEvent(new Event('change',{bubbles:true}));
}

export async function setup(fixtureUrl){
 if(location.origin!=='http://localhost:4183')throw Error('Use isolated origin http://localhost:4183');
 await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
 try{localStorage.clear();}catch{}
 useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null,localVarOverrides:{}});
 setSoundLine(null);useDirectionNav.setState({nav:null});
 await sleep(250);
 const input=await waitFor(()=>document.querySelector('input[type=file][accept*=".charx"]'),'shelf file input');
 const zone=input.parentElement;
 const res=await fetch(fixtureUrl);
 if(!res.ok)throw Error('fixture fetch failed: '+res.status);
 const bytes=new Uint8Array(await res.arrayBuffer());
 const file=new File([bytes],'bell-277c-qa.charx',{type:'application/octet-stream'});
 const dt=new DataTransfer();dt.items.add(file);
 for(const type of ['dragenter','dragover','drop']){
  zone.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt}));
 }
 await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'viewer bar after drop',25000);
 const active=await waitFor(()=>useViewerStore.getState().activeCartridge,'active cartridge',15000);
 bind();
 return {id:active.id,name:active.name,lines:active.card.data.extensions.byobu.lines.length};
}
function bind(){
 window.__review278={
  report,openSettings,modalInfo,focusModalEdge,restoreFromSettings,openWorkFromShelf,directSelect,
  cgEditorCheck,closeDirection,soundWaveCheck,trimState,focusField,blurField,closeSound,
  applyLightTheme,prepareLightReload,openSettingsLight,lightSettingsCheck,closeSettings,viewerBarErrorCheck,
  directionJumpCheck,openDirectionPanel,
 };
}
export async function attach(){
 await waitFor(()=>document.querySelector('.byobu-viewer-bar')||document.querySelector('input[type=file][accept*=".charx"]'),'app ready after reload',25000);
 await sleep(250);
 bind();
 return true;
}
export function report(){return failures.slice();}
const failures=[];

export async function openSettings(){
 const btn=barButton('設定');
 if(!btn)throw Error('設定 button missing');
 btn.focus();btn.click();
 await waitFor(()=>document.querySelector('.settings-shade [role="dialog"]'),'settings dialog');
 await sleep(120);
 return modalInfo();
}
export function modalInfo(){
 const panel=document.querySelector('.settings-shade [role="dialog"]');
 const items=focusableIn(panel);
 const active=document.activeElement;
 return {
  panel:!!panel,role:panel?.getAttribute('role'),ariaModal:panel?.getAttribute('aria-modal'),
  inModal:!!panel&&panel.contains(active),activeLabel:labelOf(active),activeIndex:items.indexOf(active),count:items.length,
  headerInert:!!document.querySelector('.work-header')?.inert,
  settingsButtonFocused:document.activeElement===barButton('設定'),
 };
}
export function focusModalEdge(which){
 const panel=document.querySelector('.settings-shade [role="dialog"]');
 const items=focusableIn(panel);
 (which==='last'?items[items.length-1]:items[0])?.focus();
 return modalInfo();
}
export async function restoreFromSettings(){
 const backup=await exportLightBackup();
 const input=document.querySelector('.settings-shade input[type=file][accept*=".json"]');
 if(!input)throw Error('backup input missing');
 const file=new File([backup],'backup-light.json',{type:'application/json'});
 const dt=new DataTransfer();dt.items.add(file);
 const original=window.confirm;window.confirm=()=>true;
 try{
  input.files=dt.files;
  input.dispatchEvent(new Event('change',{bubbles:true}));
  await waitFor(()=>!useViewerStore.getState().activeCartridge,'returned to shelf',30000);
 }finally{window.confirm=original;}
 await sleep(250);
 const state=useViewerStore.getState();
 return {
  overlayMode:state.overlayMode,shade:!!document.querySelector('.settings-shade'),
  shelf:!!document.querySelector('input[type=file][accept*=".charx"]'),
  cartridges:state.cartridges.map(c=>c.name),
  notice:state.notice,error:state.error,
 };
}
export async function directSelect(id){
 await useViewerStore.getState().selectCartridge(id);
 await sleep(300);
 return {overlayMode:useViewerStore.getState().overlayMode,shade:!!document.querySelector('.settings-shade'),active:useViewerStore.getState().activeCartridge?.id??null};
}

export async function openWorkFromShelf(){ const state=useViewerStore.getState();
 const name=state.cartridges[0]?.name;
 const row=[...document.querySelectorAll('div')].find(el=>getComputedStyle(el).cursor==='pointer'&&el.textContent?.includes(name)&&el.textContent?.includes('アセット'));
 if(!row)throw Error('work row missing: '+name);
 row.click();
 await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'viewer opened from shelf',15000);
 await sleep(250);
 const after=useViewerStore.getState();
 return {name,overlayMode:after.overlayMode,shade:!!document.querySelector('.settings-shade'),active:after.activeCartridge?.name};
}

export async function openDirectionPanel(index=0){
 setSoundLine(null);
 const work=useViewerStore.getState().activeCartridge;
 useViewerStore.setState({stagePosition:{owner:work,index},notice:null,error:null});
 await sleep(350);
 const btn=barButton('演出');
 if(!btn||btn.disabled)throw Error('演出 button disabled');
 if(btn.getAttribute('aria-expanded')!=='true')btn.click();
 const panel=await waitFor(()=>document.querySelector('.direction-panel'),'direction panel');
 await sleep(120);
 return panel;
}
export async function closeDirection(){
 const original=window.confirm;window.confirm=()=>true;
 try{
  const close=document.querySelector('button.direction-close:not(.cg-fold)');
  if(document.querySelector('.direction-panel')&&close)close.click();
  await waitFor(()=>!document.querySelector('.direction-panel'),'direction closed');
 }finally{window.confirm=original;}
 await sleep(100);
 return true;
}
export async function cgEditorCheck(){
 await openDirectionPanel(7);
 let panel=document.querySelector('.direction-panel');
 const cgBtn=[...panel.querySelectorAll('button')].find(b=>b.textContent?.trim()==='CG編集');
 if(!cgBtn)throw Error('CG編集 button missing');
 cgBtn.click();
 await waitFor(()=>panel.querySelector('select[aria-label="CG画像"]'),'CG editor');
 await waitFor(()=>panel.querySelectorAll('select[aria-label="CG画像"] option').length>1,'CG image options');
 const header1=panel.querySelector('b')?.textContent?.trim();
 const original=window.confirm;window.confirm=()=>true;
 let header2='';
 try{
  const remove=[...panel.querySelectorAll('button')].find(b=>b.textContent?.trim()==='CGを外す');
  if(!remove)throw Error('CGを外す button missing');
  remove.click();
  await sleep(200);
  header2=panel.querySelector('b')?.textContent?.trim();
 }finally{window.confirm=original;}
 const select=panel.querySelector('select[aria-label="CG画像"]');
 const value=[...select.options].map(o=>o.value).find(v=>v&&v!==select.value);
 setNativeValue(select,value);
 await sleep(200);
 const header3=panel.querySelector('b')?.textContent?.trim();
 const saveBtn=[...panel.querySelectorAll('button')].find(b=>b.textContent?.trim()==='CGを保存');
 if(!saveBtn)throw Error('CGを保存 button missing');
 saveBtn.click();
 await waitFor(()=>useViewerStore.getState().notice?.includes('イベントCGを作品に保存'),'CG saved',10000);
 await sleep(200);
 const work=useViewerStore.getState().activeCartridge;
 const row=await db.cartridges.get(work.id);
 const lines=row.card.data.extensions.byobu.lines;
 return {
  header1,header2,header3,value,
  asset6:lines[6]?.art?.asset??null,asset7:lines[7]?.art?.asset??null,asset8:lines[8]?.art?.asset??null,
  notice:useViewerStore.getState().notice,
 };
}

function findSoundWave(){
 const dialog=document.querySelector('dialog.sound-editor');
 if(!dialog)throw Error('sound editor not open');
 const fieldset=[...dialog.querySelectorAll('fieldset')].find(f=>f.querySelector('select[aria-label="効果音 素材"]')?.value==='二つの音');
 if(!fieldset)throw Error('二つの音 fieldset missing');
 const wave=fieldset.querySelector('details.sound-wave');
 if(!wave)throw Error('sound-wave details missing');
 return wave;
}
export async function soundWaveCheck(){
 setSoundLine(null);await sleep(120);
 const btn=barButton('音響');
 if(!btn||btn.disabled)throw Error('音響 button disabled');
 if(!document.querySelector('dialog.sound-editor'))btn.click();
 const dialog=await waitFor(()=>document.querySelector('dialog.sound-editor'),'sound editor');
 await waitFor(()=>{
  const b=dialog.querySelector('button[aria-label="閉じる"]');return b&&!b.disabled;
 },'sound editor ready');
 const wave=findSoundWave();
 if(!wave.open)wave.querySelector(':scope > summary')?.click();
 await waitFor(()=>wave.querySelector('.wave-canvas'),'wave canvas',20000);
 const inner=[...wave.querySelectorAll('details')].find(d=>d.querySelector('input[aria-label="使用終了"]'));
 if(!inner)throw Error('trim details missing');
 inner.open=true;
 await waitFor(()=>{
  const end=inner.querySelector('input[aria-label="使用終了ms"]');
  return end&&end.getBoundingClientRect().width>0;
 },'trim inputs visible');
 return trimState();
}
function trimInput(label){
 const wave=findSoundWave();
 const el=wave.querySelector(`input[aria-label="${label}"]`);
 if(!el)throw Error('input missing: '+label);
 return el;
}
export function trimState(){
 const dialog=document.querySelector('dialog.sound-editor');
 if(!dialog)return {dialogOpen:false};
 const wave=findSoundWave();
 const start=wave.querySelector('input[aria-label="使用開始ms"]');
 const end=wave.querySelector('input[aria-label="使用終了ms"]');
 const offset=wave.querySelector('input[aria-label="波形の時間差"]');
 const summary=[...wave.querySelectorAll('details > summary')].map(s=>s.textContent??'').find(t=>t.startsWith('使用範囲'))??'';
 const active=document.activeElement;
 return {
  dialogOpen:true,start:start?.value??null,end:end?.value??null,
  startMin:start?.min??null,startMax:start?.max??null,endMin:end?.min??null,endMax:end?.max??null,
  startTyping:start?.dataset.typing??null,endTyping:end?.dataset.typing??null,
  offset:offset?.value??null,offsetTyping:offset?.dataset.typing??null,
  summary,activeLabel:labelOf(active),
 };
}
export function focusField(label){
 const el=trimInput(label);
 el.scrollIntoView({block:'center',inline:'nearest'});
 el.focus();el.select();
 return trimState();
}
export function blurField(){
 const active=document.activeElement;
 if(active instanceof HTMLElement)active.blur();
 return trimState();
}
export async function closeSound(){
 const original=window.confirm;window.confirm=()=>true;
 try{
  const dialog=document.querySelector('dialog.sound-editor');
  const btn=dialog?.querySelector('button[aria-label="閉じる"]');
  if(dialog&&btn&&!btn.disabled)btn.click();
  await waitFor(()=>!document.querySelector('dialog.sound-editor'),'sound editor closed');
 }finally{window.confirm=original;}
 await sleep(150);
 return true;
}

export async function applyLightTheme(){
 const palette={bg:'#f5f2eb',surface:'#fffdf7',surface2:'#ebe5d8',border:'#c9bfa8',text:'#262018',accent:'#8a5a1f',prose:'#5b5142'};
 localStorage.setItem('byobu.customColors',JSON.stringify(palette));
 await useViewerStore.getState().setTheme('Default');
 await sleep(180);
 return {
  surface:tokenColor('--fuf-surface'),surface2:tokenColor('--fuf-surface2'),
  border:tokenColor('--fuf-border'),text:tokenColor('--fuf-text'),accent:tokenColor('--fuf-accent'),
 };
}
export async function prepareLightReload(){
 const palette={bg:'#f5f2eb',surface:'#fffdf7',surface2:'#ebe5d8',border:'#c9bfa8',text:'#262018',accent:'#8a5a1f',prose:'#5b5142'};
 localStorage.setItem('byobu.customColors',JSON.stringify(palette));
 await useViewerStore.getState().setTheme('Default');
 await sleep(120);
 return true;
}
export async function openSettingsLight(){
 const info=await openSettings();
 return info;
}
export async function lightSettingsCheck(){
 const panel=document.querySelector('.settings-shade [role="dialog"]');
 if(!panel)throw Error('settings not open');
 const tokens={surface:tokenColor('--fuf-surface'),surface2:tokenColor('--fuf-surface2'),border:tokenColor('--fuf-border'),text:tokenColor('--fuf-text'),bg:tokenColor('--fuf-bg')};
 const sectionFor=text=>{
  const heading=[...panel.querySelectorAll('div')].find(d=>d.children.length===0&&d.textContent?.trim()===text);
  return heading?.parentElement??null;
 };
 const themeSection=sectionFor('カラーテーマ');
 const dataSection=sectionFor('データ');
 const bgOf=el=>el?parseColor(getComputedStyle(el).backgroundColor):null;
 const borderOf=el=>el?parseColor(getComputedStyle(el).borderTopColor):null;
 const leftovers=[];
 for(const el of document.querySelectorAll('.settings-shade *')){
  const cs=getComputedStyle(el);
  for(const [prop,val] of [['backgroundColor',cs.backgroundColor],['borderTopColor',cs.borderTopColor],['borderBottomColor',cs.borderBottomColor],['color',cs.color]]){
   if(/^rgba\(255,\s*255,\s*255,\s*0\.\d+\)$/.test(val)||/^rgba\(0,\s*0,\s*0,\s*0\.28\)$/.test(val)){
    leftovers.push({prop,val,text:(el.textContent??'').trim().slice(0,24)});
   }
  }
 }
 const delBtn=[...panel.querySelectorAll('button')].find(b=>b.textContent?.trim()==='全データ削除');
 const delColor=delBtn?parseColor(getComputedStyle(delBtn).color):null;
 const dataBg=bgOf(dataSection);
 const delContrast=delColor&&dataBg?contrast(delColor,dataBg):0;
 const customEditor=themeSection?.querySelector('div[style*="border-radius"]');
 return {
  tokens,
  panelBg:bgOf(panel),panelColor:getComputedStyle(panel).color,
  themeBg:bgOf(themeSection),themeBorder:borderOf(themeSection),
  dataBg,dataBorder:borderOf(dataSection),
  leftovers,delColor,delContrast,
  customBg:customEditor?bgOf(customEditor):null,
 };
}
export async function closeSettings(){
 const close=document.querySelector('.settings-shade .settings-head button[aria-label="閉じる"]');
 if(close)close.click();
 await waitFor(()=>!document.querySelector('.settings-shade'),'settings closed');
 await sleep(250);
 return {headerInert:!!document.querySelector('.work-header')?.inert,activeLabel:labelOf(document.activeElement)};
}
export async function viewerBarErrorCheck(){
 useViewerStore.setState({error:'テスト用エラー表示',notice:null});
 const el=await waitFor(()=>document.querySelector('.work-header [role="status"]'),'viewer status');
 const cs=getComputedStyle(el);
 const color=parseColor(cs.color),bg=parseColor(cs.backgroundColor);
 return {text:el.textContent??'',color,bg,contrast:contrast(color,bg),border:cs.borderTopColor};
}
export async function directionJumpCheck(){
 await openDirectionPanel(0);
 const panel=document.querySelector('.direction-panel');
 const target=[...panel.querySelectorAll('button')].find(b=>['左右反転','全体表示'].includes(b.textContent?.trim()??''));
 if(!target)throw Error('dirtying button missing');
 target.click();
 await sleep(120);
 const nav=useDirectionNav.getState().nav;
 if(!nav?.move)throw Error('direction nav missing');
 nav.move(2);
 const jump=await waitFor(()=>panel.querySelector('.direction-jump'),'direction jump');
 const cs=getComputedStyle(jump);
 const color=parseColor(cs.color),bg=parseColor(cs.backgroundColor);
 const result={text:jump.textContent??'',color,bg,contrast:contrast(color,bg),background:cs.backgroundImage};
 const dismiss=[...jump.querySelectorAll('button')].find(b=>b.textContent?.trim()==='移動しない');
 dismiss?.click();
 await sleep(100);
 await closeDirection();
 return result;
}

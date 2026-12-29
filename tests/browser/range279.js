// Browser checks for app-wide themed range tracks (localhost:4181 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const failures=[];
const ok=(name,cond,detail='')=>{if(!cond)failures.push(name+(detail?`: ${detail}`:''));};
async function waitFor(fn,label,timeout=8000){
 const start=Date.now();
 while(Date.now()-start<timeout){const value=fn();if(value)return value;await sleep(50);}
 throw Error('timeout: '+label);
}
const barButton=label=>document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
function parseColor(value){
 const m=String(value).match(/rgba?\(([^)]+)\)/);
 if(!m)throw Error('cannot parse color: '+value);
 return m[1].split(',').slice(0,3).map(v=>Math.round(Number(v.trim())));
}
function tokenColor(name){
 const el=document.createElement('span');
 el.style.color=`var(${name})`;
 document.body.append(el);
 const result=getComputedStyle(el).color;
 el.remove();
 return parseColor(result);
}
function findSlider(kind){
 const dialog=document.querySelector('dialog.sound-editor');
 if(kind==='volume'){
  const label=[...(dialog?.querySelectorAll('.sound-settings label')??[])]
   .find(l=>l.textContent?.trim().startsWith('音量'));
  return label?.querySelector('input[type="range"]')??null;
 }
 if(kind==='trimStart')return dialog?.querySelector('input[aria-label="使用開始"]')??null;
 if(kind==='trimEnd')return dialog?.querySelector('input[aria-label="使用終了"]')??null;
 if(kind==='playback')return document.querySelector('.audio-track input[aria-label="台詞位置"]')??null;
 if(kind==='crop')return document.querySelector('.settings-shade input[type="range"]')??null;
 if(kind==='direction')return document.querySelector('.direction-panel input[type="range"]')??null;
 return null;
}
function sliderState(kind){
 const el=findSlider(kind);
 if(!el)return null;
 const r=el.getBoundingClientRect();
 const min=Number(el.min===''?0:el.min),max=Number(el.max===''?100:el.max),value=Number(el.value);
 const ratio=max>min?Math.min(1,Math.max(0,(value-min)/(max-min))):0;
 const sync={};
 if(kind==='volume')sync.label=el.closest('label')?.textContent??'';
 if(kind==='trimStart'||kind==='trimEnd'){
  const num=el.closest('label')?.querySelector('input[type=number]');
  sync.number=num?Number(num.value):null;
  sync.summary=[...document.querySelectorAll('dialog.sound-editor details summary')]
   .map(s=>s.textContent??'').find(t=>t.startsWith('使用範囲'))??'';
 }
 if(kind==='playback'){
  sync.counter=document.querySelector('.audio-track b')?.textContent??'';
  sync.position=useViewerStore.getState().stagePosition?.index??null;
 }
 if(kind==='crop'){
  sync.blockText=el.closest('div')?.parentElement?.textContent??'';
 }
 if(kind==='direction'){
  sync.number=el.closest('label')?.querySelector('input[type=number]')?.value??'';
 }
 return {
  kind,type:el.type,inputMode:el.getAttribute('inputmode'),
  rect:{x:r.left,y:r.top,width:r.width,height:r.height},
  value,min,max,step:el.step,ratio,
  progress:el.style.getPropertyValue('--range-progress')||getComputedStyle(el).getPropertyValue('--range-progress'),
  appearance:getComputedStyle(el).appearance,
  webkitAppearance:getComputedStyle(el).webkitAppearance,
  touchAction:getComputedStyle(el).touchAction,
  disabled:el.disabled,
  active:document.activeElement===el,
  sync,
 };
}
function focusSlider(kind){
 const el=findSlider(kind);
 if(!el)throw Error('slider not found: '+kind);
 el.scrollIntoView({block:'center',inline:'nearest'});
 el.focus();
 const r=el.getBoundingClientRect();
 const min=Number(el.min===''?0:el.min),max=Number(el.max===''?100:el.max),value=Number(el.value);
 const ratio=max>min?Math.min(1,Math.max(0,(value-min)/(max-min))):0;
 const y=r.top+r.height/2;
 const filledFrac=Math.max(0.03,Math.min(0.18,ratio*0.5));
 let unfilledFrac=ratio<0.72?ratio+(1-ratio)*0.55:ratio+Math.max(0.06,(1-ratio)*0.5);
 unfilledFrac=Math.min(0.96,Math.max(ratio+0.04,unfilledFrac));
 return {
  ...sliderState(kind),
  points:{
   filled:{x:r.left+r.width*filledFrac,y},
   unfilled:{x:r.left+r.width*unfilledFrac,y},
  },
 };
}

export async function setup(fixtureUrl){
 if(location.origin!=='http://localhost:4181')throw Error('Use isolated range279 origin http://localhost:4181');
 await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
 try{localStorage.clear();}catch{}
 useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null,localVarOverrides:{}});
 setSoundLine(null);useDirectionNav.setState({nav:null});
 const response=await fetch(fixtureUrl);
 if(!response.ok)throw Error('fixture fetch failed: '+response.status);
 const bytes=new Uint8Array(await response.arrayBuffer());
 const {id}=await parseAndStoreCharx(new File([bytes],'bell-276e.charx'));
 await useViewerStore.getState().bootstrap();
 await useViewerStore.getState().selectCartridge(id);
 await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'viewer bar');
 window.__range279={
  report,setTheme,openSound,closeDialogs,openTrim,openSettings,openDirection,
  sliderState,focusSlider,findSlider,setCropVars,samplePng,
 };
 return {ok:true};
}

export function report(){return failures.slice();}

export async function setTheme(theme){
 if(theme==='Default'){
  localStorage.setItem('byobu.customColors',JSON.stringify({bg:'#101018',surface:'#171722',surface2:'#20202e',border:'#7a5cff',text:'#f2f0ff',accent:'#ffb347',prose:'#b8b4d9'}));
 }
 await useViewerStore.getState().setTheme(theme);
 await sleep(140);
 return {theme,accent:tokenColor('--fuf-accent'),border:tokenColor('--fuf-border'),surface2:tokenColor('--fuf-surface2')};
}

export async function openSound(){
 const btn=barButton('音響');
 if(!btn)throw Error('音響 button missing');
 if(!document.querySelector('dialog.sound-editor'))btn.click();
 const dialog=await waitFor(()=>document.querySelector('dialog.sound-editor'),'sound editor');
 await waitFor(()=>{
  const b=dialog.querySelector('button[aria-label="閉じる"]');
  return b&&!b.disabled;
 },'sound editor ready');
 return true;
}

export async function closeDialogs(){
 const originalConfirm=window.confirm;
 window.confirm=()=>true;
 try{
  const sound=document.querySelector('dialog.sound-editor');
  if(sound){
   const close=sound.querySelector('button[aria-label="閉じる"]');
   if(close&&!close.disabled)close.click();
   await waitFor(()=>!document.querySelector('dialog.sound-editor'),'sound editor closed');
  }
  const shade=document.querySelector('.settings-shade');
  if(shade){
   shade.querySelector('.settings-head button[aria-label="閉じる"]')?.click();
   await waitFor(()=>!document.querySelector('.settings-shade'),'settings closed');
  }
  const dir=document.querySelector('.direction-panel');
  if(dir){
   const btn=barButton('演出');
   if(btn&&btn.getAttribute('aria-expanded')==='true')btn.click();
   await waitFor(()=>!document.querySelector('.direction-panel'),'direction closed');
  }
 }finally{window.confirm=originalConfirm;}
 return true;
}

export async function openTrim(){
 const dialog=document.querySelector('dialog.sound-editor');
 if(!dialog)throw Error('sound editor not open');
 const wave=dialog.querySelector('details.sound-wave');
 if(!wave)throw Error('sound-wave details missing');
 if(!wave.open)wave.querySelector(':scope > summary')?.click();
 await waitFor(()=>wave.querySelector('.wave-canvas')||wave.querySelector('small')?.textContent?.includes('準備'),'wave load',12000);
 const canvas=await waitFor(()=>wave.querySelector('.wave-canvas'),'wave canvas visible',12000);
 const inner=[...wave.querySelectorAll('details')].find(d=>d.querySelector('input[aria-label="使用開始"]'));
 if(!inner)throw Error('trim details missing');
 inner.open=true;
 await waitFor(()=>{
  const el=inner.querySelector('input[aria-label="使用開始"]');
  return el&&el.getBoundingClientRect().width>0;
 },'trim slider visible');
 return {canvas:!!canvas};
}

export async function openSettings(){
 useViewerStore.setState({localVarOverrides:{...(useViewerStore.getState().localVarOverrides??{}),fuf_s1:'rubi_standing_normal',fuf_snm1:'ルビー'}});
 const btn=barButton('設定');
 if(!btn)throw Error('設定 button missing');
 btn.click();
 await waitFor(()=>document.querySelector('.settings-shade'),'settings open');
 const input=await waitFor(()=>document.querySelector('.settings-shade input[type="range"]'),'settings range');
 return {count:document.querySelectorAll('.settings-shade input[type="range"]').length,x:input.getBoundingClientRect().x};
}

export async function openDirection(){
 const btn=barButton('演出');
 if(!btn||btn.disabled)return {available:false,count:0};
 if(btn.getAttribute('aria-expanded')!=='true')btn.click();
 await waitFor(()=>document.querySelector('.direction-panel'),'direction panel');
 const count=document.querySelectorAll('.direction-panel input[type="range"]').length;
 return {available:true,count};
}

export async function setCropVars(){return true;}

export async function samplePng(base64,points){
 const img=new Image();
 img.src='data:image/png;base64,'+base64;
 await img.decode();
 const canvas=new OffscreenCanvas(img.width,img.height);
 const ctx=canvas.getContext('2d');
 ctx.drawImage(img,0,0);
 return points.map(point=>{
  const [x,y]=Array.isArray(point)?point:[point.x,point.y];
  const cx=Math.max(0,Math.min(img.width-1,Math.round(x)));
  const cy=Math.max(0,Math.min(img.height-1,Math.round(y)));
  return Array.from(ctx.getImageData(cx,cy,1,1).data.slice(0,3));
 });
}

// Isolated browser checks for shared icon controls + header geometry (localhost:4181 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const failures=[];
const ok=(name,cond,detail='')=>{if(!cond)failures.push(name+(detail?`: ${detail}`:''));};
async function waitFor(fn,label,timeout=5000){
 const start=Date.now();
 while(Date.now()-start<timeout){const value=fn();if(value)return value;await sleep(50);}
 throw Error('timeout: '+label);
}
const rect=el=>{const r=el.getBoundingClientRect();return {x:+r.x.toFixed(2),y:+r.y.toFixed(2),w:+r.width.toFixed(2),h:+r.height.toFixed(2)};};
const same=(a,b,t=0.75)=>a&&b&&Math.abs(a.x-b.x)<=t&&Math.abs(a.y-b.y)<=t&&Math.abs(a.w-b.w)<=t&&Math.abs(a.h-b.h)<=t;
const near=(a,b,t=0.75)=>Number.isFinite(a)&&Math.abs(a-b)<=t;
const BAR_LABELS=['屏風に戻る','演出','音響','素材','読込','設定'];
const barButton=label=>document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const headerHeight=()=>document.querySelector('.work-header .byobu-viewer-bar').getBoundingClientRect().height;
function checkIconButton(scope,name,label,{title=true}={}){
 const b=scope.querySelector(`button[aria-label="${label}"]`);
 ok(`${name}: ${label} button exists`,!!b);
 if(!b)return null;
 ok(`${name}: ${label} type button`,b.type==='button');
 if(title) ok(`${name}: ${label} title tooltip`,!!b.getAttribute('title'),b.getAttribute('title')||'');
 const svg=b.querySelector('svg.byobu-icon');
 ok(`${name}: ${label} line svg`,!!svg&&svg.getAttribute('aria-hidden')==='true'&&svg.getAttribute('focusable')==='false'&&svg.getAttribute('fill')==='none'&&svg.getAttribute('stroke')==='currentColor'&&svg.getAttribute('viewBox')==='0 0 24 24');
 ok(`${name}: ${label} icon-only`,b.textContent.trim()==='',b.textContent.trim());
 return b;
}
function visibleTouchTarget(b,name,label){
 if(!b)return;
 const r=b.getBoundingClientRect();
 if(r.width<1||r.height<1)return;
 ok(`${name}: ${label} touch target`,r.width>=32&&r.height>=32,`${r.width.toFixed(1)}x${r.height.toFixed(1)}`);
}

export async function setup(fixtureUrl){
 if(location.origin!=='http://localhost:4181')throw Error('Use isolated icons276e origin http://localhost:4181');
 await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
 try{localStorage.clear();}catch{}
 useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null});
 setSoundLine(null);useDirectionNav.setState({nav:null});
 const response=await fetch(fixtureUrl);
 if(!response.ok)throw Error('fixture fetch failed: '+response.status);
 const bytes=new Uint8Array(await response.arrayBuffer());
 const {id}=await parseAndStoreCharx(new File([bytes],'bell-276e.charx'));
 await useViewerStore.getState().bootstrap();
 await useViewerStore.getState().selectCartridge(id);
 await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'viewer bar');
 localStorage.setItem('byobu.customColors',JSON.stringify({bg:'#101018',surface:'#171722',surface2:'#20202e',border:'#7a5cff',text:'#f2f0ff',accent:'#ffb347',prose:'#b8b4d9'}));
 await useViewerStore.getState().setTheme('Default');
 await sleep(120);
 ok('custom theme border token',getComputedStyle(document.documentElement).getPropertyValue('--fuf-border').trim().toLowerCase()==='#7a5cff',getComputedStyle(document.documentElement).getPropertyValue('--fuf-border').trim());
 const bar=document.querySelector('.byobu-viewer-bar');
 const labels=BAR_LABELS;
 const found=[...bar.querySelectorAll('button')].map(b=>b.getAttribute('aria-label')).filter(l=>labels.includes(l));
 ok('viewer bar has all six icon controls',found.length===labels.length,found.join(','));
 for(const label of labels){
  const b=checkIconButton(bar,'viewer bar',label);
  if(b&&label==='屏風に戻る')ok('viewer bar: back title keeps 屏風に戻る',b.title==='屏風に戻る',b.title);
 }
 ok('viewer bar: 読込 tooltip',barButton('読込')?.title==='ログJSON読込',barButton('読込')?.title||'');
 for(const label of ['演出','音響','素材','設定']){
  const b=barButton(label);
  ok(`viewer bar: ${label} aria-expanded initially false`,b?.getAttribute('aria-expanded')==='false',b?.getAttribute('aria-expanded')||'none');
  ok(`viewer bar: ${label} has title tooltip`,!!b?.getAttribute('title'),b?.getAttribute('title')||'');
 }
 window.__icons276e={checkViewport,report,prepareDrag,finishDrag,focusButton,focusClose,getTouchTarget};
 return {ok:true};
}

export function report(){return failures.slice();}

export async function checkViewport(label){
 await sleep(180);
 const bar=await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'bar');
 const mainH=headerHeight();
 const varH=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--byobu-main-header-h'));
 ok(`${label}: css header var matches main header`,near(varH,mainH),`${varH} vs ${mainH}`);
 const before=Object.fromEntries(BAR_LABELS.map(l=>[l,rect(barButton(l))]));
 const stable=where=>{for(const l of BAR_LABELS){const now=rect(barButton(l));ok(`${label} ${where}: ${l} coordinates stable`,same(before[l],now),JSON.stringify({before:before[l],after:now}));}};

 // SoundEditor: open via icon toggle, check header height/controls/minimize/restore/close.
 barButton('音響').click();
 const dialog=await waitFor(()=>document.querySelector('dialog.sound-editor'),'sound editor');
 await waitFor(()=>{const b=dialog.querySelector('button[aria-label="閉じる"]');return b&&!b.disabled;},'sound editor ready');
 ok(`${label}: 音響 aria-expanded true`,barButton('音響').getAttribute('aria-expanded')==='true');
 const edHead=dialog.querySelector(':scope > header.mix-request');
 ok(`${label}: sound editor header height matches main header`,near(edHead.getBoundingClientRect().height,mainH),`${edHead.getBoundingClientRect().height} vs ${mainH}`);
 stable('sound open');
 for(const l of ['位置を戻す','最小化','閉じる']){
  const b=checkIconButton(dialog,`${label} sound editor`,l,{title:l!=='最小化'});
  if(l==='最小化'&&b)ok(`${label}: minimize title tooltip`,!!b.getAttribute('title'),b.getAttribute('title')||'');
  visibleTouchTarget(b,`${label} sound editor`,l);
 }
 ok(`${label}: reset control keeps sound-reset class`,!!dialog.querySelector('button[aria-label="位置を戻す"].sound-reset'));
 const minBtn=dialog.querySelector('button[aria-label="最小化"]');
 const closeBtn=dialog.querySelector('button[aria-label="閉じる"]');
 const minRect=rect(minBtn),closeRect=rect(closeBtn);
 minBtn.click();
 await waitFor(()=>dialog.classList.contains('minimized'),'minimized');
 ok(`${label}: minimize exposes restore name`,!!dialog.querySelector('button[aria-label="元に戻す"]'));
 ok(`${label}: minimize keeps aria-expanded=false`,dialog.querySelector('button[aria-label="元に戻す"]').getAttribute('aria-expanded')==='false');
 ok(`${label}: minimize icon changes`,dialog.querySelector('button[aria-label="元に戻す"] svg')?.getAttribute('data-icon')==='restore');
 ok(`${label}: minimized header height matches`,near(edHead.getBoundingClientRect().height,mainH),`${edHead.getBoundingClientRect().height} vs ${mainH}`);
 ok(`${label}: minimize/restore keeps coordinates`,same(minRect,rect(dialog.querySelector('button[aria-label="元に戻す"]'))),JSON.stringify({minRect,restore:rect(dialog.querySelector('button[aria-label="元に戻す"]'))}));
 ok(`${label}: close button keeps coordinates while minimized`,same(closeRect,rect(dialog.querySelector('button[aria-label="閉じる"]'))));
 dialog.querySelector('button[aria-label="元に戻す"]').click();
 await waitFor(()=>!dialog.classList.contains('minimized'),'restored');
 ok(`${label}: restore returns minimize name`,!!dialog.querySelector('button[aria-label="最小化"]'));
 ok(`${label}: restore aria-expanded=true`,dialog.querySelector('button[aria-label="最小化"]').getAttribute('aria-expanded')==='true');
 ok(`${label}: restore header height matches`,near(edHead.getBoundingClientRect().height,mainH));
 dialog.querySelector('button[aria-label="閉じる"]').click();
 await waitFor(()=>!document.querySelector('dialog.sound-editor'),'sound editor closed');
 ok(`${label}: 音響 aria-expanded false after close`,barButton('音響').getAttribute('aria-expanded')==='false');
 stable('sound closed');

 // SoundAssets / material pane: close control, header height, themed row border, clarified note.
 barButton('素材').click();
 const pane=await waitFor(()=>document.querySelector('aside.sound-editor.material-pane'),'material pane');
 ok(`${label}: 素材 aria-expanded true`,barButton('素材').getAttribute('aria-expanded')==='true');
 const matHead=pane.querySelector(':scope > header');
 ok(`${label}: material header height matches main header`,near(matHead.getBoundingClientRect().height,mainH),`${matHead.getBoundingClientRect().height} vs ${mainH}`);
 checkIconButton(matHead,`${label} material`,`閉じる`);
 stable('material open');
 const note=pane.textContent||'';
 ok(`${label}: material note mentions 表示名を継承`,note.includes('表示名を継承'));
 ok(`${label}: material note mentions クリップ名`,note.includes('クリップ名'));
 ok(`${label}: material note says memo not included`,/メモ[^。]*含まれ/.test(note),note.slice(0,220));
 const row=await waitFor(()=>pane.querySelector('.sound-asset-list > div'),'material row');
 const probe=document.createElement('span');
 probe.style.color='var(--fuf-border)';document.body.append(probe);
 const expectedBorder=getComputedStyle(probe).color;probe.remove();
 ok(`${label}: material row uses theme border token`,getComputedStyle(row).borderTopColor===expectedBorder,`${getComputedStyle(row).borderTopColor} vs ${expectedBorder}`);
 matHead.querySelector('button[aria-label="閉じる"]').click();
 await waitFor(()=>!document.querySelector('aside.sound-editor.material-pane'),'material pane closed');
 ok(`${label}: 素材 aria-expanded false after close`,barButton('素材').getAttribute('aria-expanded')==='false');
 stable('material closed');

 // Settings modal: icon close, matching header height, no Viewer wording.
 barButton('設定').click();
 const shade=await waitFor(()=>document.querySelector('.settings-shade'),'settings modal');
 const setHead=shade.querySelector('.settings-head');
 ok(`${label}: settings header exists`,!!setHead);
 if(setHead){
  ok(`${label}: settings header height matches main header`,near(setHead.getBoundingClientRect().height,mainH),`${setHead.getBoundingClientRect().height} vs ${mainH}`);
  checkIconButton(setHead,`${label} settings`,`閉じる`);
  visibleTouchTarget(setHead.querySelector('button[aria-label="閉じる"]'),`${label} settings`,`閉じる`);
  ok(`${label}: Viewer wording removed`,!shade.textContent.includes('Viewer'));
 }
 stable('settings open');
 setHead.querySelector('button[aria-label="閉じる"]').click();
 await waitFor(()=>!document.querySelector('.settings-shade'),'settings closed');
 ok(`${label}: 設定 aria-expanded false after close`,barButton('設定').getAttribute('aria-expanded')==='false');
 stable('settings closed');

 // 演出 toggle keeps coordinates and state (when enabled in stage mode).
 const stageBtn=barButton('演出');
 if(stageBtn&&!stageBtn.disabled){
  stageBtn.click();
  await waitFor(()=>stageBtn.getAttribute('aria-expanded')==='true','stage edit open');
  ok(`${label}: 演出 aria-expanded true`,stageBtn.getAttribute('aria-expanded')==='true');
  stable('stage open');
  stageBtn.click();
  await waitFor(()=>stageBtn.getAttribute('aria-expanded')==='false','stage edit closed');
  stable('stage closed');
 } else {
  ok(`${label}: 演出 toggle available`,false,stageBtn?(stageBtn.disabled?'disabled':'missing'):'missing');
 }
 return report();
}

export async function prepareDrag(){
 const bar=document.querySelector('.byobu-viewer-bar');
 barButton('音響').click();
 const dialog=await waitFor(()=>document.querySelector('dialog.sound-editor'),'sound editor for drag');
 await waitFor(()=>{const b=dialog.querySelector('button[aria-label="閉じる"]');return b&&!b.disabled;},'drag dialog ready');
 const handle=dialog.querySelector('.sound-handle');
 const r=handle.getBoundingClientRect();
 return {x:r.left+r.width/2,y:r.top+r.height/2,before:rect(dialog)};
}

export async function finishDrag(before){
 const dialog=await waitFor(()=>document.querySelector('dialog.sound-editor'),'sound editor after drag');
 const after=rect(dialog);
 ok('desktop drag: header drag moves sound editor',Math.abs(after.x-before.x)>8||Math.abs(after.y-before.y)>8,JSON.stringify({before,after}));
 const reset=dialog.querySelector('button[aria-label="位置を戻す"]');
 ok('desktop drag: reset control visible',!!reset&&getComputedStyle(reset).display!=='none');
 if(reset){reset.click();await sleep(100);const restored=rect(dialog);ok('desktop drag: reset returns position toward initial',Math.abs(restored.x-before.x)<Math.abs(after.x-before.x)+1&&Math.abs(restored.y-before.y)<Math.abs(after.y-before.y)+1,JSON.stringify({before,after,restored}));}
 dialog.querySelector('button[aria-label="閉じる"]').click();
 await waitFor(()=>!document.querySelector('dialog.sound-editor'),'drag dialog closed');
 return report();
}

export function focusButton(label){
 const b=barButton(label);
 if(b)b.focus();
 return document.activeElement===b;
}

export function focusClose(scopeSelector,label='閉じる'){
 const scope=document.querySelector(scopeSelector);
 const b=scope?.querySelector(`button[aria-label="${label}"]`);
 if(b)b.focus();
 return !!b&&document.activeElement===b;
}

export function getTouchTarget(label){
 const b=barButton(label);
 if(!b)return null;
 const r=b.getBoundingClientRect();
 return {x:r.left+r.width/2,y:r.top+r.height/2};
}

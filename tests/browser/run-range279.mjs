// Isolated headless Chrome runner for app-wide themed range track checks.
// Uses localhost:4181 (dev server) and the local fixture only; no extra deps.
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixturePath='E:/byobu-viewer/qa-astra/bell-276e.charx';
const outDir='E:/byobu-viewer/qa-astra/range279';
const chromeCandidates=[
 'C:/Program Files/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath=chromeCandidates.find(existsSync);
if(!chromePath)throw Error('Chrome/Edge not found');
if(!existsSync(fixturePath))throw Error('Fixture not found: '+fixturePath);
mkdirSync(outDir,{recursive:true});

const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname;
 if(pathname!=='/bell.charx'){res.writeHead(404);res.end('not found');return;}
 const stat=statSync(fixturePath);
 res.writeHead(200,{
  'content-type':'application/octet-stream',
  'content-length':stat.size,
  'access-control-allow-origin':'*',
  'cache-control':'no-store',
 });
 createReadStream(fixturePath).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureUrl=`http://127.0.0.1:${server.address().port}/bell.charx`;
const profile=mkdtempSync(path.join(os.tmpdir(),'byobu-range279-'));
const chrome=spawn(chromePath,[
 '--headless=new',
 '--disable-gpu',
 '--disable-background-networking',
 '--disable-component-update',
 '--disable-sync',
 '--metrics-recording-only',
 '--no-first-run',
 '--no-default-browser-check',
 '--user-data-dir='+profile,
 '--remote-debugging-port=0',
 '--window-size=1440,900',
 'about:blank',
],{stdio:'ignore'});

let ws;
const failed=[];
const errors=[];
const exceptions=[];
const notes=[];
const ok=(name,cond,detail='')=>{if(!cond)failed.push(name+(detail?`: ${detail}`:''));};
const near=(a,b,t=6)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=t;
const colorNear=(got,expected,t=8)=>Array.isArray(got)&&Array.isArray(expected)&&got.length>=3&&expected.length>=3&&got.slice(0,3).every((v,i)=>Math.abs(v-expected[i])<=t);
const pct=value=>{const m=String(value).match(/-?\d+(?:\.\d+)?/);return m?Number(m[0]):NaN;};
const progressNear=(progress,ratio,t=0.7)=>near(pct(progress),ratio*100,t);

try{
 const portFile=path.join(profile,'DevToolsActivePort');
 let port='';
 for(let i=0;i<150;i++){
  if(existsSync(portFile)){port=readFileSync(portFile,'utf8').trim().split(/\r?\n/)[0];if(port)break;}
  await sleep(100);
 }
 if(!port)throw Error('Chrome did not open a DevTools port');
 const base=`http://127.0.0.1:${port}`;
 let page;
 for(let i=0;i<50;i++){
  const targets=await (await fetch(base+'/json/list')).json();
  page=targets.find(t=>t.type==='page');
  if(page)break;
  await sleep(100);
 }
 if(!page?.webSocketDebuggerUrl)throw Error('No page target');
 ws=new WebSocket(page.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject;});
 let nextId=0;const pending=new Map();
 let send;
 ws.onmessage=ev=>{
  const msg=JSON.parse(ev.data);
  if(msg.id){
   const item=pending.get(msg.id);if(!item)return;pending.delete(msg.id);
   msg.error?item.reject(new Error(msg.error.message)):item.resolve(msg.result);
  }else if(msg.method==='Page.javascriptDialogOpening'){
   send?.('Page.handleJavaScriptDialog',{accept:true}).catch(()=>{});
  }else if(msg.method==='Runtime.exceptionThrown'){
   exceptions.push(msg.params?.exceptionDetails?.exception?.description??msg.params?.exceptionDetails?.text);
  }
 };
 send=(method,params={})=>new Promise((resolve,reject)=>{
  const id=++nextId;pending.set(id,{resolve,reject});
  ws.send(JSON.stringify({id,method,params}));
 });
 const evaluate=async(expression,awaitPromise=false)=>{
  const result=await send('Runtime.evaluate',{expression,awaitPromise,returnByValue:true});
  if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description??result.exceptionDetails.text);
  return result.result?.value;
 };
 await send('Runtime.enable');
 await send('Page.enable');
 await send('Page.navigate',{url:'http://localhost:4181/'});
 for(let i=0;i<100;i++){
  const state=await send('Runtime.evaluate',{expression:'document.readyState',returnByValue:true});
  if(state.result?.value==='complete')break;
  await sleep(100);
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false,screenWidth:1440,screenHeight:900});
 await sleep(400);

 const call=(method,...args)=>evaluate(`window.__range279.${method}(${args.map(a=>JSON.stringify(a)).join(',')})`,true);
 const clickAt=async(x,y)=>{
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
  await sleep(220);
 };
 const pressKey=async(key,code,vk)=>{
  await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
  await sleep(200);
 };
 const K={ArrowRight:['ArrowRight','ArrowRight',39],ArrowLeft:['ArrowLeft','ArrowLeft',37],Home:['Home','Home',36],End:['End','End',35]};
 const clickSlider=async(kind,frac)=>{
  let info=await call('focusSlider',kind);await sleep(120);
  info=await call('focusSlider',kind);await sleep(60);
  await clickAt(info.rect.x+info.rect.width*frac,info.rect.y+info.rect.height/2);
  return call('sliderState',kind);
 };
 const capture=async(saveName)=>{
  const shot=await send('Page.captureScreenshot',{format:'png',fromSurface:true});
  if(saveName)writeFileSync(path.join(outDir,saveName),Buffer.from(shot.data,'base64'));
  return shot.data;
 };
 const verifyPixels=async(name,kind,colors,saveName)=>{
  await call('focusSlider',kind);await sleep(150);
  const info=await call('focusSlider',kind);await sleep(60);
  ok(`${name}: slider has rendered box`,info.rect.width>0&&info.rect.height>0,JSON.stringify(info.rect));
  if(!(info.rect.width>0&&info.rect.height>0))return;
  const b64=await capture(saveName);
  const px=await evaluate(`window.__range279.samplePng(${JSON.stringify(b64)},${JSON.stringify([info.points.filled,info.points.unfilled])})`,true);
  const [filled,unfilled]=px;
  ok(`${name}: filled track pixel matches accent`,colorNear(filled,colors.accent,9),`got rgb(${filled}) expected rgb(${colors.accent})`);
  ok(`${name}: unfilled track pixel matches border`,colorNear(unfilled,colors.border,9),`got rgb(${unfilled}) expected rgb(${colors.border})`);
 };
 const checkNativeRange=async(name,state)=>{
  ok(`${name}: native input type=range`,state?.type==='range',state?.type);
  ok(`${name}: appearance removed`,state?.appearance==='none'||state?.webkitAppearance==='none',`${state?.appearance}/${state?.webkitAppearance}`);
  ok(`${name}: touch-action not disabled`,state?.touchAction!=='none',state?.touchAction);
 };
 const themeNames=['Tankin','One Dark Pro','Nord','Default'];

 let checkpoint='start';
 const mark=name=>{checkpoint=name;};
 try{
  mark('setup');
  await evaluate(`import('/tests/browser/range279.js?t=${Date.now()}').then(m=>m.setup(${JSON.stringify(fixtureUrl)}))`,true);
  ok('setup loaded viewer',await evaluate('!!document.querySelector(".byobu-viewer-bar")'));

  // ---------- Volume (SoundEditor) ----------
  mark('volume');
  await call('setTheme','Tankin');
  await call('openSound');
  let st=await clickSlider('volume',0.5);
  await checkNativeRange('volume',st);
  ok('volume: min/max preserved',st.min===0&&st.max===100,`${st.min}-${st.max}`);
  ok('volume: click sets value near half',Math.abs(st.value-50)<=3,String(st.value));
  ok('volume: percent label syncs',st.sync.label.includes(`${st.value}%`),st.sync.label);
  ok('volume: progress variable syncs',progressNear(st.progress,st.ratio),`${st.progress} vs ${(st.ratio*100).toFixed(1)}%`);

  const volumePixels={};
  for(const theme of themeNames){
   const colors=await call('setTheme',theme);
   const save=theme==='Tankin'?'desktop-tankin-volume.png':theme==='One Dark Pro'?'desktop-onedark-volume.png':theme==='Nord'?'desktop-nord-volume.png':'desktop-default-volume.png';
   await verifyPixels(`volume ${theme}`,'volume',colors,save);
   volumePixels[theme]=colors;
  }
  await call('setTheme','Tankin');
  await call('focusSlider','volume');
  let before=await call('sliderState','volume');
  await pressKey(...K.ArrowRight);
  let after=await call('sliderState','volume');
  ok('volume: keyboard ArrowRight increments 1',after.value===before.value+1,`${before.value} -> ${after.value}`);
  ok('volume: keyboard keeps label in sync',after.sync.label.includes(`${after.value}%`),after.sync.label);
  ok('volume: keyboard keeps progress in sync',progressNear(after.progress,after.ratio),`${after.progress} vs ${(after.ratio*100).toFixed(1)}%`);
  await pressKey(...K.End);
  let end=await call('sliderState','volume');
  ok('volume: End reaches max 100',end.value===100&&end.sync.label.includes('100%')&&progressNear(end.progress,1),`${end.value} / ${end.sync.label} / ${end.progress}`);
  await pressKey(...K.Home);
  let home=await call('sliderState','volume');
  ok('volume: Home reaches min 0',home.value===0&&home.sync.label.includes('0%')&&progressNear(home.progress,0),`${home.value} / ${home.sync.label} / ${home.progress}`);

  // ---------- Trimming (SoundWave) ----------
  mark('trim');
  await call('openTrim');
  const t0=await call('sliderState','trimStart'),e0=await call('sliderState','trimEnd');
  ok('trim: start/end sliders exist',!!t0&&!!e0);
  ok('trim: initial trim values and min/max preserved',t0.value===250&&t0.min===0&&t0.max===1749&&e0.value===1750&&e0.min===251&&e0.max>251,JSON.stringify({start:[t0.min,t0.value,t0.max],end:[e0.min,e0.value,e0.max]}));
  ok('trim: start number input initially syncs',t0.sync.number===250,String(t0.sync.number));
  ok('trim: end number input initially syncs',e0.sync.number===1750,String(e0.sync.number));
  await checkNativeRange('trim start',t0);
  let ts=await clickSlider('trimStart',0.38);
  ok('trim: click changes start slider',ts.value!==250&&ts.value>500,String(ts.value));
  ok('trim: start number input follows slider',ts.sync.number===ts.value,`${ts.sync.number} vs ${ts.value}`);
  ok('trim: range summary follows slider',ts.sync.summary.includes(`${ts.value}`)&&ts.sync.summary.includes('〜'),ts.sync.summary);
  ok('trim: progress variable syncs',progressNear(ts.progress,ts.ratio),`${ts.progress} vs ${(ts.ratio*100).toFixed(1)}%`);
  const tsPixels={};
  for(const theme of themeNames){
   const colors=await call('setTheme',theme);
   const save=theme==='Tankin'?'desktop-tankin-trim.png':theme==='Nord'?'desktop-nord-trim.png':null;
   await verifyPixels(`trim start ${theme}`,'trimStart',colors,save);
   tsPixels[theme]=colors;
  }
  await call('setTheme','Tankin');
  await call('focusSlider','trimStart');
  before=await call('sliderState','trimStart');
  await pressKey(...K.ArrowRight);
  after=await call('sliderState','trimStart');
  ok('trim: keyboard ArrowRight increments 1',after.value===before.value+1,`${before.value} -> ${after.value}`);
  ok('trim: keyboard keeps number input sync',after.sync.number===after.value,`${after.sync.number} vs ${after.value}`);
  ok('trim: keyboard keeps progress sync',progressNear(after.progress,after.ratio),`${after.progress} vs ${(after.ratio*100).toFixed(1)}%`);
  let te=await clickSlider('trimEnd',0.72);
  ok('trim: click changes end slider within bounds',te.value>=te.min&&te.value<=te.max&&te.value!==1750,String(te.value));
  ok('trim: end number input follows slider',te.sync.number===te.value,`${te.sync.number} vs ${te.value}`);
  ok('trim: end progress variable syncs',progressNear(te.progress,te.ratio),`${te.progress} vs ${(te.ratio*100).toFixed(1)}%`);
  await verifyPixels('trim end Tankin','trimEnd',tsPixels.Tankin,null);

  // ---------- Playback (ChatStream audio dock) ----------
  mark('playback');
  await call('closeDialogs');
  await call('setTheme','Tankin');
  let ps=await clickSlider('playback',0.6);
  await checkNativeRange('playback',ps);
  ok('playback: min/max preserved',ps.min===0&&ps.max===13,`${ps.min}-${ps.max}`);
  ok('playback: click moves line position near 60%',Math.abs(ps.value-8)<=2,String(ps.value));
  ok('playback: counter syncs',ps.sync.counter.includes(`${ps.value+1} / 14`),ps.sync.counter);
  ok('playback: store position syncs',ps.sync.position===ps.value,`${ps.sync.position} vs ${ps.value}`);
  ok('playback: progress variable syncs',progressNear(ps.progress,ps.ratio),`${ps.progress} vs ${(ps.ratio*100).toFixed(1)}%`);
  const playbackPixels={};
  for(const theme of themeNames){
   const colors=await call('setTheme',theme);
   const save=theme==='Tankin'?'desktop-tankin-playback.png':theme==='Nord'?'desktop-nord-playback.png':null;
   await verifyPixels(`playback ${theme}`,'playback',colors,save);
   playbackPixels[theme]=colors;
  }
  await call('setTheme','Tankin');
  await call('focusSlider','playback');
  await pressKey(...K.Home);
  home=await call('sliderState','playback');
  ok('playback: Home reaches line 0',home.value===0&&home.sync.counter.includes('1 / 14')&&home.sync.position===0&&progressNear(home.progress,0),JSON.stringify({v:home.value,c:home.sync.counter,p:home.sync.position,pr:home.progress}));
  await pressKey(...K.End);
  end=await call('sliderState','playback');
  ok('playback: End reaches last line',end.value===13&&end.sync.counter.includes('14 / 14')&&end.sync.position===13&&progressNear(end.progress,1),JSON.stringify({v:end.value,c:end.sync.counter,p:end.sync.position,pr:end.progress}));
  await pressKey(...K.ArrowLeft);
  after=await call('sliderState','playback');
  ok('playback: ArrowLeft decrements and syncs',after.value===12&&after.sync.counter.includes('13 / 14')&&after.sync.position===12,`${after.value}/${after.sync.counter}/${after.sync.position}`);

  // ---------- Settings crop slider ----------
  mark('settings');
  const settings=await call('openSettings');
  ok('settings: crop range renders',settings.count>0,`count ${settings.count}`);
  if(settings.count>0){
   let cs=await clickSlider('crop',0.42);
   await checkNativeRange('crop',cs);
   ok('settings: crop bounds preserved',cs.min===0&&cs.max===100,`${cs.min}-${cs.max}`);
   ok('settings: crop value near click',Math.abs(cs.value-42)<=3,String(cs.value));
   ok('settings: crop percent value syncs',cs.sync.blockText.includes(`${cs.value}%`),cs.sync.blockText);
   ok('settings: crop progress syncs',progressNear(cs.progress,cs.ratio),`${cs.progress} vs ${(cs.ratio*100).toFixed(1)}%`);
   for(const theme of ['Tankin','One Dark Pro','Nord','Default']){
    const colors=await call('setTheme',theme);
    await verifyPixels(`crop ${theme}`,'crop',colors,theme==='Tankin'?'desktop-tankin-crop.png':null);
   }
   await call('setTheme','Tankin');
   await call('focusSlider','crop');
   before=await call('sliderState','crop');
   await pressKey(...K.ArrowRight);
   after=await call('sliderState','crop');
   ok('settings: crop keyboard ArrowRight increments 1',after.value===before.value+1,`${before.value} -> ${after.value}`);
   ok('settings: crop keyboard syncs percent',after.sync.blockText.includes(`${after.value}%`),after.sync.blockText);
  }
  await call('closeDialogs');

  // ---------- Direction panel sliders ----------
  mark('direction');
  const direction=await call('openDirection');
  notes.push('direction panel: '+JSON.stringify(direction));
  if(direction.available&&direction.count>0){
   let ds=await clickSlider('direction',0.35);
   await checkNativeRange('direction',ds);
   ok('direction: bounds preserved',ds.max>ds.min,String([ds.min,ds.max]));
   ok('direction: paired numeric input syncs',Math.abs(Number(ds.sync.number)-ds.value)<=1,`${ds.sync.number} vs ${ds.value}`);
   ok('direction: progress syncs',progressNear(ds.progress,ds.ratio),`${ds.progress} vs ${(ds.ratio*100).toFixed(1)}%`);
   for(const theme of ['Tankin','One Dark Pro','Nord','Default']){
    const colors=await call('setTheme',theme);
    await verifyPixels(`direction ${theme}`,'direction',colors,theme==='Tankin'?'desktop-tankin-direction.png':null);
   }
   await call('setTheme','Tankin');
   await call('focusSlider','direction');
   before=await call('sliderState','direction');
   await pressKey(...K.ArrowRight);
   after=await call('sliderState','direction');
   ok('direction: keyboard ArrowRight increments 1',after.value===before.value+1,`${before.value} -> ${after.value}`);
   ok('direction: keyboard syncs numeric input',Math.abs(Number(after.sync.number)-after.value)<=1,`${after.sync.number} vs ${after.value}`);
   await call('closeDialogs');
  }

  // ---------- Mobile 390x844 + touch ----------
  mark('mobile');
  await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true,screenWidth:390,screenHeight:844});
  await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await sleep(450);
  await call('setTheme','Tankin');
  await call('openSound');
  const overflow=await evaluate('({sw:document.documentElement.scrollWidth,iw:innerWidth})');
  ok('mobile: no horizontal overflow',overflow.sw<=overflow.iw+1,JSON.stringify(overflow));
  let mi=await call('focusSlider','volume');await sleep(140);
  mi=await call('focusSlider','volume');await sleep(60);
  ok('mobile: volume slider inside viewport',mi.rect.x>=0&&mi.rect.x+mi.rect.width<=390&&mi.rect.width>40,JSON.stringify(mi.rect));
  const touchDrag=async(fracFrom,fracTo)=>{
   const info=await call('focusSlider','volume');await sleep(100);
   const x0=info.rect.x+info.rect.width*fracFrom,y=info.rect.y+info.rect.height/2;
   const x1=info.rect.x+info.rect.width*fracTo;
   await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x0,y,id:1,radiusX:3,radiusY:3,force:1}]});
   for(let i=1;i<=4;i++){
    await sleep(50);
    const x=x0+(x1-x0)*i/4;
    await send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y,id:1,radiusX:3,radiusY:3,force:1}]});
   }
   await sleep(50);
   await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await sleep(300);
  };
  const mBefore=await call('sliderState','volume');
  await touchDrag(0.2,0.75);
  const mAfter=await call('sliderState','volume');
  ok('mobile: native touch drag changes volume',mAfter.value>=mBefore.value+20,`${mBefore.value} -> ${mAfter.value}`);
  ok('mobile: touch drag state label syncs',mAfter.sync.label.includes(`${mAfter.value}%`),mAfter.sync.label);
  ok('mobile: touch drag progress syncs',progressNear(mAfter.progress,mAfter.ratio),`${mAfter.progress} vs ${(mAfter.ratio*100).toFixed(1)}%`);
  for(const theme of themeNames){
   const colors=await call('setTheme',theme);
   const save=theme==='Tankin'?'mobile-tankin-volume.png':theme==='Nord'?'mobile-nord-volume.png':null;
   await verifyPixels(`mobile volume ${theme}`,'volume',colors,save);
  }
  await call('openTrim');
  await call('setTheme','Tankin');
  let mt=await clickSlider('trimStart',0.45);
  ok('mobile: trim click updates and syncs number',mt.sync.number===mt.value&&mt.value>250,`${mt.value}/${mt.sync.number}`);
  await verifyPixels('mobile trim Tankin','trimStart',await call('setTheme','Tankin'),'mobile-tankin-trim.png');
  await call('closeDialogs');
  await call('setTheme','Tankin');
  const mp=await clickSlider('playback',0.5);
  ok('mobile: playback click updates line position',Math.abs(mp.value-6)<=2&&mp.sync.counter.includes(`${mp.value+1} / 14`),`${mp.value} ${mp.sync.counter}`);
  await verifyPixels('mobile playback Tankin','playback',await call('setTheme','Tankin'),'mobile-tankin-playback.png');
 }catch(e){
  errors.push('flow @'+checkpoint+': '+(e.stack??e.message??e));
 }

 const pageFailures=await evaluate('window.__range279?.report?.()??[]',true);
 for(const item of pageFailures)failed.push(item);
 const uniqueFailed=[...new Set(failed)];
 const result={failed:uniqueFailed,errors,exceptions:[...new Set(exceptions)],notes};
 console.log(JSON.stringify(result,null,2));
 if(uniqueFailed.length||errors.length||exceptions.length)process.exitCode=1;
}finally{
 try{ws?.close();}catch{}
 try{chrome.kill();}catch{}
 await sleep(300);
 try{rmSync(profile,{recursive:true,force:true});}catch{}
 server.close();
}

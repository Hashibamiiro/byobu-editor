// Isolated headless Chrome runner for lazy editing features (localhost:4183 only).
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixturePath='E:/byobu-viewer/qa-astra/bell-277c-qa.charx';
const outDir='E:/byobu-viewer/qa-astra/lazy281';
const origin='http://localhost:4183';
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
const profile=mkdtempSync(path.join(os.tmpdir(),'byobu-lazy281-'));
const chrome=spawn(chromePath,[
 '--headless=new',
 '--disable-gpu',
 '--disable-background-networking',
 '--disable-component-update',
 '--disable-sync',
 '--metrics-recording-only',
 '--no-first-run',
 '--no-default-browser-check',
 '--autoplay-policy=no-user-gesture-required',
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
const requests=[];
const rules=[];
const held=[];
let continuing=new Set();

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
 const handlePaused=msg=>{
  const {requestId,request}=msg.params;
  const url=request.url;
  const rule=rules.find(r=>!r.done&&url.includes(r.match));
  if(!rule){send('Fetch.continueRequest',{requestId}).catch(()=>{});return;}
  if(rule.remaining!==undefined&&rule.remaining!==Infinity){
   rule.remaining--;
   if(rule.remaining<=0)rule.done=true;
  }else rule.done=true;
  if(rule.action==='fail'){
   notes.push('intercept fail: '+url.replace(origin,''));
   send('Fetch.failRequest',{requestId,errorReason:'Failed'}).catch(()=>{});
  }else if(rule.action==='hold'){
   notes.push('intercept hold: '+url.replace(origin,''));
   held.push({requestId,url,match:rule.match});
  }else{
   send('Fetch.continueRequest',{requestId}).catch(()=>{});
  }
 };
 ws.onmessage=ev=>{
  const msg=JSON.parse(ev.data);
  if(msg.id){
   const item=pending.get(msg.id);if(!item)return;pending.delete(msg.id);
   msg.error?item.reject(new Error(msg.error.message)):item.resolve(msg.result);
  }else if(msg.method==='Network.requestWillBeSent'){
   requests.push(msg.params.request.url);
  }else if(msg.method==='Fetch.requestPaused'){
   handlePaused(msg);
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
 const waitFor=async(fn,label,timeout=12000)=>{
  const start=Date.now();
  let last;
  while(Date.now()-start<timeout){
   last=await fn();
   if(last)return last;
   await sleep(60);
  }
  throw Error('timeout: '+label);
 };
 const call=async(method,...args)=>evaluate(`window.__lazy281.${method}(${args.map(a=>JSON.stringify(a)).join(',')})`,true);
 const pressKey=async(key,code,vk,modifiers=0)=>{
  await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  await sleep(220);
 };
 const clickAt=async point=>{
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
  await sleep(120);
 };
 const capture=async name=>{
  const shot=await send('Page.captureScreenshot',{format:'png',fromSurface:true});
  writeFileSync(path.join(outDir,name),Buffer.from(shot.data,'base64'));
 };
 const countReq=part=>requests.filter(u=>u.includes(part)).length;
 const addRule=(match,action,remaining)=>{
  const rule={match,action,remaining,done:false};
  rules.push(rule);
  return rule;
 };
 const waitHeld=async match=>waitFor(()=>held.find(h=>h.url.includes(match)),'held request '+match);
 const releaseHeld=async match=>{
  const idx=held.findIndex(h=>h.url.includes(match));
  if(idx<0)throw Error('no held request for '+match);
  const [item]=held.splice(idx,1);
  await send('Fetch.continueRequest',{requestId:item.requestId});
  return item;
 };

 await send('Network.enable');
 await send('Fetch.enable',{patterns:[
  {urlPattern:'*SoundEditor.tsx*'},
  {urlPattern:'*SoundAssets.tsx*'},
  {urlPattern:'*TheatreStage.tsx*'},
  {urlPattern:'*TakeEditor.tsx*'},
 ]});
 await send('Runtime.enable');
 await send('Page.enable');
 // Other agents share this dev server and trigger Vite HMR reloads; block the
 // page's HMR WebSocket so this isolated run keeps its test state.
 await send('Page.addScriptToEvaluateOnNewDocument',{
  source:`(()=>{
   class FakeWS{constructor(){this.readyState=3;}addEventListener(){}removeEventListener(){}send(){}close(){}dispatchEvent(){return false;}}
   Object.assign(FakeWS,{CONNECTING:0,OPEN:1,CLOSING:2,CLOSED:3});
   try{Object.defineProperty(window,'WebSocket',{value:FakeWS,writable:true,configurable:true});}catch{}
  })();`,
 });
 await send('Page.navigate',{url:origin+'/'});
 for(let i=0;i<150;i++){
  const state=await send('Runtime.evaluate',{expression:'document.readyState',returnByValue:true});
  if(state.result?.value==='complete')break;
  await sleep(100);
 }
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false,screenWidth:1440,screenHeight:900});
 await sleep(500);

 let checkpoint='start';
 const mark=name=>{checkpoint=name;};
 try{
  mark('setup');
  const setup=await evaluate(`import('/tests/browser/lazy281.js?t=${Date.now()}').then(m=>m.setup(${JSON.stringify(fixtureUrl)}))`,true);
  notes.push('setup: '+JSON.stringify(setup));
  ok('setup: fixture opened on stage',!!setup?.id&&setup?.lines===14&&setup?.theatre,JSON.stringify(setup));
  await sleep(300);
  const featureFiles=['SoundEditor.tsx','SoundAssets.tsx','TheatreStage.tsx','TakeEditor.tsx'];
  for(const file of featureFiles)ok(`initial: ${file} not requested before first use`,countReq(file)===0,`requests=${countReq(file)}`);
  const initialStage=await call('stageInfo');
  ok('initial: viewer stage rendered with players',initialStage.stagePlayers>0,JSON.stringify(initialStage));

  // ---------- Sound editor: failed preload -> visible error -> retry loading -> open ----------
  mark('sound-preload-error');
  addRule('SoundEditor.tsx','fail',2);
  const focusOk=await call('focusBar','音響');
  notes.push('focus 音響: '+JSON.stringify({focusOk,bar:await call('barState','音響')}));
  await waitFor(()=>countReq('SoundEditor.tsx')>=1,'preload request for SoundEditor');
  await sleep(350);
  let sound=await call('soundInfo');
  ok('preload failure is silent (no dialog/loading/error)',!sound.dialog&&!sound.loading&&!sound.error&&sound.line===null,JSON.stringify(sound));

  await call('clickBar','音響');
  await waitFor(async()=>{const s=await call('soundInfo');return s.error?s:null;},'sound editor error UI');
  sound=await call('soundInfo');
  ok('failed first open shows useful error recovery',sound.error&&sound.errorRole==='alert'&&sound.errorText.includes('再試行')&&sound.errorText.includes('閉じる'),JSON.stringify(sound));
  await capture('sound-error.png');

  addRule('SoundEditor.tsx','hold',1);
  // Click retry through page DOM (first button is 再試行).
  await evaluate(`(()=>{const p=document.querySelector('[data-lazy-error="sound-editor"]');p?.querySelectorAll('button')[0]?.click();})()`);
  await waitFor(async()=>{const s=await call('soundInfo');return s.loading?s:null;},'sound editor loading fallback');
  sound=await call('soundInfo');
  ok('retry shows loading fallback while chunk loads',sound.loading&&sound.loadingRole==='status'&&sound.loadingText.includes('読み込み中'),JSON.stringify(sound));
  await capture('sound-loading.png');
  await releaseHeld('SoundEditor.tsx');
  await waitFor(async()=>{const s=await call('soundInfo');return s.dialog&&s.dialogOpen&&!s.busy?s:null;},'sound editor dialog');
  sound=await call('soundInfo');
  notes.push('sound open: '+JSON.stringify(sound));
  ok('first-use sound editor opens after retry',sound.dialog&&sound.dialogOpen&&sound.title.includes('音響編集')&&sound.fieldsets>0&&sound.guard,JSON.stringify(sound));

  mark('sound-draft-guard');
  const soundEdit=await call('editSoundDraft');
  notes.push('sound edit: '+JSON.stringify(soundEdit));
  ok('sound editor draft marks dirty (save enabled)',soundEdit.before!==soundEdit.after&&soundEdit.saveDisabled===false,JSON.stringify(soundEdit));
  await call('setConfirm',false);
  await call('clickBar','素材');
  await sleep(260);
  let draft=await call('soundDraft');
  ok('panel toggle with unsaved sound changes asks before discarding',draft.dialog&&draft.checked===soundEdit.after&&draft.saveDisabled===false&&draft.confirmLog.some(m=>m.includes('未保存の音響変更')),JSON.stringify(draft));
  const matDuringGuard=await call('materialInfo');
  ok('cancelled toggle does not open materials panel',!matDuringGuard.pane,JSON.stringify(matDuringGuard));
  await call('setConfirm',false);
  await pressKey('Escape','Escape',27);
  draft=await call('soundDraft');
  ok('Escape keeps unsaved sound draft when discard is cancelled',draft.dialog&&draft.checked===soundEdit.after&&draft.confirmLog.filter(m=>m.includes('未保存の音響変更')).length>=2,JSON.stringify(draft));
  await call('setConfirm',true);
  await call('closeSound');
  await waitFor(async()=>{const s=await call('soundInfo');return !s.dialog&&s.line===null?s:null;},'sound editor closed');
  notes.push('sound close confirm: '+JSON.stringify((await call('soundDraft')).confirmLog));

  // ---------- Materials / SoundAssets lazy panel ----------
  mark('materials');
  addRule('SoundAssets.tsx','hold',1);
  await call('clickBar','素材');
  await waitFor(async()=>{const m=await call('materialInfo');return m.loading?m:null;},'materials loading fallback');
  let mat=await call('materialInfo');
  ok('materials first use shows loading status',mat.loading&&mat.loadingRole==='status'&&mat.loadingText.includes('読み込み中')&&mat.pane,JSON.stringify(mat));
  await capture('materials-loading.png');
  await releaseHeld('SoundAssets.tsx');
  await waitFor(async()=>{const m=await call('materialInfo');return m.list?m:null;},'materials inventory');
  mat=await call('materialInfo');
  notes.push('materials: '+JSON.stringify(mat));
  ok('materials panel loads and renders inventory',mat.head==='素材管理'&&mat.items>0&&mat.closeButton&&!mat.loading&&!mat.error,JSON.stringify(mat));
  const matRequests=countReq('SoundAssets.tsx');
  await pressKey('Escape','Escape',27);
  await waitFor(async()=>{const m=await call('materialInfo');return !m.pane?m:null;},'materials closed by Escape');
  await call('clickBar','素材');
  await waitFor(async()=>{const m=await call('materialInfo');return m.list?m:null;},'materials reopened');
  await sleep(200);
  mat=await call('materialInfo');
  ok('reopened materials use cached chunk (no second fetch)',mat.list&&countReq('SoundAssets.tsx')===matRequests&&!mat.loading,`before=${matRequests} after=${countReq('SoundAssets.tsx')} ${JSON.stringify(mat)}`);
  await call('materialClose');
  await waitFor(async()=>{const m=await call('materialInfo');return !m.pane?m:null;},'materials closed by button');

  // ---------- Stage editor: loading fallback, hotkeys, unsaved guard ----------
  mark('stage-editor');
  const stageBtn=await call('barState','演出');
  notes.push('stage button: '+JSON.stringify(stageBtn));
  addRule('TheatreStage.tsx','hold',1);
  await call('clickBar','演出');
  await waitFor(async()=>{const s=await call('stageInfo');return s.loading?s:null;},'stage editor loading fallback');
  let stage=await call('stageInfo');
  ok('stage editor first use shows loading status',stage.loading&&stage.loadingRole==='status'&&stage.loadingText.includes('読み込み中')&&stage.opening&&stage.shellArt==='true',JSON.stringify(stage));
  await capture('stage-loading.png');
  const foldBefore=await call('keyFoldValue');
  await pressKey('s','KeyS',83);
  const foldDuring=await call('keyFoldValue');
  ok('global hotkey is blocked while stage editor chunk loads',foldDuring.fold===foldBefore.fold,JSON.stringify({foldBefore,foldDuring}));
  await releaseHeld('TheatreStage.tsx');
  await waitFor(async()=>{const s=await call('stageInfo');return s.editing&&s.nav?s:null;},'stage editor mounted');
  stage=await call('stageInfo');
  notes.push('stage editing: '+JSON.stringify(stage));
  ok('first-use stage editor opens with controls and nav',stage.editing&&stage.nav&&stage.panelButtons>3&&stage.guard&&!stage.loading&&!stage.error,JSON.stringify(stage));
  const stageEdit=await call('stageEditDraft');
  notes.push('stage edit: '+JSON.stringify(stageEdit));
  ok('stage draft edit updates target and brightness',stageEdit.target==='@bg'&&stageEdit.brightness==='80',JSON.stringify(stageEdit));
  await call('setConfirm',false);
  await call('clickBar','音響');
  await sleep(260);
  let stageDraft=await call('stageDraft');
  ok('panel toggle with unsaved stage changes asks before discarding',stageDraft.editing&&stageDraft.brightness==='80'&&stageDraft.confirmLog.some(m=>m.includes('未保存のCG・配置・プリセット変更')),JSON.stringify(stageDraft));
  const soundStateAfterGuard=await call('soundState');
  ok('cancelled stage discard does not open sound editor',soundStateAfterGuard.line===null,JSON.stringify(soundStateAfterGuard));
  await call('setConfirm',false);
  await pressKey('Escape','Escape',27);
  stageDraft=await call('stageDraft');
  ok('Escape keeps unsaved stage draft when discard is cancelled',stageDraft.editing&&stageDraft.brightness==='80'&&stageDraft.confirmLog.filter(m=>m.includes('未保存のCG・配置・プリセット変更')).length>=2,JSON.stringify(stageDraft));
  await capture('stage-editor.png');
  await call('setConfirm',true);
  await pressKey('Escape','Escape',27);
  await waitFor(async()=>{const s=await call('stageInfo');return !s.editing&&!s.loading&&!s.error?s:null;},'stage editor closed');
  stage=await call('stageInfo');
  notes.push('stage closed: '+JSON.stringify(stage));
  ok('closing stage editor returns to viewer with nav cleared',!stage.editing&&!stage.nav&&!stage.opening&&stage.stagePlayers>0,JSON.stringify(stage));

  // ---------- Playback after lazy editor use ----------
  mark('playback');
  await call('stopPlayback');
  await sleep(180);
  const playPoint=await call('playButtonCenter');
  notes.push('play button: '+JSON.stringify(playPoint));
  await clickAt(playPoint);
  let playback=null;
  try{
   playback=await waitFor(async()=>{const p=await call('playbackInfo');return p.castTurn?p:null;},'playback started',12000);
  }catch(e){playback=await call('playbackInfo');}
  notes.push('playback started: '+JSON.stringify(playback));
  ok('playback starts after lazy editors were used',!!playback?.castTurn,JSON.stringify(playback));
  ok('playback renders active stage and audio state',!!playback?.castTurn&&(playback.castTurn.playing||playback.status.includes('再生')||playback.status.includes('生成中'))&&playback.stageButtons>0,JSON.stringify(playback));
  const pausePoint=await call('playButtonCenter');
  await clickAt(pausePoint);
  await sleep(400);
  const paused=await call('playbackInfo');
  ok('playback pauses through the audio dock control',!paused.castTurn||paused.castTurn.paused===true||paused.status.includes('一時停止'),JSON.stringify(paused));
  await call('stopPlayback');
  await sleep(350);
  const stopped=await call('playbackInfo');
  ok('playback stops cleanly',!stopped.castTurn,JSON.stringify(stopped));
  await capture('playback.png');

  // ---------- Take editor: loading, Escape cancels stale load, caching, unsaved guard ----------
  mark('take-editor');
  addRule('TakeEditor.tsx','hold',1);
  await call('openTakeEditor');
  await waitFor(async()=>{const t=await call('takeInfo');return t.loading?t:null;},'take editor loading fallback');
  let take=await call('takeInfo');
  ok('take editor first use shows loading status with guard',take.loading&&take.loadingRole==='status'&&take.loadingText.includes('読み込み中')&&take.guard,JSON.stringify(take));
  await capture('take-loading.png');
  const takeRequestsBefore=countReq('TakeEditor.tsx');
  await pressKey('Escape','Escape',27);
  await waitFor(async()=>{const t=await call('takeInfo');return !t.loading&&!t.editor?t:null;},'take editor loading cancelled');
  await releaseHeld('TakeEditor.tsx');
  await sleep(600);
  take=await call('takeInfo');
  ok('Escape cancels loading and late chunk resolution does not reopen stale editor',!take.editor&&!take.loading&&!take.error&&take.guard===false,JSON.stringify(take));
  const takeRequestsAfter=countReq('TakeEditor.tsx');
  await call('openTakeEditor');
  await waitFor(async()=>{const t=await call('takeInfo');return t.editor?t:null;},'take editor mounted from cache',10000);
  take=await call('takeInfo');
  notes.push('take open: '+JSON.stringify(take));
  ok('first-use take editor opens after cancelled load',take.editor&&take.header.includes('音声編集')&&take.guard&&!take.loading&&!take.error,JSON.stringify(take));
  ok('cancelled take chunk load is reused without duplicate fetch',takeRequestsAfter===takeRequestsBefore&&countReq('TakeEditor.tsx')===takeRequestsBefore,`before=${takeRequestsBefore} afterCancel=${takeRequestsAfter} now=${countReq('TakeEditor.tsx')}`);
  const takeEdit=await call('editTakeDraft');
  notes.push('take edit: '+JSON.stringify(takeEdit));
  ok('take draft text update keeps guard active',takeEdit.after!==takeEdit.before&&takeEdit.after.includes('（テスト）')&&takeEdit.guard,JSON.stringify(takeEdit));
  await call('setConfirm',false);
  await call('clickBar','音響');
  await sleep(260);
  let takeDraft=await call('takeDraft');
  ok('panel toggle with unsaved take draft asks before discarding',takeDraft.editor&&takeDraft.text===takeEdit.after&&takeDraft.confirmLog.some(m=>m.includes('未保存の読み上げ文')),JSON.stringify(takeDraft));
  const soundStateTakeGuard=await call('soundState');
  ok('cancelled take discard does not open sound editor',soundStateTakeGuard.line===null,JSON.stringify(soundStateTakeGuard));
  await capture('take-editor.png');
  await call('setConfirm',true);
  await call('closeTake');
  await waitFor(async()=>{const t=await call('takeInfo');return !t.editor?t:null;},'take editor closed');
  await sleep(200);
  take=await call('takeInfo');
  ok('take editor closes without reopening',!take.editor&&!take.loading&&!take.error&&take.guard===false,JSON.stringify(take));
 }catch(e){
  errors.push('flow @'+checkpoint+': '+(e.stack??e.message??e));
 }

 const pageFailures=await evaluate('window.__lazy281?.report?.()??[]',true);
 for(const item of pageFailures)failed.push(item);
 const uniqueFailed=[...new Set(failed)];
 const result={
  failed:uniqueFailed,
  errors,
  exceptions:[...new Set(exceptions)],
  notes,
  requests:{
   SoundEditor:countReq('SoundEditor.tsx'),
   SoundAssets:countReq('SoundAssets.tsx'),
   TheatreStage:countReq('TheatreStage.tsx'),
   TakeEditor:countReq('TakeEditor.tsx'),
   sample:requests.filter(u=>/SoundEditor|SoundAssets|TheatreStage|TakeEditor/.test(u)).map(u=>u.replace(origin,'')),
  },
 };
 writeFileSync(path.join(outDir,'result.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify(result,null,2));
 if(uniqueFailed.length||errors.length||exceptions.length)process.exitCode=1;
}finally{
 try{ws?.close();}catch{}
 try{chrome.kill();}catch{}
 await sleep(300);
 try{rmSync(profile,{recursive:true,force:true});}catch{}
 server.close();
}

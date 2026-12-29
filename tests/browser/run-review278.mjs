// Isolated headless Chrome runner for UI review #3-#7 on localhost:4183 (ui278).
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixturePath='E:/byobu-viewer/qa-astra/bell-277c-qa.charx';
const outDir='E:/byobu-viewer/qa-astra/ui278';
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
const profile=mkdtempSync(path.join(os.tmpdir(),'byobu-ui278-'));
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

 const call=(method,...args)=>evaluate(`window.__review278.${method}(${args.map(a=>JSON.stringify(a)).join(',')})`,true);
 const pressKey=async(key,code,vk,modifiers=0)=>{
  await send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers});
  await sleep(200);
 };
 const K={Enter:['Enter','Enter',13],Escape:['Escape','Escape',27],Tab:['Tab','Tab',9],Backspace:['Backspace','Backspace',8]};
 const clearField=async()=>{
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8,nativeVirtualKeyCode:8});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8,nativeVirtualKeyCode:8});
  await sleep(120);
 };
 const typeText=async text=>{
  for(const ch of String(text)){
   await send('Input.insertText',{text:ch});
   await sleep(60);
  }
 };
 const capture=async saveName=>{
  const shot=await send('Page.captureScreenshot',{format:'png',fromSurface:true});
  if(saveName)writeFileSync(path.join(outDir,saveName),Buffer.from(shot.data,'base64'));
  return shot.data;
 };

 let checkpoint='start';
 const mark=name=>{checkpoint=name;};
 try{
  mark('setup');
  const setup=await evaluate(`import('/tests/browser/review278.js?t=${Date.now()}').then(m=>m.setup(${JSON.stringify(fixtureUrl)}))`,true);
  notes.push('setup: '+JSON.stringify(setup));
  ok('setup: fixture dropped and opened',!!setup?.id&&setup?.lines===14,JSON.stringify(setup));

  // ---------- #3 overlay reset + #7 focus handling ----------
  mark('settings-focus');
  let info=await call('openSettings');
  ok('settings: dialog role/aria-modal',info.role==='dialog'&&info.ariaModal==='true',JSON.stringify(info));
  ok('settings: focus moves into modal',info.inModal,JSON.stringify(info));
  ok('settings: work header is inert behind modal',info.headerInert,JSON.stringify(info));
  ok('settings: focusable controls found',info.count>4,String(info.count));

  let edge=await call('focusModalEdge','last');
  ok('settings: last control focused',edge.activeIndex===edge.count-1,JSON.stringify(edge));
  await pressKey(...K.Tab);
  let trap=await call('modalInfo');
  ok('settings: Tab on last wraps to first inside modal',trap.inModal&&trap.activeIndex===0,JSON.stringify(trap));
  edge=await call('focusModalEdge','first');
  await pressKey(K.Tab[0],K.Tab[1],K.Tab[2],8);
  trap=await call('modalInfo');
  ok('settings: Shift+Tab on first wraps to last inside modal',trap.inModal&&trap.activeIndex===trap.count-1,JSON.stringify(trap));
  edge=await call('focusModalEdge','first');
  await pressKey(...K.Tab);
  trap=await call('modalInfo');
  ok('settings: Tab advances to next control inside modal',trap.inModal&&trap.activeIndex===1,JSON.stringify(trap));

  await pressKey(...K.Escape);
  await sleep(350);
  const closed=await call('modalInfo');
  ok('settings: Escape closes modal',!closed.panel,JSON.stringify(closed));
  ok('settings: work header no longer inert',!closed.headerInert,JSON.stringify(closed));
  ok('settings: focus returns to settings button',closed.settingsButtonFocused||closed.activeLabel==='設定',JSON.stringify(closed));

  mark('select-resets-overlay');
  await call('openSettings');
  const direct=await call('directSelect',setup.id);
  ok('#3 selectCartridge clears settings overlay',direct.overlayMode===''&&!direct.shade,JSON.stringify(direct));
  await sleep(200);

  mark('restore-resets-overlay');
  await call('openSettings');
  const restored=await call('restoreFromSettings');
  notes.push('restore: '+JSON.stringify(restored));
  ok('#3 restoreBackup returns to shelf',restored.shelf&&!restored.shade,JSON.stringify(restored));
  ok('#3 restoreBackup clears settings overlay',restored.overlayMode===''&&!restored.shade,JSON.stringify(restored));
  ok('#3 restoreBackup adds the work as new copy',restored.cartridges.length===2,JSON.stringify(restored));
  const opened=await call('openWorkFromShelf');
  ok('#3 opening a work from shelf does not reopen settings',opened.overlayMode===''&&!opened.shade,JSON.stringify(opened));

  // ---------- #4 CG header + remove retarget ----------
  mark('cg-editor');
  const cg=await call('cgEditorCheck');
  notes.push('cg: '+JSON.stringify(cg));
  ok('#4 CG header shows actual start line (7行目)',cg.header1==='7行目 · イベントCG',String(cg.header1));
  ok('#4 removing CG shows current line (8行目)',cg.header2==='8行目 · イベントCG',String(cg.header2));
  ok('#4 new image after removal targets current line only',cg.asset7===cg.value&&cg.asset6===null&&cg.asset8===null,JSON.stringify(cg));
  ok('#4 CG save completes',!!cg.notice&&cg.notice.includes('保存しました'),String(cg.notice));
  await call('closeDirection');

  // ---------- #5 SoundWave numeric draft ----------
  mark('sound-wave');
  const wave=await call('soundWaveCheck');
  notes.push('wave: '+JSON.stringify(wave));
  ok('#5 initial trim values preserved',wave.start==='250'&&wave.end==='1750'&&wave.endMin==='251',JSON.stringify(wave));

  await call('focusField','使用終了ms');
  await clearField();
  let ts=await call('trimState');
  ok('#5 clearing the field keeps an empty draft',ts.end===''&&ts.endTyping==='yes',JSON.stringify(ts));
  await typeText('1500');
  ts=await call('trimState');
  ok('#5 typed digits stay in the draft ("1500")',ts.end==='1500',JSON.stringify(ts));
  ok('#5 draft is not committed before Enter',ts.summary.includes('〜1750ms'),String(ts.summary));
  await pressKey(...K.Enter);
  ts=await call('trimState');
  ok('#5 Enter commits 1500',ts.end==='1500'&&ts.summary.includes('〜1500ms'),JSON.stringify(ts));
  ok('#5 editor remains open after Enter',ts.dialogOpen,JSON.stringify(ts));

  await call('focusField','使用終了ms');
  await clearField();
  await typeText('1600');
  ts=await call('trimState');
  ok('#5 second draft holds 1600',ts.end==='1600'&&ts.summary.includes('〜1500ms'),JSON.stringify(ts));
  await call('blurField');
  await sleep(150);
  ts=await call('trimState');
  ok('#5 blur commits 1600',ts.end==='1600'&&ts.summary.includes('〜1600ms'),JSON.stringify(ts));

  await call('focusField','使用終了ms');
  await clearField();
  await typeText('900');
  ts=await call('trimState');
  ok('#5 third draft holds 900',ts.end==='900',JSON.stringify(ts));
  await pressKey(...K.Escape);
  await sleep(200);
  ts=await call('trimState');
  ok('#5 Escape cancels the draft and reverts to 1600',ts.dialogOpen&&ts.end==='1600'&&ts.summary.includes('〜1600ms'),JSON.stringify(ts));
  ok('#5 Escape in numeric draft does not close sound editor',ts.dialogOpen===true,JSON.stringify(ts));

  await call('focusField','使用開始ms');
  await clearField();
  await typeText('300');
  await pressKey(...K.Enter);
  ts=await call('trimState');
  ok('#5 start value commits on Enter',ts.start==='300'&&ts.summary.includes('300〜1600ms'),JSON.stringify(ts));

  await call('focusField','使用終了ms');
  await clearField();
  await call('blurField');
  await sleep(150);
  ts=await call('trimState');
  ok('#5 empty draft blurs back to committed value',ts.end==='1600'&&ts.summary.includes('300〜1600ms'),JSON.stringify(ts));

  await call('focusField','波形の時間差');
  await clearField();
  await typeText('350');
  await pressKey(...K.Enter);
  ts=await call('trimState');
  ok('#5 offset numeric uses the same draft behavior',ts.offset==='350'&&ts.dialogOpen,JSON.stringify(ts));
  await call('closeSound');

  // ---------- #6 light Custom theme ----------
  mark('light-theme');
  await evaluate(`import('/tests/browser/review278.js?t=${Date.now()}').then(m=>m.prepareLightReload())`,true);
  await send('Page.reload',{ignoreCache:false});
  await sleep(500);
  for(let i=0;i<120;i++){
   const state=await send('Runtime.evaluate',{expression:'document.readyState',returnByValue:true});
   if(state.result?.value==='complete')break;
   await sleep(100);
  }
  await sleep(500);
  await evaluate(`import('/tests/browser/review278.js?t=${Date.now()}').then(m=>m.attach())`,true);
  const reopened=await call('openWorkFromShelf');
  ok('#6 light custom theme reloads with work available',reopened.active&&reopened.overlayMode==='',JSON.stringify(reopened));
  const lightInfo=await call('openSettingsLight');
  ok('#6 settings modal opens after light reload',lightInfo.panel===true,JSON.stringify(lightInfo));
  const light=await call('lightSettingsCheck');
  const tokens=light.tokens;
  notes.push('lightSettings: '+JSON.stringify({...light,reload:true}));
  ok('#6 sections use --fuf-surface2',colorNear(light.themeBg,tokens.surface2,3)&&colorNear(light.dataBg,tokens.surface2,3),JSON.stringify({theme:light.themeBg,data:light.dataBg,tokens}));
  ok('#6 section borders use --fuf-border',colorNear(light.themeBorder,tokens.border,3)&&colorNear(light.dataBorder,tokens.border,3),JSON.stringify({theme:light.themeBorder,data:light.dataBorder,tokens}));
  ok('#6 no leftover fixed white/black overlays in settings',light.leftovers.length===0,JSON.stringify(light.leftovers.slice(0,5)));
  ok('#6 delete button keeps contrast on light theme',light.delContrast>=4.5,`contrast ${light.delContrast.toFixed(2)} color ${JSON.stringify(light.delColor)} bg ${JSON.stringify(light.dataBg)}`);
  ok('#6 custom palette editor follows custom bg/text',colorNear(light.customBg,[245,242,235],3),String(light.customBg));
  await capture('light-settings.png');
  const afterClose=await call('closeSettings');
  ok('#7 header inert cleared after close',!afterClose.headerInert,JSON.stringify(afterClose));

  const barError=await call('viewerBarErrorCheck');
  notes.push('viewerError: '+JSON.stringify(barError));
  ok('#6 viewer bar error readable on light theme',barError.contrast>=4.5&&barError.text.includes('テスト用エラー表示'),JSON.stringify(barError));
  await capture('light-viewer-error.png');

  const jump=await call('directionJumpCheck');
  notes.push('directionJump: '+JSON.stringify(jump));
  ok('#6 direction jump uses theme tokens',colorNear(jump.bg,tokens.surface,4)&&colorNear(jump.color,tokens.text,4),JSON.stringify({jump,tokens}));
  ok('#6 direction jump contrast on light theme',jump.contrast>=4.5,`contrast ${jump.contrast.toFixed(2)} bg ${JSON.stringify(jump.bg)} color ${JSON.stringify(jump.color)}`);
 }catch(e){
  errors.push('flow @'+checkpoint+': '+(e.stack??e.message??e));
 }

 const pageFailures=await evaluate('window.__review278?.report?.()??[]',true);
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

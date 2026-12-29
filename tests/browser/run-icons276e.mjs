// Isolated headless Chrome runner for icons276e tests against localhost:4181.
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const fixturePath='E:/byobu-viewer/qa-astra/bell-276e.charx';
const chromeCandidates=[
 'C:/Program Files/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath=chromeCandidates.find(existsSync);
if(!chromePath)throw Error('Chrome/Edge not found');
if(!existsSync(fixturePath))throw Error('Fixture not found: '+fixturePath);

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
const profile=mkdtempSync(path.join(os.tmpdir(),'byobu-icons276e-'));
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
 '--window-size=1280,900',
 'about:blank',
],{stdio:'ignore'});

let ws;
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
 let nextId=0;const pending=new Map();const events=[];
 ws.onmessage=ev=>{
  const msg=JSON.parse(ev.data);
  if(msg.id){
   const item=pending.get(msg.id);if(!item)return;pending.delete(msg.id);
   msg.error?item.reject(new Error(msg.error.message)):item.resolve(msg.result);
  }else events.push(msg);
 };
 const send=(method,params={})=>new Promise((resolve,reject)=>{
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
 let latest=[];
 const errors=[];
 const collect=value=>{if(Array.isArray(value))latest=value;};
 const run=async(label,expression,awaitPromise=true)=>{
  try{collect(await evaluate(expression,awaitPromise));}
  catch(e){errors.push(`${label}: ${e.message??e}`);}
 };

 await run('setup',`import('/tests/browser/icons276e.js?t=${Date.now()}').then(m=>m.setup(${JSON.stringify(fixtureUrl)}))`);

 const viewports=[
  {name:'desktop-1280x900',width:1280,height:900,mobile:false},
  {name:'tablet-portrait-1024x1200',width:1024,height:1200,mobile:false},
  {name:'mobile-390x844',width:390,height:844,mobile:true},
  {name:'small-320x700',width:320,height:700,mobile:true},
 ];
 for(const vp of viewports){
  await send('Emulation.setDeviceMetricsOverride',{width:vp.width,height:vp.height,deviceScaleFactor:1,mobile:vp.mobile,screenWidth:vp.width,screenHeight:vp.height});
  await sleep(300);
  await run(vp.name,`window.__icons276e.checkViewport(${JSON.stringify(vp.name)})`);
 }

 // Desktop drag + keyboard checks.
 await send('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false,screenWidth:1280,screenHeight:900});
 await sleep(300);
 try{
  const drag=await evaluate('window.__icons276e.prepareDrag()',true);
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.x,y:drag.y});
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x:drag.x,y:drag.y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:drag.x+48,y:drag.y+32,button:'left',buttons:1});
  await sleep(60);
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x:drag.x+48,y:drag.y+32,button:'left',clickCount:1});
  await sleep(120);
  collect(await evaluate(`window.__icons276e.finishDrag(${JSON.stringify(drag.before)})`,true));
 }catch(e){errors.push('drag: '+(e.message??e));}

 const key=async(k,code,vk)=>{
  const enter=k==='Enter';
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:k,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,...(enter?{text:'\r',unmodifiedText:'\r'}:{})});
  await send('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk});
  await sleep(180);
 };
 try{
  const focused=await evaluate('window.__icons276e.focusButton("設定")');
  if(!focused)errors.push('keyboard: could not focus 設定');
  else{
   await key('Enter','Enter',13);
   const opened=await evaluate('!!document.querySelector(".settings-shade")');
   if(!opened)latest.push('keyboard: Enter on 設定 did not open settings');
   const closeFocused=await evaluate('window.__icons276e.focusClose(".settings-head")');
   if(!closeFocused)errors.push('keyboard: could not focus settings close');
   else{
    await key('Enter','Enter',13);
    const closed=await evaluate('!document.querySelector(".settings-shade")');
    if(!closed)latest.push('keyboard: Enter on settings close did not close');
   }
  }
  const soundFocused=await evaluate('window.__icons276e.focusButton("音響")');
  if(!soundFocused)errors.push('keyboard: could not focus 音響');
  else{
   await key(' ','Space',32);
   const opened=await evaluate('!!document.querySelector("dialog.sound-editor")');
   if(!opened)latest.push('keyboard: Space on 音響 did not open sound editor');
   else{
    const minFocused=await evaluate('window.__icons276e.focusClose("dialog.sound-editor","最小化")');
    if(!minFocused)errors.push('keyboard: could not focus minimize');
    else{
     await key('Enter','Enter',13);
     const min=await evaluate('document.querySelector("dialog.sound-editor")?.classList.contains("minimized")');
     if(!min)latest.push('keyboard: Enter on minimize did not minimize');
     const restoreFocused=await evaluate('window.__icons276e.focusClose("dialog.sound-editor","元に戻す")');
     if(restoreFocused){
      await key(' ','Space',32);
      const restored=await evaluate('!document.querySelector("dialog.sound-editor")?.classList.contains("minimized")');
      if(!restored)latest.push('keyboard: Space on restore did not restore');
     }else errors.push('keyboard: could not focus restore');
    }
    const closeFocused=await evaluate('window.__icons276e.focusClose("dialog.sound-editor")');
    if(closeFocused){await key('Enter','Enter',13);const closed=await evaluate('!document.querySelector("dialog.sound-editor")');if(!closed)latest.push('keyboard: Enter on sound close did not close');}
   }
  }
 }catch(e){errors.push('keyboard: '+(e.message??e));}

 // Touch tap check at mobile width.
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true,screenWidth:390,screenHeight:844});
 await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 await sleep(300);
 try{
  const point=await evaluate('window.__icons276e.getTouchTarget("素材")');
  if(!point)errors.push('touch: 素材 button not found');
  else{
   await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x,y:point.y,id:1,radiusX:2,radiusY:2,force:1}]});
   await sleep(40);
   await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await sleep(350);
   let opened=await evaluate('!!document.querySelector("aside.sound-editor.material-pane")');
   if(!opened){
    await send('Input.synthesizeTapGesture',{x:point.x,y:point.y,duration:60,tapCount:1});
    await sleep(350);
    opened=await evaluate('!!document.querySelector("aside.sound-editor.material-pane")');
   }
   if(!opened)latest.push('touch: tapping 素材 did not open material pane');
   else await evaluate('document.querySelector("aside.sound-editor.material-pane button[aria-label=\\"閉じる\\"]")?.click()');
  }
 }catch(e){errors.push('touch: '+(e.message??e));}

 const exceptions=events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params?.exceptionDetails?.exception?.description??e.params?.exceptionDetails?.text);
 const failed=[...new Set(latest)];
 console.log(JSON.stringify({failed,errors,exceptions},null,2));
 if(failed.length||errors.length||exceptions.length)process.exitCode=1;
}finally{
 try{ws?.close();}catch{}
 try{chrome.kill();}catch{}
 await sleep(300);
 try{rmSync(profile,{recursive:true,force:true});}catch{}
 server.close();
}

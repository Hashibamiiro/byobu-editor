// Real ffmpeg audio round-trip verification for phase 2.7.7d compatibility C.
// Launch an isolated headless Chrome profile against localhost:4183 (empty DB).
import http from 'node:http';
import {createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn, spawnSync} from 'node:child_process';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const APP_URL=process.env.BYOBU_APP_URL||'http://localhost:4183';
const chromeCandidates=[
 'C:/Program Files/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chromePath=chromeCandidates.find(existsSync);
if(!chromePath)throw Error('Chrome/Edge not found');

const workDir=mkdtempSync(path.join(os.tmpdir(),'byobu-codec278-audio-'));
function ffmpeg(args){
 const r=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{encoding:'utf8'});
 if(r.status!==0)throw Error('ffmpeg failed: '+args.join(' ')+'\n'+r.stderr);
}
const src=path.join(workDir,'source.wav');
ffmpeg(['-f','lavfi','-i','sine=frequency=440:duration=0.5:sample_rate=48000','-ac','1','-c:a','pcm_s16le',src]);
const voice=path.join(workDir,'voice.wav');
ffmpeg(['-f','lavfi','-i','sine=frequency=330:duration=0.4:sample_rate=48000','-ac','1','-c:a','pcm_s16le',voice]);
const voice24=path.join(workDir,'voice24.wav');
ffmpeg(['-f','lavfi','-i','sine=frequency=330:duration=0.4:sample_rate=48000','-ac','1','-c:a','pcm_s24le',voice24]);
const fixtures={};
const make=(fmt,args)=>ffmpeg([...args,path.join(workDir,'tone.'+fmt)]);
make('wav',['-i',src,'-c:a','copy']);
make('mp3',['-i',src,'-c:a','libmp3lame','-q:a','4']);
make('ogg',['-i',src,'-c:a','libvorbis','-q:a','4']);
make('m4a',['-i',src,'-c:a','aac','-b:a','64k']);
make('aac',['-i',src,'-c:a','aac','-b:a','64k','-f','adts']);
make('flac',['-i',src,'-c:a','flac']);
make('opus',['-i',src,'-c:a','libopus','-b:a','48k','-f','ogg']);
for(const fmt of ['wav','mp3','ogg','m4a','aac','flac','opus'])fixtures['tone.'+fmt]=path.join(workDir,'tone.'+fmt);
for(const [k,p] of [['voice.wav',voice],['voice24.wav',voice24],['source.wav',src]])fixtures[k]=p;
writeFileSync(path.join(workDir,'manifest.json'),JSON.stringify(Object.fromEntries(Object.keys(fixtures).map(k=>[k,statSync(fixtures[k]).size]))));

const server=http.createServer((req,res)=>{
 const pathname=new URL(req.url,'http://127.0.0.1').pathname;
 const key=decodeURIComponent(pathname.replace(/^\/fixtures\//,''));
 const file=pathname.startsWith('/fixtures/')?fixtures[key]:undefined;
 if(!file){res.writeHead(404);res.end('not found');return;}
 const size=statSync(file).size;
 res.writeHead(200,{'content-type':'application/octet-stream','content-length':size,'access-control-allow-origin':'*','cache-control':'no-store'});
 createReadStream(file).pipe(res);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const fixtureBase=`http://127.0.0.1:${server.address().port}/fixtures`;

const profile=mkdtempSync(path.join(os.tmpdir(),'byobu-codec278-profile-'));
const chrome=spawn(chromePath,[
 '--headless=new','--disable-gpu','--disable-background-networking','--disable-component-update',
 '--disable-sync','--metrics-recording-only','--no-first-run','--no-default-browser-check',
 '--user-data-dir='+profile,'--remote-debugging-port=0','--window-size=1280,1000','about:blank',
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
 await send('Runtime.enable');
 await send('Page.enable');
 await send('Page.navigate',{url:APP_URL+'/'});
 for(let i=0;i<100;i++){
  const state=await send('Runtime.evaluate',{expression:'document.readyState',returnByValue:true});
  if(state.result?.value==='complete')break;
  await sleep(100);
 }
 const expression=`import('/tests/browser/audioCompat278.js?t=${Date.now()}').then(m=>m.exercise(${JSON.stringify(fixtureBase)}))`;
 const result=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,timeout:240000});
 const exceptions=events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params?.exceptionDetails?.exception?.description??e.params?.exceptionDetails?.text);
 if(result.exceptionDetails){
  console.error(JSON.stringify({exception:result.exceptionDetails.exception?.description??result.exceptionDetails.text,exceptions},null,2));
  process.exitCode=1;
 }else{
  const value=result.result?.value;
  console.log(JSON.stringify({result:value,exceptions},null,2));
  if(!value||!Array.isArray(value.failed)||value.failed.length||exceptions.length)process.exitCode=1;
 }
}finally{
 try{ws?.close();}catch{}
 try{chrome.kill();}catch{}
 await sleep(300);
 try{rmSync(profile,{recursive:true,force:true});}catch{}
 try{rmSync(workDir,{recursive:true,force:true});}catch{}
 server.close();
}

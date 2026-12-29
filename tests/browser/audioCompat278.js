// Isolated browser checks for audio compatibility C (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {zipSync, unzipSync, strToU8, strFromU8} from '/node_modules/fflate/esm/browser.js';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const enc=new TextEncoder();
const bytes=async blob=>new Uint8Array(await blob.arrayBuffer());
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
async function waitFor(fn,label,timeout=15000){
 const start=Date.now();
 while(Date.now()-start<timeout){
  let value;
  try{value=await fn();}catch{value=null;}
  if(value)return value;
  await sleep(50);
 }
 throw Error('timeout: '+label);
}
async function clearAll(){for(const t of db.tables)await t.clear();}
async function fetchBytes(url){
 const res=await fetch(url,{cache:'no-store'});
 if(!res.ok)throw Error('fixture fetch failed: '+url+' '+res.status);
 return new Uint8Array(await res.arrayBuffer());
}
const MIME={wav:'audio/wav',mp3:'audio/mpeg',ogg:'audio/ogg',m4a:'audio/mp4',aac:'audio/aac',flac:'audio/flac',opus:'audio/ogg'};
const FORMATS=['wav','mp3','ogg','m4a','aac','flac','opus'];

function wavInfo(data){
 const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
 const tag=o=>String.fromCharCode(data[o],data[o+1],data[o+2],data[o+3]);
 if(tag(0)!=='RIFF'||tag(8)!=='WAVE')return null;
 let off=12,fmt=null,payload=null;
 while(off+8<=data.length){
  const id=tag(off),size=view.getUint32(off+4,true);
  if(id==='fmt ')fmt={format:view.getUint16(off+8,true),channels:view.getUint16(off+10,true),rate:view.getUint32(off+12,true),bits:view.getUint16(off+22,true)};
  else if(id==='data'){payload={offset:off+8,size};break;}
  off+=8+size+(size&1);
 }
 if(!fmt||!payload)return null;
 const frames=fmt.bits===16?payload.size/(fmt.channels*2):payload.size/(fmt.channels*(fmt.bits/8));
 return {...fmt,dataSize:payload.size,frames,durationMs:fmt.rate?frames*1000/fmt.rate:0,declaredLength:data.length};
}
async function decodeMs(data){
 try{
  const copy=data.slice().buffer;
  const buffer=await new OfflineAudioContext(2,1,48000).decodeAudioData(copy);
  return buffer.duration*1000;
 }catch{return 0;}
}
async function readZip(blob){
 if(!(blob instanceof Blob))throw Error('no archive captured');
 const files=unzipSync(new Uint8Array(await blob.arrayBuffer()));
 const card=JSON.parse(strFromU8(files['card.json']));
 const assetBytes=entry=>{
  const path=entry.uri.replace(/^embeded:\/\//,'');
  return files[path]??files['assets/'+path];
 };
 return {files,card,assetBytes};
}
async function reimport(blob,name){
 const {id}=await parseAndStoreCharx(new File([blob],name,{type:'application/zip'}));
 const row=await db.cartridges.get(id);
 const assets=await db.assets.where('cartridgeId').equals(id).toArray();
 return {id,row,assets};
}

async function createWork(fmt,raw,{trim=false,voiceWav}={}){
 const card={data:{
  name:'codec-'+fmt,
  assets:[
   {name:'tone',uri:`embeded://assets/1.${fmt}`,type:'audio',ext:fmt},
   {name:'vo',uri:'embeded://assets/2.wav',type:'audio',ext:'wav'},
  ],
  extensions:{byobu:{
   cast:{n:{voice:'v'}},
   lines:[{speaker:'n',text:'t',audioParts:['vo']}],
   sounds:[{id:'s1',kind:'se',asset:'tone',start:1,end:1,volume:50,loop:false,enabled:true,...(trim?{trimStartMs:100,trimEndMs:300}:{})}],
  }},
 }};
 const zip=zipSync({
  'card.json':strToU8(JSON.stringify(card)),
  [`assets/1.${fmt}`]:raw,
  'assets/2.wav':voiceWav,
 });
 const {id}=await parseAndStoreCharx(new File([zip],`codec-${fmt}.charx`,{type:'application/zip'}));
 await ttsClient.openAudio(id);
 const work=await db.cartridges.get(id);
 return {id,work};
}

async function exportWork(work,choose){
 const origCreate=URL.createObjectURL,origRevoke=URL.revokeObjectURL,origClick=HTMLAnchorElement.prototype.click;
 let captured=null,downloaded='';
 URL.createObjectURL=obj=>{if(obj instanceof Blob&&obj.type==='application/zip')captured=obj;return origCreate.call(URL,obj);};
 HTMLAnchorElement.prototype.click=function(){downloaded=this.download;};
 let dialog;
 try{
  const pending=packAudio(work,()=>{});
  pending.catch(()=>{});
  dialog=await waitFor(()=>document.querySelector('dialog[aria-label="鑑賞版の収録確認"]'),'confirm dialog');
  const info=await choose(dialog);
  const exportBtn=[...dialog.querySelectorAll('button')].find(b=>b.textContent==='鑑賞版を書き出す');
  if(!exportBtn)throw Error('export button missing');
  exportBtn.click();
  try{
   const name=await pending;
   return {ok:true,name,downloaded,blob:captured,info};
  }catch(e){
   return {ok:false,error:e?.message??String(e),downloaded,blob:captured,info};
  }
 }finally{
  URL.createObjectURL=origCreate;URL.revokeObjectURL=origRevoke;HTMLAnchorElement.prototype.click=origClick;
  if(dialog?.isConnected){
   const cancel=[...dialog.querySelectorAll('button')].find(b=>b.textContent==='キャンセル');
   cancel?.click();
  }
 }
}

export async function exercise(fixtureBase){
 if(location.origin!=='http://localhost:4183')throw Error('Use isolated audioCompat278 origin http://localhost:4183');
 await clearAll();
 const failed=[];
 const ok=(name,cond,detail='')=>{if(!cond)failed.push(name+(detail?`: ${detail}`:''));};
 const results={};

 const voiceWav=await fetchBytes(fixtureBase+'/voice.wav');
 for(const fmt of FORMATS){
  const raw=await fetchBytes(`${fixtureBase}/tone.${fmt}`);
  const label=fmt.toUpperCase();
  const decoded=await decodeMs(raw);
  results[fmt]={decodeSupported:decoded>0,decodeMs:Math.round(decoded)};
  const created=await createWork(fmt,raw,{voiceWav});
  const imported=await db.assets.get([created.id,'tone']);
  ok(`${fmt}: import mime audio/*`,imported?.mime===MIME[fmt],imported?.mime);
  ok(`${fmt}: import bytes original`,imported&&same(await bytes(imported.blob),raw));

  // Default: uncut audio keeps original extension and exact bytes.
  const def=await exportWork(created.work,d=>{
   const box=d.querySelector('input[name="audioCompat"]');
   return {checked:box?.checked??null,text:d.textContent??''};
  });
  ok(`${fmt}: default dialog has compat option unchecked`,def.info.checked===false);
  ok(`${fmt}: default dialog reports final formats`,def.info.text.includes('収録する音声 2件')&&def.info.text.includes('最終形式：')&&def.info.text.includes(label),def.info.text.slice(0,300));
  ok(`${fmt}: default dialog says original bytes kept`,def.info.text.includes('音声は元の形式・元の音声データのまま収録します。'));
  ok(`${fmt}: default export ok`,def.ok,def.error);
  if(def.ok){
   const z=await readZip(def.blob);
   const entry=z.card.data.assets.find(a=>a.name==='tone');
   ok(`${fmt}: default keeps ext`,entry?.ext===fmt,entry?.ext);
   ok(`${fmt}: default keeps bytes`,same(z.assetBytes(entry),raw));
   const re=await reimport(def.blob,`re-${fmt}.charx`);
   const tone=re.assets.find(a=>a.name==='tone');
   ok(`${fmt}: default reimport mime`,tone?.mime===MIME[fmt],tone?.mime);
   ok(`${fmt}: default reimport bytes`,tone&&same(await bytes(tone.blob),raw));
   if(decoded>0){
    const reMs=await decodeMs(await bytes(tone.blob));
    ok(`${fmt}: default reimport decodes`,reMs>0,reMs);
   }
  }

  // Trim option (default cut): WAV PCM16 48k when the browser supports decoding.
  const trimmed=await createWork(fmt,raw,{trim:true,voiceWav});
  const trim=await exportWork(trimmed.work,d=>({text:d.textContent??'',radios:[...d.querySelectorAll('input[name="trimExport"]')].length}));
  ok(`${fmt}: dialog exposes trim option`,trim.info.radios===2);
  if(decoded>0){
   ok(`${fmt}: trim export ok`,trim.ok,trim.error);
   if(trim.ok){
    const z=await readZip(trim.blob);
    const snd=z.card.data.extensions.byobu.sounds[0];
    ok(`${fmt}: trim clip anonymous`,/^byobu_clip_\d+\.wav$/.test(snd.asset),snd.asset);
    const clip=z.card.data.assets.find(a=>a.name===snd.asset);
    ok(`${fmt}: trim clip wav`,clip?.ext==='wav'&&clip?.type==='audio');
    const info=wavInfo(z.assetBytes(clip));
    ok(`${fmt}: trim clip PCM16 48k`,!!info&&info.format===1&&info.bits===16&&info.rate===48000,JSON.stringify(info));
    ok(`${fmt}: trim clip duration ~200ms`,!!info&&Math.abs(info.durationMs-200)<40,info?.durationMs);
    const re=await reimport(trim.blob,`trim-${fmt}.charx`);
    const tc=re.assets.find(a=>a.name===snd.asset);
    ok(`${fmt}: trim reimport mime`,tc?.mime==='audio/wav',tc?.mime);
    ok(`${fmt}: trim reimport decodes`,tc&&(await decodeMs(await bytes(tc.blob)))>0);
    const source=await db.assets.get([trimmed.id,'tone']);
    ok(`${fmt}: trim leaves production source untouched`,source&&same(await bytes(source.blob),raw));
   }
  }else{
   ok(`${fmt}: unsupported trim aborts without fallback`,!trim.ok&&trim.error.includes('デコードできない')&&trim.downloaded==='',JSON.stringify({ok:trim.ok,error:trim.error,downloaded:trim.downloaded}));
  }

  // Compatibility option + "keep full original, retain trim ranges" (independent controls).
  const compatWork=await createWork(fmt,raw,{trim:true,voiceWav});
  const compat=await exportWork(compatWork.work,d=>{
   const box=d.querySelector('input[name="audioCompat"]');
   box?.click();
   const radios=[...d.querySelectorAll('input[name="trimExport"]')];
   radios[1]?.click();
   return {checked:box?.checked??null,trimChecked:radios[1]?.checked??null,text:d.textContent??''};
  });
  ok(`${fmt}: compat option checked`,compat.info.checked===true);
  ok(`${fmt}: trim option independent from compat`,compat.info.trimChecked===true);
  ok(`${fmt}: compat dialog shows WAV final formats and risk`,compat.info.text.includes('最終形式：WAV 2件')&&compat.info.text.includes('WAV（PCM16）')&&compat.info.text.includes('容量が増える場合があります'),compat.info.text.slice(0,400));
  if(decoded>0){
   ok(`${fmt}: compat export ok`,compat.ok,compat.error);
   if(compat.ok){
    const z=await readZip(compat.blob);
    const snd=z.card.data.extensions.byobu.sounds[0];
    ok(`${fmt}: compat retains full-range trim fields on original name`,snd.asset==='tone'&&snd.trimStartMs===100&&snd.trimEndMs===300,JSON.stringify(snd));
    const entry=z.card.data.assets.find(a=>a.name==='tone');
    ok(`${fmt}: compat output wav ext`,entry?.ext==='wav'&&entry?.type==='audio');
    const info=wavInfo(z.assetBytes(entry));
    ok(`${fmt}: compat output PCM16 48k`,!!info&&info.format===1&&info.bits===16&&info.rate===48000,JSON.stringify(info));
    ok(`${fmt}: compat output full duration ~500ms`,!!info&&Math.abs(info.durationMs-500)<50,info?.durationMs);
    const re=await reimport(compat.blob,`compat-${fmt}.charx`);
    const tone=re.assets.find(a=>a.name==='tone');
    ok(`${fmt}: compat reimport mime`,tone?.mime==='audio/wav',tone?.mime);
    ok(`${fmt}: compat reimport decodes`,tone&&(await decodeMs(await bytes(tone.blob)))>0);
    const vo=re.assets.find(a=>a.name==='vo');
    ok(`${fmt}: compat includes voice wav`,vo?.mime==='audio/wav');
   }
  }else{
   ok(`${fmt}: unsupported compat aborts without fallback`,!compat.ok&&compat.error.includes('デコードできない')&&compat.downloaded==='',JSON.stringify({ok:compat.ok,error:compat.error,downloaded:compat.downloaded}));
  }
 }

 // Corrupt audio: default preserves bytes (no unnecessary decode); compat aborts with no fallback.
 const corrupt=Uint8Array.from([1,2,3,4,5,6,7,8,9,10,11,12]);
 const bad=await createWork('mp3',corrupt,{voiceWav});
 const badCompat=await exportWork(bad.work,d=>{
  const box=d.querySelector('input[name="audioCompat"]');
  box?.click();
  return box?.checked;
 });
 ok('corrupt compat aborts with decode error',!badCompat.ok&&badCompat.error.includes('「tone」をデコードできない')&&badCompat.downloaded==='',JSON.stringify({ok:badCompat.ok,error:badCompat.error,downloaded:badCompat.downloaded}));
 const badAfter=await db.assets.get([bad.id,'tone']);
 ok('corrupt compat leaves source untouched',badAfter&&same(await bytes(badAfter.blob),corrupt));
 const badDefault=await exportWork(bad.work,d=>({text:d.textContent??''}));
 ok('corrupt default export preserves bytes without decoding',badDefault.ok,badDefault.error);
 if(badDefault.ok){
  const z=await readZip(badDefault.blob);
  const entry=z.card.data.assets.find(a=>a.name==='tone');
  ok('corrupt default exported bytes identical',same(z.assetBytes(entry),corrupt));
  const re=await reimport(badDefault.blob,'bad-default.charx');
  ok('corrupt default reimport keeps audio mime',re.assets.find(a=>a.name==='tone')?.mime==='audio/mpeg');
 }

 // Compatibility + trim cut together still produces a trimmed PCM16 WAV clip.
 {
  const mp3=await fetchBytes(fixtureBase+'/tone.mp3');
  const cw=await createWork('mp3',mp3,{trim:true,voiceWav});
  const r=await exportWork(cw.work,d=>{
   const box=d.querySelector('input[name="audioCompat"]');
   box?.click();
   return {text:d.textContent??''};
  });
  ok('compat+trim cut export ok',r.ok,r.error);
  if(r.ok){
   const z=await readZip(r.blob);
   const snd=z.card.data.extensions.byobu.sounds[0];
   ok('compat+trim cut clip stays anonymous wav',/^byobu_clip_\d+\.wav$/.test(snd.asset),snd.asset);
   const clip=z.card.data.assets.find(a=>a.name===snd.asset);
   const info=wavInfo(z.assetBytes(clip));
   ok('compat+trim cut clip PCM16 ~200ms',info?.format===1&&info?.bits===16&&info?.rate===48000&&Math.abs(info.durationMs-200)<40,JSON.stringify(info));
  }
 }

 // Size guard: an oversized WAV conversion aborts before encoding/allocating.
 {
  const mp3=await fetchBytes(fixtureBase+'/tone.mp3');
  const sw=await createWork('mp3',mp3,{voiceWav});
  const Real=window.OfflineAudioContext;
  window.OfflineAudioContext=class{
   decodeAudioData(){return Promise.resolve({sampleRate:48000,length:100000000,numberOfChannels:2,getChannelData(){throw Error('encode must not run');}});}
  };
  let r;
  try{
   r=await exportWork(sw.work,d=>{
    const box=d.querySelector('input[name="audioCompat"]');
    box?.click();
    return true;
   });
  }finally{window.OfflineAudioContext=Real;}
  ok('compat WAV size guard aborts before encoding',!r.ok&&r.error.includes('サイズ上限')&&r.downloaded==='',JSON.stringify({ok:r.ok,error:r.error,downloaded:r.downloaded}));
 }

 // Corrupt trimmed source also aborts instead of falling back to original bytes.
 {
  const corrupt2=Uint8Array.from([9,8,7,6,5,4,3,2,1]);
  const bw=await createWork('mp3',corrupt2,{trim:true,voiceWav});
  const r=await exportWork(bw.work,d=>({text:d.textContent??''}));
  ok('corrupt trim aborts without fallback',!r.ok&&r.error.includes('デコードできない')&&r.downloaded==='',JSON.stringify({ok:r.ok,error:r.error,downloaded:r.downloaded}));
 }

 // Voice compatibility: explicit WAV PCM16 conversion includes chosen takes;
 // default keeps original take bytes untouched.
 {
  await ttsClient.openAudio('');
  const card={data:{name:'voice-codec',assets:[],extensions:{byobu:{cast:{n:{voice:'v'}},lines:[{speaker:'n',text:'hello'}]}}}};
  const zip=zipSync({'card.json':strToU8(JSON.stringify(card))});
  const {id:vid}=await parseAndStoreCharx(new File([zip],'voice-codec.charx',{type:'application/zip'}));
  const take={id:'take278',line:0,voice:'v',text:'hello',seed:0,seconds:0.4};
  const voice24=await fetchBytes(fixtureBase+'/voice24.wav');
  await db.audio.bulkPut([
   {owner:vid,key:'enabled',data:new ArrayBuffer(0)},
   {owner:vid,key:'take:'+JSON.stringify(take),data:voice24.slice().buffer},
   {owner:vid,key:'choice:0',data:enc.encode('take278').buffer},
  ]);
  await ttsClient.openAudio(vid);
  ok('voice take loaded for export',ttsClient.chosen(0)?.id==='take278');
  const work=await db.cartridges.get(vid);
  const vdef=await exportWork(work,d=>({text:d.textContent??''}));
  ok('voice default dialog counts WAV',vdef.ok&&vdef.info.text.includes('収録する音声 1件（最終形式：WAV 1件）'),vdef.info?.text?.slice(0,300));
  if(vdef.ok){
   const z=await readZip(vdef.blob);
   const name=z.card.data.extensions.byobu.lines[0].audioParts[0];
   const entry=z.card.data.assets.find(a=>a.name===name);
   ok('voice default keeps original take bytes',entry?.ext==='wav'&&same(z.assetBytes(entry),voice24));
   const info=wavInfo(z.assetBytes(entry));
   ok('voice default retains 24-bit source',info?.bits===24,JSON.stringify(info));
  }
  const vcompat=await exportWork(work,d=>{
   const box=d.querySelector('input[name="audioCompat"]');
   box?.click();
   return {text:d.textContent??''};
  });
  ok('voice compat dialog reports WAV PCM16',vcompat.info.text.includes('最終形式：WAV 1件')&&vcompat.info.text.includes('WAV（PCM16）'));
  ok('voice compat export ok',vcompat.ok,vcompat.error);
  if(vcompat.ok){
   const z=await readZip(vcompat.blob);
   const name=z.card.data.extensions.byobu.lines[0].audioParts[0];
   const entry=z.card.data.assets.find(a=>a.name===name);
   const info=wavInfo(z.assetBytes(entry));
   ok('voice compat output PCM16 48k',info?.format===1&&info?.bits===16&&info?.rate===48000,JSON.stringify(info));
   ok('voice compat output duration ~400ms',!!info&&Math.abs(info.durationMs-400)<50,info?.durationMs);
   ok('voice compat output differs from 24-bit bytes',!same(z.assetBytes(entry),voice24));
   const re=await reimport(vcompat.blob,'voice-compat.charx');
   const rv=re.assets.find(a=>a.name===name);
   ok('voice compat reimport mime',rv?.mime==='audio/wav',rv?.mime);
   ok('voice compat reimport decodes',rv&&(await decodeMs(await bytes(rv.blob)))>0);
  }
 }

 results.decodeSupport=Object.fromEntries(FORMATS.map(f=>[f,results[f].decodeSupported]));
 return {failed,results,probe:{dialogsLeft:document.querySelectorAll('dialog[aria-label="鑑賞版の収録確認"]').length}};
}

// Isolated browser checks for asset replacement / trash (localhost:4181 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {assetResolver} from '/src/core/assetResolver.ts';
import {replaceAsset, deleteUnusedAsset, restoreTrash} from '/src/core/assetTrash.ts';
import {exportFullBackup, exportLightBackup, openBackup} from '/src/core/backup.ts';
import {saveProject} from '/src/core/project.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {unzipSync, strFromU8} from '/node_modules/fflate/esm/browser.js';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const failures=[];
const ok=(name,cond,detail='')=>{if(!cond)failures.push(name+(detail?`: ${detail}`:''));};
async function waitFor(fn,label,timeout=8000){
 const start=Date.now();
 while(Date.now()-start<timeout){
  let value;
  try{value=await fn();}catch{value=null;}
  if(value)return value;
  await sleep(50);
 }
 throw Error('timeout: '+label);
}
const barButton=label=>document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const byLabel=(root,label)=>[...root.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label);
const pane=()=>document.querySelector('aside.sound-editor.material-pane');
const rowFor=name=>{
 const el=pane();
 const b=byLabel(el,`置き換え：${name}`)||byLabel(el,`削除：${name}`);
 return b?.closest('.sound-asset-list > div');
};
const trashRow=name=>byLabel(pane(),`元に戻す：${name}`)?.closest('.sound-trash-row');
const panelFor=name=>[...(pane()?.querySelectorAll('.sound-replace')??[])].find(el=>byLabel(el,`置き換えを実行：${name}`));
const alertText=root=>root?.querySelector('[role=alert]')?.textContent??'';
const bytes=async blob=>new Uint8Array(await blob.arrayBuffer());
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function setValue(el,value){
 const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
 Object.getOwnPropertyDescriptor(proto,'value').set.call(el,value);
 el.dispatchEvent(new Event('input',{bubbles:true}));
}
function pickFile(input,data,name,type){
 const dt=new DataTransfer();
 dt.items.add(new File([data],name,{type}));
 input.files=dt.files;
 input.dispatchEvent(new Event('change',{bubbles:true}));
}
async function makePng(width=64,height=48,color='#cc3344'){
 const c=document.createElement('canvas');c.width=width;c.height=height;
 const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,width,height);
 g.fillStyle='#ffffff';g.fillRect(0,0,12,12);
 const blob=await new Promise(r=>c.toBlob(r,'image/png'));
 return {bytes:new Uint8Array(await blob.arrayBuffer()),blob};
}
function makeWav(ms,{rate=8000,freq=440}={}){
 const frames=Math.max(1,Math.round(rate*ms/1000));
 const buf=new ArrayBuffer(44+frames*2);const v=new DataView(buf);
 const w=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
 w(0,'RIFF');v.setUint32(4,36+frames*2,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);
 v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,frames*2,true);
 for(let i=0;i<frames;i++)v.setInt16(44+i*2,Math.round(Math.sin(2*Math.PI*freq*i/rate)*12000),true);
 return new Uint8Array(buf);
}
async function wavDuration(data){
 const copy=data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
 const ctx=new OfflineAudioContext(1,1,48000);
 const decoded=await ctx.decodeAudioData(copy);
 return decoded.duration;
}
function hasSeq(bytes,seq){
 outer:for(let i=0;i+seq.length<=bytes.length;i++){
  for(let j=0;j<seq.length;j++)if(bytes[i+j]!==seq[j])continue outer;
  return true;
 }
 return false;
}

export async function setup(fixtureUrl){
 if(location.origin!=='http://localhost:4181')throw Error('Use isolated origin http://localhost:4181');
 await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
 try{localStorage.clear();}catch{}
 useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null});
 const response=await fetch(fixtureUrl);
 if(!response.ok)throw Error('fixture fetch failed: '+response.status);
 const bytesIn=new Uint8Array(await response.arrayBuffer());
 const {id}=await parseAndStoreCharx(new File([bytesIn],'bell-276e.charx'));
 await useViewerStore.getState().bootstrap();
 await useViewerStore.getState().selectCartridge(id);
 await waitFor(()=>document.querySelector('.byobu-viewer-bar'),'viewer bar');
 await sleep(150);
 return {ok:true,id};
}

export async function run(){
 const id=useViewerStore.getState().activeCartridge.id;
 const cardBefore=JSON.stringify(useViewerStore.getState().activeCartridge.card);
 const scriptBefore=JSON.stringify(useViewerStore.getState().activeCartridge.card.data.extensions.byobu.sounds);
 const probe={};
 ok('65 assets imported',await db.assets.where('cartridgeId').equals(id).count()===65);

 // Open 素材 pane.
 const matBtn=barButton('素材');
 ok('素材 button exists',!!matBtn);
 matBtn?.click();
 const paneEl=await waitFor(()=>pane(),'material pane');
 await waitFor(()=>paneEl.querySelector('.sound-asset-list > div'),'asset rows');
 ok('trash section rendered',!!paneEl.querySelector('.sound-trash'));
 ok('trash starts empty',paneEl.querySelector('.sound-trash').textContent.includes('ごみ箱は空です'));
 ok('rows show all assets',paneEl.querySelectorAll('.sound-asset-list > div').length===65);
 ok('note mentions 表示名を継承',paneEl.textContent.includes('表示名を継承'));
 ok('note says trash not exported',paneEl.querySelector('.sound-trash').textContent.includes('バックアップには含まれません'));

 // Safety: used asset cannot be deleted, unused asset can.
 const eveningRow=rowFor('evening');
 const eveningDelete=byLabel(eveningRow,'削除：evening');
 ok('used asset delete disabled',eveningDelete?.disabled===true);
 ok('used asset delete title explains',eveningDelete?.title.includes('使用中'),eveningDelete?.title||'');
 ok('used asset shows usage',eveningRow?.textContent.includes('背景')||eveningRow?.textContent.includes('一枚絵'),eveningRow?.textContent.slice(0,200));
 const clockRow=rowFor('clocktower');
 const clockDelete=byLabel(clockRow,'削除：clocktower');
 ok('unused asset delete enabled',clockDelete?.disabled===false);
 ok('unused asset shows 指定なし',clockRow?.textContent.includes('指定なし'),clockRow?.textContent.slice(0,200));
 ok('unused audio asset delete enabled',byLabel(rowFor('扉のきしみ'),'削除：扉のきしみ')?.disabled===false);
 ok('used audio asset delete disabled',byLabel(rowFor('二つの音'),'削除：二つの音')?.disabled===true);

 // Annotate evening (alias+memo should be archived with the replaced blob).
 const eveningRow2=rowFor('evening');
 byLabel(eveningRow2,'表示名・メモを編集：evening').click();
 const ann=await waitFor(()=>eveningRow2.querySelector('.sound-annotation'),'annotation');
 const annInputs=ann.querySelectorAll('input,textarea');
 setValue(annInputs[0],'夕景テスト');
 setValue(annInputs[1],'メモA');
 [...ann.querySelectorAll('button')].find(b=>b.textContent==='保存').click();
 await waitFor(()=>rowFor('evening')?.textContent.includes('夕景テスト'),'alias saved');

 // Baseline resolver + DOM for evening.
 const oldEvening=await db.assets.get([id,'evening']);
 const oldEveningBytes=await bytes(oldEvening.blob);
 const urlBefore=await assetResolver.loadUrl('evening');
 ok('resolver baseline url',urlBefore.startsWith('blob:'));
 ok('resolver cache populated',assetResolver.getCachedUrl('evening')===urlBefore);
 probe.domHasBefore=[...document.querySelectorAll('img')].some(i=>i.src===urlBefore);

 // --- Image replacement via UI ---
 byLabel(rowFor('evening'),'置き換え：evening').click();
 const panel=await waitFor(()=>panelFor('evening'),'replace panel evening');
 ok('replace panel explains same logical name',panel.textContent.includes('同じ素材名「evening」'));
 const input=panel.querySelector(`input[type=file][aria-label="置き換えファイル：evening"]`);
 ok('replace file input exists',!!input);
 // wrong kind
 pickFile(input,makeWav(200),'x.wav','audio/wav');
 await waitFor(()=>alertText(panel).includes('画像ファイル'),'cross-kind alert');
 ok('cross-kind blocked',byLabel(panel,'置き換えを実行：evening').disabled===true);
 // corrupt png (signature only)
 pickFile(input,Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]),'broken.png','image/png');
 await waitFor(()=>alertText(panel).includes('画像を読み取れません'),'broken image alert');
 ok('broken image blocked',byLabel(panel,'置き換えを実行：evening').disabled===true);
 ok('db unchanged after invalid picks',same(await bytes((await db.assets.get([id,'evening'])).blob),oldEveningBytes));
 // valid png
 const newPng=await makePng(64,48,'#2277cc');
 pickFile(input,newPng.bytes,'new-evening.png','image/png');
 const previewImg=await waitFor(()=>panel.querySelector('img[alt="置き換えプレビュー"]'),'image preview');
 await waitFor(()=>previewImg.complete&&previewImg.naturalWidth===64,'image preview loaded');
 await waitFor(()=>!byLabel(panel,'置き換えを実行：evening').disabled,'image confirm enabled');
 ok('image preview label shows dimensions',panel.textContent.includes('64×48px')&&panel.textContent.includes('image/png'),panel.textContent.slice(0,300));

 byLabel(panel,'置き換えを実行：evening').click();
 await waitFor(()=>!panelFor('evening'),'replace panel closes');
 await waitFor(async()=>{
  const rec=await db.assets.get([id,'evening']);
  return rec&&rec.mime==='image/png'&&rec.blob.size===newPng.bytes.length;
 },'asset replaced in db');
 const newEvening=await db.assets.get([id,'evening']);
 ok('logical name preserved',newEvening.name==='evening'&&newEvening.cartridgeId===id);
 ok('new blob bytes match',same(await bytes(newEvening.blob),newPng.bytes));
 ok('card untouched by replace',JSON.stringify(useViewerStore.getState().activeCartridge.card)===cardBefore);
 ok('assetCount unchanged',(await db.cartridges.get(id)).assetCount===65);
 const trashAfterImage=await db.assetTrash.where('owner').equals(id).toArray();
 ok('one trash row after replace',trashAfterImage.length===1,JSON.stringify(trashAfterImage.map(r=>[r.name,r.reason,r.blob.size])));
 const trEvening=trashAfterImage[0];
 ok('trash row archived old blob',trEvening?.name==='evening'&&trEvening?.reason==='replace'&&same(await bytes(trEvening.blob),oldEveningBytes));
 ok('trash row stores alias/memo',trEvening?.alias==='夕景テスト'&&trEvening?.memo==='メモA',JSON.stringify({alias:trEvening?.alias,memo:trEvening?.memo}));
 ok('trash row blob keeps mime',trEvening?.blob.type===oldEvening.mime,trEvening?.blob.type);
 await waitFor(()=>trashRow('evening'),'trash row visible');
 ok('trash row shows alias',trashRow('evening').textContent.includes('夕景テスト'));
 ok('trash row shows reason & memo',trashRow('evening').textContent.includes('置き換え前')&&trashRow('evening').textContent.includes('メモA'));

 // resolver refreshed, old URL revoked, DOM image refreshed
 const cachedAfterReplace=assetResolver.getCachedUrl('evening');
 ok('resolver cache not stale after replace',cachedAfterReplace!==urlBefore,cachedAfterReplace);
 const urlAfter=await assetResolver.loadUrl('evening');
 ok('resolver returns new url',!!urlAfter&&urlAfter!==urlBefore);
 ok('resolver new bytes',same(new Uint8Array(await (await fetch(urlAfter)).arrayBuffer()),newPng.bytes));
 let oldRevoked=false;try{await fetch(urlBefore);}catch{oldRevoked=true;}
 ok('old blob url revoked',oldRevoked);
 if(probe.domHasBefore){
  const domRefreshed=await waitFor(()=>[...document.querySelectorAll('img')].some(i=>i.src===urlAfter)&&![...document.querySelectorAll('img')].some(i=>i.src===urlBefore),'dom img refreshed').catch(()=>false);
  ok('displayed image refreshed',domRefreshed);
 }

 // Trash preview -> restore swap -> permanent delete confirm
 byLabel(trashRow('evening'),'プレビュー：ごみ箱 evening').click();
 const trashImg=await waitFor(()=>trashRow('evening')?.querySelector('img[alt="evening"]'),'trash preview img');
 ok('trash preview uses blob url',trashImg.src.startsWith('blob:'));
 await waitFor(()=>trashImg.complete&&trashImg.naturalWidth>0,'trash preview loads');
 byLabel(trashRow('evening'),'閉じる：ごみ箱 evening').click();
 await waitFor(()=>!trashRow('evening')?.querySelector('img[alt="evening"]'),'trash preview closed');

 byLabel(trashRow('evening'),'元に戻す：evening').click();
 await waitFor(async()=>{
  const rec=await db.assets.get([id,'evening']);
  return rec&&same(await bytes(rec.blob),oldEveningBytes)&&rec.mime===oldEvening.mime;
 },'evening restored old blob');
 await waitFor(async()=>{
  const t=await db.assetTrash.get(trEvening.id);
  return t&&t.blob.size===newPng.bytes.length&&t.reason==='replace';
 },'current swapped into trash');
 const swapped=await db.assetTrash.get(trEvening.id);
 ok('restored blob type kept',(await db.assets.get([id,'evening'])).mime==='image/webp');
 ok('swapped trash holds new blob',same(await bytes(swapped.blob),newPng.bytes)&&swapped.blob.type==='image/png');
 ok('trash count unchanged by restore',await db.assetTrash.where('owner').equals(id).count()===1);
 const cachedAfterRestore=assetResolver.getCachedUrl('evening');
 ok('resolver cache not stale after restore',cachedAfterRestore!==urlAfter,cachedAfterRestore);
 const urlRestored=await assetResolver.loadUrl('evening');
 ok('restored resolver url differs',!!urlRestored&&urlRestored!==urlAfter&&urlRestored!==urlBefore);
 ok('restored resolver bytes',same(new Uint8Array(await (await fetch(urlRestored)).arrayBuffer()),oldEveningBytes));

 let confirmCalls=[];
 const realConfirm=window.confirm;
 window.confirm=msg=>{confirmCalls.push(String(msg));return false;};
 byLabel(trashRow('evening'),'完全に削除：evening').click();
 await sleep(200);
 ok('cancel confirm keeps trash row',!!trashRow('evening'));
 ok('permanent delete asks explicit confirm',confirmCalls.some(m=>m.includes('完全に削除')&&m.includes('取り消せません')),confirmCalls.join(' | '));
 window.confirm=msg=>{confirmCalls.push(String(msg));return true;};
 byLabel(trashRow('evening'),'完全に削除：evening').click();
 await waitFor(()=>!trashRow('evening'),'evening permanently removed');
 window.confirm=realConfirm;
 ok('trash empty after purge',await db.assetTrash.where('owner').equals(id).count()===0);
 ok('live asset survives purge',same(await bytes((await db.assets.get([id,'evening'])).blob),oldEveningBytes));

 // --- Unused deletion (clocktower) ---
 const oldClock=await db.assets.get([id,'clocktower']);
 const oldClockBytes=await bytes(oldClock.blob);
 const clockTrashUrl=await assetResolver.loadUrl('clocktower');
 window.confirm=()=>true;
 byLabel(rowFor('clocktower'),'削除：clocktower').click();
 await waitFor(()=>!byLabel(pane(),'置き換え：clocktower'),'clocktower row removed');
 window.confirm=realConfirm;
 await waitFor(async()=>!(await db.assets.get([id,'clocktower'])),'clocktower deleted from db');
 ok('asset count decremented',(await db.cartridges.get(id)).assetCount===64);
 ok('store assetCount decremented',useViewerStore.getState().activeCartridge.assetCount===64);
 await waitFor(()=>trashRow('clocktower'),'clocktower trash row');
 ok('delete trash reason',trashRow('clocktower').dataset.reason==='delete');
 const clockTrashRow=await db.assetTrash.where('owner').equals(id).toArray();
 ok('delete trash archived old blob',clockTrashRow.length===1&&clockTrashRow[0].name==='clocktower'&&same(await bytes(clockTrashRow[0].blob),oldClockBytes));
 ok('deleted resolver name removed',assetResolver.hasExact('clocktower')===false);
 ok('deleted resolver cache cleared',assetResolver.getCachedUrl('clocktower')==='');
 ok('deleted resolver load empty',(await assetResolver.loadUrl('clocktower'))==='');
 let oldClockRevoked=false;try{await fetch(clockTrashUrl);}catch{oldClockRevoked=true;}
 ok('deleted blob url revoked',oldClockRevoked);

 // used delete via core is rejected, no side effects
 const beforeTrash=await db.assetTrash.where('owner').equals(id).count();
 let usedError='';
 try{await deleteUnusedAsset(id,'evening',[]);}catch(e){usedError=e.message??String(e);}
 ok('core rejects used deletion',usedError.includes('使用中'),usedError);
 ok('rejected delete leaves asset',!!(await db.assets.get([id,'evening'])));
 ok('rejected delete leaves trash',await db.assetTrash.where('owner').equals(id).count()===beforeTrash);

 // trash preview image for deleted unused asset, then restore
 byLabel(trashRow('clocktower'),'プレビュー：ごみ箱 clocktower').click();
 const clockTrashImg=await waitFor(()=>trashRow('clocktower')?.querySelector('img[alt="clocktower"]'),'clocktower trash preview');
 ok('clocktower trash preview rendered',!!clockTrashImg);
 byLabel(trashRow('clocktower'),'閉じる：ごみ箱 clocktower').click();
 byLabel(trashRow('clocktower'),'元に戻す：clocktower').click();
 await waitFor(async()=>!!(await db.assets.get([id,'clocktower'])),'clocktower restored');
 await waitFor(()=>!trashRow('clocktower'),'clocktower trash row consumed');
 ok('restored deleted blob bytes',same(await bytes((await db.assets.get([id,'clocktower'])).blob),oldClockBytes));
 ok('asset count restored',(await db.cartridges.get(id)).assetCount===65);
 ok('store assetCount restored',useViewerStore.getState().activeCartridge.assetCount===65);
 ok('resolver hasExact after restore',assetResolver.hasExact('clocktower')===true);
 const restoredClockUrl=await assetResolver.loadUrl('clocktower');
 ok('restored resolver bytes',!!restoredClockUrl&&same(new Uint8Array(await (await fetch(restoredClockUrl)).arrayBuffer()),oldClockBytes));
 ok('card still untouched',JSON.stringify(useViewerStore.getState().activeCartridge.card)===cardBefore);

 // --- Sound replacement with validation + trim ---
 const oldSound=await db.assets.get([id,'二つの音']);
 const oldSoundBytes=await bytes(oldSound.blob);
 const soundUrlBefore=await assetResolver.loadUrl('二つの音');
 byLabel(rowFor('二つの音'),'置き換え：二つの音').click();
 const sPanel=await waitFor(()=>panelFor('二つの音'),'replace panel sound');
 const sInput=sPanel.querySelector(`input[type=file][aria-label="置き換えファイル：二つの音"]`);
 const sConfirm=()=>byLabel(sPanel,'置き換えを実行：二つの音');
 ok('sound panel note existing range',sPanel.textContent.includes('250〜1750ms'),sPanel.textContent.slice(0,220));
 // wrong extension
 pickFile(sInput,new TextEncoder().encode('hello'),'evil.txt','text/plain');
 await waitFor(()=>alertText(sPanel).includes('音声ファイル'),'bad ext alert');
 ok('bad ext blocked',sConfirm().disabled===true);
 // corrupt wav
 pickFile(sInput,Uint8Array.from([1,2,3,4,5,6,7,8,9,10]),'broken.wav','audio/wav');
 await waitFor(()=>alertText(sPanel).includes('音声を読み取れません'),'corrupt audio alert');
 ok('corrupt audio blocked',sConfirm().disabled===true);
 // too short for existing trim range 250..1750
 pickFile(sInput,makeWav(1000),'short.wav','audio/wav');
 await waitFor(()=>alertText(sPanel).includes('1750'),'short duration alert');
 ok('short audio names required range',alertText(sPanel).includes('より短い'),alertText(sPanel));
 ok('short audio blocked',sConfirm().disabled===true);
 ok('audio db unchanged after invalid picks',same(await bytes((await db.assets.get([id,'二つの音'])).blob),oldSoundBytes));
 // valid 2200ms wav
 const wav2200=makeWav(2200);
 pickFile(sInput,wav2200,'ok.wav','audio/wav');
 const audioPreview=await waitFor(()=>sPanel.querySelector('audio'),'audio preview element');
 await waitFor(()=>!sConfirm().disabled,'sound confirm enabled');
 ok('duration shown',sPanel.textContent.includes('2200ms')&&sPanel.textContent.includes('2.20秒'),sPanel.textContent.slice(0,260));
 ok('full range keeps original format note',sPanel.textContent.includes('元の音声形式のまま保存'),sPanel.textContent.slice(-260));
 const startInput=()=>sPanel.querySelector('input[aria-label="置き換え音源の使用開始ms"]');
 const endInput=()=>sPanel.querySelector('input[aria-label="置き換え音源の使用終了ms"]');
 ok('trim inputs exist',!!startInput()&&!!endInput());
 // invalid trim: effective too short for existing reference
 setValue(startInput(),'400');setValue(endInput(),'2100');
 await waitFor(()=>alertText(sPanel).includes('1750'),'trim effective alert');
 ok('short effective trim blocked',sConfirm().disabled===true);
 // invalid trim: beyond duration
 setValue(startInput(),'0');setValue(endInput(),'3000');
 await waitFor(()=>alertText(sPanel).includes('2200'),'trim beyond alert');
 ok('beyond duration blocked',sConfirm().disabled===true);
 // invalid trim: reversed
 setValue(startInput(),'1000');setValue(endInput(),'1000');
 await waitFor(()=>alertText(sPanel).includes('より後'),'trim reversed alert');
 ok('reversed trim blocked',sConfirm().disabled===true);
 // invalid trim: empty
 setValue(startInput(),'0');setValue(endInput(),'');
 await waitFor(()=>alertText(sPanel).includes('整数'),'trim empty alert');
 ok('empty trim blocked',sConfirm().disabled===true);
 // valid trim 300..2200 (1900ms)
 setValue(startInput(),'300');setValue(endInput(),'2200');
 await waitFor(()=>!sConfirm().disabled,'valid trim confirm enabled');
 ok('trim WAV note shown',sPanel.textContent.includes('WAV（48kHz・16bit）'),sPanel.textContent.slice(-260));
 sConfirm().click();
 await waitFor(()=>!panelFor('二つの音'),'sound replace panel closes');
 await waitFor(async()=>{
  const rec=await db.assets.get([id,'二つの音']);
  return rec&&rec.mime==='audio/wav'&&rec.blob.size!==oldSound.blob.size;
 },'sound replaced in db');
 const newSound=await db.assets.get([id,'二つの音']);
 const newSoundBytes=await bytes(newSound.blob);
 ok('sound logical name preserved',newSound.name==='二つの音');
 ok('trimmed blob is WAV',String.fromCharCode(...newSoundBytes.slice(0,4))==='RIFF'&&String.fromCharCode(...newSoundBytes.slice(8,12))==='WAVE');
 const newDur=await wavDuration(newSoundBytes);
 ok('trimmed duration ~1.9s',Math.abs(newDur-1.9)<0.03,newDur);
 ok('sounds config untouched',JSON.stringify(useViewerStore.getState().activeCartridge.card.data.extensions.byobu.sounds)===scriptBefore);
 ok('assetCount unchanged after sound replace',(await db.cartridges.get(id)).assetCount===65);
 const soundTrash=(await db.assetTrash.where('owner').equals(id).toArray()).find(r=>r.name==='二つの音');
 ok('sound trash archived old bytes',soundTrash?.reason==='replace'&&same(await bytes(soundTrash.blob),oldSoundBytes)&&soundTrash.blob.type==='audio/wav');
 ok('sound resolver cache not stale after replace',assetResolver.getCachedUrl('二つの音')!==soundUrlBefore,assetResolver.getCachedUrl('二つの音'));
 const soundUrlAfter=await assetResolver.loadUrl('二つの音');
 ok('sound resolver new url',!!soundUrlAfter&&soundUrlAfter!==soundUrlBefore);
 ok('sound resolver new bytes',same(new Uint8Array(await (await fetch(soundUrlAfter)).arrayBuffer()),newSoundBytes));
 let oldSoundRevoked=false;try{await fetch(soundUrlBefore);}catch{oldSoundRevoked=true;}
 ok('old sound url revoked',oldSoundRevoked);

 // SoundEditor library must read the new audio (no stale decoded/cached blob)
 byLabel(pane(),'閉じる').click();
 await waitFor(()=>!pane(),'material pane closed');
 barButton('音響').click();
 const dialog=await waitFor(()=>document.querySelector('dialog.sound-editor'),'sound editor');
 const fs=await waitFor(()=>{
  const el=[...dialog.querySelectorAll('fieldset')].find(f=>f.querySelector('select')?.value==='二つの音');
  return el&&!el.disabled?el:null;
 },'sound fieldset ready');
 const sampleBtn=[...fs.querySelectorAll('button')].find(b=>b.textContent==='素材試聴');
 ok('sample button available',!!sampleBtn);
 sampleBtn.click();
 const audioEl=await waitFor(()=>{const a=dialog.querySelector('audio');return a?.src?.startsWith('blob:')?a:null;},'sound sample audio src');
 const sampled=new Uint8Array(await (await fetch(audioEl.src)).arrayBuffer());
 ok('SoundEditor previews replaced audio',same(sampled,newSoundBytes),`${sampled.length} vs ${newSoundBytes.length}`);
 ok('SoundEditor preview duration fresh',Math.abs(await wavDuration(sampled)-1.9)<0.03);
 byLabel(dialog,'閉じる').click();
 await waitFor(()=>!document.querySelector('dialog.sound-editor'),'sound editor closed');
 barButton('素材').click();
 await waitFor(()=>pane(),'material pane reopened');
 await waitFor(()=>rowFor('二つの音'),'sound row visible again');

 // Restore audio: current trimmed WAV swaps into trash, original comes back.
 byLabel(trashRow('二つの音'),'元に戻す：二つの音').click();
 await waitFor(async()=>{
  const rec=await db.assets.get([id,'二つの音']);
  return rec&&same(await bytes(rec.blob),oldSoundBytes);
 },'old sound restored');
 await waitFor(async()=>{
  const row=await db.assetTrash.get(soundTrash.id);
  return row&&same(await bytes(row.blob),newSoundBytes);
 },'trimmed sound swapped into trash');
 ok('sound trash count still 1',await db.assetTrash.where('owner').equals(id).count()===1);
 ok('sound resolver cache not stale after restore',assetResolver.getCachedUrl('二つの音')!==soundUrlAfter,assetResolver.getCachedUrl('二つの音'));
 const soundUrlRestored=await assetResolver.loadUrl('二つの音');
 ok('restored sound url fresh',!!soundUrlRestored&&soundUrlRestored!==soundUrlAfter);
 ok('restored sound bytes',same(new Uint8Array(await (await fetch(soundUrlRestored)).arrayBuffer()),oldSoundBytes));
 let trimmedRevoked=false;try{await fetch(soundUrlAfter);}catch{trimmedRevoked=true;}
 ok('trimmed sound url revoked',trimmedRevoked);

 // Trash audio preview toggles without error
 byLabel(trashRow('二つの音'),'プレビュー：ごみ箱 二つの音').click();
 await waitFor(()=>byLabel(pane(),'閉じる：ごみ箱 二つの音'),'audio trash preview active');
 await sleep(250);
 ok('audio trash preview did not fail',!trashRow('二つの音').querySelector('[role=alert]'));
 byLabel(trashRow('二つの音'),'閉じる：ごみ箱 二つの音').click();

 // Full-range sound replacement keeps the original file untouched (no re-encode).
 {
  const oldHeavy=await db.assets.get([id,'重い扉']);
  const oldHeavyBytes=await bytes(oldHeavy.blob);
  byLabel(rowFor('重い扉'),'置き換え：重い扉').click();
  const p=await waitFor(()=>panelFor('重い扉'),'replace panel heavy');
  const inp=p.querySelector('input[type=file]');
  const wav400=makeWav(400,{freq:660});
  pickFile(inp,wav400,'heavy400.wav','audio/wav');
  await waitFor(()=>!byLabel(p,'置き換えを実行：重い扉').disabled,'full-range confirm enabled');
  ok('full range note shown',p.textContent.includes('元の音声形式のまま保存'),p.textContent.slice(-220));
  byLabel(p,'置き換えを実行：重い扉').click();
  await waitFor(()=>!panelFor('重い扉'),'heavy replace panel closed');
  await waitFor(async()=>{
   const r=await db.assets.get([id,'重い扉']);
   return r&&same(await bytes(r.blob),wav400);
  },'heavy replaced untrimmed');
  const heavyNew=await db.assets.get([id,'重い扉']);
  ok('full range keeps original mime',heavyNew.mime==='audio/wav'&&heavyNew.blob.type==='audio/wav');
  ok('full range bytes untouched',same(await bytes(heavyNew.blob),wav400));
  const ht=(await db.assetTrash.where('owner').equals(id).toArray()).find(r=>r.name==='重い扉');
  ok('heavy old blob trashed',!!ht&&same(await bytes(ht.blob),oldHeavyBytes));
  byLabel(trashRow('重い扉'),'元に戻す：重い扉').click();
  await waitFor(async()=>{
   const r=await db.assets.get([id,'重い扉']);
   return r&&same(await bytes(r.blob),oldHeavyBytes);
  },'heavy restored');
  window.confirm=()=>true;
  byLabel(trashRow('重い扉'),'完全に削除：重い扉').click();
  await waitFor(()=>!trashRow('重い扉'),'heavy swapped trash purged');
  window.confirm=realConfirm;
  ok('trash count back to 1 after heavy cleanup',await db.assetTrash.where('owner').equals(id).count()===1);
 }

 // --- No export of trash ---
 const marker='TRASH_ONLY_MARKER_276E_9f3a';
 const markerBytes=new TextEncoder().encode(marker);
 await db.assetTrash.add({
  id:'trash-marker-276e',owner:id,name:'trash_only_marker.wav',
  blob:new Blob([markerBytes],{type:'audio/wav'}),created:Date.now(),reason:'delete',
 });
 const liveCount=await db.assets.where('cartridgeId').equals(id).count();
 ok('trash holds marker row',await db.assetTrash.where('owner').equals(id).count()===2);
 // full backup zip
 const fullBlob=await exportFullBackup();
 const opened=await openBackup(new File([fullBlob],'full-backup.zip'));
 ok('full backup asset list matches live assets',opened.manifest.assets.length===liveCount&&opened.manifest.assets.every(a=>a.cartridgeId!==undefined));
 ok('full backup excludes trash-only name',!opened.manifest.assets.some(a=>a.name==='trash_only_marker.wav'));
 ok('full backup files exclude trash marker',![...opened.files.values()].some(f=>hasSeq(f,markerBytes)));
 // light backup json
 const lightBlob=await exportLightBackup();
 const lightText=new TextDecoder().decode(new Uint8Array(await lightBlob.arrayBuffer()));
 ok('light backup excludes trash marker',!lightText.includes(marker)&&!lightText.includes('trash_only_marker'));
 // .byobu project zip
 const projectBlob=await saveProject(id);
 const projectFiles=unzipSync(new Uint8Array(await projectBlob.arrayBuffer()));
 const projectInfo=JSON.parse(strFromU8(projectFiles['project.json']));
 ok('project asset list matches live assets',projectInfo.assets.length===liveCount&&projectInfo.assets.every(a=>a.name!=='trash_only_marker.wav'));
 ok('project files exclude trash marker',!Object.values(projectFiles).some(f=>hasSeq(f,markerBytes)));
 ok('trash still holds marker after backups',await db.assetTrash.count()===2);
 // exported .charx (packAudio) must not include trash either
 {
  const origClick=HTMLAnchorElement.prototype.click;
  let captured='';
  HTMLAnchorElement.prototype.click=function(){captured=this.href;};
  try{
   const work=useViewerStore.getState().activeCartridge;
   const pending=packAudio(work,()=>{});
   const confirmDialog=await waitFor(()=>document.querySelector('dialog[aria-label="鑑賞版の収録確認"]'),'export confirm dialog');
   const exportBtn=[...confirmDialog.querySelectorAll('button')].find(b=>b.textContent==='鑑賞版を書き出す');
   exportBtn.click();
   await pending;
   ok('charx export produced download url',captured.startsWith('blob:'));
   const charxBytes=new Uint8Array(await (await fetch(captured)).arrayBuffer());
   const charxFiles=unzipSync(charxBytes);
   const card=JSON.parse(strFromU8(charxFiles['card.json']));
   const names=card.data.assets.map(a=>a.name);
   const liveNames=new Set((await db.assets.where('cartridgeId').equals(id).toArray()).map(a=>a.name));
   const generated=name=>/^byobu_clip_\d+\.wav$/.test(name);
   ok('charx export only uses live or generated clip names',names.length>0&&names.every(n=>liveNames.has(n)||generated(n)),`${names.length} exported / ${liveNames.size} live: ${names.filter(n=>!liveNames.has(n)).join(',')}`);
   ok('charx export excludes trash-only asset',!names.includes('trash_only_marker.wav')&&names.length<=liveCount,
    `${names.length} exported / ${liveCount} live`);
   ok('charx export excludes trash marker bytes',!Object.values(charxFiles).some(f=>hasSeq(f,markerBytes)));
  }finally{HTMLAnchorElement.prototype.click=origClick;}
 }

 // --- Atomic failure: an asset write failure must not leave an orphan trash row ---
 {
  const entrance=await db.assets.get([id,'entrance']);
  const entranceBytes=await bytes(entrance.blob);
  const trashBefore=await db.assetTrash.count();
  const origPut=db.assets.put.bind(db.assets);
  db.assets.put=async()=>{throw new Error('simulated asset write failure');};
  let failed='';
  try{
   await replaceAsset(id,'entrance',{blob:new Blob([newPng.bytes],{type:'image/png'}),mime:'image/png'});
  }catch(e){failed=e.message??String(e);}
  finally{db.assets.put=origPut;}
  ok('atomic replace rejects on write failure',failed.includes('simulated'),failed);
  ok('failed replace keeps old asset',same(await bytes((await db.assets.get([id,'entrance'])).blob),entranceBytes));
  ok('failed replace rolls back trash row',await db.assetTrash.count()===trashBefore);

  // Restore swap must also roll back as one transaction.
  const liveBeforeRestore=await bytes((await db.assets.get([id,'二つの音'])).blob);
  const trashBeforeRestore=await bytes((await db.assetTrash.get(soundTrash.id)).blob);
  const origPut2=db.assets.put.bind(db.assets);
  db.assets.put=async()=>{throw new Error('simulated restore write failure');};
  let restoreFailed='';
  try{await restoreTrash(id,soundTrash.id);}catch(e){restoreFailed=e.message??String(e);}
  finally{db.assets.put=origPut2;}
  ok('atomic restore rejects on write failure',restoreFailed.includes('simulated'),restoreFailed);
  ok('failed restore keeps live asset',same(await bytes((await db.assets.get([id,'二つの音'])).blob),liveBeforeRestore));
  ok('failed restore keeps trash row',same(await bytes((await db.assetTrash.get(soundTrash.id)).blob),trashBeforeRestore));
  ok('failed restore keeps trash count',await db.assetTrash.count()===trashBefore);
  const savedCard=await db.cartridges.get(id);
  const changed=structuredClone(savedCard);
  changed.card.data.extensions.byobu.sounds.find(t=>t.asset==='二つの音').trimEndMs=999999;
  await db.cartridges.put(changed);
  let blocked=false;
  try{await restoreTrash(id,soundTrash.id)}catch(e){blocked=true}finally{await db.cartridges.put(savedCard)}
  ok('restore protects newer trim settings',blocked && same(await bytes((await db.assets.get([id,'二つの音'])).blob),liveBeforeRestore));
 }

 // final invariants
 ok('card JSON never mutated by replace/delete/restore',JSON.stringify(useViewerStore.getState().activeCartridge.card)===cardBefore);
 ok('live asset count 65',await db.assets.where('cartridgeId').equals(id).count()===65);
 ok('all trash blobs typed',(await db.assetTrash.toArray()).every(r=>!!r.blob.type));
 return {failed:failures,probe};
}

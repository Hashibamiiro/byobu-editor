// Run in an empty disposable origin (localhost:4181) only.
import {db} from '/src/db/database.ts';
import {importBackup,exportFullBackup,exportLightBackup,deleteAllData} from '/src/core/backup.ts';
import {saveProject,openProject} from '/src/core/project.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {assetMeta,saveAssetMeta} from '/src/core/assetMeta.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync,strToU8,Zip,ZipPassThrough} from 'fflate';

const FORMAT='byobu-viewer-backup';
const PREFIX='byobu:asset-meta:v1:';
const text=s=>new TextEncoder().encode(s);
const makeWork=(id,extra={})=>({
 id,name:'W'+id,fileName:id+'.charx',importedAt:1,assetCount:0,
 card:{data:{name:'W'+id}},...extra,
});
const lightManifest=(cartridges,assets=[],extra={})=>({
 format:FORMAT,version:1,exportedAt:new Date().toISOString(),kind:'light',
 cartridges,assets,sessions:[],prefs:[],...extra,
});
const fileBytes=async blob=>new Uint8Array(await blob.arrayBuffer());
const concat=chunks=>{
 const out=new Uint8Array(chunks.reduce((n,c)=>n+c.length,0));let at=0;
 for(const c of chunks){out.set(c,at);at+=c.length;}return out;
};

export async function exercise(fixtureUrl){
 if(location.origin!=='http://localhost:4181')throw Error('Use isolated protect277 origin http://localhost:4181');
 const initial=await Promise.all(db.tables.map(t=>t.count()));
 if(initial.some(Boolean))throw Error('protect277 requires an empty isolated DB');
 const failed=[];
 const ok=(name,cond,detail='')=>{if(!cond)failed.push(name+(detail?`: ${detail}`:''));};
 const reject=async(name,fn,re)=>{try{await fn();failed.push(name+': accepted');}catch(e){const msg=String(e?.message??e);if(re&&!re.test(msg))failed.push(name+`: ${msg}`);}};
 const reset=async()=>{
  useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null});
  await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
  try{localStorage.clear();}catch{}
 };
 const confirm=window.confirm;
 window.confirm=()=>true;
 const pageErrors=[];
 const onError=e=>pageErrors.push(String(e.message??e.error??e));
 window.addEventListener('error',onError);
 try{
  // P1: malformed restored prefs normalize at bootstrap and settings renders.
  await db.cartridges.add(makeWork('settings'));
  await db.prefs.put({key:'fuf_ui_prefs_v1',value:{theme:'Tankin',bundleActTabs:true,cropX:null,ttsEndpoint:123,ttsModel:null}});
  await useViewerStore.getState().bootstrap();
  const prefs=useViewerStore.getState().prefs;
  ok('prefs cropX normalized',prefs.cropX&&typeof prefs.cropX==='object'&&!Array.isArray(prefs.cropX),JSON.stringify(prefs.cropX));
  ok('prefs strings normalized',typeof prefs.ttsEndpoint==='string'&&typeof prefs.ttsModel==='string');
  await useViewerStore.getState().selectCartridge('settings');
  useViewerStore.setState({overlayMode:'settings'});
  await new Promise(r=>setTimeout(r,200));
  ok('settings modal stays mounted',!!document.querySelector('.settings-shade')&&(document.getElementById('root')?.children.length??0)>0);
  ok('settings modal throws no page errors',pageErrors.length===0,pageErrors.join('; '));
  useViewerStore.setState({overlayMode:''});
  await new Promise(r=>setTimeout(r,50));
  await reset();

  // Fixture import + light/full round trips (covers real audio MIME references).
  if(!fixtureUrl)throw Error('fixtureUrl is required for protect277');
  const fixtureResponse=await fetch(fixtureUrl);
  if(!fixtureResponse.ok)throw Error('fixture fetch failed: '+fixtureResponse.status);
  const fixtureBytes=new Uint8Array(await fixtureResponse.arrayBuffer());
  const {id:fixtureId}=await parseAndStoreCharx(new File([fixtureBytes],'bell-276d-qa.charx'));
  const fixture=await db.cartridges.get(fixtureId);
  ok('fixture imported',!!fixture&&fixture.assetCount===65,fixture?String(fixture.assetCount):'missing');
  const beforeCounts=await Promise.all([db.cartridges.count(),db.assets.count(),db.audio.count()]);
  const lightManifestText=await (await exportLightBackup()).text();
  await importBackup(new File([lightManifestText],'fixture-light.json'),{mode:'replace',confirm:()=>true});
  ok('fixture light roundtrip keeps counts',String(await Promise.all([db.cartridges.count(),db.assets.count()]))===String([beforeCounts[0],beforeCounts[1]]));
  const fullBlob=await exportFullBackup();
  await importBackup(new File([await fileBytes(fullBlob)],'fixture-full.zip'),{mode:'replace',confirm:()=>true});
  ok('fixture full roundtrip keeps counts',String(await Promise.all([db.cartridges.count(),db.assets.count(),db.audio.count()]))===String(beforeCounts));
  await reset();

  // P2: MIME guard for sounds/audioParts in light, full and .byobu paths.
  const imageWork=id=>({
   ...makeWork(id,{assetCount:1}),
   card:{data:{name:'W'+id,extensions:{byobu:{cast:{a:{}},lines:[{speaker:'a',text:'ok',audioParts:['pic']}]}}}},
  });
  const imageAsset={cartridgeId:'a',name:'pic',mime:'image/png'};
  const imageLight=lightManifest([imageWork('a')],[imageAsset]);
  await reject('image audioParts rejected in light',()=>importBackup(new File([JSON.stringify(imageLight)],'bad-light.json')),/同梱音声/);
  const soundScript={cast:{a:{}},lines:[{speaker:'a',text:'ok'}],sounds:[{id:'s',kind:'se',asset:'pic',start:1,end:1,volume:100,loop:false,enabled:true}]};
  const imageSoundLight=lightManifest([{
   ...makeWork('a',{assetCount:1}),
   card:{data:{name:'Wa',extensions:{byobu:soundScript}}},
  }],[imageAsset]);
  await reject('image sound rejected in light',()=>importBackup(new File([JSON.stringify(imageSoundLight)],'bad-light2.json')),/音響/);
  const fullManifest={
   format:FORMAT,version:2,exportedAt:new Date().toISOString(),kind:'full',
   cartridges:[imageWork('a')],assets:[{...imageAsset,path:'assets/0'}],sessions:[],prefs:[],audio:[],
  };
  const fullImageZip=zipSync({'manifest.json':strToU8(JSON.stringify(fullManifest)),'assets/0':new Uint8Array([1,2,3])});
  await reject('image audioParts rejected in full',()=>importBackup(new File([fullImageZip],'bad-full.zip')),/同梱音声/);
  const {id:_,...projectWork}=imageWork('a');
  const projectImage=zipSync({
   'project.json':strToU8(JSON.stringify({format:'byobu-project',version:1,work:projectWork,assets:[{name:'pic',mime:'image/png',size:3}],audio:[],logs:[]})),
   'assets/0':new Uint8Array([1,2,3]),
  });
  await reject('image audioParts rejected in project',()=>openProject(new File([projectImage],'bad.byobu')),/同梱音声/);
  ok('MIME rejections left DB unchanged',(await db.cartridges.count())===0&&(await db.assets.count())===0);

  // P3: orphan metadata is removed only after a successful replacement.
  await reset();
  for(const id of ['A','B']){
   await db.cartridges.add(makeWork(id,{assetCount:1}));
   await db.assets.add({cartridgeId:id,name:'pic',mime:'image/png',blob:new Blob([new Uint8Array([1,2,3])],{type:'image/png'})});
   saveAssetMeta(id,'pic',{alias:id+'alias',memo:id+'memo'});
  }
  await useViewerStore.getState().importAllData(new File([JSON.stringify({format:FORMAT})],'broken.json'));
  ok('failed restore keeps orphan metadata',assetMeta('B','pic').alias==='Balias');
  const onlyA={
   format:FORMAT,version:2,exportedAt:new Date().toISOString(),kind:'full',
   cartridges:[makeWork('A',{assetCount:1})],
   assets:[{cartridgeId:'A',name:'pic',mime:'image/png',path:'assets/0'}],
   sessions:[],prefs:[],audio:[],
  };
  const onlyAZip=zipSync({'manifest.json':strToU8(JSON.stringify(onlyA)),'assets/0':new Uint8Array([1,2,3])});
  await useViewerStore.getState().importAllData(new File([onlyAZip],'only-a.zip'),{mode:'replace',confirm:()=>true});
  ok('successful replace succeeds',(await db.cartridges.count())===1&&useViewerStore.getState().error===null,useViewerStore.getState().error??'');
  ok('restored work metadata kept',assetMeta('A','pic').alias==='Aalias');
  ok('removed work metadata pruned',assetMeta('B','pic').alias===''&&!Object.keys(localStorage).some(k=>k.startsWith(PREFIX+JSON.stringify('B')+':')));
  await reset();

  // P6: legacy v1+audio and duplicate ZIP names report the right errors.
  const validWork=makeWork('a');
  const baseLight=lightManifest([validWork]);
  await reject('v1 audio rejected as unsupported format',()=>importBackup(new File([JSON.stringify({...baseLight,audio:[]})],'v1-audio.json')),/^対応していないバックアップ形式です。$/);
  const v1Full={
   format:FORMAT,version:1,exportedAt:new Date().toISOString(),kind:'full',
   cartridges:[validWork],assets:[],sessions:[],prefs:[],audio:[],
  };
  const v1FullZip=zipSync({'manifest.json':strToU8(JSON.stringify(v1Full))});
  await reject('v1 full audio rejected as unsupported format',()=>importBackup(new File([v1FullZip],'v1-audio.zip')),/^対応していないバックアップ形式です。$/);
  const dupZip=await new Promise((resolve,reject)=>{
   const chunks=[];
   const z=new Zip((err,data,last)=>{
    if(err){reject(err);return;}
    if(data.length)chunks.push(data);
    if(last)resolve(concat(chunks));
   });
   const add=()=>{const entry=new ZipPassThrough('manifest.json');z.add(entry);entry.push(strToU8(JSON.stringify({...baseLight,kind:'full',version:2,audio:[]})),true);};
   add();add();z.end();
  });
  await reject('duplicate ZIP entry has duplicate error',()=>importBackup(new File([dupZip],'dup.zip')),/重複/);
  try{await importBackup(new File([dupZip],'dup.zip'));}catch(e){ok('duplicate error is not a size-limit error',!/上限/.test(String(e?.message)));}
  ok('v1/duplicate failures left DB unchanged',(await db.cartridges.count())===0);

  // P7: .byobu limits (asset count and card size) and a small valid round trip.
  await reset();
  await db.cartridges.add(makeWork('small',{assetCount:1}));
  await db.assets.add({cartridgeId:'small',name:'pic',mime:'image/png',blob:new Blob([new Uint8Array([1,2,3])],{type:'image/png'})});
  const smallProject=await saveProject('small');
  const opened=await openProject(new File([smallProject],'small.byobu'));
  ok('small .byobu roundtrip works',(await db.cartridges.count())===2&&!!(await db.cartridges.get(opened.id)));
  const tooManyAssets={format:'byobu-project',version:1,work:{name:'X',fileName:'x.charx',importedAt:1,assetCount:3001,card:{data:{name:'X'}}},
   assets:Array.from({length:3001},(_,i)=>({name:'a'+i,mime:'image/png',size:1})),audio:[],logs:[]};
  const manyFiles={'project.json':strToU8(JSON.stringify(tooManyAssets))};
  for(let i=0;i<3001;i++)manyFiles[`assets/${i}`]=new Uint8Array([1]);
  const manyZip=zipSync(manyFiles);
  await reject('.byobu rejects more than 3000 assets',()=>openProject(new File([manyZip],'many.byobu')),/上限/);
  const hugeCard={format:'byobu-project',version:1,work:{name:'X',fileName:'x.charx',importedAt:1,assetCount:0,card:{data:{name:'X',blob:'x'.repeat(10*1024*1024+1024)}}},assets:[],audio:[],logs:[]};
  const hugeCardZip=zipSync({'project.json':strToU8(JSON.stringify(hugeCard))});
  await reject('.byobu rejects oversized card',()=>openProject(new File([hugeCardZip],'huge.byobu')),/上限/);
  ok('.byobu rejections left DB unchanged',(await db.cartridges.count())===2);

  // Export ceiling: >1000 works cannot create an unrestorable global backup;
  // restore stays bounded and per-work .byobu export remains available.
  await reset();
  const works=Array.from({length:1001},(_,i)=>makeWork('w'+i));
  await db.cartridges.bulkAdd(works);
  await reject('light export over 1000 works falls back to .byobu',exportLightBackup,/制作保存.*\.byobu|\.byobu.*制作保存/);
  await reject('full export over 1000 works falls back to .byobu',exportFullBackup,/制作保存.*\.byobu|\.byobu.*制作保存/);
  let overMessage='';
  try{await importBackup(new File([JSON.stringify(lightManifest(works))],'too-many.json'));}catch(e){overMessage=String(e?.message);}
  ok('restore still rejects over 1000 works',/件数が上限/.test(overMessage),overMessage);
  const fallbackBlob=await saveProject('w0');
  const fallbackId=(await openProject(new File([fallbackBlob],'w0.byobu'))).id;
  ok('per-work .byobu fallback remains bounded and restorable',(await db.cartridges.count())===1002&&!!(await db.cartridges.get(fallbackId)));

  // P4: deleteAll removes the persisted layout key too.
  await reset();
  await db.cartridges.add(makeWork('layout'));
  try{
   localStorage.setItem('byobu.layout',JSON.stringify({mode:'stack'}));
   localStorage.setItem('byobu.customColors',JSON.stringify({bg:'#000000'}));
   localStorage.setItem('byobu.split',JSON.stringify({side:40}));
  }catch{}
  await useViewerStore.getState().deleteAll();
  const leftovers=['byobu.layout','byobu.customColors','byobu.split'].filter(k=>localStorage.getItem(k)!==null);
  ok('deleteAll removes layout and palette local keys',leftovers.length===0,leftovers.join(','));
  ok('deleteAll empties DB',(await Promise.all([db.cartridges.count(),db.assets.count(),db.sessions.count(),db.audio.count(),db.prefs.count()])).every(n=>n===0));
  return failed;
 }finally{
  window.confirm=confirm;
  window.removeEventListener('error',onError);
  await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
  try{localStorage.clear();}catch{}
 }
}

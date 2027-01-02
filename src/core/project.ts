import {unzipSync,strToU8,strFromU8} from 'fflate';
import {db} from '../db/database';
import {ownVoices} from './ownVoices';
import {archive} from './archive';
import {uuid} from './stable';
import {checkWorks,projectRecord,verifyProduction} from './projectFormat';
import {uniqueWorkName} from './backupModel';
import {CHARX_LIMITS as limits} from './charxParser';
import {applyAssetMeta,clearAssetMeta,collectAssetMeta,isValidAssetMetaValue,ASSET_META_LIMITS,type AssetMetaEntry} from './assetMeta';
import {sanitizeTakeDraftsInCard,stripTakeDraftsFromCard} from './takeDraft';
import type {CartridgeRecord, SessionRecord} from '../types/storage';
type ProjectMeta={aliases?:Record<string,string>;memos?:Record<string,string>};
type Project={format:string;version:number;work:Omit<CartridgeRecord,'id'>;assets:{name:string;mime:string;size:number}[];audio:{key:string;size:number}[];logs:Omit<SessionRecord,'id'|'cartridgeId'>[];meta?:ProjectMeta;includeTakeDraft?:boolean};
const LOG_LIMIT=10000;
const encodedSize=(value:unknown)=>strToU8(JSON.stringify(value)).length;
const plain=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function projectMetaEntries(raw:unknown,names:string[]):{entries:AssetMetaEntry[];warnings:string[]}{
 if(!plain(raw))return {entries:[],warnings:[]};
 const aliases=plain(raw.aliases)?raw.aliases:null;
 const memos=plain(raw.memos)?raw.memos:null;
 if(!aliases&&!memos)return {entries:[],warnings:[]};
 const entries:AssetMetaEntry[]=[];
 const warnings:string[]=[];
 for(const name of names){
  const entry:AssetMetaEntry={name};
  if(aliases&&Object.hasOwn(aliases,name)){
   const value=aliases[name];
   if(isValidAssetMetaValue(value,'alias'))entry.alias=value;
   else if(typeof value==='string'&&value.length>ASSET_META_LIMITS.alias)warnings.push(`素材「${name}」の表示名が上限${ASSET_META_LIMITS.alias}文字を超えていたため取り込みませんでした（${value.length}文字）。`);
  }
  if(memos&&Object.hasOwn(memos,name)){
   const value=memos[name];
   if(isValidAssetMetaValue(value,'memo'))entry.memo=value;
   else if(typeof value==='string'&&value.length>ASSET_META_LIMITS.memo)warnings.push(`素材「${name}」のメモが上限${ASSET_META_LIMITS.memo}文字を超えていたため取り込みませんでした（${value.length}文字）。`);
  }
  if(entry.alias!==undefined||entry.memo!==undefined)entries.push(entry);
 }
 return {entries,warnings};
}
const quotaLike=(error:unknown)=>{
 const e=error as {name?:unknown;code?:unknown;message?:unknown}|null;
 return e?.name==='QuotaExceededError'||e?.name==='NS_ERROR_DOM_QUOTA_REACHED'||e?.code===22||e?.code===1014||/quota/i.test(String(e?.message??''));
};
export async function saveProject(id:string,includeLogs=false,meta?:{aliases:boolean;memos:boolean},options?:{includeTakeDraft?:boolean}){
 const includeTakeDraft=options?.includeTakeDraft===true;
 const {work,stored,audio,sessions}=await db.transaction('r',db.cartridges,db.assets,db.audio,db.sessions,async()=>({
  work:await db.cartridges.get(id),stored:await db.assets.where('cartridgeId').equals(id).toArray(),
  audio:await db.audio.where('owner').equals(id).filter(a=>projectRecord(a.key)).toArray(),
  sessions:await db.sessions.where('cartridgeId').equals(id).toArray()
 }));
 if(!work||stored.length!==work.assetCount)throw Error('作品素材が不足しています');
 // Without the chats, the memories of the reader stay here, and so do the sounds that only they have.
 const logs=includeLogs?sessions:[],own=includeLogs?new Set<string>():ownVoices(work.card,work.sceneManifest,stored.map(a=>a.name),sessions);
 const assets=stored.filter(a=>!own.has(a.name));
 // Local reading drafts are excluded from .byobu by default unless explicitly opted in.
 const cleanWork={...work,assetCount:assets.length,card:includeTakeDraft?sanitizeTakeDraftsInCard(work.card):stripTakeDraftsFromCard(work.card)};
 const {id:_,workFileInstance:_instance,...source}=cleanWork;
 checkWorks([cleanWork],assets,logs,[],false);
 if(assets.length>limits.assets||logs.length>LOG_LIMIT)throw Error('制作ファイルの件数が上限を超えています。');
 if(encodedSize(cleanWork.card)>limits.cardBytes)throw Error('作品カードが制作ファイルの上限を超えています。');
 if(assets.some(a=>!a.blob.size))throw Error('空の素材は保存できません。');
 await verifyProduction(audio,cleanWork.card.data.extensions?.byobu?.lines?.length??0);
 const annotations=collectAssetMeta(id,assets.map(a=>a.name),{aliases:meta?.aliases ?? true,memos:meta?.memos ?? false});
 const project:Project={format:'byobu-project',version:1,work:source,assets:assets.map(a=>({name:a.name,mime:a.mime,size:a.blob.size})),audio:audio.map(a=>({key:a.key,size:a.data.byteLength})),logs:logs.map(({id,cartridgeId,...log})=>log),...(includeTakeDraft?{includeTakeDraft:true}:{})};
 if(annotations.length){
  const aliasMap=new Map<string,string>(),memoMap=new Map<string,string>();
  for(const entry of annotations){
   if(entry.alias!==undefined)aliasMap.set(entry.name,entry.alias);
   if(entry.memo!==undefined)memoMap.set(entry.name,entry.memo);
  }
  const projectMeta:ProjectMeta={};
  if(aliasMap.size)projectMeta.aliases=Object.fromEntries(aliasMap);
  if(memoMap.size)projectMeta.memos=Object.fromEntries(memoMap);
  project.meta=projectMeta;
 }
 const zip=archive();let total=0,count=0;
 function add(path:string,data:Uint8Array){
  if(++count>limits.entries||data.length>limits.singleEntryBytes||(total+=data.length)>limits.fileBytes)throw Error('制作ファイルの容量または件数の上限を超えています。');
  zip.add(path,data);
 }
 add('project.json',strToU8(JSON.stringify(project)));
 for(const [i,a] of assets.entries())add(`assets/${i}`,new Uint8Array(await a.blob.arrayBuffer()));
 audio.forEach((row,i)=>add(`production/${i}`,new Uint8Array(row.data)));
 const blob=zip.finish();if(blob.size>limits.fileBytes)throw Error('512MBを超えています。');return blob;
}
export async function openProject(file:File){
 if(file.size>limits.fileBytes)throw Error('512MBを超えています。');
 const names=new Set<string>();let size=0;
 let files:Record<string,Uint8Array>;
 try{
  files=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>{
   if(!/^(project\.json|(?:assets|production)\/\d+)$/.test(f.name)||names.has(f.name)||names.size>=limits.entries||f.originalSize>limits.singleEntryBytes||(size+=f.originalSize)>limits.fileBytes)throw Error('制作ZIPの構成または容量が不正です');
   names.add(f.name);return true;
  }});
 }catch(e){
  const message=e instanceof Error?e.message:'';
  if(/[\u3000-\u30ff\u4e00-\u9fff]/.test(message))throw e;
  throw Error('制作ファイルを読み取れませんでした。');
 }
 if(Object.values(files).some(data=>data.length>limits.singleEntryBytes)||Object.values(files).reduce((n,data)=>n+data.length,0)>limits.fileBytes)throw Error('制作ファイルの展開上限を超えています。');
 if(!files['project.json'])throw Error('制作ファイルではありません。');
 let p:Project;
 try{p=JSON.parse(strFromU8(files['project.json']));}catch{throw Error('制作ファイルを読み取れませんでした。');}
 if(!p||typeof p!=='object'||Array.isArray(p)||p.format!=='byobu-project'||p.version!==1||!p.work?.card?.data||typeof p.work.name!=='string'||typeof p.work.fileName!=='string'||!Number.isFinite(p.work.importedAt)||!Array.isArray(p.audio)||!Array.isArray(p.logs)||!Array.isArray(p.assets)||p.assets.length!==p.work.assetCount||names.size!==1+p.assets.length+p.audio.length||(p.includeTakeDraft!==undefined&&typeof p.includeTakeDraft!=='boolean'))throw Error('未対応または不完全な制作ファイルです。');
 if(p.assets.length>limits.assets||p.logs.length>LOG_LIMIT)throw Error('制作ファイルの件数が上限を超えています。');
 if(encodedSize(p.work.card)>limits.cardBytes)throw Error('作品カードが制作ファイルの上限を超えています。');
 const id=uuid();const bytes=(name:string,len:number)=>{const b=files[name];if(!b||b.length!==len)throw Error('制作ファイルのデータが不足しています。');return new Uint8Array(b).buffer};
 if(p.assets.some(a=>!a||typeof a.name!=='string'||typeof a.mime!=='string'||!Number.isSafeInteger(a.size)||a.size<=0)||p.audio.some(a=>!a||typeof a.key!=='string'||!Number.isSafeInteger(a.size)||a.size<0))throw Error('制作素材または音声の形式が不正です。');
 const assets=p.assets.map((a,i)=>({cartridgeId:id,name:a.name,mime:a.mime,blob:new Blob([bytes(`assets/${i}`,a.size)],{type:a.mime})}));
 const audio=p.audio.map((a,i)=>({owner:id,key:a.key,data:bytes(`production/${i}`,a.size)}));
 const checkedCard=p.includeTakeDraft!==true?stripTakeDraftsFromCard(p.work.card):p.work.card;
 await verifyProduction(audio,checkedCard.data.extensions?.byobu?.lines?.length??0);
 const sessions=p.logs.map(l=>({...l,cartridgeId:id,id:uuid()}));
 const now=Date.now();
 checkWorks([{...p.work,card:checkedCard,id,importedAt:now}],assets,sessions,[],false);
 const cleanCard=p.includeTakeDraft!==true?checkedCard:sanitizeTakeDraftsInCard(checkedCard);
 const metaImport=projectMetaEntries(p.meta,p.assets.map(a=>a.name));
 const annotations=metaImport.entries;
 let applied=false;
 try{
  if(annotations.length)applied=applyAssetMeta(id,annotations,{aliases:true,memos:true})>0;
  await db.transaction('rw',db.cartridges,db.assets,db.audio,db.sessions,async()=>{
   const names=(await db.cartridges.toArray()).map(c=>c.name);
   await db.cartridges.add({...p.work,card:cleanCard,id,workFileInstance:uuid(),importedAt:now,name:uniqueWorkName(p.work.name,names,'制作コピー')});
   await db.assets.bulkAdd(assets);await db.audio.bulkAdd(audio);await db.sessions.bulkAdd(sessions);
  });
 }catch(error){
  if(applied){try{clearAssetMeta(id);}catch{/* The original failure is reported below. */}}
  const message=error instanceof Error?error.message:'';
  if(quotaLike(error)&&!message.includes('素材の表示名'))throw Error('制作ファイルを復元できませんでした。端末の保存容量が不足しています（QuotaExceededError）。',{cause:error});
  throw error;
 }
 const baseWarning='別作品として復元しました。追加の編集を残すには端末保存をONにしてください。';
 const warning=metaImport.warnings.length
  ? `${baseWarning} 注記のうち上限超過のため取り込まなかった項目があります：${metaImport.warnings.join(' ／ ')}`
  : baseWarning;
 return {id,warning};
}
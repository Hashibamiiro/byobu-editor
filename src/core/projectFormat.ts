import {validSounds} from './sound.ts';
import {lineBackdropAssets} from './backdrop.ts';
import {THEME_ORDER} from './themes.ts';
import {nativeVars} from './native.ts';
import {scriptEditIssue} from './scriptEdit.ts';
import {afterCastIssue} from './castCue.ts';
import {castAnimSpecIssue,replaceAnimSpecIssue} from './castAnim.ts';
import {takeDraftIssue} from './takeDraft.ts';
import {WARDROBE_KEYS} from './appearance.ts';
import {assetFallbacks} from '../adapters/fuf/assets.ts';
import type { UiPrefs } from '../types/fuf.ts';
const VARIANT_SUFFIXES = ['_01','_02','_03','_04','_05','_06'] as const;
const NAME_MODES = ['auto','horizontal','vertical','off'] as const;
const plain = (x:unknown):x is Record<string,unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export function normalizePrefs(raw:unknown, defaults:UiPrefs):UiPrefs{
 const src = plain(raw) ? raw : {};
 const crop: [string,number][] = [];
 if(plain(src.cropX)) for(const [key,value] of Object.entries(src.cropX)){
  if(typeof value === 'number' && Number.isFinite(value)) crop.push([key,value]);
 }
 const theme = src.theme==='Tankin' && src.themeVersion!==2 ? 'Byobu'
  : src.theme==='淡金（ライト）' ? 'Tankin'
  : typeof src.theme === 'string' && (THEME_ORDER as string[]).includes(src.theme)
  ? src.theme as UiPrefs['theme'] : defaults.theme;
 const nameMode = NAME_MODES.includes(src.nameMode as typeof NAME_MODES[number])
  ? src.nameMode as UiPrefs['nameMode'] : defaults.nameMode;
 const prefs: UiPrefs = {
  theme, ...(theme === 'Tankin' ? {themeVersion:2 as const} : {}),
  bundleActTabs: typeof src.bundleActTabs === 'boolean' ? src.bundleActTabs : defaults.bundleActTabs,
  cropX: Object.fromEntries(crop),
  ttsEndpoint: typeof src.ttsEndpoint === 'string' ? src.ttsEndpoint : defaults.ttsEndpoint,
  ttsModel: typeof src.ttsModel === 'string' ? src.ttsModel : defaults.ttsModel,
 };
 if(nameMode !== undefined) prefs.nameMode = nameMode;
 return prefs;
}
export function projectRecord(key:string){return /^(take|note|choice):/.test(key)}
export function verifyLinks(rows:{key:string;data:ArrayBuffer}[],lines:number){
 const ids=new Map<string,number>();const keys=new Set<string>();
 for(const {key,data} of rows){
  if(!projectRecord(key)||keys.has(key))throw Error('制作レコードが重複または不正です');keys.add(key);
  if(!key.startsWith('take:'))continue;
  let t;try{t=JSON.parse(key.slice(5))}catch{throw Error('テイク情報を読み取れません')}
  if(!t||t.seconds<=0||(t.seed!==undefined&&(!Number.isSafeInteger(t.seed)||t.seed<0)))throw Error('テイク情報が不正です');
  if(typeof t.id!=='string'||!t.id||ids.has(t.id)||!Number.isInteger(t.line)||t.line<0||t.line>=lines||typeof t.voice!=='string'||typeof t.text!=='string'||!Number.isFinite(t.seconds)||!data.byteLength)throw Error('テイク情報が不正です');
  ids.set(t.id,t.line);
 }
 for(const {key,data} of rows){
  if(key.startsWith('choice:')&&!/^choice:(0|[1-9]\d*)$/.test(key))throw Error('採用行番号が不正です');
  if(key.startsWith('choice:')&&ids.get(new TextDecoder().decode(data))!==Number(key.slice(7)))throw Error('採用テイクが見つかりません');
  if(key.startsWith('note:')&&!ids.has(key.slice(5)))throw Error('メモの対象が見つかりません');
 }
}
type AudioRow={key:string;data:ArrayBuffer};
export async function verifyProduction(rows:AudioRow[],lines:number){
 verifyLinks(rows,lines);
 const choices=new Set(rows.filter(r=>r.key.startsWith('choice:')).map(r=>new TextDecoder().decode(r.data)));
 if(!choices.size)return;
 const decoder=new OfflineAudioContext(1,1,48000);
 for(const {key,data} of rows){
  if(!key.startsWith('take:'))continue;
  const take=JSON.parse(key.slice(5));
  if(!choices.has(take.id))continue;
  try{if(!(await decoder.decodeAudioData(data.slice(0))).length)throw Error()}
  catch{throw Error(`${take.line+1}行目の採用テイクを再生できません。`)}
 }
}
const text=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0;
const obj=(x:unknown)=>!!x&&typeof x==='object'&&!Array.isArray(x);
function walkRefStrings(value:unknown,visit:(name:string)=>void,depth=0){
 if(depth>12)return;
 if(typeof value==='string'){if(value.trim())visit(value);return;}
 if(Array.isArray(value)){for(const v of value)walkRefStrings(v,visit,depth+1);return;}
 if(obj(value))for(const v of Object.values(value as Record<string,unknown>))walkRefStrings(v,visit,depth+1);
}
function checkScenes(manifest:any){
 if(manifest===undefined)return;
 const invalid=()=>Error('場面情報の形式が不正です。');
 if(manifest?.version!==1||!Array.isArray(manifest.scenes))throw invalid();
 const ids=new Set<string>();
 for(const scene of manifest.scenes){
  if(!text(scene?.id)||ids.has(scene.id)||!text(scene.charId)||typeof scene.label!=='string'||!Array.isArray(scene.stages)||!scene.stages.length)throw invalid();
  ids.add(scene.id);
  const indices=new Set<number>();
  for(const s of scene.stages){
   if(!Number.isSafeInteger(s?.index)||s.index<0||indices.has(s.index)||!text(s.image)||typeof s.label!=='string'||typeof s.text!=='string'||
      [s.outfit,s.audio,s.ttsText].some(v=>v!==undefined&&typeof v!=='string')||
      (s.autoNext!==undefined&&typeof s.autoNext!=='boolean')||
      (s.autoNextDelayMs!==undefined&&!Number.isFinite(s.autoNextDelayMs)))throw invalid();
   indices.add(s.index);
  }
 }
}
export function checkWorks(works:any[],assets:any[],logs:any[],prefs:any[],full:boolean){
 const counts=new Map<string,number>(), seen=new Set<string>(), mimes=new Map<string,string>();
 for(const c of works){
  if(!c||!text(c.id)||counts.has(c.id)||!text(c.name)||!text(c.fileName)||!Number.isFinite(c.importedAt)||!Number.isSafeInteger(c.assetCount)||c.assetCount<0||!obj(c.card?.data)||typeof c.card.data.name!=='string')throw Error('作品情報が不足または重複しています。');
  const s=c.card.data.extensions?.byobu;
  if(s&&(!Array.isArray(s.lines)||!obj(s.cast)||s.lines.some((l:any)=>!l||typeof l.text!=='string'||!Object.hasOwn(s.cast,l.speaker))))throw Error('台本と配役が一致しません。');
  const editIssue=scriptEditIssue(s);
  if(editIssue)throw Error(editIssue);
  if(s&&Array.isArray(s.lines)){
   for(const [i,line] of s.lines.entries()){
    if(!plain(line))continue;
    const draftIssue=takeDraftIssue(line,`${i+1}行目の`);
    if(draftIssue)throw Error(draftIssue);
    const enterAnimIssue=castAnimSpecIssue(line.enterAnim,'登場',`${i+1}行目の`);
    if(enterAnimIssue)throw Error(enterAnimIssue);
    const exitAnimIssue=castAnimSpecIssue(line.exitAnim,'退場',`${i+1}行目の`);
    if(exitAnimIssue)throw Error(exitAnimIssue);
    const replaceAnimIssue=replaceAnimSpecIssue(line.replaceAnim,`${i+1}行目の`);
    if(replaceAnimIssue)throw Error(replaceAnimIssue);
    if(line.afterCast===undefined)continue;
    const afterIssue=afterCastIssue(s.cast,line.afterCast,`${i+1}行目の`);
    if(afterIssue)throw Error(afterIssue);
   }
  }
  checkScenes(c.sceneManifest);
  counts.set(c.id,0);
 }
 for(const [i,a] of assets.entries()){
  const key=JSON.stringify([a?.cartridgeId,a?.name]);
  if(!a||!counts.has(a.cartridgeId)||!text(a.name)||!text(a.mime)||seen.has(key)||(full&&a.path!==`assets/${i}`))throw Error('素材名・作品・格納先が不正または重複しています。');
  seen.add(key);mimes.set(key,a.mime);counts.set(a.cartridgeId,counts.get(a.cartridgeId)!+1);
 }
 for(const c of works)if(counts.get(c.id)!==c.assetCount)throw Error(`「${c.name}」の素材数が一致しません（登録 ${c.assetCount}／確認 ${counts.get(c.id)}）。`);
 for(const c of works){
  const script=c.card.data.extensions?.byobu;
  let allowFallback=true;
  try{allowFallback=!nativeVars(script);}catch{allowFallback=true;}
  const mimeOf=(name:string)=>mimes.get(JSON.stringify([c.id,name]));
  const kindOf=(mime:string|undefined,kind:'image'|'audio')=>!!mime&&mime.startsWith(`${kind}/`);
  const baseState=(name:string,kind:'image'|'audio'):'none'|'ok'|'bad'=>{
   const found=[name,...VARIANT_SUFFIXES.map(suffix=>name+suffix)].map(mimeOf).filter((mime):mime is string=>mime!==undefined);
   if(!found.length)return 'none';
   return found.every(mime=>kindOf(mime,kind))?'ok':'bad';
  };
  const refState=(name:string,kind:'image'|'audio'):'ok'|'missing'|'mismatch'=>{
   const direct=baseState(name,kind);
   if(direct!=='none')return direct==='ok'?'ok':'mismatch';
   if(allowFallback){
    for(const fallback of assetFallbacks(name)){
     const state=baseState(fallback,kind);
     if(state!=='none')return state==='ok'?'ok':'mismatch';
    }
   }
   return 'missing';
  };
  const imageRef=(name:unknown,label:string)=>{
   if(!text(name))throw Error(`「${c.name}」の${label}が素材一覧にありません。`);
   const state=refState(name,'image');
   if(state==='missing')throw Error(`「${c.name}」の${label}が素材一覧にありません。`);
   if(state==='mismatch')throw Error(`「${c.name}」の${label}が画像素材ではありません。`);
  };
  const audioRef=(name:unknown,label?:string)=>{
   const state=text(name)?refState(name,'audio'):'missing';
   if(state==='ok')return true;
   if(label){
    if(state==='missing')throw Error(`「${c.name}」の${label}が素材一覧にありません。`);
    throw Error(`「${c.name}」の${label}が音声素材ではありません。`);
   }
   return false;
  };
  if(c.sceneManifest){
   for(const scene of c.sceneManifest.scenes){
    for(const s of scene.stages){
     imageRef(s.image,'場面画像');
     if(typeof s.audio==='string'&&s.audio.trim())audioRef(s.audio,'場面音声');
    }
   }
  }
  if(!script)continue;
  const audio=(name:unknown)=>audioRef(name);
  if(script.sounds!==undefined&&(!validSounds(script.sounds,script.lines.length)||script.sounds.some((t:{asset:string})=>!audio(t.asset))))throw Error('音響の指定または参照先が不正です。');
  if(typeof script.background==='string'&&script.background.trim())imageRef(script.background,'背景');
  if(obj(script.cast)){
   for(const [id,actor] of Object.entries(script.cast)){
    if(!obj(actor))continue;
    for(const field of ['expressions','sprites',...WARDROBE_KEYS,'image']){
     walkRefStrings((actor as any)[field],name=>imageRef(name,`配役（${id}）の画像`));
    }
   }
  }
  for(const line of script.lines){
   if(line.art!==undefined)imageRef(line.art?.asset,'CG');
   if(line.image)imageRef(line.image,'CG');
   for(const name of lineBackdropAssets(line))imageRef(name,'背景');
  }
  const book=script.book;
  if(book!==undefined&&(!obj(book)||!obj(book.base)||!obj(book.scenes)||!obj(book.lines)||[book.lines,book.scenes].some(group=>Object.entries(group).some(([i,v])=>!/^([1-9]\d*|0)$/.test(i)||+i>=script.lines.length||!obj(v)))||(book.presets!==undefined&&(!Array.isArray(book.presets)||book.presets.some((p:any)=>!text(p?.name)||!obj(p?.value))))))throw Error('演出データが不正です。');
  for(const l of script.lines){
   if(l.audioParts!==undefined&&(!Array.isArray(l.audioParts)||l.audioParts.some((name:any)=>!audio(name))))throw Error(`「${c.name}」の同梱音声が素材一覧にありません。`);
   if(l.detachedAudioParts!==undefined&&(!Array.isArray(l.detachedAudioParts)||l.detachedAudioParts.some((name:any)=>!audio(name))))throw Error(`「${c.name}」の同梱音声（切り離し分）が素材一覧にありません。`);
  }
 }
 const ids=new Set(),keys=new Set();
 for(const l of logs){if(!l||!text(l.id)||ids.has(l.id)||!counts.has(l.cartridgeId)||typeof l.title!=='string'||!Number.isFinite(l.updatedAt)||!Array.isArray(l.messages)||!l.messages.every((m:any)=>obj(m)&&typeof m.data==='string')||!obj(l.scriptstate))throw Error('ログ情報が不正です。');ids.add(l.id)}
 for(const p of prefs){if(!p||!text(p.key)||keys.has(p.key)||!Object.hasOwn(p,'value'))throw Error('設定情報が不正です。');keys.add(p.key)}
}
// Isolated browser checks for .byobu annotation transfer (localhost:4183 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {saveProject,openProject} from '/src/core/project.ts';
import {assetMeta,saveAssetMeta} from '/src/core/assetMeta.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync,unzipSync,strToU8,strFromU8} from '/node_modules/fflate/esm/browser.js';

const PREFIX='byobu:asset-meta:v1:';
const DEC=new TextDecoder();

async function clearAll(){
  useViewerStore.setState({overlayMode:'',activeCartridge:null,activeSession:null,sessions:[],error:null,notice:null});
  await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())));
  try{localStorage.clear();}catch{}
}
async function projectJson(blob){
  const files=unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return {files,text:DEC.decode(files['project.json']),json:JSON.parse(strFromU8(files['project.json']))};
}
const metaKeys=id=>Object.keys(localStorage).filter(k=>k.startsWith(PREFIX+JSON.stringify(id)+':'));
const allMeta=()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(PREFIX)).sort().map(k=>[k,localStorage.getItem(k)]));

export async function exercise(fixtureUrl){
  if(location.origin!=='http://localhost:4183')throw Error('Use isolated meta280 origin http://localhost:4183');
  const initial=await Promise.all(db.tables.map(t=>t.count()));
  if(initial.some(Boolean))throw Error('meta280 requires an empty isolated DB');
  const failed=[];
  const ok=(name,cond,detail='')=>{if(!cond)failed.push(name+(detail?`: ${detail}`:''));};
  const reject=async(name,fn,re)=>{try{await fn();failed.push(name+': accepted');}catch(e){const msg=String(e?.message??e);if(re&&!re.test(msg))failed.push(name+`: ${msg}`);}};
  const pageErrors=[];
  const onError=e=>pageErrors.push(String(e.message??e.error??e));
  window.addEventListener('error',onError);
  try{
    // 1. Real fixture: default transfer keeps alias, excludes memo, fresh owner only.
    const response=await fetch(fixtureUrl);
    if(!response.ok)throw Error('fixture fetch failed: '+response.status);
    const fixtureBytes=new Uint8Array(await response.arrayBuffer());
    const {id:fixtureId}=await parseAndStoreCharx(new File([fixtureBytes],'bell-277c-qa.charx'));
    const fixtureAssets=await db.assets.where('cartridgeId').equals(fixtureId).toArray();
    ok('fixture imported',fixtureAssets.length>1,String(fixtureAssets.length));
    const [assetA,assetB]=fixtureAssets.map(a=>a.name);
    saveAssetMeta(fixtureId,assetA,{alias:'表示名A-280',memo:'SECRET_MEMO_A_280'});
    saveAssetMeta(fixtureId,assetB,{alias:'',memo:'SECRET_MEMO_B_280'});
    saveAssetMeta(fixtureId,'orphan-280',{alias:'孤児表示名-280',memo:'SECRET_ORPHAN_280'});
    saveAssetMeta('other-work',assetA,{alias:'別作品表示名-280',memo:'SECRET_OTHER_280'});

    const defaultBlob=await saveProject(fixtureId);
    const defaultInfo=await projectJson(defaultBlob);
    ok('default includes alias map',defaultInfo.json.meta?.aliases?.[assetA]==='表示名A-280',defaultInfo.text.slice(0,300));
    ok('default omits memo map',!Object.hasOwn(defaultInfo.json.meta??{},'memos'));
    ok('default project bytes contain no memo/orphan/other tokens',
      !defaultInfo.text.includes('SECRET_MEMO_A_280')&&!defaultInfo.text.includes('SECRET_MEMO_B_280')&&
      !defaultInfo.text.includes('SECRET_ORPHAN_280')&&!defaultInfo.text.includes('SECRET_OTHER_280')&&
      !defaultInfo.text.includes('別作品表示名-280')&&!defaultInfo.text.includes('孤児表示名-280'));
    const defaultOpened=await openProject(new File([defaultBlob],'default.byobu'));
    ok('fresh owner differs',defaultOpened.id!==fixtureId);
    ok('default roundtrip alias imported',assetMeta(defaultOpened.id,assetA).alias==='表示名A-280'&&assetMeta(defaultOpened.id,assetA).memo==='');
    ok('default roundtrip ignores memo-only asset',assetMeta(defaultOpened.id,assetB).alias===''&&assetMeta(defaultOpened.id,assetB).memo==='');
    ok('old owner annotations preserved',assetMeta(fixtureId,assetA).alias==='表示名A-280'&&assetMeta(fixtureId,assetA).memo==='SECRET_MEMO_A_280'&&assetMeta(fixtureId,'orphan-280').alias==='孤児表示名-280');
    ok('other work annotations preserved',assetMeta('other-work',assetA).alias==='別作品表示名-280'&&assetMeta('other-work',assetA).memo==='SECRET_OTHER_280');
    const freshValues=metaKeys(defaultOpened.id).map(k=>localStorage.getItem(k)).join('\n');
    ok('fresh owner stores no secret memo tokens',!freshValues.includes('SECRET_')&&!freshValues.includes('別作品'));
    ok('fresh owner has one imported annotation',metaKeys(defaultOpened.id).length===1,metaKeys(defaultOpened.id).join(','));
    ok('opened work assets match',await db.assets.where('cartridgeId').equals(defaultOpened.id).count()===fixtureAssets.length);

    // 2. Small fast work for option, privacy, tamper and quota cases.
    await clearAll();
    const smallId='small-280';
    await db.cartridges.add({
      id:smallId,name:'Small',fileName:'small.charx',importedAt:1,assetCount:3,
      card:{data:{name:'Small'}},
    });
    for(const name of ['alpha','beta','gamma']){
      await db.assets.add({cartridgeId:smallId,name,mime:'image/png',blob:new Blob([Uint8Array.of(1,2,3)],{type:'image/png'})});
    }
    saveAssetMeta(smallId,'alpha',{alias:'ALPHA_ALIAS_280',memo:'ALPHA_MEMO_280'});
    saveAssetMeta(smallId,'beta',{alias:'BETA_ALIAS_280',memo:'BETA_MEMO_280'});
    saveAssetMeta(smallId,'gamma',{alias:'GAMMA_ALIAS_280',memo:''});
    saveAssetMeta(smallId,'ghost-280',{alias:'GHOST_ALIAS_280',memo:'GHOST_MEMO_280'});
    saveAssetMeta('other-small','alpha',{alias:'OTHER_ALIAS_280',memo:'OTHER_MEMO_280'});

    // Old call shape: includeLogs boolean only, defaults aliases on / memos off.
    const legacyCall=await projectJson(await saveProject(smallId,true));
    ok('legacy call keeps alias default and memo off',
      legacyCall.json.meta?.aliases?.alpha==='ALPHA_ALIAS_280'&&
      legacyCall.json.meta?.aliases?.beta==='BETA_ALIAS_280'&&
      legacyCall.json.meta?.aliases?.gamma==='GAMMA_ALIAS_280'&&
      !Object.hasOwn(legacyCall.json.meta??{},'memos'));
    ok('legacy call excludes ghost and other work',
      !legacyCall.text.includes('GHOST_ALIAS_280')&&!legacyCall.text.includes('OTHER_ALIAS_280'));

    // Both off: no meta field, no annotations imported, old projects accepted.
    const noneBlob=await saveProject(smallId,false,{aliases:false,memos:false});
    const noneInfo=await projectJson(noneBlob);
    ok('both off omits meta',noneInfo.json.meta===undefined);
    ok('both off leaks no annotations',
      !noneInfo.text.includes('ALPHA_ALIAS_280')&&!noneInfo.text.includes('ALPHA_MEMO_280')&&
      !noneInfo.text.includes('BETA_ALIAS_280')&&!noneInfo.text.includes('BETA_MEMO_280'));
    const noneOpened=await openProject(new File([noneBlob],'none.byobu'));
    ok('both off imports no annotations',metaKeys(noneOpened.id).length===0);
    ok('old owner kept after no-meta restore',assetMeta(smallId,'alpha').alias==='ALPHA_ALIAS_280'&&assetMeta(smallId,'alpha').memo==='ALPHA_MEMO_280');
    ok('other work kept after restores',assetMeta('other-small','alpha').alias==='OTHER_ALIAS_280');

    // Memos only: alias text is never written into the project or fresh owner.
    const memoBlob=await saveProject(smallId,false,{aliases:false,memos:true});
    const memoInfo=await projectJson(memoBlob);
    ok('memos only includes memo map',memoInfo.json.meta?.memos?.alpha==='ALPHA_MEMO_280'&&memoInfo.json.meta?.memos?.beta==='BETA_MEMO_280');
    ok('memos only omits alias map',!Object.hasOwn(memoInfo.json.meta??{},'aliases'));
    ok('memos only leaks no aliases or ghost',!memoInfo.text.includes('ALPHA_ALIAS_280')&&!memoInfo.text.includes('GAMMA_ALIAS_280')&&!memoInfo.text.includes('GHOST_MEMO_280'));
    const memoOpened=await openProject(new File([memoBlob],'memo.byobu'));
    ok('memos only imports memo under fresh owner',
      assetMeta(memoOpened.id,'alpha').alias===''&&assetMeta(memoOpened.id,'alpha').memo==='ALPHA_MEMO_280'&&
      assetMeta(memoOpened.id,'beta').memo==='BETA_MEMO_280'&&assetMeta(memoOpened.id,'gamma').memo==='');
    ok('memos only imports no alias',metaKeys(memoOpened.id).every(k=>!localStorage.getItem(k).includes('ALIAS')));

    // Both on: full bounded roundtrip.
    const bothBlob=await saveProject(smallId,false,{aliases:true,memos:true});
    const bothInfo=await projectJson(bothBlob);
    ok('both on includes both maps',
      bothInfo.json.meta?.aliases?.alpha==='ALPHA_ALIAS_280'&&bothInfo.json.meta?.memos?.alpha==='ALPHA_MEMO_280'&&
      bothInfo.json.meta?.aliases?.gamma==='GAMMA_ALIAS_280'&&!Object.hasOwn(bothInfo.json.meta?.memos??{},'gamma'));
    const bothOpened=await openProject(new File([bothBlob],'both.byobu'));
    ok('both on roundtrip full annotation',
      assetMeta(bothOpened.id,'alpha').alias==='ALPHA_ALIAS_280'&&assetMeta(bothOpened.id,'alpha').memo==='ALPHA_MEMO_280'&&
      assetMeta(bothOpened.id,'beta').alias==='BETA_ALIAS_280'&&assetMeta(bothOpened.id,'beta').memo==='BETA_MEMO_280'&&
      assetMeta(bothOpened.id,'gamma').alias==='GAMMA_ALIAS_280'&&assetMeta(bothOpened.id,'gamma').memo==='');

    // Old project without meta remains readable (strip meta from a valid archive).
    const oldJson=structuredClone(bothInfo.json);delete oldJson.meta;
    const stripped={...bothInfo.files,'project.json':strToU8(JSON.stringify(oldJson))};
    const oldOpened=await openProject(new File([zipSync(stripped)],'old.byobu'));
    ok('old project without meta opens with no annotations',metaKeys(oldOpened.id).length===0&&!!(await db.cartridges.get(oldOpened.id)));

    // Tampered/unbound/oversized annotations: only valid bound entries reach fresh owner.
    const tamperedJson={
      ...bothInfo.json,
      meta:{
        aliases:{
          alpha:'VALID_ALIAS_280','ghost-280':'GHOST_ALIAS_280',beta:123,
          gamma:'G'.repeat(201),['__proto__']:'PROTO_ALIAS_280',
        },
        memos:{
          alpha:'VALID_MEMO_280','ghost-280':'GHOST_MEMO_280',beta:['bad'],
          gamma:'M'.repeat(4001),['__proto__']:'PROTO_MEMO_280',
        },
      },
    };
    const tamperedZip={...bothInfo.files,'project.json':strToU8(JSON.stringify(tamperedJson))};
    const tamperedOpened=await openProject(new File([zipSync(tamperedZip)],'tampered.byobu'));
    ok('valid bound annotation imported',
      assetMeta(tamperedOpened.id,'alpha').alias==='VALID_ALIAS_280'&&assetMeta(tamperedOpened.id,'alpha').memo==='VALID_MEMO_280');
    ok('invalid unbound oversized annotations dropped',
      assetMeta(tamperedOpened.id,'ghost-280').alias===''&&assetMeta(tamperedOpened.id,'beta').alias===''&&
      assetMeta(tamperedOpened.id,'beta').memo===''&&assetMeta(tamperedOpened.id,'gamma').alias===''&&
      assetMeta(tamperedOpened.id,'gamma').memo===''&&assetMeta(tamperedOpened.id,'__proto__').alias==='');
    ok('only valid fresh annotations stored',metaKeys(tamperedOpened.id).length===1&&metaKeys(tamperedOpened.id)[0].endsWith(':alpha'));
    ok('no prototype pollution',
      ({}).alias===undefined&&({}).memo===undefined&&!Object.keys(Object.prototype).some(k=>k.includes('280')));
    ok('tampered restore keeps old owner',assetMeta(smallId,'alpha').alias==='ALPHA_ALIAS_280'&&assetMeta(smallId,'alpha').memo==='ALPHA_MEMO_280');

    const badMetaJson={...bothInfo.json,meta:{aliases:'not-a-map',memos:['bad']}};
    const badMetaZip={...bothInfo.files,'project.json':strToU8(JSON.stringify(badMetaJson))};
    const badMetaOpened=await openProject(new File([zipSync(badMetaZip)],'badmeta.byobu'));
    ok('malformed meta ignored safely',metaKeys(badMetaOpened.id).length===0);

    // Quota during annotation write: reported honestly, rolled back, DB unchanged.
    const countsBefore=String(await Promise.all([db.cartridges.count(),db.assets.count(),db.audio.count()]));
    const metaBefore=JSON.stringify(allMeta());
    let metaWrites=0;
    const origSet=Storage.prototype.setItem;
    Storage.prototype.setItem=function(key,value){
      if(typeof key==='string'&&key.startsWith(PREFIX)&&
         !key.startsWith(PREFIX+JSON.stringify(smallId)+':')&&
         !key.startsWith(PREFIX+JSON.stringify('other-small')+':')){
        metaWrites++;
        if(metaWrites===2)throw new DOMException('quota exceeded','QuotaExceededError');
      }
      return origSet.call(this,key,value);
    };
    try{
      await reject('quota error reported honestly',()=>openProject(new File([bothBlob],'quota.byobu')),/容量|QuotaExceededError/);
    }finally{Storage.prototype.setItem=origSet;}
    ok('quota attempt reached second metadata write',metaWrites===2,String(metaWrites));
    ok('quota failure leaves DB unchanged',String(await Promise.all([db.cartridges.count(),db.assets.count(),db.audio.count()]))===countsBefore);
    ok('quota failure rolls back new owner annotations',JSON.stringify(allMeta())===metaBefore);

    // Export read failure: surfaced rather than silently exporting without annotations.
    const origGet=Storage.prototype.getItem;
    Storage.prototype.getItem=function(key){
      if(typeof key==='string'&&key.startsWith(PREFIX+JSON.stringify(smallId)+':'))throw new DOMException('blocked','SecurityError');
      return origGet.call(this,key);
    };
    try{
      await reject('export read failure reported honestly',()=>saveProject(smallId),/読み取/);
    }finally{Storage.prototype.getItem=origGet;}
    ok('save failure leaves existing annotations intact',assetMeta(smallId,'alpha').alias==='ALPHA_ALIAS_280'&&assetMeta(smallId,'alpha').memo==='ALPHA_MEMO_280');
    ok('no page errors',pageErrors.length===0,pageErrors.join('; '));
  }catch(e){
    failed.push('unexpected: '+String(e?.message??e));
  }finally{
    window.removeEventListener('error',onError);
    await clearAll();
  }
  return {failed};
}

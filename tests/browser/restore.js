// Run manually in an empty disposable Vite origin only.
import {db} from '/src/db/database.ts';
import {importBackup,exportFullBackup,exportLightBackup} from '/src/core/backup.ts';
import {saveProject,openProject} from '/src/core/project.ts';
export async function exercise(){
 if(location.origin!=='http://localhost:4180'||(await Promise.all(db.tables.map(t=>t.count()))).some(Boolean))throw Error('Use empty isolated origin');
 const confirm=window.confirm, failed=[];
 const work={id:'a',name:'A',fileName:'a',assetCount:0,importedAt:1,card:{data:{name:'A',extensions:{byobu:{cast:{a:{}},lines:[{speaker:'a',text:'a'}]}}}}};
 const rejected=async(name,fn)=>{try{await fn();failed.push(name)}catch(e){if(String(e).includes('取り消し'))failed.push(name)}};
 try{
  window.confirm=()=>false;
  await db.cartridges.add(work);
  const light=JSON.parse(await (await exportLightBackup()).text());
  await db.cartridges.update('a',{name:'Changed'});
  await rejected('changed',()=>importBackup(new File([JSON.stringify(light)],'light.json')));
  light.cartridges[0].assetCount=1;light.assets.push({cartridgeId:'a',name:'pic',mime:'image/png'});
  await db.cartridges.put(light.cartridges[0]);
  await rejected('missing',()=>importBackup(new File([JSON.stringify(light)],'light.json')));
  await rejected('light export invalid',exportLightBackup);
  await db.cartridges.put(work);
  const data=new TextEncoder().encode('bad').buffer;
  await db.audio.bulkAdd(['choice:0','take:'+JSON.stringify({line:0,id:'bad',voice:'v',text:'a',seconds:1})].map(key=>({owner:'a',key,data})));
  await rejected('audio backup',exportFullBackup);await rejected('audio project',()=>saveProject('a'));
  const {zipSync,strToU8}=await import('fflate');
  const rows=await db.audio.toArray();
  const audio=rows.map(({owner,key})=>({owner,key,size:data.byteLength}));
  const {id,...source}=work;
  const corrupt=(path,metadata,folder)=>new File([zipSync({[path]:strToU8(JSON.stringify(metadata)),[folder+'/0']:new Uint8Array(data),[folder+'/1']:new Uint8Array(data)})],'bad.zip');
  const full=corrupt('manifest.json',{...light,kind:'full',version:2,cartridges:[work],assets:[],audio},'audio');
  const project=corrupt('project.json',{format:'byobu-project',version:1,work:source,assets:[],logs:[],audio},'production');
  for(const load of [()=>importBackup(full),()=>openProject(project)]){
   try{await load();failed.push('accepted invalid audio')}catch(e){if(!String(e).includes('採用テイクを再生'))failed.push(String(e))}
  }
  if(await db.cartridges.count()!==1||await db.audio.count()!==2)failed.push('modified before validation');
  await db.audio.clear();
  await openProject(await saveProject('a'));
  await db.cartridges.bulkAdd(Array.from({length:100},(_,i)=>({...work,id:String(i)})));
  window.confirm=()=>true;
  for(const save of [exportLightBackup,exportFullBackup])try{if((await importBackup(await save())).cartridges!==102)failed.push('count')}catch(e){failed.push(String(e))}
  return failed;
 }finally{window.confirm=confirm;await db.transaction('rw',db.tables,()=>Promise.all(db.tables.map(t=>t.clear())))}
}

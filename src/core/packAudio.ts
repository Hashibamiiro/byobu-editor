import Dexie from 'dexie';
import {photoKind,stripPhotoMetadata,verifyAudiencePhoto} from './audiencePhoto.ts';
import {assetMeta} from './assetMeta';
import {planCuts,segmentWav,wavPcm16Bytes,audioFormatSummary,sceneAudioNames} from './trimExport';
import {audioMimeFromBytes,audioExtForMime,videoContainerFromBytes} from './audioMime.ts';
import {archive} from './archive';
import {uuid,filename,ext as extension} from './stable';
import {strToU8} from 'fflate';
import {db} from '../db/database';
import {CHARX_LIMITS as limits} from './charxParser';
import {ttsClient as client} from './ttsClient';

import {assetResolver} from './assetResolver.ts';
import {confirmAssets} from './confirmAssets';
import {preparePublicVoice} from './publicVoice';
import {liveScenes} from './worldScene.ts';
import {sameBytes} from './sameBytes.ts';
import {declaredAssets,missingAliases,namesInUse} from './assetAliases.ts';
import {audienceContent,stripPrivateForAudience} from './audienceStrip.ts';
import {addExtras,extrasIn} from './audienceExtras.ts';
import {t} from '../i18n/runtime.ts';
import {scriptBackdropAssets} from './backdrop.ts';
import {WARDROBE_KEYS} from './appearance.ts';
import {imageMimeFromBytes} from './assetTrashModel.ts';
import {nativeVars} from './native.ts';
import {collectCastArchiveImageRefs,getCastArchiveRaw} from './castArchive.ts';
import {isPngBytes,stripAudiencePngMetadata,verifyAudiencePngDecodes} from './audiencePng.ts';
import {stalePlaybackLines} from './scriptPersist.ts';
import {source,optionalImages} from './packed';
import {EPISODES_KEY,episodeAssets,episodeWork,voiceLine,workEpisodes} from './episodes.ts';
import {ownVoices} from './ownVoices';
import {collectEngineAssetRefs,collectWorldAudioRefs,missingWorldImage} from './interactiveBoard';
import type {CartridgeRecord} from '../types/storage';

export async function packAudio(work:CartridgeRecord,progress:(s:string)=>void){
  const check=client.exportGuard(work.id);
  // As it was when the export was asked for: what is chosen below is taken from here.
  const origin={card:structuredClone(work.card),sceneManifest:work.sceneManifest};
  const known=assetResolver.known(work.id);
  const card=structuredClone(work.card), data=card.data,script=data.extensions?.byobu;
  if(script?.book)delete script.book.presets;
  if(!script)throw Error('台本がありません。');
  // `reading` is a local pronunciation draft that is stripped from the audience card.
  // Keep it locally so TTS generation still uses the same reading before removal.
  const readings=script.lines?.map((line:any)=>line.reading)??[];
  // Local reading drafts are never part of public audience exports. Lore, regex rules and profiles are taken
  // out here as well; those the author chooses in the dialog are put back by `addExtras`.
  for(const line of script.lines??[]){
    delete line.takeDraft;
    if(line.infoOnly===true)delete line.audioParts;
  }
  delete (script as any).regexRules;
  if(data.extensions){
    delete (data.extensions as any).byobuRegex;
    delete (data.extensions as any).byobuLore;
    delete (data.extensions as any).byobuTerms;
  }
  delete data.character_book;
  if(data.extensions?.risuai)delete data.extensions.risuai.customScripts;
  // Of these the audience gets what there is: a line without a voice is shown for as long as it takes to read.
  const episodes=workEpisodes(work.card),episodeReadings=new Map(episodes.flatMap(e=>e.script.lines.map((l,i)=>[`${e.id}:${i}`,l.reading] as const)));
  // Block unresolved pending text/speaker reviews before any dialog, prompt or partial output.
  const blockedLines=stalePlaybackLines(script,i=>!!client.chosen(i)||!!script.lines[i]?.audioParts?.length);
  if(blockedLines.length){
    const shown=blockedLines.slice(0,12).map(i=>t('{0}行目',[i+1])).join(t('、'));
    throw Error(t(blockedLines.length>12?'音声確認待ちの行が{0}件あります（{1} ほか）。台本から音声を確認してから書き出してください。':'音声確認待ちの行が{0}件あります（{1}）。台本から音声を確認してから書き出してください。',[blockedLines.length,shown]));
  }
  const prepared=preparePublicVoice(script.lines,message=>window.confirm(message));
  // Rebuild the audience card/data/extensions by allowlist after voice review data is
  // consumed. Covers card-level, camelCase and imported-snapshot copies and drops prompts/readings.
  stripPrivateForAudience(card);
  check();
  const takes=script.lines.map((l,i)=>l.infoOnly===true||prepared.discardVoice.has(i)?undefined:client.chosen(i));
  const choiceLines=script.lines.flatMap((l,i)=>l.infoOnly===true||prepared.discardVoice.has(i)?[]:[i]);
  const choiceSnapshot=choiceLines.map(i=>client.getPersistedChoiceId(i));
  // A legacy unsplit WAV can satisfy a line that would now generate several parts.
  const standardCounts=new Map<number,number>();
  for(const [i,l] of script.lines.entries()){
    if(l.infoOnly===true||takes[i]||source(false,l.audioParts)==='embedded')continue;
    try{
      const audio=await client.standardAudio(work.id,script.cast[l.speaker].voice,readings[i]||l.text,i);
      standardCounts.set(i,audio.length);
    }catch(e){
      const detail=e instanceof Error&&e.message.includes('未生成の音声があります')?e.message:'未生成の音声があります。一括事前生成してください。';
      throw Error(t('{0}行目：{1}',[i+1,t(detail)]));
    }
  }
  const zip=archive();let size=0;
  function add(path:string,bytes:Uint8Array){
    size+=bytes.length;
    if(size>limits.fileBytes||bytes.length>(path==='card.json'?limits.cardBytes:limits.singleEntryBytes))throw Error('書き出しサイズ上限を超えています。');
    zip.add(path,bytes);
  }
  const old=new Map(data.assets?.map(a=>[a.name,a]));data.assets=[];
  if(data.extensions?.risuai)delete data.extensions.risuai.additionalAssets;
  const names=new Set<string>();
  async function asset(name:string,ext:string,bytes:Uint8Array,type:string){
    if(names.has(name))throw Error('素材名が重複しています。');
    if(names.size>=limits.assets)throw Error('素材数が上限を超えます。');
    // Audience PNGs (ST avatar cards and every other PNG asset) must not carry
    // original card/private metadata, and must really decode. Pixels, alpha and
    // dimensions stay exact. Metadata stripping and decode verification are separate
    // fail-closed stages, each naming the offending asset before anything is written.
    let safe=bytes;
    const photo=photoKind(bytes);
    if(isPngBytes(bytes)||ext.toLowerCase()==='png'){
      try{safe=stripAudiencePngMetadata(bytes)}
      catch(e){throw Error(t('「{0}」のPNGからカード情報などのメタデータを除去できないため、書き出しを中止しました：{1}',[name,t(e instanceof Error?e.message:'PNGを読み取れませんでした。')]))}
      try{await verifyAudiencePngDecodes(safe)}
      catch(e){throw Error(t('「{0}」のPNGを正しくデコードできないため、書き出しを中止しました：{1}',[name,t(e instanceof Error?e.message:'PNGをデコードできませんでした。')]))}
    }
    // Also one that is only named so: it may be a good picture of another kind.
    else if(photo||/^(jpe?g|webp)$/i.test(ext)){
      try{safe=stripPhotoMetadata(bytes)}
      catch{throw Error(t('「{0}」から撮影情報などを取り除けないため、書き出しを中止しました。画像を保存し直してから、もう一度書き出してください。',[name]))}
      try{await verifyAudiencePhoto(safe,photo?`image/${photo}`:'')}
      catch{throw Error(t('「{0}」の画像を開けないため、書き出しを中止しました。画像を保存し直すか、差し替えてください。',[name]))}
    }
    const path=`assets/${names.size+1}.${ext}`;
    names.add(name);add(path,safe);data.assets!.push({name,uri:`embeded://${path}`,type,ext});
  }
  // The list is checked against the work as it is stored now: a material added in another
  // tab is not a missing one, and is offered like any other that nothing refers to.
  // The card also names what is in the trash by now, or a second name of the same file.
  const [stored,all,sessions]=await db.transaction('r',db.cartridges,db.assets,db.sessions,()=>Promise.all([
    db.cartridges.get(work.id),
    db.assets.where('cartridgeId').equals(work.id).toArray(),
    db.sessions.where('cartridgeId').equals(work.id).toArray(),
  ]));
  if(!stored||all.length!==stored.assetCount)throw Error('作品素材が不足しています。');
  // A sound that only a memory of the reader has is not even offered.
  const mine=ownVoices(stored.card,stored.sceneManifest,all.map(a=>a.name),sessions),materials=all.filter(a=>!mine.has(a.name));
  const available=new Set(materials.map(a=>a.name));
  const gone=known.find(name=>!available.has(name)&&!mine.has(name));
  if(gone!==undefined)throw Error(t('素材「{0}」がほかの画面で削除されています。作品を開き直してから書き出してください。',[gone]));
  // Works read by an earlier version lack the second name of a file, even where they use it.
  // Here it is a material like any other, so that every check and every way of writing knows it.
  const twins=new Map([...missingAliases(declaredAssets(work.card),available,namesInUse(script,data.extensions?.byobuWorld,work.card.data.extensions?.byobuEpisodes,work.card.data.extensions?.byobuEngine,work.sceneManifest,getCastArchiveRaw(work.card)),'materialize')].flatMap(([real,names])=>names.map(name=>[name,real] as const)));
  const records=[...materials,...[...twins].map(([name,real])=>({...materials.find(a=>a.name===real)!,name}))];
  for(const name of twins.keys())available.add(name);
  // Real bytes win over a stale stored MIME; video bytes in an audio slot fail closed.
  const audioMimes=new Map<string,string>(),imageMimes=new Map<string,string>();
  for(const a of records){
    const declared=a.mime;
    const generic=!declared||declared==='application/octet-stream';
    const relaxed=declared==='video/mp4'||declared==='video/ogg'||declared==='application/ogg'||declared==='application/x-ogg';
    if(!declared.startsWith('audio/')&&!generic&&!relaxed)continue;
    let head:Uint8Array;
    try{head=new Uint8Array(await a.blob.slice(0,512).arrayBuffer())}catch{head=new Uint8Array(0)}
    if(videoContainerFromBytes(head)&&(declared.startsWith('audio/')||relaxed)){
      throw Error(t('「{0}」は音声素材ではないため書き出しを中止しました。',[a.name]));
    }
    const magic=audioMimeFromBytes(head);
    if(magic)audioMimes.set(a.name,magic);
    else if(declared.startsWith('audio/'))audioMimes.set(a.name,declared);
    else if(generic){const image=imageMimeFromBytes(head);if(image)imageMimes.set(a.name,image);}
  }
  const mimeOf=(a:{name:string;mime:string})=>audioMimes.get(a.name)||imageMimes.get(a.name)||a.mime;
  const isAudio=(a:{name:string;mime:string})=>audioMimes.has(a.name)?!!audioMimes.get(a.name)?.startsWith('audio/'):a.mime.startsWith('audio/');
  const recordMime=new Map(records.map(a=>[a.name,mimeOf(a)]));
  if(script.lines.some(l=>l.art&&!available.has(l.art.asset)))throw Error('CGの画像が見つかりません。');
  const lostBackdrop=scriptBackdropAssets(script).find(name=>!available.has(name)||!recordMime.get(name)?.startsWith('image/'));
  if(lostBackdrop!==undefined)throw Error(t('背景の画像「{0}」が見つかりません。',[lostBackdrop]));
  const lostWorldImage=missingWorldImage(data.extensions?.byobuWorld,name=>!!recordMime.get(name)?.startsWith('image/'));
  if(lostWorldImage)throw Error(lostWorldImage);
  // A picture the stage has none for is shown nowhere; the author may not know of it.
  if(nativeVars(script)){
    const has=(name:string)=>[name,...[1,2,3,4,5,6].map(n=>`${name}_0${n}`)].some(n=>recordMime.get(n)?.startsWith('image/'));
    const lost=new Map<string,string>();
    const look=(value:unknown,label:string):void=>{
      if(typeof value==='string'){const name=value.trim();if(name&&!/^[a-z]{2,}:/i.test(name)&&!has(value)&&!has(name)&&!lost.has(name))lost.set(name,label)}
      else if(value&&typeof value==='object')for(const v of Object.values(value))look(v,label);
    };
    look(script.background,t('背景'));
    for(const actor of Object.values<any>(script.cast??{}))for(const field of ['expressions','sprites','image',...WARDROBE_KEYS])look(actor?.[field],String(actor?.name??''));
    for(const [i,l] of script.lines.entries())look(l.image,t('{0}行目',[i+1]));
    const list=[...lost].map(([name,label])=>`${label}：${name}`);
    if(list.length&&!window.confirm(t('次の画像が見つからないため、鑑賞版では表示されません。このまま書き出しますか？')+'\n\n'+list.slice(0,12).join('\n')+(list.length>12?'\n…':'')))throw Error('鑑賞版の書き出しを取り消しました。');
    check();
  }
  const worldAudio=collectWorldAudioRefs(data.extensions?.byobuWorld);
  const lostWorldAudio=worldAudio.find(r=>!recordMime.get(r.asset)?.startsWith('audio/'));
  if(lostWorldAudio)throw Error(`${lostWorldAudio.label}の音声「${lostWorldAudio.asset}」が見つかりません。`);
  const tracks=script.sounds??[];
  const active=tracks.filter(t=>t.enabled);
  if(active.some(t=>!available.has(t.asset)))throw Error('音響素材が不足しています。');
  const sceneAudios=sceneAudioNames(work.sceneManifest);
  for(const name of sceneAudios){
    if(!available.has(name))throw Error('場面音声の素材が不足しています。');
    if(!recordMime.get(name)?.startsWith('audio/'))throw Error('場面音声の素材が音声ではありません。');
  }
  const review={...script,lines:script.lines.map((l,i)=>takes[i]?{...l,audioParts:undefined}:l)};
  const optional=new Set(optionalImages(records,[...old.keys()],review,work.sceneManifest,true,data.extensions?.byobuWorld,work.card.data.extensions?.byobuEngine));
  const inEpisodes=new Set(episodes.flatMap(episodeAssets));
  for(const name of [...optional])if(inEpisodes.has(name)||inEpisodes.has(name.replace(/_0[1-6]$/,'')))optional.delete(name);
  const added=new Set([...(script.addedImages??[]),...(script.addedSounds??[])]);
  const disabled=new Set(tracks.filter(t=>!t.enabled).map(t=>t.asset));
  // Images only a removed (archived) character used must be an explicit choice.
  const archivedImages=collectCastArchiveImageRefs(getCastArchiveRaw(work.card));
  const withdrawn=new Set([...optional].filter(k=>archivedImages.has(k)));
  const keep=new Set([...optional].filter(k=>old.has(k)&&!withdrawn.has(k)&&!added.has(k)&&!disabled.has(k)&&!records.some(a=>a.name===k&&isAudio(a))));
  const voices=new Set(review.lines.flatMap(l=>l.audioParts??[]));
  // Image-family suffix matching is not evidence of an audio reference.
  // Scene stage.audio plays the whole source, so it is mandatory and always full.
  const engineAudioRefs=collectEngineAssetRefs(work.card.data.extensions?.byobuEngine)
    .map(r=>r.asset)
    .filter(name=>recordMime.get(name)?.startsWith('audio/'));
  const episodeSounds=[...inEpisodes].filter(name=>recordMime.get(name)?.startsWith('audio/'));
  const required=new Set([...voices,...episodeSounds,...active.map(t=>t.asset),...sceneAudios,...engineAudioRefs,...worldAudio.map(r=>r.asset)]);
  const fullSources=new Set([...voices,...episodeSounds,...sceneAudios,...engineAudioRefs,...worldAudio.map(r=>r.asset)]);
  for(const a of records)if(isAudio(a)&&!required.has(a.name))optional.add(a.name);
  const included=(selected:Set<string>)=>tracks.filter(t=>!optional.has(t.asset)||selected.has(t.asset));
  const aliases=new Map(tracks.map(t=>[t.asset,assetMeta(work.id,t.asset).alias]));
  const preview=(selected:Set<string>,mode:string)=>planCuts(included(selected),fullSources,available,
    key=>mode==='alias'?aliases.get(key)??'':mode==='source'?key:'');
  const trimmed=tracks.some(t=>(t.trimStartMs??0)!==0||t.trimEndMs!==undefined);

  const voiceEntries=script.lines.reduce((n,l,i)=>{
    if(l.infoOnly===true)return n;
    if(source(!!takes[i],l.audioParts)==='embedded')return n;
    if(takes[i])return n+1;
    return n+(standardCounts.get(i)??0);
  },0);
  const audioSummary=(selected:Set<string>,options:{original:boolean;compat:boolean;mode:string})=>audioFormatSummary({
    records:records.filter(isAudio).map(a=>({name:a.name,mime:mimeOf(a),size:a.blob.size,ext:old.get(a.name)?.ext})),
    optional,selected,tracks:included(selected),voices:fullSources,voiceEntries,reserved:available,
    original:options.original,compat:options.compat,
    label:key=>options.mode==='alias'?aliases.get(key)??'':options.mode==='source'?key:'',
  });
  const {selected,original,compat,mode,extras}=await confirmAssets(records,optional,script.lines.length,keep,trimmed?preview:undefined,audioSummary,withdrawn.size,extrasIn(origin.card));
  addExtras(card,origin.card,extras);
  const content=audienceContent(origin,extras);
  const plan=original||!trimmed?undefined:preview(selected,mode);
  if(script.sounds)script.sounds=plan?.tracks??included(selected);

  delete script.addedSounds;
  delete script.addedImages;
  for(const line of script.lines)if(line.art)delete line.art.savedCamera;
  let decoder:OfflineAudioContext|undefined;
  const decodeContext=()=>decoder??=new OfflineAudioContext(2,1,48000);
  async function decodeAudio(bytes:Blob,label:string){
    try{
      return await decodeContext().decodeAudioData(await bytes.arrayBuffer());
    }catch{
      throw Error(t('「{0}」をデコードできないため書き出しを中止しました。',[label]));
    }
  }
  for(const [i,a] of records.entries()){
    if(optional.has(a.name)&&!selected.has(a.name))continue;
    progress(`素材 ${i+1}/${records.length}`);

    const audio=isAudio(a);
    const effMime=mimeOf(a);
    const cuts=plan?.cuts.get(a.name);
    let decoded:AudioBuffer|undefined;
    const decode=async()=>decoded??=await decodeAudio(a.blob,a.name);
    if(cuts){
      progress(t('音響を切り出し中：{0}',[a.name]));
      const buffer=await decode();
      for(const cut of cuts){
        const limit=Math.min(limits.singleEntryBytes,limits.fileBytes-size);
        await asset(cut.name,'wav',segmentWav(buffer,cut.start,cut.end,limit),'audio');
      }
      if(!plan!.full.has(a.name))continue;
    }
    if(audio&&compat){
      progress(t('音声を互換WAVに変換中：{0}',[a.name]));
      const buffer=await decode();
      const limit=Math.min(limits.singleEntryBytes,limits.fileBytes-size);
      if(wavPcm16Bytes(buffer.length,buffer.numberOfChannels)>limit)throw Error(t('「{0}」をWAVに変換するとサイズ上限を超えます。',[a.name]));
      await asset(a.name,'wav',segmentWav(buffer,0,undefined,limit),'audio');
      continue;
    }
    const ext=extension(effMime,old.get(a.name)?.ext);
    const type=old.get(a.name)?.type??effMime.split('/')[0];
    await asset(a.name,ext,new Uint8Array(await a.blob.arrayBuffer()),type);
  }
  if(script.sounds?.some(t=>!names.has(t.asset)))throw Error('音響素材が不足しています。');
  if(sceneAudios.some(name=>!names.has(name)))throw Error('場面音声の素材が不足しています。');
  for(const [i,l] of script.lines.entries()){
    if(l.infoOnly===true)continue;
    progress(`音声 ${i+1}/${script.lines.length}`);
    const take=takes[i];
    if(source(!!take,l.audioParts)==='embedded'){
      if(!l.audioParts!.every(k=>names.has(k)))throw Error(t('{0}行目の音声がありません。',[i+1]));
      continue;
    }
    check();
    const parts=take?[await client.takeData(take)]:await client.standardAudio(work.id,script.cast[l.speaker].voice,readings[i]||l.text,i);
    if(!parts.length)throw Error(t('{0}行目の音声がありません。',[i+1]));
    if(!take && parts.length!==standardCounts.get(i))throw Error('収録確認後に音声の分割数が変わりました。もう一度書き出してください。');
    let takeBuffer:AudioBuffer|undefined;
    if(take){
      try{takeBuffer=await decodeContext().decodeAudioData(parts[0].slice(0))}
      catch{throw Error(t(compat?'{0}行目の音声をWAVに変換できないため書き出しを中止しました。':'{0}行目の採用音声を再生できません。',[i+1]))}
      if(!takeBuffer||!(takeBuffer.length>0))throw Error(t(compat?'{0}行目の音声をWAVに変換できないため書き出しを中止しました。':'{0}行目の採用音声を再生できません。',[i+1]));
    }
    const written:string[]=[];
    for(const [partIndex,buf] of parts.entries()){
      const name='byobu_voice_'+uuid().replaceAll('-','');
      if(compat){
        let audio:AudioBuffer;
        if(takeBuffer&&partIndex===0)audio=takeBuffer;
        else try{audio=await decodeContext().decodeAudioData(buf.slice(0))}
        catch{throw Error(t('{0}行目の音声をWAVに変換できないため書き出しを中止しました。',[i+1]))}
        const limit=Math.min(limits.singleEntryBytes,limits.fileBytes-size);
        if(wavPcm16Bytes(audio.length,audio.numberOfChannels)>limit)throw Error(t('{0}行目の音声はWAV変換後のサイズ上限を超えるため書き出しを中止しました。',[i+1]));
        await asset(name,'wav',segmentWav(audio,0,undefined,limit),'audio');
      }else{
        const raw=new Uint8Array(buf);
        const magic=audioMimeFromBytes(raw);
        const ext=magic?audioExtForMime(magic):'wav';
        await asset(name,ext,raw,'audio');
      }
      written.push(name);
    }
    l.audioParts=written;
  }
  // What was made for them so far goes along. Nothing is made for the export, and nothing that is missing stops it.
  for(const item of (data.extensions?.[EPISODES_KEY] as {items?:any[]}|undefined)?.items??[]){
    const played=episodeWork(work,item as any);
    for(const [i,l] of item.script.lines.entries()){
      if(l.audioParts&&!l.audioParts.every((k:string)=>names.has(k)))delete l.audioParts;
      const voice=script.cast[l.speaker]?.voice;
      if(l.infoOnly===true||l.audioParts?.length||!voice)continue;
      progress(t('思い出の音声を確認中'));
      check();
      let parts:ArrayBuffer[]=[];
      try{parts=await client.standardAudio(work.id,voice,episodeReadings.get(`${item.id}:${i}`)||l.text,voiceLine(played,i))}catch{continue}
      // All of them can be read, or none is written.
      const decoded:AudioBuffer[]=[];
      if(compat)try{for(const buf of parts)decoded.push(await decodeContext().decodeAudioData(buf.slice(0)))}catch{continue}
      // One that would not fit does not stop the export either.
      const sizes=compat?decoded.map(a=>a.length>0?wavPcm16Bytes(a.length,a.numberOfChannels):Infinity):parts.map(b=>b.byteLength);
      if(names.size+parts.length>limits.assets||sizes.some(n=>n>limits.singleEntryBytes)||sizes.reduce((n,x)=>n+x,0)>limits.fileBytes-size)continue;
      const written:string[]=[];
      for(const [part,buf] of parts.entries()){
        const name='byobu_voice_'+uuid().replaceAll('-','');
        if(compat){
          await asset(name,'wav',segmentWav(decoded[part],0,undefined,Math.min(limits.singleEntryBytes,limits.fileBytes-size)),'audio');
        }else{
          const raw=new Uint8Array(buf),magic=audioMimeFromBytes(raw);
          await asset(name,magic?audioExtForMime(magic):'wav',raw,'audio');
        }
        written.push(name);
      }
      if(written.length&&written.length===parts.length)l.audioParts=written;
    }
  }
  if(work.sceneManifest)add('byobu/scenes.json',strToU8(JSON.stringify(work.sceneManifest)));
  add('card.json',strToU8(JSON.stringify(card)));
  check();
  const bytes=zip.finish();
  // Do not publish a profile removed in a different tab while this work was open.
  const notesOf=(record:CartridgeRecord)=>{
    const world=record.card.data.extensions?.byobuWorld;
    return world && typeof world==='object' && 'rosterNotes' in world ? world.rosterNotes : undefined;
  };
  // Without the prompts and profiles that stay with the author.
  const rosterSnapshot=(record:CartridgeRecord)=>audienceContent({card:{data:{extensions:{
    byobu:{cast:record.card.data.extensions?.byobu?.cast},byobuWorld:{rosterNotes:notesOf(record)??{}},
  }}}});
  // Always compare: a work without roster notes can still have had a cast member removed.
  // The scenes and the materials are read at one moment, so they belong together.
  const packed=records.filter(r=>!optional.has(r.name)||selected.has(r.name));
  // A second name that has got a material of its own meanwhile means that one now.
  const borrowed=packed.filter(r=>twins.has(r.name)).map(r=>r.name);
  const read=()=>db.transaction('r',db.cartridges,db.assets,db.audio,()=>Promise.all([
    db.cartridges.get(work.id),
    db.assets.bulkGet(packed.map(r=>[work.id,twins.get(r.name)??r.name] as [string,string])),
    db.audio.bulkGet(choiceLines.map(i=>[work.id,'choice:'+i] as [string,string])),
    db.assets.bulkGet(borrowed.map(name=>[work.id,name] as [string,string])),
  ]));
  progress('収録した素材を確認中');
  const replaced=(name:string)=>Error(t('素材「{0}」が変更されたため、書き出しを中止しました。もう一度書き出してください。',[name]));
  const own=(rows:unknown[])=>{const at=rows.findIndex(Boolean);if(at>=0)throw replaced(borrowed[at]);};
  const [,seen,,taken]=await read();
  own(taken);
  for(const [i,r] of packed.entries()){
    check();
    const now=seen[i];
    if(!now||now.mime!==r.mime||!await sameBytes(r.blob,now.blob))throw replaced(r.name);
  }
  // Comparing large files takes a while; what was saved meanwhile counts as well.
  // A same-length replacement may already have committed while the unlocked comparison
  // read a previous Blob snapshot. No writer may commit inside this final byte check.
  // The first, unlocked pass above still lets writers finish during long preparation.
  // Limit the entire locked pass: a slow read fails closed rather than blocking edits
  // indefinitely. A large-library implementation can use transactional asset revisions.
  // In step with their size: a big work on a slow disk is not refused for being big.
  const patience=10000+packed.reduce((n,r)=>n+r.blob.size,0)/20000;
  const [latest,choices]=await db.transaction('r',db.cartridges,db.assets,db.audio,async()=>{
    const [finalCard,current,chosen,takenSince]=await Promise.all([
      db.cartridges.get(work.id),
      db.assets.bulkGet(packed.map(r=>[work.id,twins.get(r.name)??r.name] as [string,string])),
      db.audio.bulkGet(choiceLines.map(i=>[work.id,'choice:'+i] as [string,string])),
      db.assets.bulkGet(borrowed.map(name=>[work.id,name] as [string,string])),
    ]);
    own(takenSince);
    let active=true;
    try{
      await Dexie.waitFor((async()=>{
        for(const [i,r] of packed.entries()){
          if(!active)break;
          check();
          const now=current[i];
          if(!now||now.mime!==r.mime||!await sameBytes(r.blob,now.blob))throw replaced(r.name);
        }
      })(),patience);
    }catch(e){
      if(e instanceof Error&&e.name==='TimeoutError')throw Error(t('素材の最終確認に時間がかかったため、書き出しを中止しました。'));
      throw e;
    }finally{active=false}
    return [finalCard,chosen] as const;
  });
  check();
  if(!latest || rosterSnapshot(latest)!==rosterSnapshot(work)){
    throw Error('人物または名簿が変更されたため、書き出しを中止しました。作品を開き直してください。');
  }
  // Scene edits and removals after the confirmation snapshot must never enter a new download.
  const scenesOf=(record:CartridgeRecord)=>{
    const ext=record.card.data.extensions, world=ext?.byobuWorld;
    const raw=world && typeof world==='object' && 'scenes' in world ? world.scenes : undefined;
    return JSON.stringify(liveScenes(raw,ext?.byobu));
  };
  if(scenesOf(latest)!==scenesOf(work)){
    throw Error('人物の場面が変更されたため、書き出しを中止しました。作品を開き直してください。');
  }
  // The same goes for lines, direction and boards: a line removed meanwhile must not get out.
  if(audienceContent(latest,extras)!==content){
    throw Error('台本や作品の設定が変更されたため、書き出しを中止しました。作品を開き直してください。');
  }
  const text=new TextDecoder();
  if(choices.some((r,i)=>(r?text.decode(r.data):undefined)!==choiceSnapshot[i])){
    throw Error('採用テイクが変更されたため、書き出しを中止しました。作品を開き直してください。');
  }
  if(bytes.size>limits.fileBytes)throw Error('512MBを超えています。');
  const a=document.createElement('a');a.href=URL.createObjectURL(bytes);
  a.download=filename(work.fileName);a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  return a.download;
}

import {durationCache,isInfoOnlyLine,lineAudioText} from '../../core/playback';
import {assetResolver} from '../../core/assetResolver';
import {useEffect,useState,useSyncExternalStore} from 'react';
import {ttsClient} from '../../core/ttsClient';
import {voiceLine,type StageWork} from '../../core/episodes';
const measure=durationCache();
// Only read existing audio. Never generate speech to measure a shot.
export function useCueLengths(work:StageWork|undefined,start:number,end:number,enabled:boolean){
 const script=work?.card.data.extensions?.byobu;
 const [,refresh]=useState(0);
 // Re-measure after a replaced/restored asset so camera sync never uses a stale duration.
 const revision=useSyncExternalStore(assetResolver.subscribe,()=>assetResolver.revision,()=>0);
 useEffect(()=>{
  if(!enabled)return;
  return ttsClient.setCallbacks({onStatusChange:()=>refresh(n=>n+1)});
 },[enabled]);
 const keys=enabled&&script&&work?script.lines.slice(start,end+1).map((l,i)=>isInfoOnlyLine(l)?'info':ttsClient.isStaleLine(voiceLine(work,start+i))?null:ttsClient.measurementKey(work.id,voiceLine(work,start+i),l.audioParts,script.cast[l.speaker].voice,lineAudioText(l))):[];
 const pending=keys.includes(undefined);
 const missing=keys.includes(null);
 const key=!pending&&!missing&&keys.length?JSON.stringify([revision,keys]):'';
 const [result,set]=useState<{key:string;lengths:number[]}>();
 useEffect(()=>{
  if(!key||!script)return;
  let stop=false;
  void (async()=>{
   let decoder:OfflineAudioContext|undefined;
   const lengths:number[]=[];
   for(let i=start;i<=end;i++){
    if(stop)return;
    const l=script.lines[i],at=voiceLine(work,i),take=ttsClient.chosen(at),voice=script.cast[l.speaker].voice;
    if(isInfoOnlyLine(l)){lengths.push(0);continue;}
    if(ttsClient.isStaleLine(at))throw Error();
    const id=keys[i-start]!;
    if(ttsClient.measurementKey(work!.id,at,l.audioParts,voice,lineAudioText(l))!==id)return;
    lengths.push(await measure(`${id}@${revision}`,async()=>{
     const parts=take?[await ttsClient.takeData(take)]:await ttsClient.original(l.audioParts,voice,lineAudioText(l),at);
     decoder??=new OfflineAudioContext(1,1,44100);
     let seconds=0;
     for(const bytes of parts)seconds+=(await decoder.decodeAudioData(bytes.slice(0))).duration;
     if(!seconds)throw Error();
     return Math.round(seconds*1000);
    }));
   }
   if(!stop)set({key,lengths});
  })().catch(()=>{if(!stop)set({key,lengths:[]})});
  return ()=>{stop=true};
 },[key,script,start,end]);
 return missing?[]:key&&result?.key===key?result.lengths:undefined;
}
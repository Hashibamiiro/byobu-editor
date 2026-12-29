import {WARDROBE_KEYS} from './appearance.ts';
import {scriptBackdropAssets} from './backdrop.ts';
import {collectEngineAssetRefs,collectWorldAudioRefs,collectWorldImageRefs} from './interactiveBoard.ts';
export function source(chosen:boolean,keys?:string[]){
  if(chosen)return 'take';
  return Array.isArray(keys)&&keys.length&&keys.every(k=>typeof k==='string'&&k.trim())?'embedded':'generated';
}
export function optionalImages(records:{name:string;mime:string}[],original:string[],script:{addedImages?:string[];sounds?:{asset:string;enabled:boolean}[];lines:{audioParts?:string[];image?:string;art?:{asset:string}}[];cast:unknown;background?:unknown},scenes?:unknown,reviewOriginal=false,world?:unknown,engine?:unknown){
 const known=new Set(original),added=new Set(script.addedImages??[]);

 const refs=new Set<string>();
 function collect(value:unknown){
  if(typeof value==='string')refs.add(value);
  else if(value&&typeof value==='object')Object.values(value).forEach(collect);
 }
 collect(scenes);collect(script.background);collect(scriptBackdropAssets(script));
 for(const actor of Object.values(script.cast as Record<string,Record<string,unknown>>)){
  collect(actor.sprites);collect(actor.expressions);for(const k of WARDROBE_KEYS)collect(actor[k]);collect(actor.image);
 }
 for(const l of script.lines){collect(l.art?.asset);collect(l.image);collect(l.audioParts)}
 for(const t of script.sounds??[])if(t.enabled)refs.add(t.asset);
 for(const ref of [...collectWorldImageRefs(world),...collectWorldAudioRefs(world)])refs.add(ref.asset);
 for(const ref of collectEngineAssetRefs(engine))refs.add(ref.asset);
 return records.filter(a=>(reviewOriginal||!known.has(a.name)||added.has(a.name))&&!refs.has(a.name)&&!refs.has(a.name.replace(/_0[1-6]$/,''))).map(a=>a.name);
}
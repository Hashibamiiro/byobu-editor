export function wrapSelection(value:string,a:number,b:number,tag:string) {
  const open=`<${tag}>`,close=`</${tag}>`;
  return {text:value.slice(0,a)+open+value.slice(a,b)+close+value.slice(b),start:a+open.length,end:b+open.length};
}
export function readSeed(raw:string){
  const s=raw.trim(); if(!s) return null;
  if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s))) throw Error('Seed は0以上の整数を指定してください。');
  return Number(s);
}
export function outfitChoices(id:string,custom:Record<string,string>|undefined,legacy:Array<[string,string]>,available:(key:string)=>boolean){
  const choices:Array<[string,string,string]>=custom ? Object.entries(custom).map(([name,key])=>[name,name,key]) : legacy.map(([code,label])=>[code,label,`${id}_${code}_standing`]);
  return choices.filter(([code,,key])=>code!=='auto' && typeof key==='string' && !!key && available(key));
}
export const cues:Record<string,string>={'ためらい':'hesitant, shy','小さく笑う':'soft breathy giggle','ため息':'sigh','息を吸う':'soft inhale','落ち着いて':'calm, matter-of-fact','笑い':'laugh','驚き':'surprised','怒り':'angry'};
export function freeTag(raw:string){
  const s=raw.trim().replace(/^\[([^\[\]]+)\]$/,'$1').trim();
  return Object.hasOwn(cues,s)?cues[s]:/^[a-z][a-z ,.'-]*$/i.test(s)?s:'';
}
export function stripTags(s:string){return s.replace(/<\/?(?:whisper|soft|stress|emphasis|forceful|slow|fast)>|\[[^\[\]\n]*\]/gi,'')}

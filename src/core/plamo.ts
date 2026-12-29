import {validTranslation,restoreLineEndings} from './translation.ts';
export type PlamoReason='http'|'limit'|'timeout'|'stopped'|'format'|'truncated';
export type TranslateLocalResult={texts:string[];failed:number[];skipped:number[];reasons:Record<number,PlamoReason>;review:number[]};
export function localEndpoint(raw:string){
 const u=new URL(raw);
 if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||u.pathname!='/v1/chat/completions')throw Error('endpoint');
 return u.href;
}
const FAIL_PREFIX='plamo:';
function fail(reason:PlamoReason):never{throw new Error(FAIL_PREFIX+reason)}
const TERMINAL_END=/[。．.！？!?…‥」』）)\]】〉》]$/u;
/** Conservative review signal, not a semantic completeness check. */
export function suspiciousTruncation(source:string,value:string):boolean{
 const s=source.replace(/\s+/g,''),v=value.replace(/\s+/g,'');
 if(!s||!v)return false;
 const ratio=v.length/s.length;
 // A complete first sentence can mask the loss of the entire second one.
 const sentences=source.replace(/\b(?:Mr|Mrs|Ms|Dr|Prof|St|etc|e\.g|i\.e)\./gi,'')
   .split(/(?:[.!?]+\s+|[。！？]+)/u).filter(part=>/[\p{L}\p{N}]/u.test(part));
 if(s.length>=32 && ratio<=0.2 && sentences.length>=2 &&
    sentences.every(part=>part.trim().length>=8) && !/[。！？!?].*\p{L}/u.test(v))return true;
 // One target sentence, clearly shorter than several source sentences.
 const single=(value.match(/[。！？!?]+(?=.*[\p{L}\p{N}])/gu)??[]).length===0;
 if(sentences.length>=2 && s.length>=16 && ratio<=0.3 && single)return true;
 if(TERMINAL_END.test(v)||s.length<8||ratio>0.4)return false;
 if(/[、，,：:—-]$/u.test(v))return true;
 // Japanese replies often end in a particle: short lines and questions are complete.
 if(sentences.length<=1 && (/[?？]$/u.test(s)||s.length<=14))return false;
 return /(?:[はがをにでとへもやの]|から|まで|より)$/u.test(v);
}
function classify(error:unknown):PlamoReason{
 if(error instanceof Error&&error.message.startsWith(FAIL_PREFIX))return error.message.slice(FAIL_PREFIX.length) as PlamoReason;
 if(error instanceof Error&&(error.name==='TimeoutError'||error.name==='AbortError'||/timeout/i.test(error.message)))return 'timeout';
 return 'http';
}
type Options={lore?:boolean;url:string;signal:AbortSignal;form:'plain'|'polite';glossary:{source:string;target:string}[];serial?:boolean;progress?:(n:number)=>void};
export async function translateLocal(source:string[],opts:Options,request:typeof fetch=fetch):Promise<TranslateLocalResult>{
 if(opts.lore)return translateEntries(source,opts,request);
 const url=localEndpoint(opts.url),texts=source.slice(),failed:number[]=[],skipped:number[]=[],reasons:Record<number,PlamoReason>={},review:number[]=[],history:number[]=[];
 const slots=opts.serial?1:4;
 let completed=0;
 for(let start=0;start<source.length;start+=slots){
  opts.signal.throwIfAborted();
  const previous=history.slice(-3).flatMap(i=>[{role:'user',content:source[i]},{role:'assistant',content:texts[i]}]);
  const batch=await Promise.all(source.slice(start,start+slots).map(async(text,j)=>{
   const i=start+j;
   try{
    if(!text.trim()||/[ぁ-ゖァ-ヺ]/u.test(text)){skipped.push(i);return false}
    if(text.length>4000)fail('limit');
    const budget=Math.max(512,Math.min(3072,Math.ceil(text.length*1.25)+128));
    let response:Response;
    try{
     response=await request(url,{method:'POST',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',headers:{'Content-Type':'application/json'},signal:AbortSignal.any([opts.signal,AbortSignal.timeout(60000)]),body:JSON.stringify({model:'plamo-3-translate',temperature:0,max_tokens:budget,stop:['<|plamo:tag|>','<|plamo:bos|>'],messages:[...previous,{role:'user',content:text}],chat_template_kwargs:{target_lang:'ja',form:opts.form,glossary:opts.glossary}})});
    }catch(error){opts.signal.throwIfAborted();fail(classify(error))}
    if(!response.ok)fail('http');
    let result:any;
    try{result=await response.json()}catch{fail('format')}
    const choice=result?.choices?.[0];
    if(!choice||typeof choice!=='object'||!choice.message||typeof choice.message!=='object')fail('format');
    const value=choice.message.content;
    if(choice.finish_reason!=='stop')fail('stopped');
    const completion=result?.usage?.completion_tokens;
    if(typeof completion==='number'&&Number.isFinite(completion)&&completion>=budget)fail('limit');
    if(typeof value!=='string'||!value.trim()||value.length>8192||!validTranslation(text,value))fail('format');
    if(suspiciousTruncation(text,value))fail('truncated');
    texts[i]=restoreLineEndings(text,value);return true;
   }catch(error){opts.signal.throwIfAborted();const reason=classify(error);failed.push(i);reasons[i]=reason;if(reason==='truncated')review.push(i);return false}
   finally{if(!opts.signal.aborted)opts.progress?.(++completed)}
  }));
  batch.forEach((ok,j)=>{if(ok)history.push(start+j)});
 }
 opts.signal.throwIfAborted();return {texts,failed:failed.sort((a,b)=>a-b),skipped:skipped.sort((a,b)=>a-b),reasons,review:review.sort((a,b)=>a-b)};
}
// Each worker owns one entry. Only successful paragraphs of that entry enter its history.
async function translateEntries(source:string[],opts:Options,request:typeof fetch):Promise<TranslateLocalResult>{
 localEndpoint(opts.url);
 const texts=source.slice(),failed:number[]=[],skipped:number[]=[],reasons:Record<number,PlamoReason>={},review:number[]=[];
 let cursor=0,done=0;
 async function worker(){
  while(cursor<source.length){
   opts.signal.throwIfAborted();
   const i=cursor++,raw=source[i];
   const chunks=raw.split(/(\r?\n(?:[ \t]*\r?\n)+)/);
   const positions=chunks.map((v,k)=>k%2===0&&v.trim()?k:-1).filter(k=>k>=0);
   const pieces=positions.map(k=>chunks[k].trim());
   const result=await translateLocal(pieces,{...opts,lore:false,serial:true,progress:undefined},request);
   for(const [j,k] of positions.entries()){
    const original=chunks[k];
    const endings=original.trim().match(/\r\n|\n|\r/g)??[];
    let next=0;
    const body=result.texts[j].trim().replace(/\r\n|\n|\r/g,()=>endings[next++]??'\n');
    chunks[k]=original.slice(0,original.length-original.trimStart().length)+body+original.slice(original.trimEnd().length);
   }
   const joined=chunks.join('');
   if(result.failed.length||!validTranslation(raw,joined)){
    failed.push(i);
    const firstFailed=result.failed[0];
    reasons[i]=(firstFailed!==undefined?result.reasons[firstFailed]:undefined)??'format';
    if(result.review.length)review.push(i);
   }else if(result.skipped.length===pieces.length)skipped.push(i);
   else texts[i]=joined;
   opts.progress?.(++done);
  }
 }
 await Promise.all(Array.from({length:Math.min(source.length,opts.serial?1:4)},worker));
 return {texts,failed:failed.sort((a,b)=>a-b),skipped:skipped.sort((a,b)=>a-b),reasons,review:review.sort((a,b)=>a-b)};
}

export type TermPair={source:string;target:string};
export function relevantTerms(terms:TermPair[],rows:{text:string;speaker:string}[]):TermPair[]{
 const text=rows.map(r=>r.speaker+'\n'+r.text).join('\n').normalize('NFC').toLowerCase();
 const word=/[\p{Script=Latin}\p{Script=Cyrillic}\p{N}_]/u;
 return terms.filter(({source,target})=>{
  const key=source.trim().normalize('NFC').toLowerCase();if(!key||!target.trim())return false;
  for(let i=text.indexOf(key);i>=0;i=text.indexOf(key,i+1)){
   if(word.test(key[0])&&word.test(text[i-1]??''))continue;
   if(word.test(key[key.length-1])&&word.test(text[i+key.length]??''))continue;
   return true;
  }
  return false;
 }).map(({source,target})=>({source,target})).sort((a,b)=>b.source.length-a.source.length);
}
export function mergeLocalTerms(saved:TermPair[],manual:TermPair[]){
 const map=new Map<string,TermPair>();
 for(const {source,target} of [...saved,...manual])map.set(source.toLowerCase(),{source,target});
 return Array.from(map.values());
}
export function translationNotes(notes:string,pairs:TermPair[]){
 return pairs.length?[notes,...pairs.map(({source,target})=>`${source} => ${target}`)].filter(Boolean).join('\n'):notes;
}

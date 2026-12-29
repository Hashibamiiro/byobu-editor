export function summary(keys:string[]){
 const counts=[0,0,0,0];
 for(const key of keys)if(key!=='enabled')counts[key.startsWith('take:')?0:key.startsWith('choice:')?1:key.startsWith('note:')?2:3]++;
 return counts;
}
export function validSplit(value:unknown){return typeof value==='number'&&value>=25&&value<=80?value:undefined}

export function sprite(map:Record<string,string>|undefined,emotion?:string){
 const value=map?.[emotion??'normal'];return typeof value==='string'?value:typeof map?.normal==='string'?map.normal:undefined;
}

export function stacked(mode:string,width:number,height:number){
 return width<700||mode==='stack'||(mode!=='side'&&(width<=820||(width<=1200&&width<=height)));
}
export function ratio(fraction:number,reverse:boolean,vertical:boolean){
 return Math.max(25,Math.min(vertical?80:72,100*(reverse?fraction:1-fraction)));
}

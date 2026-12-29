import {splitDialogue} from './dramatize.ts';
export type ReviewLine={text:string;lineId?:string;speaker:string;infoOnly?:boolean;reading?:string};
export type ReviewRow={source:string;index:number;lineId?:string;parts:{text:string;speaker:string;reading?:string}[]};
export function reviewInputs(lines:ReviewLine[],start:number,end:number){
 if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end>=lines.length||end<start)return [];
 return lines.slice(start,end+1).flatMap((l,i)=>l.infoOnly===true||!l.text.trim()?[]:[{index:start+i,source:l.text,lineId:l.lineId}]);
}
export function reviewChanges(rows:ReviewRow[],lines:ReviewLine[],skip:Record<number,boolean>,strip:boolean):ReviewRow[]{
 return rows.flatMap(row=>{
  const original=lines[row.index];
  if(skip[row.index]||(row.parts.length===1&&row.parts[0].speaker===original.speaker))return [];
  const parts=row.parts.map(({text,speaker})=>{
   const clean=text.trim();
   if(strip&&clean){
    const mode=clean.startsWith('*')?'stars':'quotes';
    const spans=splitDialogue(clean,mode);
    const reading=spans.length===1?spans[0].reading:undefined;
    if(reading&&reading!==clean)return {text,speaker,reading};
   }
   return {text,speaker};
  });
  return [{...row,parts}];
 });
}

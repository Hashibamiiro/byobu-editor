export type StoryPart={value:string;kind:'plain'|'strong'|'em'};
// A deliberately small, text-only subset. Never interpret links, HTML or scripts.
export function storyParts(text:string):StoryPart[]{
 const parts:StoryPart[]=[];
 const pattern=/(?<![\\*])(\*{1,2})(?![\s*])([^*\r\n]+?)(?<![\s\\])\1(?!\*)/gu;
 let start=0;
 for(const m of text.matchAll(pattern)){
  const index=m.index!;
  if(index>start)parts.push({kind:'plain',value:text.slice(start,index)});
  parts.push({kind:m[1]==='**'?'strong':'em',value:m[2]});
  start=index+m[0].length;
 }
 if(start<text.length)parts.push({kind:'plain',value:text.slice(start)});
 return parts;
}
export function spokenStory(text:string){return text.includes('*')?storyParts(text).map(p=>p.value).join(''):text;}

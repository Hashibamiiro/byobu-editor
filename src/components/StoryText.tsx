import {storyParts} from '../core/storyText';

export function StoryText({text}:{text:string}){
 return <span data-i18n-ignore="" data-story-text="">{storyParts(text).map(({kind,value},i)=>
  kind==='strong'?<strong key={i} style={{fontWeight:700}}>{value}</strong>:
  kind==='em'?<em key={i} style={{fontStyle:'italic'}}>{value}</em>:value
 )}</span>;
}

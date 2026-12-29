import { castIds } from './castCue.ts';

type Script = {
  cast: Record<string,{slot:number; expressions?:Record<string,string>}>;
  initialCast?: string[];
  lines: {speaker:string; expression?:string; image?:string; enter?:string[]; afterCast?:any}[] | any[];
};
export function stageAt(script:Script, index:number) {
  const line = script.lines[index];
  const map = script.cast[line?.speaker]?.expressions;
  const candidate = map?.[line?.expression ?? 'normal'];
  const image = line?.image ?? (typeof candidate === 'string' ? candidate : map?.normal);
  let slots: number[] | undefined;
  if (Array.isArray(script.initialCast)) {
    try {
      const ids = castIds(script, index, 'start');
      slots = ids.map(id=>script.cast[id]?.slot).filter((slot): slot is number=>slot>0);
    } catch {
      // Rendering should stay tolerant of partially malformed scripts.
      const ids = new Set(script.initialCast);
      for (const cue of script.lines.slice(0,index+1)) {
        if (Array.isArray(cue?.enter)) for (const id of cue.enter) ids.add(id);
      }
      slots = [...ids].map((id:string)=>script.cast[id]?.slot).filter((slot): slot is number=>slot>0);
    }
  }
  return {slots,image};
}

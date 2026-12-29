/**
 * An info-only line carries visual/stage cues and text for the transcript,
 * but never generates or plays speech audio.
 */
export function isInfoOnlyLine(line: unknown): boolean {
  return !!line && typeof line === 'object' && (line as {infoOnly?: unknown}).infoOnly === true;
}

/**
 * Text that is actually sent to TTS. `reading` is a local pronunciation draft;
 * display paths must keep using `line.text` unchanged.
 */
export function lineAudioText(line: {text?: unknown; reading?: unknown} | null | undefined): string {
  if (!line || typeof line !== 'object') return '';
  if (typeof line.reading === 'string' && line.reading.trim()) return line.reading;
  return typeof line.text === 'string' ? line.text : '';
}

/** Progress counts only audio-bearing lines; info-only lines are skipped. */
export function audioProgress(
  lines: ReadonlyArray<unknown>,
  isReady: (index: number) => boolean,
): {ready: number; total: number; infoOnly: number} {
  let ready = 0;
  let total = 0;
  let infoOnly = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (isInfoOnlyLine(lines[index])) {
      infoOnly += 1;
      continue;
    }
    total += 1;
    if (isReady(index)) ready += 1;
  }
  return {ready, total, infoOnly};
}

/**
 * Resolve a manual backward step from `fromIndex`: the nearest previous voiced
 * line, skipping info-only/voiceless rows. If none exists, fall back to
 * selecting the immediately previous row instead of replaying the current one.
 */
export function previousLineTarget(
  lines: ReadonlyArray<unknown>,
  fromIndex: number,
  hasVoice: (index: number) => boolean,
): {index: number; voiced: boolean} | null {
  if (!Number.isFinite(fromIndex) || fromIndex <= 0) return null;
  const start = Math.min(Math.floor(fromIndex), lines.length) - 1;
  for (let index = start; index >= 0; index -= 1) {
    if (isInfoOnlyLine(lines[index])) continue;
    if (!hasVoice(index)) continue;
    return {index, voiced: true};
  }
  return start >= 0 ? {index: start, voiced: false} : null;
}

/**
 * Resolve a manual forward step from `fromIndex`: the nearest next voiced
 * line, skipping info-only/voiceless rows. If none exists, fall back to
 * selecting the immediately next row so text-only navigation still advances
 * instead of stalling at the current line.
 */
export function nextLineTarget(
  lines: ReadonlyArray<unknown>,
  fromIndex: number,
  hasVoice: (index: number) => boolean,
): {index: number; voiced: boolean} | null {
  if (!Number.isFinite(fromIndex) || fromIndex < 0) return null;
  const start = Math.min(Math.floor(fromIndex), lines.length - 1) + 1;
  for (let index = start; index < lines.length; index += 1) {
    if (isInfoOnlyLine(lines[index])) continue;
    if (!hasVoice(index)) continue;
    return {index, voiced: true};
  }
  return start < lines.length ? {index: start, voiced: false} : null;
}

export function countdown(remaining:number, finish:()=>void, now=()=>performance.now()) {
  let timer:ReturnType<typeof setTimeout>|undefined;
  let started=0, done=false;
  function resume(){
    if(done || timer!==undefined)return;
    started=now();
    timer=setTimeout(()=>{done=true;finish()},remaining);
  }
  function pause(){
    if(done || timer===undefined)return;
    clearTimeout(timer);
    timer=undefined;
    remaining=Math.max(0,remaining-(now()-started));
  }
  resume();
  return {pause,resume,cancel(){pause();done=true}};
}

// Coalesce concurrent editor/stage reads and remember only durations, never audio.
export function durationCache(){
  const entries=new Map<string,Promise<number>>();
  return (key:string,read:()=>Promise<number>)=>{
    const hit=entries.get(key);
    if(hit)return hit;
    const pending=read().catch(error=>{
      if(entries.get(key)===pending)entries.delete(key);
      throw error;
    });
    entries.set(key,pending);
    if(entries.size>1024)entries.delete(entries.keys().next().value!);
    return pending;
  };
}

export function holdCamera(sync:boolean,lengths:number[]|undefined){
  return sync && lengths===undefined;
}

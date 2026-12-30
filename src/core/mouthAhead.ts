import { listen, type Clip, type Speech } from './mouth.ts';

/**
 * Listening to a whole clip takes some fifty milliseconds. On the page that fell into the first frame of a voice,
 * just when its character comes to the front, and held up the way there.
 */
let helper: Worker | null | undefined;
let asked = 0;
const waiting = new Map<number, { own?: object; done: (speech: Speech) => void; here: () => Speech }>();
function giveUp(): void {
  helper?.terminate();
  helper = null;
  const left = [...waiting.values()];
  waiting.clear();
  for (const { done, here } of left) done(here());
}
/** Called ahead of a voice: starting it takes a moment, too. */
export function readyToListen(): void {
  if (helper !== undefined) return;
  try {
    helper = new Worker(new URL('./mouthWorker.ts', import.meta.url), { type: 'module' });
    helper.onmessage = ({ data }: MessageEvent<{ id: number; speech: Speech }>) => { const one = waiting.get(data.id); waiting.delete(data.id); one?.done(data.speech); };
    helper.onerror = (e) => { e.preventDefault(); giveUp(); };
    helper.onmessageerror = giveUp;
  } catch { helper = null; }
}
/** Only the part that is heard, copied: the clip itself is being played. A few more samples than that are read in steps. */
export function partOf(clip: Clip, from: number, seconds: number): Float32Array[] {
  const start = Math.max(0, Math.floor(from * clip.sampleRate)), end = start + Math.ceil(seconds * clip.sampleRate) + 32;
  return Array.from({ length: clip.numberOfChannels }, (_, c) => clip.getChannelData(c).slice(start, end));
}
/** One that was stopped is not waited for; its last word may come only after the next one has begun, and does nothing to that. */
export function forgetListener(own: object): void { for (const [id, one] of waiting) if (one.own === own) waiting.delete(id); }
/** The same as `listen`, without holding up the page; where that cannot be had, on it. */
export function listenAhead(clip: Clip, from: number, seconds: number, own?: object): Speech | Promise<Speech> {
  readyToListen();
  const here = () => listen(clip, from, seconds), { sampleRate } = clip;
  if (!helper) return here();
  return new Promise((done) => {
    const id = ++asked;
    // Only one voice is heard at a time: nobody waits for the ones before it any more.
    waiting.clear();
    waiting.set(id, { own, done, here });
    try {
      const channels = partOf(clip, from, seconds);
      helper!.postMessage({ id, channels, sampleRate, seconds }, channels.map((c) => c.buffer));
    } catch { giveUp(); }
  });
}

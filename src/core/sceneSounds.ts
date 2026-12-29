import { db } from '../db/database.ts';
import type { SceneSound } from './worldScene.ts';

/** Sounds beside the voice, which has a player of its own. */
let ctx: AudioContext | null = null;
/** To be called while the reader is pressing something: otherwise some browsers stay silent. */
export function wakeSounds(): void {
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') void ctx.resume().catch(() => {}); } catch { /* without sounds */ }
}

/** So short that it is not heard, but a cut in the middle of a sound would be. */
const EDGE = 0.008;

/** Plays them one after another. One that cannot be read is passed over. `done` also comes when they are stopped. */
export function playSounds(owner: string, sounds: ReadonlyArray<SceneSound>): { done: Promise<void>; stop: () => void } {
  let end = () => {}, over = false;
  const nodes: AudioBufferSourceNode[] = [], done = new Promise<void>((r) => { end = r; });
  const stop = () => { over = true; for (const n of nodes) try { n.stop(); } catch { /* not begun */ } end(); };
  wakeSounds();
  void (async () => {
    const to = ctx;
    if (!to) { end(); return; }
    const read = await Promise.all(sounds.map(async (s) => {
      const row = await db.assets.get([owner, s.audio]);
      return row ? to.decodeAudioData(await row.blob.arrayBuffer()) : null;
    }).map((p) => p.catch(() => null)));
    if (over) return;
    const begin = to.currentTime + 0.02;
    let at = begin;
    read.forEach((buffer, i) => {
      if (!buffer) return;
      const { startMs = 0, endMs = Infinity, volume = 100 } = sounds[i], from = Math.min(buffer.duration, startMs / 1000), length = Math.min(buffer.duration, endMs / 1000) - from;
      if (!(length > 0)) return;
      const node = to.createBufferSource(), gain = to.createGain(), loud = volume / 100, edge = Math.min(EDGE, length / 2);
      node.buffer = buffer;
      node.connect(gain).connect(to.destination);
      gain.gain.setValueAtTime(from ? 0 : loud, at);
      if (from) gain.gain.linearRampToValueAtTime(loud, at + edge);
      if (from + length < buffer.duration) { gain.gain.setValueAtTime(loud, at + length - edge); gain.gain.linearRampToValueAtTime(0, at + length); }
      node.start(at, from, length);
      nodes.push(node);
      at += length;
    });
    // Not by the last node alone: where sounds are not allowed, it never comes to its end.
    setTimeout(end, (at - begin) * 1000 + 30);
  })().catch(end);
  return { done, stop };
}

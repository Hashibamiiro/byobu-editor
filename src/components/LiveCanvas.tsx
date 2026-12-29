import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { assetResolver } from '../core/assetResolver';
import { blinksFor, LIPS, lipsFor } from '../core/faceParts';
import { LiveSprite, warm, type Motion } from '../core/liveSprite';
import { movedBy, type MotionNow } from '../core/motionNow';
import { motionOf } from '../core/outfitMotion';
import { useViewerStore } from '../store/useViewerStore';

/** A character in a standing picture. `motion` stands in for its own while it is being edited. */
export type Live = {
  id: string; actor: any; slot?: number; motion?: Motion;
  /** What it has on, '' the usual clothes; not given where nothing is known of it. */
  outfit?: string;
  /** Other pictures of the same pose, whose eyes will do for one that has none of its own. */
  rest?: ReadonlyArray<string>;
  /** Not seen just now. */
  hidden?: boolean;
};

/** Has the picture, the eyes and the mouth of a character at hand before it is shown. */
export async function readyFigure(actor: any, name: string, moving: boolean): Promise<void> {
  const { actual } = assetResolver.pickActualAssetName(name), url = actual && await assetResolver.loadUrl(actual);
  if (!url || !moving) return;
  const { half, closed } = blinksFor(actor, actual), lips = lipsFor(actor, actual);
  await Promise.all([warm(url), ...[half, closed, ...LIPS.map((s) => lips[s])].map((n) => (n ? assetResolver.loadPatch(n) : null))]);
  if (lips.open) await assetResolver.mouthAtRest(actual, await assetResolver.loadPatch(lips.open));
}

const AS_USUAL: MotionNow = {};
/** Lies over the <img> beside it, in the same style, and shows the same picture moving. */
export const LiveCanvas: React.FC<{
  img: React.RefObject<HTMLImageElement | null>; url: string; name: string; revision: number; live: Live;
  className?: string; style?: React.CSSProperties;
}> = ({ img, url, name, revision, live, className, style }) => {
  const canvas = useRef<HTMLCanvasElement>(null), sprite = useRef<LiveSprite | null>(null);
  const key = `${assetResolver.workId}:${live.id}`, slot = live.slot ?? 0;
  useLayoutEffect(() => {
    if (!canvas.current || !img.current) return;
    const made = new LiveSprite(canvas.current, img.current, key, slot);
    sprite.current = made;
    return () => { made.dispose(); sprite.current = null; };
  }, [key, slot, img]);
  // What was said in a chat is not carried into the script, no more than its expressions are.
  const now = useViewerStore((s) => (s.chatMode || !s.activeSession ? s.worldMotions : AS_USUAL));
  useLayoutEffect(() => { if (sprite.current) sprite.current.motion = live.motion ?? movedBy(motionOf(live.actor, name, live.outfit), live.id, now); });
  useLayoutEffect(() => { sprite.current?.hold(!!live.hidden); }, [key, slot, live.hidden]);
  useLayoutEffect(() => { sprite.current?.show(name); }, [key, slot, url, name]);

  // Where it lies is worked out from the <img>; how it looks, enters and pauses is the same.
  const looks = Object.fromEntries(Object.entries(style ?? {}).filter(([k]) => /^(--|animation|filter$|opacity$|visibility$|zIndex$)/.test(k))) as React.CSSProperties;
  const own = blinksFor(live.actor, name), others = own.closed ? '' : (live.rest ?? []).filter((n) => n && n !== name && blinksFor(live.actor, n).closed).join('\n');
  useEffect(() => {
    let current = true;
    const load = (n?: string) => (n ? assetResolver.loadPatch(n).catch(() => null) : null);
    void (async () => {
      for (const from of own.closed ? [name] : others.split('\n').filter(Boolean)) {
        const eyes = from === name ? own : blinksFor(live.actor, from), [h, c] = await Promise.all([load(eyes.half), load(eyes.closed)]);
        if (!current) return;
        if (from !== name && !(c && await assetResolver.sameFace(name, from, c.box).catch(() => false))) continue;
        if (current) sprite.current?.look(name, h, c);
        return;
      }
      if (current) sprite.current?.look(name, null, null);
    })();
    return () => { current = false; };
  }, [key, slot, name, own.half, own.closed, others, revision]);
  // The mouth the same way: its own, or that of another picture of the same pose.
  const speech = JSON.stringify([name, ...(assetResolver.hasExact(lipsFor(live.actor, name).open ?? '') ? [] : live.rest ?? [])].flatMap((n) => { const l = n ? lipsFor(live.actor, n) : {}; return l.open ? [[n, ...LIPS.map((s) => l[s])]] : []; }));
  useEffect(() => {
    let current = true;
    void (async () => {
      for (const [from, ...names] of JSON.parse(speech) as Array<[string, ...Array<string | null>]>) {
        const lips = await Promise.all(names.map((n) => (n ? assetResolver.loadPatch(n).catch(() => null) : null)));
        if (!current) return;
        if (!lips[1] || (from !== name && !(await assetResolver.sameFace(name, from, lips[1].box).catch(() => false)))) continue;
        const rest = await assetResolver.mouthAtRest(name, lips[1]);
        if (current) sprite.current?.talk(name, lips, rest);
        return;
      }
      if (current) sprite.current?.talk(name, []);
    })();
    return () => { current = false; };
  }, [key, slot, name, speech, revision]);

  return <canvas ref={canvas} aria-hidden="true" data-live-sprite={live.id} className={`live-sprite${className ? ` ${className}` : ''}`} style={looks} />;
};

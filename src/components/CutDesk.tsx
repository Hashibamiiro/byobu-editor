import React, { useEffect, useState } from 'react';
import { asItIs, changeKept, useKept } from '../store/studioDraft';
import { convertImageBlob } from '../core/imageGenClient';
import { layFace, poseOf } from '../core/faceParts';
import type { Cut } from '../core/ovalCut';
import { OvalCutter } from './OvalCutter';

/** Where the face is in most standing pictures; to be moved from there. */
export const FACE: Cut = { ovals: [{ x: 0.52, y: 0.185, rx: 0.165, ry: 0.116, turn: 0 }], feather: 0.15 };
/** An expression is used within the oval it was asked for with, but fades into the picture more slowly. */
export const faceUse = (given: Cut): Cut => ({ ...given, feather: Math.max(given.feather, 0.35) });

/** One cut for all pictures of a pose; another pose of the same character begins with the one made last. */
export function useCuts(workId: string, name: string, actorId: string) {
  const [all] = useKept<Record<string, Cut>>(workId, name, {}, asItIs);
  const key = (picture: string) => `${actorId}\n${poseOf(picture)}`;
  return {
    /** Only what has been made for this very pose. */
    own: (picture: string): Cut | undefined => all[key(picture)],
    of: (picture: string): Cut | undefined => all[key(picture)] ?? Object.entries(all).filter(([k]) => k.startsWith(`${actorId}\n`)).at(-1)?.[1],
    // For every window that shows it: the expressions use the same oval as eyes and mouth. With `since`, only if it is still what it
    // was then: what has been moved by hand meanwhile stays.
    set: (picture: string, next: Cut | null, since?: { own: Cut | undefined }) => changeKept<Record<string, Cut>>(workId, name, (was) => {
      const { [key(picture)]: own, ...others } = was;
      if (since && JSON.stringify(own) !== JSON.stringify(since.own)) return was;
      return next ? { ...others, [key(picture)]: next } : others;
    }),
  };
}

/**
 * Of which pictures one has been handed over, or an oval moved: what comes back for those is cut. A copy that was refused is none,
 * and neither are the boxes that are ticked, which are for the whole work. By the very file: another one of the same pose shares its
 * ovals, but has not been handed over with it.
 */
export function useHanded(workId: string, actorId: string) {
  const [all] = useKept<string[]>(workId, 'cut.handed', [], asItIs);
  const key = (picture: string) => `${actorId}\n${picture}`;
  return {
    has: (picture: string): boolean => all.includes(key(picture)),
    add: (picture: string) => changeKept<string[]>(workId, 'cut.handed', (was) => (was.includes(key(picture)) ? was : [...was, key(picture)])),
  };
}

/** Puts a picture on the clipboard. Safari only allows it when it is asked for at once, with the picture to follow. */
export const copyPicture = (make: () => Promise<Blob>): Promise<void> =>
  navigator.clipboard.write([new ClipboardItem({ 'image/png': make().then((blob) => (blob.type === 'image/png' ? blob : convertImageBlob(blob, 'png'))) })]);

/** So near that the part that is used can be judged, with some of the picture around it. */
export function nearTo(cut: string): React.CSSProperties {
  const { ovals } = JSON.parse(cut) as Cut, from = Math.min(...ovals.map((o) => o.x - o.rx)), to = Math.max(...ovals.map((o) => o.x + o.rx)), y = ovals.reduce((sum, o) => sum + o.y, 0) / ovals.length;
  return { position: 'absolute', left: '50%', top: '50%', maxWidth: 'none', width: `${Math.min(1600, Math.max(100, 60 / (to - from)))}%`, transform: `translate(${-((from + to) / 2) * 100}%, ${-y * 100}%)` };
}

/** Said of what is taken in without being cut. */
export const AS_IT_IS = 'うち {0} 件は切り抜き済みとみなし、そのまま使います。違うときは、絵の下の「切り抜き済み」を外してください。';

export const BLANK = '何も描かれていない画像なので、取り込みませんでした：{0}';

/** Said of whole figures, and of those with a background. */
export const AS_WHOLE = '全身や背景のある絵 {0} 件は、1枚の立ち絵として取り込みました。顔だけを使うときは、絵の下の「立ち絵に重ねる」を選んでください。';
export const FACE_ONLY = '全身や背景のある絵 {0} 件は、顔だけを切り抜きました。1枚の立ち絵として使うときは、絵の下の「立ち絵に重ねる」を外してください。';

export type Side = 'give' | 'use';
/** The place where the ovals are set: what is given away, and what is used of the picture that comes back. */
export const CutDesk: React.FC<{
  shown: () => Promise<Blob>; /** The picture it is about. */ picture: string;
  back?: { id: string; blob: Blob }; side: Side; both: boolean; onSide: (side: Side) => void;
  cut: Cut; onCut: (next: Cut) => void; disabled?: boolean; onError: (text: string) => void;
  tools?: React.ReactNode; told?: string | null; children?: React.ReactNode;
}> = ({ shown, picture, back, side, both, onSide, cut, onCut, disabled, onError, tools, told, children }) => {
  const key = `${side}\n${picture}\n${back?.id ?? ''}`;
  const [ground, setGround] = useState<{ key: string; blob: Blob } | null>(null);
  useEffect(() => {
    let gone = false;
    shown().then((blob) => (back ? layFace(blob, back.blob) : blob)).then((blob) => { if (!gone) setGround({ key, blob }); }, (err) => { if (!gone) onError(err instanceof Error ? err.message : '画像を読み込めませんでした。'); });
    return () => { gone = true; };
  }, [key]);
  return (
    <div data-cut-desk style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%' }}>
      <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 10 }}>
        {both ? (
          <div role="group" aria-label="切り抜く範囲" style={{ display: 'inline-flex', gap: 4 }}>
            {([['give', '渡す範囲'], ['use', '使う範囲']] as const).map(([name, label]) => <button key={name} type="button" className={`llm-settings-btn${side === name ? ' llm-settings-btn--primary' : ''}`} data-cut-side={name} aria-pressed={side === name} onClick={() => onSide(name)}>{label}</button>)}
          </div>
        ) : null}
        {tools}
      </div>
      {told ? <p className="llm-settings-help" data-cut-told style={{ margin: 0 }}>{told}</p> : null}
      {ground?.key === key ? <OvalCutter key={key} picture={ground.blob} value={cut} onChange={onCut} disabled={disabled} /> : null}
      {children ? <div className="llm-settings-row">{children}</div> : null}
    </div>
  );
};

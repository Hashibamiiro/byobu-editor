import React from 'react';
import { AssetImg } from '../AssetImg';
import { assetResolver } from '../../core/assetResolver';
import {
  backdropEffect,
  backdropTransition,
  type BackdropCue,
  type BackdropMoment,
} from '../../core/backdrop';

/** A slow or broken image must not hold the previous picture forever. */
const LOAD_LIMIT_MS = 4000;

type Props = BackdropMoment & {
  owner: string;
  script: any;
  /** Already resolved image; '' shows the neutral empty stage. */
  asset: string;
  look?: React.CSSProperties;
  emptyLook?: React.CSSProperties;
  paused?: boolean;
  /** Board confirmation currently in force, if any. */
  session?: { key: string; cue: BackdropCue } | null;
};

/** One picture. `ms` is its own fade-in; 0 once it simply covers what is below. */
type Layer = { key: number; asset: string; look?: React.CSSProperties; ms: number };
type Shown = BackdropMoment & {
  owner: string;
  sessionKey: string;
  seq: number;
  top: Layer;
  /** Pictures still visible behind `top`, oldest first. */
  under: Layer[];
};

/**
 * Rapid changes during long fades stack up. When there is no more room, the
 * picture that shows least at that moment is left out.
 */
const MAX_UNDER = 12;

/** Index of the least visible picture, given each one's opacity, oldest first. */
export function leastVisible(opacity: readonly number[]): number {
  let through = 1, least = 0, share = Infinity;
  for (let i = opacity.length - 1; i >= 0; i -= 1) {
    // The lowest one is opaque, whatever its own fade says.
    const own = i === 0 ? through : through * opacity[i];
    if (own < share) { share = own; least = i; }
    through *= 1 - opacity[i];
  }
  return least;
}

const drawable = (layer: Layer): boolean => !!layer.asset && !!assetResolver.pickActualAssetName(layer.asset).actual;

const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The image at the very back of the stage. What to show is decided before this
 * component. A new picture is laid over the old one only once it can be drawn,
 * so the last picture really seen stays until then, and a fade that is
 * interrupted keeps running underneath instead of jumping to its end.
 */
export function BackdropLayer({ owner, script, asset, look, emptyLook, line, timing, playing, run, paused = false, session = null }: Props) {
  // Whether a picture can be drawn changes when assets are added or removed.
  React.useSyncExternalStore(assetResolver.subscribe, () => assetResolver.revision, () => 0);
  const sessionKey = session?.key ?? '';
  const [shown, setShown] = React.useState<Shown>(() => ({
    owner, line, timing, playing, run, sessionKey, seq: 0, top: { key: 0, asset, ms: 0 }, under: [],
  }));
  const [readyKey, setReadyKey] = React.useState(0);
  const lastLook = React.useRef(look);
  const lastEmptyLook = React.useRef(emptyLook);

  const { top, under } = shown;
  const ready = readyKey === top.key || !drawable(top);

  if (
    shown.owner !== owner || top.asset !== asset || shown.line !== line || shown.timing !== timing
    || shown.playing !== playing || shown.run !== run || shown.sessionKey !== sessionKey
  ) {
    const next: Shown = { ...shown, owner, line, timing, playing, run, sessionKey };
    const seq = shown.seq + 1;
    if (shown.owner !== owner) Object.assign(next, { seq, top: { key: seq, asset, ms: 0 }, under: [] });
    else if (top.asset !== asset) {
      const effect = sessionKey !== shown.sessionKey
        ? backdropEffect(session?.cue)
        : backdropTransition(script, shown, { line, timing, playing, run });
      const ms = effect && !reducedMotion() ? effect.ms : 0;
      const last = under[under.length - 1];
      if (!ready && last?.asset === asset) {
        // Back to what is still on screen: the picture that never appeared is dropped.
        Object.assign(next, { top: last, under: under.slice(0, -1) });
        // It has been drawn before, so its image will not report loading again.
        setReadyKey(last.key);
      } else {
        const below = !ready ? under
          : under.length && top.ms > 0 ? [...under, { ...top, look: top.asset ? lastLook.current : lastEmptyLook.current }]
            : [{ ...top, look: top.asset ? lastLook.current : lastEmptyLook.current, ms: 0 }];
        Object.assign(next, { seq, top: { key: seq, asset, ms }, under: below });
      }
    }
    setShown(next);
  }
  React.useLayoutEffect(() => { lastLook.current = look; lastEmptyLook.current = emptyLook; });

  // Before anything is painted, with the opacities the fades have really reached.
  const elements = React.useRef(new Map<number, HTMLElement>());
  React.useLayoutEffect(() => {
    if (under.length <= MAX_UNDER) return;
    const out = leastVisible(under.map((layer) => {
      const el = elements.current.get(layer.key);
      return el ? Number(getComputedStyle(el).opacity) : 0;
    }));
    setShown((s) => (s.under === under
      ? { ...s, under: under.filter((_, i) => i !== out).map((layer, i) => (i === 0 && layer.ms ? { ...layer, ms: 0 } : layer)) }
      : s));
  }, [under]);

  const covering = under.length > 0;
  const fading = covering && ready && top.ms > 0;
  const { key, ms } = top;
  const left = React.useRef({ key: -1, ms: 0 });
  React.useEffect(() => {
    if (!covering) return;
    if (!ready) {
      const timer = setTimeout(() => setReadyKey(key), LOAD_LIMIT_MS);
      return () => clearTimeout(timer);
    }
    const finish = () => setShown((s) => (s.top.key === key && s.under.length ? { ...s, under: [] } : s));
    if (ms <= 0) { finish(); return; }
    if (left.current.key !== key) left.current = { key, ms: ms + 60 };
    if (paused) return;
    const started = performance.now();
    const timer = setTimeout(finish, left.current.ms);
    return () => {
      clearTimeout(timer);
      left.current.ms = Math.max(0, left.current.ms - (performance.now() - started));
    };
  }, [covering, ready, paused, key, ms]);

  /** Once a picture has fully appeared, nothing below it can be seen any more. */
  const covered = (at: number) => setShown((s) => {
    const i = s.under.findIndex((l) => l.key === at);
    return i > 0 ? { ...s, under: [{ ...s.under[i], ms: 0 }, ...s.under.slice(i + 1)] } : s;
  });

  const draw = (layer: Layer, current: boolean) => {
    const animated = current ? fading : layer.ms > 0;
    // The frame is as large as the stage, opaque, and does the fading. Only the picture
    // inside it is moved or dimmed, so nothing below shows beside or through it.
    const style: React.CSSProperties = {
      ...(layer.asset ? undefined : current ? emptyLook : layer.look),
      ...(current && covering && !ready ? { visibility: 'hidden' } : {}),
      ...(animated ? {
        animationName: 'theatre-backdrop-in',
        animationDuration: `${layer.ms}ms`,
        animationFillMode: 'both',
        animationPlayState: paused ? 'paused' : undefined,
      } : {}),
    };
    const settle = current ? () => setReadyKey(layer.key) : undefined;
    const keep = (el: HTMLElement | null) => { if (el) elements.current.set(layer.key, el); else elements.current.delete(layer.key); };
    return (
      <React.Fragment key={layer.key}>
        {layer.asset ? (
          <div ref={keep} className="theatre-backdrop" style={style} onAnimationEnd={() => covered(layer.key)}>
            <AssetImg name={layer.asset} alt={current ? '舞台背景' : ''} style={current ? look : layer.look}
              showMissingBadge={current} onLoad={settle} onError={settle} />
          </div>
        ) : (
          <div ref={keep} className="theatre-backdrop theatre-backdrop-empty" data-empty-bg="true" aria-hidden="true" style={style}
            onAnimationEnd={() => covered(layer.key)} />
        )}
      </React.Fragment>
    );
  };
  // Keyed, so an image element stays alive while its role changes.
  return <>{[...under.map((layer) => draw(layer, false)), draw(top, true)]}</>;
}

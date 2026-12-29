import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { assetResolver } from '../core/assetResolver';
import { nonEmpty } from '../core/varParser';
import { useLiveSprites } from '../store/liveMotion';
import { warm } from '../core/liveSprite';
import { LiveCanvas, type Live } from './LiveCanvas';

interface AssetImgProps {
  name: string;
  seed?: string;
  alt?: string;
  className?: string;
  style?: React.CSSProperties;
  showMissingBadge?: boolean;
  onLoad?: () => void;
  onError?: () => void;
  /** The character of a standing picture, which breathes and blinks. */
  live?: Live;
}

export const AssetImg: React.FC<AssetImgProps> = ({
  name,
  seed = '',
  alt = '',
  className,
  style,
  showMissingBadge = true,
  onLoad,
  onError,
  live,
}) => {
  const moving = useLiveSprites(), img = useRef<HTMLImageElement>(null), figure = !!live && moving;
  // Re-resolve when assets are replaced, restored or deleted (resolver revision).
  const revision = useSyncExternalStore(assetResolver.subscribe, () => assetResolver.revision, () => 0);

  const picked = nonEmpty(name)
    ? assetResolver.pickActualAssetName(name, seed)
    : { actual: '', exact: true };
  const exact = picked.exact;
  const syncCached = picked.actual ? assetResolver.getCachedUrl(picked.actual) : '';
  // A face is another picture once it lies on another one.
  const resolveKey = `${revision}:${picked.actual}:${picked.actual ? assetResolver.under(picked.actual) : ''}`;
  const [asyncResolved, setAsyncResolved] = useState<{ key: string; url: string }>({ key: '', url: '' });
  const { workId } = assetResolver;
  const identity = `${workId}:${picked.actual}`;
  const [shown, setShown] = useState<{ identity: string; workId: string; url: string; swapped?: boolean }>({ identity: '', workId: '', url: '' });
  const failed = useRef(onError);
  useLayoutEffect(() => { failed.current = onError; });

  useEffect(() => {
    let cancelled = false;
    if (!picked.actual || syncCached) {
      return;
    }

    assetResolver.loadUrl(picked.actual).then((resolved) => {
      if (!cancelled) {
        setAsyncResolved({ key: resolveKey, url: resolved });
        if (!resolved) failed.current?.();
      }
    }, () => {
      // Without an answer the picture before it would stay for good.
      if (!cancelled) { setAsyncResolved({ key: resolveKey, url: '' }); failed.current?.(); }
    });

    return () => {
      cancelled = true;
    };
  }, [picked.actual, syncCached, resolveKey]);

  const settled = !picked.actual || !!syncCached || asyncResolved.key === resolveKey;
  const current = syncCached || (asyncResolved.key === resolveKey ? asyncResolved.url : '');
  // When the file behind a name is replaced, or another expression is to be shown, the picture
  // already drawn stays until the new one is decoded: having its URL does not mean it can be painted yet.
  const replacing = !!shown.url && shown.workId === workId && shown.url !== current && (!settled || !!current);
  useLayoutEffect(() => {
    if (!settled) return;
    if (!replacing) {
      setShown((s) => (s.identity === identity && s.url === current ? s : { identity, workId, url: current }));
      return;
    }
    let live = true;
    const next = new Image();
    next.src = current;
    // A broken file is passed on too, so that the element reports the error.
    Promise.all([next.decode().catch(() => {}), figure ? warm(current) : null]).then(() => {
      if (live) setShown({ identity, workId, url: current, swapped: true });
    });
    return () => { live = false; };
  }, [settled, replacing, identity, workId, current, figure]);
  const url = replacing ? shown.url : settled ? current : '';

  // By name, what is really in the picture just now.
  const pictured = replacing ? shown.identity.slice(workId.length + 1) : picked.actual;

  return (
    <>
      {url ? <img ref={img} src={url} alt={alt} className={className} style={style} decoding={shown.swapped ? 'sync' : 'async'} onLoad={onLoad} onError={onError} /> : null}
      {url && live && figure ? <LiveCanvas img={img} url={url} name={pictured} revision={revision} live={live} className={className} style={style} /> : null}
      {showMissingBadge && nonEmpty(name) && !exact ? (
        <span
          style={{
            position: 'absolute',
            top: 6,
            left: 6,
            zIndex: 25,
            padding: '2px 7px',
            borderRadius: 4,
            background: 'rgba(12,11,16,0.82)',
            border: '1px solid rgba(246,216,140,0.38)',
            color: '#f6d88c',
            fontSize: 10,
            fontFamily: 'monospace',
            pointerEvents: 'none',
            maxWidth: 'calc(100% - 16px)',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          未解決 {name}
        </span>
      ) : null}
    </>
  );
};

import React from 'react';
import {createLazyLoader} from '../core/lazyLoad';

type Component<P extends object> = React.ComponentType<P>;

export type LazyFeatureHostProps = {
  fallback: React.ReactNode;
  featureName: string;
  errorTitle?: string;
  errorText?: string;
  errorClassName?: string;
  dismissLabel?: string;
  onDismiss?: () => void;
};

export function createLazyFeature<P extends object>(loader: () => Promise<Component<P>>) {
  const lazy = createLazyLoader(loader);

  function Deferred(props: P & LazyFeatureHostProps) {
    const {fallback, featureName, errorTitle, errorText, errorClassName, dismissLabel, onDismiss, ...rest} = props;
    const [Loaded, setLoaded] = React.useState<Component<P> | null>(() => lazy.peek());
    const [failed, setFailed] = React.useState(false);
    const [attempt, setAttempt] = React.useState(0);
    const alive = React.useRef(true);

    React.useEffect(() => {
      alive.current = true;
      return () => { alive.current = false; };
    }, []);

    React.useEffect(() => {
      if (Loaded) return;
      let current = true;
      lazy.load().then(
        (component) => {
          if (!current || !alive.current) return;
          setFailed(false);
          setLoaded(() => component);
        },
        () => {
          if (!current || !alive.current) return;
          setFailed(true);
        },
      );
      return () => { current = false; };
    }, [Loaded, attempt]);

    React.useEffect(() => {
      if (Loaded || !onDismiss) return;
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented) {
          event.preventDefault();
          event.stopImmediatePropagation();
          onDismiss();
        }
      };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
    }, [Loaded, onDismiss]);

    if (Loaded) return <Loaded {...(rest as P)} />;
    if (failed) {
      return (
        <div className={`lazy-feature-error ${errorClassName ?? ''}`.trim()} role="alert" data-lazy-error={featureName}>
          <strong>{errorTitle ?? '読み込みに失敗しました。'}</strong>
          <span>{errorText ?? '通信状況を確認して、もう一度お試しください。'}</span>
          <div className="lazy-feature-actions">
            <button type="button" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>再試行</button>
            {onDismiss && <button type="button" onClick={onDismiss}>{dismissLabel ?? '閉じる'}</button>}
          </div>
        </div>
      );
    }
    return <>{fallback}</>;
  }

  return {
    Component: Deferred,
    preload: lazy.preload,
    ready: () => lazy.peek() !== null,
  };
}

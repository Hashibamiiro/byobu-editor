import React from 'react';
import '../styles/icons.css';

export type IconName =
  | 'back'
  | 'script'
  | 'stage'
  | 'sound'
  | 'assets'
  | 'cast'
  | 'chat'
  | 'import'
  | 'settings'
  | 'reset'
  | 'minimize'
  | 'restore'
  | 'close';

/**
 * Original line icons drawn on a shared 24px grid.
 * Every glyph uses the same stroke weight and round caps so toolbar and
 * panel header controls read as one family.
 */
const ICON_PATHS: Record<IconName, React.ReactNode> = {
  back: (
    <>
      <path d="M14.5 5.5 8 12l6.5 6.5" />
      <path d="M8 12h11" />
      <path d="M4.5 6.5v11" opacity=".55" />
    </>
  ),
  script: (
    <>
      <path d="M6.5 4.5h7.2l3.8 3.8v11.2h-11z" />
      <path d="M13.5 4.5v4h4" />
      <path d="M9.3 11.5h5.4M9.3 14.5h5.4M9.3 17.2h3.4" />
    </>
  ),
  stage: (
    <>
      <path d="M4 19.5h16" />
      <path d="M6.5 19.5V9.5L12 5l5.5 4.5v10" />
      <path d="m12 10.5 1 2.2 2.3.4-1.7 1.7.4 2.4-2-1.1-2 1.1.4-2.4-1.7-1.7 2.3-.4z" />
    </>
  ),
  sound: (
    <>
      <path d="M4 10v4h3.5L12 17V7L7.5 10H4z" />
      <path d="M15 9.5c1.2 1.3 1.2 3.7 0 5" />
      <path d="M17.8 7c2.6 2.7 2.6 7.3 0 10" />
    </>
  ),
  assets: (
    <>
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <circle cx="9" cy="10" r="1.4" />
      <path d="m4.5 16.5 4.2-4.2 3.8 3.8 2.7-2.7 4.3 4.1" />
    </>
  ),
  cast: (
    <>
      <circle cx="9.5" cy="8.5" r="3" />
      <path d="M4.5 19c0-3 2.2-5 5-5s5 2 5 5" />
      <path d="M17.5 8v5M15 10.5h5" />
    </>
  ),
  chat: (
    <>
      <path d="M5 6.5h14a1.5 1.5 0 0 1 1.5 1.5v7.5A1.5 1.5 0 0 1 19 17h-7.5L7 20v-3H5a1.5 1.5 0 0 1-1.5-1.5V8A1.5 1.5 0 0 1 5 6.5z" />
      <path d="M8.5 11.5h7M8.5 14h4.5" />
    </>
  ),
  import: (
    <>
      <path d="M12 4.5v9.5" />
      <path d="m8.5 10.5 3.5 3.5 3.5-3.5" />
      <path d="M5 16.5v2.5h14v-2.5" />
    </>
  ),
  settings: (
    <>
      <path d="M5 7.5h14" />
      <circle cx="9" cy="7.5" r="2" />
      <path d="M5 12h14" />
      <circle cx="15" cy="12" r="2" />
      <path d="M5 16.5h14" />
      <circle cx="10.5" cy="16.5" r="2" />
    </>
  ),
  reset: (
    <>
      <path d="M5 12a7 7 0 1 0 2.1-5" />
      <path d="M5 4.5V9h4.5" />
      <circle cx="12" cy="12" r="1.6" />
    </>
  ),
  minimize: <path d="M5.5 12h13" />,
  restore: (
    <>
      <rect x="4.5" y="8.5" width="11" height="10.5" rx="1.5" />
      <path d="M8 8.5V6.8A1.3 1.3 0 0 1 9.3 5.5h8.2a1 1 0 0 1 1 1v8.2a1.3 1.3 0 0 1-1.3 1.3H16" />
    </>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
};

export const Icon: React.FC<{name: IconName; className?: string}> = ({name, className}) => (
  <svg
    className={`byobu-icon${className ? ` ${className}` : ''}`}
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.75"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    data-icon={name}
  >
    {ICON_PATHS[name]}
  </svg>
);

type IconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: IconName;
  /** Exact accessible name; also the default tooltip. */
  label: string;
  title?: string;
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {icon, label, title, className, type = 'button', children, ...rest},
  ref,
) {
  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      className={`byobu-icon-button${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={title ?? label}
    >
      <Icon name={icon} />
      {children}
    </button>
  );
});

/**
 * Keep panel headers visually aligned with the main title bar at every width,
 * including the wrapped header below 360px.
 */
export function useSyncMainHeaderHeight(ref: React.RefObject<HTMLElement | null>): void {
  React.useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const root = document.documentElement;
    const apply = () => {
      const { height, bottom } = bar.getBoundingClientRect();
      if (!(height > 0)) return;
      root.style.setProperty('--byobu-main-header-h', `${Math.round(height * 100) / 100}px`);
      // Not the same as the height: a notice above, or a moved text pane, pushes the tools down.
      const at = `${Math.ceil(bottom)}px`;
      if (root.style.getPropertyValue('--byobu-tools-bottom') === at) return;
      root.style.setProperty('--byobu-tools-bottom', at);
      window.dispatchEvent(new Event('byobu-tools-moved'));
    };
    apply();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply);
    observer?.observe(bar);
    if (bar.parentElement) observer?.observe(bar.parentElement);
    window.addEventListener('byobu-pane-moved', apply);
    window.addEventListener('resize', apply);
    window.addEventListener('orientationchange', apply);
    let mounted = true;
    void document.fonts?.ready.then(() => { if (mounted) apply(); }).catch(() => {});
    return () => {
      mounted = false;
      observer?.disconnect();
      window.removeEventListener('byobu-pane-moved', apply);
      window.removeEventListener('resize', apply);
      window.removeEventListener('orientationchange', apply);
      root.style.removeProperty('--byobu-main-header-h');
      root.style.removeProperty('--byobu-tools-bottom');
    };
  }, [ref]);
}

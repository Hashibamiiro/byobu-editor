import React from 'react';
import { asApp, installApp, lookForNext, onApplePhone, OFFERED, setOffline, useNext as goOn, usePwa, VERSION } from '../pwa/pwa';
import { useViewerStore } from '../store/useViewerStore';
import { useChatVoice } from '../store/chatVoice';
import { useSceneVoice } from '../store/sceneVoice';
import { t, useLanguage } from '../i18n/runtime';

const LOST = '更新すると、この画面を開き直します。保存していない入力、作成中のもの、このタブだけで使っているAPIキーは消えます。';
const GONE = '開き直すと、保存していない入力、作成中のもの、このタブだけで使っているAPIキーは消えます。';
/** What there is to say, and what is lost by it. */
const NextText: React.FC = () => {
  const lang = useLanguage(), { next, replaced } = usePwa();
  return <span style={{ flex: '1 1 240px', lineHeight: 1.5 }}><b>{replaced ? t('新しい版に替わりました。作業を保存して、この画面を開き直してください。', [], lang) : next ? t('新しい版（{0}）があります。', [next], lang) : t('新しい版があります。', [], lang)}</b> {t(replaced ? GONE : LOST, [], lang)}</span>;
};

/** Where it lies over nothing that is worked with. What can be scrolled away from under it does not count; a bar that stays in place does. */
function freePlace(box: HTMLElement): React.CSSProperties {
  const M = 14, W = innerWidth, H = innerHeight, w = box.offsetWidth, h = box.offsetHeight, taken: DOMRect[] = [];
  // Asked of hundreds of buttons, most of which lie in the same few boxes.
  const known = new Map<Element, boolean>();
  const scrolls = (e: Element | null): boolean => {
    if (!e || e === document.body) return false;
    let yes = known.get(e);
    if (yes === undefined) { const { position, overflowY } = getComputedStyle(e); yes = !/sticky|fixed/.test(position) && ((/auto|scroll/.test(overflowY) && e.scrollHeight > e.clientHeight + 1) || scrolls(e.parentElement)); known.set(e, yes); }
    return yes;
  };
  for (const e of document.querySelectorAll('button, input, select, textarea, a[href], [role="button"], [role="slider"], [role="separator"]')) {
    if (box.contains(e)) continue;
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W || (!/sticky|fixed/.test(getComputedStyle(e).position) && scrolls(e.parentElement))) continue;
    // Not what is covered by a window.
    const top = document.elementsFromPoint(r.left + r.width / 2, r.top + r.height / 2).find((x) => !box.contains(x));
    if (top && e.contains(top)) taken.push(r);
  }
  let best = { n: Infinity, left: 0, top: 0 };
  for (let step = 0; step <= 8 && best.n; step += 1) for (const left of [W - w - M, M, (W - w) / 2]) {
    const top = H - h - M - ((H - h - 2 * M) * step) / 8, n = taken.filter((r) => r.right > left - 4 && r.left < left + w + 4 && r.bottom > top - 4 && r.top < top + h + 4).length;
    if (n < best.n) best = { n, left: Math.max(0, left), top: Math.max(0, top) };
  }
  return { left: best.left, top: best.top };
}

/** A newer version is there. Nothing changes until the reader says so; not shown over a play, nor while an answer is being written. */
export const PwaNotice: React.FC = () => {
  const lang = useLanguage(), { next, replaced, later } = usePwa();
  const busy = useViewerStore((s) => !!s.castTurn || s.chatGenerating || s.overlayMode === 'settings' || (!!s.activeCartridge && s.engineConsentStatus === 'prompt'));
  const read = useChatVoice((s) => !!s.now), scene = useSceneVoice((s) => !!s.now);
  const shown = !busy && !read && !scene && !later && (next !== null || replaced), box = React.useRef<HTMLDivElement>(null), [place, setPlace] = React.useState<React.CSSProperties>({ left: 14, bottom: 14 });
  React.useLayoutEffect(() => {
    if (!shown) return undefined;
    const look = () => { const e = box.current; if (!e || e.matches(':hover, :focus-within')) return; const to = freePlace(e); setPlace((was) => (was.left === to.left && was.top === to.top ? was : to)); };
    look(); const timer = setInterval(look, 1000); window.addEventListener('resize', look);
    return () => { clearInterval(timer); window.removeEventListener('resize', look); };
  }, [shown, lang]);
  if (!shown) return null;
  return (
    <div role="status" data-pwa-notice data-i18n-ignore className="pwa-notice" ref={box} style={place}>
      <NextText />
      <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
        <button type="button" className="pwa-notice-main" data-pwa-use onClick={() => (replaced ? location.reload() : goOn())}>{t(replaced ? '開き直す' : '更新する', [], lang)}</button>
        <button type="button" data-pwa-later onClick={() => usePwa.setState({ later: true })}>{t('あとで', [], lang)}</button>
      </div>
    </div>
  );
};

/** In the settings of the screen, and on the shelf where it can be used. */
export const PwaSettings: React.FC<{ shelf?: boolean }> = ({ shelf }) => {
  const lang = useLanguage(), { can, on, state, next, replaced, install } = usePwa(), [said, say] = React.useState(''), [unkept, setUnkept] = React.useState(false), [looking, setLooking] = React.useState(false), asked = React.useRef(0), tell = (key: string) => t(key, [], lang);
  const choose = async (v: boolean) => { setUnkept(false); setUnkept(!(await setOffline(v)) && v); };
  // What was found out before it was turned off or on is not said any more.
  React.useEffect(() => { asked.current += 1; setLooking(false); say(''); }, [on]);
  const look = async () => {
    const mine = (asked.current += 1); setLooking(true); say('確認しています…');
    const r = await lookForNext(); if (mine !== asked.current) return;
    setLooking(false); say(r === 'newest' ? '最新の版です。' : r === 'found' ? '' : r === 'broken' ? '新しい版を準備できませんでした。今の版はそのまま使えます。時間をおいて、もう一度確認してください。' : '確認できませんでした。通信状況を確認してください。');
  };
  const small: React.CSSProperties = { fontSize: 11, color: 'var(--fuf-prose)', lineHeight: 1.55 };
  if (shelf && !can) return null;
  return (
    <div data-pwa-settings data-i18n-ignore style={{ ...(shelf ? {} : { background: 'var(--fuf-surface2)', border: '1px solid var(--fuf-border)', borderRadius: 8, padding: '10px 12px' }), display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12, fontWeight: 700 }}><span>{OFFERED ? tell('アプリとして使う') : ''}</span><span data-pwa-version style={{ fontWeight: 400 }}>{t('版 {0}', [VERSION], lang)}</span></div>
      {!OFFERED ? null : !can ? <div style={small}>{tell('この開き方では使えません。https:// で始まるアドレスか、このPCの localhost で開くと使えます。')}</div> : (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, minHeight: 32, cursor: 'pointer' }}>
            <input type="checkbox" data-pwa-on checked={on} onChange={(e) => void choose(e.target.checked)} />
            <span>{tell('ネットがなくても起動できるようにする')}</span>
          </label>
          <div style={small}>{tell('アプリ本体（約4MB）をこのブラウザに保存します。作品・会話・APIキーの保存先は変わりません。AIやクラウドの音声を使うときは、ネットが必要です。')}</div>
          {unkept ? <div role="alert" data-pwa-unkept style={{ fontSize: 11 }}>{tell('ブラウザに設定を保存できないため、オンにできませんでした。空き容量か、サイトデータの許可を確かめてください。')}</div> : null}
          {on ? <div role="status" data-pwa-state={state} style={{ fontSize: 11 }}>{tell(state === 'ready' ? '準備できました。次に開くときから、ネットがなくても起動します。' : state === 'failed' ? '保存できませんでした。通信状況と端末の空き容量を確認して、もう一度試してください。' : '準備しています…')}</div> : null}
          {on && state === 'failed' ? <div><button type="button" data-pwa-retry onClick={() => void choose(true)}>{tell('もう一度試す')}</button></div> : null}
          {next !== null || replaced ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
              <NextText />
              <button type="button" data-pwa-settings-use onClick={() => (replaced ? location.reload() : goOn())}>{tell(replaced ? '開き直す' : '更新する')}</button>
            </div>
          ) : on && state === 'ready' ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
              <button type="button" data-pwa-look disabled={looking} onClick={() => void look()}>{tell('更新を確認')}</button>
              {said ? <span role="status" data-pwa-said>{tell(said)}</span> : null}
            </div>
          ) : null}
          {install ? <div><button type="button" data-pwa-install onClick={() => void installApp()}>{tell('専用の窓で開けるようにする')}</button></div> : null}
          {!asApp() && onApplePhone() ? <div data-pwa-apple style={small}>{tell('iPhone・iPadで「ホーム画面に追加」すると、作品の保存先がSafariとは別になります。作品は、先に制作バックアップを保存して、追加したアプリで読み込んでください。')}</div> : null}
        </>
      )}
    </div>
  );
};

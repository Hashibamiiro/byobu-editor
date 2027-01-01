import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { paintOvals, reachOf, type Cut, type Oval } from '../core/ovalCut';
import { t, useLanguage } from '../i18n/runtime';
import { RangeInput } from './RangeInput';

/** What the window shows: its middle as shares of the picture, and how much larger than the whole of it. */
type View = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };
const WHOLE: View = { x: 0.5, y: 0.5, zoom: 1 }, MOST = 16, LEAST = 0.008;
const within = (n: number, from: number, to: number) => Math.min(to, Math.max(from, n));
const fine = (n: number) => Math.round(n * 10000) / 10000;
const upright = (deg: number) => { const d = ((((deg + 90) % 180) + 180) % 180) - 90; return Math.round(d * 10) / 10; };

/**
 * The picture as it will be cut: what lies outside of the ovals is transparent at once, while they
 * are moved, made larger, turned, or given more feather. Any place can be looked at closely.
 */
export const OvalCutter: React.FC<{ picture: Blob; value: Cut; onChange: (next: Cut) => void; disabled?: boolean }> = ({ picture, value, onChange, disabled }) => {
  const lang = useLanguage();
  const frame = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<ImageBitmap | null>(null), [broken, setBroken] = useState(false);
  const [box, setBox] = useState({ width: 0, height: 0 }), [view, setView] = useState<View>(WHOLE);
  const [chosen, setChosen] = useState(0), [ghost, setGhost] = useState(false);
  const layers = useRef<[HTMLCanvasElement, HTMLCanvasElement] | null>(null);
  const at = Math.min(chosen, value.ovals.length - 1), one = value.ovals[at];

  useEffect(() => {
    let gone = false, mine: ImageBitmap | null = null;
    setImage(null); setBroken(false);
    createImageBitmap(picture).then((made) => { if (gone) made.close(); else setImage(mine = made); }, () => { if (!gone) setBroken(true); });
    return () => { gone = true; mine?.close(); };
  }, [picture]);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  const W = image?.width ?? 1, H = image?.height ?? 1;
  const scale = Math.min(box.width / W, box.height / H) * view.zoom;
  const left = box.width / 2 - view.x * W * scale, top = box.height / 2 - view.y * H * scale;
  // What the handlers need, as it is now: a wheel and two fingers are quicker than React.
  const now = useRef({ view, scale, left, top, W, H, box, value, disabled, onChange });
  now.current = { view, scale, left, top, W, H, box, value, disabled, onChange };

  useLayoutEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d');
    if (!el || !ctx || !image || !box.width || !box.height) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
    layers.current ??= [document.createElement('canvas'), document.createElement('canvas')];
    for (const c of [el, ...layers.current]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const [cut, mask] = layers.current.map((c) => c.getContext('2d')!);
    const place = (c: CanvasRenderingContext2D) => { c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, w, h); c.setTransform(scale * dpr, 0, 0, scale * dpr, left * dpr, top * dpr); c.imageSmoothingQuality = 'high'; };
    place(mask); paintOvals(mask, value, W, H);
    place(cut); cut.drawImage(image, 0, 0);
    cut.setTransform(1, 0, 0, 1, 0, 0); cut.globalCompositeOperation = 'destination-in'; cut.drawImage(mask.canvas, 0, 0);
    place(ctx);
    if (ghost) { ctx.globalAlpha = 0.3; ctx.drawImage(image, 0, 0); ctx.globalAlpha = 1; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cut.canvas, 0, 0);
  }, [image, box, value, scale, left, top, ghost, W, H]);

  const put = useCallback((index: number, next: Partial<Oval>) => {
    const { value: v, onChange: change } = now.current;
    change({ ...v, ovals: v.ovals.map((o, i) => {
      if (i !== index) return o;
      const n = { ...o, ...next };
      return { x: fine(within(n.x, 0, 1)), y: fine(within(n.y, 0, 1)), rx: fine(within(n.rx, LEAST, 0.5)), ry: fine(within(n.ry, LEAST, 0.5)), turn: upright(n.turn) };
    }) });
  }, []);
  const zoomAt = useCallback((factor: number, px: number, py: number, by: Point = { x: 0, y: 0 }) => {
    setView((v) => {
      const { W: w, H: h, box: b } = now.current, fit = Math.min(b.width / w, b.height / h);
      if (!(fit > 0)) return v;
      const zoom = within(v.zoom * factor, 1, MOST), from = fit * v.zoom, to = fit * zoom;
      // The place under the fingers stays there.
      const x = v.x + (px - b.width / 2) / (w * from) - (px + by.x - b.width / 2) / (w * to), y = v.y + (py - b.height / 2) / (h * from) - (py + by.y - b.height / 2) / (h * to);
      return { zoom, x: within(x, 0, 1), y: within(y, 0, 1) };
    });
  }, []);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-within(e.deltaY * (e.deltaMode ? 30 : 1), -240, 240) * 0.002), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  // One finger moves what it has taken hold of, two always move and enlarge the picture.
  const fingers = useRef(new Map<number, Point>()), held = useRef<((p: Point) => void) | null>(null);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button || !image) return;
    const r = e.currentTarget.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the finger is gone already */ }
    fingers.current.set(e.pointerId, p);
    if (fingers.current.size > 1) { held.current = null; return; }
    const { scale: s, left: l, top: u, value: v, view: from } = now.current;
    const share = (q: Point) => ({ x: (q.x - l) / s / W, y: (q.y - u) / s / H }), start = share(p);
    const [name, which] = ((e.target as Element).getAttribute('data-oval-grip') ?? '').split('-');
    let index = name ? Number(which) : -1;
    if (index < 0) {
      const inside = v.ovals.map((o, i) => ({ i, r: reachOf(o, start.x, start.y, W, H) })).filter((o) => o.r <= 1).sort((a, b) => a.r - b.r)[0];
      index = inside?.i ?? -1;
    }
    if (index < 0 || disabled) {
      held.current = (q) => setView({ ...from, x: within(from.x - (q.x - p.x) / s / W, 0, 1), y: within(from.y - (q.y - p.y) / s / H, 0, 1) });
      return;
    }
    setChosen(index);
    const o = v.ovals[index], a = (o.turn * Math.PI) / 180;
    // The first of two fingers is always there a little earlier, and never quite still.
    let begun = e.pointerType !== 'touch';
    held.current = (q) => {
      if (!begun && Math.hypot(q.x - p.x, q.y - p.y) < 6) return;
      begun = true;
      const h = share(q), dx = (h.x - o.x) * W, dy = (h.y - o.y) * H;
      if (name === 'wide') put(index, { rx: Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) / W });
      else if (name === 'high') put(index, { ry: Math.abs(dy * Math.cos(a) - dx * Math.sin(a)) / H });
      else if (name === 'turn') put(index, { turn: (Math.atan2(dy, dx) * 180) / Math.PI + 90 });
      else put(index, { x: o.x + h.x - start.x, y: o.y + h.y - start.y });
    };
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const was = fingers.current.get(e.pointerId);
    if (!was) return;
    const r = e.currentTarget.getBoundingClientRect(), p = { x: e.clientX - r.left, y: e.clientY - r.top };
    if (fingers.current.size === 2) {
      const other = [...fingers.current].find(([id]) => id !== e.pointerId)![1];
      const far = Math.hypot(was.x - other.x, was.y - other.y), near = Math.hypot(p.x - other.x, p.y - other.y), mid = { x: (was.x + other.x) / 2, y: (was.y + other.y) / 2 };
      // Fingers that all but touch tell nothing.
      zoomAt(far < 8 || near < 8 ? 1 : near / far, mid.x, mid.y, { x: (p.x - was.x) / 2, y: (p.y - was.y) / 2 });
    } else held.current?.(p);
    fingers.current.set(e.pointerId, p);
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => { fingers.current.delete(e.pointerId); held.current = null; };

  /** So near that the ovals fill the window. */
  const near = () => {
    const ends = value.ovals.map((o) => {
      const a = (o.turn * Math.PI) / 180, x = Math.hypot(o.rx * W * Math.cos(a), o.ry * H * Math.sin(a)) / W, y = Math.hypot(o.rx * W * Math.sin(a), o.ry * H * Math.cos(a)) / H;
      return [o.x - x, o.x + x, o.y - y, o.y + y];
    });
    const [x0, x1, y0, y1] = [Math.min(...ends.map((e) => e[0])), Math.max(...ends.map((e) => e[1])), Math.min(...ends.map((e) => e[2])), Math.max(...ends.map((e) => e[3]))];
    const fit = Math.min(box.width / W, box.height / H);
    setView({ x: within((x0 + x1) / 2, 0, 1), y: within((y0 + y1) / 2, 0, 1), zoom: within(0.75 * Math.min(box.width / ((x1 - x0) * W * fit), box.height / ((y1 - y0) * H * fit)), 1, MOST) });
  };
  // Begins where there is something to see.
  const begun = useRef(false);
  useEffect(() => { if (!begun.current && image && box.width) { begun.current = true; near(); } });
  const slide = (label: string, name: string, shown: string, props: { min: number; max: number; step: number; value: number; set: (n: number) => void }) => (
    <label className="llm-settings-field" style={{ flex: '1 1 150px', minWidth: 0 }}>
      <span><span>{label}</span> <b data-i18n-ignore>{shown}</b></span>
      <RangeInput aria-label={t(label, [], lang)} aria-valuetext={shown} data-oval-slide={name} disabled={disabled} min={props.min} max={props.max} step={props.step} value={props.value} onChange={(e) => props.set(Number(e.target.value))} />
    </label>
  );
  const percent = (n: number) => `${(n * 100).toFixed(1)}%`;

  return (
    <div data-oval-cutter style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div ref={frame} data-oval-frame onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}
        style={{ position: 'relative', height: 'min(56vh, 460px)', minHeight: 220, overflow: 'clip', touchAction: 'none', userSelect: 'none', cursor: 'grab', borderRadius: 8, border: '1px solid var(--fuf-border, #8886)', background: 'repeating-conic-gradient(#c9c9c9 0 25%, #f4f4f4 0 50%) 0 0 / 20px 20px' }}>
        <canvas ref={canvas} aria-hidden="true" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
        {image && box.width ? (
          <svg aria-hidden="true" width={box.width} height={box.height} style={{ position: 'absolute', inset: 0 }}>
            {value.ovals.map((o, i) => {
              const rx = o.rx * W * scale, ry = o.ry * H * scale, on = i === at;
              const knob = (name: string, x: number, y: number, cursor: string) => (
                <g style={{ cursor }}>
                  <circle data-oval-grip={`${name}-${i}`} cx={x} cy={y} r={18} fill="transparent" />
                  <circle cx={x} cy={y} r={7} fill="var(--fuf-accent, #c33)" stroke="#fff" strokeWidth={2} pointerEvents="none" />
                </g>
              );
              return (
                <g key={i} data-oval={i} transform={`translate(${left + o.x * W * scale} ${top + o.y * H * scale}) rotate(${o.turn})`}>
                  <ellipse rx={rx} ry={ry} fill="transparent" stroke="#000a" strokeWidth={3} style={{ cursor: disabled ? 'default' : 'move' }} />
                  <ellipse rx={rx} ry={ry} fill="none" stroke={on ? '#fff' : '#fff9'} strokeWidth={1.5} strokeDasharray="6 4" pointerEvents="none" />
                  {disabled ? null : <>
                    <line x1={0} y1={-ry} x2={0} y2={-ry - 26} stroke="#fff" strokeWidth={1.5} pointerEvents="none" />
                    {knob('wide', rx, 0, 'ew-resize')}{knob('high', 0, ry, 'ns-resize')}{knob('turn', 0, -ry - 26, 'grab')}
                  </>}
                </g>
              );
            })}
          </svg>
        ) : null}
        {broken ? <p className="llm-settings-error" style={{ position: 'absolute', inset: 8, margin: 0 }}>画像を読み込めませんでした。</p> : null}
      </div>
      <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {slide('拡大', 'zoom', `${view.zoom.toFixed(1)}×`, { min: 0, max: 4, step: 0.01, value: Math.log2(view.zoom), set: (n) => zoomAt(2 ** n / view.zoom, box.width / 2, box.height / 2) })}
        <button type="button" className="llm-settings-btn" data-oval-near disabled={!image} onClick={near}>楕円を大きく表示</button>
        <button type="button" className="llm-settings-btn" data-oval-whole onClick={() => setView(WHOLE)}>全体を表示</button>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}><input type="checkbox" data-oval-ghost checked={ghost} onChange={(e) => setGhost(e.target.checked)} /><span>切り落とす部分をうすく表示</span></label>
      </div>
      {value.ovals.length === 2 ? (
        <div role="group" aria-label="調整する楕円" className="llm-settings-row" style={{ gap: 4 }}>
          {[0, 1].sort((a, b) => value.ovals[a].x - value.ovals[b].x).map((i, place) => <button key={place} type="button" className={`llm-settings-btn${at === i ? ' llm-settings-btn--primary' : ''}`} data-oval-choose={i} aria-pressed={at === i} disabled={disabled} onClick={() => setChosen(i)}>{place ? '右の楕円' : '左の楕円'}</button>)}
        </div>
      ) : null}
      {one ? (
        <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {slide('ぼかし', 'feather', `${Math.round(value.feather * 100)}%`, { min: 0, max: 1, step: 0.01, value: value.feather, set: (n) => onChange({ ...value, feather: n }) })}
          {slide('横位置', 'x', percent(one.x), { min: 0, max: 1, step: 0.001, value: one.x, set: (n) => put(at, { x: n }) })}
          {slide('縦位置', 'y', percent(one.y), { min: 0, max: 1, step: 0.001, value: one.y, set: (n) => put(at, { y: n }) })}
          {slide('幅', 'wide', percent(one.rx * 2), { min: LEAST, max: 0.5, step: 0.001, value: Math.min(0.5, one.rx), set: (n) => put(at, { rx: n }) })}
          {slide('高さ', 'high', percent(one.ry * 2), { min: LEAST, max: 0.5, step: 0.001, value: Math.min(0.5, one.ry), set: (n) => put(at, { ry: n }) })}
          {slide('傾き', 'turn', `${one.turn.toFixed(1)}°`, { min: -90, max: 90, step: 0.5, value: one.turn, set: (n) => put(at, { turn: n }) })}
        </div>
      ) : null}
    </div>
  );
};

import React from 'react';
import { AssetImg } from './AssetImg';
import { RangeInput } from './RangeInput';
import { DraftNumber } from './RightPane/SoundWave';
import { t, useLanguage } from '../i18n/runtime';
import { assetResolver } from '../core/assetResolver';
import { lipsFor } from '../core/faceParts';
import { autoParts } from '../core/liveSprite';
import { pretended, speaks } from '../core/mouth';
import { halves, joined, type Part } from '../core/figure';
import { isStill, STILL, STRENGTHS, strengthOf, UTMOST, type Motion, type PartName, type Strength } from '../core/poise';

const LABELS: Record<Strength, string> = { breath: '呼吸の強さ', head: '首を振る', sway: '髪・袖・裾を揺らす', lean: '体の重心を移す', chest: '胸元を揺らす', hip: '腰まわりを揺らす', mouth: '話すときの口の開き', eye: '目を微小に動かす' };
type Parts = ReadonlyArray<readonly [PartName, string]>;
const PARTS: Parts = [['chestPart', '胸元'], ['hipPart', '腰まわり']], TWO: Parts = [['chestPart', '胸元（左）'], ['chestPart2', '胸元（右）'], ['hipPart', '腰まわり']];
const SOMEWHERE = { chestPart: { x: 0.5, y: 0.43, rx: 0.18, ry: 0.08 }, hipPart: { x: 0.5, y: 0.6, rx: 0.19, ry: 0.09 } };
const cut = (n: number, a = 0) => Math.round(Math.min(1, Math.max(a, n)) * 1000) / 1000;

/** The parts over the picture: the middle is dragged to move one, the knobs to make it wider or higher. */
const PartEditor: React.FC<{ names: Parts; value: Record<PartName, Part>; disabled?: boolean; onChange: (name: PartName, part: Part) => void }> = ({ names, value, disabled, onChange }) => {
  const frame = React.useRef<HTMLDivElement>(null);
  const grip = (name: PartName, what: 'move' | 'wide' | 'high', side = 1) => ({
    'data-part-grip': `${name}-${what}`,
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      const box = frame.current?.getBoundingClientRect();
      if (disabled || !box || e.button) return;
      e.preventDefault(); e.stopPropagation();
      const from = value[name], x = e.clientX, y = e.clientY, to = e.currentTarget;
      to.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const dx = (ev.clientX - x) / box.width, dy = (ev.clientY - y) / box.height;
        onChange(name, what === 'move' ? { ...from, x: cut(from.x + dx), y: cut(from.y + dy) } : what === 'wide' ? { ...from, rx: cut(from.rx + dx * side, 0.02) } : { ...from, ry: cut(from.ry + dy, 0.02) });
      };
      const end = () => { to.removeEventListener('pointermove', move); to.removeEventListener('pointerup', end); to.removeEventListener('pointercancel', end); };
      to.addEventListener('pointermove', move); to.addEventListener('pointerup', end); to.addEventListener('pointercancel', end);
    },
  });
  const knob: React.CSSProperties = { position: 'absolute', width: 16, height: 16, margin: -8, borderRadius: '50%', background: 'var(--fuf-accent)', border: '2px solid #0008', touchAction: 'none' };
  return (
    <div ref={frame} style={{ position: 'absolute', inset: 0 }} aria-hidden="true">
      {names.map(([name, label]) => {
        // Of two halves each is taken hold of on its outer side.
        const p = value[name], two = names === TWO && name !== 'hipPart', side = names === TWO && name === 'chestPart' ? -1 : 1;
        return (
          <React.Fragment key={name}>
            <div {...grip(name, 'move')} style={{ position: 'absolute', left: `${(p.x - p.rx) * 100}%`, top: `${(p.y - p.ry) * 100}%`, width: `${p.rx * 200}%`, height: `${p.ry * 200}%`, borderRadius: '50%', border: '2px dashed #fff', boxShadow: '0 0 0 1px #000a, inset 0 0 0 1px #000a', background: '#0002', cursor: disabled ? 'default' : 'move', touchAction: 'none', display: 'grid', placeItems: 'center', containerType: 'size', color: '#fff', textShadow: '0 0 3px #000, 0 0 3px #000' }}><span style={{ fontSize: 'min(11px, 22cqw, 80cqh)', lineHeight: 1 }}>{two ? (side < 0 ? '左' : '右') : label}</span></div>
            <i {...grip(name, 'wide', side)} style={{ ...knob, left: `${(p.x + p.rx * side) * 100}%`, top: `${p.y * 100}%`, cursor: 'ew-resize' }} />
            <i {...grip(name, 'high')} style={{ ...knob, left: `${p.x * 100}%`, top: `${(p.y + p.ry) * 100}%`, cursor: 'ns-resize' }} />
          </React.Fragment>
        );
      })}
    </div>
  );
};

/** How a character moves in its standing picture, with the picture beside it. */
export const MotionFields: React.FC<{ id: string; actor: any; picture: string; value: Motion; disabled?: boolean; onChange: (next: Motion) => void; children?: React.ReactNode }> = ({ id, actor, picture, value, disabled, onChange: changed, children }) => {
  // Stopped by a version that knew nothing of the eyes: to set something else going does not set them going.
  const onChange = (next: Motion) => changed(Object.keys(next).length && next.eye === undefined && value.eye === undefined && strengthOf(value, 'eye') === 0 ? { ...next, eye: 0 } : next);
  const lang = useLanguage(), key = `${id}:preview`;
  const shoulder = value.shoulder ?? 0.3, waist = value.waist ?? 0.62, own = value.shoulder !== undefined || value.waist !== undefined, two = !!value.chestPart2, placed = !!(value.chestPart || value.hipPart || two), names = two ? TWO : PARTS;
  const line = (at: number): React.CSSProperties => ({ position: 'absolute', left: 0, right: 0, top: `${at * 100}%`, borderTop: '1px dashed var(--fuf-accent)', pointerEvents: 'none' });
  // A figure is known by the work and the character; here only the end of it is.
  const auto = () => { const told = autoParts(key); return told ? { chestPart: round(told.chest), hipPart: round(told.hip) } : SOMEWHERE; };
  // What the author has not placed is shown where it is by itself, and stays free when another part is moved.
  const there = placed ? auto() : SOMEWHERE, wide = halves(there.chestPart);
  const parts: Record<PartName, Part> = { chestPart: value.chestPart ?? (two ? round(wide.left) : there.chestPart), chestPart2: value.chestPart2 ?? round(wide.right), hipPart: value.hipPart ?? there.hipPart };
  const put = (name: PartName, part: Part) => onChange({ ...value, [name]: part });
  // Where that is can be told only once the picture has been read.
  const [, again] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    if (!placed) return;
    let tries = 0;
    const timer = setInterval(() => { if (autoParts(key) || (tries += 1) > 40) { clearInterval(timer); again(); } }, 120);
    return () => clearInterval(timer);
  }, [placed, key, picture]);
  const hasMouth = !!picture && !!lipsFor(actor, picture).open, hush = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => hush.current?.(), []);
  /** The mouth as if it spoke, without a sound. */
  const tryMouth = () => {
    const began = performance.now(), end = speaks({ who: `${assetResolver.workId}:${key}`, speech: () => pretended(), at: () => (performance.now() - began) / 1000 });
    hush.current?.(); hush.current = end;
    setTimeout(end, 3400);
  };
  return (
    <div data-motion-fields className="cast-motion">
      {picture ? (
        <div className="cast-motion-view" data-motion-view>
          <div>
            <AssetImg name={picture} alt="" live={{ id: key, actor, motion: value }} />
            {own ? <><i style={line(shoulder)} /><i style={line(waist)} /></> : null}
            {placed ? <PartEditor names={names} value={parts} disabled={disabled} onChange={put} /> : null}
          </div>
        </div>
      ) : null}
      <div className="cast-motion-values">
        {children}
        <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
          <button type="button" className="llm-settings-btn" data-motion="usual" disabled={disabled || !Object.values(value).some((v) => v !== undefined)} onClick={() => onChange({})}>標準に戻す</button>
          <button type="button" className="llm-settings-btn" data-motion="still" disabled={disabled || isStill(value)} onClick={() => onChange({ ...value, ...STILL })}>すべて止める</button>
        </div>
        <label><input type="checkbox" data-motion="blink" disabled={disabled} checked={value.blink !== false} onChange={(e) => onChange({ ...value, blink: e.target.checked ? undefined : false })} /> まばたきをする（差分のある表情だけ）</label>
        {STRENGTHS.map((name) => {
          const now = strengthOf(value, name);
          return (
            <label key={name} className="cast-field"><span>{LABELS[name]} <b data-i18n-ignore>{Math.round(now * 100)}%</b></span>
              <RangeInput aria-label={LABELS[name]} data-motion={name} disabled={disabled} min={0} max={UTMOST[name]} step={0.05} value={now}
                onChange={(e) => { const v = Math.round(Number(e.target.value) * 100) / 100; onChange({ ...value, [name]: v === strengthOf({ ...value, [name]: undefined }, name) ? undefined : name === 'breath' ? v || false : v }); }} /></label>
          );
        })}
        {hasMouth ? <button type="button" className="llm-settings-btn" data-motion="try-mouth" disabled={strengthOf(value, 'mouth') === 0} onClick={tryMouth}>口の動きを試す</button>
          : <p className="cast-hint">口は、口の差分（_lip1〜_lip3）がある絵だけ、その人物の声に合わせて動きます。</p>}
        <p className="cast-hint">0%で止まります。細い腕も髪と同じように揺れることがあります。気になる人物では「髪・袖・裾」を下げてください。</p>
        <label><input type="checkbox" data-motion="glance" disabled={disabled} checked={value.glance !== false} onChange={(e) => onChange({ ...value, glance: e.target.checked ? undefined : false })} /> ときどき自分から顔の向きを変える</label>
        <label className="cast-field"><span>マウスカーソルの方を向く</span>
          <select data-motion="look" disabled={disabled} value={value.look ?? 'hover'} onChange={(e) => onChange({ ...value, look: e.target.value === 'hover' ? undefined : (e.target.value as Motion['look']) })}>
            <option value="hover">この人物に重なったときだけ</option><option value="all">画面のどこにあっても</option><option value="off">向かない</option>
          </select></label>
        <label><input type="checkbox" data-motion="own" disabled={disabled} checked={own} onChange={(e) => onChange({ ...value, shoulder: e.target.checked ? shoulder : undefined, waist: e.target.checked ? waist : undefined })} /> 動く範囲を自分で決める</label>
        {own ? <>
          <label className="cast-field"><span>肩の高さ <b data-i18n-ignore>{Math.round(shoulder * 100)}%</b></span>
            <RangeInput aria-label="肩の高さ" data-motion="shoulder" disabled={disabled} min={0} max={0.95} step={0.01} value={shoulder} onChange={(e) => { const v = Number(e.target.value); onChange({ ...value, shoulder: v, waist: Math.max(waist, Math.round((v + 0.05) * 100) / 100) }); }} /></label>
          <label className="cast-field"><span>腰の高さ <b data-i18n-ignore>{Math.round(waist * 100)}%</b></span>
            <RangeInput aria-label="腰の高さ" data-motion="waist" disabled={disabled} min={0.05} max={1} step={0.01} value={waist} onChange={(e) => { const v = Number(e.target.value); onChange({ ...value, waist: v, shoulder: Math.min(shoulder, Math.round((v - 0.05) * 100) / 100) }); }} /></label>
          <p className="cast-hint">呼吸では、肩より上が大きく動き、腰に近づくほど小さくなります。首・胸元・腰まわりの位置も、この高さから決まります。</p>
        </> : null}
        <label><input type="checkbox" data-motion="parts" disabled={disabled} checked={placed} onChange={(e) => onChange({ ...value, chestPart: undefined, chestPart2: undefined, hipPart: undefined, ...(e.target.checked ? auto() : {}) })} /> 胸元と腰まわりの位置を自分で決める</label>
        <label><input type="checkbox" data-motion="two" disabled={disabled} checked={two} onChange={(e) => {
          const { left, right } = halves(value.chestPart ?? auto().chestPart);
          onChange({ ...value, ...(e.target.checked ? { chestPart: round(left), chestPart2: round(right) } : { chestPart: round(joined(parts.chestPart, parts.chestPart2)), chestPart2: undefined }) });
        }} /> 胸元を左右に分けて揺らす</label>
        {placed ? <>
          <p className="cast-hint">絵の上の楕円をドラッグすると移動、丸いつまみで大きさが変わります。点線の外は揺れません。</p>
          <p className="cast-hint">範囲に腕や持ち物が入ると、一緒に揺れます。外したいときは、範囲を狭くしてください。</p>
          {names.map(([name, label]) => (
            <div key={name} role="group" aria-label={label} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
              <b style={{ minWidth: 76 }}>{label}</b>
              {([['x', '横の位置'], ['y', '縦の位置'], ['rx', '横の広さ'], ['ry', '縦の広さ']] as const).map(([field, word]) => (
                <label key={field} style={{ display: 'inline-flex', gap: 3, alignItems: 'center' }}><span>{word}</span>
                  <DraftNumber className="llm-settings-input byobu-part-number" aria-label={`${t(label, [], lang)} ${t(word, [], lang)}`} min={field.length > 1 ? 2 : 0} max={100} value={Math.round(parts[name][field] * 100)} apply={(v) => put(name, { ...parts[name], [field]: v / 100 })} /></label>
              ))}
            </div>
          ))}
        </> : null}
      </div>
    </div>
  );
};
const round = (p: Part): Part => ({ x: cut(p.x), y: cut(p.y), rx: cut(p.rx, 0.02), ry: cut(p.ry, 0.02) });

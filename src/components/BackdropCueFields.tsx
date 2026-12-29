import { BACKDROP_DEFAULT_MS, BACKDROP_MAX_MS, type BackdropCue } from '../core/backdrop';
import { t, useLanguage } from '../i18n/runtime';
import './backdropEditor.css';

type Props = {
  /** null: no instruction at all, which is different from "no backdrop". */
  cue: BackdropCue | null;
  images: readonly string[];
  disabled?: boolean;
  /** Wording for "no instruction" and for `reset`, which depend on the layer. */
  noneLabel: string;
  resetLabel: string;
  /** Distinguishes several field groups on one screen (tests, labels). */
  dataKey: string;
  onChange: (cue: BackdropCue | null) => void;
};

/** Operation, image and transition of one backdrop instruction. */
export function BackdropCueFields({ cue, images, disabled = false, noneLabel, resetLabel, dataKey, onChange }: Props) {
  const lang = useLanguage();
  const asset = cue?.op === 'show' ? cue.asset : '';
  const effect = cue
    ? { ...(cue.fx ? { fx: cue.fx } : {}), ...(cue.ms !== undefined ? { ms: cue.ms } : {}) }
    : { fx: 'fade' as const, ms: BACKDROP_DEFAULT_MS };
  const choose = (op: string) => {
    if (op === 'none') onChange(null);
    else if (op === 'show') onChange(images.length ? { op, asset: asset || images[0], ...effect } : null);
    else onChange({ op: op as 'hide' | 'reset', ...effect });
  };
  return (
    <div className="backdrop-fields" data-backdrop-fields={dataKey}>
      <select
        data-backdrop-op={dataKey}
        aria-label={t('背景の動き', undefined, lang)}
        disabled={disabled}
        value={cue?.op ?? 'none'}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="none">{noneLabel}</option>
        <option value="show" disabled={!images.length}>画像を表示・切り替え</option>
        <option value="hide">背景を退場（人物は残す）</option>
        <option value="reset">{resetLabel}</option>
      </select>
      {cue?.op === 'show' && (
        <select
          data-backdrop-asset={dataKey}
          aria-label={t('背景の画像', undefined, lang)}
          disabled={disabled}
          value={asset}
          onChange={(e) => onChange({ ...cue, asset: e.target.value })}
        >
          {!images.includes(asset) && <option value={asset} data-i18n-ignore>{t('{0}（見つかりません）', [asset], lang)}</option>}
          {images.map((name) => <option key={name} value={name} data-i18n-ignore>{name}</option>)}
        </select>
      )}
      {cue && (
        <div className="backdrop-effect">
          <select
            data-backdrop-fx={dataKey}
            aria-label={t('背景の切り替え方', undefined, lang)}
            disabled={disabled}
            value={cue.fx === 'fade' ? 'fade' : 'cut'}
            onChange={(e) => onChange(e.target.value === 'fade'
              ? { ...cue, fx: 'fade', ms: cue.ms ?? BACKDROP_DEFAULT_MS }
              : { ...cue, fx: 'cut' })}
          >
            <option value="fade">フェード</option>
            <option value="cut">即時</option>
          </select>
          {cue.fx === 'fade' && (
            <label>
              <input
                type="number"
                data-backdrop-ms={dataKey}
                aria-label={t('背景の切り替え時間（ミリ秒）', undefined, lang)}
                min={0}
                max={BACKDROP_MAX_MS}
                step={100}
                disabled={disabled}
                value={cue.ms ?? BACKDROP_DEFAULT_MS}
                onChange={(e) => {
                  const ms = Math.round(Number(e.target.value));
                  if (Number.isFinite(ms)) onChange({ ...cue, ms: Math.max(0, Math.min(BACKDROP_MAX_MS, ms)) });
                }}
              />ms
            </label>
          )}
        </div>
      )}
    </div>
  );
}

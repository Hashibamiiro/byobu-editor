import React from 'react';
import { t, useLanguage } from '../../i18n/runtime';
import { AssetImg } from '../AssetImg';

/** The pictures of the work, to pick one from. */
export const AssetChooser: React.FC<{ names: string[]; used: (name: string) => boolean; hint: string; disabled?: boolean; onPick: (name: string) => void; onClose: () => void }> = ({ names, used, hint, disabled, onPick, onClose }) => {
  const lang = useLanguage(), [find, setFind] = React.useState('');
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), shown = names.filter((n) => words.every((w) => n.toLowerCase().includes(w)));
  return (
    <div data-cast-asset-picker className="cast-chooser">
      <div className="cast-chooser-head">
        <span>{hint}</span>
        <button type="button" onClick={onClose}>閉じる</button>
      </div>
      {names.length > 8 ? <input type="search" data-cast-asset-find aria-label="素材の名前で絞り込む" placeholder="素材の名前で絞り込む" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} /> : null}
      {!shown.length ? <p className="cast-hint">{names.length ? 'この名前の画像はありません。' : 'この作品にまだ画像素材がありません。'}</p> : (
        <div className="cast-chooser-grid">
          {shown.map((name) => (
            <button key={name} type="button" disabled={disabled} data-cast-asset={name} data-used={used(name)} title={name} aria-label={t('「{0}」を選ぶ', [name], lang)} onClick={() => onPick(name)}>
              <AssetImg name={name} alt="" style={{ width: '100%', height: 76, objectFit: 'contain' }} showMissingBadge={false} />
              <span data-i18n-ignore>{name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

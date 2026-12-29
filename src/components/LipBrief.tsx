import React, { useMemo, useState } from 'react';
import { lipBrief } from '../core/externalArt';
import { lipsFor, overlayName } from '../core/faceParts';
import { t, useLanguage, type Language } from '../i18n/runtime';
import { ArtBrief, type ArtEdit, type ArtSettings } from './ArtBrief';
import { picturesOf, savePictures } from './BlinkBatch';

/** The request for pictures of a mouth that speaks. */
export const LipBrief: React.FC<{
  actor: any; settings: ArtSettings; setSettings: (s: ArtSettings) => void; notes: string; copy: (text: string) => void; onError: (text: string) => void;
}> = ({ actor, settings, setSettings, notes, copy, onError }) => {
  const lang = useLanguage(), language: Language = settings.language === 'auto' ? lang : settings.language;
  const pictures = useMemo(() => picturesOf(actor), [actor]);
  const [chosen, setChosen] = useState<string[]>(() => pictures.filter((p) => !lipsFor(actor, p.asset).open).map((p) => p.asset));
  const [edit, setEdit] = useState<ArtEdit | null>(null);
  const asked = pictures.filter((p) => chosen.includes(p.asset));
  return (
    <div data-lip-brief style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="llm-settings-field">
        <span>口パクを付ける絵（複数選択可）</span>
        <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {pictures.map((p) => (
            <label key={p.asset} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" data-lip-picture={p.asset} checked={chosen.includes(p.asset)} onChange={(e) => setChosen((list) => (e.target.checked ? [...list, p.asset] : list.filter((x) => x !== p.asset)))} />
              <span data-i18n-ignore title={p.asset}>{p.label}</span>
              {lipsFor(actor, p.asset).open ? <small>登録済み</small> : null}
            </label>
          ))}
        </div>
      </div>
      <ArtBrief lips settings={settings} setSettings={setSettings} source={lipBrief(language, asked.length, notes)} edit={edit} setEdit={setEdit}
        disabled={!asked.length} hasReference={!!asked.length} download={() => void savePictures(asked, onError)} copy={copy} />
      <p className="llm-settings-help" data-lip-next style={{ margin: 0 }}>
        <span>できた画像は、画像サイズを変えずに、口とそのまわりの肌だけを残して透明にしてください。あごの線・頬・髪は含めません。</span>{' '}
        <span>名前の終わりを _lip1（微開）・_lip2（開）・_lip3（円唇）にして、人物管理で取り込みます。</span>
        {asked.length ? <><br /><span data-i18n-ignore>{t('例：{0}', [overlayName(asked[0].asset, 'slight', 'png')], lang)}</span></> : null}
      </p>
    </div>
  );
};

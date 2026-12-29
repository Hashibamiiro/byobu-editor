import React from 'react';
import { db } from '../db/database';
import { RangeInput } from './RangeInput';
import { MAX_NAI_REFERENCES, NAI_REFERENCE_ANLAS, naiReferenceSupport, naiSizeFor, type NaiReferenceKind } from '../core/naiImages';
import { t, useLanguage } from '../i18n/runtime';

export type NaiPicture = { name: string; blob: Blob };
export type NaiSource = NaiPicture & { strength: number; noise: number };
export type NaiReferenceDraft = NaiPicture & { uid: string; kind: NaiReferenceKind; sameOutfit: boolean; strength: number; fidelity: number };

const KINDS: ReadonlyArray<[NaiReferenceKind, string]> = [
  ['character&style', '人物と画風'], ['character', '人物'], ['style', '画風'], ['costume', '衣装'],
];

const Thumb: React.FC<{ blob: Blob }> = ({ blob }) => {
  const [url, setUrl] = React.useState('');
  React.useEffect(() => {
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url ? <img src={url} alt="" style={{ width: 56, height: 72, objectFit: 'contain', borderRadius: 6, background: 'var(--fuf-surface)', flexShrink: 0 }} /> : null;
};

const Slider: React.FC<{ label: string; mark: string; value: number; max: number; step?: number; disabled?: boolean; change: (n: number) => void }> = ({ label, mark, value, max, step = 0.05, disabled, change }) => (
  <label className="llm-settings-field" style={{ flex: '1 1 130px', minWidth: 0 }}>
    <span>{label} <b data-i18n-ignore>{value.toFixed(2)}</b></span>
    <RangeInput aria-label={label} {...{ [`data-nai-${mark}`]: '' }} min={0} max={max} step={step} value={value} disabled={disabled} onChange={(e) => change(Number(e.target.value))} />
  </label>
);

/** From the materials of the work, a file, or the pictures made before (dropped here). */
const Pick: React.FC<{ mark: string; label: string; cartridgeId: string; workImages: string[]; disabled?: boolean; fromHistory?: (id: string) => { blob: Blob; label: string } | null; onPick: (p: NaiPicture) => void; onError: (s: string) => void }> = ({ mark, label, cartridgeId, workImages, disabled, fromHistory, onPick, onError }) => {
  const file = React.useRef<HTMLInputElement>(null);
  const take = async (picture: NaiPicture | null) => {
    if (!picture) return;
    // Told apart here, not after a request that costs something.
    try { (await createImageBitmap(picture.blob)).close(); } catch { onError(t('画像「{0}」を読み込めませんでした。', [picture.name])); return; }
    onError('');
    onPick(picture);
  };
  return (
    <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 6 }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault(); e.stopPropagation();
        if (disabled) return;
        const made = fromHistory?.(e.dataTransfer.getData('application/x-byobu-gen-history'));
        const f = e.dataTransfer.files?.[0];
        void take(made ? { name: made.label, blob: made.blob } : f ? { name: f.name, blob: f } : null);
      }}>
      <select className="llm-settings-select" aria-label={label} {...{ [`data-nai-pick-${mark}`]: '' }} style={{ flex: '1 1 160px', minWidth: 0 }} value="" disabled={disabled}
        onChange={(e) => {
          const name = e.target.value;
          void db.assets.get([cartridgeId, name]).then((row) => take(row ? { name, blob: row.blob } : null), () => onError(t('画像「{0}」を読み込めませんでした。', [name])));
        }}>
        <option value="">{label}</option>
        {workImages.map((n) => <option key={n} value={n} data-i18n-ignore>{n}</option>)}
      </select>
      <button type="button" className="llm-settings-btn" disabled={disabled} onClick={() => file.current?.click()}>ファイル選択</button>
      <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,image/avif" {...{ [`data-nai-file-${mark}`]: '' }}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void take(f ? { name: f.name, blob: f } : null); }} />
    </div>
  );
};

let seq = 1;

export const NaiImagePanel: React.FC<{
  model: string; cartridgeId: string; workImages: string[];
  source: NaiSource | null; setSource: (s: NaiSource | null) => void;
  references: NaiReferenceDraft[]; setReferences: (change: (list: NaiReferenceDraft[]) => NaiReferenceDraft[]) => void;
  setSize: (size: string) => void;
  fromHistory?: (id: string) => { blob: Blob; label: string } | null;
  onError: (s: string) => void;
}> = ({ model, cartridgeId, workImages, source, setSource, references, setReferences, setSize, fromHistory, onError }) => {
  const lang = useLanguage();
  const support = naiReferenceSupport(model);
  // Only those that are sent are paid for.
  const sent = support ? references.filter((r) => support === 'v5' || r.kind !== 'costume').length : 0;
  const pick = { cartridgeId, workImages, fromHistory, onError };
  const patch = (uid: string, change: Partial<NaiReferenceDraft>) => setReferences((list) => list.map((r) => (r.uid === uid ? { ...r, ...change } : r)));
  const row: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'flex-start', border: '1px solid var(--fuf-border)', borderRadius: 8, padding: 8, minWidth: 0 };
  const name: React.CSSProperties = { fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 80px', minWidth: 0 };
  return (
    <div className="llm-settings-card" data-nai-images style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      <strong style={{ fontSize: 13 }}>元にする画像（i2i）</strong>
      {source ? (
        <div style={row} data-nai-source>
          <Thumb blob={source.blob} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <span data-i18n-ignore title={source.name} style={name}>{source.name}</span>
              <button type="button" className="llm-settings-btn" data-nai-source-off onClick={() => setSource(null)}>外す</button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <Slider label="変化の強さ" mark="strength" value={source.strength} max={0.99} step={0.01} change={(n) => setSource({ ...source, strength: Math.max(0.01, n) })} />
              <Slider label="ノイズ" mark="noise" value={source.noise} max={0.99} step={0.01} change={(noise) => setSource({ ...source, noise })} />
            </div>
          </div>
        </div>
      ) : (
        <Pick {...pick} mark="source" label="元の画像を選ぶ" onPick={(p) => {
          setSource({ ...p, strength: 0.7, noise: 0 });
          void createImageBitmap(p.blob).then((b) => { setSize(naiSizeFor(b.width, b.height)); b.close(); }).catch(() => {});
        }} />
      )}
      <p className="llm-settings-help" style={{ margin: 0 }}>{source ? '強さが小さいほど元の画像に近くなります。サイズは元の画像の形に合わせました。' : '選んだ画像を下絵にして描き直します。'}</p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between' }}>
        <strong style={{ fontSize: 13 }}>精密画像参照</strong>
        {sent ? <span data-nai-reference-cost data-i18n-ignore style={{ fontSize: 12 }}>{t('1枚生成するごとに +{0} Anlas（Opusでもかかります）', [sent * NAI_REFERENCE_ANLAS], lang)}</span> : null}
      </div>
      {!support ? <p className="llm-settings-help" data-nai-reference-none style={{ margin: 0 }}>精密画像参照は、V4.5とV5のモデルで使えます。</p> : null}
      {references.map((r) => {
        const useless = support === 'v4.5' && r.kind === 'costume';
        return (
          <div key={r.uid} style={{ ...row, opacity: support ? 1 : 0.5 }} data-nai-reference>
            <Thumb blob={r.blob} />
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span data-i18n-ignore title={r.name} style={name}>{r.name}</span>
                <select className="llm-settings-select" aria-label="参照する内容" data-nai-reference-kind style={{ width: 'auto' }} value={r.kind}
                  onChange={(e) => { const kind = e.target.value as NaiReferenceKind; patch(r.uid, { kind, sameOutfit: kind === 'character&style' }); }}>
                  {KINDS.filter(([k]) => support !== 'v4.5' || k !== 'costume' || r.kind === k).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
                <button type="button" className="llm-settings-btn" data-nai-reference-off onClick={() => setReferences((list) => list.filter((x) => x.uid !== r.uid))}>外す</button>
              </div>
              {useless ? <span className="llm-settings-error" style={{ margin: 0 }}>衣装の参照はV5だけで使えます。このモデルでは送りません。</span> : null}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Slider label="参照の強さ" mark="reference-strength" value={Math.min(r.strength, support === 'v5' ? 5 : 1)} max={support === 'v5' ? 5 : 1} change={(strength) => patch(r.uid, { strength })} />
                {support === 'v4.5' ? <Slider label="忠実度" mark="reference-fidelity" value={r.fidelity} max={1} change={(fidelity) => patch(r.uid, { fidelity })} /> : null}
              </div>
              {support === 'v5' && (r.kind === 'character' || r.kind === 'character&style') ? (
                <label style={{ fontSize: 12 }}><input type="checkbox" data-nai-reference-outfit checked={r.sameOutfit} onChange={(e) => patch(r.uid, { sameOutfit: e.target.checked })} /> 衣装も同じにする</label>
              ) : null}
            </div>
          </div>
        );
      })}
      {references.length < MAX_NAI_REFERENCES ? (
        <Pick {...pick} mark="reference" label="参照する画像を足す" disabled={!support}
          onPick={(p) => setReferences((list) => [...list, { ...p, uid: `nai_ref_${seq++}`, kind: 'character&style', sameOutfit: true, strength: 1, fidelity: 1 }].slice(0, MAX_NAI_REFERENCES) as NaiReferenceDraft[])} />
      ) : null}
    </div>
  );
};

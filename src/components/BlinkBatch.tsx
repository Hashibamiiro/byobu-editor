import React, { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/database';
import { useViewerStore } from '../store/useViewerStore';
import { changeKept, useKept } from '../store/studioDraft';
import { assetResolver } from '../core/assetResolver';
import { guessBlink } from '../core/castManager';
import { blinkBrief } from '../core/externalArt';
import { blinkName, blinksFor, blinkState, coverageOf, facesOn, isFacePart, layFace, type BlinkState } from '../core/faceParts';
import { convertImageBlob } from '../core/imageGenClient';
import { BLINK_TUNE, changeOf, tunePatch, type Tune } from '../core/patchTune';
import { t, useLanguage, type Language } from '../i18n/runtime';
import { ArtBrief, type ArtEdit, type ArtSettings } from './ArtBrief';

/** What is done to patches from elsewhere, so that they fit the picture they go on. */
export const TuneChoice: React.FC<{ value: Tune; onChange: (next: Tune) => void; disabled?: boolean }> = ({ value, onChange, disabled }) => (
  <div data-tune className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 10, fontSize: 12 }}>
    {([['bright', '明るさを立ち絵に合わせる'], ['soft', '縁をなじませる'], ['solid', '半透明をなくす']] as const).map(([key, label]) => (
      <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <input type="checkbox" data-tune-option={key} disabled={disabled} checked={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} />
        <span>{label}</span>
      </label>
    ))}
  </div>
);

export type Picture = { asset: string; label: string };
type Eyes = { uid: string; picture: string; state: BlinkState; file: File; made: Blob; seen: Blob; url: string; whole: boolean };
/** Their addresses are let go when the window is closed. */
const REMADE = { wake: (list: Eyes[]): Eyes[] => list.map((e) => ({ ...e, url: URL.createObjectURL(e.seen) })) };

/** Every picture of a character that eyes can be laid on, once. */
export function picturesOf(actor: any): Picture[] {
  const out = new Map<string, string>();
  const add = (asset: unknown, label: string) => { if (typeof asset === 'string' && asset && !out.has(asset)) out.set(asset, label); };
  for (const [key, asset] of Object.entries({ ...(actor?.sprites ?? {}), ...(actor?.expressions ?? {}) })) add(asset, key);
  for (const k of ['outfits', 'outfit', 'costume']) for (const [key, asset] of Object.entries(actor?.[k] ?? {})) {
    add(asset, key);
    if (typeof asset === 'string') for (const f of facesOn(actor, asset)) add(f.name, `${key} / ${f.key}`);
  }
  return [...out].map(([asset, label]) => ({ asset, label }));
}

async function shownOf(asset: string): Promise<Blob> { const blob = await assetResolver.pictureOf(asset); if (!blob) throw Error(t('素材「{0}」が見つかりません。', [asset])); return blob; }
/** The pictures as they are shown, to be given along with a request. */
export async function savePictures(pictures: ReadonlyArray<Picture>, onError: (text: string) => void): Promise<void> {
  try {
    for (const p of pictures) {
      const blob = await shownOf(p.asset), a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${p.asset.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_patch$/i, '')}.${blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
      await new Promise((r) => setTimeout(r, 150));
    }
  } catch (err) { onError(err instanceof Error ? err.message : '画像を保存できませんでした。'); }
}

/** Asks for pictures of closed and half closed eyes, takes them in, and gives them to the character. */
export const BlinkBatch: React.FC<{
  workId: string; actor: { id: string; name: string; actor: any };
  settings: ArtSettings; setSettings: (s: ArtSettings) => void; notes: string; saveFormat: 'webp' | 'png';
  copy: (text: string) => void; onStatus: (text: string) => void; onError: (text: string) => void; onSaved: (names: string[]) => void;
}> = ({ workId, actor, settings, setSettings, notes, saveFormat, copy, onStatus, onError, onSaved }) => {
  const lang = useLanguage(), language: Language = settings.language === 'auto' ? lang : settings.language;
  const pictures = useMemo(() => picturesOf(actor.actor), [actor.actor]);
  const without = () => pictures.filter((p) => !blinksFor(actor.actor, p.asset).closed).map((p) => p.asset);
  const [chosen, setChosen] = useState<string[]>(without);
  const keptAs = `blink.${actor.id}`, [eyes, setEyes] = useKept<Eyes[]>(workId, keptAs, [], REMADE);
  const [tune, setTune] = useState<Tune>(BLINK_TUNE);
  const [edit, setEdit] = useState<ArtEdit | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null), kept = useRef(eyes), here = useRef(true);
  useEffect(() => { kept.current = eyes; }, [eyes]);
  useEffect(() => { here.current = true; return () => { here.current = false; setTimeout(() => { if (!here.current) for (const e of kept.current) URL.revokeObjectURL(e.url); }); }; }, []);

  const asked = pictures.filter((p) => chosen.includes(p.asset));
  const labelOf = (asset: string) => pictures.find((p) => p.asset === asset)?.label ?? asset;
  const fit = async (e: Pick<Eyes, 'picture' | 'file' | 'whole'>, how: Tune) => {
    const shown = await shownOf(e.picture), made = await tunePatch(e.file, shown, how), seen = await layFace(shown, made);
    return { made, seen, url: URL.createObjectURL(seen) };
  };
  /** Makes some of them anew; what was there stays until all are done. */
  const remake = async (next: Eyes[], how: Tune, changed: (e: Eyes) => boolean) => {
    setBusy(true); onError('');
    try {
      const done = await Promise.all(next.map(async (e) => (changed(e) ? { ...e, ...(await fit(e, how)) } : e)));
      if (!here.current) { for (const e of done) if (changed(e)) URL.revokeObjectURL(e.url); return; }
      const used = new Set(done.map((e) => e.url));
      for (const e of kept.current) if (!used.has(e.url)) URL.revokeObjectURL(e.url);
      setEyes(done);
    } catch (err) {
      if (here.current) onError(err instanceof Error ? err.message : '画像を読み込めませんでした。');
    } finally {
      if (here.current) setBusy(false);
    }
  };

  const take = async (files: File[]) => {
    if (!files.length || busy) return;
    setBusy(true); onError(''); onStatus('');
    try {
      const taken = new Set(kept.current.map((e) => `${e.picture}\n${e.state}`)), broken: string[] = [], misfits: string[] = [];
      const free = (p: string, s: BlinkState) => !taken.has(`${p}\n${s}`);
      const add: Array<Pick<Eyes, 'picture' | 'state' | 'file' | 'whole'> & { told: boolean }> = [];
      for (const file of files) {
        const seen = await coverageOf(file).catch(() => null);
        if (!seen) { broken.push(file.name); continue; }
        // The file name tells it, or else the order in which they were asked for: closed, then half closed.
        const named = guessBlink(file.name, actor.id), byName = named && pictures.find((p) => p.label.toLowerCase() === named.expression.toLowerCase());
        const order = [...asked, ...pictures.filter((p) => !asked.includes(p))];
        const spot = byName && free(byName.asset, named.state) ? { picture: byName.asset, state: named.state }
          : order.flatMap((p) => (['closed', 'half'] as const).map((state) => ({ picture: p.asset, state }))).find((s) => free(s.picture, s.state));
        if (!spot) break;
        const below = await coverageOf(await shownOf(spot.picture));
        if (Math.abs(Math.log((seen.width / seen.height) / (below.width / below.height))) >= 0.02) { misfits.push(file.name); continue; }
        taken.add(`${spot.picture}\n${spot.state}`);
        add.push({ ...spot, file, whole: seen.share > below.share * 0.6, told: !!blinkState(file.name) });
      }
      // Of two that came without a name, the one that changes more is the closed one.
      for (const p of new Set(add.map((e) => e.picture))) {
        const pair = add.filter((e) => e.picture === p && !e.told), closed = pair.find((e) => e.state === 'closed'), half = pair.find((e) => e.state === 'half');
        if (!closed || !half) continue;
        const shown = await shownOf(p);
        if (await changeOf(half.file, shown) > await changeOf(closed.file, shown)) { closed.state = 'half'; half.state = 'closed'; }
      }
      const made: Eyes[] = [];
      for (const { told: _, ...e } of add) made.push({ ...e, uid: `eyes_${crypto.randomUUID?.() ?? Math.random()}`, ...(await fit(e, tune)) });
      if (!here.current) { for (const e of made) URL.revokeObjectURL(e.url); return; }
      setEyes((all) => [...all, ...made]);
      if (made.length) onStatus(t('まばたき差分 {0} 件を読み込みました。', [made.length]));
      const said = [broken.length ? t('画像として読み込めませんでした：{0}', [broken.join('、')]) : '', misfits.length ? t('立ち絵と縦横比が違うため、重ねる位置が分かりません：{0}', [misfits.join('、')]) : ''].filter(Boolean);
      if (said.length) onError(said.join(' '));
    } catch (err) {
      if (here.current) onError(err instanceof Error ? err.message : '画像を読み込めませんでした。');
    } finally {
      if (here.current) setBusy(false);
    }
  };

  const move = (one: Eyes, picture: string, state: BlinkState) => {
    // The one that had the place takes the other in exchange.
    const next = eyes.map((e) => (e.uid === one.uid ? { ...e, picture, state } : e.picture === picture && e.state === state ? { ...e, picture: one.picture, state: one.state } : e));
    void remake(next, tune, (e) => eyes.find((x) => x.uid === e.uid)!.picture !== e.picture);
  };
  const lonely = [...new Set(eyes.map((e) => e.picture))].filter((p) => !eyes.some((e) => e.picture === p && e.state === 'closed') && !blinksFor(actor.actor, p).closed);

  const save = async () => {
    if (busy || !eyes.length) return;
    const work = useViewerStore.getState().activeCartridge;
    if (work?.id !== workId) return;
    setBusy(true); onError(''); onStatus('');
    try {
      const assets: Array<{ name: string; blob: Blob; mime: string }> = [];
      for (const e of eyes) {
        // AVIF is smaller than anything that could be made of it here.
        const blob = /^image\/(avif|webp)$/.test(e.made.type) ? e.made : await convertImageBlob(e.made, saveFormat);
        assets.push({ name: blinkName(e.picture, e.state, blob.type.split('/')[1].replace('jpeg', 'jpg')), blob, mime: blob.type });
      }
      const a = actor.actor;
      await useViewerStore.getState().saveCastActor(actor.id, {
        name: actor.name, slot: typeof a.slot === 'number' ? a.slot : 1, voice: typeof a.voice === 'string' ? a.voice : '',
        expressions: { ...(a.sprites ?? {}), ...(a.expressions ?? {}) }, faces: assets.map((x) => x.name),
      }, assets, work);
      onSaved((await db.assets.where('cartridgeId').equals(workId).primaryKeys()).map((k) => k[1]).filter((n) => blinkState(n)));
      const given = new Set(eyes.map((e) => e.uid)), done = new Set(eyes.map((e) => e.picture));
      // Also when the window has been closed meanwhile: they would be offered again.
      changeKept<Eyes[]>(workId, keptAs, (all) => all.filter((e) => !given.has(e.uid)));
      if (!here.current) return;
      for (const e of eyes) URL.revokeObjectURL(e.url);
      setChosen((list) => list.filter((p) => !done.has(p)));
      onStatus(t('{0} にまばたき差分を {1} 件登録しました。', [actor.name, assets.length]));
    } catch (err) {
      if (here.current) onError(err instanceof Error ? err.message : 'まばたき差分を登録できませんでした。');
    } finally {
      if (here.current) setBusy(false);
    }
  };

  return (
    <div data-blink-batch style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="llm-settings-field">
        <span>まばたきを付ける絵（複数選択可）</span>
        <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {pictures.map((p) => (
            <label key={p.asset} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" data-blink-picture={p.asset} checked={chosen.includes(p.asset)} onChange={(e) => setChosen((list) => (e.target.checked ? [...list, p.asset] : list.filter((x) => x !== p.asset)))} />
              <span data-i18n-ignore title={p.asset}>{p.label}</span>
              {blinksFor(actor.actor, p.asset).closed ? <small>登録済み</small> : null}
            </label>
          ))}
        </div>
      </div>
      <ArtBrief blink settings={settings} setSettings={setSettings} source={blinkBrief(language, asked.length, notes)} edit={edit} setEdit={setEdit}
        disabled={!asked.length} hasReference={!!asked.length} download={() => void savePictures(asked, onError)} copy={copy} />
      <TuneChoice value={tune} disabled={busy} onChange={(next) => { setTune(next); if (eyes.length) void remake(eyes, next, () => true); }} />
      <div className="llm-settings-row">
        <button type="button" className="llm-settings-btn" disabled={busy || !pictures.length} onClick={() => input.current?.click()}>まばたき差分を取り込む</button>
        <input ref={input} data-blink-input type="file" accept="image/png,image/jpeg,image/webp,image/avif" multiple hidden onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void take(files); }} />
        {eyes.length ? <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-blink-save disabled={busy} onClick={() => void save()}>{busy ? '処理中…' : t('{0} 件を人物へ登録', [eyes.length], lang)}</button> : null}
      </div>
      {lonely.length ? <p className="llm-settings-help" data-blink-lonely style={{ margin: 0 }}>閉じた目の差分がない絵では、まばたきしません：<span data-i18n-ignore>{lonely.map(labelOf).join('、')}</span></p> : null}
      {eyes.length ? (
        <div className="byobu-card-grid">
          {eyes.map((e) => (
            <div key={e.uid} data-blink-card={e.state} data-picture={e.picture} className="byobu-board-card" style={{ padding: 8, gap: 6 }}>
              <div style={{ height: 170, overflow: 'hidden' }}><img src={e.url} alt="" title={e.file.name} style={{ width: '100%', height: isFacePart(e.picture) || !e.whole ? 340 : 170, objectFit: 'contain', objectPosition: 'top' }} /></div>
              <select className="llm-settings-select" aria-label="重ねる絵" disabled={busy} value={e.picture} onChange={(ev) => move(e, ev.target.value, e.state)}>
                {pictures.map((p) => <option key={p.asset} value={p.asset} data-i18n-ignore>{p.label}</option>)}
              </select>
              <select className="llm-settings-select" aria-label="目の状態" data-blink-state disabled={busy} value={e.state} onChange={(ev) => move(e, e.picture, ev.target.value as BlinkState)}>
                <option value="half">半分閉じた目</option>
                <option value="closed">閉じた目</option>
              </select>
              {e.whole ? <small className="llm-settings-error">顔以外も描かれています。まばたきのたびに全身がちらつくことがあります。</small> : null}
              <button type="button" className="llm-settings-btn" disabled={busy} onClick={() => { URL.revokeObjectURL(e.url); setEyes((all) => all.filter((x) => x.uid !== e.uid)); }}>取り消す</button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/database';
import { useViewerStore } from '../store/useViewerStore';
import { asItIs, changeKept, useKept } from '../store/studioDraft';
import { assetResolver } from '../core/assetResolver';
import { guessOverlay } from '../core/castManager';
import { blinkBrief, lipBrief } from '../core/externalArt';
import { blinksFor, coverageOf, facesOn, isFacePart, layFace, lipsFor, overlayName, overlayState, poseOf, type OverlayState } from '../core/faceParts';
import { convertImageBlob } from '../core/imageGenClient';
import { eyesOf } from '../core/figure';
import { NOTHING, alphaOf, areaOf, around, belowBrow, changedBox, cutAlready, cutOvals, cutTold, losesMuch, withinFace, type Cut, type Oval } from '../core/ovalCut';
import { BLINK_TUNE, changeOf, diffOf, tunePatch, type Tune } from '../core/patchTune';
import { t, useLanguage, type Language } from '../i18n/runtime';
import { ArtBrief, type ArtEdit, type ArtSettings } from './ArtBrief';
import { CopyButton, type Copied } from './CopyButton';
import { AS_IT_IS, BLANK, CutDesk, FACE, useHanded, copyPicture, nearTo, useCuts, type Side } from './CutDesk';

/** What is done to patches from elsewhere, so that they fit the picture they go on. */
export const TuneChoice: React.FC<{ value: Tune; onChange: (next: Tune) => void; disabled?: boolean; without?: keyof Tune }> = ({ value, onChange, disabled, without }) => (
  <div data-tune className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 10, fontSize: 12 }}>
    {([['bright', '明るさを立ち絵に合わせる'], ['soft', '縁をなじませる'], ['solid', '半透明をなくす']] as const).filter(([key]) => key !== without).map(([key, label]) => (
      <label key={key} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <input type="checkbox" data-tune-option={key} disabled={disabled} checked={value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.checked })} />
        <span>{label}</span>
      </label>
    ))}
  </div>
);

export type Picture = { asset: string; label: string };
export type OverlayKind = 'blink' | 'lips';
/**
 * `cut` and `tuned` tell how it was made, to see when that has changed. `ready`: it has been cut out already and is used as it is.
 * `empty`: nothing of it lies within the ovals. `less`: a small picture of which much is cut away.
 */
type Eyes = { uid: string; picture: string; state: OverlayState; file: File; made: Blob; seen: Blob; url: string; whole: boolean; ready: boolean; cut: string; tuned: string; empty: boolean; less: boolean };
/**
 * What is given away. The whole face comes back in the same light and colours; the eyes alone get a little darker.
 * What is used of it is cut out afterwards.
 */
type Give = 'face' | 'part' | 'whole';
/** Where they are in most standing pictures; to be moved from there. */
const EYES: Oval[] = [0.44, 0.6].map((x) => ({ x, y: 0.18, rx: 0.08, ry: 0.036, turn: 0 })), MOUTH: Oval = { x: 0.52, y: 0.253, rx: 0.056, ry: 0.032, turn: 0 };
const KINDS: Record<OverlayKind, {
  /** In the order they are asked for. `main`: without it nothing moves. */
  states: ReadonlyArray<OverlayState>; main: OverlayState; start: Cut;
  has: (actor: any, picture: string) => boolean; brief: typeof blinkBrief;
  words: Record<'pictures' | 'take' | 'taken' | 'saved' | 'failed' | 'lonely' | 'whole' | 'state', string>; names: Partial<Record<OverlayState, string>>;
}> = {
  blink: {
    states: ['closed', 'half'], main: 'closed', start: { ovals: EYES, feather: 0.3 }, has: (a, p) => !!blinksFor(a, p).closed, brief: blinkBrief,
    words: { pictures: 'まばたきを付ける絵（複数選択可）', take: 'まばたき差分を取り込む', taken: 'まばたき差分 {0} 件を読み込みました。', saved: '{0} にまばたき差分を {1} 件登録しました。', failed: 'まばたき差分を登録できませんでした。', lonely: '閉じた目の差分がない絵では、まばたきしません：', whole: '顔以外も描かれています。まばたきのたびに全身がちらつくことがあります。', state: '目の状態' },
    names: { half: '半分閉じた目', closed: '閉じた目' },
  },
  lips: {
    states: ['slight', 'open', 'round'], main: 'open', start: { ovals: [MOUTH], feather: 0.4 }, has: (a, p) => !!lipsFor(a, p).open, brief: lipBrief,
    words: { pictures: '口パクを付ける絵（複数選択可）', take: '口パク差分を取り込む', taken: '口パク差分 {0} 件を読み込みました。', saved: '{0} に口パク差分を {1} 件登録しました。', failed: '口パク差分を登録できませんでした。', lonely: '開いた口の差分がない絵では、口が動きません：', whole: '口元以外も描かれています。話すたびに全身がちらつくことがあります。', state: '口の形' },
    names: { slight: '少し開いた口', open: '開いた口', round: 'すぼめた口' },
  },
};
/** Two ovals where there was one, and back. */
const split = ({ ovals: [o], feather }: Cut): Cut => ({ feather, ovals: [-1, 1].map((side) => ({ ...o, x: Math.min(1, Math.max(0, o.x + side * o.rx * 0.52)), rx: o.rx * 0.46, ry: o.ry * 0.7 })) });
const join = ({ ovals: [a, b], feather }: Cut): Cut => { const from = Math.min(a.x - a.rx, b.x - b.rx), to = Math.max(a.x + a.rx, b.x + b.rx); return { feather, ovals: [{ x: (from + to) / 2, y: (a.y + b.y) / 2, rx: (to - from) / 2, ry: Math.max(a.ry, b.ry) / 0.7 + Math.abs(a.y - b.y) / 2, turn: (a.turn + b.turn) / 2 }] }; };
/** The ovals for what a picture that came back has changed in the face: around each eye, or the mouth. */
async function placeOvals(kind: OverlayKind, file: Blob, shown: Blob, face: Cut, feather: number): Promise<Cut | null> {
  const { diff, lighter, w, h } = await diffOf(file, shown), seen = withinFace(diff, w, h, face, kind === 'lips');
  if (kind === 'lips') { const box = changedBox(seen, w, h); return box && { feather, ovals: [around(box, feather)] }; }
  const eyes = eyesOf(seen, w, h);
  if (!eyes) return null;
  // Of both the larger size: the lashes at the outer end are too thin to be told.
  const both = [eyes.L, eyes.R].flatMap((e) => (e ? [e] : [])), sizes = both.map((e) => around(e, feather)), rx = Math.max(...sizes.map((o) => o.rx)), ry = Math.max(...sizes.map((o) => o.ry));
  return { feather, ovals: both.map((e, i) => belowBrow({ ...sizes[i], rx, ry }, e, seen, lighter, w, h)) };
}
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
export async function savePictures(pictures: ReadonlyArray<Picture>, onError: (text: string) => void, change: (blob: Blob, picture: string) => Blob | Promise<Blob> = (b) => b, handed?: (picture: string) => void): Promise<void> {
  try {
    for (const p of pictures) {
      const blob = await change(await shownOf(p.asset), p.asset), a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${p.asset.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_patch$/i, '')}.${blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png'}`;
      a.click();
      handed?.(p.asset);
      setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
      await new Promise((r) => setTimeout(r, 150));
    }
  } catch (err) { onError(err instanceof Error ? err.message : '画像を保存できませんでした。'); }
}

/** Cuts out the eyes or the mouth, asks for others of them, takes them in, and gives them to the character. */
export const BlinkBatch: React.FC<{
  kind: OverlayKind; workId: string; actor: { id: string; name: string; actor: any };
  settings: ArtSettings; setSettings: (s: ArtSettings) => void; notes: string; saveFormat: 'webp' | 'png';
  copy: (text: string) => Promise<Copied>; onStatus: (text: string) => void; onError: (text: string) => void; onSaved: (names: string[]) => void;
  /** While pictures are taken in or registered: another character or kind would leave them behind. */
  onHeld: (held: boolean) => void;
}> = ({ kind, workId, actor, settings, setSettings, notes, saveFormat, copy, onStatus, onError, onSaved, onHeld }) => {
  const lang = useLanguage(), language: Language = settings.language === 'auto' ? lang : settings.language;
  const { states, main, start, has, brief, words, names } = KINDS[kind];
  const pictures = useMemo(() => picturesOf(actor.actor), [actor.actor]);
  const without = () => pictures.filter((p) => !has(actor.actor, p.asset)).map((p) => p.asset);
  // One at a time: of several pictures asked for at once the services make worse ones, and only one can be copied.
  const [chosen, setChosen] = useState<string[]>(() => without().slice(0, 1));
  const keptAs = `${kind}.${actor.id}`, [eyes, setEyes] = useKept<Eyes[]>(workId, keptAs, [], REMADE);
  const [tune, setTune] = useKept<Tune>(workId, `${kind}.tune`, BLINK_TUNE, asItIs);
  const [give, setGive] = useKept<Give>(workId, 'cut.give', 'face', asItIs);
  const faces = useCuts(workId, 'face.cuts', actor.id), cuts = useCuts(workId, `${kind}.cuts`, actor.id), handed = useHanded(workId, actor.id);
  const [cutting, setCutting] = useKept<boolean>(workId, `${kind}.cutting`, true, asItIs);
  const cutFor = (picture: string): Cut => cuts.of(picture) ?? start;
  const faceFor = (picture: string): Cut => faces.of(picture) ?? FACE;
  // Ovals that were placed by the picture that comes second: the main one places them anew.
  const [autos, setAutos] = useKept<Record<string, string>>(workId, `${kind}.autos`, {}, asItIs);
  const keyOf = (e: Pick<Eyes, 'picture' | 'ready'>) => (cutting && !e.ready ? JSON.stringify(cutFor(e.picture)) : ''), tuning = JSON.stringify(tune);
  /** Not made the way it is to be used now. */
  const stale = (e: Eyes) => e.cut !== keyOf(e) || e.tuned !== tuning;
  const [looked, setLooked] = useState(''), [desk, setDesk] = useState<Side>(eyes.length ? 'use' : 'give');
  const [edit, setEdit] = useState<ArtEdit | null>(null);
  const [busy, setBusy] = useState(false), [saving, setSaving] = useState(false), [taking, setTaking] = useState(false);
  // Chosen while something was being made.
  const [later, setLater] = useState<File[]>([]), holds = taking || saving || later.length > 0;
  useEffect(() => { onHeld(holds); return () => onHeld(false); }, [holds]);
  const input = useRef<HTMLInputElement>(null), kept = useRef(eyes), here = useRef(true);
  useEffect(() => { kept.current = eyes; }, [eyes]);
  useEffect(() => { here.current = true; return () => { here.current = false; setTimeout(() => { if (!here.current) for (const e of kept.current) URL.revokeObjectURL(e.url); }); }; }, []);

  /** What paints no more than this may be the eyes or the mouth alone. */
  const smallFor = (picture: string) => Math.max(areaOf(start), areaOf(faceFor(picture)) * 0.62);
  const asked = pictures.filter((p) => chosen.includes(p.asset));
  const labelOf = (asset: string) => pictures.find((p) => p.asset === asset)?.label ?? asset;
  const fit = async (e: Pick<Eyes, 'picture' | 'file' | 'ready'>, how: Tune, by: Cut = cutFor(e.picture)) => {
    // The brightness first: it is told from what lies around the eyes. The ovals make the edge.
    const shown = await shownOf(e.picture), cut = cutting && !e.ready ? JSON.stringify(by) : '', tuned = await tunePatch(e.file, shown, cut ? { ...how, soft: false } : how);
    const { blob: made, filled, lost, painted } = cut ? await cutTold(tuned, by) : { blob: tuned, filled: 1, lost: 0, painted: 1 }, seen = await layFace(shown, made);
    return { made, seen, url: URL.createObjectURL(seen), cut, tuned: JSON.stringify(how), empty: filled < NOTHING, less: losesMuch(lost, painted, smallFor(e.picture)) };
  };
  /** Makes some of them anew; what was there stays until all are done. */
  const renew = async (next: Eyes[], changed: (e: Eyes) => boolean): Promise<Eyes[] | null> => {
    const fitted = await Promise.allSettled(next.map(async (e) => (changed(e) ? { ...e, ...(await fit(e, tune)) } : e)));
    const failed = fitted.find((r) => r.status === 'rejected'), done = fitted.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (failed || !here.current) {
      const before = new Set(next.map((e) => e.url));
      for (const e of done) if (!before.has(e.url)) URL.revokeObjectURL(e.url);
      if (failed) throw failed.reason;
      return null;
    }
    const used = new Set(done.map((e) => e.url));
    for (const e of kept.current) if (!used.has(e.url)) URL.revokeObjectURL(e.url);
    kept.current = done; setEyes(done);
    return done;
  };
  const remake = async (next: Eyes[], changed: (e: Eyes) => boolean) => {
    setBusy(true); onError('');
    try {
      await renew(next, changed);
    } catch (err) {
      if (here.current) onError(err instanceof Error ? err.message : '画像を読み込めませんでした。');
    } finally {
      if (here.current) setBusy(false);
    }
  };

  const take = async (files: File[]) => {
    if (!files.length) return;
    if (busy) { setLater((all) => [...all, ...files]); return; }
    setBusy(true); setTaking(true); onError(''); onStatus('');
    try {
      const taken = new Set(kept.current.map((e) => `${e.picture}\n${e.state}`)), broken: string[] = [], misfits: string[] = [], blank: string[] = [], over: string[] = [];
      const free = (p: string, s: OverlayState) => !taken.has(`${p}\n${s}`);
      const add: Array<Pick<Eyes, 'picture' | 'state' | 'file' | 'whole' | 'ready'> & { told: boolean; /** Put where nothing was asked for, as those that were have theirs. */ over: boolean }> = [];
      for (const file of files) {
        const seen = await coverageOf(file).catch(() => null);
        if (!seen) { broken.push(file.name); continue; }
        // Registered, it would make the eyes vanish whenever they blink.
        if (!seen.share && !(await alphaOf(file)).alpha.some((a) => a > 8)) { blank.push(file.name); continue; }
        // The file name tells it, or else the order in which they were asked for: closed, then half closed.
        const told = guessOverlay(file.name, actor.id), named = told && states.includes(told.state) ? told : null, byName = named && pictures.find((p) => p.label.toLowerCase() === named.expression.toLowerCase());
        const order = [...asked, ...pictures.filter((p) => !asked.includes(p))];
        const spot = byName && free(byName.asset, named.state) ? { picture: byName.asset, state: named.state }
          : order.flatMap((p) => states.map((state) => ({ picture: p.asset, state }))).find((s) => free(s.picture, s.state));
        if (!spot) { over.push(file.name); continue; }
        const below = await coverageOf(await shownOf(spot.picture));
        if (Math.abs(Math.log((seen.width / seen.height) / (below.width / below.height))) >= 0.02) { misfits.push(file.name); continue; }
        taken.add(`${spot.picture}\n${spot.state}`);
        add.push({ ...spot, file, whole: seen.share > Math.min(below.share, 0.5) * 0.6 && seen.bottom > below.bottom - 0.1, ready: false, told: !!named, over: !byName && !chosen.includes(spot.picture) });
      }
      // Of two that came without a name, the one that changes more is the closed one.
      for (const p of new Set(add.map((e) => e.picture))) {
        if (kind === 'lips') {
          // The open one changes most. The other two cannot be told apart for certain: the author sees them and exchanges them.
          const mine = add.filter((e) => e.picture === p && !e.told), open = mine.find((e) => e.state === 'open');
          if (!open || mine.length < 2) continue;
          const shown = await shownOf(p), much = await Promise.all(mine.map((e) => changeOf(e.file, shown))), most = mine[much.indexOf(Math.max(...much))];
          if (most !== open) { open.state = most.state; most.state = 'open'; }
          continue;
        }
        const pair = add.filter((e) => e.picture === p && !e.told), closed = pair.find((e) => e.state === 'closed'), half = pair.find((e) => e.state === 'half');
        if (!closed || !half) continue;
        const shown = await shownOf(p);
        if (await changeOf(half.file, shown) > await changeOf(closed.file, shown)) { closed.state = 'half'; half.state = 'closed'; }
      }
      // Where the author has not placed the ovals yet, they go to where the picture has changed.
      const placed: Record<string, { cut: Cut; by: OverlayState; own: Cut | undefined; picture: string }> = {}, lost = new Set<string>(), unsure: typeof add = [];
      for (const e of [...add].sort((a, b) => +(b.state === main) - +(a.state === main))) {
        const pose = poseOf(e.picture), own = cuts.own(e.picture), face = faceFor(e.picture), least = areaOf(start), { alpha, w, h } = await alphaOf(e.file);
        // Also while nothing is cut: that may be turned on afterwards. Of a whole figure only the part can be used, wherever it was made.
        const back = handed.has(e.picture) || (e.over && asked.some((p) => handed.has(p.asset)));
        e.ready = (back || !e.whole) && cutAlready(alpha, w, h, { given: give === 'part' ? cutFor(e.picture) : face, use: placed[pose]?.cut ?? cutFor(e.picture), most: smallFor(e.picture), least, asked: back });
        if (!cutting) continue;
        // The eyes alone come back as they were given.
        if (e.ready || give === 'part' || placed[pose] || (own && !(e.state === main && autos[`${actor.id}\n${pose}`] === JSON.stringify(own)))) continue;
        const found = await placeOvals(kind, e.file, await shownOf(e.picture), face, start.feather);
        if (found) { placed[pose] = { cut: found, by: e.state, own, picture: e.picture }; lost.delete(pose); }
        // Nobody has said where the eyes are: an oval anywhere would only take away from it.
        else if (!own) { lost.add(pose); if (!e.whole) { e.ready = true; unsure.push(e); } }
      }
      // Found by the other one after all.
      for (const e of unsure) if (placed[poseOf(e.picture)]) e.ready = false;
      const made: Eyes[] = [];
      try { for (const { told: _, over: __, ...e } of add) made.push({ ...e, uid: `eyes_${crypto.randomUUID?.() ?? Math.random()}`, ...(await fit(e, tune, placed[poseOf(e.picture)]?.cut)) }); }
      catch (err) { for (const e of made) URL.revokeObjectURL(e.url); throw err; }
      // The window has been closed meanwhile: they are there when it is opened again.
      if (!here.current) { for (const { cut: next, own, picture } of Object.values(placed)) cuts.set(picture, next, { own }); changeKept<Eyes[]>(workId, keptAs, (all) => [...all, ...made.filter((e) => !all.some((x) => x.picture === e.picture && x.state === e.state))]); return; }
      for (const [pose, { cut: next, by, own, picture }] of Object.entries(placed)) {
        cuts.set(picture, next, { own });
        setAutos(({ [`${actor.id}\n${pose}`]: _, ...others }) => (by === main ? others : { ...others, [`${actor.id}\n${pose}`]: JSON.stringify(next) }));
      }
      if (made.length && cutting) { setDesk('use'); setLooked((made.find((e) => !e.ready) ?? made[0]).picture); }
      setEyes((all) => [...all, ...made]);
      const asIs = cutting ? made.filter((e) => e.ready).length : 0;
      if (made.length) onStatus([t(words.taken, [made.length]), asIs ? t(AS_IT_IS, [asIs]) : ''].filter(Boolean).join(' '));
      const said = [blank.length ? t(BLANK, [blank.join('、')]) : '', over.length ? t('空いている枠がないため、取り込みませんでした：{0}', [over.join('、')]) : '', broken.length ? t('画像として読み込めませんでした：{0}', [broken.join('、')]) : '', misfits.length ? t('立ち絵と縦横比が違うため、重ねる位置が分かりません：{0}', [misfits.join('、')]) : '', lost.size ? t(add.some((e) => e.ready && lost.has(poseOf(e.picture))) ? '描き変わった場所を見分けられなかったので、切り抜かずに取り込みました。切り抜くときは「切り抜き済み」を外し、「使う範囲」の楕円を合わせてください。' : '描き変わった場所を見分けられませんでした。「使う範囲」の楕円を動かして合わせてください。', []) : ''].filter(Boolean);
      if (said.length) onError(said.join(' '));
    } catch (err) {
      if (here.current) onError(err instanceof Error ? err.message : '画像を読み込めませんでした。');
    } finally {
      if (here.current) { setBusy(false); setTaking(false); }
    }
  };

  const move = (one: Eyes, picture: string, state: OverlayState) => {
    // The one that had the place takes the other in exchange.
    // What was cut for one that has been handed over is whole again on one that has not.
    const to = (e: Eyes, p: string, s: OverlayState): Eyes => ({ ...e, picture: p, state: s, ready: e.ready || (p !== e.picture && !handed.has(p) && !e.whole) });
    const next = eyes.map((e) => (e.uid === one.uid ? to(e, picture, state) : e.picture === picture && e.state === state ? to(e, one.picture, one.state) : e));
    void remake(next, (e) => stale(e) || eyes.find((x) => x.uid === e.uid)!.picture !== e.picture);
  };
  const lonely = [...new Set(eyes.map((e) => e.picture))].filter((p) => !eyes.some((e) => e.picture === p && e.state === main) && !has(actor.actor, p));

  const save = async () => {
    if (busy || !eyes.length) return;
    const work = useViewerStore.getState().activeCartridge;
    if (work?.id !== workId) return;
    setBusy(true); setSaving(true); onError(''); onStatus('');
    try {
      // What is given to the character is what is set now, however quickly the button was pressed.
      const ready = eyes.some(stale) ? await renew(eyes, stale) : eyes;
      if (!ready) return;
      if (ready.some((e) => e.empty)) throw Error(t('切り抜く範囲に絵がない差分があるため、登録していません。楕円を動かすか、「切り抜き済み」を選んでください。', []));
      const assets: Array<{ name: string; blob: Blob; mime: string }> = [];
      for (const e of ready) {
        // AVIF is smaller than anything that could be made of it here.
        const blob = /^image\/(avif|webp)$/.test(e.made.type) ? e.made : await convertImageBlob(e.made, saveFormat);
        assets.push({ name: overlayName(e.picture, e.state, blob.type.split('/')[1].replace('jpeg', 'jpg')), blob, mime: blob.type });
      }
      const a = actor.actor;
      await useViewerStore.getState().saveCastActor(actor.id, {
        name: actor.name, slot: typeof a.slot === 'number' ? a.slot : 1, voice: typeof a.voice === 'string' ? a.voice : '',
        expressions: { ...(a.sprites ?? {}), ...(a.expressions ?? {}) }, faces: assets.map((x) => x.name),
      }, assets, work);
      onSaved((await db.assets.where('cartridgeId').equals(workId).primaryKeys()).map((k) => k[1]).filter((n) => overlayState(n)));
      const given = new Set(ready.map((e) => e.uid)), done = new Set(ready.map((e) => e.picture));
      // Also when the window has been closed meanwhile: they would be offered again.
      changeKept<Eyes[]>(workId, keptAs, (all) => all.filter((e) => !given.has(e.uid)));
      if (!here.current) return;
      for (const e of ready) URL.revokeObjectURL(e.url);
      // On to the next one that has none yet.
      setChosen((list) => { const left = list.filter((p) => !done.has(p)); return left.length ? left : without().filter((p) => !done.has(p)).slice(0, 1); });
      onStatus(t(words.saved, [actor.name, assets.length]));
    } catch (err) {
      if (here.current) onError(err instanceof Error ? err.message : words.failed);
    } finally {
      if (here.current) { setBusy(false); setSaving(false); }
    }
  };

  // The ovals have been changed after pictures were taken in: those are cut anew, once the hand rests.
  // When that fails it is not tried again by itself for the same ovals, but when they are to be registered.
  const gaveUp = useRef<string | null>(null), wanted = JSON.stringify([tuning, ...eyes.filter(stale).map((e) => [e.uid, e.url, keyOf(e)])]);
  useEffect(() => {
    if (busy || gaveUp.current === wanted || !eyes.some(stale)) return;
    // A box that was ticked is no hand that still moves.
    const moving = eyes.every((e) => !stale(e) || (e.tuned === tuning && !!e.cut && !!keyOf(e)));
    const timer = window.setTimeout(() => { gaveUp.current = wanted; void remake(eyes, stale); }, moving ? 350 : 0);
    return () => window.clearTimeout(timer);
  });
  useEffect(() => { if (!busy && later.length) { setLater([]); void take(later); } }, [busy, later]);
  // Of the pictures asked for, and of those that have come back for others.
  const seeable = pictures.filter((p) => chosen.includes(p.asset) || eyes.some((e) => e.picture === p.asset));
  const shownNow = seeable.find((p) => p.asset === looked)?.asset ?? seeable[0]?.asset ?? '';
  // The eyes alone are given as they will be used.
  const giving = give === 'face', on = giving && (desk === 'give' || !cutting) ? 'give' : 'use', atDesk = !!shownNow && (giving || give === 'part' || cutting);
  // What is used is cut out of the picture that has come back, once there is one.
  const mine = eyes.filter((e) => e.picture === shownNow), back = cutting && on === 'use' ? [...mine].sort((a, b) => +a.ready - +b.ready || +(b.state === main) - +(a.state === main))[0] : undefined;
  const given = async (blob: Blob, picture: string) => (give === 'whole' ? blob : cutOvals(blob, give === 'face' ? faceFor(picture) : cutFor(picture)));
  const copyCut = async (): Promise<Copied> => {
    onError(''); onStatus('');
    try {
      // The oval is remembered with it, also when it has to be saved instead.
      if (give === 'face') faces.set(shownNow, faceFor(shownNow));
      await copyPicture(async () => given(await shownOf(shownNow), shownNow));
      handed.add(shownNow);
      const note = asked.length > 1 ? t('渡す画像をコピーしました（{0} 枚のうち1枚）。残りは「切り抜く絵」を替えてコピーしてください。', [asked.length]) : undefined;
      onStatus(note ?? '渡す画像をコピーしました。');
      return { note };
    } catch { const failed = '画像をコピーできませんでした。「参照画像を保存」で保存した画像を添付してください。'; onError(failed); return { failed }; }
  };
  const place = async () => {
    if (!back || busy) return;
    setBusy(true); onError('');
    const own = cuts.own(shownNow);
    try {
      const found = await placeOvals(kind, back.file, await shownOf(shownNow), faceFor(shownNow), cut.feather);
      if (!here.current) return;
      if (found) cuts.set(shownNow, found, { own }); else onError('変わった場所を見分けられませんでした。楕円を動かして合わせてください。');
    } catch (err) { if (here.current) onError(err instanceof Error ? err.message : '画像を読み込めませんでした。'); }
    finally { if (here.current) setBusy(false); }
  };
  const cut = !shownNow ? start : on === 'give' ? faceFor(shownNow) : cutFor(shownNow);
  const setCut = (next: Cut) => { (on === 'give' ? faces : cuts).set(shownNow, next); };

  return (
    <div {...(kind === 'lips' ? { 'data-lip-brief': true } : { 'data-blink-batch': true })} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="llm-settings-field">
        <span>{words.pictures}</span>
        <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {pictures.map((p) => (
            <label key={p.asset} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, cursor: 'pointer' }}>
              <input type="checkbox" {...{ [kind === 'lips' ? 'data-lip-picture' : 'data-blink-picture']: p.asset }} checked={chosen.includes(p.asset)} onChange={(e) => setChosen((list) => (e.target.checked ? [...list, p.asset] : list.filter((x) => x !== p.asset)))} />
              <span data-i18n-ignore title={p.asset}>{p.label}</span>
              {has(actor.actor, p.asset) ? <small>登録済み</small> : null}
            </label>
          ))}
        </div>
      </div>
      <label className="llm-settings-field">
        <span>渡す画像（サイズは立ち絵のまま）</span>
        <select className="llm-settings-select" data-cut-give disabled={saving || taking} value={give} onChange={(e) => { setGive(e.target.value as Give); setDesk('give'); }}>
          <option value="face">顔全体を切り抜く（色が変わりにくい）</option>
          <option value="part">{kind === 'lips' ? '口元だけを切り抜く' : '目元だけを切り抜く'}</option>
          <option value="whole">立ち絵全体</option>
        </select>
      </label>
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
        <input type="checkbox" data-cut-first disabled={saving || taking} checked={cutting} onChange={(e) => setCutting(e.target.checked)} />
        <span>{kind === 'lips' ? '戻ってきた絵から、口元だけを切り抜いて使う' : '戻ってきた絵から、目元だけを切り抜いて使う'}</span>
      </label>
      {atDesk ? (
        <CutDesk picture={shownNow} shown={() => shownOf(shownNow)} back={back && { id: back.uid, blob: back.file }} side={on} both={giving && cutting} onSide={setDesk} cut={cut} onCut={(next) => { setCut(next); handed.add(shownNow); }} disabled={saving || taking} onError={onError}
          told={back?.ready ? 'この絵は切り抜き済みなので、そのまま使います。切り抜くときは、下の「切り抜き済み」を外してください。' : on === 'use' && giving ? (back ? '戻ってきた絵を表示しています。描き変わった場所が欠けないように合わせてください。' : '戻ってきた絵を取り込むと、楕円は描き変わった場所に自動で合います。') : null}
          tools={<>
            {seeable.length > 1 ? (
              <select className="llm-settings-select" aria-label="切り抜く絵" data-cut-picture value={shownNow} onChange={(e) => setLooked(e.target.value)}>
                {seeable.map((p) => <option key={p.asset} value={p.asset} data-i18n-ignore>{p.label}</option>)}
              </select>
            ) : null}
            {kind === 'blink' && on === 'use' ? <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}><input type="checkbox" data-cut-two disabled={saving || taking} checked={cut.ovals.length > 1} onChange={(e) => setCut(e.target.checked ? split(cut) : join(cut))} /><span>左右の目を別々の楕円にする</span></label> : null}
          </>}>
          {back && !back.ready ? <button type="button" className="llm-settings-btn" data-cut-place disabled={busy} onClick={() => void place()}>楕円を自動で合わせる</button> : null}
        </CutDesk>
      ) : null}
      {shownNow ? <div className="llm-settings-row"><CopyButton key={shownNow} data-cut-copy disabled={saving || taking} copy={copyCut}>渡す画像をコピー</CopyButton></div> : null}
      <ArtBrief {...(kind === 'lips' ? { lips: true } : { blink: true })} settings={settings} setSettings={setSettings} source={brief(language, asked.length, notes)} edit={edit} setEdit={setEdit}
        disabled={!asked.length} held={saving || taking} hasReference={!!asked.length} download={() => { if (give === 'face') for (const p of asked) faces.set(p.asset, faceFor(p.asset)); void savePictures(asked, onError, given, handed.add); }} copy={copy} />
      <TuneChoice value={tune} without={cutting && !eyes.some((e) => e.ready) ? 'soft' : undefined} disabled={busy} onChange={setTune} />
      <div className="llm-settings-row">
        <button type="button" className="llm-settings-btn" disabled={busy || !pictures.length} onClick={() => input.current?.click()}>{words.take}</button>
        <input ref={input} data-blink-input type="file" accept="image/png,image/jpeg,image/webp,image/avif" multiple hidden onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; void take(files); }} />
        {eyes.length ? <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-blink-save disabled={busy} onClick={() => void save()}>{busy ? '処理中…' : t('{0} 件を人物へ登録', [eyes.length], lang)}</button> : null}
      </div>
      {lonely.length ? <p className="llm-settings-help" data-blink-lonely style={{ margin: 0 }}>{words.lonely}<span data-i18n-ignore>{lonely.map(labelOf).join('、')}</span></p> : null}
      {kind === 'lips' && ['slight', 'round'].every((s) => eyes.some((e) => e.state === s)) ? <p className="llm-settings-help" data-lip-unsure style={{ margin: 0 }}>「少し開いた口」と「すぼめた口」は、自動では見分けきれません。絵と合っているか確かめ、逆のときは選び直してください（入れ替わります）。</p> : null}
      {eyes.length ? (
        <div className="byobu-card-grid">
          {eyes.map((e) => (
            <div key={e.uid} data-blink-card={e.state} data-picture={e.picture} role="group" aria-label={`${labelOf(e.picture)} / ${t(names[e.state] ?? '', [], lang)}`} className="byobu-board-card" style={{ padding: 8, gap: 6 }}>
              <div style={{ height: 170, overflow: 'clip', position: 'relative' }}><img src={e.url} alt="" title={e.file.name} style={e.cut ? nearTo(e.cut) : { width: '100%', height: isFacePart(e.picture) || !e.whole ? 340 : 170, objectFit: 'contain', objectPosition: 'top' }} /></div>
              <select className="llm-settings-select" aria-label="重ねる絵" disabled={busy} value={e.picture} onChange={(ev) => move(e, ev.target.value, e.state)}>
                {pictures.map((p) => <option key={p.asset} value={p.asset} data-i18n-ignore>{p.label}</option>)}
              </select>
              <select className="llm-settings-select" aria-label={words.state} data-blink-state disabled={busy} value={e.state} onChange={(ev) => move(e, e.picture, ev.target.value as OverlayState)}>
                {Object.entries(names).map(([state, name]) => <option key={state} value={state}>{name}</option>)}
              </select>
              {cutting ? <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}><input type="checkbox" data-blink-ready disabled={busy} checked={e.ready} onChange={(ev) => { const ready = ev.target.checked; setEyes((all) => all.map((x) => (x.uid === e.uid ? { ...x, ready } : x))); }} /><span>切り抜き済み（そのまま使う）</span></label> : null}
              {e.less && !e.empty ? <small data-blink-less>小さな絵の3割以上が、切り抜きで消えます。仕上げ済みの絵なら「切り抜き済み」を選んでください。</small> : null}
              {e.empty ? <small className="llm-settings-error" data-blink-empty>切り抜く範囲に絵がありません。</small> : null}
              {e.whole && !e.cut ? <small className="llm-settings-error">{words.whole}</small> : null}
              <button type="button" className="llm-settings-btn" disabled={busy} onClick={() => { URL.revokeObjectURL(e.url); setEyes((all) => all.filter((x) => x.uid !== e.uid)); }}>取り消す</button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

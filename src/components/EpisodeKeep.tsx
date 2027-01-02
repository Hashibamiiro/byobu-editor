import React, { useEffect, useMemo, useState } from 'react';
import {
  coverOf, EPISODE_VOICE, episodeFromChat, episodeFromScript, firstWords, isLead, readable,
  type Episode, type EpisodePlace,
} from '../core/episodes';
import { lineBackdropAssets } from '../core/backdrop';
import { isInfoOnlyLine } from '../core/playback';
import { resolveUserIdentity } from '../core/persona';
import { extractWorkRegexRules } from '../core/regexEngine';
import { uuid } from '../core/stable';
import { ttsClient } from '../core/ttsClient';
import { openBoard, shelfOf, useEpisodes, type KeepRequest } from '../store/episodes';
import { useViewerStore } from '../store/useViewerStore';
import { t, useLanguage } from '../i18n/runtime';
import { AssetImg } from './AssetImg';
import { dayOf } from './episodeDay';
import { FloatingPane } from './FloatingPane';

const short = (text: string, length = 30) => { const all = [...text.replace(/\s+/g, ' ').trim()]; return all.slice(0, length).join('') + (all.length > length ? '…' : ''); };
const close = () => useEpisodes.setState({ keep: null });

/** Keeps a range of the script or of a chat, or changes what stands on the card of one that has been kept. */
const Form: React.FC<{ request: KeepRequest }> = ({ request }) => {
  const lang = useLanguage();
  const { activeCartridge: work, activeSession, memories, saveEpisode, globalRegex, personaState, roleplayActorId, stagePosition } = useViewerStore();
  const script: any = work?.card.data.extensions?.byobu, cast = script?.cast;
  const edit = 'edit' in request ? request : null, chat = !edit && 'from' in request && request.from === 'chat';
  const shelf = useMemo(() => shelfOf(work, memories), [work, memories]);
  // It may be given to the work in another tab while the form is open. What has been typed stays here, and goes there only when the reader agrees.
  const kept = edit ? shelf.find((s) => s.episode.id === edit.edit && s.place === edit.place) ?? shelf.find((s) => s.episode.id === edit.edit) : undefined, old = kept?.episode;

  const user = resolveUserIdentity(personaState, script, roleplayActorId);
  // The rows to choose from, by a key that stays the same when something is saved or said meanwhile.
  const rows = useMemo((): Array<{ key: string; label: string }> => {
    if (edit) return [];
    if (chat) return (activeSession?.messages ?? []).map((m, i) => ({ key: m.id ?? `#${i}`, label: `${i + 1}. ${m.role === 'user' ? user.userName : work?.name ?? ''}：${short(m.data)}` }));
    return ((script?.lines ?? []) as any[]).map((l, i) => ({ key: l.lineId ?? `#${i}`, label: `${i + 1}. ${l.speaker === 'narrator' ? '' : `${cast?.[l.speaker]?.name ?? l.speaker}：`}${short(l.text)}` }));
  }, [edit, chat, activeSession?.messages, script, cast, user.userName, work?.name]);
  const [first, setFirst] = useState(() => {
    if (!('from' in request)) return '';
    if (request.from === 'script') return rows[request.index]?.key ?? rows[0]?.key ?? '';
    const messages = activeSession?.messages ?? [], at = messages.findIndex((m, i) => (m.id ?? `#${i}`) === request.messageId);
    // A reply goes with what it is an answer to.
    return rows[at > 0 && messages[at].role === 'char' && messages[at - 1].role === 'user' ? at - 1 : Math.max(0, at)]?.key ?? '';
  });
  const [last, setLast] = useState(() => (!('from' in request) ? '' : request.from === 'chat' ? request.messageId : rows[Math.min(rows.length - 1, request.index + 9)]?.key ?? ''));
  const from = rows.findIndex((r) => r.key === first), to = rows.findIndex((r) => r.key === last);

  const [title, setTitle] = useState(old?.title ?? ''), [group, setGroup] = useState(old?.group ?? ''), [date, setDate] = useState(old?.date ?? '');
  const [cover, setCover] = useState(old?.cover ?? ''), [place, setPlace] = useState<EpisodePlace>(chat ? 'own' : 'work');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  // As it was when the form was opened: what nobody has touched here stays as another tab may have left it.
  const [was] = useState({ title, group, date, cover });

  const made = useMemo((): { part?: Pick<Episode, 'who' | 'script'>; error?: string } => {
    if (edit || !work) return {};
    if (from < 0 || to < 0) return { error: '範囲を選び直してください。' };
    if (to < from) return { error: '終わりを、始まりより後にしてください。' };
    try {
      return { part: chat && activeSession
        ? episodeFromChat({
          script, world: work.card.data.extensions?.byobuWorld, session: activeSession, regex: [...globalRegex, ...extractWorkRegexRules(work.card)],
          user: { name: user.userName, actorId: user.isCastRoleplay ? roleplayActorId : null }, stageIndex: stagePosition?.owner === work ? stagePosition.index : -1,
        }, from, to)
        : episodeFromScript(script, from, to) };
    } catch (e) { return { error: e instanceof Error ? e.message : '思い出に残せませんでした。' }; }
  }, [edit, chat, work, script, activeSession, from, to, globalRegex, user.userName, user.isCastRoleplay, roleplayActorId, stagePosition]);

  const subject: Episode | undefined = old ?? (made.part && { id: '', kind: 'memory', title: '', createdAt: 0, ...made.part });
  const lines = subject ? readable(subject) : [];
  const pictures = useMemo(() => {
    if (!subject) return [];
    const seen = new Set<string>();
    for (const l of subject.script.lines) for (const name of [l.art?.asset, l.image, ...lineBackdropAssets(l)]) if (name) seen.add(name);
    if (subject.script.background) seen.add(subject.script.background);
    for (const id of new Set([...subject.script.initialCast, ...subject.script.lines.map((l) => l.speaker)])) {
      if (!cast || !Object.hasOwn(cast, id)) continue;
      for (const name of Object.values({ ...cast[id].sprites, ...cast[id].expressions })) if (typeof name === 'string' && name) seen.add(name);
    }
    return [...seen];
  }, [subject, cast]);
  const gone = edit ? !old : chat && !activeSession;
  useEffect(() => {
    if (!gone) return;
    if (edit && useViewerStore.getState().activeCartridge) useViewerStore.setState({ notice: t('この思い出は、ほかの画面で削除されています。', [], lang) });
    close();
  }, [gone, edit, lang]);
  if (!work || gone) return null;

  const name = title.trim() || firstWords(subject?.script.lines ?? []), shownCover = subject ? cover || coverOf(subject, cast) : '';
  const moved = edit?.place === 'own' && kept?.place === 'work', changed = title !== was.title || group !== was.group || date !== was.date || cover !== was.cover;
  const save = async () => {
    if (busy || !subject) return;
    if (moved && changed && !window.confirm(t('この思い出は、編集している間に作品へ移されました。ここで変えた内容も作品に保存され、書き出したファイルに入ります。保存しますか？', [], lang))) return;
    setBusy(true); setError('');
    const card = { title: name || t('思い出', [], lang), group: group.trim() || undefined, date: date.trim() || undefined, cover: pictures.includes(cover) ? cover : undefined };
    try {
      if (old && kept) await saveEpisode(kept.place, old.id, (now) => ({ ...now!, ...(title !== was.title ? { title: card.title } : {}), ...(group !== was.group ? { group: card.group } : {}), ...(date !== was.date ? { date: card.date } : {}), ...(cover !== was.cover ? { cover: card.cover } : {}) }), { work, edit: true });
      else {
        let part = made.part!;
        const voices: Array<{ name: string; data: ArrayBuffer }> = [];
        if (!chat) {
          // A take may be thrown away later on. What is remembered keeps the voice it had.
          const files = new Map<number, string[] | null>();
          for (let i = from; i <= to; i++) {
            if (isInfoOnlyLine(script.lines[i])) continue;
            if (ttsClient.isStaleLine(i)) { files.set(i, null); continue; }
            const take = ttsClient.chosen(i);
            if (!take) continue;
            const voice = { name: EPISODE_VOICE + uuid().replaceAll('-', ''), data: (await ttsClient.takeData(take)).slice(0) };
            voices.push(voice); files.set(i, [voice.name]);
          }
          part = episodeFromScript(script, from, to, (i) => files.get(i));
        }
        const episode: Episode = { id: uuid(), kind: 'memory', createdAt: Date.now(), ...card, ...part };
        await saveEpisode(place, episode.id, () => episode, { voices, work });
        useViewerStore.setState({ notice: t('「{0}」を思い出に残しました。[回想] から見られます。', [episode.title], lang) });
        // From a chat the reader goes on talking; the author of a script wants to see it.
        if (!chat && !useViewerStore.getState().castTurn) openBoard();
      }
      close();
    } catch (e) { setError(e instanceof Error ? e.message : '思い出に残せませんでした。'); setBusy(false); }
  };
  const pick = (label: string, value: string, set: (v: string) => void, mark: string) => (
    <label className="keep-field"><span>{label}</span>
      <select {...{ [mark]: '' }} data-i18n-ignore value={value} disabled={busy} onChange={(e) => set(e.target.value)}>
        {rows.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
      </select>
    </label>
  );
  return (
    <div className="keep-form" data-keep-form>
      {edit ? null : (
        <>
          {pick('ここから', first, setFirst, 'data-keep-from')}
          {pick('ここまで', last, setLast, 'data-keep-to')}
          <ol className="keep-lines" data-keep-lines data-i18n-ignore>
            {lines.map((l, i) => <li key={i}>{l.speaker === 'narrator' ? '' : <b>{cast?.[l.speaker]?.name ?? subject?.who[l.speaker] ?? l.speaker}</b>}{l.text}</li>)}
          </ol>
        </>
      )}
      <label className="keep-field"><span>題名</span><input data-keep-title data-i18n-ignore value={title} maxLength={80} disabled={busy} placeholder={name} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="keep-field"><span>まとまり（なくてもよい）</span>
        <input data-keep-group data-i18n-ignore list="keep-groups" value={group} maxLength={40} disabled={busy} onChange={(e) => setGroup(e.target.value)} />
        <datalist id="keep-groups">{[...new Set(shelf.flatMap((s) => s.episode.group ?? []))].map((g) => <option key={g} value={g} />)}</datalist>
      </label>
      <label className="keep-field"><span>日付（作中の日付でもよい）</span><input data-keep-date data-i18n-ignore value={date} maxLength={40} disabled={busy} placeholder={dayOf({ ...(subject as Episode), date: undefined, createdAt: old?.createdAt || Date.now() }, lang)} onChange={(e) => setDate(e.target.value)} /></label>
      <div className="keep-cover">
        {shownCover ? <AssetImg name={shownCover} /> : null}
        <label className="keep-field"><span>カードの絵</span>
          <select data-keep-cover value={cover} disabled={busy} onChange={(e) => setCover(e.target.value)}>
            <option value="">自動で選ぶ</option>
            {[...new Set([...(cover ? [cover] : []), ...pictures])].map((p) => <option key={p} value={p} data-i18n-ignore>{p}</option>)}
          </select>
        </label>
      </div>
      {moved ? <p className="keep-note" role="status" data-keep-moved>編集している間に、作品の思い出へ移されました。ここで保存した内容は、書き出したファイルにも入ります。</p> : null}
      {edit ? null : chat ? <p className="keep-note">自分の思い出として、このブラウザに保存します。作品を書き出しても、ファイルには入りません。</p> : (
        <fieldset className="keep-place" disabled={busy}>
          <legend>保存先</legend>
          <label><input type="radio" name="keep-place" data-keep-place="work" checked={place === 'work'} onChange={() => setPlace('work')} /><span>作品の思い出（書き出したファイルにも入ります）</span></label>
          <label><input type="radio" name="keep-place" data-keep-place="own" checked={place === 'own'} onChange={() => setPlace('own')} /><span>自分の思い出（書き出したファイルには入りません）</span></label>
        </fieldset>
      )}
      {edit ? null : <p className="keep-note">いまの内容の写しを残します。あとで台本やチャットを直しても、思い出は変わりません。</p>}
      {error || made.error ? <p role="alert" className="script-error" data-keep-error>{error || made.error}</p> : null}
      <div className="keep-foot">
        <button type="button" onClick={close} disabled={busy}>キャンセル</button>
        <button type="button" className="primary" data-keep-save disabled={busy || !subject || !lines.some((l) => !isLead(l))} onClick={() => void save()}>{busy ? '保存中…' : edit ? '保存' : '思い出に残す'}</button>
      </div>
    </div>
  );
};

export const EpisodeKeep: React.FC = () => {
  const keep = useEpisodes((s) => s.keep);
  if (!keep) return null;
  const edit = 'edit' in keep, title = edit ? '思い出を編集' : '思い出に残す';
  return (
    <FloatingPane title={title} ariaLabel={title} defaultSide="center" className="keep-pane" anchored onClose={close} onEscape={close}>
      <Form key={JSON.stringify(keep)} request={keep} />
    </FloatingPane>
  );
};

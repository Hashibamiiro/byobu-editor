import React from 'react';
import { SCENE_VOICES, SCENE_VOICE_LABELS, type SceneSound, type SceneVoiceCue, type SceneVoiceKey, type WorldScene } from '../core/worldScene';
import { AUDIO_EXT_MIMES } from '../core/audioMime';
import { db } from '../db/database';
import { t, useLanguage } from '../i18n/runtime';
import { playSteps, sayInScene, stopSceneVoice, useSceneVoice } from '../store/sceneVoice';
import { RangeInput } from './RangeInput';
import { DraftNumber, envelope, type Peaks } from './RightPane/SoundWave';

const ROUND: ReadonlyArray<SceneVoiceKey> = ['ready', 'call', 'actorWin', 'actorLose', 'draw'];
const ACCEPT = Object.keys(AUDIO_EXT_MIMES).map((e) => '.' + e).join(',');

/** Which part of the material is played. The material itself stays whole, so another moment can use the rest. */
const CueRange: React.FC<{ workId: string; cue: SceneVoiceCue; name: string; onChange: (change: Partial<SceneVoiceCue>) => void }> = ({ workId, cue, name, onChange }) => {
  const [data, setData] = React.useState<Peaks | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let gone = false;
    setData(null); setFailed(false);
    void (async () => {
      const row = await db.assets.get([workId, cue.audio!]);
      const decoded = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await row!.blob.arrayBuffer());
      if (!gone) setData(envelope([decoded]));
    })().catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [workId, cue.audio]);
  if (!data) return <small className="llm-settings-help">{failed ? '音源を読み込めません。' : '波形を準備中…'}</small>;
  const max = Math.max(1, Math.round(data.ms));
  const from = Math.min(max - 1, cue.startMs ?? 0), to = Math.max(from + 1, Math.min(max, cue.endMs ?? max));
  const px = (ms: number) => (ms / max) * 1000;
  return (
    <div className="sound-wave byobu-cue-range" data-cue-range>
      <svg className="wave-canvas" style={{ height: 64, cursor: 'default' }} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
        <svg className="wave-lane wave-lane-fx" width={1000} height={100} viewBox="0 -50 600 100" preserveAspectRatio="none"><path d={data.d} /></svg>
        <rect className="wave-trimmed" x={0} y={0} width={px(from)} height={100} />
        <rect className="wave-trimmed" x={px(to)} y={0} width={1000 - px(to)} height={100} />
        {[from, to].map((ms, i) => <line key={i} className="wave-trim" x1={px(ms)} x2={px(ms)} y1={0} y2={100} strokeWidth={4} />)}
      </svg>
      {(['開始', '終了'] as const).map((label, i) => {
        const least = i ? from + 1 : 0, most = i ? max : to - 1;
        const update = (ms: number) => {
          const v = Math.min(most, Math.max(least, Math.round(ms)));
          onChange(i ? { endMs: v === max ? undefined : v } : { startMs: v || undefined });
        };
        return (
          <div key={label} className="byobu-cue-edge">
            <span>{label}</span>
            <RangeInput aria-label={`${name} ${label}`} data-cue-edge={i ? 'end' : 'start'} min={0} max={max} step={10} value={i ? to : from} onChange={(e) => update(+e.target.value)} />
            <DraftNumber aria-label={`${name} ${label} ms`} min={least} max={most} value={i ? to : from} apply={update} />
            <span>ms</span>
          </div>
        );
      })}
      <small className="llm-settings-help">暗い部分は鳴りません。元の音声は切らずに残るので、同じ素材の残りを別の場面で使えます。</small>
    </div>
  );
};

/** What every cue needs to be chosen and tried. */
export type CueSources = {
  workId: string;
  /** Voice id of the character, for reading text aloud. */
  voice?: string;
  audios: ReadonlyArray<string>;
  busy: boolean;
  onAddAudio: (file: File) => Promise<string | null>;
};

const AudioPick: React.FC<{ from: CueSources; value: string; onChoose: (audio: string) => void }> = ({ from: { audios, busy, onAddAudio }, value, onChoose }) => (
  <label className="llm-settings-field">
    <span>音声素材</span>
    <select className="llm-settings-select" data-cue-audio value={value} onChange={(e) => onChoose(e.target.value)}>
      <option value="">（なし）</option>
      {value && !audios.includes(value) ? <option value={value} data-i18n-ignore>⚠ {value}</option> : null}
      {audios.map((n) => <option key={n} value={n} data-i18n-ignore>{n}</option>)}
    </select>
    <label className="llm-settings-btn byobu-cue-add" aria-disabled={busy}>
      ＋ 音声ファイルを追加
      <input type="file" hidden accept={ACCEPT} disabled={busy} data-cue-file
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void onAddAudio(file).then((added) => { if (added) onChoose(added); }); }} />
    </label>
  </label>
);

/** Plays what `run` starts until it is over or pressed again. */
const TryButton: React.FC<{ id: string; disabled: boolean; run: (name: string) => void }> = ({ id, disabled, run }) => {
  const now = useSceneVoice((s) => s.now), name = `try:${id}`;
  return <button type="button" className="llm-settings-btn" data-cue-try disabled={disabled} onClick={() => { if (now === name) stopSceneVoice(); else run(name); }}>{now === name ? '試聴停止' : '試聴'}</button>;
};

/** One thing the character says: a material or part of it, or text read aloud. */
export const CueFields: React.FC<{
  from: CueSources; id: string; label: string; heading?: string; help?: string; textLabel?: string; cue: SceneVoiceCue;
  onChange: (change: Partial<SceneVoiceCue>) => void;
}> = ({ from, id, label, heading, help, textLabel = '読み上げ文（TTS）', cue, onChange }) => (
  <div className="byobu-cue" role="group" aria-label={label} data-scene-cue={id}>
    <div className="byobu-cue-head">
      <b>{heading ?? label}</b>
      <TryButton id={id} disabled={!cue.audio && !(cue.text && from.voice)} run={(name) => void sayInScene(name, from, [() => cue], undefined, true)} />
    </div>
    {help ? <small className="llm-settings-help">{help}</small> : null}
    <div className="llm-settings-grid">
      <AudioPick from={from} value={cue.audio ?? ''} onChoose={(audio) => onChange({ audio: audio || undefined, startMs: undefined, endMs: undefined })} />
      <label className="llm-settings-field">
        <span>{textLabel}</span>
        <input type="text" className="llm-settings-input" data-cue-text maxLength={400} value={cue.text ?? ''} onChange={(e) => onChange({ text: e.target.value })} />
      </label>
    </div>
    {cue.audio && from.audios.includes(cue.audio) ? <CueRange workId={from.workId} cue={cue} name={label} onChange={onChange} /> : null}
  </div>
);

/** One sound beside the voice. */
export const SoundFields: React.FC<{ from: CueSources; id: string; label: string; sound: SceneSound; onChange: (change: Partial<SceneSound>) => void; onRemove: () => void }> = ({ from, id, label, sound, onChange, onRemove }) => (
  <div className="byobu-cue" role="group" aria-label={label} data-scene-sound={id}>
    <div className="byobu-cue-head">
      <b>{label}</b>
      <TryButton id={id} disabled={!sound.audio} run={(name) => { void playSteps(name, from, [{ sounds: [sound] }], () => {}, true); }} />
      <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={onRemove}>削除</button>
    </div>
    <div className="llm-settings-grid">
      <AudioPick from={from} value={sound.audio} onChoose={(audio) => onChange({ audio, startMs: undefined, endMs: undefined })} />
      <label className="llm-settings-field">
        <span>音量（%）</span>
        <DraftNumber className="llm-settings-input" aria-label="音量（%）" min={1} max={400} value={sound.volume ?? 100} apply={(v) => onChange({ volume: v === 100 ? undefined : v })} />
      </label>
    </div>
    {sound.audio && from.audios.includes(sound.audio) ? <CueRange workId={from.workId} cue={sound} name={label} onChange={onChange} /> : null}
  </div>
);

export const SceneVoiceFields: React.FC<CueSources & {
  scene: WorldScene;
  onChange: (change: (scene: WorldScene) => WorldScene) => void;
}> = ({ scene, onChange, ...from }) => {
  const lang = useLanguage();
  React.useEffect(() => () => { if (useSceneVoice.getState().now.startsWith('try:')) stopSceneVoice(); }, []);
  const names = SCENE_VOICES.filter((n) => !ROUND.includes(n) || scene.axes.some((a) => a.versus) || scene.voices?.[n]);
  const patch = (name: SceneVoiceKey, change: Partial<SceneVoiceCue>) => onChange((s) => {
    const cue = { ...s.voices?.[name], ...change };
    if (cue.text || cue.audio) return { ...s, voices: { ...s.voices, [name]: cue } };
    const { [name]: _gone, ...rest } = s.voices ?? {};
    const { voices: _old, ...bare } = s;
    return Object.keys(rest).length ? { ...bare, voices: rest } : bare;
  });
  return (
    <details className="llm-slot-card" data-scene-voices>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>場面の声</summary>
      <p className="llm-settings-help">音声素材を選ぶとそれを、選ばなければ読み上げ文をTTSで鳴らします。どちらも空なら鳴りません。読み上げ文だけの声は、TTSをつないでいない人の画面では鳴りません。</p>
      {scene.axes.some((a) => a.versus) ? <p className="llm-settings-help">チャット中に「毎回反応をもらう」がONなら、勝敗の声は鳴らさず、そのままAIの返事につなげます。</p> : null}
      {names.map((name) => (
        <CueFields key={name} from={from} id={name} label={t(SCENE_VOICE_LABELS[name], [], lang)} heading={SCENE_VOICE_LABELS[name]} cue={scene.voices?.[name] ?? {}}
          help={name === 'ready' ? '1回の勝負で、最初に手を選んだときだけ鳴ります。' : name === 'call' ? '確定したとき、人物の手と一緒に鳴り、続けて勝敗の声が鳴ります。' : undefined}
          onChange={(change) => patch(name, change)} />
      ))}
    </details>
  );
};

import React from 'react';
import type { SceneSound, SceneStep, WorldSceneOption } from '../core/worldScene';
import { t, useLanguage } from '../i18n/runtime';
import { playSteps, stopSceneVoice, useSceneVoice } from '../store/sceneVoice';
import { CueFields, SoundFields, type CueSources } from './SceneVoiceFields';

/** An expression of the character, or any picture of the work. */
export const LookPick: React.FC<{ label: string; mark: string; none: string; expression?: string; picture?: string; expressions: ReadonlyArray<string>; images: ReadonlyArray<string>; onChange: (look: { expression?: string; picture?: string }) => void }> =
  ({ label, mark, none, expression, picture, expressions, images, onChange }) => {
    const value = expression ? `e:${expression}` : picture ? `p:${picture}` : '';
    const lost = (expression && !expressions.includes(expression)) || (picture && !images.includes(picture));
    return (
      <label className="llm-settings-field">
        <span>{label}</span>
        <select className="llm-settings-select" data-scene-field={mark} value={value}
          onChange={(e) => { const name = e.target.value.slice(2); onChange({ expression: e.target.value.startsWith('e:') ? name : undefined, picture: e.target.value.startsWith('p:') ? name : undefined }); }}>
          <option value="">{none}</option>
          {lost ? <option value={value} data-i18n-ignore>⚠ {expression ?? picture}</option> : null}
          <optgroup label="登録済みの表情">{expressions.map((n) => <option key={n} value={`e:${n}`} data-i18n-ignore>{n}</option>)}</optgroup>
          <optgroup label="作品の画像">{images.map((n) => <option key={n} value={`p:${n}`} data-i18n-ignore>{n}</option>)}</optgroup>
        </select>
      </label>
    );
  };

/** What happens when an option is chosen, step by step. */
export const SceneSteps: React.FC<{
  id: string; option: WorldSceneOption; expressions: ReadonlyArray<string>; images: ReadonlyArray<string>; from: CueSources;
  /** Options of the axis this one follows. */
  sources?: ReadonlyArray<WorldSceneOption>;
  onChange: (steps: SceneStep[] | undefined) => void;
}> = ({ id, option, expressions, images, from, sources, onChange }) => {
  const lang = useLanguage(), steps = option.steps ?? [], playing = useSceneVoice((s) => s.now) === `try:${id}`;
  const put = (next: SceneStep[]) => onChange(next.length ? next : undefined);
  const patch = (at: number, change: Partial<SceneStep>) => put(steps.map((s, i) => (i === at ? { ...s, ...change } : s)));
  const patchSound = (at: number, n: number, change: Partial<SceneSound>) => patch(at, { sounds: steps[at].sounds!.map((x, i) => (i === n ? { ...x, ...change } : x)) });
  const swap = (at: number, to: number) => put(steps.map((s, i) => (i === at ? steps[to] : i === to ? steps[at] : s)));
  return (
    <details className="llm-slot-card" data-scene-steps={option.id} style={{ gridColumn: '1 / -1' }}>
      <summary style={{ cursor: 'pointer', fontWeight: 700 }}>{t('選んだときの流れ（{0}コマ）', [steps.length], lang)}</summary>
      <p className="llm-settings-help">上から順に演じます。1つのコマの声と効果音は同時に鳴り、終わると次へ進みます。チャット中に「チャットへ送る文」がある選択では、声とセリフを省いて絵と効果音だけを見せ、AIの返事につなげます。</p>
      {steps.map((step, i) => (
        <div key={i} className="llm-slot-card" data-scene-step={i}>
          <div className="llm-slot-head" style={{ flexWrap: 'wrap' }}>
            <b>{t('{0}コマ目', [i + 1], lang)}</b>
            <span style={{ flex: 1 }} />
            <button type="button" className="llm-settings-btn" disabled={!i} aria-label={t('{0}コマ目を前へ', [i + 1], lang)} onClick={() => swap(i, i - 1)}>↑</button>
            <button type="button" className="llm-settings-btn" disabled={i === steps.length - 1} aria-label={t('{0}コマ目を後ろへ', [i + 1], lang)} onClick={() => swap(i, i + 1)}>↓</button>
            <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => put(steps.filter((_, n) => n !== i))}>削除</button>
          </div>
          <div className="llm-settings-grid">
            <LookPick label="絵" mark="step-look" none="（変えない）" expression={step.expression} picture={step.picture} expressions={expressions} images={images} onChange={(look) => patch(i, look)} />
            <label className="llm-settings-field">
              <span>演じるとき</span>
              <select className="llm-settings-select" data-scene-field="turn" value={step.turn ?? ''} onChange={(e) => patch(i, { turn: (e.target.value || undefined) as SceneStep['turn'] })}>
                <option value="">毎回</option><option value="first">最初の1回だけ</option><option value="again">2回目から</option><option value="each">続くコマと交代で1つずつ</option>
              </select>
            </label>
            {sources?.length ? (
              <label className="llm-settings-field">
                <span>先に選んだもの</span>
                <select className="llm-settings-select" data-scene-field="only" value={step.only ?? ''} onChange={(e) => patch(i, { only: e.target.value || undefined })}>
                  <option value="">どれでも</option>
                  {sources.map((o) => <option key={o.id} value={o.id} data-i18n-ignore>{o.label}</option>)}
                </select>
              </label>
            ) : null}
          </div>
          <CueFields from={from} id={`${id}/${i}`} label="声とセリフ" textLabel="セリフ（舞台に表示。音声がなければTTSで読み上げ）" cue={step.voice ?? {}}
            onChange={(change) => { const cue = { ...step.voice, ...change }; patch(i, { voice: cue.text || cue.audio ? cue : undefined }); }} />
          {option.tell ? (
            <label className="llm-settings-check">
              <input type="checkbox" data-scene-field="keep" checked={!!step.keep} onChange={(e) => patch(i, { keep: e.target.checked || undefined })} />
              <span>チャット中も、この声とセリフを省かない</span>
            </label>
          ) : null}
          {(step.sounds ?? []).map((sound, n) => (
            <SoundFields key={n} from={from} id={`${id}/${i}/${n}`} label={t('効果音 {0}', [n + 1], lang)} sound={sound} onChange={(change) => patchSound(i, n, change)}
              onRemove={() => { const sounds = step.sounds!.filter((_, x) => x !== n); patch(i, { sounds: sounds.length ? sounds : undefined }); }} />
          ))}
          <button type="button" className="llm-settings-btn" data-scene-add-sound onClick={() => patch(i, { sounds: [...(step.sounds ?? []), { audio: '' }] })}>＋ 効果音を追加</button>
        </div>
      ))}
      <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="llm-settings-btn" data-scene-add-step onClick={() => put([...steps, {}])}>＋ コマを追加</button>
        {steps.some((s) => s.voice || s.sounds?.some((x) => x.audio)) ? (
          <button type="button" className="llm-settings-btn" data-scene-try-steps onClick={() => {
            if (playing) { stopSceneVoice(); return; }
            void playSteps(`try:${id}`, from, steps.map((s) => ({ ...s, sounds: s.sounds?.filter((x) => x.audio) })), () => {}, true);
          }}>{playing ? '試聴停止' : '全部のコマを続けて試聴'}</button>
        ) : null}
      </div>
    </details>
  );
};

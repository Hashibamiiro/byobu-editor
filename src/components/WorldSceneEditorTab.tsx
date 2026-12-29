import React from 'react';
import { needOf, outfitIn, MAX_SCENE_AXES, MAX_SCENE_OPTIONS, MAX_WORLD_SCENES, sceneTemplate, type SceneTemplate, type WorldScene, type WorldSceneAxis, type WorldSceneDock, type WorldSceneOption } from '../core/worldScene';
import { OUTFIT_KEYS } from '../core/appearance';
import { SceneVoiceFields } from './SceneVoiceFields';
import { LookPick, SceneSteps } from './SceneSteps';
import { t, useLanguage } from '../i18n/runtime';

const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const swap = <T extends { id: string }>(list: T[], id: string, patch: Partial<T>) => list.map((x) => (x.id === id ? { ...x, ...patch } : x));

const Pick: React.FC<{ label: string; value: string; names: ReadonlyArray<string>; none: string; mark: string; onChange: (v: string) => void }> = ({ label, value, names, none, mark, onChange }) => (
  <label className="llm-settings-field">
    <span>{label}</span>
    <select className="llm-settings-select" data-scene-field={mark} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{none}</option>
      {value && !names.includes(value) ? <option value={value} data-i18n-ignore>⚠ {value}</option> : null}
      {names.map((n) => <option key={n} value={n} data-i18n-ignore>{n}</option>)}
    </select>
  </label>
);

/** Scenes entered from a character's picture. */
export const WorldSceneEditorTab: React.FC<{
  scenes: WorldScene[];
  script: any;
  images: string[];
  workId: string;
  audios: string[];
  busy: boolean;
  onAddAudio: (file: File) => Promise<string | null>;
  onChange: (change: (scenes: WorldScene[]) => WorldScene[]) => void;
}> = ({ scenes, script, images, workId, audios, busy, onAddAudio, onChange }) => {
  const lang = useLanguage();
  const cast = Object.entries<any>(script?.cast ?? {}).filter(([id, a]) => id !== 'narrator' && a && typeof a === 'object').map(([id, a]) => ({ id, name: String(a.name || id) }));
  const [actor, setActor] = React.useState(cast[0]?.id ?? '');
  const expressionsOf = (id: string) => Object.keys({ ...(script?.cast?.[id]?.expressions ?? {}), ...(script?.cast?.[id]?.sprites ?? {}) });
  const outfitsOf = (id: string) => [...new Set(OUTFIT_KEYS.flatMap((k) => Object.keys(script?.cast?.[id]?.[k] ?? {})))];
  const patch = (id: string, change: Partial<WorldScene>) => onChange((all) => swap(all, id, change));
  const patchAxis = (scene: WorldScene, id: string, change: Partial<WorldSceneAxis>) => onChange((all) => all.map((s) => (s.id === scene.id ? { ...s, axes: swap(s.axes, id, change) } : s)));
  const patchOption = (scene: WorldScene, axis: WorldSceneAxis, id: string, change: Partial<WorldSceneOption>) =>
    onChange((all) => all.map((s) => (s.id === scene.id ? { ...s, axes: s.axes.map((a) => (a.id === axis.id ? { ...a, options: swap(a.options, id, change) } : a)) } : s)));
  const add = (kind: SceneTemplate) => {
    const name = cast.find((c) => c.id === actor)?.name;
    if (!name) return;
    const base = typeof script?.background === 'string' ? script.background : '';
    onChange((all) => [...all, sceneTemplate(kind, { id: uid('scene'), actor, name, backdrop: base, expressions: expressionsOf(actor), outfits: outfitsOf(actor) })]);
  };
  const full = scenes.length >= MAX_WORLD_SCENES;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }} data-scene-editor>
      <div className="llm-settings-card">
        <div className="llm-settings-section-title"><span>人物の場面</span></div>
        <p className="llm-settings-help">人物の個別絵の左にボタンを出し、押すとその人物だけの場面に移ります。何をする場面かは、選択を足して自由に決められます。終えると元の画面に戻り、台本は変わりません。</p>
        <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
          <select className="llm-settings-select" style={{ width: 'auto' }} aria-label="人物" data-scene-new-actor value={actor} onChange={(e) => setActor(e.target.value)}>
            {cast.map((c) => <option key={c.id} value={c.id} data-i18n-ignore>{c.name}</option>)}
          </select>
          <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-scene-add="blank" disabled={!cast.length || full} onClick={() => add('blank')}>＋ 場面を追加</button>
        </div>
        <div className="llm-settings-row" role="group" aria-label="ひな形から作る" style={{ flexWrap: 'wrap' }}>
          <span className="llm-settings-help">ひな形から作る</span>
          {([['act', '一緒に過ごす'], ['empty', '時間帯を変える'], ['outfit', '着替える'], ['janken', '勝負する（じゃんけん）']] as const).map(([kind, label]) => {
            const bare = kind === 'outfit' && !outfitsOf(actor).length;
            return <button key={kind} type="button" className="llm-settings-btn" data-scene-add={kind} disabled={!cast.length || full || bare} title={bare ? 'この人物には衣装が登録されていません。' : undefined} onClick={() => add(kind)}>{label}</button>;
          })}
        </div>
      </div>

      {scenes.map((scene) => {
        const expressions = expressionsOf(scene.actor), outfits = outfitsOf(scene.actor);
        return (
          <div key={scene.id} className="llm-settings-card" data-scene-card={scene.id}>
            <div className="llm-slot-head">
              <input type="text" className="llm-settings-input llm-slot-label-input" aria-label="入るボタンの名前" maxLength={120} value={scene.label} onChange={(e) => patch(scene.id, { label: e.target.value })} />
              <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => onChange((all) => all.filter((s) => s.id !== scene.id))}>削除</button>
            </div>
            <div className="llm-settings-grid">
              <label className="llm-settings-field">
                <span>人物</span>
                <select className="llm-settings-select" data-scene-field="actor" value={scene.actor} onChange={(e) => patch(scene.id, { actor: e.target.value })}>
                  {cast.some((c) => c.id === scene.actor) ? null : <option value={scene.actor} data-i18n-ignore>⚠ {scene.actor}</option>}
                  {cast.map((c) => <option key={c.id} value={c.id} data-i18n-ignore>{c.name}</option>)}
                </select>
              </label>
              <Pick label="基本の背景" mark="backdrop" none="（なし）" value={scene.backdrop} names={images} onChange={(backdrop) => patch(scene.id, { backdrop })} />
              <LookPick label="待っている間の絵" mark="rest" none="（normal）" expression={scene.expression} picture={scene.picture} expressions={expressions} images={images} onChange={(look) => patch(scene.id, look)} />
              <label className="llm-settings-field">
                <span>終わるボタンの名前</span>
                <input type="text" className="llm-settings-input" maxLength={120} value={scene.exitLabel ?? ''} onChange={(e) => patch(scene.id, { exitLabel: e.target.value })} />
              </label>
              {scene.summary || scene.axes.some((a) => a.versus) ? <label className="llm-settings-field">
                <span>チャット中に終えたとき、入力欄に入れる文</span>
                <input type="text" className="llm-settings-input" data-scene-field="summary" maxLength={1000} value={scene.summary ?? ''} onChange={(e) => patch(scene.id, { summary: e.target.value })} />
                <small className="llm-settings-help">{t('{0} は勝敗の数に置き換わります。空なら何も入れません。', ['{tally}'], lang)}</small>
              </label> : null}
              {scene.axes.some((a) => a.versus) ? (
                <label className="llm-settings-field">
                  <span>チャット中、勝負のたびに送る文</span>
                  <input type="text" className="llm-settings-input" data-scene-field="report" maxLength={1000} value={scene.report ?? ''}
                    placeholder={t('（{0}と{1}。こちらは{2}、相手は{3}。{4}）', [cast.find((c) => c.id === scene.actor)?.name ?? scene.actor, scene.axes.find((a) => a.versus)!.label, '{mine}', '{theirs}', '{result}'], lang)}
                    onChange={(e) => patch(scene.id, { report: e.target.value })} />
                  <small className="llm-settings-help">{t('{0} は自分の手、{1} は相手の手、{2} は勝敗に置き換わります。空なら上の薄い文を送ります。', ['{mine}', '{theirs}', '{result}'], lang)}</small>
                </label>
              ) : null}
            </div>

            <SceneVoiceFields workId={workId} scene={scene} voice={script?.cast?.[scene.actor]?.voice} audios={audios} busy={busy} onAddAudio={onAddAudio}
              onChange={(change) => onChange((all) => all.map((s) => (s.id === scene.id ? change(s) : s)))} />

            {scene.axes.map((axis) => (
              <div key={axis.id} className="llm-slot-card" data-scene-axis-card={axis.id}>
                <div className="llm-slot-head" style={{ flexWrap: 'wrap' }}>
                  <input type="text" className="llm-settings-input llm-slot-label-input" aria-label="選択の名前" maxLength={120} value={axis.label} onChange={(e) => patchAxis(scene, axis.id, { label: e.target.value })} />
                  <select className="llm-settings-select" style={{ width: 'auto' }} aria-label="表示位置" value={axis.dock} onChange={(e) => patchAxis(scene, axis.id, { dock: e.target.value as WorldSceneDock })}>
                    <option value="left">左サイド</option><option value="right">右サイド</option><option value="bottom">下部バー</option>
                  </select>
                  {axis.versus ? <span className="llm-settings-help">人物と勝負（確定時に抽選）</span> : (
                    <select className="llm-settings-select" style={{ width: 'auto' }} aria-label="適用方法" value={axis.applyMode} onChange={(e) => patchAxis(scene, axis.id, { applyMode: e.target.value as 'immediate' | 'confirm' })}>
                      <option value="confirm">プレビュー→確定</option><option value="immediate">即時反映</option>
                    </select>
                  )}
                  <button type="button" className="llm-settings-btn llm-settings-btn--danger" onClick={() => patch(scene.id, { axes: scene.axes.filter((a) => a.id !== axis.id) })}>削除</button>
                </div>
                {axis.versus ? null : (
                  <div className="llm-settings-grid">
                    <label className="llm-settings-field">
                      <span>選択の種類</span>
                      <select className="llm-settings-select" data-scene-field="act" value={axis.act ? 'act' : ''} onChange={(e) => patchAxis(scene, axis.id, { act: e.target.value === 'act' })}>
                        <option value="">状態を選ぶ（いつもどれか1つ）</option><option value="act">行動する（何度でも選べる）</option>
                      </select>
                    </label>
                    {scene.axes.some((a) => a.id !== axis.id && !a.versus) || axis.after ? (
                      <label className="llm-settings-field">
                        <span>先に選んでおくもの</span>
                        <select className="llm-settings-select" data-scene-field="after" value={axis.after ?? ''} onChange={(e) => patchAxis(scene, axis.id, { after: e.target.value || undefined })}>
                          <option value="">なし</option>
                          {/* What waits for something itself is used up at once, and so could never be waited for. */}
                          {scene.axes.filter((a) => a.id !== axis.id && !a.versus && (!a.after || a.id === axis.after)).map((a) => <option key={a.id} value={a.id} data-i18n-ignore>{a.label}</option>)}
                        </select>
                        {axis.after ? <small className="llm-settings-help">{t('先に選ぶまでは押せません。選ぶと、先の選択は使い終わります。「チャットへ送る文」の {0} は、先に選んだものの名前になります。', ['{after}'], lang)}</small> : null}
                      </label>
                    ) : null}
                  </div>
                )}
                {axis.options.map((option) => (
                  <div key={option.id} className="llm-settings-grid" data-scene-option-row={option.id}>
                    <label className="llm-settings-field">
                      <span>選択肢名</span>
                      <input type="text" className="llm-settings-input" maxLength={120} value={option.label} onChange={(e) => patchOption(scene, axis, option.id, { label: e.target.value })} />
                    </label>
                    {axis.versus ? null : <Pick label="背景" mark="option-backdrop" none="（変えない）" value={option.backdrop ?? ''} names={images} onChange={(v) => patchOption(scene, axis, option.id, { backdrop: v || undefined })} />}
                    <Pick label={axis.versus ? '人物がこの手を出したときの表情' : '表情'} mark="expression" none="（変えない）" value={option.expression ?? ''} names={expressions} onChange={(v) => patchOption(scene, axis, option.id, { expression: v || undefined })} />
                    {!axis.versus && outfits.length ? <Pick label="衣装" mark="outfit" none={outfitIn(axis, { ...option, outfit: undefined }) === '' ? '（いつもの服）' : '（変えない）'} value={option.outfit ?? ''} names={outfits} onChange={(v) => patchOption(scene, axis, option.id, { outfit: v || undefined })} /> : null}
                    {axis.versus ? null : <>
                      <label className="llm-settings-field">
                        <span>チャットへ送る文</span>
                        <input type="text" className="llm-settings-input" data-scene-field="tell" maxLength={1000} value={option.tell ?? ''} onChange={(e) => patchOption(scene, axis, option.id, { tell: e.target.value || undefined })} />
                      </label>
                      {axis.after ? (
                        <label className="llm-settings-field">
                          <span>先に選んだものは</span>
                          <select className="llm-settings-select" data-scene-field="stays" value={option.stays ? 'stays' : ''} onChange={(e) => patchOption(scene, axis, option.id, { stays: e.target.value ? true : undefined })}>
                            <option value="">使い終わる</option><option value="stays">残る（続けて何度でも選べる）</option>
                          </select>
                        </label>
                      ) : null}
                      {axis.act && axis.options.length > 1 ? (
                        <label className="llm-settings-field">
                          <span>先に済ませておくこと</span>
                          <select className="llm-settings-select" data-scene-field="needs" value={option.needs ?? ''} onChange={(e) => patchOption(scene, axis, option.id, { needs: e.target.value || undefined })}>
                            <option value="">なし</option>
                            {axis.options.filter((o) => o.id !== option.id && (o.id === option.needs || needOf(axis, { ...option, needs: o.id }))).map((o) => <option key={o.id} value={o.id} data-i18n-ignore>{o.label}</option>)}
                          </select>
                          {option.needs && !needOf(axis, option) ? <small>この指定は使われません。先に済ませられるのは、「残る」にした選択肢か、互いに待ち合わない選択肢だけです。</small> : null}
                        </label>
                      ) : null}
                      <SceneSteps id={`${scene.id}/${axis.id}/${option.id}`} option={option} expressions={expressions} images={images} from={{ workId, voice: script?.cast?.[scene.actor]?.voice, audios, busy, onAddAudio }}
                        sources={scene.axes.find((a) => a.id === axis.after)?.options} onChange={(steps) => patchOption(scene, axis, option.id, { steps })} />
                    </>}
                    {axis.versus ? (
                      <fieldset className="llm-settings-field" style={{ border: 0, margin: 0, padding: 0 }}>
                        <span>勝てる相手の手</span>
                        <span className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
                          {axis.options.filter((o) => o.id !== option.id).map((o) => (
                            <label key={o.id} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                              <input type="checkbox" checked={!!option.beats?.includes(o.id)}
                                onChange={(e) => patchOption(scene, axis, option.id, { beats: e.target.checked ? [...(option.beats ?? []), o.id] : option.beats?.filter((b) => b !== o.id) })} />
                              <span data-i18n-ignore>{o.label}</span>
                            </label>
                          ))}
                        </span>
                      </fieldset>
                    ) : null}
                    <button type="button" className="llm-settings-btn llm-settings-btn--danger" style={{ alignSelf: 'end' }} onClick={() => patchAxis(scene, axis.id, { options: axis.options.filter((o) => o.id !== option.id) })}>この選択肢を削除</button>
                  </div>
                ))}
                <button type="button" className="llm-settings-btn" disabled={axis.options.length >= MAX_SCENE_OPTIONS}
                  onClick={() => patchAxis(scene, axis.id, { options: [...axis.options, { id: uid('opt'), label: t('選択肢 {0}', [axis.options.length + 1], lang) }] })}>＋ 選択肢を追加</button>
              </div>
            ))}
            <button type="button" className="llm-settings-btn" data-scene-add-axis disabled={scene.axes.length >= MAX_SCENE_AXES}
              onClick={() => patch(scene.id, { axes: [...scene.axes, { id: uid('axis'), label: t('選択 {0}', [scene.axes.length + 1], lang), dock: 'bottom', applyMode: 'immediate', options: [] }] })}>＋ 選択を追加</button>
            <button type="button" className="llm-settings-btn" data-scene-add-versus disabled={scene.axes.length >= MAX_SCENE_AXES || scene.axes.some((a) => a.versus)} title="手の名前と強さを自由に決められる勝負です。1つの場面に1つまで。"
              onClick={() => patch(scene.id, { axes: [...scene.axes, { id: uid('axis'), label: t('勝負', [], lang), dock: 'right', applyMode: 'confirm', versus: true, options: [1, 2, 3].map((n) => ({ id: `hand_${n}`, label: t('手 {0}', [n], lang), beats: [`hand_${(n % 3) + 1}`] })) }] })}>＋ 勝負を追加</button>
          </div>
        );
      })}
    </div>
  );
};

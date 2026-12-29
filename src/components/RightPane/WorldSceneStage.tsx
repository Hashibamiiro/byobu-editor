import React from 'react';
import { lookAsset } from '../../core/appearance';
import { faceFor } from '../../core/faceParts';
import { canPick, sceneStage, type SceneResult, type WorldScene, type WorldSceneDock } from '../../core/worldScene';
import { cancelInScene, confirmScene, leaveScene, pickInScene, reportsRounds, waitsForReply, type OpenScene, type RoundReport } from '../../store/worldScene';
import { nextStep, setSceneVoice, useSceneVoice } from '../../store/sceneVoice';
import { useViewerStore } from '../../store/useViewerStore';
import { parseChatReply } from '../../core/chatStageParser';
import { applyRegexRules, extractWorkRegexRules } from '../../core/regexEngine';
import { t, useLanguage } from '../../i18n/runtime';
import { AssetImg } from '../AssetImg';
import type { Live } from '../LiveCanvas';

const RESULTS: Record<SceneResult, string> = { win: 'あなたの勝ち', lose: 'あなたの負け', draw: 'あいこ' };

/** Every picture the scene can show is there from the start, so none appears late. */
function Pictures({ names, shown, className, live }: { names: string[]; shown: string; className: string; live?: Live }) {
  const [last, setLast] = React.useState({ shown, before: '' });
  if (last.shown !== shown) setLast({ shown, before: last.shown });
  return (
    <>
      {[...new Set([...names, shown])].filter(Boolean).map((name) => (
        <div key={name} className={className} data-on={name === shown ? 'true' : name === last.before ? 'before' : undefined} data-picture={name} aria-hidden={name !== shown}>
          <AssetImg name={name} alt="" showMissingBadge={name === shown} live={live && { ...live, hidden: name !== shown && name !== last.before }} />
        </div>
      ))}
    </>
  );
}

/** The answer to the round on the stage. Shown where the chat has no room beside it; see the CSS. */
function Answer({ script, report }: { script: any; report: RoundReport }) {
  const generating = useViewerStore((s) => s.chatGenerating);
  const messages = useViewerStore((s) => s.activeSession?.messages);
  const work = useViewerStore((s) => s.activeCartridge);
  const rules = useViewerStore((s) => s.globalRegex);
  const at = report.messageId ? (messages ?? []).findIndex((m) => m.id === report.messageId) : -1;
  const reply = at >= 0 ? messages?.[at + 1] : undefined;
  if (!work || reply?.role !== 'char') {
    return generating && !reply && report.state !== 'kept' ? <p className="byobu-scene-answer" data-scene-answer>…</p> : null;
  }
  const { lines } = parseChatReply(applyRegexRules(reply.data, [...rules, ...extractWorkRegexRules(work.card)], 'display'), script);
  return lines.length ? (
    <div className="byobu-scene-answer" data-scene-answer data-i18n-ignore tabIndex={0}>
      {lines.map((l, i) => <p key={i}>{l.speaker === 'narrator' || /^\s*[「『“‘«"']/.test(l.text) ? l.text : `「${l.text}」`}</p>)}
    </div>
  ) : null;
}

/** A character's own stage: choices left and right, the way out below. */
export const WorldSceneStage: React.FC<{ scene: WorldScene; open: OpenScene; script: any }> = ({ scene, open, script }) => {
  const lang = useLanguage();
  const { play } = open;
  const chatMode = useViewerStore((s) => s.chatMode);
  const reports = useViewerStore(reportsRounds);
  const voiceOn = useSceneVoice((s) => s.on);
  const busy = useViewerStore((s) => reportsRounds(s) && s.chatGenerating);
  const waiting = useViewerStore((s) => waitsForReply(scene, play, s));
  const actorName = script?.cast?.[scene.actor]?.name || scene.actor;
  const { backdrop, look, picture } = sceneStage(scene, play);
  const worn = play.worn ? lookAsset(script, scene.actor, { outfit: play.worn }) : undefined;
  // A hand is shown in other clothes only if there is a picture of it in them.
  const sprite = picture ?? (play.drawn ? faceFor(script?.cast?.[scene.actor], worn, look.expression) : undefined) ?? lookAsset(script, scene.actor, look) ?? '';
  const options = scene.axes.flatMap((a) => a.options);
  const steps = options.flatMap((o) => o.steps ?? []), usual = lookAsset(script, scene.actor, {}) ?? '';
  const waits = scene.picture ?? lookAsset(script, scene.actor, { ...(scene.expression ? { expression: scene.expression } : {}), ...(play.worn ? { outfit: play.worn } : {}) }) ?? '';
  const sprites = [waits, ...[...options, ...steps].flatMap((o) => [o.expression && (lookAsset(script, scene.actor, { expression: o.expression }) ?? ''), 'outfit' in o && o.outfit && (lookAsset(script, scene.actor, { outfit: o.outfit }) ?? ''), 'picture' in o && o.picture]).filter((n): n is string => !!n)];
  const versus = play.drawn && scene.axes.find((a) => a.id === play.drawn!.axis);
  const labelOf = (id: string) => versus?.options.find((o) => o.id === id)?.label ?? id;
  const { win, lose, draw } = play.tally;
  const score = t('{0}勝{1}敗{2}分け', [win, lose, draw], lang);
  const pending = scene.axes.flatMap((a) => {
    const option = a.options.find((o) => o.id === play.preview[a.id]);
    return option ? [`${a.label}：${option.label}`] : [];
  });

  const axes = (dock: WorldSceneDock) => scene.axes.filter((a) => a.dock === dock && a.options.length).map((axis) => (
    <div key={axis.id} className="byobu-axis-row" role="group" aria-label={axis.label} data-scene-axis={axis.id}>
      <span className="byobu-axis-label" data-i18n-ignore>{axis.label}</span>
      {axis.options.map((option) => {
        const preview = play.preview[axis.id] === option.id;
        const chosen = !play.preview[axis.id] && play.chosen[axis.id] === option.id;
        return (
          <button key={option.id} type="button" data-i18n-ignore data-scene-option={option.id} aria-pressed={preview || chosen}
            className={`byobu-axis-btn${chosen ? ' byobu-axis-btn--active' : ''}${preview ? ' byobu-axis-btn--preview' : ''}`}
            disabled={open.calling || open.acting || !canPick(scene, play, axis, option) || (busy && axis.applyMode === 'immediate' && !!option.tell)} onClick={() => pickInScene(scene, axis.id, option.id)}>
            {option.label}
          </button>
        );
      })}
    </div>
  ));
  const left = axes('left'), right = axes('right');

  // On a small stage the figure stands above the bar, which would hide the hands.
  // It keeps the largest height, so that it does not move with every answer.
  // Pictures made for the scene may show something in front of the figure, down to the very edge.
  const lifted = !!scene.picture || steps.some((s) => s.picture);
  const root = React.useRef<HTMLDivElement>(null), bar = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const stage = root.current, below = bar.current;
    if (!stage || !below) return;
    let size = '', most = 0;
    const fit = () => {
      const now = `${stage.clientWidth}x${stage.clientHeight}`;
      if (now !== size) { size = now; most = 0; below.style.minHeight = ''; }
      most = Math.max(most, below.offsetHeight);
      const small = stage.clientHeight < 700;
      below.style.minHeight = small || lifted ? `${most}px` : '';
      stage.style.setProperty('--scene-bar', `${most}px`);
      stage.style.setProperty('--scene-lift', small || lifted ? `${Math.min(most + 10, stage.clientHeight * 0.45)}px` : '0px');
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(stage); watch.observe(below);
    return () => watch.disconnect();
  }, [lifted]);

  return (
    <div ref={root} className="byobu-scene" data-world-scene={scene.id}>
      <div className="theatre byobu-scene-stage" data-kind="stage" role="img" aria-label={actorName} style={{ '--person': '100cqw' } as React.CSSProperties}>
        <Pictures className="byobu-scene-backdrop" shown={backdrop} names={[scene.backdrop, ...options.map((o) => o.backdrop ?? '')]} />
        <Pictures className="byobu-scene-actor" shown={sprite} names={sprites} live={{ id: scene.actor, actor: script?.cast?.[scene.actor], slot: script?.cast?.[scene.actor]?.slot, outfit: look.outfit ?? '', rest: [waits, usual] }} />
      </div>
      {left.length ? <div className="byobu-axis-bar byobu-axis-bar--left byobu-scene-bar">{left}</div> : null}
      {right.length ? <div className="byobu-axis-bar byobu-axis-bar--right byobu-scene-bar">{right}</div> : null}
      <div ref={bar} className="byobu-axis-bar byobu-axis-bar--bottom byobu-scene-bar">
        {axes('bottom')}
        <div role="status" className="byobu-scene-status" data-scene-result={play.drawn?.result}>
          {play.drawn ? (
            <>
              <span data-i18n-ignore>{t('あなた：{0}', [labelOf(play.drawn.mine)], lang)}　{actorName}：{labelOf(play.drawn.theirs)}</span>
              <b>{RESULTS[play.drawn.result]}</b>
              <small data-i18n-ignore>{score}</small>
            </>
          ) : pending.length ? <><span data-i18n-ignore>{pending.join('　')}</span>{waiting ? <span>返事を待っています</span> : null}</> : null}
        </div>
        {play.said ? <p className="byobu-scene-line" data-scene-line data-i18n-ignore>{/^\s*[「『“‘«"']/.test(play.said) ? play.said : `「${play.said}」`}</p> : null}
        {open.reports.length && (play.drawn || open.reports[open.reports.length - 1].act) && !open.acting ? <Answer script={script} report={open.reports[open.reports.length - 1]} /> : null}
        <div className="byobu-axis-row">
          {/* Always here, so that nothing else ever takes the place where one has just pressed. */}
          {scene.axes.some((a) => a.applyMode === 'confirm' && a.options.length) ? (
            <div className="byobu-scene-group">
              <button type="button" className="byobu-world-pill byobu-world-pill--active" data-scene-confirm disabled={!pending.length || waiting || open.calling || open.acting} onClick={() => void confirmScene(scene, actorName)}>確定</button>
              <button type="button" className="byobu-world-pill" data-scene-cancel disabled={!pending.length || open.calling || open.acting} onClick={cancelInScene}>取消</button>
            </div>
          ) : null}
          <div className="byobu-scene-group byobu-scene-tools">
            {chatMode && scene.axes.some((a) => a.versus || a.options.some((o) => o.tell)) ? (
              <label className="byobu-scene-reports" title="ONの間は、選んだことや勝負の結果をチャットへ送り、返事をもらいます（そのたびにLLMを1回使います）">
                <input type="checkbox" data-scene-reports checked={reports} disabled={open.calling}
                  onChange={(e) => { const { llmConfig, updateLlmConfig } = useViewerStore.getState(); updateLlmConfig({ ...llmConfig, sceneReports: e.target.checked }); }} />
                <span>毎回反応をもらう</span>
              </label>
            ) : null}
            {steps.length ? <button type="button" className="byobu-world-pill" data-scene-next disabled={!open.acting} onClick={nextStep}>次へ ▸</button> : null}
            {scene.voices || steps.some((s) => s.voice || s.sounds) ? (
              <button type="button" className="byobu-world-pill byobu-scene-voice" data-scene-voice={voiceOn ? 'on' : 'off'}
                aria-label={voiceOn ? '場面の声を消す' : '場面の声を出す'} title={voiceOn ? '場面の声を消す' : '場面の声を出す'} onClick={() => setSceneVoice(!voiceOn)}>{voiceOn ? '🔊' : '🔇'}</button>
            ) : null}
            <button type="button" className="byobu-world-pill byobu-scene-leave" data-scene-leave onClick={() => leaveScene(scene)}>
              {scene.exitLabel ? <span data-i18n-ignore>{scene.exitLabel}</span> : '元の場面に戻る'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

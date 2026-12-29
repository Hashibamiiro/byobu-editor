import { create } from 'zustand';
import { ableOf, cancelPicks, confirmPicks, pickOption, resultVoice, sceneReport, sceneSummary, startPlay, stepsFor, tellOf, type ScenePlay, type SceneStep, type SceneVoiceKey, type WorldScene } from '../core/worldScene';
import { extractWorldManifest } from '../core/interactiveBoard';
import { ttsClient } from '../core/ttsClient';
import { t } from '../i18n/runtime';
import { useCastPreview } from './castPreview';
import { useLookPreview } from './lookPreview';
import { playSteps, readyIsSaid, sayInScene, sceneIsSilent, stopSceneVoice, useSceneVoice, type SceneSpeaker } from './sceneVoice';
import { onChatSwitch, useViewerStore } from './useViewerStore';
import { wear, wornNow } from './wardrobe';

/**
 * What became of a round in the chat: kept here, on its way, or part of the chat.
 * `messageId` is the message that told of it, which finds the answer to this round.
 */
export type RoundReport = { state: 'kept' | 'sending' | 'told'; messageId?: string; /** Something done, which has no score. */ act?: boolean };
const unsaid = (r: RoundReport) => r.state === 'kept' && !r.act;

/** The scene that is open. It lives here only: nothing of it is written to the work. */
export type OpenScene = {
  /** Another one each time a scene is entered. */
  visit: number;
  workId: string;
  sceneId: string;
  play: ScenePlay;
  /** One for each round played. */
  reports: RoundReport[];
  /** The call for this round has been made. */
  called?: boolean;
  /** Confirmed; the hands are shown when the call is over. */
  calling?: boolean;
  /** What was chosen is being played. */
  acting?: boolean;
  fromRoster?: boolean;
};

export const useWorldScene = create<{ open: OpenScene | null }>(() => ({ open: null }));

let visits = 0;
/** Counts what is sent to the chat, so that a round waiting for its call sees it even when it is over. */
let chatStarts = 0;
/** Left while a round was on its way to the chat; if it does not arrive, the score is drafted after all. */
const leftBehind = new Map<number, { workId: string; scene: WorldScene; play: ScenePlay; reports: RoundReport[]; fromRoster?: boolean }>();

const previewing = (workId: string) =>
  useCastPreview.getState().preview?.owner === workId || useLookPreview.getState().preview?.owner === workId;

function speakerOf(workId: string, scene: WorldScene): SceneSpeaker {
  const work = useViewerStore.getState().activeCartridge;
  const voice: unknown = work?.id === workId ? (work.card.data.extensions?.byobu?.cast as any)?.[scene.actor]?.voice : undefined;
  return { workId, id: scene.actor, ...(typeof voice === 'string' && voice.trim() ? { voice } : {}) };
}
const say = (workId: string, scene: WorldScene, name: SceneVoiceKey) => {
  if (scene.voices?.[name]) void sayInScene(name, speakerOf(workId, scene), [() => scene.voices?.[name]]);
};

export function enterScene(workId: string, scene: WorldScene): void {
  const { castTurn, chatMode, leftViewMode } = useViewerStore.getState();
  if (castTurn || previewing(workId)) return;
  // The answers of the character appear in the chat, which the roster would cover.
  const fromRoster = chatMode && leftViewMode === 'roster';
  if (fromRoster) useViewerStore.setState({ leftViewMode: 'story' });
  stopSceneVoice();
  useWorldScene.setState({ open: { visit: (visits += 1), workId, sceneId: scene.id, play: { ...startPlay(scene, wornNow(scene.actor)), said: scene.voices?.open?.text }, reports: [], ...(fromRoster ? { fromRoster } : {}) } });
  say(workId, scene, 'open');
  // Text for the two moments that cannot wait is made ahead.
  const who = speakerOf(workId, scene);
  const texts = (['ready', 'call'] as const).flatMap((name) => { const cue = scene.voices?.[name]; return who.voice && cue?.text && !cue.audio ? [{ voice: who.voice, text: cue.text }] : []; });
  if (texts.length && useSceneVoice.getState().on) ttsClient.prefetchBatch(texts);
}

export function pickInScene(scene: WorldScene, axisId: string, optionId: string): void {
  const open = useWorldScene.getState().open;
  if (!open || open.sceneId !== scene.id || open.calling || open.acting) return;
  // Said once in a round, however often the reader changes the hand.
  const viewer = useViewerStore.getState(), now = scene.axes.some((a) => a.id === axisId && !a.versus && a.applyMode === 'immediate');
  const picks = { [axisId]: optionId }, tell = now && reportsRounds(viewer) ? tellOf(scene, picks, open.play) : '';
  if (tell && viewer.chatGenerating) return;
  const calls = !open.called && scene.axes.some((a) => a.id === axisId && a.versus);
  useWorldScene.setState({ open: { ...open, play: pickOption(scene, open.play, axisId, optionId), ...(calls ? { called: true } : {}) } });
  if (now) answerChoice(scene, open.visit, open.play, picks, tell);
  if (!calls) return;
  if (scene.voices?.ready) say(open.workId, scene, 'ready');
  else stopSceneVoice();
}

const onStage = (visit: number, change: (now: OpenScene) => Partial<OpenScene>) => {
  const now = useWorldScene.getState().open;
  if (now?.visit === visit) useWorldScene.setState({ open: { ...now, ...change(now) } });
};
/** Plays steps on the stage. `quiet`: the last line does not stay, since an answer follows. False if another voice has taken over. */
async function act(scene: WorldScene, visit: number, steps: SceneStep[], quiet: boolean): Promise<boolean> {
  const open = useWorldScene.getState().open;
  if (open?.visit !== visit) return false;
  onStage(visit, () => ({ acting: true }));
  const how = await playSteps('act', speakerOf(open.workId, scene), steps, ({ expression, picture, voice }) => onStage(visit, ({ play }) => ({
    play: { ...play, said: voice?.text, ...(picture ? { shown: { picture } } : expression ? { shown: { expression } } : {}) },
  })));
  onStage(visit, ({ play }) => ({ acting: false, play: quiet ? { ...play, said: undefined } : play }));
  return how === 'ended';
}

/** What was chosen is played; in a chat it is also told to the character, whose answer follows when that is over. */
function answerChoice(scene: WorldScene, visit: number, before: ScenePlay, picks: Record<string, string>, tell: string): void {
  const open = useWorldScene.getState().open;
  if (open?.visit !== visit) return;
  const steps = stepsFor(scene, before, picks, !!tell);
  if (steps.length) void act(scene, visit, steps, !!tell);
  else stopSceneVoice();
  if (!tell) return;
  const at = open.reports.length;
  onStage(visit, ({ reports }) => ({ reports: [...reports, { state: 'sending', act: true }] }));
  void useViewerStore.getState().sendChatMessage(tell, null, (messageId) => report(visit, at, { state: 'told', messageId }), () => {
    const current = useWorldScene.getState().open;
    return !current || current.visit === visit;
  }).then((saved) => { if (!saved) report(visit, at, { state: 'kept' }); });
}

export function cancelInScene(): void {
  useWorldScene.setState(({ open }) => ({ open: open && !open.calling && !open.acting ? { ...open, play: cancelPicks(open.play) } : open }));
}

export function closeScene(left = false): void {
  if (!useWorldScene.getState().open) return;
  stopSceneVoice(left);
  useWorldScene.setState({ open: null });
}

/** Whether each round is told to the character, who then answers. */
export const reportsRounds = (s: { chatMode: boolean; llmConfig: { sceneReports?: boolean } }): boolean =>
  s.chatMode && s.llmConfig.sceneReports !== false;

const picksHand = (scene: WorldScene, play: ScenePlay) => scene.axes.some((a) => a.versus && play.preview[a.id]);

/** A round waits for the answer to the one before. */
export const waitsForReply = (scene: WorldScene, play: ScenePlay, s: { chatMode: boolean; chatGenerating: boolean; llmConfig: { sceneReports?: boolean } }): boolean =>
  reportsRounds(s) && s.chatGenerating && (picksHand(scene, play) || !!tellOf(scene, play.preview, play));

function report(visit: number, round: number, change: RoundReport): void {
  const put = (all: RoundReport[]) => all.map((r, i) => (i === round ? { ...change, ...(r.act ? { act: true } : {}) } : r));
  const open = useWorldScene.getState().open;
  if (open?.visit === visit) useWorldScene.setState({ open: { ...open, reports: put(open.reports) } });
  const pending = leftBehind.get(visit);
  if (!pending) return;
  pending.reports = put(pending.reports);
  if (pending.reports.some((r) => r.state === 'sending')) return;
  const { workId, scene, play, reports, fromRoster } = pending;
  leftBehind.delete(visit);
  if (!reports.some(unsaid) || !draftScore(workId, scene, play)) return;
  // The draft is in the chat, which the roster covers again.
  if (fromRoster && useViewerStore.getState().leftViewMode === 'roster') useViewerStore.setState({ leftViewMode: 'story' });
}

function draftScore(workId: string, scene: WorldScene, play: ScenePlay): boolean {
  const text = sceneSummary(scene, play, (w, l, d) => t('{0}勝{1}敗{2}分け', [w, l, d]));
  if (text) void useViewerStore.getState().dispatchBoardAction(text, workId);
  return !!text;
}

/** The hands are drawn and shown; not before, so nothing can give them away. */
function showHands(scene: WorldScene, name: string, visit: number, claimVoice: () => boolean): void {
  const open = useWorldScene.getState().open;
  if (open?.visit !== visit) return;
  const viewer = useViewerStore.getState();
  const play = confirmPicks(scene, open.play);
  const text = reportsRounds(viewer) ? [tellOf(scene, open.play.preview, open.play), sceneReport(scene, play, name, t)].filter(Boolean).join('\n') : '';
  const round = open.reports.length;
  useWorldScene.setState({ open: { ...open, play, called: false, calling: false, reports: [...open.reports, { state: text ? 'sending' : 'kept' }] } });
  // What is being typed stays there; this goes past the input box.
  if (text) {
    let messageId: string | undefined;
    void viewer.sendChatMessage(text, null, (id) => { messageId = id; report(visit, round, { state: 'told', messageId }); }, () => {
      // Read aloud unless the reader has gone on to another hand.
      const current = useWorldScene.getState().open;
      return !current || (current.visit === visit && current.play.drawn === play.drawn);
    })
      .then(async (saved) => {
        if (saved) return;
        report(visit, round, { state: 'kept' });
        // No answer will come: the set words after all.
        if (!(await sceneIsSilent())) return;
        const now = useWorldScene.getState().open;
        if (now?.visit === visit && play.drawn && now.play.drawn === play.drawn && claimVoice()) say(now.workId, scene, resultVoice(play.drawn.result));
      });
  }
}

export async function confirmScene(scene: WorldScene, name: string): Promise<void> {
  const open = useWorldScene.getState().open;
  if (!open || open.sceneId !== scene.id || open.calling || open.acting || waitsForReply(scene, open.play, useViewerStore.getState())) return;
  const able = ableOf(scene, open.play, open.play.preview);
  // Some of it cannot be done any more. What is left is shown first, to be confirmed as it is.
  if (Object.keys(able).length !== Object.keys(open.play.preview).length) { useWorldScene.setState({ open: { ...open, play: { ...open.play, preview: able } } }); return; }
  if (!picksHand(scene, open.play)) {
    const picks = open.play.preview, tell = reportsRounds(useViewerStore.getState()) ? tellOf(scene, picks, open.play) : '';
    useWorldScene.setState({ open: { ...open, play: confirmPicks(scene, open.play) } });
    answerChoice(scene, open.visit, open.play, picks, tell);
    return;
  }
  const { visit, workId } = open;
  const before = chatStarts, told = reportsRounds(useViewerStore.getState());
  let settled = false, voiceClaimed = false;
  const claimVoice = () => { if (voiceClaimed) return false; voiceClaimed = true; return true; };
  const settle = () => {
    const now = useWorldScene.getState().open;
    if (settled || now?.visit !== visit) return;
    settled = true;
    // Something else was sent meanwhile, answered or not: the hand stays chosen, to be confirmed again.
    if (told && (chatStarts !== before || useViewerStore.getState().chatGenerating)) {
      useWorldScene.setState({ open: { ...now, calling: false } });
      if (useSceneVoice.getState().now === 'round') stopSceneVoice();
    } else showHands(scene, name, visit, claimVoice);
  };
  useWorldScene.setState({ open: { ...open, calling: true } });
  // Something to do was chosen together with the hand: it comes first.
  const first = stepsFor(scene, open.play, open.play.preview, told);
  if (first.length) {
    const mine = await act(scene, visit, first, true);
    if (useWorldScene.getState().open?.visit !== visit) return;
    if (!mine) { settle(); return; }
  }
  // Confirmation still counts after another voice took over, but never steals it back.
  if (!(await readyIsSaid())) { settle(); return; }
  if (useWorldScene.getState().open?.visit !== visit) return;
  if (told && chatStarts !== before) { settle(); return; }
  // In a chat the character answers in words of its own, right after the hands.
  const result = () => { const now = useWorldScene.getState().open; return now?.visit === visit && now.play.drawn && now.reports[now.reports.length - 1]?.state === 'kept' && claimVoice() ? scene.voices?.[resultVoice(now.play.drawn.result)] : undefined; };
  // Ended before its first sound, a call never shows the hands by itself.
  void sayInScene('round', speakerOf(workId, scene), [() => scene.voices?.call, result], settle).then(settle);
}

export function leaveScene(scene: WorldScene): void {
  const open = useWorldScene.getState().open;
  if (!open) return;
  const { workId, play, reports, visit } = open;
  const { chatMode } = useViewerStore.getState();
  closeScene(true);
  // Drafted, never sent, and only when a round is not part of the chat.
  const drafted = chatMode && reports.some(unsaid) && draftScore(workId, scene, play);
  if (!drafted && reports.some((r) => r.state === 'sending')) leftBehind.set(visit, { workId, scene, play, reports, fromRoster: open.fromRoster });
  if (!drafted && open.fromRoster) useViewerStore.setState({ leftViewMode: 'roster' });
  // The only voice that outlasts its scene.
  say(workId, scene, 'leave');
}

// Clothes stay on when the scene is left.
useWorldScene.subscribe(({ open }, { open: was }) => {
  if (!open || open.visit !== was?.visit || open.play.worn === undefined || open.play.worn === was.play.worn) return;
  const scene = extractWorldManifest(useViewerStore.getState().activeCartridge?.card).scenes?.find((x) => x.id === open.sceneId);
  if (scene) wear(open.workId, scene.actor, open.play.worn);
});
// Whoever goes elsewhere has left the scene.
useViewerStore.subscribe((s, b) => {
  if (s.chatGenerating && !b.chatGenerating) chatStarts += 1;
  if (s.activeCartridge?.id !== b.activeCartridge?.id || s.chatMode !== b.chatMode) { leftBehind.clear(); stopSceneVoice(); }
  if (!useWorldScene.getState().open) return;
  // A chat that gets its id with the first message is still the same one; see onChatSwitch.
  const chat = s.activeSession?.id !== b.activeSession?.id && !(b.chatMode && s.chatMode && !b.activeSession);
  if (s.activeCartridge?.id !== b.activeCartridge?.id || chat || s.chatMode !== b.chatMode || (s.castTurn && !b.castTurn)
    || s.stagePosition?.index !== b.stagePosition?.index || s.viewMode !== b.viewMode || s.activeCharSlot !== b.activeCharSlot
    || s.leftViewMode !== b.leftViewMode || s.rosterSelectedId !== b.rosterSelectedId || (s.activeBoardId && !b.activeBoardId)) closeScene();
});
onChatSwitch(() => { leftBehind.clear(); stopSceneVoice(); closeScene(); });
// A preview is drawn on the stage beneath.
useCastPreview.subscribe((s) => { if (s.preview) closeScene(); });
useLookPreview.subscribe((s) => { if (s.preview) closeScene(); });

import { create } from 'zustand';
import { ttsClient } from '../core/ttsClient';
import { playSounds, wakeSounds } from '../core/sceneSounds';
import type { SceneStep, SceneVoiceCue } from '../core/worldScene';

/**
 * The voices of a scene. They share the one voice of the app: whatever else starts
 * to speak ends them, and they end whatever was speaking. A cue that cannot be
 * played is passed over in silence.
 */
const KEY = 'byobu.sceneVoice';
const stored = (): boolean => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };

/** `now` names what is being said, until its last sound is over. */
export const useSceneVoice = create<{ on: boolean; now: string }>(() => ({ on: stored(), now: '' }));

export type SceneSpeaker = { workId: string; voice?: string; /** The id in the cast. */ id?: string };
/** `left`: the reader has left the scene, and nothing else has taken its place. */
type Outcome = 'ended' | 'stopped' | 'left';

let turn = 0;
let begun = false;
/** The turn that was ended by leaving. */
let leaving = 0;
const cutShort = (mine: number): Outcome => (mine === leaving ? 'left' : 'stopped');
/** Ends the step being played, and what is heard of it. */
let endStep: (() => void) | null = null;
let owned: (() => boolean) | null = null;
let hushSounds: (() => void) | null = null;
let done: Promise<Outcome> = Promise.resolve('ended');

/** How long the picture may wait for the sound that goes with it. */
const START_MS = 1500;
/** How long a call may keep the hands back. */
const READY_MS = 3000;

function sayOne(who: SceneSpeaker, cue: SceneVoiceCue, onStart: () => void): Promise<Outcome> {
  begun = !!cue.audio;
  return new Promise((resolve) => {
    let over = false;
    const finish = (outcome: Outcome) => {
      if (over) return;
      over = true;
      release();
      resolve(outcome);
    };
    ttsClient.cancelTurn(true);
    const release = ttsClient.bindTurn({
      speaker: who.id,
      onPlaybackStart: () => { if (!over) { begun = true; onStart(); } },
      onLineEnd: () => finish('ended'),
      onError: () => finish('ended'),
      onRelease: () => finish('stopped'),
    });
    if (cue.audio) {
      void ttsClient.playAsset(who.workId, cue.audio, { startMs: cue.startMs, endMs: cue.endMs })
        .then((how) => finish(how === 'stopped' ? 'stopped' : 'ended'));
    } else if (who.voice && cue.text) {
      // Text that has to be made first must not hold up the picture.
      if (ttsClient.getLineStatus(who.voice, cue.text) !== 'cached') onStart();
      void ttsClient.speak(who.voice, cue.text);
    } else finish('ended');
  });
}

/**
 * Say cues one after another. Each is asked for when its turn comes, since the
 * second may depend on what `onStart` settles. `onStart` runs exactly once, with
 * the first sound, or at once when there is none, unless something stops it first.
 */
export function sayInScene(name: string, who: SceneSpeaker, cues: ReadonlyArray<() => SceneVoiceCue | undefined>, onStart?: () => void, evenMuted = false): Promise<Outcome> {
  const mine = (turn += 1);
  endStep?.();
  owned = null;
  const audible = () => evenMuted || useSceneVoice.getState().on;
  let shown = false;
  const show = () => {
    if (shown || mine !== turn) return;
    shown = true;
    onStart?.();
  };
  const run = async (): Promise<Outcome> => {
    for (const next of cues) {
      if (mine !== turn) return cutShort(mine);
      const cue = audible() ? next() : undefined;
      if (!cue) { show(); continue; }
      // Auditions of materials have a player of their own; silence leaves them alone.
      if (!useSceneVoice.getState().now) window.dispatchEvent(new Event('byobu-preview-stop'));
      useSceneVoice.setState({ now: name });
      const late = setTimeout(show, START_MS);
      const how = await sayOne(who, cue, show);
      clearTimeout(late);
      if (mine !== turn) return cutShort(mine);
      // Taken over by another voice, the picture still has to change.
      show();
      if (how === 'stopped') return audible() ? 'stopped' : 'ended';
    }
    return 'ended';
  };
  begun = false;
  if (useSceneVoice.getState().now) {
    useSceneVoice.setState({ now: '' });
    ttsClient.stopPlaybackOnly();
  }
  done = run().finally(() => { if (mine === turn) useSceneVoice.setState({ now: '' }); });
  return done;
}

/** Long enough to be read, where nothing is heard. */
const readingMs = (said: string) => Math.min(9000, 900 + said.length * 110);
/** A picture alone, or with a sound that could not be played. */
const LOOK_MS = 1300;
const BREATH_MS = 220;

/**
 * Steps of a scene, one after another: a picture, with voice and sounds at the same time. The turn is held
 * all along, silent or not, so the answer from the chat waits for the end. `onStep` puts each on the stage.
 */
export function playSteps(name: string, who: SceneSpeaker, steps: ReadonlyArray<SceneStep>, onStep: (step: SceneStep) => void, evenMuted = false): Promise<Outcome> {
  const mine = (turn += 1);
  endStep?.();
  if (useSceneVoice.getState().now) ttsClient.stopPlaybackOnly();
  else window.dispatchEvent(new Event('byobu-preview-stop'));
  begun = false;
  useSceneVoice.setState({ now: name });
  if (steps.some((s) => s.sounds)) wakeSounds();
  let taken = false, lastBinding = ttsClient.playbackTurn;
  const stillOwns = () => ttsClient.playbackTurn === lastBinding;
  owned = stillOwns;
  const run = async (): Promise<Outcome> => {
    for (const step of steps) {
      if (mine !== turn) return cutShort(mine);
      if (!stillOwns()) taken = true;
      onStep(step);
      const on = evenMuted || useSceneVoice.getState().on, from = performance.now(), said = step.voice?.text ?? '';
      const sounds = on && step.sounds ? playSounds(who.workId, step.sounds) : null;
      hushSounds = sounds?.stop ?? null;
      let ended = false, speaking = on && !taken && !!step.voice;
      const pressed = new Promise<void>((r) => { endStep = () => { ended = true; r(); }; });
      const mineToEnd = endStep;
      const played = (async () => {
        const voice = speaking ? sayOne(who, step.voice!, () => {}).finally(() => { speaking = false; }) : null;
        if (voice) lastBinding = ttsClient.playbackTurn;
        const [how] = await Promise.all([voice, sounds?.done]);
        // Another voice of the app has begun: the rest goes on without one.
        if (how === 'stopped' && !ended && useSceneVoice.getState().on) taken = true;
        const heard = performance.now() - from, silent = heard < 500;
        const least = step.ms ?? (!silent ? heard + BREATH_MS : said ? readingMs(said) : LOOK_MS);
        await new Promise((r) => setTimeout(r, Math.max(0, least - heard)));
      })();
      await Promise.race([played, pressed]);
      sounds?.stop();
      // Whatever has begun meanwhile has put its own there.
      if (endStep === mineToEnd) endStep = hushSounds = null;
      if (mine !== turn) return cutShort(mine);
      if (speaking && stillOwns()) ttsClient.cancelTurn(true);
    }
    return taken || !stillOwns() ? 'stopped' : 'ended';
  };
  done = run().finally(() => { if (mine === turn) { owned = null; useSceneVoice.setState({ now: '' }); } });
  return done;
}

/** On to the next step. */
export const nextStep = (): void => endStep?.();

/** Ends what is being said, and what would have followed. */
export function stopSceneVoice(left = false): void {
  if (left) leaving = turn;
  turn += 1;
  endStep?.();
  hushSounds?.();
  const canStopVoice = !owned || owned();
  owned = null;
  if (!useSceneVoice.getState().now) return;
  useSceneVoice.setState({ now: '' });
  if (canStopVoice) ttsClient.cancelTurn(true);
}

/** Resolves when a call that can already be heard is over. */
export async function readyIsSaid(): Promise<boolean> {
  if (useSceneVoice.getState().now !== 'ready' || !begun) return true;
  // A timeout may advance this scene; a foreground voice that took over must keep its turn.
  return (await Promise.race([done, new Promise<Outcome>((r) => setTimeout(() => r('ended'), READY_MS))])) === 'ended';
}

/** Resolves when the scene is silent, its farewell included: false if something else took its place. */
export async function sceneIsSilent(): Promise<boolean> {
  for (;;) {
    const waited = done, how = await waited;
    if (how === 'stopped') return false;
    if (waited === done) return true;
  }
}

export function setSceneVoice(on: boolean): void {
  useSceneVoice.setState({ on });
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* for this visit only */ }
  // The one waiting for the end hears that it is over, not that it was replaced.
  if (!on && useSceneVoice.getState().now) { hushSounds?.(); if (!owned || owned()) ttsClient.cancelTurn(true); }
}

// The other way round: an audition ends the voice of a scene.
const audition = (e: Event) => {
  if (useSceneVoice.getState().now && (e.type !== 'byobu-preview-state' || (e as CustomEvent).detail?.active)) stopSceneVoice();
};
for (const type of ['byobu-preview-stop', 'byobu-preview-request', 'byobu-preview-state']) window.addEventListener(type, audition);

import {useIsMobile} from '../../hooks/useIsMobile';
import { isLead, readingTime, voiceLine, type StageWork } from '../../core/episodes';
import { SoundPlayback } from '../../core/soundPlayback';
import { db } from '../../db/database';
import {countdown,isInfoOnlyLine,lineAudioText,audioProgress,previousLineTarget,nextLineTarget} from '../../core/playback';
import {StoryText} from '../StoryText';
import {cueAt} from '../../core/curtain';
import {cueSymbol} from '../../core/placement';
import {assetResolver} from '../../core/assetResolver';
import {useSoundNav,setSoundLine,requestPreview,pausePreview,stopPreview} from '../../store/soundNav';
import {useDirectionNav} from '../../store/directionNav';
import {useLanguage, translateText as ui, t} from '../../i18n/runtime';
import {useScriptNav,selectScriptLine} from '../../store/scriptNav';
import {useEditorControls,useEditorControl} from '../../store/editorControls';
import {source} from '../../core/packed';
import {TakeEditorFeature,loadPackAudioModule} from '../lazyFeatures';
import React from 'react';
import { useViewerStore } from '../../store/useViewerStore';
import { parseProseWithMarkers } from '../../core/markerParser';
import { TimelineSyncEngine } from '../../core/syncEngine';
import { resolveVoice } from '../../core/ttsText';
import { ttsClient } from '../../core/ttsClient';
import { RangeInput } from '../RangeInput';

import { stageAt } from '../../core/stage';
import { setLookPreview } from '../../store/lookPreview';
import { appearanceAsset } from '../../store/lookPreview';
import { setCastPreview, clearCastEnded, markCastEnded, useCastEnd } from '../../store/castPreview';
import { isVoiceOnlySpeaker } from '../../core/speakerEdit.ts';
import { parseChatReply } from '../../core/chatStageParser';
import { ChatScriptShadow, useChatScript } from './ChatScriptShadow';
import { resolveUserIdentity } from '../../core/persona';
import { applyRegexRules, extractWorkRegexRules } from '../../core/regexEngine';
import { ChatComposer } from './ChatComposer';
import { MessageEditor, MessageTools } from './ChatMessageTools';
import { isCut, sentFromOf } from '../../core/chatEdit';
import { useChatVoice } from '../../store/chatVoice';
import { ChatLinePlay, ChatReplyPlay, chatVoiceKey, voicedLines } from './ChatLinePlay';
const syncEngine = new TimelineSyncEngine();

const DialoguePlayback: React.FC<{ raw: string }> = ({ raw }) => {
  const { getMergedVars, applySyncVisual } = useViewerStore();
  const parsed = parseProseWithMarkers(raw);
  if (parsed.lines.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
      {parsed.lines.map((line) => {
        const voice = resolveVoice(line.speaker);
        if (!voice) return null;
        return (
          <button
            key={line.quoteIndex}
            type="button"
            title={`${line.speaker ?? ''}「${line.text}」`}
            onClick={() => {
              const vars = getMergedVars();
              const unsubscribe = ttsClient.bindTurn({
                onLineStart: (qi) => {
                  const state = syncEngine.onPlaybackEvent(parsed, vars, qi, 'start');
                  if (state) applySyncVisual(state);
                },
                onLineEnd: (qi) => {
                  const state = syncEngine.onPlaybackEvent(parsed, vars, qi, 'end');
                  if (state) applySyncVisual(state);
                  unsubscribe();
                },
                onError: () => unsubscribe(),
              });
              void ttsClient.speak(voice, line.text, line.quoteIndex);
            }}
            style={{ padding: '3px 8px', borderRadius: 999, border: '1px solid var(--fuf-border)', background: 'var(--fuf-surface2)', color: 'var(--fuf-text)', cursor: 'pointer', fontSize: 11 }}
          >
            🔊 {line.speaker ?? `台詞${line.quoteIndex + 1}`}
          </button>
        );
      })}
    </div>
  );
};

function formatProseParagraphs(raw: string): React.ReactNode[] {
  const cleaned = raw
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(thoughts?|thinking|reasoning|analysis)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(thoughts?|thinking|reasoning|analysis)>/gi, '')
    .replace(/<<\s*act\s*:[^>]*>>/g, '')
    .replace(/\[\[(?:FUF|byobu:[^\]]+)\]\]/gi, '')
    .trim();

  const lines = cleaned.split(/\r?\n/);
  return lines.map((line, i) => {
    if (!line.trim()) {
      return <div key={i} style={{ height: 10 }} />;
    }
    const isDialogue = /「[^」]*」/.test(line);
    return (
      <p
        key={i}
        style={{
          margin: '0 0 6px',
          lineHeight: 'var(--byobu-line-height, 1.75)',
          fontSize: 'var(--byobu-font-size, 14.5px)',
          fontFamily: 'var(--byobu-font-family, inherit)',
          color: isDialogue ? 'var(--fuf-text)' : 'var(--fuf-prose)',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
      >
        {line}
      </p>
    );
  });
}

/** `work`: an episode, which is read and played like the script but not edited. `ended`: it was played to its end. */
export const CastStory: React.FC<{ work?: StageWork; ended?: () => void; head?: React.ReactNode }> = ({ work, ended, head }) => {
  const { activeCartridge: own, castTurn, setViewMode, clearScene } = useViewerStore();
  const activeCartridge = work ?? own, reading = !!work;
  // Takes, checks and lengths are kept by the number of a line; those of an episode are not those of the script.
  const at = (i: number) => voiceLine(work, i);
  /** In an episode: lines whose sound cannot be played, and whether none can be made for the others. */
  const voiceless = React.useRef({ lines: new Set<number>(), made: false, told: '', mute: false });
  // The stage is cleared at the end, and with it what was said about a missing voice; the reader may want to know still.
  const finished = () => { ended?.(); if (voiceless.current.told) useViewerStore.setState({ notice: voiceless.current.told }); };
  const script = activeCartridge?.card.data.extensions?.byobu;
  const active = React.useRef<HTMLButtonElement>(null);
  const paused=!!castTurn?.paused;
  const replay=React.useRef(0);
  const moving=React.useRef(false);
  const pendingSeek=React.useRef<number | undefined>(undefined);
  // Independent selection token: only an explicit follow-up action cancels a
  // pending body click, not the natural end of the currently playing line.
  const selection=React.useRef(0);
  const cancelPendingSeek=()=>{
    window.clearTimeout(pendingSeek.current);
    pendingSeek.current=undefined;
    selection.current++;
  };
  React.useEffect(()=>()=>{window.clearTimeout(pendingSeek.current);selection.current++;},[activeCartridge]);
  const [mix] = React.useState(()=>new SoundPlayback());
  React.useEffect(()=>{
    const unsubscribe = useViewerStore.subscribe((state,prev)=>{
      if (prev.castTurn && !state.castTurn && !moving.current) mix.stop();
    });
    return ()=>{ unsubscribe(); mix.stop(); };
  },[mix]);
  const soundLine=useSoundNav(s=>s.line);
  const preview=useSoundNav(s=>s.preview);
  const soundOpen=soundLine!==null;
  useLanguage();
  const nav=useDirectionNav(s=>s.nav);
  const scriptOpen=useScriptNav(s=>s.open);
  const scriptIndex=useScriptNav(s=>s.index);
  const takeLine=useScriptNav(s=>s.takeLine);
  const position=useViewerStore(s=>s.stagePosition);
  const cursor=position && position.owner===activeCartridge ? position.index : 0;
  const dock=React.useRef<HTMLElement>(null);
  const [packing,setPacking]=React.useState('');
  const [editor,setEditor]=React.useState<number|null>(null);
  const [minimalDock,setMinimalDock]=React.useState(false);
  const takeGuard=React.useRef<(()=>boolean)|null>(null);
  useEditorControl('take',editor!==null?()=>{const guard=takeGuard.current;if(guard)return guard();setEditor(null);return true}:null);
  const stackedLayout=useIsMobile();
  const hold=React.useRef<number>();
  const suppress=React.useRef(false);
  const suppressTimer=React.useRef<number>();
  const cancelHold=()=>{window.clearTimeout(hold.current);};
  const clearSuppressTimer=()=>{window.clearTimeout(suppressTimer.current);};
  const releaseSuppressAfterClick=()=>{
    if(!suppress.current)return;
    clearSuppressTimer();
    suppressTimer.current=window.setTimeout(()=>{suppress.current=false;},0);
  };
  React.useEffect(()=>{window.addEventListener('blur',cancelHold);return ()=>{cancelHold();window.removeEventListener('blur',cancelHold)}},[activeCartridge,stackedLayout,scriptOpen,soundOpen]);
  React.useEffect(()=>{
    const release=()=>{cancelHold();releaseSuppressAfterClick();};
    const blur=()=>{cancelHold();clearSuppressTimer();suppress.current=false;};
    window.addEventListener('pointerup',release);
    window.addEventListener('pointercancel',release);
    window.addEventListener('blur',blur);
    return ()=>{cancelHold();clearSuppressTimer();window.removeEventListener('pointerup',release);window.removeEventListener('pointercancel',release);window.removeEventListener('blur',blur);};
  },[]);
  React.useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{
      if(e.key===' '||e.key==='Enter'||e.key==='Escape'){clearSuppressTimer();suppress.current=false;}
      const st=useViewerStore.getState();
      if(useSoundNav.getState().line!==null||document.querySelector('dialog:modal,[aria-modal="true"],[role="alertdialog"],.direction-panel,.script-editor,.byobu-floating-pane:not(.byobu-floating-pane--min),[data-asr-modal]:not([data-asr-minimized="true"]),.settings-shade'))return;
      if(editor!==null){
        if(e.key==='Escape'&&!e.isComposing&&!st.overlayMode&&!e.defaultPrevented){e.preventDefault();const guard=useEditorControls.getState().take;if(guard)guard();else setEditor(null)}
        return;
      }
      if(e.defaultPrevented||e.isComposing||e.metaKey||e.altKey||e.ctrlKey||e.shiftKey||e.repeat||st.overlayMode||st.openMenu||st.mobDrawer) return;
      const el=e.target as HTMLElement;
      if(el.closest?.('input,select,textarea,[contenteditable=true],a') || (el.closest?.('button') && !el.closest('.audio-controls') && e.key===' ')) return;
      const key=e.key.toLowerCase();
      const action=new Map([[' ','[data-cast-play]'],['j','[data-prev-line]'],['k','[data-next-line]'],['home','[data-first-line]'],['r','[data-repeat]']]).get(key);
      if(!action) return;
      e.preventDefault();dock.current?.querySelector<HTMLButtonElement>(action)?.click();
    };
    window.addEventListener('keydown',onKey);return ()=>window.removeEventListener('keydown',onKey);
  },[editor]);

  const [, refresh] = React.useReducer((i:number)=>i+1,0);
  React.useEffect(()=>ttsClient.setCallbacks({onStatusChange:refresh}),[]);
  const begin=React.useRef<()=>void>(()=>{}), ready0=reading&&!ttsClient.loadingAudio;
  React.useEffect(()=>{ if(ready0)begin.current(); },[ready0]);
  React.useEffect(() => {
    active.current?.scrollIntoView({block:'nearest'});
  }, [castTurn?.index]);
  React.useLayoutEffect(()=>{
    if(soundOpen)dock.current?.parentElement?.querySelector('.sound-index[aria-current="true"]')?.scrollIntoView({block:'nearest'});
  },[soundLine,soundOpen]);
  React.useEffect(() => () => { if (useViewerStore.getState().castTurn) clearScene(); }, [activeCartridge, clearScene, reading]);
  React.useEffect(() => {
    // While developing, React takes every effect back once as soon as it has run: what closing an episode has just restored stays.
    let begun = false; queueMicrotask(() => { begun = true; });
    return () => { if (begun && !reading) clearCastEnded(); };
  }, [reading]);
  // Who has gone at the end of a line stays gone as long as the script is the same, also when a memory or something else of the work is saved.
  const played = React.useRef({ id: activeCartridge?.id, script });
  React.useEffect(() => {
    const was = played.current; played.current = { id: activeCartridge?.id, script };
    if (reading || !useCastEnd.getState().end || (was.id === activeCartridge?.id && was.script === script)) return;
    if (was.id !== activeCartridge?.id || JSON.stringify(was.script) !== JSON.stringify(script)) clearCastEnded();
  }, [activeCartridge, script, reading]);
  if (!script?.lines.length) return null;
  const ownerId = activeCartridge?.id ?? '';
  const { cast, lines } = script;
  const infoOnly=lines.map(isInfoOnlyLine);
  const audioTexts=lines.map(lineAudioText);
  const jobs=lines.map((l,i)=>({voice:cast[l.speaker]?.voice??'',text:audioTexts[i],quoteIndex:i}));
  // Pending/unreviewed lines stay blocked even when a shared standard cache chunk exists.
  const stale=jobs.map(j=>!infoOnly[j.quoteIndex]&&ttsClient.isStaleLine(at(j.quoteIndex)));
  const origins=jobs.map((j,i)=>infoOnly[j.quoteIndex]?'info':stale[i]?'generated':source(!!ttsClient.chosen(at(j.quoteIndex)),lines[j.quoteIndex].audioParts));
  const states=jobs.map(({quoteIndex:i,voice,text})=>{
    if(infoOnly[i])return 'info';
    if(stale[i])return 'stale';
    if(origins[i]==='embedded'&&lines[i].audioParts?.some(k=>!assetResolver.hasExact(k)))return 'missing';
    return origins[i]!=='generated'?'cached':ttsClient.getLineStatus(voice,text);
  });
  const missing=jobs.filter(j=>states[j.quoteIndex]==='missing');
  const pending=ttsClient.batching || states.includes('queued');
  const failed=jobs.filter(j=>states[j.quoteIndex]==='error');
  const prepare=(retry=false)=>{
    if(pending){ttsClient.cancelTurn();return;}
    const standard=jobs.filter(j=>origins[j.quoteIndex]==='generated'&&!!j.voice);
    if(!standard.length)return;
    if(ttsClient.needsStorage(standard)){
      useViewerStore.setState({notice:'一時保持の上限（分割後200件）を超えます。端末保存をONにしてから一括生成してください。'});return;
    }
    ttsClient.prepare(retry?failed:standard.filter(j=>states[j.quoteIndex]!=='cached'));
  };
  const {ready, total: audioTotal, infoOnly: infoTotal}=audioProgress(lines,i=>states[i]==='cached');
  const play = (index: number, continuous: boolean, run=++replay.current) => {
    const line = lines[index];
    const infoLine=isInfoOnlyLine(line);
    if (!infoLine && ttsClient.loadingAudio) return;
    setLookPreview(null);
    setCastPreview(null);
    clearCastEnded();
    if(!infoLine && ttsClient.isStaleLine(at(index))){
      if(useViewerStore.getState().castTurn)clearScene(true);
      else mix.stop();
      useViewerStore.setState({notice:`${index+1}行目は本文または話者の変更後に音声を確認していないため再生できません。`});
      return;
    }
    setEditor(null);
    const previous = useViewerStore.getState().stagePosition;
    const previousIndex = previous && previous.owner===activeCartridge ? previous.index : -1;
    // Resolve the actual target line before seeking so skipped voiceless lines
    // do not leave out-of-range loops playing while the next line loads.
    let seekIndex = index;
    if (continuous && line) {
      while (seekIndex < lines.length) {
        const cand = lines[seekIndex];
        if (isInfoOnlyLine(cand)) { seekIndex++; continue; }
        const candActor = cast[cand.speaker];
        const candAudio = reading || !!ttsClient.chosen(at(seekIndex)) || (!!cand.audioParts?.length && source(false, cand.audioParts) === 'embedded');
        if (candActor && (candActor.voice || candAudio)) break;
        seekIndex++;
      }
    }
    // Keep the ordinary speech, timer and CG reset. Only the synchronous
    // clearScene inside this manual move may spare the shared loop sources.
    const prior = useViewerStore.getState().castTurn;
    if (!line || prior?.run !== run) {
      moving.current = !!(prior && line && seekIndex < lines.length && previous?.owner===activeCartridge);
      try {
        if (moving.current) mix.seek(script.sounds ?? [],seekIndex+1);
        setViewMode('multi',undefined,true);
      } finally { moving.current=false; }
    }
    if (!line) { useViewerStore.setState({stagePosition:undefined}); return; }
    if (infoLine) {
      // Info-only lines never synthesize or play audio. Keep their stage cue
      // transition (start + afterCast) and advance immediately so playback
      // cannot stall waiting for an audio end event that will never arrive.
      const infoActor = cast[line.speaker];
      const voiceOnly = !!infoActor && isVoiceOnlySpeaker(script, index, line.speaker);
      const image = infoActor && !voiceOnly ? (appearanceAsset(script,index,line.speaker) ?? stageAt(script,index).image) : undefined;
      const turn: NonNullable<typeof castTurn> = {run,paused:false,leaving:false,index,previousIndex, slot: voiceOnly || !infoActor ? 0 : infoActor.slot, image, playing: true};
      useViewerStore.setState({castTurn:turn,stagePosition:{owner:activeCartridge,index}});
      markCastEnded(ownerId,index);
      if (continuous) {
        if (index + 1 < lines.length) play(index + 1, true, run);
        else {
          useViewerStore.setState({stagePosition:{owner:activeCartridge!,index}});
          clearScene(true);
          finished();
        }
      } else clearScene(true);
      return;
    }
    const actor = cast[line.speaker];
    const speakText = audioTexts[index];
    const hasAudio = !!ttsClient.chosen(at(index)) || (!!line.audioParts?.length && source(false, line.audioParts) === 'embedded');
    // In an episode everything is read: what has no voice stays for as long as it takes to read.
    const silent = reading && (voiceless.current.lines.has(index) || (!hasAudio && (!actor?.voice || voiceless.current.made)));
    if (!silent && (!actor || (!actor.voice && !hasAudio))) {
      if (continuous && index + 1 < lines.length) {
        play(index + 1, true, run);
        return;
      }
      if (useViewerStore.getState().castTurn) clearScene(true);
      else mix.stop();
      if (!continuous) {
        useViewerStore.setState({notice:`${actor?.name ?? line.speaker}の声（voice）が未設定のため再生できません。人物管理で声を設定してください。`});
      }
      return;
    }
    // Offstage speakers are voice-only: keep their voice/audio, but do not
    // enter, replace, focus or dim any stage performer (including same slot).
    const voiceOnly = isVoiceOnlySpeaker(script, index, line.speaker);
    const image = voiceOnly ? undefined : (appearanceAsset(script,index,line.speaker) ?? stageAt(script,index).image);
    const turn: NonNullable<typeof castTurn> = {run,paused:false,leaving:false,index,previousIndex, slot: voiceOnly ? 0 : actor.slot, image, playing: false};
    const current = () => useViewerStore.getState().castTurn === turn;
    useViewerStore.setState({castTurn:turn, stagePosition:{owner:activeCartridge,index}});
    let over = false;
    const lineEnd = () => {
        if (!current()) return;
        // The speech has actually finished (not paused/aborted): apply the
        // line's end cues before the next line or final stop.
        markCastEnded(ownerId, index);
        const finish = () => {
          if (!current()) return;
          if (continuous) {
            if (index + 1 < lines.length) play(index+1,true,run);
            else {
              // Keep the final line (with its applied afterCast) on stage.
              useViewerStore.setState({stagePosition:{owner:activeCartridge!,index}});
              clearScene(true);
              finished();
            }
          } else clearScene(true);
        };
        const frame=cueAt(lines,index);
        if (!continuous||!frame||frame.end!==index) return finish();
        turn.leaving=true;
        useViewerStore.setState({castTurn:turn});
        // The exit of the picture is still part of the play: whoever speaks meanwhile ends it.
        let gone = false;
        const leave = ttsClient.bindTurn({ onRelease: () => { if (!gone && current()) clearScene(true); } });
        turn.timer=countdown( Math.min(5000,Math.max(0,frame.art.exitMs??frame.art.ms??600))+40,()=>{ gone = true; leave(); finish(); });
        if(turn.paused)turn.timer.pause();
    };
    const quiet = silent && !voiceless.current.mute && !!script.sounds?.some((s) => s.enabled);
    if (silent && !quiet) {
      turn.playing = true;
      turn.timer = countdown(readingTime(line.text), lineEnd);
      useViewerStore.setState({castTurn:turn});
      return;
    }
    const unsubscribe = ttsClient.bindTurn({
      speaker: quiet ? undefined : line.speaker,
      // Something else speaks now: the play is over, not waiting for a line that never ends.
      onRelease: () => { if (!over && current()) clearScene(true); },
      onPlaybackStart: () => {
        if (!current()) return;
        turn.cameraStart??=ttsClient.cameraClock;
        turn.playing = true;
        useViewerStore.setState({castTurn:turn});
      },
      onLineEnd: () => {
        over = true;
        unsubscribe();
        lineEnd();
      },
      onError: message => {
        over = true;
        unsubscribe();
        if (!current()) return;
        if (quiet) { voiceless.current.mute = true; ttsClient.cancelTurn(true); play(index, continuous, run); return; }
        if (reading && !voiceless.current.lines.has(index)) {
          // The memory goes on without the voice: of this line, or of all that would have to be made.
          voiceless.current.lines.add(index);
          if (!hasAudio) voiceless.current.made = true;
          ttsClient.cancelTurn(true);
          play(index, continuous, run);
          voiceless.current.told = t('声を再生できないため、文字だけで続けます。（{0}）',[ui(message)]);
          useViewerStore.setState({notice:voiceless.current.told});
          return;
        }
        clearScene(true); useViewerStore.setState({notice:message});
      }
    }, script.sounds?.length && activeCartridge ? async ctx=>{
      await mix.prepare(script.sounds!,index+1,async asset=>{
        const row = await db.assets.get([activeCartridge.id,asset]);
        if (!row) throw Error('音素材なし');
        return ctx.decodeAudioData(await row.blob.arrayBuffer());
      }, continuous && index+1<lines.length,n=>{
        const l=script.lines[n-1];
        if(isInfoOnlyLine(l))return 0;
        return ttsClient.knownSeconds(ctx,at(n-1),l.audioParts,script.cast[l.speaker].voice,lineAudioText(l));
      });
      return (duration,last)=>mix.start(ctx,duration,last);
    } : undefined);
    if(quiet){void ttsClient.playQuiet(at(index),readingTime(line.text));return;}
    const chosen=ttsClient.chosen(at(index));
    if(chosen) void ttsClient.playTake(chosen);
    else if(source(false,line.audioParts)==='embedded')void ttsClient.playPacked(at(index),line.audioParts!);
    else void ttsClient.speak(actor.voice,speakText,at(index));
  };
  begin.current=()=>play(0,true);
  const style: React.CSSProperties = {color:'var(--fuf-text)',background:'var(--fuf-surface2)',border:'1px solid var(--fuf-border)',borderRadius:8,padding:'6px 10px',cursor:'pointer'};
  const pos=Math.max(0,Math.min(soundLine ?? castTurn?.index ?? cursor,lines.length-1));
  const seek=(index:number)=>{
    cancelPendingSeek();
    setLookPreview(null);
    setCastPreview(null);
    clearCastEnded();
    if(useViewerStore.getState().castTurn) clearScene(true);
    setEditor(null);
    useViewerStore.setState({stagePosition:{owner:activeCartridge,index}});
  };
  // The first click of a double-click must not tear down the playing mixer.
  // A natural line end keeps the token, so a click just before the end still
  // selects its line; play/stop/pause/seek/double-click invalidate it.
  const selectPosition=(index:number)=>{
    cancelPendingSeek();
    if (!castTurn) return seek(index);
    const token=selection.current;
    pendingSeek.current=window.setTimeout(()=>{
      pendingSeek.current=undefined;
      if (selection.current!==token) return;
      seek(index);
    },350);
  };
  const stop=()=>{cancelPendingSeek();clearScene(true);};
  const goHome=()=>{
    cancelPendingSeek();
    setEditor(null);setCastPreview(null);clearCastEnded();clearScene(true);useViewerStore.setState({stagePosition:undefined});
  };
  const label=castTurn ? paused?'再開':'一時停止' : pos?'ここから再生':'通し再生';
  const openEditor=(i:number)=>{
    if(reading||ttsClient.loadingAudio||isInfoOnlyLine(lines[i]))return;
    clearScene(true);seek(i);setEditor(i);
  };
  const lineEdit=(index:number,script:boolean)=>{
    if(reading||ttsClient.loadingAudio||packing)return;
    if(isInfoOnlyLine(lines[index]))return;
    cancelPendingSeek();
    if(script&&castTurn)clearScene(true);
    window.dispatchEvent(new CustomEvent('byobu-line-edit',{detail:{index,script,voice:()=>openEditor(index)}}));
  };
  // 台本編集からの手動依頼で、既存のテイク編集をその行で開く（音声は生成しない）。
  React.useEffect(()=>{
    if(reading||takeLine===null||takeLine>=lines.length)return;
    if(useSoundNav.getState().line!==null)return;
    if(ttsClient.loadingAudio)return;
    useScriptNav.setState({takeLine:null});
    if(isInfoOnlyLine(lines[takeLine]))return;
    openEditor(takeLine);
  });
  const playManual=(index:number,continuous:boolean)=>{cancelPendingSeek();play(index,continuous);};
  const playPrevious=()=>{
    // Read the live cursor so rapid repeated J/button presses each step back once
    // instead of replaying the same target from a stale render closure.
    const live=useViewerStore.getState();
    const livePos=Math.max(0,Math.min(soundLine ?? live.castTurn?.index ?? (live.stagePosition?.owner===activeCartridge?live.stagePosition.index:0),lines.length-1));
    const backward=previousLineTarget(lines,livePos,i=>{
      const line=lines[i];
      const actor=cast[line.speaker];
      const candAudio=reading||!!ttsClient.chosen(at(i))||(!!line.audioParts?.length&&source(false,line.audioParts)==='embedded');
      return !!actor&&(!!actor.voice||candAudio);
    });
    if(!backward)return;
    cancelPendingSeek();
    if(backward.voiced)play(backward.index,true);
    else seek(backward.index);
  };
  const playNext=()=>{
    // Read the live cursor so rapid repeated K/button presses each advance once
    // instead of replaying the same target from a stale render closure.
    const live=useViewerStore.getState();
    const livePos=Math.max(0,Math.min(soundLine ?? live.castTurn?.index ?? (live.stagePosition?.owner===activeCartridge?live.stagePosition.index:0),lines.length-1));
    const forward=nextLineTarget(lines,livePos,i=>{
      const line=lines[i];
      const actor=cast[line.speaker];
      const candAudio=reading||!!ttsClient.chosen(at(i))||(!!line.audioParts?.length&&source(false,line.audioParts)==='embedded');
      return !!actor&&(!!actor.voice||candAudio);
    });
    if(!forward)return;
    cancelPendingSeek();
    if(forward.voiced)play(forward.index,true);
    else seek(forward.index);
  };
  const toggle=async()=>{
    cancelPendingSeek();
    if(!castTurn) return play(pos,true);
    const update=(value:boolean)=>{
      castTurn.paused=value;
      if(value)castTurn.timer?.pause();else castTurn.timer?.resume();
      useViewerStore.setState({castTurn});
    };
    const target=!castTurn.paused;
    update(target);
    try { await ttsClient.pauseAudio(target); }
    catch {
      if(useViewerStore.getState().castTurn===castTurn && castTurn.paused===target){
        update(!target);
        useViewerStore.setState({notice:'音声の一時停止・再開ができませんでした。'});
      }
    }
  };
  const posLine=lines[pos];
  const posInfoOnly=isInfoOnlyLine(posLine);
  const ahead=isLead(lines[0])?1:0;
  const posLabel=`${Math.max(1,pos+1-ahead)} / ${lines.length-ahead}　${posInfoOnly?'情報のみ':cast[posLine.speaker]?.name??''}`;
  return <><div className={nav?"cue-layout":"story-layout"}>
    {nav&&<div className="cue-key" data-i18n-ignore>{nav.name} ｜ {ui('保存先：')}{nav.range}　{ui('● 1行　◆ 開始　┃ 継続　↩ 基本へ　◇ 境界　◈ 場面＋行')}</div>}
    <div className="byobu-chat-scroll byobu-prose-area">
    {head}
    {lines.map((line,i)=>{
      if(isLead(line))return null;
      const infoOnlyLine=isInfoOnlyLine(line);
      const actor=cast[line.speaker] ?? {name:'',slot:0,voice:''};
      const speakText=audioTexts[i]; const selected=castTurn?.index===i;
      const status=selected ? (paused?'一時停止中':castTurn.playing?'再生中':'生成中') : (infoOnlyLine?'情報のみ':'再生');
      const mark=nav?.rows[i];
      const blocked=stale[i];
      const originLabel=infoOnlyLine?'情報のみ':ui(({take:'採用テイク',embedded:'同梱音声',generated:'標準音声'} as Record<string,string>)[origins[i]] ?? '');
      const hint=reading?ui('ダブルクリックでここから再生'):ui(stackedLayout?'長押しで音声編集':'右クリックで音声編集・左長押しで台本編集・タッチ長押しで音声編集');
      const buttonTitle=infoOnlyLine
        ? `情報のみ（音声なし）・${hint}`
        : blocked
          ? `${actor.name}・${ui('音声確認待ち')}・${originLabel}：${stackedLayout?'':ui('再生不可')+' / '}${hint}`
          : (ttsClient.failure(actor.voice,speakText)??`${actor.name}・${originLabel}：${ui('再生')} / ${hint}`);
      return <div key={line.lineId ? `line:${line.lineId}` : `legacy:${i}`} className={nav||soundOpen?'cue-row':''} data-line={i} data-info-only={infoOnlyLine?'true':undefined} data-current={i===pos} data-script-selected={scriptOpen&&scriptIndex===i?'true':undefined} style={{display:'flex',alignItems:'baseline',gap:8,margin:nav?'0':'12px 0' ,padding:6,borderRadius:8,background:(selected||(!castTurn && i===pos && (!!position||soundOpen)))?'var(--fuf-surface2)':undefined}}>
        {soundOpen&&<button className="cue-index sound-index" aria-current={i===soundLine} title="この行だけ再生" aria-label={`${i+1}行目だけ再生`} disabled={ttsClient.loadingAudio} onClick={()=>requestPreview(i,false)}>{i+1}</button>}
        {soundOpen&&<button type="button" className="cue-play sound-play" style={style} title="この行だけ再生" aria-label={`${i+1}行目だけ再生`} disabled={ttsClient.loadingAudio} onClick={()=>requestPreview(i,false)}>▶</button>}
        {mark&&nav&&<button className="cue-index" data-bar={mark.start>=0} onClick={()=>nav.move(i)} title={(()=>{const detail=mark.dot&&mark.boundary?ui(mark.reset?'基本へ＋行指定':mark.start===i?'場面開始＋行指定':'境界＋行指定'):mark.dot?ui('この行のみ'):mark.start>=0?ui(`${mark.start+1}〜${mark.end+1}行`):'';return detail?t('{0}行目 {1}',[i+1,detail]):ui(`${i+1}行目`);})()}>
         {i+1}<b className={mark.dot&&mark.boundary?'cue-both':undefined}>{cueSymbol(mark,i)}</b></button>}
        {nav&&<button type="button" className="cue-play nav-play" style={style} title={`${i+1}行目を選択`} aria-label={`${i+1}行目を選択`} onClick={()=>nav.move(i)}>▶</button>}
        {scriptOpen&&!soundOpen&&!nav&&<button type="button" className="cue-index script-index" aria-current={scriptIndex===i?'true':undefined} title={`${i+1}行目を台本編集で選択`} aria-label={`${i+1}行目を台本編集で選択`} onClick={()=>selectScriptLine(i)} style={{flex:'0 0 auto',minWidth:'2.2em',textAlign:'right',padding:'4px 2px',fontWeight:scriptIndex===i?700:undefined}}>{i+1}</button>}
        {!soundOpen&&!nav&&<button ref={selected?active:null} style={{...style,boxSizing:'border-box',flex:'0 0 35px',width:35,height:34,padding:0,lineHeight:'32px'}} className={infoOnlyLine?'info-only-play':undefined} data-info-only={infoOnlyLine?'true':undefined} aria-label={infoOnlyLine?`情報のみ ${line.text}`:`${actor.name} ${ui(blocked?'音声確認待ち':status)}`} title={buttonTitle}
          onContextMenu={e=>{e.preventDefault();cancelHold();if(suppress.current)return;suppress.current=true;lineEdit(i,false)}}
          onPointerDown={e=>{cancelHold();clearSuppressTimer();suppress.current=false;if(e.button!==0)return;const script=e.pointerType==='mouse'&&!stackedLayout;hold.current=window.setTimeout(()=>{suppress.current=true;lineEdit(i,script)},510)}}
          onPointerUp={()=>{cancelHold();releaseSuppressAfterClick();}} onPointerCancel={()=>{cancelHold();releaseSuppressAfterClick();}} onPointerLeave={cancelHold}
          onClick={()=>{if(suppress.current){suppress.current=false;clearSuppressTimer();return;}if(infoOnlyLine){playManual(i,true);return;}selected?stop():playManual(i,false)}}>{infoOnlyLine ? <span className="info-only-mark" aria-hidden="true">ℹ</span> : selected?(castTurn.playing?'■':'⏳'):blocked?'🔒':states[i]==='cached'?'▶':states[i]==='queued'?'⏳':(states[i]==='error'||states[i]==='missing')?'⚠':'🔊'}</button>}
        <span className={infoOnlyLine?'audio-line audio-line--info':'audio-line'} data-info-only={infoOnlyLine?'true':undefined} title={scriptOpen?'クリックでこの行を台本編集で選択':soundOpen?`${i+1}行目を選択` : "クリックで位置を選択・ダブルクリックでここから再生"} onClick={e=>{const s=window.getSelection();if(!s?.toString()||!e.currentTarget.contains(s.anchorNode)){if(scriptOpen){selectScriptLine(i);return}soundOpen?setSoundLine(i):nav?nav.move(i):selectPosition(i)}}} onDoubleClick={()=>{cancelPendingSeek();if(!nav&&!soundOpen&&!scriptOpen)play(i,true)}} style={{color:!infoOnlyLine&&actor.slot?undefined:'var(--fuf-prose)'}}>
          {infoOnlyLine ? (<>
            <span className="info-only-status" data-i18n-ignore="">{ui('情報のみ')}</span>
            <StoryText text={line.text}/>
          </>) : actor.slot ? (<>
            <span className="audio-line-speaker" data-i18n-ignore="">{actor.name}</span>
            {/^\s*[「『“‘«"']/.test(line.text)?' ':'「'}
            <StoryText text={line.text}/>
            {/^\s*[「『“‘«"']/.test(line.text)?null:'」'}
          </>) : (<>{reading&&line.speaker!=='narrator'&&actor.name?<span className="audio-line-speaker" data-i18n-ignore="">{actor.name}</span>:null}<StoryText text={line.text}/></>)}
        </span>
      </div>;
    })}
  </div></div>
  {!soundOpen && editor!==null && lines[editor] && <TakeEditorFeature.Component parts={lines[editor].audioParts} key={editor} line={editor} text={lineAudioText(lines[editor])} name={cast[lines[editor].speaker].name} voice={cast[lines[editor].speaker].voice} voices={[...new Set(Object.values(cast).map(a=>a.voice))]} close={()=>setEditor(null)} guard={takeGuard}
    featureName="take-editor"
    fallback={<section className="take-editor lazy-inline-panel" role="status" aria-live="polite" data-lazy-loading="take-editor"><span>音声編集を読み込み中…</span><button type="button" onClick={()=>setEditor(null)}>キャンセル</button></section>}
    errorClassName="take-editor"
    errorTitle="音声編集を読み込めませんでした。"
    dismissLabel="閉じる"
    onDismiss={()=>setEditor(null)}/>}
  {soundOpen ? <section ref={dock} className="audio-dock" data-paused={!!preview?.paused} aria-label="音響編集の再生">
    <div className="audio-track" aria-live="polite"><b>{posLabel}</b>
      <span>{preview ? preview.paused?'一時停止中':preview.continuous?'連続再生中':'この行を再生中' : '行番号で再生・本文で選択'}</span>
    </div>
    <div className="audio-controls">
      <button data-cast-play disabled={ttsClient.loadingAudio} onClick={()=>requestPreview(pos,true)}>▶ ここから再生</button>
      <button disabled={!preview} onClick={pausePreview}>{preview?.paused?'再開':'一時停止'}</button>
      <button title="停止" disabled={!preview} onClick={stopPreview}>■ 停止</button>
    </div>
  </section> : <section ref={dock} data-paused={paused} data-minimal={minimalDock?'true':undefined} className={`audio-dock${minimalDock?' audio-dock--minimal':''}`} {...(nav?{inert:''}:{})} aria-label="音声コントロール">
    {minimalDock ? (
      <div className="audio-dock-minimal-row">
        <span className="audio-dock-minimal-pos" title={posLabel}>{Math.max(1,pos+1-ahead)}/{lines.length-ahead} {posInfoOnly?'情報のみ':cast[posLine.speaker]?.name??''}</span>
        <div className="audio-controls audio-controls--minimal">
          <button hidden data-first-line title="最初に戻る" disabled={!pos&&!castTurn} onClick={goHome}>↺</button>
          <button data-prev-line title="前の台詞" disabled={!pos} onClick={()=>playPrevious()}>◀</button>
          <button hidden data-repeat onClick={()=>playManual(pos,false)}>再生し直す</button>
          <button data-cast-play disabled={ttsClient.loadingAudio} title={label} onClick={toggle}>{paused||!castTurn?'▶':'Ⅱ'}</button>
          <button data-next-line title="次の台詞" disabled={pos===lines.length-1} onClick={()=>playNext()}>▶</button>
          <button title="停止" disabled={!castTurn} onClick={stop}>■</button>
        </div>
        <button
          type="button"
          className="audio-dock-tri-btn"
          data-audio-dock-minimal-toggle="true"
          title="音声コントロールを展開"
          aria-label="音声コントロールを展開"
          aria-expanded={false}
          onClick={()=>setMinimalDock(false)}
        >▲</button>
      </div>
    ) : (
      <>
        <div className="audio-track"><b>{posLabel}</b>
        <RangeInput type="range" aria-label="台詞位置" min={0} max={lines.length-1} value={pos} onChange={e=>seek(Number(e.target.value))}/>
        {!reading && !castTurn && <label title="この作品の生成音声をブラウザに保存します。端末保存済みの音声は制作バックアップZIPに含まれます。軽量JSONには含まれません。OFFでも保存済みの音声は残ります。"><input data-store-audio type="checkbox" checked={ttsClient.saveEnabled} disabled={pending||ttsClient.editingTake||ttsClient.loadingAudio} onChange={e=>void ttsClient.setSaving(e.target.checked)}/>端末保存</label>}
        {!reading && !castTurn && editor===null && ttsClient.hasSaved && <button disabled={pending||ttsClient.loadingAudio} title="この作品の生成音声を削除" onClick={()=>{if(window.confirm('この作品の別テイク・採用設定を含む生成音声を端末から削除して保存をOFFにしますか？ 作品本体は残ります。'))void ttsClient.setSaving(false,true)}} className="erase-voice">削除</button>}
        </div>
        <div className="audio-controls">
          {!reading && !castTurn && editor===null && <button data-edit-line-audio title="この行の音声を編集" onClick={()=>openEditor(pos)}>編集</button>}
          <button data-first-line title="最初に戻る" disabled={!pos&&!castTurn} onClick={goHome}>↺</button>
          <button data-prev-line title="前の台詞" disabled={!pos} onClick={()=>playPrevious()}>◀</button>
          <button hidden data-repeat onClick={()=>playManual(pos,false)}>再生し直す</button>
          <button data-cast-play disabled={ttsClient.loadingAudio} title={label} onClick={toggle}>{paused||!castTurn?'▶ ':'Ⅱ '}{label}</button>
          <button data-next-line title="次の台詞" disabled={pos===lines.length-1} onClick={()=>playNext()}>▶</button>
          <button title="停止" disabled={!castTurn} onClick={stop}>■</button>
        {!reading && !castTurn && editor===null && activeCartridge && ready===audioTotal && <button data-pack disabled={!!packing||pending||ttsClient.loadingAudio} onClick={async()=>{
          const count=(kind:string)=>origins.filter(o=>o===kind).length;
          const infoCount=count('info');
          if(!window.confirm(`${activeCartridge.name}（${lines.length}行）\n採用テイク ${count('take')}行 ／ 同梱 ${count('embedded')}行 ／ 標準 ${count('generated')}行${infoCount?` ／ 情報のみ ${infoCount}行`:''}\n鑑賞用の音声付き.charxを書き出します。未採用テイク・編集履歴・追加モジュールは含みません。`))return;
          setPacking('準備中…');
          try{
            let packAudio:Awaited<ReturnType<typeof loadPackAudioModule.load>>['packAudio'];
            try{({packAudio}=await loadPackAudioModule.load())}
            catch{useViewerStore.setState({notice:'書き出し機能の読み込みに失敗しました。通信状況を確認して、もう一度お試しください。'});return}
            const file=await packAudio(activeCartridge,setPacking);
            useViewerStore.setState({notice:`ダウンロードを開始しました：${file}（ブラウザのダウンロード一覧をご確認ください）`});
          }catch(e){useViewerStore.setState({notice:e instanceof Error?e.message:'書き出しに失敗しました。'})}finally{setPacking('')}
        }}>{packing||'書き出し'}</button>}
        {!reading && !castTurn && editor===null && <button data-prepare disabled={ttsClient.loadingAudio||(!pending&&ready===audioTotal)}
          title="未生成の行を最後まで順番に生成します。待機枠は24件。"
          onClick={()=>prepare()}>
          {pending?'■ 生成中止':ready===audioTotal?'✓ 準備完了':'一括事前生成'} {ready}/{audioTotal}{infoTotal?`（音声${audioTotal}行・情報${infoTotal}行）`:''}
        </button>}
        </div>
        {ttsClient.storageWarning && <div role="alert">{ttsClient.storageWarning}</div>}
        {!reading&&!!missing.length&&<div role="status" className="failures">同梱音声が不足しています（{missing.length}行）。素材を含む制作ZIPまたは元の作品を読み込んでください。</div>}
        {!reading && !!failed.length && !castTurn && editor===null && <div className="failures" role="status">
          <button disabled={pending||ttsClient.loadingAudio} onClick={()=>prepare(true)}>失敗分だけ再試行（{failed.length}行）</button>
          {[...new Set(failed.map(j=>ttsClient.failure(j.voice,audioTexts[j.quoteIndex])))].map(msg=><div key={msg}>{failed.filter(j=>ttsClient.failure(j.voice,audioTexts[j.quoteIndex])===msg).map(j=>j.quoteIndex+1).join('・')}行：{msg}</div>)}
        </div>}
        <button
          type="button"
          className="audio-dock-tri-btn audio-dock-tri-btn--corner"
          data-audio-dock-minimal-toggle="true"
          title="ミニマル表示に折りたたむ"
          aria-label="ミニマル表示に折りたたむ"
          aria-expanded={true}
          onClick={()=>setMinimalDock(true)}
        >▼</button>
      </>
    )}
  </section>}</>;
};

const InteractiveChatView: React.FC = () => {
  const {
    activeCartridge,
    activeSession,
    chatGenerating,
    chatStreamingText,
    personaState,
    roleplayActorId,
    globalRegex,
    regenerateChatMessage,
    swipeChatMessage,
    importChatReplyToScript,
  } = useViewerStore();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  // A reply hidden by a rule has no lines to press, but can still be read aloud.
  const speakingKey = useChatVoice((s) => s.now?.key);

  const messages = activeSession?.messages ?? [];
  const shadow = useChatScript();
  const script = activeCartridge?.card.data.extensions?.byobu;
  const userIdentity = resolveUserIdentity(personaState, script, roleplayActorId);
  // Told by the last reply, in the variant shown.
  const readFrom = sentFromOf([...messages].reverse().find((m) => m.role === 'char'));
  const combinedRegex = React.useMemo(
    () => (activeCartridge ? [...globalRegex, ...extractWorkRegexRules(activeCartridge.card)] : globalRegex),
    [activeCartridge, globalRegex],
  );

  const [editingKey, setEditing] = React.useState<string | null>(null);
  // The message may be deleted from another one while its text is open.
  const editing = messages.some((m, i) => (m.id ?? String(i)) === editingKey) ? editingKey : null;
  const sessionId = activeSession?.id;
  React.useEffect(() => setEditing(null), [sessionId]);

  const shownBefore = React.useRef<{ session?: string; count: number }>({ count: 0 });
  React.useEffect(() => {
    const el = scrollRef.current;
    const before = shownBefore.current;
    shownBefore.current = { session: sessionId, count: messages.length };
    // After a deletion the reader stays where the message was.
    if (!el || (before.session === sessionId && messages.length < before.count)) return;
    // A chat just opened is at its end at once; what is added to it glides in.
    el.scrollTo({ top: el.scrollHeight, ...(before.session === sessionId && before.count > 0 ? {} : { behavior: 'instant' as const }) });
  }, [sessionId, messages.length, chatStreamingText, chatGenerating]);

  if (!activeCartridge) return null;

  const renderParsedLines = (
    parsed: ReturnType<typeof parseChatReply>,
    displayText: string,
    raw: string,
    allowPlay: boolean,
    ttsParsed: ReturnType<typeof parseChatReply> | null,
    canMapLinesIndividually: boolean,
    voiceKey: string,
  ) => {
    const voiced = allowPlay && canMapLinesIndividually && ttsParsed ? voicedLines(ttsParsed.lines) : [];
    if (!parsed.lines.length) {
      if (parsed.directionsOnly) return <p aria-hidden="true">…</p>;
      const trimmedDisplay = displayText.trim();
      if (!trimmedDisplay) {
        return <p style={{ margin: 0, color: 'var(--fuf-prose)', opacity: 0.7 }}>{raw.trim() ? '（表示ルールにより非表示）' : '…'}</p>;
      }
      return <p style={{ margin: 0, color: 'var(--fuf-prose)' }}>{trimmedDisplay}</p>;
    }
    return parsed.lines.map((line, lineIdx) => {
      const isNarrator = line.speaker === 'narrator';
      const hasBracket = /^\s*[「『“‘«"']/.test(line.text);
      const spoken = voiced.find((l) => l.line === lineIdx);
      return (
        <div key={lineIdx} className="byobu-chat-line-row">
          {spoken ? <ChatLinePlay voiceKey={voiceKey} line={spoken} following={voiced.filter((l) => l.line > lineIdx)} name={line.speakerName} /> : null}
          <div className={`byobu-chat-line-text${isNarrator ? ' byobu-chat-line-narrator' : ''}`}>
            {!isNarrator ? (
              <>
                <span className="byobu-chat-line-speaker">{line.speakerName}</span>
                {hasBracket ? line.text : `「${line.text}」`}
              </>
            ) : (
              line.text
            )}
          </div>
        </div>
      );
    });
  };

  return (
    <div className="byobu-chat-mode-wrap" data-editing={editing ? 'true' : undefined}>
      <div ref={scrollRef} className="byobu-chat-scroll byobu-prose-area byobu-chat-mode-scroll">
        {shadow ? <ChatScriptShadow key={sessionId ?? ''} text={shadow.text} sent={shadow.sent} scroller={scrollRef} /> : null}
        {messages.length === 0 && !chatGenerating ? (
          <div className="byobu-chat-empty">
            {shadow
              ? '下の入力欄からメッセージを送信すると、この台本の続きとして会話が始まります。'
              : <>チャットモードです。下の入力欄からメッセージを送信すると、{activeCartridge.name}との会話が始まります。</>}
          </div>
        ) : null}

        {messages.map((msg, idx) => {
          const key = msg.id ?? String(idx);
          const later = messages.length - 1 - idx;
          const tools = <MessageTools index={idx} id={msg.id ?? `#${idx}`} later={later} disabled={chatGenerating} onEdit={() => setEditing(key)} />;
          const editor = editing === key
            ? <MessageEditor index={idx} message={msg} later={later} disabled={chatGenerating} close={() => setEditing((now) => (now === key ? null : now))} />
            : null;
          const sentFrom = idx > 0 && !!msg.id && msg.id === readFrom
            ? <div className="byobu-chat-sent-from" data-sent-from role="note">ここより前は、長さの都合でAIに送られていません</div>
            : null;
          if (msg.role === 'user') {
            return (
              <React.Fragment key={key}>
              {sentFrom}
              <div className="byobu-chat-bubble byobu-chat-bubble-user">
                <div className="byobu-chat-role">
                  <span>{userIdentity.userName}</span>
                  {userIdentity.isCastRoleplay ? (
                    <span style={{ fontSize: 10, opacity: 0.78 }}>登場人物として参加</span>
                  ) : null}
                </div>
                {editor ?? (<>
                <div className="byobu-chat-line-text">{msg.data}</div>
                <div className="byobu-chat-footer">
                  {later === 0 && !chatGenerating ? (
                    <button type="button" data-chat-answer title="この発言への返事をもらいます" onClick={() => void regenerateChatMessage(idx, 'answer')}>返事をもらう</button>
                  ) : null}
                  {tools}
                  <button
                    type="button"
                    className="byobu-chat-import-btn"
                    data-user-import-btn
                    title="このユーザー発言を本編台本へ取り込む"
                    disabled={chatGenerating || !msg.data.trim()}
                    onClick={() => {
                      const speakerOverride =
                        userIdentity.isCastRoleplay && roleplayActorId ? roleplayActorId : 'narrator';
                      void importChatReplyToScript(msg.data, { speakerOverride, messageId: msg.id }).catch((e) => {
                        useViewerStore.setState({
                          error: e instanceof Error ? e.message : '本編台本への取り込みに失敗しました。',
                        });
                      });
                    }}
                  >
                    本編へ取り込む
                  </button>
                </div>
                </>)}
              </div>
              </React.Fragment>
            );
          }

          const displayData = applyRegexRules(msg.data, combinedRegex, 'display');
          const parsed = parseChatReply(displayData, script);
          const ttsParsed = parseChatReply(applyRegexRules(msg.data, combinedRegex, 'tts'), script);
          const canMapLinesIndividually =
            ttsParsed.lines.length === parsed.lines.length &&
            parsed.lines.every((l, i) => ttsParsed.lines[i]?.speaker === l.speaker);
          const firstVoicedTtsIdx = ttsParsed.lines.findIndex((l) => !!l.voice && !!l.text.trim());
          const swipes = Array.isArray(msg.swipes) && msg.swipes.length ? msg.swipes : [msg.data];
          const swipeIdx =
            typeof msg.activeSwipe === 'number'
              ? Math.max(0, Math.min(msg.activeSwipe, swipes.length - 1))
              : Math.max(0, swipes.length - 1);
          const isLastSwipe = swipeIdx >= swipes.length - 1;

          return (
            <React.Fragment key={key}>
            {sentFrom}
            <div className="byobu-chat-bubble byobu-chat-bubble-assistant">
              <div className="byobu-chat-role">
                <span>{activeCartridge.name}</span>
              </div>
              {editor ?? (<>
              <div>{renderParsedLines(parsed, displayData, msg.data, true, ttsParsed, canMapLinesIndividually, chatVoiceKey(msg, idx))}</div>
              {isCut(msg) ? <p className="byobu-chat-note" data-chat-cut>長さの上限に達したため、返事が途中で切れています。</p> : null}
              <div className="byobu-chat-footer">
                {firstVoicedTtsIdx >= 0 && (parsed.lines.length > 0 ? !canMapLinesIndividually : speakingKey === chatVoiceKey(msg, idx)) ? (
                  <ChatReplyPlay voiceKey={chatVoiceKey(msg, idx)} lines={voicedLines(ttsParsed.lines)} disabled={chatGenerating} />
                ) : null}
                <span className="byobu-chat-swipe-group" aria-label="応答バリエーション切替">
                  <button
                    type="button"
                    aria-label="前の応答"
                    title="前の応答"
                    disabled={chatGenerating || swipeIdx <= 0}
                    onClick={() => void swipeChatMessage(idx, -1)}
                  >
                    ←
                  </button>
                  <span className="byobu-chat-swipe-count">
                    {swipeIdx + 1}/{swipes.length}
                  </span>
                  <button
                    type="button"
                    aria-label={isLastSwipe ? '新しい応答を生成' : '次の応答'}
                    title={isLastSwipe ? '新しい応答候補を生成' : '次の応答'}
                    disabled={chatGenerating}
                    onClick={() =>
                      isLastSwipe ? void regenerateChatMessage(idx) : void swipeChatMessage(idx, 1)
                    }
                  >
                    →
                  </button>
                </span>

                <button
                  type="button"
                  aria-label="再生成"
                  title="この応答を再生成"
                  disabled={chatGenerating}
                  onClick={() => void regenerateChatMessage(idx)}
                >
                  ↻
                </button>

                {later === 0 && msg.data.trim() ? (
                  <button type="button" data-chat-continue title="この返事の続きを書いてもらいます" disabled={chatGenerating}
                    onClick={() => void regenerateChatMessage(idx, 'continue')}>続き</button>
                ) : null}
                {tools}

                <button
                  type="button"
                  className="byobu-chat-import-btn"
                  title="この応答の台詞を本編台本へ取り込む"
                  disabled={chatGenerating || !msg.data.trim()}
                  onClick={() => {
                    void importChatReplyToScript(msg.data, { messageId: msg.id }).catch((e) => {
                      useViewerStore.setState({
                        error: e instanceof Error ? e.message : '本編台本への取り込みに失敗しました。',
                      });
                    });
                  }}
                >
                  本編へ取り込む
                </button>
              </div>
              </>)}
            </div>
            </React.Fragment>
          );
        })}

        {chatGenerating ? (
          <div className="byobu-chat-bubble byobu-chat-bubble-assistant byobu-chat-bubble-streaming" role="status" aria-live="polite">
            <div className="byobu-chat-role">
              <span>{activeCartridge.name}</span>
              <span>生成中…</span>
            </div>
            <div>
              {chatStreamingText
                ? (() => {
                    const streamDisplay = applyRegexRules(chatStreamingText, combinedRegex, 'display');
                    return renderParsedLines(parseChatReply(streamDisplay, script), streamDisplay, chatStreamingText, false, null, false, '');
                  })()
                : <span style={{ color: 'var(--fuf-prose)' }}>…</span>}
            </div>
          </div>
        ) : null}
      </div>

      <ChatComposer />
    </div>
  );
};

export const ChatStream: React.FC = () => {
  const { activeCartridge, activeSession, nativeStage, fmIndex, stepGreeting, sceneConfirmed, chatMode } = useViewerStore();
  if (!activeCartridge) return null;

  if (chatMode) {
    return <InteractiveChatView />;
  }

  const data = activeCartridge.card.data;
  const messages = activeSession?.messages ?? [];

  if (sceneConfirmed?.text) {
    return (
      <div className="byobu-chat-scroll byobu-prose-area">
        <div style={{ marginBottom: 14, paddingBottom: 8, borderBottom: '1px solid var(--fuf-border)', fontSize: 12, color: 'var(--fuf-prose)', fontWeight: 700 }}>
          {sceneConfirmed.position} / {sceneConfirmed.progress}
        </div>
        <div>{formatProseParagraphs(sceneConfirmed.text)}<DialoguePlayback raw={sceneConfirmed.text} /></div>
      </div>
    );
  }
  const story = data.extensions?.byobu;
  if (nativeStage && story?.cast && Array.isArray(story.lines) && story.lines.length && story.lines.every(l => l && typeof l.text === 'string' && (isInfoOnlyLine(l) || typeof story.cast[l.speaker]?.voice === 'string'))) return <CastStory key={activeCartridge.id} />;
  const alts = data.alternate_greetings ?? [];

  if (messages.length === 0) {
    const greetingText =
      fmIndex >= 0 && alts[fmIndex] ? alts[fmIndex] : data.first_mes || '（導入文なし）';

    return (
      <div className="byobu-chat-scroll byobu-prose-area">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 14,
            paddingBottom: 8,
            borderBottom: '1px solid var(--fuf-border)',
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--fuf-prose)', fontWeight: 700 }}>
            導入 #{fmIndex + 1} / {alts.length + 1}
          </span>
          {alts.length > 0 ? (
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                onClick={() => stepGreeting(-1)}
                style={{
                  padding: '3px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--fuf-border)',
                  background: 'var(--fuf-surface2)',
                  color: 'var(--fuf-text)',
                  cursor: 'pointer',
                  fontSize: 12,
                }}
              >
                ◀ 前へ
              </button>
              <button
                type="button"
                onClick={() => stepGreeting(1)}
                style={{
                  padding: '3px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--fuf-border)',
                  background: 'var(--fuf-surface2)',
                  color: 'var(--fuf-text)',
                  cursor: 'pointer',
                  fontSize: 12,
                }}
              >
                次へ ▶
              </button>
            </div>
          ) : null}
        </div>
        <div>{formatProseParagraphs(greetingText)}<DialoguePlayback raw={greetingText} /></div>
      </div>
    );
  }

  return (
    <div className="byobu-chat-scroll byobu-prose-area">
      {messages.map((msg, idx) => (
        <div
          key={idx}
          style={{
            marginBottom: 16,
            padding: '10px 14px',
            borderRadius: 10,
            background: msg.role === 'user' ? 'var(--fuf-surface2)' : 'transparent',
            border: msg.role === 'user' ? '1px solid var(--fuf-border)' : 'none',
          }}
        >
          <div
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: msg.role === 'user' ? 'var(--fuf-accent)' : 'var(--fuf-prose)',
              marginBottom: 4,
            }}
          >
            {msg.role === 'user' ? 'You' : activeCartridge.name}
          </div>
          <div>{formatProseParagraphs(msg.data)}<DialoguePlayback raw={msg.data} /></div>
        </div>
      ))}
    </div>
  );
};
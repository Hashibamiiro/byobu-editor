import { clipRange, type SoundTrack } from './sound.ts';
import { smoothLoopBuffer, smoothsLoop } from './soundLoop.ts';

type Channel = {
  when?: number; length?: number; buffer?: AudioBuffer; ends?: number;
  loopRange?: { from: number; start: number; end: number };
  source?: AudioBufferSourceNode;
  level?: AudioParam;      // track volume, live-editable
  duckLevel?: AudioParam;  // speech ducking, independent envelope
  fade?: AudioParam;       // fade-out envelope while pending
  muteLevel?: AudioParam;  // temporary editor-session mute
  speech?: boolean; speechEnd?: number; duckHeld?: boolean;
  release?: () => void;
  decoding?: Promise<void>;
};

/** Structure excludes gain-only fields so volume/duck edits can update live. */
export function structuralKey(rows: SoundTrack[]): string {
  return JSON.stringify(rows.map(t => ({ ...t, volume: undefined, duck: undefined })));
}

/** One mixer per reading run. The voice AudioContext owns pause/resume, including CG waits. */
export class SoundPlayback {
  private clock?: AudioContext;
  private muted = new Set<string>();
  elapsedMs(): Record<string,number> {
    const now = this.clock?.currentTime ?? 0;
    return Object.fromEntries([...this.channels].flatMap(([t,c])=>
      c.when===undefined ? [] : [[t.id,(now-c.when)*1000]]));
  }

  private line = 0;
  private lengths = new Map<number,number>();
  private horizon = 0;
  private generation = 0;
  private channels = new Map<SoundTrack, Channel>();

  private ramp(param: AudioParam, target: number, now: number, time = .02) {
    const current = typeof param.value === 'number' ? param.value : target;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime?.(current, now);
    param.linearRampToValueAtTime?.(target, now + time);
  }

  private applyDuck(channel: Channel, track: SoundTrack, now: number) {
    const param = channel.duckLevel;
    if (!param) return;
    const active = !!channel.speech && (channel.speechEnd === undefined || now < channel.speechEnd);
    const ducked = active && track.duck !== undefined;
    const target = ducked ? Math.min(100, Math.max(0, track.duck!)) / 100 : 1;
    const current = typeof param.value === 'number' ? param.value : target;
    param.cancelScheduledValues?.(now);
    param.setValueAtTime?.(current, now);
    if (ducked && channel.speechEnd !== undefined) {
      const end = channel.speechEnd;
      const ramp = Math.min(.02, Math.max(.001, (end - now) / 2));
      param.linearRampToValueAtTime?.(target, now + ramp);
      const hold = Math.max(now + ramp, end - ramp);
      if (hold > now + ramp) param.setValueAtTime?.(target, hold);
      param.linearRampToValueAtTime?.(1, end);
    } else {
      param.linearRampToValueAtTime?.(target, now + .02);
    }
    channel.duckHeld = ducked;
  }

  private applyMute(id: string, muted: boolean) {
    const now = this.clock?.currentTime ?? 0;
    for (const [track, channel] of this.channels) {
      if (track.id === id && channel.muteLevel) this.ramp(channel.muteLevel, muted ? 0 : 1, now);
    }
  }

  /** Temporary editor mute; not part of saved track structure. */
  setMuted(id: string, muted: boolean) {
    if (muted) this.muted.add(id);
    else this.muted.delete(id);
    this.applyMute(id, muted);
  }

  /** Apply live volume/duck edits without recreating sources. */
  update(tracks: SoundTrack[]) {
    const byId = new Map(tracks.map(t => [t.id, t]));
    const now = this.clock?.currentTime ?? 0;
    for (const [track, channel] of this.channels) {
      const next = byId.get(track.id) ?? track;
      if (channel.level) this.ramp(channel.level, Math.min(100, Math.max(0, next.volume)) / 100, now);
      if (channel.duckLevel) this.applyDuck(channel, next, now);
    }
  }

  async prepare(tracks: SoundTrack[], line: number, load: (asset:string)=>Promise<AudioBuffer>, continuous=false,
    // One-based line numbers; seconds of speech only. Unknown lengths stop projection.
    seconds?: (line:number)=>number|undefined|Promise<number|undefined>) {
    const generation = ++this.generation;
    this.line = line;
    const early = (t:SoundTrack)=>t.enabled && t.overlap && t.timing==='before';
    let horizon = line+1;
    if (continuous && seconds) {
      const leads = tracks.filter(t=>early(t) && t.reach==='timeline' && t.start>line+1 && !this.channels.get(t)?.source);
      let span = 0;
      while (leads.some(t=>t.start>horizon && offset(t)>span)) {
        let length = this.lengths.get(horizon);
        try { length ??= await seconds(horizon); } catch { break; }
        if (generation!==this.generation) return;
        if (!length || !Number.isFinite(length) || length<0) break;
        this.lengths.set(horizon++,length);
        span += length;
      }
    }
    if (generation!==this.generation) return;
    this.horizon = horizon;
    const active = new Set(tracks.filter(t=>t.enabled && line<=t.end && (t.start<=line ||
      !!this.channels.get(t)?.source || (continuous && (
        (early(t) && (t.start===line+1 || (t.reach==='timeline' && t.start<=horizon))) ||
        (t.start<horizon && (t.timing==='before' || (t.kind==='se' && t.tail==='wait' && !t.loop)))
      )))));
    for (const [track,channel] of this.channels) {
      if (active.has(track)) continue;
      try { channel.release?.(); } catch { /* keep releasing other channels */ }
      this.channels.delete(track);
    }
    await Promise.all([...active].map(async track=>{
      const existing = this.channels.get(track);
      if (existing) {
        // Consecutive prepare() calls (fast line changes) can preempt a decode
        // that is still in flight. The buffer belongs to the track, not the
        // line, so share the pending decode instead of starting this line
        // before its channel has audio.
        if (existing.decoding) await existing.decoding;
        return;
      }
      const channel: Channel = {};
      this.channels.set(track,channel);
      if (track.kind==='se' && !track.loop && line>track.start) return;
      const decoding = (async()=>{
        try {
          const buffer = await load(track.asset);
          // Discard only if stop() or a prepare() released this channel; a
          // generation change alone keeps a still-active channel and its
          // decoded buffer, so late decodes never leak into a new channel.
          if (this.channels.get(track) !== channel) return;
          const {start,end} = clipRange(track,buffer.duration*1000);
          if (end<=start) return;
          channel.length = (end-start)/1000;
          if (smoothsLoop(track) && typeof AudioBuffer==='function') {
            const smooth = smoothLoopBuffer(buffer,start/1000,end/1000,AudioBuffer);
            channel.loopRange = { from: smooth.from, start: smooth.loopStart, end: smooth.loopEnd };
            channel.buffer = smooth.buffer;
          } else channel.buffer = buffer;
        }
        catch { /* Missing or invalid optional audio must not interrupt speech. */ }
      })();
      channel.decoding = decoding;
      await decoding;
      if (channel.decoding === decoding) channel.decoding = undefined;
    }));
  }

  // Project only as far as known speech allows. Recalculate each boundary rather
  // than queuing sources past it (storage and synthesis may stall between lines).
  private lookahead(at:number,until:number) {
    const cues = new Map<SoundTrack,number>();
    let boundary = until, previous = at;
    for (let i=this.line+1;i<=this.horizon;i++) {
      let speech = boundary;
      for (const [t,c] of this.channels) {
        if (c.buffer && t.start===i && t.timing==='before' && !t.overlap)
          speech = Math.max(speech,boundary+offset(t));
      }
      const end = speech+(this.lengths.get(i) ?? 0);
      let next = end;
      for (const [t,c] of this.channels) {
        if (c.buffer && t.start===i) {
          if (t.timing==='before' && t.overlap) {
            const timeline = t.reach==='timeline';
            cues.set(t,Math.max(timeline ? at : previous,(timeline ? speech : boundary)-offset(t)));
          } else cues.set(t,cueTime(t,i,speech,end));
        }
        if (t.end===i && t.kind==='se' && t.tail==='wait' && !t.loop) {
          const when = cues.get(t);
          next = Math.max(next,c.ends ?? (when===undefined ? end : when+c.length!));
        }
      }
      previous = speech;
      boundary = next;
    }
    return cues;
  }

  start(ctx: AudioContext, duration=0, last=true) {
    this.clock = ctx;
    const now = ctx.currentTime ?? 0;
    let at = now;
    for (const [track,channel] of this.channels) {
      if (channel.buffer && track.start===this.line && track.timing==='before') at = Math.max(at,now+offset(track));
    }
    const end = at+duration;
    let until = end;
    // Resolve the range boundary before placing next-line overlaps.
    for (const [track,channel] of this.channels) {
      if (track.start>this.line) continue;
      if (channel.buffer && !track.loop) {
        channel.ends = cueTime(track,this.line,at,end)+channel.length!;
      }
      if (last && track.end===this.line && track.kind==='se' && track.tail==='wait') {
        until = Math.max(until,channel.ends ?? end);
      }
    }
    const cues = last ? this.lookahead(at,until) : undefined;
    for (const [track,channel] of this.channels) {
      if (!channel.buffer) continue;
      const ahead = track.start>this.line;
      if (!last && (ahead || (track.start===this.line && track.timing==='after'))) continue;
      const when = ahead ? cues?.get(track) : cueTime(track,this.line,at,end);
      if (when===undefined || (ahead && (!track.overlap || track.timing!=='before' || when>until))) continue;
      const source = ctx.createBufferSource();
      const volume = ctx.createGain();
      volume.gain.value = Math.min(100,Math.max(0,track.volume))/100;
      const duck = ctx.createGain();
      duck.gain.value = 1;
      const fadeNode = ctx.createGain();
      fadeNode.gain.value = 1;
      const mute = ctx.createGain();
      mute.gain.value = this.muted.has(track.id) ? 0 : 1;
      const attack = track.fadeInMs ? ctx.createGain() : undefined;
      channel.source = source;
      source.buffer = channel.buffer;
      channel.buffer = undefined;
      source.loop = track.loop;
      source.connect(attack ?? volume);
      attack?.connect(volume);
      volume.connect(duck);
      duck.connect(fadeNode);
      fadeNode.connect(mute);
      mute.connect(ctx.destination);
      channel.level = volume.gain;
      channel.duckLevel = duck.gain;
      channel.fade = fadeNode.gain;
      channel.muteLevel = mute.gain;
      const nodes: Array<AudioNode | undefined> = [source, attack, volume, duck, fadeNode, mute];
      let released = false;
      channel.release = ()=>{
        if (released) return;
        released = true;
        try { source.stop(); } catch { /* already stopped or never started */ }
        try { source.buffer = null; } catch { /* ignore */ }
        for (const node of nodes) {
          if (node) { try { node.disconnect(); } catch { /* ignore */ } }
        }
      };
      if (!track.loop) channel.ends = when+channel.length!;
      if (attack && track.fadeInMs) {
        attack.gain.setValueAtTime(0,when);
        attack.gain.linearRampToValueAtTime(1,when+track.fadeInMs/1000);
      }
      channel.when = when;
      const from = (track.trimStartMs ?? 0)/1000;
      if (track.loop) {
        source.loopStart = channel.loopRange?.start ?? from;
        source.loopEnd = channel.loopRange?.end ?? from+channel.length!;
        source.start(when,channel.loopRange?.from ?? from);
      } else source.start(when,from,channel.length!);
    }
    for (const [track,channel] of this.channels) {
      const {level,duckLevel,fade,ends} = channel;
      if (!level) continue;
      const boundary = last && track.end===this.line;
      const limit = boundary ? (track.tail==='wait' && track.kind==='se' && !track.loop ? until : end) : Infinity;
      if (boundary && duration>0) {
        // A source.stop deadline cannot be undone. Gate the loop on the audio
        // clock instead; prepare/stop releases it when we actually leave.
        if (track.loop && track.kind!=='se') {
          if (!track.fadeOutMs || limit<=now) fade?.setValueAtTime?.(0,limit);
        } else { try { channel.source?.stop(limit); } catch { /* ignore */ } }
      }
      if (duration>0) {
        channel.speech = true;
        channel.speechEnd = last ? end : undefined;
      }
      if (track.duck!==undefined && duration>0 && duckLevel) {
        const target = Math.min(100,Math.max(0,track.duck))/100;
        const ramp = Math.min(.02,duration/2);
        if (!last) {
          if (channel.duckHeld) {
            duckLevel.setValueAtTime?.(target,at);
          } else {
            duckLevel.setValueAtTime?.(1,at);
            duckLevel.linearRampToValueAtTime?.(target,at+ramp);
            channel.duckHeld = true;
          }
        } else {
          if (channel.duckHeld) duckLevel.setValueAtTime?.(target,at);
          else {
            duckLevel.setValueAtTime?.(1,at);
            duckLevel.linearRampToValueAtTime?.(target,at+ramp);
          }
          duckLevel.setValueAtTime?.(target,end-ramp);
          duckLevel.linearRampToValueAtTime?.(1,end);
          channel.duckHeld = false;
        }
      } else if (duration>0 && track.duck===undefined) {
        if (channel.duckHeld) this.applyDuck(channel,track,at);
        channel.duckHeld = false;
      }
      if (fade && track.fadeOutMs) {
        // Mid-line parts must not schedule a fade against the whole asset end;
        // the final part decides whether the line cuts or waits for the tail.
        if (!(track.end===this.line && !last)) {
          const finish = Math.min(limit,ends ?? Infinity);
          if (Number.isFinite(finish) && finish>now) {
            fade.setValueAtTime?.(1,Math.max(now,finish-track.fadeOutMs/1000));
            fade.linearRampToValueAtTime?.(0,finish);
            if (!track.loop || track.kind==='se') channel.fade = undefined;
          }
        }
      }
    }
    return {at,until};
  }

  // A manual jump cancels the old speech timeline, not the phase of an audible bed.
  seek(tracks: SoundTrack[], line: number) {
    ++this.generation;
    this.lengths.clear();
    const now = this.clock?.currentTime ?? 0;
    for (const [track, channel] of this.channels) {
      if (!tracks.includes(track) || !track.enabled || !track.loop || track.kind==='se' ||
          line<track.start || line>track.end || !channel.source || (channel.when ?? Infinity)>now) {
        channel.release?.();
        this.channels.delete(track);
        continue;
      }
      channel.speech = channel.duckHeld = false;
      channel.speechEnd = undefined;
      this.applyDuck(channel,track,now);
      if (channel.fade) this.ramp(channel.fade,1,now);
    }
  }

  stop() {
    this.generation++;
    for (const channel of this.channels.values()) {
      try { channel.release?.(); } catch { /* release everything */ }
    }
    this.channels.clear();
    this.clock = undefined;
    this.lengths.clear();
  }
}
const offset = (track:SoundTrack) => (track.offsetMs ?? 0)/1000;

function cueTime(track:SoundTrack,line:number,at:number,end:number) {
  if (track.start<line) return at;
  if (track.timing==='before') return at-offset(track);
  return (track.timing==='after' ? end : at)+offset(track);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { SoundPlayback, structuralKey } from '../src/core/soundPlayback.ts';

function fixture(){
  const events=[];
  const mix=new SoundPlayback();
  const ctx={createGain:()=>({gain:{},connect(){},disconnect(){}}),createBufferSource:()=>({
    connect(g){this.g=g},disconnect(){},start(){events.push([this.buffer,this.loop,this.g.gain.value])},stop(){events.push('stop')}
  })};
  const tracks=['bgm','ambient','se','off'].map((kind,i)=>({id:kind,kind,asset:kind,enabled:i!==3,volume:25+i,loop:i!==2,start:1,end:i===2?1:3}));
  return {events,mix,ctx,tracks};
}

test('prepare silently, overlap only enabled tracks at voice start, keep across chunks and lines',async()=>{
  const {events,mix,ctx,tracks}=fixture();
  await mix.prepare(tracks,1,async key=>key);
  assert.deepEqual(events,[]);
  mix.start(ctx);mix.start(ctx);
  assert.deepEqual(events,[['bgm',true,.25],['ambient',true,.26],['se',false,.27]]);
  await mix.prepare(tracks,2,async key=>key);mix.start(ctx);
  assert.deepEqual(events.slice(3),['stop']);
  mix.stop();assert.deepEqual(events.slice(4),['stop','stop']);
});

test('manual mid-range starts fresh beds, skips earlier one-shot SE and bad assets',async()=>{
  const {events,mix,ctx,tracks}=fixture();
  tracks[2].end=3;
  await mix.prepare(tracks,2,async key=>{if(key==='ambient') throw Error();return key});
  mix.start(ctx);
  assert.deepEqual(events,[['bgm',true,.25]]);
});
function clock(){
  const starts=[], ramps=[];
  const ctx={currentTime:10,createGain:()=>({gain:{setValueAtTime(){},linearRampToValueAtTime(...args){ramps.push(args)}},connect(){},disconnect(){}}),createBufferSource:()=>({connect(){},disconnect(){},start(at){starts.push(at)},stop(){}})};
  return {ctx,starts,ramps,mix:new SoundPlayback()};
}
const bell={kind:'se',asset:'bell',start:1,end:1,volume:80,enabled:true,loop:false,timing:'before',offsetMs:500,overlap:true};
const load=async()=>({duration:2});
test('manual overlap falls back to pre-roll once; delays anchor to speech',async()=>{
 const {ctx,starts,mix}=clock();
 await mix.prepare([bell,{...bell,timing:'start'}],1,load);
 assert.equal(mix.start(ctx,1,false)?.at,10.5);
 assert.deepEqual(starts,[10,11]);
 ctx.currentTime=11.5;
 assert.equal(mix.start(ctx,1,true).at,11.5);
 assert.equal(starts.length,2);
});

test('continuous overlap is clipped to previous final chunk and never retriggered',async()=>{
 const {ctx,starts,mix}=clock(), tracks=[{...bell,start:2,end:2}];
 await mix.prepare(tracks,1,load,true);
 mix.start(ctx,1,false); assert.deepEqual(starts,[]);
 ctx.currentTime=11;
 assert.equal(mix.start(ctx,.25,true).until,11.25);
 assert.deepEqual(starts,[11]);
 ctx.currentTime=11.25;
 await mix.prepare(tracks,2,load,true);
 assert.equal(mix.start(ctx,1,true).at,11.25);
 assert.deepEqual(starts,[11]);
});

test('after fires only on final chunk; wait includes delayed final bell, cut does not',async()=>{
 for(const tail of ['wait','cut']){
  const {ctx,starts,mix}=clock();
  await mix.prepare([{...bell,timing:'after',tail}],1,load);
  mix.start(ctx,1,false); assert.deepEqual(starts,[]);
  ctx.currentTime=11;
  assert.equal(mix.start(ctx,1,true).until,tail==='wait'?14.5:12);
  assert.deepEqual(starts,[12.5]);
 }
});

test('fade envelope and absolute speech ducking',async()=>{
 const {ctx,mix,ramps}=clock();
 await mix.prepare([{...bell,fadeInMs:200,fadeOutMs:100,duck:30,tail:'wait'}],1,load);
 assert.equal(mix.start(ctx,1).until,12);
 assert.ok(ramps.some(([v,t])=>v===1 && t===10.2));
 assert.ok(ramps.some(([v])=>v===.3));
 assert.ok(ramps.some(([v,t])=>v===0 && t===12));
});

test('cut cancels delayed SE on the audio clock even if line transition stalls',async()=>{
 const {ctx,mix}=clock(),stops=[];
 const create=ctx.createBufferSource;
 ctx.createBufferSource=()=>({...create(),stop(at){stops.push(at)}});
 await mix.prepare([{...bell,timing:'after',tail:'cut'}],1,load);
 mix.start(ctx,1);
 assert.deepEqual(stops,[11]);
});

test('fade in remains independent of speech gain automation',async()=>{
 const {ctx,mix}=clock(),groups=[];
 ctx.createGain=()=>{const values=[];groups.push(values);return {connect(){},disconnect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(v){values.push(v)}}}};
 await mix.prepare([{...bell,timing:'start',offsetMs:0,fadeInMs:500,duck:30}],1,load);
 mix.start(ctx,1);
 assert.ok(groups.some(values=>values.includes(1) && !values.includes(.3)));
});

test('trim controls wait, loop points, signed playback clock and empty ranges',async()=>{
 const {ctx,mix}=clock(),calls=[];
 const create=ctx.createBufferSource;
 ctx.createBufferSource=()=>({...create(),start(...args){calls.push([args,this.loopStart,this.loopEnd])}});
 const cue={...bell,id:'cue',timing:'after',trimStartMs:200,trimEndMs:950,tail:'wait'};
 await mix.prepare([cue,{...cue,id:'bed',loop:true,timing:'start'}, {...cue,id:'silent',trimStartMs:3000,trimEndMs:4000}],1,load);
 assert.equal(mix.start(ctx,1).until,12.25);
 assert.deepEqual(calls,[[[11.5,.2,.75],undefined,undefined],[[10.5,.2],.2,.95]]);
 assert.deepEqual(mix.elapsedMs(),{cue:-1500,bed:-500});
 ctx.currentTime=11.75;assert.equal(mix.elapsedMs().cue,250);
 mix.stop();assert.deepEqual(mix.elapsedMs(),{});
});

test('timeline crosses multiple lines including trimmed waits, without replay',async()=>{
 const {ctx,mix,starts}=clock();
 const tracks=[{...bell,id:'lead',start:4,end:4,reach:'timeline',offsetMs:3000},
   {...bell,id:'wait',start:2,end:2,timing:'after',tail:'wait',trimEndMs:250}];
 const seconds=n=>n===2?.75:1;
 for(let n=1;n<=4;n++){
  await mix.prepare(tracks,n,load,n<4,seconds);
  const plan=mix.start(ctx,seconds(n));
  if(n===1)assert.deepEqual(starts,[10.5]);
  ctx.currentTime=plan.until;
 }
 assert.deepEqual(starts,[10.5,12.25]);
});
test('unknown intervening line falls back to previous only, as do legacy cues',async()=>{
 const {ctx,mix,starts}=clock();
 const tracks=['timeline',undefined].map(reach=>({...bell,start:3,end:3,reach,offsetMs:2500}));
 for(let n=1;n<=3;n++){
  await mix.prepare(tracks,n,load,n<3,async()=>{throw Error()});
  ctx.currentTime=mix.start(ctx,1).until;
  if(n===1)assert.deepEqual(starts,[]);
 }
 assert.deepEqual(starts,[11,11]);
});

test('stopping while awaiting lengths prevents stale channels',async()=>{
 const {ctx,mix,starts}=clock();
 const pending=mix.prepare([{...bell,start:3,end:3,reach:'timeline',offsetMs:2500}],1,load,true,async()=>1);
 mix.stop();await pending;mix.start(ctx,1);assert.deepEqual(starts,[]);
});

function tracked(){
 const gains=[],sources=[];
 const ctx={currentTime:10,state:'running',destination:{},
  createGain(){const calls=[],g={value:1,calls,
   setValueAtTime(v,t){calls.push(['set',v,t]);this.value=v},
   linearRampToValueAtTime(v,t){calls.push(['ramp',v,t]);this.value=v},
   cancelScheduledValues(t){calls.push(['cancel',t])}};
   gains.push(g);return {gain:g,connect(){},disconnect(){calls.push(['disconnect'])} };},
  createBufferSource(){const s={buffer:null,loop:false,connect(){},disconnect(){},
   start(at){s.startAt=at},stop(at){s.stopped=at}};sources.push(s);return s;}};
 return {ctx,gains,sources,mix:new SoundPlayback()};
}
const bed={...bell,id:'bed',kind:'bgm',asset:'bed',start:1,end:2,loop:true,volume:80,duck:40,timing:'start',offsetMs:0,overlap:false,fadeInMs:undefined,fadeOutMs:undefined};
const se={...bell,id:'se',kind:'se',asset:'se',start:2,end:2,loop:false,volume:50,duck:undefined,timing:'start',offsetMs:0,overlap:false,fadeInMs:undefined,fadeOutMs:undefined};

test('manual return cancels a loop boundary without replaying the attack or retaining SE',async()=>{
 const {ctx,mix,sources,gains}=tracked();
 const rain={...bed,kind:'ambient',fadeInMs:1200,fadeOutMs:300};
 const load=async()=>({duration:6.1});
 await mix.prepare([rain,se],2,load); mix.start(ctx,4,true);
 assert.equal(sources[0].stopped,undefined,'loop cutoff must be reversible');
 ctx.currentTime=11;
 mix.seek([rain,se],1);
 await mix.prepare([rain,se],1,load); mix.start(ctx,5,true);
 assert.equal(sources.length,2);
 assert.ok(gains[2].calls.some(([op,t])=>op==='cancel'&&t===11));
 assert.ok(gains[5].calls.some(([op])=>op==='disconnect'));
 mix.seek([rain,se],3);
 assert.ok(gains[0].calls.some(([op])=>op==='disconnect'));
});

test('multipart duck stays down across parts and restores only on final part',async()=>{
 const {ctx,mix,gains}=tracked(),track={...bed,end:1};
 await mix.prepare([track],1,load);
 mix.start(ctx,1,false);
 const duck=gains[1];
 assert.ok(duck.calls.some(([k,v])=>k==='ramp'&&v===.4));
 assert.ok(!duck.calls.some(([k,v])=>k==='ramp'&&v===1));
 const seen=duck.calls.length;
 ctx.currentTime=11;
 mix.start(ctx,1,true);
 assert.ok(duck.calls.slice(seen).some(([k,v,t])=>k==='ramp'&&v===1&&t===12));
});

test('multipart fade-out waits for final part and ends at the line boundary',async()=>{
 const {ctx,mix,gains}=tracked();
 const track={...se,id:'cut',start:1,end:1,volume:80,fadeOutMs:200,tail:'cut'};
 await mix.prepare([track],1,async()=>({duration:4}));
 mix.start(ctx,1,false);
 const fade=gains[2];
 assert.equal(fade.calls.length,0);
 ctx.currentTime=11;
 mix.start(ctx,1,true);
 assert.ok(fade.calls.some(([k,v,t])=>k==='set'&&v===1&&t===11.8));
 assert.ok(fade.calls.some(([k,v,t])=>k==='ramp'&&v===0&&t===12));
});

test('release protects stop errors and disconnects every node',async()=>{
 const calls=[];
 const ctx={currentTime:10,destination:{},
  createGain(){return {gain:{value:1,setValueAtTime(){},linearRampToValueAtTime(){}},connect(){},disconnect(){calls.push('gain-disconnect')}}},
  createBufferSource(){return {buffer:null,connect(){},disconnect(){calls.push('source-disconnect')},start(){},stop(){calls.push('stop');throw Error('stopped')}}}};
 const mix=new SoundPlayback();
 await mix.prepare([{...bed,end:1}],1,load);
 mix.start(ctx,1);
 assert.doesNotThrow(()=>mix.stop());
 assert.ok(calls.includes('stop'));
 assert.ok(calls.includes('source-disconnect'));
 assert.ok(calls.filter(c=>c==='gain-disconnect').length>=4);
});

test('live volume and duck updates ramp active params and later channels use new values',async()=>{
 const {ctx,mix,gains,sources}=tracked();
 await mix.prepare([bed,se],1,load,true);
 mix.start(ctx,1);
 assert.equal(sources.length,1);
 ctx.currentTime=10.5;
 bed.volume=30;bed.duck=10;se.volume=70;
 mix.update([bed,se]);
 assert.equal(sources.length,1);
 const [volume,duck]=gains;
 assert.ok(volume.calls.some(([k,v])=>k==='ramp'&&v===.3));
 assert.ok(duck.calls.some(([k,v])=>k==='cancel'&&v===10.5));
 assert.ok(duck.calls.some(([k,v])=>k==='ramp'&&v===.1));
 assert.ok(duck.calls.some(([k,v,t])=>k==='ramp'&&v===1&&t===11));
 ctx.currentTime=11;
 await mix.prepare([bed,se],2,load,true);
 mix.start(ctx,2);
 const seVolume=gains[4];
 assert.equal(seVolume.value,.7);
});

test('temporary mute ramps live and persists for channels created later',async()=>{
 const {ctx,mix,gains}=tracked();
 await mix.prepare([bed],1,load);
 mix.start(ctx,1);
 const mute=gains[3];
 assert.equal(mute.value,1);
 ctx.currentTime=10.5;
 mix.setMuted('bed',true);
 assert.ok(mute.calls.some(([k,v])=>k==='ramp'&&v===0));
 mix.setMuted('bed',false);
 assert.ok(mute.calls.some(([k,v])=>k==='ramp'&&v===1));
 mix.setMuted('late',true);
 mix.stop();
 const late={...bed,id:'late',asset:'late',start:1,end:1};
 await mix.prepare([late],1,load);
 mix.start(ctx,1);
 assert.equal(gains[gains.length-1].value,0);
});

test('structural key ignores gain fields but catches structure and ordering',()=>{
 const base={id:'a',kind:'bgm',asset:'x',start:1,end:2,volume:20,loop:true,enabled:true};
 const key=structuralKey([base]);
 assert.equal(structuralKey([{...base,volume:80,duck:10}]),key);
 assert.equal(structuralKey([{...base,duck:undefined}]),key);
 for(const ch of [{asset:'y'},{start:2},{enabled:false},{loop:false},{timing:'after'},{offsetMs:500},{overlap:true},{reach:'timeline'},{tail:'wait'},{trimStartMs:10},{trimEndMs:500},{fadeInMs:100},{fadeOutMs:100},{id:'b'}])
  assert.notEqual(structuralKey([{...base,...ch}]),key,JSON.stringify(ch));
 assert.notEqual(structuralKey([base,{...base,id:'b'}]),key);
 assert.notEqual(structuralKey([{...base,start:3},base]),structuralKey([base,{...base,start:3}]));
});


test('consecutive prepare shares an in-flight decode instead of starting a silent channel', async () => {
  const { ctx, mix, sources } = tracked();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let loads = 0;
  const delayed = async () => { loads += 1; await gate; return { duration: 6.1 }; };
  const track = { ...bed, end: 1 };
  const first = mix.prepare([track], 1, delayed);
  const second = mix.prepare([track], 1, delayed);
  release();
  await Promise.all([first, second]);
  mix.start(ctx, 1);
  assert.equal(loads, 1, 'the shared decode must not be restarted');
  assert.equal(sources.length, 1, 'the preempting prepare must wait for the pending buffer');
  assert.ok(sources[0].buffer, 'start must receive the decoded buffer');
});

test('a stale decode never starts on the next line after its own line left the range', async () => {
  const { ctx, mix, sources } = tracked();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const oneLine = { ...bed, end: 1 };
  const first = mix.prepare([oneLine], 1, async () => { await gate; return { duration: 4 }; });
  await mix.prepare([oneLine], 2, async () => ({ duration: 4 }));
  release();
  await first;
  mix.start(ctx, 2);
  assert.deepEqual(sources, []);
});

test('stop while decoding discards the late buffer without throwing', async () => {
  const { ctx, mix, sources } = tracked();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const pending = mix.prepare([bed], 1, async () => { await gate; return { duration: 4 }; });
  mix.stop();
  release();
  await pending;
  mix.start(ctx, 1);
  assert.deepEqual(sources, []);
});

test('seek and duck restoration read the current gain before cancelling automation', async () => {
  const order = [];
  const ctx = {
    currentTime: 10, destination: {},
    createGain() {
      let cancelled = false;
      const gain = {
        _value: 1,
        get value() { order.push(cancelled ? 'read-after-cancel' : 'read'); return this._value; },
        set value(v) { this._value = v; },
        setValueAtTime(v, t) { order.push(['set', v, t]); this._value = v; },
        linearRampToValueAtTime(v, t) { order.push(['ramp', v, t]); this._value = v; },
        cancelScheduledValues(t) { order.push(['cancel', t]); cancelled = true; },
      };
      return { gain, connect() {}, disconnect() {} };
    },
    createBufferSource() {
      return { buffer: null, connect() {}, disconnect() {}, start() {}, stop() {} };
    },
  };
  const mix = new SoundPlayback();
  await mix.prepare([bed], 2, async () => ({ duration: 6.1 }));
  mix.start(ctx, 1);
  ctx.currentTime = 10.5;
  mix.seek([bed], 1);
  assert.ok(order.some((entry) => entry === 'read'), 'a ramp must sample the live value');
  assert.ok(!order.includes('read-after-cancel'), 'cancelScheduledValues must run after reading the live value');
  assert.ok(order.filter((entry) => Array.isArray(entry) && entry[0] === 'cancel').length >= 2);
});

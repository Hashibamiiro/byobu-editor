import test from 'node:test';import assert from 'node:assert/strict';import * as s from '../src/core/sound.ts';
const a={id:'a',kind:'bgm',asset:'song',start:1,end:2,volume:20,enabled:true,loop:true};
test('validate sound range, volume and duplicate IDs',()=>{assert.ok(s.validSounds([a],2));for(const v of [[a,a],[{...a,start:0}],[{...a,end:3}],[{...a,volume:110}]])assert.ok(!s.validSounds(v,2))});
test('legacy tracks valid; timing and attenuation reject malformed data',()=>{
 assert.ok(s.validSounds([{...a,timing:'before',offsetMs:1500,overlap:true,tail:'wait',duck:0,fadeInMs:30000}],2));
 for(const f of [{offsetMs:-1},{offsetMs:1.1},{fadeInMs:30001},{fadeOutMs:null},{duck:101},{timing:'late'},{overlap:1},{tail:'x'}])assert.equal(s.validSounds([{...a,...f}],2),false);
});
test('audition: insert, overlap, delay, tail, end cue',()=>{
 const t={kind:'se',timing:'before',offsetMs:1500};
 assert.deepEqual(s.audition(t,3000,4000,6000),{speech:4500,effect:3000,end:8500});
 assert.deepEqual(s.audition({...t,overlap:true},3000,4000,6000),{speech:3000,effect:1500,end:7000});
 assert.equal(s.audition({...t,overlap:true},0,4000,6000).speech,1500);
 assert.equal(s.audition({...t,timing:'start'},0,4000,6000).effect,1500);
 assert.equal(s.audition({...t,timing:'after',tail:'wait'},0,4000,6000).end,11500);
});
test('waveform drag crosses speech start and respects end anchor and bounds',()=>{
 assert.deepEqual(s.waveShift('before',4500,4600),{timing:'start',offsetMs:100});
 assert.deepEqual(s.waveShift('after',200,-400),{timing:'after',offsetMs:0});
 assert.deepEqual(s.waveShift('start',0,-40000),{timing:'before',offsetMs:30000});
 assert.deepEqual(s.waveShift('start',9,2.8),{timing:'start',offsetMs:12});
});
test('trim is absolute, nonempty, source-limited and optional',()=>{
 assert.deepEqual(s.clipRange(a,500),{start:0,end:500});
 assert.deepEqual(s.clipRange({...a,trimStartMs:50,trimEndMs:1100},500),{start:50,end:500});
 for(const change of [{trimStartMs:10,trimEndMs:10},{trimEndMs:0},{trimStartMs:-1},{reach:'all'}])assert.equal(s.validSounds([{...a,...change}],2),false);
});
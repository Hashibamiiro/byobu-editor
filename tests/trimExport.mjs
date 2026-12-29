import test from 'node:test';
import assert from 'node:assert/strict';
import {segmentWav,planCuts} from '../src/core/trimExport.ts';
const pcm={sampleRate:1000,length:4,numberOfChannels:2,getChannelData:i=>Float32Array.from([1,i?1:-1,0,1])};
test('PCM16 interleaves only the requested frames; invalid or oversized cuts abort',()=>{
 const bytes=segmentWav(pcm,1,3,52),v=new DataView(bytes.buffer);
 assert.equal(bytes.length,52);
 assert.equal(v.getUint32(40,true),8);
 assert.equal(v.getInt16(44,true),-32768);
 assert.equal(v.getInt16(46,true),32767);
 assert.equal(segmentWav(pcm,3,undefined,48).length,48);
 for(const args of [[4,6,100],[1,3,51],[-1,2,100],[2,2,100]])assert.throws(()=>segmentWav(pcm,...args));
});
test('reuse identical cuts, split ranges, reserve names and omit shared disabled uses',()=>{
 const t={asset:'x',enabled:true,trimStartMs:1};
 const tracks=[t,t,{...t,trimEndMs:3},{asset:'x',enabled:false}];
 const plan=planCuts(tracks,new Set(),new Set(['x','byobu_clip_1.wav']));
 assert.equal(plan.tracks.length,3);
 assert.equal(plan.cuts.get('x').length,2);
 assert.equal(plan.tracks[0].asset,plan.tracks[1].asset);
 assert.notEqual(plan.tracks[0].asset,plan.tracks[2].asset);
 assert.notEqual(plan.tracks[0].asset,'byobu_clip_1.wav');
 assert.equal(plan.tracks[0].trimStartMs,undefined);
 assert.equal(t.trimStartMs,1);
 assert(!plan.full.has('x'));
 assert(planCuts([...tracks,{asset:'x',enabled:true}],new Set(),new Set()).full.has('x'));
 assert(planCuts(tracks,new Set(['x']),new Set()).full.has('x'));
});
test('clip naming is opt-in, sanitised, collision safe; missing alias remains anonymous',()=>{
 const tracks=['one','two','secret'].map(asset=>({asset,enabled:true,trimEndMs:20}));
 const names=planCuts(tracks,new Set(),new Set(['扉_1.wav']),n=>n==='secret'?'':'../扉.wav').tracks.map(t=>t.asset);
 assert.deepEqual(names,['扉_2.wav','扉_3.wav','byobu_clip_1.wav']);
});
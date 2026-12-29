import test from 'node:test';
import assert from 'node:assert/strict';
import * as playback from '../src/core/playback.ts';

test('exit countdown only spends unpaused time and can be cancelled', t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:100});
 let called=0;
 const timer=playback.countdown(800,()=>called++,Date.now);
 t.mock.timers.tick(300); timer.pause(); t.mock.timers.tick(2000);
 assert.equal(called,0);
 timer.resume(); t.mock.timers.tick(499); assert.equal(called,0);
 t.mock.timers.tick(1); assert.equal(called,1);
 const second=playback.countdown(200,()=>called++,Date.now);
 second.cancel();t.mock.timers.tick(300);assert.equal(called,1);
});

test('one measurement per audio key across pending and resolved requests',async()=>{
 const measure=playback.durationCache();let reads=0;
 const read=async()=>++reads;
 assert.deepEqual(await Promise.all([measure('a',read),measure('a',read)]),[1,1]);
 assert.equal(await measure('a',read),1);
 assert.equal(await measure('b',read),2);
});

test('requested sync holds first frame while lengths are pending, then permits fallback',()=>{
 assert.equal(playback.holdCamera(true,undefined),true);
 assert.equal(playback.holdCamera(true,[]),false);
 assert.equal(playback.holdCamera(false,undefined),false);
 assert.equal(playback.holdCamera(true,[1000]),false);
});

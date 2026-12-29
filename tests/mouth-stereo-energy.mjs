import test from 'node:test';
import assert from 'node:assert/strict';
import { listen, shapes, SHUT, FRAMES } from '../src/core/mouth.ts';

const sampleRate = 24000, duration = 2, hz = (t, f) => Math.sin(2 * Math.PI * t * f);
const left = Float32Array.from({length: duration*sampleRate}, (_, i) => {
  const t = i/sampleRate, envelope = (t > .8 && t < 1.2) ? 0 : Math.abs(hz(t, 2.5)) ** .7;
  return envelope*(Math.floor(t*5)%3 === 2 ? .5*hz(t,300)+.08*hz(t,700) : .25*hz(t,250)+.35*hz(t,800)+.25*hz(t,2200));
});
const of = (...channels) => shapes(listen({ numberOfChannels: channels.length, duration, sampleRate, getChannelData: i=>channels[i] }));
for (const [label, sign] of [['both', () => -1], ['second half', i => i > sampleRate ? -1 : 1]]) {
  test('mouth ignores stereo polarity: '+label, () => {
    const ref = of(left, left), right = left.map((x,i) => sign(i)*x);
    assert.ok(ref.filter(x => x!==SHUT).length > FRAMES);
    assert.deepEqual(of(left,right), ref);
    assert.deepEqual(of(right,left), ref);
    assert.ok(ref.slice(Math.ceil(.9*FRAMES),Math.floor(1.1*FRAMES)).every(x=>x===SHUT));
  });
}
test('speech present on one ear is not discarded regardless of channel order', () => {
  const silent = new Float32Array(left.length);
  assert.deepEqual(of(left,silent), of(silent,left));
  assert.ok(of(left,silent).filter(x=>x!==SHUT).length > FRAMES);
});

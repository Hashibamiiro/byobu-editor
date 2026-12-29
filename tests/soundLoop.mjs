// Seamless loops, file-picker cancel vs. dialog cancel, and shelf titles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SoundPlayback, structuralKey } from '../src/core/soundPlayback.ts';
import { loopOverlap, smoothsLoop, smoothLoopBuffer } from '../src/core/soundLoop.ts';
import { validSounds } from '../src/core/sound.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
class FakeBuffer {
  constructor({ numberOfChannels, length, sampleRate }) {
    Object.assign(this, { numberOfChannels, length, sampleRate, duration: length / sampleRate });
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(i) { return this.data[i]; }
}
const RATE = 1000;
const make = (seconds, fn, channels = 1) => {
  const b = new FakeBuffer({ numberOfChannels: channels, length: seconds * RATE, sampleRate: RATE });
  b.data.forEach((d, c) => { for (let i = 0; i < d.length; i += 1) d[i] = fn(i, c); });
  return b;
};
const track = (extra = {}) => ({ id: 't', kind: 'ambient', asset: 'a', start: 1, end: 2, volume: 50, loop: true, enabled: true, ...extra });

test('ambience and looped effects are smoothed by default, music keeps its exact bars', () => {
  assert.equal(smoothsLoop(track()), true);
  assert.equal(smoothsLoop(track({ kind: 'se' })), true);
  assert.equal(smoothsLoop(track({ kind: 'bgm' })), false);
  assert.equal(smoothsLoop(track({ kind: 'bgm', smoothLoop: true })), true);
  assert.equal(smoothsLoop(track({ smoothLoop: false })), false);
  assert.equal(smoothsLoop(track({ loop: false })), false);
  assert.equal(loopOverlap(10), 1.5);
  assert.equal(loopOverlap(2), 0.5);
});

test('the end of the loop joins the start without a jump, and the source buffer is untouched', () => {
  // Loud at the start, quiet at the end: the plain loop jumps by 0.8.
  const src = make(10, (i, c) => (c ? -1 : 1) * (0.9 - 0.8 * (i / 9999)), 2);
  const before = src.data.map((d) => d.slice());
  const out = smoothLoopBuffer(src, 0, 10, FakeBuffer);
  assert.deepEqual([out.loopStart, out.loopEnd], [1.5, 10]);
  for (let c = 0; c < 2; c += 1) {
    const d = out.buffer.data[c];
    assert.ok(Math.abs(d[9999] - d[1500]) < 0.01, `seam ${d[9999]} -> ${d[1500]}`);
    assert.ok(Math.abs(d[8500] - before[c][8500]) < 0.01, 'the blend starts from the original sound');
    assert.deepEqual([...d.subarray(0, 8500)], [...before[c].subarray(0, 8500)]);
    assert.deepEqual([...src.data[c]], [...before[c]]);
  }
});

test('two unrelated noises keep their loudness through the blend', () => {
  let s = 7; const noise = () => { s = (s * 16807) % 2147483647; return s / 1073741824 - 1; };
  const out = smoothLoopBuffer(make(10, noise), 0, 10, FakeBuffer).buffer.data[0];
  const rms = (a, b) => Math.sqrt(out.subarray(a, b).reduce((n, v) => n + v * v, 0) / (b - a));
  assert.ok(Math.abs(rms(8500, 10000) / rms(0, 8500) - 1) < 0.1);
});

test('only the trimmed range is looped', () => {
  const out = smoothLoopBuffer(make(10, (i) => i / 10000), 2, 6, FakeBuffer);
  assert.deepEqual([out.from, out.loopStart, out.loopEnd, out.buffer.length], [0, 1, 4, 4000]);
  assert.ok(Math.abs(out.buffer.data[0][3999] - 0.3) < 0.001);
});

test('playback starts from the beginning, then repeats inside the smoothed range', async () => {
  const saved = globalThis.AudioBuffer;
  globalThis.AudioBuffer = FakeBuffer;
  try {
    for (const [extra, want] of [[{}, [1.5, 10, 0]], [{ smoothLoop: false }, [0, 10, 0]], [{ kind: 'bgm' }, [0, 10, 0]]]) {
      const nodes = [];
      const param = () => ({ value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
      const ctx = { currentTime: 0, destination: {}, createGain: () => ({ gain: param(), connect() {}, disconnect() {} }),
        createBufferSource: () => { const n = { connect() {}, disconnect() {}, stop() {}, start(when, from) { n.from = from; } }; nodes.push(n); return n; } };
      const mix = new SoundPlayback(), src = make(10, (i) => i / 10000), t = track(extra);
      await mix.prepare([t], 1, async () => src);
      mix.start(ctx, 1);
      assert.deepEqual([nodes[0].loopStart, nodes[0].loopEnd, nodes[0].from], want);
      assert.equal(nodes[0].buffer === src, want[0] === 0);
      await mix.prepare([t], 2, async () => src);
      mix.start(ctx, 1);
      assert.equal(nodes.length, 1, 'the bed is not restarted between lines');
    }
  } finally { globalThis.AudioBuffer = saved; }
});

test('the setting is validated and restarts a running preview', () => {
  assert.equal(validSounds([track({ smoothLoop: false })], 2), true);
  assert.equal(validSounds([track({ smoothLoop: 'no' })], 2), false);
  assert.notEqual(structuralKey([track()]), structuralKey([track({ smoothLoop: false })]));
});

test('cancelling a file picker never closes the panel around it', () => {
  // The picker fires a bubbling "cancel" on its <input>; only the dialog's own counts.
  for (const f of ['RightPane/SoundEditor', 'LeftPane/ScriptEditor', 'LeftPane/CastEditor', 'LeftPane/LookEditor']) {
    const src = read(`src/components/${f}.tsx`);
    assert.match(src, /onCancel=\{e\s*=>\s*\{\s*if\s*\(e\.target\s*!==\s*e\.currentTarget\)\s*return;/, f);
  }
});

test('each language has its own shelf title drawing, safe to inline', () => {
  const files = readdirSync(new URL('../src/assets/logo/', import.meta.url)).sort();
  assert.deepEqual(files, ['en.svg', 'ja.svg', 'ko.svg', 'zh-CN.svg', 'zh-TW.svg']);
  const seen = new Set();
  for (const f of files) {
    const svg = read(`src/assets/logo/${f}`);
    assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ 140"/);
    assert.doesNotMatch(svg, /<script|<metadata|href|\son\w+=|<style/i);
    assert.match(svg, /fill="#5a4a36"/);
    seen.add(svg);
  }
  assert.equal(seen.size, 5);
});

test('one opposite-polarity channel does not boost another channel above its original peak', () => {
  const b = make(4, (i, c) => ((i & 1) ? -.9 : .9) * (c === 1 && i >= 3000 ? -1 : 1), 2);
  const r = smoothLoopBuffer(b, 0, 4, FakeBuffer).buffer;
  assert.ok(r.getChannelData(0).every(v => Math.abs(v) < .901));
  assert.ok(Math.abs(r.getChannelData(1)[3499]) < 1e-6);
});

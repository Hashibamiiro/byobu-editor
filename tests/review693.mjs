import test from 'node:test';
import assert from 'node:assert/strict';
import { listen, mouthOf, shapes, speaks } from '../src/core/mouth.ts';
import { listenAhead, partOf } from '../src/core/mouthAhead.ts';
import { readFileSync } from 'node:fs';
import { registerTranslations, translateString } from '../src/i18n/runtime.ts';
import { defaultIrodoriEndpointUrl, loadTtsProvidersConfigForPrefs, sanitizeTtsProvidersConfig } from '../src/core/ttsProviders.ts';
import { stainEdge } from '../src/components/byobuInkEngine.ts';

const voice = (sampleRate, seconds, channels) => { const data = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => { const t = i / sampleRate; return 0.4 * Math.max(0, Math.sin(t * 13)) * (Math.sin(t * 6.283 * (180 + 40 * c)) + 0.5 * Math.sin(t * 6.283 * (900 + 700 * Math.sin(t * 3)))); })); return { sampleRate, duration: data[0].length / sampleRate, numberOfChannels: channels, getChannelData: (c) => data[c] }; };

test('beside the page a voice is heard just as on it, whichever part of it', () => {
  for (const [rate, channels] of [[24000, 1], [44100, 2], [48000, 2], [192000, 1]]) { const clip = voice(rate, 2.7, channels);
    for (const [from, seconds] of [[0, clip.duration], [0.4137, 1.3331], [1.9, clip.duration - 1.9]]) {
      const parts = partOf(clip, from, seconds), there = listen({ sampleRate: rate, duration: seconds, numberOfChannels: channels, getChannelData: (c) => parts[c] }, 0, seconds), here = listen(clip, from, seconds);
      assert.deepEqual(there, here, `${rate} ${from}`); assert.ok(here.open.some((v) => v > 0.3)); assert.deepEqual(shapes(there), shapes(here));
    } }
});

test('without a helper it is worked out on the page, and until it is known the mouth waits', async () => {
  const clip = voice(24000, 1, 1); assert.deepEqual(listenAhead(clip, 0, 1), listen(clip, 0, 1));
  let give, asked = 0; const stop = speaks({ who: 'a', speech: () => { asked++; return new Promise((r) => { give = r; }); }, at: () => 0.12 });
  assert.equal(mouthOf('a', 1), null); assert.equal(mouthOf('a', 1), null); assert.equal(asked, 1);
  give(listen(clip, 0, 1)); await Promise.resolve(); await Promise.resolve();
  assert.ok(mouthOf('a', 1).seen.some((v) => v > 0)); stop(); assert.equal(mouthOf('a', 1), null);
});

test('a voice that cannot be listened to leaves the mouth shut, and is not asked for again', async () => {
  let asked = 0; const stop = speaks({ who: 'a', speech: () => { asked++; return Promise.reject(new Error('no')); }, at: () => 0.1 });
  mouthOf('a', 1); await new Promise((r) => setTimeout(r)); assert.equal(mouthOf('a', 1), null); assert.equal(asked, 1); stop();
});

test('the outline of a stain closes, and has its spikes where they are to be', () => {
  const plain = stainEdge(3, []), one = stainEdge(3, [[1, 0.5, 0.05]]), at = Math.round(((1 + Math.PI) / (2 * Math.PI)) * (one.length - 1));
  assert.ok(Math.abs(plain[0] - plain.at(-1)) < 1e-4); assert.ok(Math.abs(one[at] - plain[at] - 0.5) < 0.001); assert.ok(Math.abs(one[at + 800] - plain[at + 800]) < 1e-6);
});

test('on a public site the voices are looked for on the own computer, not on the site', () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'location'), at = (href) => Object.defineProperty(globalThis, 'location', { value: new URL(href), configurable: true, writable: true });
  const speech = (host) => `http://${host}:8092/v1/audio/speech`, stored = (endpointUrl) => sanitizeTtsProvidersConfig({ providers: { irodori: { endpointUrl } } }).providers.irodori.endpointUrl, none = { getItem: () => null };
  try {
    at('https://someone.github.io/byobu-editor/');
    assert.equal(defaultIrodoriEndpointUrl(), speech('127.0.0.1')); assert.equal(stored(speech('someone.github.io')), speech('127.0.0.1'));
    assert.equal(loadTtsProvidersConfigForPrefs(speech('someone.github.io'), '', none).providers.irodori.endpointUrl, speech('127.0.0.1'));
    for (const own of [speech('192.168.1.5'), 'https://voices.example/v1/audio/speech']) assert.equal(stored(own), own);
    // Over HTTPS at home, and under any other name, what was put in stays.
    for (const host of ['192.168.1.5', 'nas.local', '127.0.0.2', 'pc.tail1.ts.net', 'voices.example']) { at(`https://${host}:5173/`); assert.equal(stored(speech(host)), speech(host)); assert.equal(loadTtsProvidersConfigForPrefs(speech(host), '', none).providers.irodori.endpointUrl, speech(host)); }
    at('https://192.168.1.5:5173/'); assert.equal(defaultIrodoriEndpointUrl(), speech('192.168.1.5')); at('https://pc.tail1.ts.net/'); assert.equal(defaultIrodoriEndpointUrl(), speech('127.0.0.1'));
    at('http://192.168.1.5:5173/');
    assert.equal(defaultIrodoriEndpointUrl(), speech('192.168.1.5')); assert.equal(stored(speech('192.168.1.5')), speech('192.168.1.5'));
    at('http://localhost:4173/'); assert.equal(defaultIrodoriEndpointUrl(), speech('localhost'));
  } finally { if (was) Object.defineProperty(globalThis, 'location', was); else delete globalThis.location; }
});

test('the words added are there in every language, and the screen has the name the notes give it', () => {
  const dict = (name) => JSON.parse(readFileSync(new URL(`../src/i18n/dict/${name}.json`, import.meta.url), 'utf8')), words = dict('review693'); registerTranslations(words);
  for (const text of Object.keys(words)) for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { const told = translateString(text, lang); assert.ok(told && told !== text); assert.doesNotMatch(told, /[ぁ-んァ-ヶ]/); }
  const [en, , , ko] = dict('am')['素材管理']; assert.equal(en, 'Asset manager'); assert.equal(ko, '소재 관리');
});

test('when the helper breaks down, only the voice still heard is worked out on the page', async () => {
  const was = globalThis.Worker, made = []; let reads = 0;
  globalThis.Worker = class { constructor() { made.push(this); } postMessage() {} terminate() {} };
  try {
    const { listenAhead: ask } = await import('../src/core/mouthAhead.ts?breaks'), clip = voice(24000, 1, 1), counted = { ...clip, getChannelData: (c) => { reads += 1; return clip.getChannelData(c); } };
    let old = false; void ask(counted, 0, 1).then(() => { old = true; }); void ask(counted, 0, 1).then(() => { old = true; }); const last = ask(clip, 0, 1), before = reads;
    made[0].onerror({ preventDefault() {} }); assert.deepEqual(await last, listen(clip, 0, 1)); assert.equal(old, false); assert.equal(reads, before);
  } finally { if (was) globalThis.Worker = was; else delete globalThis.Worker; }
});

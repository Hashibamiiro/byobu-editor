import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({ resolve(name, context, next) { try { return next(name, context); } catch (err) { if (name.startsWith('.') && !/\.(ts|js)$/.test(name)) return next(`${name}.ts`, context); throw err; } } });
const { IrodoriTtsClient } = await import('../src/core/ttsClient.ts');
const { TTS_PROVIDER_LABELS, TTS_PROVIDER_LIMITATIONS } = await import('../src/core/ttsProviders.ts');

const DICT = new URL('../src/i18n/dict/', import.meta.url), read = (name) => JSON.parse(readFileSync(new URL(name, DICT), 'utf8'));
const LINE = Array.from({ length: 40 }, (_, i) => `長い台詞の${i + 1}番目の文が、順に読まれていきます。`).join('');

/** A client that makes and plays nothing itself. `room`: how many parts it can hold. */
function reader(room, fetchSpeech, play) {
  const client = new IrodoriTtsClient(), told = [];
  client.cacheMax = room; client.fetchSpeech = fetchSpeech;
  client.playAudioBuffer = async (buf) => { await play(buf); return 'ended'; };
  client.setCallbacks({ onLineEnd: () => told.push('end'), onError: (m) => told.push(m) });
  const parts = client.standardPlan('yantar', LINE);
  return { client, told, chunks: parts.chunks, keys: parts.keys };
}

test('a part that has left the cache while the rest is still being made is heard all the same', { timeout: 10_000 }, async () => {
  const heard = []; let made, last; const second = new Promise((r) => { made = r; }), finish = new Promise((r) => { last = r; });
  const { client, told, chunks, keys } = reader(3, async (_voice, chunk) => {
    const at = chunks.indexOf(chunk);
    // The last part takes long: until then the line is not done.
    if (at === chunks.length - 1) { made(); await finish; }
    return new Uint8Array([at]).buffer;
  }, async (buf) => { const at = new Uint8Array(buf)[0]; heard.push(at); if (at === 0) await second; if (at === 1) last(); });
  assert.ok(chunks.length >= 4 && new Set(keys).size === chunks.length, `${chunks.length}`);
  // Read before, and among the oldest: found when its turn comes, and thrown out by the one after it.
  const none = new ArrayBuffer(1);
  client.cache.set('other-1', none); client.cache.set(keys[1], new Uint8Array([1]).buffer); client.cache.set('other-2', none);
  const slow = setTimeout(() => last(), 3000);
  await client.speak('yantar', LINE, 0);
  for (let i = 0; i < 400 && !told.length && client.playingHk !== null; i += 1) await new Promise((r) => setTimeout(r, 10));
  clearTimeout(slow);
  assert.deepEqual(heard, chunks.map((_, i) => i)); assert.deepEqual(told, ['end']);
});

test('what is new here is there in four languages, and so are the settings of the voice', () => {
  const words = read('review703.json'), all = Object.assign({}, ...readdirSync(DICT).filter((n) => n.endsWith('.json')).map(read));
  for (const [key, told] of Object.entries(words)) {
    assert.equal(told.length, 4, key);
    for (const [i, x] of told.entries()) { assert.ok(x.trim(), key); assert.doesNotMatch(x, /[ぁ-んァ-ヺ]/, key); if (i === 0 || i === 3) assert.doesNotMatch(x, /[一-龠]/, key); assert.deepEqual((x.match(/\{\d\}/g) ?? []).sort(), (key.match(/\{\d\}/g) ?? []).sort(), key); }
  }
  for (const said of [...TTS_PROVIDER_LIMITATIONS, ...Object.values(TTS_PROVIDER_LABELS)]) assert.ok(all[said] || !/[ぁ-んァ-ヺ一-龠]/.test(said), said);
});

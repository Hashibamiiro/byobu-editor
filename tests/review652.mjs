// Findings of the independent 6.5.1 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { audienceContent } from '../src/core/audienceStrip.ts';
import { mergeWorldManifests } from '../src/core/worldManifestMerge.ts';
import { makePresetTemplate, ollamaHint } from '../src/core/llmConfig.ts';
import { sendChatCompletion } from '../src/core/llmClient.ts';
import { t } from '../src/i18n/runtime.ts';

const work = () => ({ card: { spec: 'chara_card_v3', data: { name: 'w', description: 'private', assets: [{ name: 'x' }], extensions: {
  byobu: { background: 'inn', cast: { a: { name: 'ヤンタリ', slot: 1, voice: 'v', imagePrompt: 'p' } }, lines: [{ lineId: 'l1', speaker: 'a', text: '一' }, { lineId: 'l2', speaker: 'a', text: '二', art: { asset: 'cg', endLine: 2 } }] },
  byobuWorld: { version: 2, boards: [], axes: [] }, byobuLore: { x: 1 } } } } });

test('what an audience copy says decides whether a work has changed', () => {
  const was = audienceContent(work()), after = (change) => { const x = work(); change(x.card.data.extensions, x); return audienceContent(x) === was; };
  // What never leaves the work, what an export rebuilds, and the order of keys.
  assert.ok(after(() => {})); assert.ok(after((e) => { e.byobu.cast.a.imagePrompt = 'q'; e.byobuLore = {}; e.byobu.lines[0].takeDraft = { text: 'd' }; }));
  assert.ok(after((e) => { delete e.byobu.lines[0].lineId; e.byobu.addedSounds = ['s']; e.byobu.lines[1].art.savedCamera = {}; }));
  assert.ok(after((_, x) => { x.card.data.assets = []; x.card.data.description = 'y'; x.sceneManifest = undefined; }));
  assert.ok(after((e) => { const { text, ...rest } = e.byobu.lines[0]; e.byobu.lines[0] = { text, ...rest }; }));
  // What the viewer would see or hear.
  for (const change of [(e) => { e.byobu.lines.pop(); }, (e) => { e.byobu.lines[0].text = '三'; }, (e) => { e.byobu.lines.reverse(); }, (e) => { e.byobu.lines[1].art.endLine = 3; }, (e) => { e.byobu.background = 'sky'; },
    (e) => { e.byobuWorld.boards.push({ id: 'b' }); }, (e, x) => { x.card.data.name = 'z'; }, (e, x) => { x.sceneManifest = { scenes: [] }; }]) assert.equal(after(change), false, String(change));
});
test('looking at a work does not change it', () => { const x = work(), copy = structuredClone(x); audienceContent(x); assert.deepEqual(x, copy); });

test('a sound and its part stay together whatever the scene is called', () => {
  const world = (id, open) => ({ version: 2, axes: [], boards: [], statusItems: [], scenes: [{ id, label: 's', actor: 'a', backdrop: '', axes: [], voices: { open } }] });
  for (const id of ['s', 's/1', 'a/voices/b', '/']) {
    const base = world(id, { audio: 'cue', text: 'x' }), other = world(id, { audio: 'text', text: 'x' }), cut = world(id, { audio: 'cue', startMs: 600, text: 'x' }), words = world(id, { audio: 'cue', text: 'y' });
    assert.equal(mergeWorldManifests(base, other, cut).ok, false, id); assert.equal(mergeWorldManifests(base, cut, other).ok, false, id);
    assert.deepEqual(mergeWorldManifests(base, cut, words).manifest.scenes[0].voices.open, { text: 'y', audio: 'cue', startMs: 600 }, id);
  }
});

test('Ollama is named only where it is one', async () => {
  const cloud = makePresetTemplate('ollama-cloud'), ask = (preset, apiKey) => sendChatCompletion({ preset, apiKey, messages: [{ role: 'user', content: 'hi' }], fetchImpl: async () => new Response('', { status: 401 }) });
  for (const baseUrl of ['http://127.0.0.1:11434/v1', 'http://localhost:11434/v1/', 'http://[::1]:11434/v1']) assert.match(ollamaHint({ ...cloud, baseUrl }), /サインイン/);
  assert.match(ollamaHint({ baseUrl: 'https://api.ollama.com/v1', model: 'x' }), /直接つながりません/); assert.equal(ollamaHint({ baseUrl: 'https://notollama.com/v1', model: 'x' }), '');
  // A key typed there is not used, so signing in is still what helps.
  await assert.rejects(ask(cloud, 'sk-x'), /サインイン/); await assert.rejects(ask({ ...cloud, baseUrl: 'http://127.0.0.1:4000/v1' }, 'sk-x'), /APIキーを確認/);
});

test('every new sentence has four translations, long names included', () => {
  const dict = JSON.parse(readFileSync(new URL('../src/i18n/dict/review652.json', import.meta.url), 'utf8'));
  for (const [key, value] of Object.entries(dict)) { assert.equal(value.length, 4, key); assert.ok(value.every((v) => v.trim() && !/[ぁ-ん]/.test(v)), key); }
  const name = 'a。'.repeat(30), all = new Map(Object.entries({ ...dict, ...JSON.parse(readFileSync(new URL('../src/i18n/dict/review651.json', import.meta.url), 'utf8')) }));
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) assert.ok(!/書き出し/.test(t('素材「{0}」が変更されたため、書き出しを中止しました。もう一度書き出してください。', [name], lang, all)));
});

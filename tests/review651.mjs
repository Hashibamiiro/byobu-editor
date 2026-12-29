// Findings of the independent 6.5.0 reviews, and Ollama Cloud through the Ollama on this PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore } from '../src/core/lineTrash.ts';
import { mergeWorldManifests, describeMergePath } from '../src/core/worldManifestMerge.ts';
import { describeMergePathLocalized } from '../src/core/worldMergeMessages.ts';
import { defaultLlmConfig, makePresetTemplate, ollamaHint, sanitizePreset } from '../src/core/llmConfig.ts';
import { sendChatCompletion, testLlmConnection } from '../src/core/llmClient.ts';
import { sameBytes } from '../src/core/sameBytes.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const scene = (voices, axes = []) => ({ version: 2, axes: [], boards: [], statusItems: [], scenes: [{ id: 's', label: 's', actor: 'a', backdrop: '', axes, ...(voices ? { voices } : {}) }] });

test('a sound and the part of it that is played are changed together', () => {
  const base = scene({ ready: { audio: 'long', text: 'x' } });
  const cut = scene({ ready: { audio: 'long', startMs: 8000, endMs: 9000, text: 'x' } }), other = scene({ ready: { audio: 'short', text: 'x' } });
  for (const [a, b] of [[cut, other], [other, cut]]) {
    const m = mergeWorldManifests(base, a, b); assert.equal(m.ok, false);
    assert.equal(m.conflicts[0].message, '場面「s」の声の手を選び始めたときの音声素材が他のタブで別の内容に変更されています。');
  }
  // One of them alone, or the text beside it, is no conflict.
  const text = scene({ ready: { audio: 'long', text: 'y' } });
  for (const [a, b] of [[cut, text], [text, cut]]) assert.deepEqual(mergeWorldManifests(base, a, b).manifest.scenes[0].voices, { ready: { text: 'y', audio: 'long', startMs: 8000, endMs: 9000 } });
  assert.deepEqual(mergeWorldManifests(cut, cut, other).manifest.scenes[0].voices.ready, { text: 'x', audio: 'short' });
  assert.ok(mergeWorldManifests(base, cut, cut).ok);
});

test('places in a scene are named in words, in every language', () => {
  assert.equal(describeMergePath('scenes/s/voices/actorWin/text'), '場面「s」の声の人物が勝ったときの読み上げ文（TTS）');
  for (const lang of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) assert.doesNotMatch(describeMergePathLocalized('scenes/s/voices/actorWin/text', lang), /voices|actorWin|\btext$/);
});

test('one tab cannot raise the limit for itself', () => {
  const axes = (n) => Array.from({ length: n }, (_, i) => ({ id: `x${i}`, label: 'x', dock: 'left', applyMode: 'confirm', options: [] }));
  assert.equal(mergeWorldManifests(scene(null, axes(8)), scene(null, axes(8)), scene(null, axes(9))).ok, false);
  assert.equal(mergeWorldManifests(scene(null, axes(10)), scene(null, axes(10)), scene(null, axes(10).map((a, i) => (i ? a : { ...a, label: 'new' })))).ok, true);
});

const drop = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {} };
const cast = { a: { name: 'ヤンタリ', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
test('the first line of a CG brings its range back only to its own place, old records too', () => {
  for (const old of [false, true]) for (const at of [0, 1, 4]) for (const slot of [0, 1, 2, 4, 7]) {
    const s = { background: 'inn', cast, initialCast: ['a'], lines: Array.from({ length: 9 }, (_, i) => ({ lineId: `l${i}`, speaker: 'a', text: `${i}`, ...(i === at ? { art: { asset: 'rain', endLine: at + 3 } } : {}) })) };
    const record = { ...planLineTrashArchive('w', s, at, [], drop).metadata, id: 't', created: 1 };
    if (old) delete record.heldCg.before;
    const next = planStructure(s, at, drop);
    const lines = planLineTrashRestore('w', record, [], next, slot, [], undefined, []).script.lines, i = lines.findIndex((l) => l.art);
    const covers = lines.slice(i, lines[i].art.endLine).map((l) => l.lineId);
    // Within its old range it keeps what still follows.
    const want = slot === at ? 3 : slot === at + 1 ? 2 : 1;
    assert.equal(covers.length, want, JSON.stringify([old, at, slot, covers]));
  }
});

test('files are compared by what is in them', async () => {
  const blob = (n, at = -1) => { const b = new Uint8Array(n); if (at >= 0) b[at] = 1; return new Blob([b]); };
  assert.ok(await sameBytes(blob(23), blob(23), 8)); assert.ok(await sameBytes(blob(0), blob(0)));
  for (const [n, at] of [[23, 0], [23, 9], [23, 22], [24, 23], [3, 2]]) assert.equal(await sameBytes(blob(n), blob(n, at), 8), false, `${n} ${at}`);
  assert.equal(await sameBytes(blob(5), blob(6)), false);
});

test('Ollama Cloud goes through the Ollama on this PC; older presets stay as they are', async () => {
  for (const p of [makePresetTemplate('ollama-cloud'), defaultLlmConfig().presets[0]]) assert.deepEqual([p.name, p.baseUrl, p.model], ['Ollama Cloud', 'http://127.0.0.1:11434/v1', 'gemma4:cloud']);
  assert.match(ollamaHint(makePresetTemplate('ollama-cloud')), /サインイン/); assert.equal(ollamaHint(makePresetTemplate('ollama-local')), '');
  const older = sanitizePreset({ id: 'o', name: 'Ollama Cloud', baseUrl: 'https://ollama.com/v1', model: 'qwen3:32b' });
  assert.equal(older.baseUrl, 'https://ollama.com/v1'); assert.match(ollamaHint(older), /直接つながりません/);
  for (const baseUrl of ['', 'http', 'https://ollama.com.example/v1', 'https://api.deepseek.com/v1']) assert.equal(ollamaHint({ baseUrl, model: 'x:cloud' }), '');
  const ask = (preset) => sendChatCompletion({ preset, apiKey: '', messages: [{ role: 'user', content: 'hi' }], fetchImpl: async () => new Response('{"error":{"message":"Unauthorized"}}', { status: 401 }) });
  await assert.rejects(ask(makePresetTemplate('ollama-cloud')), /PCのOllamaでサインインしているか/);
  await assert.rejects(ask(makePresetTemplate('deepseek')), /APIキーを確認/);
  for (const baseUrl of ['http://127.0.0.1:1234/v1','http://localhost:8787/relay/v1','http://192.168.1.9:11434/v1','http://127.0.0.1:11434/relay/v1']) {
    const p = { ...makePresetTemplate('ollama-cloud'), baseUrl };
    assert.equal(ollamaHint(p), '');
    await assert.rejects(ask(p), /APIキーを確認/);
  }
  const p = makePresetTemplate('ollama-cloud');
  assert.match((await testLlmConnection({ baseUrl:p.baseUrl, model:p.model, apiKey:'', fetchImpl:async()=>new Response('',{status:401}) })).message,/PCのOllamaでサインイン/);
});

test('every new sentence has four translations', () => {
  for (const [key, value] of Object.entries(JSON.parse(read('src/i18n/dict/review651.json')))) { assert.equal(value.length, 4, key); assert.ok(value.every((v) => v.trim()), key); }
});

test('at a different slot a surviving inner CG line does not authorize a gap', () => {
  const s = { background: 'inn', cast, initialCast: ['a'], lines: Array.from({ length: 10 }, (_, i) =>
    ({ lineId: 'l'+(i+1), speaker: 'a', text: String(i), ...(i === 4 ? { art: { asset: 'rain', endLine: 7 } } : {}) })) };
  const r = { ...planLineTrashArchive('w', s, 4, [], drop).metadata, id: 't', created: 1 };
  const live = planStructure(s, 4, drop);
  live.lines.unshift(...live.lines.splice(4, 1));
  assert.equal(planLineTrashRestore('w', r, [], live, 0, [], undefined, []).script.lines[0].art.endLine, 2);
});

test('a pre-6.4.9 CG span follows adjacent anchors, not arbitrary new neighbors', () => {
  const s = { background: 'inn', cast, initialCast: ['a'], lines: Array.from({ length: 10 }, (_, i) =>
    ({ lineId: 'l'+(i+1), speaker: 'a', text: String(i), ...(i === 1 ? { art: { asset: 'rain', endLine: 4 } } : {}) })) };
  const r = { ...planLineTrashArchive('w', s, 1, [], drop).metadata, id: 't', created: 1 };
  delete r.heldCg;
  const live = planStructure(s, 1, drop);
  for (const [where, end] of [[1,4],[6,7]]) {
    assert.equal(planLineTrashRestore('w', r, [], live, where, [], undefined, []).script.lines[where].art.endLine, end);
  }
});

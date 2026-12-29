// Findings of the independent 6.4.3 reviews, and the names used in samples.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { planStructure } from '../src/core/structurePlan.ts';
import { planLineTrashArchive, planLineTrashRestore, relinkPurgedLine } from '../src/core/lineTrash.ts';
import { VOICE_MAP, detectTtsSpeaker, resolveVoice } from '../src/core/ttsText.ts';
import { TTS_VOICE_SUGGESTIONS, defaultTtsTestVoice } from '../src/core/ttsProviders.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const show = (asset) => ({ op: 'show', asset });
const cast = { a: { name: 'A', slot: 1, voice: 'v', expressions: { normal: 'a.png' } } };
const script = (cues) => ({ background: 'inn', cast, initialCast: ['a'],
  lines: cues.map((backdrop, i) => ({ lineId: `l${i + 1}`, speaker: 'a', text: `${i + 1}`, ...(backdrop ? { backdrop } : {}) })) });
const byId = (s) => Object.fromEntries(s.lines.map((l) => [l.lineId, l.backdrop ?? null]).sort());

/** The trash as the store keeps it, without a database. */
class Work {
  constructor(cues) { this.script = script(cues); this.trash = []; }
  at(id) { return this.script.lines.findIndex((l) => l.lineId === id); }
  remove(id, choice = 'next') {
    const i = this.at(id), line = this.script.lines[i];
    const blocked = !this.script.lines[i + 1] || this.script.lines[i + 1].backdrop?.start;
    const op = { kind: 'delete', cast: 'drop', cg: 'drop', scene: 'drop', direction: 'drop', sounds: {}, backdrop: line.backdrop ? (blocked ? 'drop' : choice) : undefined };
    this.trash.push({ ...planLineTrashArchive('w', this.script, i, [], op).metadata, id: `t-${id}`, created: this.trash.length + 1 });
    this.script = planStructure(this.script, i, op);
  }
  restore(id, slot) {
    const record = this.trash.find((r) => r.lineId === id);
    const plan = planLineTrashRestore('w', record, [], this.script, slot, [], undefined, this.trash.filter((r) => r !== record));
    this.script = plan.script;
    this.trash = this.trash.filter((r) => r !== record).map((r) => plan.trash?.find((x) => x.id === r.id) ?? r);
  }
}

test('every line gets its own backdrop back, in any order and at any place', () => {
  let s = 11; const pick = (n) => { s = (s * 16807) % 2147483647; return s % n; };
  const some = () => (pick(2) ? show(['forest', 'rain', 'lit'][pick(3)]) : undefined);
  for (let round = 0; round < 3000; round += 1) {
    const cues = Array.from({ length: 6 }, () => { const start = some(), end = some(); return start || end ? { ...(start && { start }), ...(end && { end }) } : undefined; });
    const w = new Work(cues), before = byId(w.script), log = [];
    const ids = ['l1', 'l2', 'l3', 'l4', 'l5', 'l6'].sort(() => pick(3) - 1).slice(0, 2 + pick(3));
    for (const id of ids) { const c = pick(4) ? 'next' : 'drop'; log.push([id, c]); w.remove(id, c); }
    for (const id of [...ids].sort(() => pick(3) - 1)) { const slot = pick(w.script.lines.length + 1); log.push([id, slot]); w.restore(id, slot); }
    assert.deepEqual(byId(w.script), before, JSON.stringify({ cues, log }));
  }
});

test('emptying one line from the trash does not cut the way to its cue', () => {
  const w = new Work([undefined, { start: show('forest') }, undefined, undefined, undefined]);
  for (const id of ['l2', 'l3']) w.remove(id);
  const gone = w.trash.find((r) => r.lineId === 'l3');
  w.trash = w.trash.filter((r) => r !== gone);
  for (const r of relinkPurgedLine(gone, w.trash)) w.trash = w.trash.map((x) => (x.id === r.id ? r : x));
  w.restore('l2', 1);
  assert.deepEqual(byId(w.script), { l1: null, l2: { start: show('forest') }, l4: null, l5: null });
});

test('samples only use the names of our own work', () => {
  assert.deepEqual(VOICE_MAP, { ヤンタリ: 'yantar', プルプラ: 'purpura', セリュレアン: 'cerulean', 胡粉: 'gofun', アトラメント: 'atrament', ロッビア: 'robbia', シーリュ: 'shilu', 語り: 'narrator' });
  for (const [name, voice] of Object.entries(VOICE_MAP)) {
    assert.equal(resolveVoice(name), voice);
    assert.equal(detectTtsSpeaker(`${name}（笑顔）`)?.name, name);
  }
  for (const name of ['ソヒ', '始祖母', 'toString', '', null]) assert.equal(resolveVoice(name), null);
  assert.deepEqual([...TTS_VOICE_SUGGESTIONS.irodori], Object.values(VOICE_MAP));
  assert.equal(defaultTtsTestVoice({ provider: 'irodori', defaultVoice: '' }), 'yantar');
  // Words that belong to another work. Reading aids and fuf_ variables are not samples.
  const old = /\b(?:yuna|daeun|eunbi|hyerim|jiwon|mirae|sohee|soyi|sujin|yeonsu)(?![a-z])|ユナ|ダウン(?!ロ)|ウンビ|ヘリム|ジウォン|ソヒ|スジン|ヨンス|ドンウク|ジュノ|ホソク|サンヒョク|テヒョン/i;
  const files = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map(String).filter((f) => /\.(?:tsx?|json)$/.test(f));
  assert.ok(files.length > 200);
  for (const f of files) {
    const text = read('src/' + f.replaceAll('\\', '/')).replaceAll('fuf_sujin', '').replaceAll('ドロップダウン', '');
    assert.doesNotMatch(text, old, f);
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeEdits, sharedSetting, unstored } from '../src/core/browserLocalStorage.ts';
import { defaultLlmConfig, LLM_CONFIG_STORAGE_KEY, clearLlmConfig, currentLlmConfig, parseLlmConfig, saveLlmConfig, saveTypography, sceneLlmConfig } from '../src/core/llmConfig.ts';
import { saveMemoryConfig } from '../src/core/longTermMemory.ts';
import { loadGlobalLorebook, LOREBOOK_STORAGE_KEY, saveGlobalLorebook } from '../src/core/lorebook.ts';
import { saveGlobalRegexRules } from '../src/core/regexEngine.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x', 笑顔: 'y' } }, b: { name: 'ボブ' } } };
const draft = (s) => parseSceneDraft(s, script).map((r) => [r.speaker, r.text, ...r.sounds.map((x) => `♪${x.prompt}`)]);
const same = (s, rows) => assert.deepEqual(draft(s), rows, s);

test('what another tab has changed is not brought back by an edit made on what was there before', () => {
  const slot = (id, on, content = id) => ({ id, enabled: on, content }), was = { active: 'p', presets: [{ id: 'p', name: 'P', slots: [slot('s', true), slot('t', true)] }, { id: 'q', name: 'Q', slots: [] }] };
  const renamed = structuredClone(was); renamed.presets[0].name = 'P2';
  const off = structuredClone(was); off.presets[0].slots[0].enabled = false; off.presets[0].slots.pop(); off.presets.push({ id: 'r', name: 'R', slots: [] });
  const both = mergeEdits(was, renamed, off);
  assert.equal(both.presets[0].name, 'P2'); assert.deepEqual(both.presets[0].slots, [slot('s', false)]); assert.deepEqual(both.presets.map((p) => p.id), ['p', 'q', 'r']);
  const mine = structuredClone(was), theirs = structuredClone(was); mine.presets[0].slots[0].content = 'old and more'; theirs.presets[0].slots[0].content = ''; assert.equal(mergeEdits(was, mine, theirs).presets[0].slots[0].content, '', 'both changed it: that of the other tab');
  mine.presets.pop(); theirs.presets[1].name = 'Q2'; assert.deepEqual(mergeEdits(was, mine, theirs).presets.map((p) => p.id), ['p'], 'what is deleted stays so');
  const list = ['a', 'b', 'c'].map((id) => ({ id, n: 1 })); assert.deepEqual(mergeEdits(list, [list[2], list[0], list[1]], [{ id: 'a', n: 2 }, list[1], list[2]]), [list[2], { id: 'a', n: 2 }, list[1]], 'the order of this one');
  assert.deepEqual(mergeEdits(list, [...list, { id: 'd', n: 1 }], list.slice(1)).map((x) => x.id), ['b', 'c', 'd']);
  assert.deepEqual(mergeEdits([{ id: 'x' }], [{ id: 'x' }, { id: 'x' }], []), [], 'when it cannot be told which is which, that of the other tab');
});

test('settings shared by tabs: stored, merged, held and dropped', () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), data = new Map(); let full = false, shut = false;
  const st = { getItem: (k) => { if (shut) throw new DOMException('no', 'SecurityError'); return data.get(k) ?? null; }, setItem: (k, v) => { if (full || shut) throw new DOMException('full', 'QuotaExceededError'); data.set(k, v); }, removeItem: (k) => data.delete(k) };
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => st });
    const base = defaultLlmConfig(), slots = (enabled) => [{ id: 's', label: '', role: 'system', content: 'SECRET', enabled, position: 'after_system' }], with_ = (change) => ({ ...base, presets: [{ ...base.presets[0], customPrompts: slots(true), ...change }] });
    data.set(LLM_CONFIG_STORAGE_KEY, JSON.stringify(with_({})));
    const tab = sharedSetting(LLM_CONFIG_STORAGE_KEY, parseLlmConfig, (v, basis) => saveLlmConfig(v, undefined, basis));
    data.set(LLM_CONFIG_STORAGE_KEY, JSON.stringify(with_({ customPrompts: slots(false) })));
    // Full, or not: only the name is new.
    full = true; let put = tab.put(with_({ name: 'New' })); assert.deepEqual([put.saved, put.merged, put.value.presets[0].name, put.value.presets[0].customPrompts[0].enabled], [false, true, 'New', false]); assert.ok(unstored.has(LLM_CONFIG_STORAGE_KEY));
    assert.equal(sceneLlmConfig().presets[0].name, 'New', 'in use here'); assert.equal(sceneLlmConfig().presets[0].customPrompts[0].enabled, false);
    full = false; put = tab.put(put.value); assert.deepEqual([put.saved, put.merged], [true, false]); assert.ok(!unstored.size); assert.equal(JSON.parse(data.get(LLM_CONFIG_STORAGE_KEY)).presets[0].customPrompts[0].enabled, false);
    const kept = data.get(LLM_CONFIG_STORAGE_KEY); data.set(LLM_CONFIG_STORAGE_KEY, kept.replace('"New"', '"Other"')); shut = true; assert.equal(tab.put(with_({ name: 'X' })).saved, false); assert.equal(sceneLlmConfig(), null); shut = false; assert.ok(data.get(LLM_CONFIG_STORAGE_KEY).includes('"Other"'), 'what cannot be read is not written over');
    data.delete(LLM_CONFIG_STORAGE_KEY); full = true; saveLlmConfig(with_({ name: 'HELD' })); assert.equal(currentLlmConfig().presets[0].name, 'HELD'); clearLlmConfig(); assert.notEqual(currentLlmConfig().presets[0].name, 'HELD', 'deleting all drops it');
    // The others say so as well, and do not throw.
    for (const save of [() => saveTypography({ fontFamily: '', fontSize: 16, lineHeight: 1.6 }), () => saveGlobalLorebook([]), () => saveGlobalRegexRules([]), () => saveMemoryConfig({})]) assert.equal(save(), false);
    assert.equal(unstored.size, 5); full = false; assert.equal(saveGlobalLorebook([]), true); assert.equal(unstored.size, 4);
    const entry = (id, more = {}) => ({ id, name: id, keys: [id], secondaryKeys: [], content: id, enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 0, ...more });
    saveGlobalLorebook([entry('one'), entry('two')]); const lore = sharedSetting(LOREBOOK_STORAGE_KEY, (raw) => loadGlobalLorebook({ getItem: () => raw }), (v) => saveGlobalLorebook(v));
    saveGlobalLorebook([entry('one', { enabled: false })]); lore.put([entry('one', { content: 'more' }), entry('two'), entry('three')]); assert.deepEqual(loadGlobalLorebook().map((e) => [e.id, e.enabled, e.content]), [['one', false, 'more'], ['three', true, 'three']]);
  } finally { unstored.clear(); if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete globalThis.localStorage; }
});

test('short answers without a full stop are said', () => {
  for (const [words, after] of [['はい', 'のように微笑んだ。'], ['はい', 'に対してボブは首を振った。'], ['はい', 'に込められた熱に気づく。'], ['はい', 'から始まる沈黙。'], ['はい', 'のことを思い出していた。'], ['ごめん……', 'の世界が滲む。'], ['おはよう', 'にはまだ眠気がある。'], ['大丈夫', 'には少し無理があった。'], ['うん', 'にも迷いがある。'], ['待って', 'にいたずらっぽく笑う。'], ['はい', 'のことばを噛みしめる。'], ['おはよう', 'の話す声が弾む。'], ['おはよう', 'をいつも通り返す。'], ['はい', 'の続きを待つ。'], ['好き♡', 'の意味を考える。']])
    same(`アリス「${words}」${after}`, [['a', words], ['narrator', after]]);
  for (const [words, after] of [['本当なの！？', 'の声が震える。'], ['助けて！', 'を聞いてボブが走る。'], ['おはよう。', 'に小さく頷く。'], ['はい', 'にぎやかに笑う。'], ['はい', 'のどかに笑う。'], ['はい', 'のめり込むように話す。']]) same(`アリス『${words}』${after}`, [['a', words], ['narrator', after]]);
});
test('and titles are still told of', () => {
  for (const s of ['アリス「鏡の国」は名作だ。', 'アリス『走れメロス』は名作だ。', 'アリス「鏡の国」に住む人々。', 'アリス「ハムレット」の台本を閉じる。', 'アリス「白雪姫」の絵本を抱える。', 'アリス「鏡の国」の世界へ行く。', 'アリス「鏡の国」には続編がある。', 'アリス『けいおん！』を観た。', 'アリス『君の名は。』の主題歌が流れる。', 'アリス「走れ」に込められた意味を話す。', 'アリス「鏡の国」にいた住人。']) same(s, [['narrator', s]]);
});
test('the next one to speak, and where words end', () => {
  same('風が吹く……アリス「寒いな」', [['narrator', '風が吹く……'], ['a', '寒いな']]); same('彼女が振り返る——アリス「来たの？」', [['narrator', '彼女が振り返る——'], ['a', '来たの？']]);
  same('アリス「待って\n\n[[SE: bell | 1]] ボブ「うん」\n夜。', [['a', '待って'], ['b', 'うん', '♪bell'], ['narrator', '夜。']]);
  same('アリス「閉じ忘れ\n\n雪が降る。\n\n夜が更ける。\n\n「うん」」', [['a', '閉じ忘れ'], ['narrator', '雪が降る。'], ['narrator', '夜が更ける。'], ['narrator', '「うん」」']]);
  same('アリス「うん。\n\nでもね。\n\n行くよ」\n雪。', [['a', 'うん。でもね。行くよ'], ['narrator', '雪。']]);
  for (const line of ['---', '***', '* * *', '―――']) same(`アリス「うん。\n\n${line}\n\n夜。`, [['a', 'うん。'], ['narrator', '夜。']]); same('雪。\n***\n夜。', [['narrator', '雪。'], ['narrator', '夜。']]); same('**アリス**「うん」', [['a', 'うん']]);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { currentLlmConfig, defaultLlmConfig, LLM_CONFIG_STORAGE_KEY, saveLlmConfig } from '../src/core/llmConfig.ts';
import { currentPersonaState, defaultPersonaState, savePersonaState } from '../src/core/persona.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x', 笑顔: 'y', 'happy smile': 'z' } }, b: { name: 'ボブ', expressions: { 笑顔: 'y' } }, n: { name: 'のぞみ' }, t: { name: '太宰治' } } };
const draft = (s) => parseSceneDraft(s, script).map((r) => [r.speaker, r.text, ...(r.expression ? [`(${r.expression})`] : []), ...r.sounds.map((x) => `♪${x.prompt}`)]);
const same = (s, rows) => assert.deepEqual(draft(s), rows, s);

test('what is told right behind someone’s words does not make them a title', () => {
  for (const after of ['の声が響く。', 'の一言で、場が静まった。', 'の後、沈黙が落ちた。', 'の返事に頷く。', 'の顔は明るい。', 'の話し声が遠のく。', 'の本気に気づく。', 'に小さく頷いた。', 'に少し照れる。', 'にボブが振り返る。', 'に、彼は頷いた。', 'に頷いた。', 'を聞いて、ボブは笑った。', 'を最後に、黙りこむ。', 'を合図に、灯が消えた。', 'から目を逸らす。', 'から数秒、誰も動かない。', 'から顔を背けた。', 'には答えず、窓を見た。', 'の？'])
    same(`アリス「はい」${after}`, [['a', 'はい'], ['narrator', after]]);
  same('アリス「どうしたの？」の話は続く。', [['a', 'どうしたの？'], ['narrator', 'の話は続く。']]);
  for (const after of ['にじむ涙を拭った。', 'にぶく光る目を向ける。', 'のび上がるように言った。', 'のしのしと歩く。', 'のぞく。', 'のんきに笑う。']) same(`アリス『はい』${after}`, [['a', 'はい'], ['narrator', after]]);
});
test('what is told of a book stays as it is', () => {
  for (const s of ['アリス「鏡の国」にある城。', 'アリス「鏡の国」にいる住人。', 'アリス「鏡の国」をいつも読んでいる。', 'アリス「鏡の国」を読む。', 'アリス「鏡の国」の第三章を開く。', 'アリス「鏡の国」には続きがある。', 'アリス「鏡の国」に登場する騎士。', 'アリス「行こう」という声がした。', '太宰治「走れメロス」のあらすじをノートにまとめた。', '太宰治「走れメロス」のあとがきを読み返した。', '太宰治『走れメロス』は来月復刊予定だ。']) same(s, [['narrator', s]]);
});
test('the next one to speak is found, however the name is written', () => {
  same('アリス「行く」と笑った。ボブ「待て」', [['a', '行く'], ['narrator', 'と笑った。'], ['b', '待て']]);
  same('「おはよう」ボブ（笑顔）「おはよう」', [['narrator', '「おはよう」'], ['b', 'おはよう', '(笑顔)']]); same('「おはよう」[ボブ:笑顔] 「おはよう」', [['narrator', '「おはよう」'], ['b', 'おはよう', '(笑顔)']]); same('「おはよう」ボブ: "Hello"', [['narrator', '「おはよう」'], ['b', 'Hello']]);
  same('アリス『はい』のぞみ（笑顔）「いいえ」', [['a', 'はい'], ['n', 'いいえ']]); same('[アリス:happy smile] "Hi"', [['a', 'Hi', '(happy smile)']]);
  same('・アリス「行く」', [['a', '行く']]); same('> アリス「行く」', [['a', '行く']]); same('・・・夜が明ける。', [['narrator', '・・・夜が明ける。']]);
  const long = 'アリス「あ」に'.repeat(1500); assert.ok(draft(long).length > 1);
});
test('words go on over a gap and in the quotes of the second one, but only until they end', () => {
  same('アリス「うん。\n\nでもね」\n雪。', [['a', 'うん。でもね'], ['narrator', '雪。']]); same('アリス「閉じ忘れ\n\n雪が降る。\n\n夜。', [['a', '閉じ忘れ'], ['narrator', '雪が降る。'], ['narrator', '夜。']]);
  same('アリス「こんにちは」ボブ: "Wait\n[[SE: bell | 1]]\nplease"', [['a', 'こんにちは'], ['b', 'Wait please', '♪bell']]); same('アリス「待って\n\nボブ「うん」', [['a', '待って'], ['b', 'うん']]);
});
test('settings that could not be stored are in use, until another tab has stored some', () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), data = new Map(); let full = false, shut = false;
  const st = { getItem: (k) => { if (shut) throw new DOMException('no', 'SecurityError'); return data.get(k) ?? null; }, setItem: (k, v) => { if (full || shut) throw new DOMException('full', 'QuotaExceededError'); data.set(k, v); }, removeItem: (k) => data.delete(k) };
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => st });
    const base = defaultLlmConfig(), named = (model) => ({ ...base, presets: [{ ...base.presets[0], model }] }), model = () => currentLlmConfig().presets[0].model;
    assert.equal(saveLlmConfig(named('one')), true); assert.equal(model(), 'one');
    full = true; assert.equal(saveLlmConfig(named('two')), false); assert.equal(model(), 'two', 'in use here');
    shut = true; assert.notEqual(model(), 'two', 'not known to be the same while it cannot be read'); shut = false; assert.equal(model(), 'two');
    data.set(LLM_CONFIG_STORAGE_KEY, JSON.stringify(named('other'))); assert.equal(model(), 'other', 'changed in another tab'); full = false; assert.equal(saveLlmConfig(named('three')), true); assert.equal(model(), 'three');
    const me = defaultPersonaState(), hana = { ...me, personas: [{ ...me.personas[0], name: 'ハナ' }] }; full = true; assert.equal(savePersonaState(hana), false); assert.equal(currentPersonaState().personas[0].name, 'ハナ'); full = false;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
    assert.equal(saveLlmConfig(named('four')), false); assert.equal(model(), 'four'); assert.equal(savePersonaState(hana), false); assert.equal(currentPersonaState().personas[0].name, 'ハナ');
  } finally { if (was) Object.defineProperty(globalThis, 'localStorage', was); else delete globalThis.localStorage; }
});

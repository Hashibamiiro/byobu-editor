import assert from 'node:assert/strict';
import test from 'node:test';
import { stripPhotoMetadata } from '../src/core/audiencePhoto.ts';
import { risuRegexLeftOut } from '../src/core/regexEngine.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x', 笑顔: 'y' } }, b: { name: 'ボブ' }, n: { name: 'のぞみ' } } };
const draft = (s) => parseSceneDraft(s, script).map((r) => [r.speaker, r.text, ...r.sounds.map((x) => `♪${x.prompt}`)]);
test('what is said is not taken for a title', () => {
  for (const after of ['にかっと笑った。', 'にししと笑う。', 'にひひと笑う。', 'にぱっと笑った。', 'にへらと笑う。', 'にまにまする。', 'にたりと笑う。', 'にたっと笑った。', 'にわかに顔色を変えた。', 'にべもなく言う。', 'にらみつけた。', 'にじり寄る。', 'にぎりしめた。', 'にこりとする。', 'にやけている。', 'のぞきこむ。', 'のぞき込んだ。', 'のけぞった。', 'のびをした。', 'のどを鳴らした。', 'のほほんと言う。', 'のっそり立つ。', 'のんびり言う。', 'からりと笑う。', 'からっと笑う。', 'からんと氷が鳴る。', 'からだを震わせた。', 'からかうように言う。', 'という。', 'というように頷いた。', 'というふうに笑う。', 'というなり、走り出した。', 'と言う。', 'の？', 'から、待ってて。'])
    assert.deepEqual(draft(`アリス「はい」${after}`), [['a', 'はい'], ['narrator', after]], after);
  for (const s of ['アリス「不思議の国」の話は有名だ。', 'アリス「行こう」という声がした。', 'アリス「はい」を繰り返す。', 'アリス「森の家」について話す。', 'アリス「走れ」にこめた意味を説明した。', 'アリス「森の家」にやってきた場面を解説する。', 'アリス「鏡の国」から引用した。', 'アリス「鏡の国」には続きがある。', 'アリス「行く」に対する返答。', 'アリス『鏡の国』を棚に戻す。', 'アリス『鏡の国』のあらすじを読む。', 'アリス『鏡の国』のいちばん好きな所。', 'アリス『鏡の国』からはじめる。', 'アリス『鏡の国』にある話。']) assert.deepEqual(draft(s), [['narrator', s]], s);
  assert.deepEqual(draft('アリス『はい』にっこり笑った。'), [['a', 'はい'], ['narrator', 'にっこり笑った。']]); assert.deepEqual(draft('アリス『はい』のぞみ「いいえ」'), [['a', 'はい'], ['n', 'いいえ']]);
});
test('a sound between two lines is with the one who speaks there', () => {
  assert.deepEqual(draft('アリス「先に行く」ボブ「待っ\n[[SE: bell | 1]]\nて！」'), [['a', '先に行く'], ['b', '待って！', '♪bell']]);
  assert.deepEqual(draft('[[SE: wind | 1]]\nアリス「先に\n[[SE: one | 1]]\n[[SE: two | 1]]\n行く」ボブ「待って\n[[SE: bell | 1]]\n」\n夜。'), [['a', '先に行く', '♪wind', '♪one', '♪two'], ['b', '待って', '♪bell'], ['narrator', '夜。']]);
  assert.deepEqual(draft('アリス: "The street\n[[SE: bell | 1]]\nwas quiet."'), [['a', 'The street was quiet.', '♪bell']]);
  const many = parseSceneDraft(`アリス「${'あ\n[[SE: x | 1]]\n'.repeat(15)}」`, script); assert.deepEqual([many.length, many[0].sounds.length, many[0].text], [1, 15, 'あ'.repeat(15)]);
  assert.deepEqual(draft('アリス「読んだのは\n『鏡の国』\nだけ」'), [['a', '読んだのは『鏡の国』だけ']]); assert.deepEqual(draft('アリス「閉じ忘れ\n「うん」\n雪が降る。'), [['a', '閉じ忘れ'], ['narrator', '「うん」'], ['narrator', '雪が降る。']]);
  assert.deepEqual(draft('幅は 5" ある。\n雪。\n高さは 3" だ。'), [['narrator', '幅は 5" ある。'], ['narrator', '雪。'], ['narrator', '高さは 3" だ。']]);
});
test('pictures that viewers can show are not refused; those without a picture are', () => {
  const B = (...p) => Uint8Array.from(p.flatMap((x) => (typeof x === 'string' ? [...Buffer.from(x, 'latin1')] : typeof x === 'number' ? [x] : [...x])));
  const table = B(0xff, 0xdb, 0, 4, 1, 2), scan = B(0xff, 0xda, 0, 3, 1, 9, 9, 0xff, 0xd9);
  assert.deepEqual(stripPhotoMetadata(B(0xff, 0xd8, table, 7, 7, table, scan)), B(0xff, 0xd8, table, table, scan)); assert.throws(() => stripPhotoMetadata(B(0xff, 0xd8, 0xff, 0xdb, 0, 4, 1, 2, 7, 7)), /壊れて/);
  for (const bad of [B('RIFF', 0, 0, 0, 0, 'WEBP', 'VP8 ', 2, 0, 0, 0, 1, 2), B('RIFF', 4, 0, 0, 0, 'WEBP', 0), B('RIFF', 22, 0, 0, 0, 'WEBPVP8X', 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)]) assert.throws(() => stripPhotoMetadata(bad), /壊れて/);
});
test('only rules that would be read count as left out', () => {
  const one = { type: 'editdisplay', in: 'a', out: 'b' }, card = (customScripts) => ({ data: { extensions: { risuai: { customScripts } } } });
  assert.deepEqual(risuRegexLeftOut(card([...Array(200).fill(one), one, { ...one, type: 'other' }, { ...one, in: '' }])), { over: 1, cut: 0 }); assert.deepEqual(risuRegexLeftOut(card([{ ...one, in: '', out: 'b'.repeat(4001) }])), { over: 0, cut: 0 });
});

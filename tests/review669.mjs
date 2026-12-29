import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { risuRegexLeftOut } from '../src/core/regexEngine.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
import { photoKind, stripPhotoMetadata } from '../src/core/audiencePhoto.ts';
import { planReplaceStructureRows, planStructureAudioRows, structureRowsEqual, validateStructureAudioRows } from '../src/core/structureAudio.ts';

const json = JSON.stringify;
const B = (...parts) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p, 'latin1')] : typeof p === 'number' ? [p] : [...p])));
const seg = (mark, ...body) => { const b = B(...body), n = b.length + 2; return B(0xff, mark, n >> 8, n & 255, b); };
const has = (bytes, text) => Buffer.from(bytes).includes(text);
const tiff = (o, little) => (little ? B('II', 42, 0, 8, 0, 0, 0, 2, 0, 0x0f, 1, 2, 0, 4, 0, 0, 0, 'cam\0', 0x12, 1, 3, 0, 1, 0, 0, 0, o, 0, 0, 0, 0, 0, 0, 0) : B('MM', 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0));
const J = [seg(0xe0, 'JFIF\0', 1, 1, 0, 0, 1, 0, 1, 0, 0), seg(0xe2, 'ICC_PROFILE\0', 1, 1, 'colours'), seg(0xee, 'Adobe', 0, 100, 0, 0, 0, 0, 1), seg(0xdb, 0, new Array(64).fill(1)), seg(0xc2, 8, 0, 9, 0, 9, 1, 1, 0x11, 0)];
const scans = [seg(0xda, 1, 1, 0, 0, 0, 0), B(1, 0xff, 0, 2, 0xff, 0xd3, 3), seg(0xc4, 0, 'table'), seg(0xda, 1, 1, 0, 1, 5, 0), B(4, 5)], EOI = B(0xff, 0xd9);

test('a JPEG keeps its picture to the byte and loses what it says besides', () => {
  const clean = B(0xff, 0xd8, ...J, ...scans, EOI);
  assert.equal(stripPhotoMetadata(clean), clean, 'nothing to take out: the same');
  const said = B(0xff, 0xd8, J[0], seg(0xe1, 'Exif\0\0', tiff(1, true), 'SECRET'), seg(0xe1, 'http://ns.adobe.com/xap/1.0/\0SECRET'), J[1], seg(0xe2, 'MPF\0SECRET'), J[2], seg(0xed, 'Photoshop SECRET'), seg(0xfe, 'SECRET prompt'), J[3], J[4], ...scans.slice(0, 2), seg(0xfe, 'SECRET'), ...scans.slice(2), EOI, 'SECRET film');
  assert.deepEqual(stripPhotoMetadata(said), clean);
  for (const little of [true, false]) for (const o of [2, 3, 6, 8]) {
    const turned = stripPhotoMetadata(B(0xff, 0xd8, J[0], seg(0xe1, 'Exif\0\0', tiff(o, little), 'SECRET'), ...J.slice(1), ...scans, EOI));
    assert.deepEqual(turned, B(0xff, 0xd8, J[0], seg(0xe1, 'Exif\0\0', tiff(o, false)), ...J.slice(1), ...scans, EOI), `which way is up: ${o}`);
    assert.deepEqual(stripPhotoMetadata(turned), turned, 'twice is the same');
  }
  assert.deepEqual(stripPhotoMetadata(B(0xff, 0xd8, seg(0xfe, 'SECRET'), ...J, ...scans)), B(0xff, 0xd8, ...J, ...scans), 'one cut off at its end, as browsers show it');
  for (const bad of [B(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1), B(0xff, 0xd8, 0xff, 0xe1, 0, 0), B(0xff, 0xd8, ...J.slice(0, 1), 7, 7, 7), B(0xff, 0xd8, 0xff)]) assert.throws(() => stripPhotoMetadata(bad), /壊れて/);
});
test('a WebP too', () => {
  const chunk = (kind, ...body) => { const b = B(...body); return B(kind, b.length, 0, 0, 0, b, b.length & 1 ? 0 : []); }, file = (...c) => { const b = B('WEBP', ...c); return B('RIFF', b.length & 255, b.length >> 8, 0, 0, b); };
  const head = (flags) => chunk('VP8X', flags, 0, 0, 0, 9, 0, 0, 9, 0, 0), icc = chunk('ICCP', 'abc'), picture = chunk('VP8 ', 'pixels!');
  const clean = file(head(0x30), icc, picture); assert.equal(stripPhotoMetadata(clean), clean);
  const said = file(head(0x3c), icc, picture, chunk('EXIF', tiff(1, true), 'SECRET'), chunk('XMP ', 'SECRET'), chunk('note', 'SECRET')), kept = said.slice();
  assert.deepEqual(stripPhotoMetadata(B(said, 'SECRET')), clean); assert.deepEqual(said, kept, 'what was given is not changed');
  assert.deepEqual(stripPhotoMetadata(file(head(0x0c), picture, chunk('EXIF', 'Exif\0\0', tiff(6, true), 'SECRET'), chunk('XMP ', 'SECRET'))), file(head(8), picture, chunk('EXIF', tiff(6, false))));
  assert.throws(() => stripPhotoMetadata(B('RIFF', 40, 0, 0, 0, 'WEBP', 'VP8 ', 99, 0, 0, 0, 1)), /壊れて/);
  for (const other of [B('\x89PNG\r\n\x1a\n', 1, 2, 3, 4, 5), B(0, 0, 0, 24, 'ftypavif', 1, 2), B('RIFF', 4, 0, 0, 0, 'WAVE', 1), B()]) { assert.equal(photoKind(other), null); assert.equal(stripPhotoMetadata(other), other); }
  assert.ok(!has(stripPhotoMetadata(said), 'SECRET'));
});
test('lines put in before adopted takes can be taken back', () => {
  const row = (key, data) => ({ owner: 'w', key, data: new TextEncoder().encode(data).buffer });
  const take = (line) => row('take:' + JSON.stringify({ id: `t${line}`, line, voice: 'v', text: 'x', seed: 1, seconds: 0.1, createdAt: 1 }), 'wav');
  for (const lines of [[1, 3], [0, 1, 2, 3], [2, 3]]) for (let position = 0; position <= 4; position += 1) for (let count = 1; count <= 4; count += 1) {
    const rows = lines.flatMap((n) => [take(n), row(`choice:${n}`, `t${n}`)]), plan = planStructureAudioRows(rows, 4, { kind: 'insert', position, count }, 'w'), disk = new Map(rows.map((r) => [r.key, r]));
    const store = (p) => { for (const k of p.deletes) disk.delete(k); for (const r of p.puts) disk.set(r.key, r); };
    store(plan); assert.ok(structureRowsEqual([...disk.values()], plan.afterRows), json([lines, position, count]));
    assert.deepEqual([...validateStructureAudioRows(plan.afterRows, 4 + count).choices].sort(([a], [b]) => a - b), lines.map((n) => [n >= position ? n + count : n, `t${n}`]));
    store(planReplaceStructureRows([...disk.values()], plan.beforeRows, 'w')); assert.ok(structureRowsEqual([...disk.values()], rows));
  }
});

const script = { cast: { narrator: { name: '語り' }, a: { name: 'アリス', expressions: { normal: 'x', 笑顔: 'y' } }, b: { name: 'ボブ', expressions: { normal: 'z' } } } };
const draft = (s) => parseSceneDraft(s, script).map((r) => [r.speaker, r.text, ...(r.expression ? [r.expression] : []), ...r.sounds.map((x) => `♪${x.prompt}`)]);
test('what is spoken of is not said; what is said is', () => {
  for (const s of ['アリス「不思議の国」の話は有名だ。', 'アリス『鏡の国』を棚に戻す。', 'アリス「行こう」という声がした。', 'アリス（十六歳）', '【アリス】[メモ]は', 'アリス[1]は有名だ。']) assert.deepEqual(draft(s), [['narrator', s]], s);
  for (const after of ['と彼女は言った。', 'にっこり笑った。', 'にやりと笑う。', 'のんびりと答えた。', 'のそりと立つ。', 'からかうように言う。']) assert.deepEqual(draft(`アリス「はい」${after}`), [['a', 'はい'], ['narrator', after]], after);
});
test('a face in brackets of its own, also above what is said', () => {
  for (const s of ['アリス[笑顔]「はい」', 'アリス【笑顔】「はい」', 'アリス（笑顔）：「はい」', '[アリス][笑顔]「はい」', '[アリス]（笑顔）：「はい」', 'アリス（笑顔）\n「はい」', '[アリス][笑顔]\n「はい」']) assert.deepEqual(draft(s), [['a', 'はい', '笑顔']], s);
});
test('what someone says stays whole over many lines, and with a sound in between', () => {
  assert.deepEqual(draft(`アリス「${Array(20).fill('行').join('\n')}」\n雪。`), [['a', '行'.repeat(20)], ['narrator', '雪。']]);
  assert.deepEqual(draft('アリス「嘘\n[[SE: door | 2]]\nうそ」\n[[SE: wind | 2]]\n雪。'), [['a', '嘘うそ', '♪door'], ['narrator', '雪。', '♪wind']]);
  assert.deepEqual(draft('アリス：“The street\nwas quiet.”'), [['a', 'The street was quiet.']]);
  assert.deepEqual(draft('アリス「閉じ忘れ\n[[SE: door | 2]]\n雪が降る。'), [['a', '閉じ忘れ'], ['narrator', '雪が降る。', '♪door']]);
});
test('no closing bracket and no word of a mark is left over, and no text goes with it', () => {
  const text = (s) => parseChatReply(s, script).lines.map((l) => l.text).join('|');
  for (const s of ['【byobu:loc=図書館]]', '[[byobu:loc=図書館】】', '[byobu:flag=mood:on、]]', '[byobu:flag=mood:on。]]', '[[byobu:flag=mood:on、】】', '[[byobu:flag=mood:on。」]]', '[[byobu:axis=time:夕方', '[[byobu:stat=hp:満タン', '【byobu:stat=memo:会おう。】', '［［byobu:stat=memo:会おう。］］']) { assert.equal(text(s), '', s); assert.equal(text(`${s}\n雨。`), '雨。', s); }
  for (const [s, left] of [['【byobu:flag=mood:on。彼は笑った。】', '彼は笑った。】'], ['[[byobu:flag=mood:on。]]彼は', '彼は'], ['[[byobu:axis=time:夕方 彼は笑った。', '彼は笑った。'], ['[[byobu:loc=bar雨', '雨'], ['【byobu:stat=hp:10。彼は笑った。】', '彼は笑った。】'], ['【byobu:stat=memo:会おう。彼は笑った。】', '会おう。彼は笑った。】'], ['彼は【byobu:stat=memo:会おう。】笑った。', '彼は笑った。'], ['[[byobu:axis=time:夕方になって彼は笑った。', '夕方になって彼は笑った。']]) assert.equal(text(s), left, s);
  const from = performance.now(); for (const s of ['［'.repeat(50000), '【byobu:stat=a:' + 'あ'.repeat(50000), '【byobu:stat='.repeat(5000), '「'.repeat(20000), 'アリス「' + '\n行'.repeat(5000)]) { text(s); draft(s); } assert.ok(performance.now() - from < 4000, `${performance.now() - from}`);
});
test('what is not read of a Risu card is counted', () => {
  const card = (customScripts, more = {}) => ({ data: { extensions: { risuai: { customScripts }, ...more } } }), one = { type: 'editdisplay', in: 'a', out: 'b' };
  assert.deepEqual(risuRegexLeftOut(card([...Array(203).fill(one)])), { over: 3, cut: 0 });
  assert.deepEqual(risuRegexLeftOut(card([one, { ...one, in: 'a'.repeat(1001) }, { ...one, out: 'b'.repeat(4001) }, { ...one, type: 'other', out: 'b'.repeat(4001) }])), { over: 0, cut: 2 });
  assert.deepEqual([risuRegexLeftOut(card(Array(203).fill(one), { byobuRegex: [] })), risuRegexLeftOut({}), risuRegexLeftOut(card(null))], Array(3).fill({ over: 0, cut: 0 }));
});

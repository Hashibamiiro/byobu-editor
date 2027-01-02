import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSummaryPromptMessages, extractSearchTerms, findMemories, parseSummaryResponse, retrieveMemoryChunks } from '../src/core/longTermMemory.ts';

const chunk = (id, summary, keywords, n, more = {}) => ({ id, summary, keywords, importance: 3, pinned: false, fromIndex: n * 8, toIndex: n * 8 + 7, createdAt: n, ...more });
const story = (more = {}) => ({ summarizedUpTo: 80, chunks: [
  chunk('cafe', 'ロッビアと喫茶店で雨宿りをしながら、将来の夢について話した。', ['雨宿り', 'カフェ'], 0, more),
  chunk('clock', 'ロッビアと時計塔に登り、六時の鐘を聞いた。', ['時計塔', '鐘'], 1),
  ...['市場で果物を買った', '港で船を見送った', '宿屋で地図を広げた', '森で道に迷った', '橋の上で手紙を読んだ'].map((s, i) => chunk(`m${i}`, `ロッビアと${s}。`, [s.slice(0, 2)], i + 2))] });
const json = JSON.stringify;
const ids = (recentTexts, memory = story(), more = {}) => retrieveMemoryChunks({ memory, recentTexts, ...more }).map((c) => c.id);

test('the words of a sentence are told apart, also where there are no spaces', () => {
  const words = extractSearchTerms('前に喫茶店で話したこと、覚えてる？');
  assert.ok(words.includes('喫茶店'), words.join()); assert.ok(!words.includes('こと') && !words.includes('で'), words.join());
  assert.ok(extractSearchTerms('海に行こう').includes('海')); assert.deepEqual(extractSearchTerms(''), []);
  assert.ok(extractSearchTerms('Meet me at the clock tower').includes('clock')); assert.ok(extractSearchTerms('我们在咖啡店聊天').some((w) => w.includes('咖啡')));
});
test('a memory is found by what its summary says, not by its keywords alone', () => {
  assert.ok(ids(['前に喫茶店で話したこと、覚えてる？']).includes('cafe'));
  assert.ok(ids(['あのカフェでの話、覚えてる？']).includes('cafe'), 'by another word for it');
  assert.ok(ids(['六時の鐘、また聞きたいね']).includes('clock'));
});
test('what has nothing to do with it is left out, but for the latest', () => {
  assert.deepEqual(ids(['前に喫茶店で話したこと、覚えてる？']), ['cafe', 'm4']);
  assert.deepEqual(ids(['ロッビア、おはよう']), ['m4'], 'the name that is in all of them tells nothing');
  assert.deepEqual(ids(['ロッビア、おはよう'], story({ importance: 5 })), ['cafe', 'm4'], 'an important one stays');
  assert.deepEqual(ids(['ロッビア、おはよう'], story({ pinned: true })), ['cafe', 'm4'], 'and so does one that is pinned');
});
test('the latest one keeps its place when many others come to mind', () => {
  const all = ids(['喫茶店と時計塔と市場と港と宿屋と森、どこが一番よかった？'], story(), { maxChunks: 3 });
  assert.equal(all.length, 3); assert.ok(all.includes('m4'), all.join());
  assert.deepEqual(ids(['時計塔に行こう'], story(), { maxChunks: 1 }), ['clock']);
});
test('what was said last counts for more than what came before', () => {
  assert.equal(ids(['時計塔の鐘の話', '喫茶店の話をしよう'], story(), { maxChunks: 1 })[0], 'cafe');
});
test('short words of hiragana are found, and only as words', () => {
  const memory = { summarizedUpTo: 80, chunks: [chunk('cat', '公園で拾ったねこを飼うことにした。', [], 0), chunk('snow', 'ゆきと約束をした。', [], 1), chunk('sure', 'たしかさを求めて旅に出た。', [], 2), chunk('dog', '犬と走った。', [], 3), chunk('last', '朝食を作った。', [], 4)] };
  for (const words of ['ねこは元気？', 'ネコは元気？', 'ﾈｺは元気？']) assert.deepEqual(ids([words], memory), ['cat', 'last'], words);
  assert.deepEqual(ids(['ゆきは元気？'], memory), ['snow', 'last']);
  assert.deepEqual(ids(['かさを返さなきゃ'], memory), ['last'], 'たしかさ has no umbrella in it');
  for (const words of ['それでどうなったの？', 'うん、そうだね', 'これからどうしよう？', 'また話そうね']) assert.deepEqual(ids([words], memory), ['last'], words);
});
test('wide and narrow letters are the same', () => {
  const memory = { summarizedUpTo: 80, chunks: [chunk('coin', '１００円玉を拾った。', [], 0), chunk('a', '森で迷った。', [], 1), chunk('b', '朝食を作った。', [], 2)] };
  assert.ok(ids(['100円玉、まだある？'], memory).includes('coin'));
});
test('what was talked about just before is still the subject', () => {
  const two = { summarizedUpTo: 80, chunks: [...story().chunks, chunk('port2', '港の市で魚を食べた。', [], 8), chunk('end', '朝食を作った。', [], 9)] };
  const found = ids(['港で船を見送ったよね', 'それで、その後どうなったっけ？'], two); assert.ok(found.includes('m1') && found.includes('port2'), found.join());
});
test('the subject of most of the story can be asked for; a name in all of it decides nothing', () => {
  const memory = { summarizedUpTo: 80, chunks: [...['衣装を縫った', '看板を描いた', '劇の稽古をした', '屋台を決めた', '招待状を出した'].map((s, i) => chunk(`f${i}`, `学園祭のために${s}。`, [], i)), chunk('end', '朝食を作った。', [], 5)] };
  assert.ok(ids(['学園祭の準備、楽しかったね'], memory).length > 2);
});
test('a rare keyword counts although a common part of it is known', () => {
  const memory = { summarizedUpTo: 80, chunks: [chunk('ring', '宝物をもらった。', ['赤い指輪'], 0), ...[1, 2, 3, 4].map((n) => chunk(`r${n}`, `赤い花を${n}本摘んだ。`, [], n)), chunk('end', '朝食を作った。', [], 5)] };
  assert.equal(ids(['あの赤い指輪、まだ持ってる？'], memory, { maxChunks: 1 })[0], 'ring');
});
test('it is told why each of them goes along', () => {
  const memory = { ...story(), chunks: [...story().chunks, chunk('memo', '手書きのメモ', [], 20, { pinned: true }), chunk('big', '大事件', [], 21, { importance: 5 }), chunk('end', '朝食を作った。', [], 22)] };
  const found = findMemories({ memory, recentTexts: ['前に喫茶店で話したこと、覚えてる？'] });
  assert.deepEqual(Object.fromEntries(found.map((x) => [x.chunk.id, x.why])), { cafe: 'words', memo: 'pinned', big: 'important', end: 'latest' });
  assert.ok(found[0].by.some((w) => w.includes('喫茶')), json(found[0].by));
});
test('a keyword in kana is found however the sentence is told apart, and not within another word', () => {
  const asks = (keyword, words) => ids([words], { summarizedUpTo: 80, chunks: [chunk('it', '大事なことがあった。', [keyword], 0), chunk('a', '森で迷った。', [], 1), chunk('b', '朝食を作った。', [], 2)] }).includes('it');
  for (const [keyword, words] of [['けが', 'けがはもういいの？'], ['けが', 'けがした？'], ['けが', 'わたしのけがは治った？'], ['けが', 'ケガは治った？'], ['はな', 'はなは元気？'], ['クロ', 'くろは元気？'], ['クロ', 'クロは元気？'], ['うみ', 'うみへ行く'],
    ['カフェ', 'かふぇに行こう'], ['きっさてん', 'キッサテンに行こう'], ['きっさてん', 'きっさてんで話したよね']]) assert.ok(asks(keyword, words), `${keyword}: ${words}`);
  for (const [keyword, words] of [['かさ', 'たしかさを求めて'], ['カサ', 'カサブランカがきれい'], ['はな', 'これはなんだろう'], ['はな', 'これはな、秘密だ']]) assert.ok(!asks(keyword, words), `${keyword}: ${words}`);
});
// What reviewers have tried. Some can be read in two ways (借りてたかさ, ていうかさ): those are left out.
const FOUND = [['けが','けがはもういいの？'],['けが','けがした？'],['けが','わたしのけがは治った？'],['けが','ケガは治った？'],['はな','はなは元気？'],['クロ','くろは元気？'],['クロ','クロは元気？'],['うみ','うみへ行く'],['カフェ','かふぇに行こう'],['きっさてん','キッサテンに行こう'],['きっさてん','きっさてんで話したよね'],
 ['はな','あのはなはまだある？'],['はな','おはなありがとう'],['はな','そのはな'],['さよ','ねえさよのことだけど'],['さよ','そういえばさよが'],['さよ','きのうさよに会った'],['もも','あのもも'],['もも','冷たいももが好き'],['ねこ','ねことあそんだ'],['ねこ','ねこと話した'],['ねこ','ねこがいる'],['ねこ','あのねこ、元気かな'],
 ['はな','はなを摘んだよね'],['はな','きれいなはなを摘んだよね'],['はな','赤いはなを摘んだ'],['はな','あのはなはきれい'],['はな','はなが咲いた'],['ゆき','ゆきが降ってる'],['ゆき','ゆきちゃんは元気？'],['さよ','さよと話したい'],['さよ','昨日、さよと話した'],['ミント','ミントの鉢'],['ミント','みんとを植えた'],['カフェ','カフェでお茶'],['かさ','赤いかさ'],['もも','ももちゃん、おはよう'],['ゆり','ゆりさんに会った']];
const NOT_FOUND = [['かさ','たしかさを求めて'],['カサ','カサブランカがきれい'],['はな','これはなんだろう'],['はな','これはな、秘密だ'],['はな','今日はなにする？'],['はな','はなびを見に行こう'],['はな','はなしがある'],['ミント','バドミントンの試合'],['カフェ','カフェインを控えたい'],['もも','これもものすごい'],['さよ','さようなら'],['さよ','それじゃあさよく聞いて'],['かさ','かさねて言う'],['はな','君とはなれたくない'],['うみ','うみだした'],['クロ','クロワッサンを食べた'],['けが','だけが残った'],['けが','君だけがいい'],['はな','僕はない'],['もも','それもものだ'],['さよ','寂しさよ'],['はな','そうではない'],['はな','今ではなつかしい']];
test('a word in kana is found as one, whatever stands around it', () => {
  const asks = (keyword, words) => ids([words], { summarizedUpTo: 80, chunks: [chunk('it', '大事なことがあった。', [keyword], 0), chunk('a', '森で迷った。', [], 1), chunk('b', '朝食を作った。', [], 2)] }).includes('it');
  assert.deepEqual(FOUND.filter(([k, w]) => !asks(k, w)), []); assert.deepEqual(NOT_FOUND.filter(([k, w]) => asks(k, w)), []);
});
test('a summary without keywords is found in either kana, and by another form of the verb', () => {
  const asks = (summary, words) => ids([words], { summarizedUpTo: 80, chunks: [chunk('it', summary, [], 0), chunk('a', '森で迷った。', [], 1), chunk('b', '朝食を作った。', [], 2)] }).includes('it');
  for (const [summary, words] of [['公園で拾ったねこを飼う。', 'ねことあそんだ'], ['カフェで雨宿りをした。', 'かふぇに行こう'], ['かふぇで雨宿りをした。', 'カフェに行こう'], ['けがをして手当てした。', 'ケガした？'], ['川沿いを走った。', 'また走る？'], ['舞台で歌った。', '歌うの好き？'], ['海で泳いだ。', '泳ぎたいね']]) assert.ok(asks(summary, words), words);
  for (const [summary, words] of [['学生の時はバドミントン部。', 'ミントを植えよう'], ['カフェインを控えた。', 'カフェに行こう'], ['大事なコトがあった。', 'そんなコトあったね'], ['すごいモノを見つけた。', 'どんなモノだった？'], ['森に行った。', '海に行こう']]) assert.ok(!asks(summary, words), words);
  const [it] = findMemories({ memory: { summarizedUpTo: 80, chunks: [chunk('it', '川沿いを走った。', [], 0), chunk('b', '朝食を作った。', [], 2)] }, recentTexts: ['また走る？'] }); assert.ok(it.by.every((w) => !w.includes('~')), it.by.join());
});
test('a short word in katakana is not found within another', () => {
  const memory = { summarizedUpTo: 80, chunks: [chunk('flower', 'カサブランカで花をもらった。', [], 0), chunk('umbrella', 'かさを借りた。', [], 1), chunk('end', '朝食を作った。', [], 2)] };
  for (const words of ['カサを返さなきゃ', 'かさを返さなきゃ', 'ｶｻを返さなきゃ']) assert.deepEqual(ids([words], memory), ['umbrella', 'end'], words);
});
test('verbs and words that are everywhere decide nothing', () => {
  const memory = { summarizedUpTo: 80, chunks: [chunk('wood', '森に行った。', [], 0), chunk('ramen', '寿司を食べた。', [], 1), chunk('en', 'We met at the harbour and talked for hours.', [], 2), chunk('end', '朝食を作った。', [], 3)] };
  assert.deepEqual(ids(['海に行こう'], memory), ['end']);
  assert.deepEqual(ids(['I lost my keys at the cafe and was sad'], memory), ['end']);
  assert.deepEqual(ids(['Remember the harbour?'], memory), ['en', 'end']);
});
test('the summary is asked to name other words for the same thing', () => {
  assert.match(buildSummaryPromptMessages([{ role: 'user', content: 'x' }])[0].content, /言い換え/);
  const many = Array.from({ length: 10 }, (_, i) => `語${i}`); assert.deepEqual(parseSummaryResponse(`要約: あ\nキーワード: ${many.join('、')}`).keywords, many);
});

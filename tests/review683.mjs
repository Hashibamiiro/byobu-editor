import assert from 'node:assert/strict';
import test from 'node:test';
import { lipBrief } from '../src/core/externalArt.ts';

test('the request for a mouth that speaks is the one that has proved itself, word for word', () => {
  assert.equal(lipBrief('ja', 1, ''), `画像サイズと透明背景と明るさと顔にかかる髪の影は維持したままで、顔の色味を全く変えずに(口元付近の肌のRGB値を元の画像とできる限り同一に)、鼻の位置や影を変えずに、
3種類の口パク用の口元差分
(微開 — 唇が少しだけ開いた形。小声で「あ」を言いかけたくらい
開 — 口を大きめに開いた形。はっきり「あ」を言う感じ（母音 a / 大きい声）
円唇 — 唇を丸めた形。「お」「う」の感じ)
を顔にかかる髪は透過させずに顔周辺の髪まで含めた差分パッチ形式で、サムネイル形式にはせずに、計3枚出力してください。`);
});
test('it asks for three of every picture, in every language', () => {
  assert.match(lipBrief('ja', 6, ' 歯は見せない '), /計18枚[\s\S]*6枚それぞれについて、3枚ずつ[\s\S]*\n歯は見せない$/);
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { assert.match(lipBrief(lang, 4, ''), /12/, lang); assert.match(lipBrief(lang, 4, ''), /RGB/, lang); assert.equal(lipBrief(lang, 1, '').split('\n').length, 6, lang); }
  assert.equal(lipBrief('ja', 0, 'x'), '');
});

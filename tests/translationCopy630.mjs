import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  TRANSLATION_COPY_STALE_FIELDS,
  planTranslationCopy,
  translationCopyTitle,
  translationCopyFileName,
} from '../src/core/translationCopy.ts';
import {buildDictionary} from '../src/i18n/runtime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const cast = () => ({
  narrator: {name: '地の文', slot: 0, voice: ''},
  a: {
    name: 'アリス',
    slot: 1,
    voice: 'v1',
    expressions: {normal: 'a_normal.png'},
    outfits: {casual: 'a_casual.png'},
  },
});

const stale = () => ({
  reading: 'ふるい読み',
  ttsText: 'old tts',
  acting: 'soft',
  actingTags: ['[soft]'],
  takeDraft: {text: 'draft', voice: 'v1', seed: '1', sourceText: 'Hello', sourceSpeaker: 'a', savedAt: 1},
  audioParts: ['voice.wav'],
  detachedAudioParts: ['voice.wav'],
  voiceReview: {originalText: 'Hello', status: 'keep', reviewedText: 'Hello'},
});

const scriptFixture = () => ({
  cast: cast(),
  initialCast: ['a'],
  background: 'bg.png',
  sounds: [{id: 'bgm1', kind: 'bgm', asset: 'voice.wav', start: 1, end: 2, volume: 50, loop: false, enabled: true}],
  book: {base: {}, scenes: {}, lines: {}},
  lines: [
    {
      lineId: 'l0',
      speaker: 'a',
      text: 'Hello',
      ...stale(),
      enter: ['a'],
      art: {asset: 'bg.png', endLine: 2},
      expression: 'normal',
      image: 'cg.png',
      looks: {a: {expression: 'normal', outfit: 'casual'}},
      lineLooks: {a: {expression: 'normal'}},
      reaction: {a: 'normal'},
    },
    {lineId: 'l1', speaker: 'a', text: 'Keep', ...stale()},
    {
      lineId: 'l2',
      speaker: 'narrator',
      text: 'Note',
      infoOnly: true,
      ...stale(),
      custom: {keep: {nested: true}},
    },
    {lineId: 'l3', speaker: 'narrator', text: 'End'},
  ],
});

test('translation copy plan translates only changed lines and strips stale performance fields', () => {
  const script = scriptFixture();
  const before = structuredClone(script);
  const source = script.lines.map((line) => line.text);
  const translated = ['こんにちは', 'Keep', '注記', 'End'];
  const plan = planTranslationCopy(script, {source, translated, language: 'en'});

  assert.deepEqual(script, before, 'input script must not be mutated');
  assert.equal(plan.language, 'en');
  assert.deepEqual(plan.translatedLines, [0, 2]);
  assert.deepEqual(plan.unchangedLines, [1, 3]);
  assert.notEqual(plan.script, script);
  assert.notEqual(plan.script.lines[0], script.lines[0]);

  // Changed lines: new text, speaker/lineId/cues kept, stale fields gone.
  assert.equal(plan.script.lines[0].text, 'こんにちは');
  assert.equal(plan.script.lines[0].speaker, 'a');
  assert.equal(plan.script.lines[0].lineId, 'l0');
  for (const field of TRANSLATION_COPY_STALE_FIELDS) {
    assert.equal(Object.hasOwn(plan.script.lines[0], field), false, `line0 must drop ${field}`);
  }
  assert.deepEqual(plan.script.lines[0].enter, ['a']);
  assert.deepEqual(plan.script.lines[0].art, {asset: 'bg.png', endLine: 2});
  assert.equal(plan.script.lines[0].expression, 'normal');
  assert.equal(plan.script.lines[0].image, 'cg.png');
  assert.deepEqual(plan.script.lines[0].looks, {a: {expression: 'normal', outfit: 'casual'}});
  assert.deepEqual(plan.script.lines[0].lineLooks, {a: {expression: 'normal'}});
  assert.deepEqual(plan.script.lines[0].reaction, {a: 'normal'});

  // Info-only marker, unknown custom data and cues survive a translated line.
  assert.equal(plan.script.lines[2].text, '注記');
  assert.equal(plan.script.lines[2].infoOnly, true);
  assert.equal(plan.script.lines[2].speaker, 'narrator');
  assert.deepEqual(plan.script.lines[2].custom, {keep: {nested: true}});
  for (const field of TRANSLATION_COPY_STALE_FIELDS) {
    assert.equal(Object.hasOwn(plan.script.lines[2], field), false, `line2 must drop ${field}`);
  }

  // Untranslated lines keep every original field unchanged.
  assert.deepEqual(plan.script.lines[1], before.lines[1]);
  assert.deepEqual(plan.script.lines[3], before.lines[3]);

  // Cast, background, sounds and direction book are preserved exactly.
  assert.deepEqual(plan.script.cast, before.cast);
  assert.equal(plan.script.background, before.background);
  assert.deepEqual(plan.script.sounds, before.sounds);
  assert.deepEqual(plan.script.book, before.book);
});

test('translation copy plan accepts identical translations and still rejects bad shapes', () => {
  const script = scriptFixture();
  const source = script.lines.map((line) => line.text);
  const same = planTranslationCopy(script, {source, translated: [...source], language: 'en'});
  assert.deepEqual(same.translatedLines, []);
  assert.deepEqual(same.unchangedLines, [0, 1, 2, 3]);
  assert.deepEqual(same.script, script);

  // Same line-count rule: arrays must cover every script line in order.
  assert.throws(
    () => planTranslationCopy(script, {source: source.slice(0, 3), translated: source.slice(0, 3), language: 'en'}),
    /行数/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source, translated: source.slice(0, 3), language: 'en'}),
    /行数/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source: [...source, 'extra'], translated: [...source, 'extra'], language: 'en'}),
    /行数/,
  );
  // Stale source check.
  assert.throws(
    () => planTranslationCopy(script, {source: ['Changed', ...source.slice(1)], translated: [...source], language: 'en'}),
    /元の本文が現在の台本と一致しません/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source, translated: ['こんにちは', 'Keep', '   ', 'End'], language: 'en'}),
    /翻訳後の本文が空/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source: [1, ...source.slice(1)], translated: [...source], language: 'en'}),
    /文字列/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source, translated: [...source], language: '   '}),
    /翻訳先の言語/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source, translated: [...source], language: 42}),
    /翻訳先の言語/,
  );
  assert.throws(
    () => planTranslationCopy(script, null),
    /翻訳版の指定/,
  );
  assert.throws(
    () => planTranslationCopy(script, {source: 'x', translated: source, language: 'en'}),
    /翻訳版の指定/,
  );
  assert.throws(
    () => planTranslationCopy({cast: cast(), lines: []}, {source: [], translated: [], language: 'en'}),
    /台本がありません/,
  );
  assert.throws(
    () => planTranslationCopy({lines: [{speaker: 'a', text: 'x'}]}, {source: ['x'], translated: ['y'], language: 'en'}),
    /台本の配役/,
  );
  assert.throws(
    () => planTranslationCopy({cast: cast(), lines: [{speaker: 'ghost', text: 'x'}]}, {source: ['x'], translated: ['y'], language: 'en'}),
    /台本の配役/,
  );
  assert.throws(
    () => planTranslationCopy({cast: cast(), lines: [{speaker: 'a', text: 'x', reading: ''}]}, {source: ['x'], translated: ['y'], language: 'en'}),
    /読み上げ指定/,
  );
  assert.deepEqual(script, scriptFixture());
});

test('translation titles include the target language and never collide or overwrite', () => {
  assert.equal(translationCopyTitle('原作', 'en', ['原作']), '原作（en）');
  assert.equal(translationCopyTitle('原作', ' en ', ['原作']), '原作（en）');
  assert.equal(translationCopyTitle('原作', 'en', ['原作', '原作（en）']), '原作（en2）');
  assert.equal(
    translationCopyTitle('原作', 'en', ['原作', '原作（en）', '原作（en2）']),
    '原作（en3）',
  );
  assert.equal(translationCopyTitle('原作', 'zh-CN', []), '原作（zh-CN）');
  assert.equal(translationCopyTitle('', 'ko', []), '作品（ko）');
  assert.equal(translationCopyFileName('原作（en）'), '原作（en）.byobu');
  assert.throws(() => translationCopyTitle('原作', '', ['原作']), /翻訳先の言語/);
  assert.throws(() => translationCopyTitle('原作', '   ', ['原作']), /翻訳先の言語/);
});

test('store method is isolated to cartridges/assets, never copies private data, and leaves active work alone', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /createTranslationCopy: \(input: \{ workId: string; source: string\[\]; translated: string\[\]; language: string \}\) => Promise<void>;/);
  const start = store.indexOf('createTranslationCopy: async');
  const end = store.indexOf('saveCastCuesBatch: async', start);
  assert.ok(start > 0 && end > start, 'createTranslationCopy implementation must exist');
  const impl = store.slice(start, end);
  assert.match(impl, /db\.transaction\('rw', \[db\.cartridges, db\.assets\], async \(\) => \{/);
  assert.match(impl, /planTranslationCopy\(storedScript, input\)/);
  assert.match(impl, /translationCopyTitle\(fresh\.name, plan\.language, existingNames\)/);
  assert.match(impl, /translationCopyFileName\(title\)/);
  assert.match(impl, /db\.cartridges\.add\(record\)/);
  assert.match(impl, /db\.assets\.bulkAdd\(copiedAssets\)/);
  assert.match(impl, /sceneManifest: structuredClone\(fresh\.sceneManifest\)/);
  assert.match(impl, /notice:/);
  assert.match(impl, /原作は変更していません/);
  // No sessions/prefs/audio/trash writes and no active-work switch.
  assert.doesNotMatch(impl, /db\.(sessions|prefs|audio|lineTrash|lineTrashAudio|assetTrash)/);
  assert.doesNotMatch(impl, /ttsClient|localStorage|sessionStorage|selectCartridge|setLineInfoOnly|set\(\(state\)/);
  assert.doesNotMatch(impl, /\.put\(|\.bulkPut\(/);
  // Core stays pure: no storage, network, or TTS calls.
  const core = read('src/core/translationCopy.ts');
  assert.doesNotMatch(core, /localStorage|sessionStorage|indexedDB|fetch\(|ttsClient|console\./);
  assert.match(core, /structuredClone\(script\)/);
});

test('translationCopy dictionary covers the new messages in all four localized columns', () => {
  const dict = JSON.parse(read('src/i18n/dict/translationCopy.json'));
  const keys = [
    '翻訳版の指定が不正です。',
    '作品が指定されていません。',
    '台本の行データが不正です。',
    '翻訳元と翻訳後の本文は文字列で指定してください。',
    '翻訳元と翻訳後の行数が台本と一致しません。',
    '翻訳先の言語が指定されていません。',
    '翻訳元の本文が現在の台本と一致しません。台本を読み込み直してください。',
    '翻訳後の本文が空の行があります。',
    '翻訳版のIDを作成できませんでした。',
    '翻訳版の保存先が重複しています。',
    '翻訳版を作成できませんでした。',
    '翻訳版「{0}」を作品棚に追加しました。原作は変更していません。',
  ];
  for (const key of keys) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, `missing 4 translations for ${key}`);
    for (const value of dict[key]) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(dict[key][1] + dict[key][2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
    if (key.includes('{0}')) assert.ok(dict[key].every((value) => value.includes('{0}')), `placeholder missing for ${key}`);
  }
  const built = buildDictionary({translationCopy: dict});
  assert.equal(built.size, Object.keys(dict).length);
  for (const key of keys) assert.ok(built.has(key), `runtime dictionary missing ${key}`);
});

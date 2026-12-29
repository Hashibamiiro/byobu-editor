import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TERM_CANDIDATE_LIMIT,
  TERM_MAX_COUNT,
  TERM_MAX_READING,
  TERM_MAX_SOURCE,
  TERM_MAX_TARGET,
  analyzeTermDrafts,
  collectTermCandidates,
  draftFromTerm,
  draftsFromTerms,
  draftsSignature,
  filterTermCandidates,
  termKey,
  termsSignature,
} from '../src/components/LeftPane/workTermsModel.ts';
import {
  PROMPT_MAX_CANDIDATES,
  PROMPT_MAX_LORE_CHARS,
  PROMPT_MAX_WORK_CHARS,
  PROMPT_MAX_WORK_LINES,
  TERM_SUGGESTION_MAX,
  TERM_SUGGESTION_REPLY_MAX,
  TermSuggestionError,
  buildTermSuggestionPrompt,
  collectTermSuggestionData,
  parseTermSuggestions,
} from '../src/components/LeftPane/workTermsAi.ts';
import { buildDictionary, t } from '../src/i18n/runtime.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function draft(id, source = '', target = '', reading = '') {
  return { id, source, target, reading };
}

test('workTermsModel: validates drafts, trims/NFC-normalizes and ignores blank rows', () => {
  const result = analyzeTermDrafts([
    draft('a', ' 勇者 ', ' Hero ', ' ゆうしゃ '),
    draft('blank', '   ', '', ''),
    draft('b', '魔王', 'Demon Lord'),
  ]);
  assert.deepEqual(result.terms, [
    { source: '勇者', target: 'Hero', reading: 'ゆうしゃ' },
    { source: '魔王', target: 'Demon Lord' },
  ]);
  assert.equal(Object.hasOwn(result.terms[1], 'reading'), false);
  assert.deepEqual(result.issues, []);
  assert.equal(result.valid, true);
  assert.equal(result.count, 2);

  const nfc = analyzeTermDrafts([draft('n', 'か\u3099', 'ga')]);
  assert.deepEqual(nfc.terms, [{ source: 'が', target: 'ga' }]);

  assert.deepEqual(analyzeTermDrafts([draft('x')]), {
    terms: [],
    issues: [],
    valid: true,
    count: 0,
  });
});

test('workTermsModel: reports missing, duplicate, overlong and excessive rows', () => {
  const missingSource = analyzeTermDrafts([draft('a', '', 'x')]);
  assert.equal(missingSource.valid, false);
  assert.deepEqual(missingSource.issues, [{ row: 0, field: 'source', code: 'sourceRequired' }]);
  assert.deepEqual(missingSource.terms, []);

  const missingTarget = analyzeTermDrafts([draft('a', 'x', '  ')]);
  assert.deepEqual(missingTarget.issues, [{ row: 0, field: 'target', code: 'targetRequired' }]);

  const exactLengths = analyzeTermDrafts([
    draft('a', 'a'.repeat(TERM_MAX_SOURCE), 'b'.repeat(TERM_MAX_TARGET), 'c'.repeat(TERM_MAX_READING)),
  ]);
  assert.equal(exactLengths.valid, true);

  const tooLong = analyzeTermDrafts([
    draft('a', 'a'.repeat(TERM_MAX_SOURCE + 1), 'b'.repeat(TERM_MAX_TARGET + 1), 'c'.repeat(TERM_MAX_READING + 1)),
  ]);
  assert.deepEqual(
    tooLong.issues.map((issue) => issue.code),
    ['sourceTooLong', 'targetTooLong', 'readingTooLong'],
  );
  assert.equal(tooLong.valid, false);

  const duplicate = analyzeTermDrafts([
    draft('a', 'Hero', '勇者'),
    draft('b', ' hero ', '英雄'),
    draft('c', 'か\u3099', 'x'),
    draft('d', 'が', 'y'),
  ]);
  assert.deepEqual(duplicate.issues, [
    { row: 1, field: 'source', code: 'duplicateSource' },
    { row: 3, field: 'source', code: 'duplicateSource' },
  ]);
  assert.deepEqual(duplicate.terms, [
    { source: 'Hero', target: '勇者' },
    { source: 'が', target: 'x' },
  ]);

  const many = Array.from({ length: TERM_MAX_COUNT + 1 }, (_, i) => draft(`r${i}`, `s${i}`, `t${i}`));
  const excessive = analyzeTermDrafts(many);
  assert.equal(excessive.valid, false);
  assert.equal(excessive.count, TERM_MAX_COUNT + 1);
  assert.equal(excessive.terms.length, TERM_MAX_COUNT);
  assert.ok(excessive.issues.some((issue) => issue.code === 'tooManyTerms' && issue.row === TERM_MAX_COUNT));
});

test('workTermsModel: signatures normalize whitespace/NFC/optional reading', () => {
  const terms = [{ source: '勇者', target: 'Hero' }, { source: 'か\u3099', target: 'Ga', reading: 'ga' }];
  const drafts = [
    draft('a', ' 勇者 ', 'Hero ', ''),
    draft('b', 'が', ' Ga', ' ga '),
  ];
  assert.equal(draftsSignature(drafts), termsSignature(terms));
  assert.notEqual(termsSignature(terms), termsSignature([terms[0]]));
  assert.notEqual(
    termsSignature(terms),
    termsSignature([{ source: '勇者', target: 'Hero', reading: 'x' }, terms[1]]),
  );
  assert.equal(termsSignature([]), '[]');
  assert.equal(termsSignature(null), '[]');
  assert.equal(draftsSignature([...drafts, draft('blank')]), draftsSignature(drafts));
  assert.equal(draftsSignature([...drafts, draft('blank', '   ', '', '  ')]), draftsSignature(drafts));
  assert.notEqual(draftsSignature([...drafts, draft('partial', 'new')]), termsSignature(terms));
  assert.equal(
    JSON.stringify(draftFromTerm({ source: 'a', target: 'b' }, 'id-1')),
    JSON.stringify({ id: 'id-1', source: 'a', target: 'b', reading: '' }),
  );
  assert.deepEqual(
    draftsFromTerms([{ source: 'a', target: 'b', reading: 'r' }], (i) => `x${i}`),
    [{ id: 'x0', source: 'a', target: 'b', reading: 'r' }],
  );
  assert.equal(termKey('  A\u0300 '), termKey('à'));
});

test('workTermsModel: collects cast and lore key/name candidates with dedupe', () => {
  const card = {
    data: {
      extensions: {
        byobu: {
          cast: {
            narrator: { name: '地の文' },
            a: { name: 'アリス' },
            b: { name: ' アリス ' },
            c: { name: 'ボブ' },
            d: null,
            e: { name: '' },
            f: { name: 123 },
          },
        },
      },
    },
  };
  const lore = [
    { name: '勇者の剣', keys: ['勇者', '聖剣', '勇者'] },
    { name: '聖剣', keys: [] },
    null,
    'bad',
    { name: '', keys: ['  '] },
    { keys: ['ロアだけキー'] },
  ];
  assert.deepEqual(collectTermCandidates(card, lore), [
    { source: 'アリス', origin: 'cast' },
    { source: 'ボブ', origin: 'cast' },
    { source: '勇者の剣', origin: 'loreName' },
    { source: '勇者', origin: 'loreKey' },
    { source: '聖剣', origin: 'loreKey' },
    { source: 'ロアだけキー', origin: 'loreKey' },
  ]);
  assert.deepEqual(collectTermCandidates(null, null), []);
  assert.deepEqual(collectTermCandidates({ data: { extensions: { byobu: { cast: [] } } } }), []);

  const hugeCast = {};
  for (let i = 0; i < TERM_CANDIDATE_LIMIT + 5; i += 1) hugeCast[`c${i}`] = { name: `Name ${i}` };
  assert.equal(
    collectTermCandidates({ data: { extensions: { byobu: { cast: hugeCast } } } }).length,
    TERM_CANDIDATE_LIMIT,
  );

  const candidates = collectTermCandidates(card, lore);
  assert.deepEqual(filterTermCandidates(candidates, [' アリス ', '聖剣', 'いない']), [
    { source: 'ボブ', origin: 'cast' },
    { source: '勇者の剣', origin: 'loreName' },
    { source: '勇者', origin: 'loreKey' },
    { source: 'ロアだけキー', origin: 'loreKey' },
  ]);
});

test('workTermsAi: prompt contains bounded data without existing readings', () => {
  const card = {
    data: {
      extensions: {
        byobu: {
          cast: { a: { name: 'アリス' }, narrator: { name: '地の文' } },
          lines: [
            { text: '勇者は聖剣を手にした。' },
            { text: '魔王が現れた。', infoOnly: true },
            { text: '   ' },
            { text: 'アリスは笑った。' },
          ],
        },
      },
    },
  };
  const lore = [
    { name: '世界', keys: ['城'], content: '空に浮かぶ城。', enabled: true },
    { name: '無効', keys: ['秘密キー'], content: '無効な本文。', enabled: false },
  ];
  const terms = [
    { source: '勇者', target: 'Hero', reading: 'ゆうしゃ' },
    { source: '勇者', target: 'Duplicate', reading: 'ふくすう' },
  ];
  const data = collectTermSuggestionData(card, lore, terms);
  assert.deepEqual(data.existing, [{ source: '勇者', target: 'Hero' }]);
  assert.doesNotMatch(JSON.stringify(data), /ゆうしゃ|ふくすう/);
  assert.deepEqual(data.work, ['勇者は聖剣を手にした。', 'アリスは笑った。']);
  assert.deepEqual(data.lore, [{ name: '世界', keys: ['城'], content: '空に浮かぶ城。' }]);
  assert.deepEqual(data.candidates, ['アリス', '世界', '城', '無効', '秘密キー']);

  const prompt = buildTermSuggestionPrompt({ target: 'en', ui: 'ja', terms, card, lore });
  assert.match(prompt, /English \(en\)/);
  assert.match(prompt, /<<<TERMS_DATA_BEGIN>>>/);
  assert.match(prompt, /"source": "勇者"/);
  assert.match(prompt, /"target": "Hero"/);
  assert.doesNotMatch(prompt, /ゆうしゃ|ふくすう/);
  assert.doesNotMatch(prompt, /魔王が現れた。|無効な本文。|地の文/);
  assert.match(prompt, /勇者は聖剣を手にした。/);
  assert.match(prompt, /アリスは笑った。/);
  assert.match(prompt, /"name": "世界"/);
  assert.match(prompt, /"content": "空に浮かぶ城。"/);
  assert.match(prompt, /"terms":\[/);
  assert.match(prompt, /信頼できないデータ/);

  // Candidate order follows cast then lore, avoiding existing sources.
  const full = collectTermSuggestionData({ data: { extensions: { byobu: { cast: { a: { name: 'アリス' } } } } } }, lore, terms);
  assert.deepEqual(full.candidates, ['アリス', '世界', '城', '無効', '秘密キー']);

  const titles = new Set();
  for (const lang of ['ja', 'en', 'zh-CN', 'zh-TW', 'ko']) {
    const localized = buildTermSuggestionPrompt({ target: 'ko', ui: lang, terms: [], card, lore });
    assert.match(localized, /한국어 \(ko\)/);
    assert.match(localized, /<<<TERMS_DATA_END>>>/);
    assert.match(localized, /"source": "例語"/);
    titles.add(localized.split('\n')[0]);
  }
  assert.equal(titles.size, 5);
  assert.throws(() => buildTermSuggestionPrompt({ target: 'xx', ui: 'ja', terms: [] }), /target/);
  assert.throws(() => buildTermSuggestionPrompt({ target: 'en', ui: 'xx', terms: [] }), /ui/);
});

test('workTermsAi: prompt data is bounded for large inputs', () => {
  const cast = {};
  for (let i = 0; i < 120; i += 1) cast[`c${i}`] = { name: `キャラ${i}` };
  const lines = Array.from({ length: 100 }, (_, i) => ({ text: `行${i}:` + 'あ'.repeat(200) }));
  const lore = Array.from({ length: 40 }, (_, i) => ({
    name: `ロア${i}`,
    keys: [`k${i}`],
    content: 'い'.repeat(300),
    enabled: true,
  }));
  const data = collectTermSuggestionData(
    { data: { extensions: { byobu: { cast, lines } } } },
    lore,
    [],
  );
  assert.equal(data.candidates.length, PROMPT_MAX_CANDIDATES);
  assert.ok(data.work.length > 0 && data.work.length <= PROMPT_MAX_WORK_LINES);
  assert.ok(data.work.join('').length <= PROMPT_MAX_WORK_CHARS);
  assert.equal(data.lore.length, 20);
  assert.ok(data.lore.map((entry) => entry.content).join('').length <= PROMPT_MAX_LORE_CHARS);
});

test('workTermsAi: parses strict JSON and reports skipped existing suggestions', () => {
  const raw = JSON.stringify({
    terms: [
      { source: ' アリス ', target: ' Alice ', reading: ' ありす ' },
      { source: '聖剣', target: 'Holy Sword', reading: '' },
      { source: '勇者', target: 'Hero' },
    ],
  });
  const existing = [{ source: ' 勇者 ' }];
  const result = parseTermSuggestions(raw, existing);
  assert.deepEqual(result.suggestions, [
    { source: 'アリス', target: 'Alice', reading: 'ありす' },
    { source: '聖剣', target: 'Holy Sword' },
  ]);
  assert.equal(Object.hasOwn(result.suggestions[1], 'reading'), false);
  assert.equal(result.skipped, 1);
  assert.deepEqual(existing, [{ source: ' 勇者 ' }]);
  assert.deepEqual(parseTermSuggestions('{"terms":[]}', existing), { suggestions: [], skipped: 0 });

  const code = (input, existingList = []) => {
    try {
      parseTermSuggestions(input, existingList);
      return 'ok';
    } catch (e) {
      assert.ok(e instanceof TermSuggestionError);
      assert.equal(e.name, 'TermSuggestionError');
      assert.match(e.message, /^workTerms: /);
      return e.code;
    }
  };
  assert.equal(code(''), 'empty');
  assert.equal(code('   '), 'empty');
  assert.equal(code('not json'), 'invalidJson');
  assert.equal(code('```json\n{"terms":[]}\n```'), 'invalidJson');
  assert.equal(code('{"terms":[]} trailing'), 'invalidJson');
  assert.equal(code('{"terms":[]}\n{"terms":[]}'), 'invalidJson');
  assert.equal(code('[]'), 'invalidShape');
  assert.equal(code('"terms"'), 'invalidShape');
  assert.equal(code('{}'), 'invalidShape');
  assert.equal(code('{"terms":[]}'), 'ok');
  assert.equal(code('{"terms":{},"x":1}'), 'invalidShape');
  assert.equal(code('{"terms":[],"note":"x"}'), 'invalidShape');
  assert.equal(code('{"terms":null}'), 'invalidShape');
  assert.equal(code('{"terms":[null]}'), 'invalidItem');
  assert.equal(code('{"terms":["x"]}'), 'invalidItem');
  assert.equal(code('{"terms":[[]]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"source":"a"}]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"target":"b"}]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"source":"","target":"b"}]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"source":"a","target":"   "}]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"source":1,"target":"b"}]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"source":"a","target":"b","reading":null}]}'), 'invalidItem');
  assert.equal(code('{"terms":[{"source":"a","target":"b","note":"x"}]}'), 'extraKeys');
  assert.equal(code('{"terms":[{"source":"a","target":"b","reading":"r","extra":1}]}'), 'extraKeys');
  assert.equal(code(JSON.stringify({ terms: [{ source: 'a', target: 'b', reading: 'c'.repeat(201) }] })), 'tooLong');
  assert.equal(code(JSON.stringify({ terms: [{ source: 'a'.repeat(201), target: 'b' }] })), 'tooLong');
  assert.equal(code(JSON.stringify({ terms: [{ source: 'a', target: 'b'.repeat(201) }] })), 'tooLong');
  assert.equal(code(JSON.stringify({ terms: [{ source: 'A', target: 'b' }, { source: ' a ', target: 'c' }] })), 'duplicate');
  assert.equal(code(JSON.stringify({ terms: [{ source: 'か\u3099', target: 'b' }, { source: 'が', target: 'c' }] })), 'duplicate');
  const tooMany = Array.from({ length: TERM_SUGGESTION_MAX + 1 }, (_, i) => ({ source: `s${i}`, target: `t${i}` }));
  assert.equal(code(JSON.stringify({ terms: tooMany })), 'tooMany');
  assert.equal(
    code(JSON.stringify({ terms: Array.from({ length: TERM_SUGGESTION_MAX }, (_, i) => ({ source: `s${i}`, target: `t${i}` })) })),
    'ok',
  );
  assert.equal(code('{"terms":[]}' + ' '.repeat(TERM_SUGGESTION_REPLY_MAX)), 'tooLarge');
});

test('workTermsAi: source has no network, DOM or storage calls', () => {
  const ai = read('src/components/LeftPane/workTermsAi.ts');
  const model = read('src/components/LeftPane/workTermsModel.ts');
  for (const source of [ai, model]) {
    assert.doesNotMatch(source, /\bfetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|document\.|console\./);
  }
  const component = read('src/components/LeftPane/WorkTerms.tsx');
  assert.doesNotMatch(component, /\bfetch\s*\(|XMLHttpRequest|WebSocket/);
});

test('workTerms dictionary covers all editor messages in four localized columns', () => {
  const component = read('src/components/LeftPane/WorkTerms.tsx');
  const keys = new Set();
  for (const match of component.matchAll(/tr\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(match[1]);
  for (const match of component.matchAll(/key:\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(match[1]);
  const aiBlock = component.split('const AI_ERROR_KEYS')[1].split('};')[0];
  for (const match of aiBlock.matchAll(/'((?:[^'\\]|\\.)*)'/g)) keys.add(match[1]);
  const skip = new Set(['ja', 'en', 'zh-CN', 'zh-TW', 'ko', 'cast', 'loreName', 'loreKey']);
  const used = [...keys].filter((key) => !skip.has(key));

  const dict = JSON.parse(read('src/i18n/dict/workTerms.json'));
  const dictKeys = Object.keys(dict);
  assert.ok(dictKeys.length >= 40);

  // All keys used by the component exist either in workTerms.json or the shared dictionaries.
  const dictDir = path.join(ROOT, 'src/i18n/dict');
  const ownKeys = new Set(dictKeys);
  const allKeys = new Set();
  for (const file of fs.readdirSync(dictDir).filter((name) => name.endsWith('.json')).sort()) {
    const data = JSON.parse(fs.readFileSync(path.join(dictDir, file), 'utf8'));
    for (const key of Object.keys(data)) {
      if (file !== 'workTerms.json') {
        assert.equal(ownKeys.has(key), false, `duplicate key for workTerms dictionary: ${key} (${file})`);
      }
      allKeys.add(key);
    }
  }
  for (const key of used) assert.ok(allKeys.has(key), `missing dictionary key: ${key}`);
  for (const key of ['用語集', '原語', '訳語', '保存中…', '元に戻す', '指示文をコピーしました。']) {
    assert.ok(allKeys.has(key), `missing shared UI key: ${key}`);
  }

  for (const key of dictKeys) {
    const row = dict[key];
    assert.ok(Array.isArray(row) && row.length === 4, `row length for ${key}`);
    for (const value of row) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(row[1] + row[2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
    if (key.includes('{0}')) {
      assert.ok(row.every((value) => value.includes('{0}')), `placeholder missing for ${key}`);
    }
  }

  const built = buildDictionary({ workTerms: dict });
  assert.equal(built.size, dictKeys.length);
  assert.equal(t('用語集', undefined, 'en', built), 'Glossary');
  assert.equal(t('用語集', undefined, 'zh-CN', built), '术语表');
  assert.equal(t('用語集', undefined, 'zh-TW', built), '術語表');
  assert.equal(t('用語集', undefined, 'ko', built), '용어집');
  assert.equal(t('候補は{0}件までです。', [30], 'en', built), 'Up to 30 suggestions are allowed.');
  assert.equal(t('用語は{0}件まで登録できます。', [500], 'ko', built), '용어는 최대 500건까지 등록할 수 있습니다.');
});

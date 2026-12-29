import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {translateLocal} from '../src/core/plamo.ts';
import {validTranslation} from '../src/core/translation.ts';
import {buildDictionary} from '../src/i18n/runtime.ts';

const url = 'http://127.0.0.1:8093/v1/chat/completions';
const base = {url, form: 'plain', glossary: [], signal: new AbortController().signal};
const reply = (content, extra = {}) =>
  Response.json({choices: [{finish_reason: 'stop', message: {content}}], ...extra});

test('r3safe PLaMo reasons classify http/timeout/format/stopped/limit without adopting failures', async () => {
  const request = async (_url, init) => {
    const source = JSON.parse(init.body).messages.at(-1).content;
    if (source === 'http') return new Response('fail', {status: 500});
    if (source === 'timeout') throw Object.assign(new Error('timed out'), {name: 'TimeoutError'});
    if (source === 'badjson') {
      return new Response('not json', {status: 200, headers: {'Content-Type': 'application/json'}});
    }
    if (source === 'missing-finish') {
      return Response.json({choices: [{message: {content: '訳文'}}]});
    }
    if (source === 'length-finish') {
      return Response.json({choices: [{finish_reason: 'length', message: {content: '訳文'}}]});
    }
    if (source === 'budget') {
      return Response.json({
        usage: {completion_tokens: 9999},
        choices: [{finish_reason: 'stop', message: {content: '訳文'}}],
      });
    }
    if (source === 'control-tag') return reply('訳文<｜im_end｜>');
    if (source === 'missing-content') return Response.json({choices: [{finish_reason: 'stop', message: {}}]});
    if (source === 'malformed-shape') return Response.json({choices: []});
    return reply('訳文');
  };
  const res = await translateLocal(
    ['http', 'timeout', 'badjson', 'missing-finish', 'length-finish', 'budget', 'control-tag', 'missing-content', 'malformed-shape'],
    base,
    request,
  );
  assert.deepEqual(res.failed, [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(res.reasons, {
    0: 'http',
    1: 'timeout',
    2: 'format',
    3: 'stopped',
    4: 'stopped',
    5: 'limit',
    6: 'format',
    7: 'format',
    8: 'format',
  });
  assert.deepEqual(res.texts, [
    'http', 'timeout', 'badjson', 'missing-finish',
    'length-finish', 'budget', 'control-tag', 'missing-content', 'malformed-shape',
  ]);
  assert.deepEqual(res.review, []);

  const tooLong = 'a'.repeat(4001);
  const limited = await translateLocal([tooLong], base, async () => reply('訳文'));
  assert.deepEqual(limited.failed, [0]);
  assert.equal(limited.reasons[0], 'limit');
  assert.equal(limited.texts[0], tooLong);
});

test('r3safe missing usage is compatible when finish_reason is stop and content is valid', async () => {
  const res = await translateLocal(['Hello there.'], base, async () =>
    Response.json({choices: [{finish_reason: 'stop', message: {content: 'こんにちは。'}}]}),
  );
  assert.deepEqual(res.failed, []);
  assert.deepEqual(res.texts, ['こんにちは。']);
  assert.deepEqual(res.reasons, {});
  assert.deepEqual(res.review, []);
});

test('r3safe suspicious truncated stop reply needs manual review, keeps source, and stays out of history', async () => {
  const calls = [];
  const res = await translateLocal(
    ['Hello world, this is a test sentence.', 'Second paragraph.', 'Third one.'],
    {...base, serial: true},
    async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      const source = body.messages.at(-1).content;
      if (source === 'Hello world, this is a test sentence.') return reply('こんに');
      if (source === 'Second paragraph.') return reply('二番目の段落。');
      return reply('三番目。');
    },
  );
  assert.deepEqual(res.failed, [0]);
  assert.deepEqual(res.review, [0]);
  assert.equal(res.reasons[0], 'truncated');
  assert.equal(res.texts[0], 'Hello world, this is a test sentence.');
  assert.equal(calls[1].messages.length, 1, 'truncated assistant text must not enter history');
  assert.deepEqual(res.texts.slice(1), ['二番目の段落。', '三番目。']);

  // Ordinary short translations are not treated as suspicious.
  const ok = await translateLocal(['Rain.', 'Snow falls.', 'a'.repeat(1800)], base, async (_url, init) => {
    const source = JSON.parse(init.body).messages.at(-1).content;
    if (source === 'Rain.') return reply('雨');
    if (source === 'Snow falls.') return reply('雪が降る。');
    return reply('別');
  });
  assert.deepEqual(ok.failed, []);
  assert.deepEqual(ok.review, []);
});

test('r3safe lore mode propagates failure reasons and does not adopt truncated entries', async () => {
  const entry = 'Hello world, this is a test sentence.';
  const res = await translateLocal([entry], {...base, lore: true}, async () => reply('こんに'));
  assert.deepEqual(res.failed, [0]);
  assert.deepEqual(res.review, [0]);
  assert.equal(res.reasons[0], 'truncated');
  assert.equal(res.texts[0], entry);
});

test('r3safe validTranslation rejects speaker-only/punctuation-only lines and leaked control tags', () => {
  const source = 'USER: hi\nCHAR: hello';
  assert.equal(validTranslation(source, 'USER: やあ\nCHAR:'), false);
  assert.equal(validTranslation(source, 'USER: やあ\nCHAR: 。'), false);
  assert.equal(validTranslation(source, 'USER: やあ\nCHAR: こんにちは'), true);
  assert.equal(validTranslation('USER: hi', 'USER: やあ'), true);
  assert.equal(validTranslation('Hello.', 'こんにちは。'), true);
  assert.equal(validTranslation('Hello', '   ...'), false);
  assert.equal(validTranslation('...', '…'), true);

  for (const leaked of [
    'こんにちは<|im_end|>',
    'こんにちは<｜im_end｜>',
    'こんにちは<|plamo:op|>',
    'こんにちは[system]',
    'こんにちは[/system]',
    'こんにちは[INST]',
    'こんにちは[/INST]',
    'こんにちは[im_end]',
    'こんにちは<<SYS>>',
  ]) {
    assert.equal(validTranslation('Hello', leaked), false, leaked);
  }
  assert.equal(validTranslation('[system] Hello', '[system] こんにちは'), true);
  assert.equal(validTranslation('Hello <b>x</b>', 'こんにちは <b>y</b>'), true);
});

test('r3safe PlamoPanel source: relevant temporary glossary, input-sensitive runKey abort, reason and review UI', () => {
  const src = readFileSync(new URL('../src/components/LeftPane/PlamoPanel.tsx', import.meta.url), 'utf8');
  assert.match(src, /relevantTerms/);
  assert.match(src, /relevantTerms\([\s\S]*?rows/);
  assert.match(src, /cleanSaved\(saved\)/);
  assert.match(src, /const runKey=/);
  assert.match(src, /terms/);
  assert.match(src, /saved/);
  assert.match(src, /runKey/);
  assert.match(src, /setReasons\(/);
  assert.match(src, /setReview\(/);
  assert.match(src, /result\.reasons/);
  assert.match(src, /result\.review/);
  assert.match(src, /data-plamo-review/);
  assert.match(src, /data-plamo-reasons/);
  assert.match(src, /finish\(result\.texts,\{failed:result\.failed,skipped:result\.skipped\}\)/);
  assert.match(src, /if\(c\.signal\.aborted\|\|ctrl\.current!==c\)return/);
  assert.match(src, /const prev=ctrl\.current;ctrl\.current=null;prev\?\.abort\(\)/);
});

test('r3safe dictionaries contain every new PLaMo reason/warning string in all UI languages without duplicates', () => {
  const dictDir = new URL('../src/i18n/dict/', import.meta.url);
  const modules = {};
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(readFileSync(new URL(name, dictDir), 'utf8'));
  }
  const keys = [
    '翻訳失敗の理由：',
    '通信エラー',
    '上限超過',
    'タイムアウト',
    '応答の停止',
    '応答形式エラー',
    '途中で切れた可能性',
    '途中で切れた可能性がある訳文は採用せず、原文を保持しました。手動で訳文を確認してください：',
  ];
  const dict = modules['plamo.json'];
  const built = buildDictionary(modules);
  for (const key of keys) {
    const values = dict[key];
    assert.ok(Array.isArray(values) && values.length === 4, `4 translations required for ${key}`);
    for (const value of values) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
      assert.doesNotMatch(value, /[\u3040-\u30ff]/, `kana leaked for ${key}: ${value}`);
    }
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['plamo.json'], `duplicate dictionary key ${key}`);
    assert.deepEqual(built.get(key), values);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { splitDialogue } from '../src/core/dramatize.ts';

function joins(text, segments) {
  assert.equal(segments.map((s) => s.text).join(''), text, 'segments must concatenate to the exact input');
}

test('quotes: splits straight double and single quotes, preserving surrounding spaces', () => {
  const text = `Hello "world" and 'friend'!`;
  const segments = splitDialogue(text, 'quotes');
  assert.deepEqual(segments, [
    { text: 'Hello ', dialogue: false },
    { text: '"world"', dialogue: true, reading: 'world' },
    { text: ' and ', dialogue: false },
    { text: "'friend'", dialogue: true, reading: 'friend' },
    { text: '!', dialogue: false },
  ]);
  assert.equal('reading' in segments[0], false);
  joins(text, segments);
});

test('quotes: supports curly, Japanese and French delimiters', () => {
  const text = '“Hi” ‘yo’ 「こんにちは」 『元気』 « Bonjour »';
  const segments = splitDialogue(text, 'quotes');
  assert.deepEqual(segments, [
    { text: '“Hi”', dialogue: true, reading: 'Hi' },
    { text: ' ', dialogue: false },
    { text: '‘yo’', dialogue: true, reading: 'yo' },
    { text: ' ', dialogue: false },
    { text: '「こんにちは」', dialogue: true, reading: 'こんにちは' },
    { text: ' ', dialogue: false },
    { text: '『元気』', dialogue: true, reading: '元気' },
    { text: ' ', dialogue: false },
    { text: '« Bonjour »', dialogue: true, reading: 'Bonjour' },
  ]);
  joins(text, segments);
});

test('quotes: apostrophes are not opening or closing single quotes', () => {
  for (const text of ["You're right, don't worry.", 'You’re right, don’t worry.']) {
    const segments = splitDialogue(text, 'quotes');
    assert.deepEqual(segments, [{ text, dialogue: false }]);
    joins(text, segments);
  }

  const text = "“You’re right,” she said.";
  assert.deepEqual(splitDialogue(text, 'quotes'), [
    { text: '“You’re right,”', dialogue: true, reading: 'You’re right,' },
    { text: ' she said.', dialogue: false },
  ]);

  const straight = "'I’m fine,' she said.";
  assert.deepEqual(splitDialogue(straight, 'quotes'), [
    { text: "'I’m fine,'", dialogue: true, reading: 'I’m fine,' },
    { text: ' she said.', dialogue: false },
  ]);

  const curlySingle = '‘You’re right’ she said.';
  assert.deepEqual(splitDialogue(curlySingle, 'quotes'), [
    { text: '‘You’re right’', dialogue: true, reading: 'You’re right' },
    { text: ' she said.', dialogue: false },
  ]);
});

test('quotes: nested quotes stay in one speech segment and reading strips outer delimiters only', () => {
  const text = `He said, "She told me 'yes' yesterday." Then left.`;
  const segments = splitDialogue(text, 'quotes');
  assert.deepEqual(segments, [
    { text: 'He said, ', dialogue: false },
    { text: `"She told me 'yes' yesterday."`, dialogue: true, reading: "She told me 'yes' yesterday." },
    { text: ' Then left.', dialogue: false },
  ]);
  joins(text, segments);

  const ja = '「彼は『行く』と言った」';
  assert.deepEqual(splitDialogue(ja, 'quotes'), [
    { text: ja, dialogue: true, reading: '彼は『行く』と言った' },
  ]);

  const fr = '« Il a dit “oui” »';
  assert.deepEqual(splitDialogue(fr, 'quotes'), [
    { text: fr, dialogue: true, reading: 'Il a dit “oui”' },
  ]);
});

test('quotes: unmatched quotes are conservative narration', () => {
  for (const text of [
    'He said "hello',
    'Hello" there',
    "She said 'hi",
    '「こんにちは',
    '『元気',
    '‘unfinished',
    '« Bonjour',
  ]) {
    const segments = splitDialogue(text, 'quotes');
    assert.deepEqual(segments, [{ text, dialogue: false }], `unmatched: ${text}`);
    joins(text, segments);
  }
});

test('quotes: an unmatched nested opener stays literal inside a valid outer quote', () => {
  const text = `"He said 'hi" and left.`;
  const segments = splitDialogue(text, 'quotes');
  assert.deepEqual(segments, [
    { text: `"He said 'hi"`, dialogue: true, reading: "He said 'hi" },
    { text: ' and left.', dialogue: false },
  ]);
  joins(text, segments);
});

test('quotes: reading trims and strips only one outer pair', () => {
  assert.deepEqual(splitDialogue('"  padded  "', 'quotes'), [
    { text: '"  padded  "', dialogue: true, reading: 'padded' },
  ]);
  const text = '「  「内側」  」';
  assert.deepEqual(splitDialogue(text, 'quotes'), [
    { text, dialogue: true, reading: '「内側」' },
  ]);
});

test('stars: star actions are narration and the rest is dialogue', () => {
  const text = '*smiles* Hello there!';
  const segments = splitDialogue(text, 'stars');
  assert.deepEqual(segments, [
    { text: '*smiles*', dialogue: false, reading: 'smiles' },
    { text: ' Hello there!', dialogue: true, reading: 'Hello there!' },
  ]);
  joins(text, segments);

  const mixed = 'Hello *waves* world';
  assert.deepEqual(splitDialogue(mixed, 'stars'), [
    { text: 'Hello ', dialogue: true, reading: 'Hello' },
    { text: '*waves*', dialogue: false, reading: 'waves' },
    { text: ' world', dialogue: true, reading: 'world' },
  ]);
});

test('stars: does not treat ** markdown as an action', () => {
  for (const text of ['**bold**', 'This is **very** important.']) {
    const segments = splitDialogue(text, 'stars');
    assert.deepEqual(segments, [
      { text, dialogue: true, reading: text },
    ], `markdown: ${text}`);
    joins(text, segments);
  }

  const mixed = '**bold** and *action*';
  const segments = splitDialogue(mixed, 'stars');
  assert.deepEqual(segments, [
    { text: '**bold** and ', dialogue: true, reading: '**bold** and' },
    { text: '*action*', dialogue: false, reading: 'action' },
  ]);
  joins(mixed, segments);

  const inner = '*a **bold** c*';
  assert.deepEqual(splitDialogue(inner, 'stars'), [
    { text: inner, dialogue: false, reading: 'a **bold** c' },
  ]);
});

test('stars: unmatched or non-action stars remain dialogue', () => {
  for (const text of ['*unclosed action', '2 * 3 = 6', '* *']) {
    const segments = splitDialogue(text, 'stars');
    assert.deepEqual(segments, [
      { text, dialogue: true, reading: text.trim() },
    ], `not an action: ${text}`);
    joins(text, segments);
  }
});

test('stars: reading strips outer quotes for fully quoted dialogue and preserves spaces', () => {
  const text = '"Hello" *waves*';
  const segments = splitDialogue(text, 'stars');
  assert.deepEqual(segments, [
    { text: '"Hello" ', dialogue: true, reading: 'Hello' },
    { text: '*waves*', dialogue: false, reading: 'waves' },
  ]);
  joins(text, segments);
});

test('modes are independent and every case preserves exact concatenation', () => {
  const text = '*waves* "Hi" there';
  assert.deepEqual(splitDialogue(text, 'quotes'), [
    { text: '*waves* ', dialogue: false },
    { text: '"Hi"', dialogue: true, reading: 'Hi' },
    { text: ' there', dialogue: false },
  ]);
  assert.deepEqual(splitDialogue(text, 'stars'), [
    { text: '*waves*', dialogue: false, reading: 'waves' },
    { text: ' "Hi" there', dialogue: true, reading: '"Hi" there' },
  ]);

  assert.deepEqual(splitDialogue('', 'quotes'), []);
  assert.deepEqual(splitDialogue('', 'stars'), []);

  const samples = [
    'plain text only',
    '  leading and trailing  ',
    '"a" "b"',
    '「あ」と『い』',
    'You\'re "fine," aren\'t you?',
    '«  spaced  »',
    '*one* *two*',
    '**bold** *act* tail',
    '"unclosed',
    '*unclosed',
    '"a" *b* 「c」',
  ];
  for (const mode of ['quotes', 'stars']) {
    for (const sample of samples) {
      const segments = splitDialogue(sample, mode);
      joins(sample, segments);
      for (const segment of segments) {
        assert.ok(segment.text.length > 0, 'segments must not be empty');
        assert.equal(typeof segment.dialogue, 'boolean');
      }
    }
  }
});

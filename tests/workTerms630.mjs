import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as workTermsModule from '../src/core/workTerms.ts';
import {getWorkTerms, loreSignature} from '../src/core/workTerms.ts';
import {getWorkLore} from '../src/core/loreTransfer.ts';
import {buildDictionary} from '../src/i18n/runtime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const loreEntry = (over = {}) => ({
  id: 'lore_1',
  name: 'Hero',
  keys: ['hero', 'sword'],
  secondaryKeys: ['light'],
  content: 'A hero protects the realm.',
  enabled: true,
  constant: false,
  caseSensitive: false,
  position: 'before_history',
  depth: 2,
  order: 10,
  ...over,
});

const cardFixture = () => ({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: '原作',
    description: 'PRIVATE_CARD_NOTE',
    extensions: {
      byobu: {
        cast: {
          narrator: {name: '地の文', slot: 0, voice: ''},
          a: {name: 'アリス', slot: 1, voice: 'v1'},
        },
        background: 'bg.png',
        lines: [{lineId: 'l0', speaker: 'a', text: 'Hello'}],
      },
      byobuLore: [
        loreEntry(),
        loreEntry({
          id: 'lore_2',
          name: 'Villain',
          keys: ['villain'],
          secondaryKeys: [],
          content: 'A villain plots in the dark.',
          order: 20,
        }),
      ],
      byobuTerms: {
        en: [
          {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
          {source: '魔王', target: 'Demon Lord'},
        ],
        ko: [{source: '勇者', target: '영웅'}],
      },
      byobuWorld: {location: 'castle', secret: 'KEEP_WORLD'},
    },
  },
});

test('workTerms module exposes only the two public helpers', () => {
  assert.deepEqual(Object.keys(workTermsModule).sort(), ['getWorkTerms', 'loreSignature']);
});

test('getWorkTerms reads one language without mutating the card or leaking stored objects', () => {
  const card = cardFixture();
  const before = structuredClone(card);
  assert.deepEqual(getWorkTerms(card, 'en'), [
    {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
    {source: '魔王', target: 'Demon Lord'},
  ]);
  assert.deepEqual(getWorkTerms(card, ' en '), getWorkTerms(card, 'en'));
  assert.deepEqual(getWorkTerms(card, 'ko'), [{source: '勇者', target: '영웅'}]);
  assert.deepEqual(getWorkTerms(card, 'ja'), []);
  assert.deepEqual(card, before, 'reading terms must not mutate the card');

  const terms = getWorkTerms(card, 'en');
  terms[0].target = 'MUTATED';
  terms.push({source: 'x', target: 'y'});
  assert.deepEqual(getWorkTerms(card, 'en'), before.data.extensions.byobuTerms.en);
  assert.equal(getWorkTerms(card, 'en')[0].target, 'Hero');
});

test('getWorkTerms rejects malformed storage and skips invalid entries', () => {
  assert.deepEqual(getWorkTerms(null, 'en'), []);
  assert.deepEqual(getWorkTerms({data: {}}, 'en'), []);
  assert.deepEqual(getWorkTerms({data: {extensions: {byobuTerms: null}}}, 'en'), []);
  assert.deepEqual(getWorkTerms({data: {extensions: {byobuTerms: {en: 'nope'}}}}, 'en'), []);
  assert.deepEqual(getWorkTerms({data: {extensions: {byobuTerms: {en: []}}}}, ''), []);
  assert.deepEqual(getWorkTerms({data: {extensions: {byobuTerms: []}}}, 'en'), []);
  const card = {
    data: {
      extensions: {
        byobuTerms: {
          en: [
            {source: ' 勇者 ', target: ' Hero ', reading: ' ゆうしゃ '},
            {source: '空', target: '   '},
            {source: '', target: 'Blank'},
            {source: 3, target: 'Number'},
            null,
            'plain',
            {source: '魔王', target: 'Demon Lord', reading: ''},
          ],
        },
      },
    },
  };
  assert.deepEqual(getWorkTerms(card, 'en'), [
    {source: '勇者', target: 'Hero', reading: 'ゆうしゃ'},
    {source: '魔王', target: 'Demon Lord'},
  ]);
});

test('loreSignature is a deterministic signature of getWorkLore(card)', () => {
  const card = cardFixture();
  const before = structuredClone(card);
  const sig = loreSignature(card);
  assert.equal(typeof sig, 'string');
  assert.ok(sig.length > 0);
  assert.equal(sig, loreSignature(structuredClone(card)));
  assert.equal(sig, loreSignature(card));
  assert.deepEqual(card, before, 'signature must not mutate the card');

  // Reordering unrelated keys or changing script/glossary/card notes keeps it stable.
  const reordered = cardFixture();
  const ext = reordered.data.extensions;
  reordered.data.extensions = {
    byobuWorld: ext.byobuWorld,
    byobuTerms: {en: [{source: '別', target: 'Other'}]},
    byobuLore: ext.byobuLore,
    byobu: ext.byobu,
  };
  reordered.data.description = 'CHANGED_NOTE';
  assert.equal(loreSignature(reordered), sig);

  // Lore content, keys and metadata changes must change the signature.
  assert.notEqual(loreSignature({
    ...card,
    data: {...card.data, extensions: {...card.data.extensions, byobuLore: [loreEntry({content: 'Changed'}), card.data.extensions.byobuLore[1]]}},
  }), sig);
  assert.notEqual(loreSignature({
    ...card,
    data: {...card.data, extensions: {...card.data.extensions, byobuLore: [loreEntry({keys: ['hero']}), card.data.extensions.byobuLore[1]]}},
  }), sig);
  assert.notEqual(loreSignature({
    ...card,
    data: {...card.data, extensions: {...card.data.extensions, byobuLore: [loreEntry({enabled: false}), card.data.extensions.byobuLore[1]]}},
  }), sig);

  // Embedded character_book fallback is read through getWorkLore.
  const entries = card.data.extensions.byobuLore.map((entry) => ({
    id: entry.id,
    name: entry.name,
    keys: entry.keys,
    secondary_keys: entry.secondaryKeys,
    content: entry.content,
    enabled: entry.enabled,
    constant: entry.constant,
    case_sensitive: entry.caseSensitive,
    position: entry.position,
    depth: entry.depth,
    insertion_order: entry.order,
  }));
  const embedded = {
    spec: 'chara_card_v2',
    data: {
      name: 'Embedded',
      character_book: {entries},
      extensions: {byobuTerms: card.data.extensions.byobuTerms},
    },
  };
  assert.deepEqual(getWorkLore(embedded), getWorkLore(card));
  assert.equal(loreSignature(embedded), sig);
  assert.notEqual(loreSignature({data: {name: 'No Lore'}}), sig);
  assert.equal(loreSignature(null), loreSignature({data: {name: 'No Lore'}}));
});

test('store methods are typed, persist only allowed tables and reuse translationCopy helpers', () => {
  const store = read('src/store/useViewerStore.ts');
  assert.ok(store.includes('saveWorkTerms: (workId: string, language: string, terms: {source: string; target: string; reading?: string}[]) => Promise<void>;'));
  assert.ok(store.includes('createLoreTranslationCopy: (input: {workId: string; language: string; sourceSignature: string; updates: {index: number; content: string; keys: string[]}[]}) => Promise<void>;'));

  const termsStart = store.indexOf('saveWorkTerms: async');
  const termsEnd = store.indexOf('createTranslationCopy: async', termsStart);
  assert.ok(termsStart > 0 && termsEnd > termsStart, 'saveWorkTerms implementation must exist');
  const termsImpl = store.slice(termsStart, termsEnd);
  assert.match(termsImpl, /db\.transaction\('rw', db\.cartridges, async \(\) => \{/);
  assert.match(termsImpl, /extensions:\s*\{/);
  assert.match(termsImpl, /byobuTerms/);
  assert.doesNotMatch(termsImpl, /db\.(assets|sessions|prefs|audio|lineTrash|lineTrashAudio|assetTrash)/);
  assert.doesNotMatch(termsImpl, /fetch\(|ttsClient|localStorage|sessionStorage/);

  const loreStart = store.indexOf('createLoreTranslationCopy: async');
  const loreEnd = store.indexOf('saveCastCuesBatch: async', loreStart);
  assert.ok(loreStart > 0 && loreEnd > loreStart, 'createLoreTranslationCopy implementation must exist');
  const loreImpl = store.slice(loreStart, loreEnd);
  assert.match(loreImpl, /db\.transaction\('rw', \[db\.cartridges, db\.assets\], async \(\) => \{/);
  assert.match(loreImpl, /loreSignature\(fresh\.card\)/);
  assert.match(loreImpl, /getWorkLore\(fresh\.card\)/);
  assert.match(loreImpl, /translationCopyTitle\(fresh\.name, language, existingNames\)/);
  assert.match(loreImpl, /translationCopyFileName\(title\)/);
  assert.match(loreImpl, /db\.cartridges\.add\(record\)/);
  assert.match(loreImpl, /db\.assets\.bulkAdd\(copiedAssets\)/);
  assert.match(loreImpl, /sceneManifest: structuredClone\(fresh\.sceneManifest\)/);
  assert.match(loreImpl, /原作は変更していません/);
  assert.doesNotMatch(loreImpl, /db\.(sessions|prefs|audio|lineTrash|lineTrashAudio|assetTrash)/);
  assert.doesNotMatch(loreImpl, /ttsClient|localStorage|sessionStorage|selectCartridge|setLineInfoOnly/);
  assert.doesNotMatch(loreImpl, /\.put\(|\.bulkPut\(/);
  // The copied card keeps its script/cast/extensions untouched except the lore/name update.
  assert.match(loreImpl, /structuredClone\(/);

  const core = read('src/core/workTerms.ts');
  assert.doesNotMatch(core, /localStorage|sessionStorage|indexedDB|fetch\(|ttsClient|console\./);
  assert.match(core, /export function getWorkTerms\(card: any, language: string\)/);
  assert.match(core, /export function loreSignature\(card: any\): string/);
  assert.match(core, /getWorkLore/);
  assert.match(core, /byobuTerms/);
});

test('workTerms dictionary covers new messages in all four localized columns', () => {
  const dict = JSON.parse(read('src/i18n/dict/workTerms.json'));
  const keys = [
    '用語を保存する作品が指定されていません。',
    '用語を保存する作品が見つかりません。',
    '用語の言語が指定されていません。',
    '用語の指定が不正です。',
    'ロア翻訳版の元作品が指定されていません。',
    'ロア翻訳版の元作品が見つかりません。',
    'ロア翻訳版の翻訳先の言語が指定されていません。',
    'ロア翻訳版の指定が不正です。',
    'ロアの内容が現在の作品と一致しません。作品を読み込み直してください。',
    'ロアの行番号が不正です。',
    '翻訳後のロア本文が空の行があります。',
    'ロアのキーは文字列の配列で指定してください。',
    'ロア翻訳版のIDを作成できませんでした。',
    'ロア翻訳版の保存先が重複しています。',
    'ロア翻訳版を作成できませんでした。',
    'ロア翻訳版「{0}」を作品棚に追加しました。原作は変更していません。',
  ];
  for (const key of keys) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, `missing 4 translations for ${key}`);
    for (const value of dict[key]) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `empty translation for ${key}`);
    }
    assert.doesNotMatch(dict[key][1] + dict[key][2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
    if (key.includes('{0}')) {
      assert.ok(dict[key].every((value) => value.includes('{0}')), `placeholder missing for ${key}`);
    }
  }
  const built = buildDictionary({workTerms: dict});
  for (const key of keys) assert.ok(built.has(key), `runtime dictionary missing ${key}`);
});

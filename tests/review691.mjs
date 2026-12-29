import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerTranslations, translateString } from '../src/i18n/runtime.ts';
import { moveAssetMeta, saveAssetMeta, trashMetaValue } from '../src/core/assetMeta.ts';

for (const file of ['review689', 'review692']) registerTranslations(JSON.parse(readFileSync(new URL(`../src/i18n/dict/${file}.json`, import.meta.url), 'utf8')));
const LANGS = ['en', 'zh-CN', 'zh-TW', 'ko'];
const said = (name, kind, length) => { try { trashMetaValue(name, kind, 'x'.repeat(length)); } catch (e) { return e.message; } return ''; };

test('what stops a backup is said in every language, whatever the material is called', () => {
  for (const name of ['pic.png', `saya_${'x'.repeat(90)}.png`, 'CG_太もも。v2.png', 'what? yes!.png', 'a「b」c.png'])
    for (const [kind, length, most] of [['alias', 201, '200'], ['memo', 4001, '4000']])
      for (const lang of LANGS) {
        const text = translateString(said(name, kind, length), lang);
        assert.ok(text?.includes(name) && text.includes(most), `${lang} ${kind} ${name}: ${text}`);
        assert.doesNotMatch(text.replace(name, ''), /[ぁ-んァ-ヶ]/);
      }
});

test('what just fits, and nothing at all, stops nothing', () => {
  assert.equal(trashMetaValue('a', 'memo', 'x'.repeat(4000))?.length, 4000);
  assert.equal(trashMetaValue('a', 'alias', ''), undefined);
  assert.equal(trashMetaValue('a', 'memo', undefined), undefined);
});

test('a short sentence with 「」 is still not taken for a message', () => {
  registerTranslations({ '「{0}」を開きました。': ['Opened “{0}”.', '已打开“{0}”。', '已開啟「{0}」。', '“{0}”을(를) 열었습니다.'] });
  assert.equal(translateString('「はい。わかりました」を開きました。', 'en'), null);
  assert.equal(translateString('「扉」を開きました。', 'en'), 'Opened “扉”.');
});

test('that the notes cannot be kept, or are too long, is said in every language', () => {
  const kept = globalThis.localStorage, failing = (name) => { const no = () => { throw Object.assign(new Error(name), { name }); }; return { getItem: no, setItem: no, removeItem: no }; };
  const tell = (job) => { try { job(); } catch (e) { return e.message; } return ''; };
  try {
    const all = [];
    for (const name of ['SecurityError', 'QuotaExceededError']) {
      Object.defineProperty(globalThis, 'localStorage', { value: failing(name), configurable: true });
      all.push(tell(() => saveAssetMeta('w', 'a.png', { alias: '', memo: 'x' })), tell(() => moveAssetMeta('w', 'a.png', { memo: 'x' })));
    }
    all.push(tell(() => saveAssetMeta('w', '森。夜.png', { alias: 'x'.repeat(201), memo: '' })), tell(() => saveAssetMeta('w', 'a.png', { alias: '', memo: 'x'.repeat(4001) })));
    assert.equal(new Set(all).size, 6);
    for (const text of all) for (const lang of LANGS) { const told = translateString(text, lang); assert.ok(told, `${lang}: ${text}`); assert.doesNotMatch(told.replace('森。夜.png', ''), /[ぁ-んァ-ヶ]/); }
  } finally { Object.defineProperty(globalThis, 'localStorage', { value: kept, configurable: true, writable: true }); }
});

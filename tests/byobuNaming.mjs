import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('Japanese shelf title, browser title and dictionary agree on short spelling',()=>{
 for(const f of ['index.html','README.md','src/components/ByobuEmpty.tsx','src/i18n/dict/am.json']){
  const text=readFileSync(new URL('../'+f,import.meta.url),'utf8');assert.ok(text.includes('屏風エディタ (Byobu Editor)'),f);assert.ok(!/エディタ\u30fc|ビューア\u30fc/u.test(text),f);
 }
});

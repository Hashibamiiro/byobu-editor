import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../src/components/ByobuEmpty.tsx',import.meta.url),'utf8');
test('shelf snapshots File before clearing live selection',()=>assert.match(src,/const files = e.target.files \? Array.from\(e.target.files\) : \[\];\s*e.target.value = '';\s*if \(files.length > 0 && !locked\) void handleFiles\(files\)/));
test('shelf keyboard trigger and busy guards',()=>{assert.match(src,/aria-label="作品ファイルを選択"/);assert.doesNotMatch(src,/onClick=\{\(\) => selectCartridge/);assert.match(src,/if \(!locked\) void handleFiles/)});
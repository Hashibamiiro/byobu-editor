import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=name=>readFileSync(new URL(`../src/${name}`,import.meta.url),'utf8');

test('take editor explains 生成→試聴→採用→閉じる, no standalone persistence, and device OFF distinction',()=>{
 const take=src('components/LeftPane/TakeEditor.tsx');
 assert.match(take,/生成→試聴→採用→閉じる/);
 assert.match(take,/単独では保存されません/);
 assert.match(take,/端末保存 ON/);
 assert.match(take,/端末保存 OFF/);
 assert.match(take,/再読込/);
 assert.match(take,/import '\.\/TakeEditor\.css'/);
});

test('take editor exposes a visible 閉じる/完了 control outside the icon-only header close',()=>{
 const take=src('components/LeftPane/TakeEditor.tsx');
 assert.match(take,/data-take-close/);
 assert.match(take,/data-take-close[^>]*>[^<{]*\{?(?:dirty\?)?'?(?:閉じる|完了)/);
});

test('dirty baseline is a text/voice/seed snapshot tied to a generated or loaded take',()=>{
 const take=src('components/LeftPane/TakeEditor.tsx');
 assert.match(take,/type Baseline/);
 assert.match(take,/takeId/);
 assert.match(take,/client\.takes\.find/);
 assert.match(take,/readSeed/);
 assert.match(take,/setBaseline/);
 assert.match(take,/takeSeed/);
});

test('dirty exit confirm still names 未保存の読み上げ文 and explains the flow and no standalone save',()=>{
 const take=src('components/LeftPane/TakeEditor.tsx');
 assert.match(take,/未保存の読み上げ文[^']*単独では保存されません[^']*生成→試聴→採用→閉じる/);
});

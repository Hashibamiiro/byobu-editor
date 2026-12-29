import test from 'node:test';import assert from 'node:assert/strict';
import {uuid,overLimit,filename,reason,ext} from '../src/core/stable.ts';
test('LAN UUID without randomUUID',()=>assert.match(uuid({getRandomValues:a=>a.fill(0)}),/^00000000-0000-4000-8000-000000000000$/));
test('count distinct unsaved chunks not lines',()=>{const keys=Array.from({length:201},(_,i)=>String(i));assert.equal(overLimit(keys,new Set(),200),true);assert.equal(overLimit([...keys,'1'],new Set(['0']),200),false)});
test('stable export and unknown asset',()=>{assert.equal(filename('demo-voiced-voiced.charx'),'demo-voiced.charx');assert.equal(ext('application/octet-stream','../x'),'bin')});
test('retain server cause',()=>assert.match(reason(400,'{"error":{"message":"no voice"}}'),/no voice/));
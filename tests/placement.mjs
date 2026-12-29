import test from 'node:test';import assert from 'node:assert/strict';import {place} from '../src/core/placement.ts';test('auto and constrained placement',()=>{assert.equal(place(undefined,0,4).x,12.5);assert.equal(place({x:-100},0,4).x,0);assert.equal(place({scale:400},0,4).scale,160)})
import {arrange} from '../src/core/placement.ts';
test('floor and sinking',()=>{assert.equal(place({y:60},0,4).y,100);assert.equal(place({y:112},0,4).y,112)});
test('automatic actors avoid fixed centres; fixed may coincide',()=>{const a=arrange([{x:90,auto:false},{x:90,auto:false},{x:90},{x:90},{}]);assert.equal(a[0].x,90);assert.equal(a[1].x,90);for(let i=2;i<5;i++)for(let j=0;j<i;j++)assert.ok(Math.abs(a[i].x-a[j].x)>=10)});
test('no drift on entry and rewind',()=>{const a=[{x:90},{},{},{}];const orig=arrange(a);assert.notEqual(arrange([...a,{}])[4].x,90);assert.deepEqual(arrange(a),orig)})

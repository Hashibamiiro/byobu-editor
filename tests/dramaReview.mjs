import test from 'node:test';import assert from 'node:assert/strict';
import {reviewInputs,reviewChanges} from '../src/core/dramaReview.ts';
const lines=[{text:'[Time]',infoOnly:true,speaker:'narrator'},{text:'"Go!"',speaker:'narrator',lineId:'b'},{text:'Wait.',speaker:'a'}];
test('only selected non-info rows; keep absolute indices',()=>{assert.deepEqual(reviewInputs(lines,0,1),[{index:1,source:'"Go!"',lineId:'b'}]);assert.deepEqual(reviewInputs(lines,2,0),[])});
test('omit unchanged rows and respect excluded rows; reading only for exact paired delimiters',()=>{const rows=reviewInputs(lines,0,2).map(r=>({...r,parts:[{text:r.source,speaker:'a'}]}));assert.deepEqual(reviewChanges(rows,lines,{},true).map(r=>r.parts),[[{text:'"Go!"',speaker:'a',reading:'Go!'}]]);assert.deepEqual(reviewChanges(rows,lines,{1:true},true),[]);assert.equal(reviewChanges(rows,lines,{},false)[0].parts[0].reading,undefined)});

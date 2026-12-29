import test from 'node:test';
import assert from 'node:assert/strict';
import {partScales} from '../src/core/figure.ts';
const a = {x:.2,y:.43,rx:.04,ry:.02}, far={x:.7,y:.7,rx:.10,ry:.1};
test('a sharp, narrow translucent sleeve does not reverse its pattern, even when both chest ellipses coincide',()=>{
  for(const n of [1,2]) {
    const parts=Array(n).fill(a), travel=Array(n).fill(.03), scale=partScales(parts,travel);
    let prior=-Infinity;
    for(let j=-120;j<=120;j++){
      const y=a.y+j/5000, w=Math.max(0,1-((y-a.y)/a.ry)**2)**2;
      const src=y+travel.reduce((s,v,i)=>s+v*scale[i]*w,0);
      assert.ok(src>prior); prior=src;
    }
  }
});
test('a distant ordinary part and a usual, non-folding pose retain the original displacement',()=>{
  assert.deepEqual(partScales([a,a],[.003,.003]),[1,1]);
  const [one,other]=partScales([a,far],[.03,.01]);
  assert.ok(one>0&&one<1);assert.equal(other,1);
});

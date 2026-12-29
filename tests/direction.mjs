import test from 'node:test';import assert from 'node:assert/strict';import * as d from '../src/core/placement.ts';
test('line beats scene then resumes on seek',()=>{const book={base:{zoom:100},scenes:{2:{zoom:120},7:{zoom:130}},lines:{4:{zoom:160}}};assert.deepEqual([1,4,5,9,2].map(i=>d.at(book,i).zoom),[100,160,120,130,120])})
test('undo redo branches and groups gestures',()=>{const h=new d.History(1);h.push(2);h.push(3,true);assert.equal(h.move(-1),1);assert.equal(h.move(1),3);h.move(-1);h.push(5);assert.equal(h.move(1),5)})
test('selected actor: unrelated scene, isolated override, return to base',()=>{const pose={actors:{a:{x:30}}};const b={base:{},scenes:{1:pose,3:{...pose,light:70},6:{}},lines:{4:{}}};const m=d.track(b,'a',8);assert.equal(m[1].end,5);assert.equal(m[3].start,1);assert.equal(m[4].dot,true);assert.equal(m[6].reset,true);assert.equal(d.track(b,'@bg',8)[3].start,3)})
test('property lane ignores other edits',()=>{const b={base:{},scenes:{1:{light:70},2:{light:70,zoom:110}},lines:{3:{light:70,zoom:140}}};assert.equal(d.track(b,'@bg',5,'light')[3].dot,false);assert.equal(d.track(b,'@bg',5,'zoom')[3].dot,true);assert.equal(d.track(b,'@bg',5,'zoom')[2].start,2)})
test('new scope: first line, later line, curtain',()=>assert.deepEqual([d.initialScope(0,true),d.initialScope(1,false),d.initialScope(6,true)],['base','lines','scenes']))
test('patch only edited properties on destination, not foreground',()=>{
 const b={base:{zoom:100,actors:{a:{x:20}}},scenes:{},lines:{}};
 b.scenes[6]=d.record(b,'scenes',6,{...b.base,light:55},false);
 b.lines[6]=d.record(b,'lines',6,{...d.at(b,6),light:115},false);
 b.scenes[6]=d.record(b,'scenes',6,{...d.at(b,6),zoom:140},false);
 b.base.actors.a.x=40;
 assert.deepEqual([6,7].map(i=>{const v=d.at(b,i);return [v.light,v.zoom,v.actors.a.x]}),[[115,140,40],[55,140,40]]);
 assert.ok(d.track(b,'@bg',9,'light')[6].dot);
 b.scenes[8]=d.record(b,'scenes',8,d.at(b,8),true);b.base.actors.a.x=50;assert.equal(d.at(b,8).actors.a.x,40);
});
test('release one actor property follows scene without touching siblings',()=>{
 const b={base:{},scenes:{2:{actors:{a:{x:15}}}},lines:{3:{actors:{a:{x:45,scale:135},b:{flip:true}}}}};
 const next=d.releaseField(b,'lines',3,d.at(b,3),'a','x');
 assert.equal(next.actors.a.x,15);b.lines[3]=d.record(b,'lines',3,next,false);b.scenes[2].actors.a.x=20;
 assert.deepEqual(d.at(b,3).actors,{a:{x:20,scale:135},b:{flip:true}});
});
test('release background brightness to base and reset base independently',()=>{
 const b={base:{light:70,zoom:150},scenes:{6:{light:40,zoom:125}},lines:{}};
 const next=d.releaseField(b,'scenes',6,d.at(b,6),'@bg','light');assert.deepEqual(next,{light:70,zoom:125});
 assert.deepEqual(d.releaseField(b,'base',0,b.base,'@bg','light'),{zoom:150});
 assert.equal(d.cueSymbol({dot:true,boundary:true,start:6},6),'◈');
});
test('inherited actor field release is a no-op',()=>{const b={base:{},scenes:{},lines:{}};assert.deepEqual(d.releaseField(b,'lines',1,{},'a','x'),{})});
test('remove empty overrides but preserve intentional scene boundaries',async()=>{const {refresh}=await import('../src/core/placement.ts');const b={base:{},lines:{2:{changes:{}}},scenes:{2:{changes:{}}}};refresh(b);assert.equal(b.lines[2],undefined);assert.ok(b.scenes[2])});
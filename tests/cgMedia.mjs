import test from 'node:test';import assert from 'node:assert/strict';import * as m from '../src/core/curtain.ts';
test('safe image names avoid existing assets and preserve Japanese',()=>{
 assert.equal(m.imageName('時計塔.png',['時計塔','時計塔_2']),'時計塔_3');assert.equal(m.imageName('constructor.jpg',[]),'cg_constructor');assert.equal(m.imageName('a/b.webp',[]),'a_b');
});
test('camera clamps values, keeps framing and timing independent',()=>{
 const c=m.camera({from:{zoom:160,x:30,y:40},to:{zoom:90,x:120,y:-1},ms:8000,ease:'linear'});
 assert.deepEqual(c.from,{zoom:160,x:30,y:40});assert.deepEqual(c.to,{zoom:100,x:100,y:0});assert.equal(c.ms,8000);
 assert.equal(m.viewTransform(c.from),'translate(-18%, -24%) scale(1.6)');assert.equal(m.camera({}).ms,6000);
});
test('drag, zoom about pointer and clamp',()=>{const s={zoom:100,x:50,y:50};const p=m.reframe(s,200,25,75,0,0);assert.deepEqual(p,{zoom:200,x:25,y:75});assert.deepEqual(m.reframe(p,200,50,50,10,-40),{zoom:200,x:15,y:100});assert.deepEqual(m.reframe(p,100,0,0,0,0),s)});
test('audio interval holds and late start offset',()=>{const c=m.camera({sync:true,before:800,after:600});assert.deepEqual(m.travel(c,[3840,5160],1),{total:9000,offset:3840,delay:800,duration:7600});assert.equal(m.travel(c,[],0).total,6000);assert.ok(m.travel(c,[450],0).duration>=1);assert.equal(m.travel(m.camera({ms:7000}),[2000],0).total,7000)});
test('camera off keeps framing through save and reload',async()=>{const {toggleCamera,camera}=await import('../src/core/curtain.ts');const a={asset:'x',camera:camera({ms:8765,sync:true,before:123})};const off=toggleCamera(a,false);assert.equal(off.camera,undefined);assert.deepEqual(toggleCamera(JSON.parse(JSON.stringify(off)),true).camera,a.camera)});
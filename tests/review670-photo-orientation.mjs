import test from 'node:test';
import assert from 'node:assert/strict';
import { stripPhotoMetadata } from '../src/core/audiencePhoto.ts';
const B = (...parts) => Buffer.concat(parts.map(p=>Buffer.isBuffer(p)?p:Buffer.from(p)));
const tiff = o => B([77,77,0,42,0,0,0,8,0,1,1,18,0,3,0,0,0,1,0,o,0,0,0,0,0,0]);
const app = o => {const body=B('Exif\0\0',tiff(o));return B([255,225,0,body.length+2],body)};
const head=B([255,216]), end=B([255,217]);
function chunk(kind,body){const n=Buffer.alloc(4);n.writeUInt32LE(body.length);return B(kind,n,body,body.length%2?[0]:[])}
function webp(...chunks){const body=B('WEBP',...chunks);const len=Buffer.alloc(4);len.writeUInt32LE(body.length);return B('RIFF',len,body)}
const x=chunk('VP8X',B([8,0,0,0,46,0,0,28,0,0])), vp=chunk('VP8L',B([1,2,3,4])), ex=o=>chunk('EXIF',tiff(o));
test('Exif upright in the first JPEG header cannot be overridden by a second header',()=>{
 for(const [a,b] of [[1,6],[6,1],[6,8],[8,6]]){
  const original=B(head,app(a),app(b),end);
  const expected= a===1?B(head,end):B(head,app(a),end);
  assert.deepEqual(Buffer.from(stripPhotoMetadata(original)),expected);
 }
});
test('only the first WebP EXIF controls orientation (including explicit upright)',()=>{
 for(const [a,b] of [[1,6],[6,1],[6,8],[8,6]]){
  const h=a===1?chunk('VP8X',B([0,0,0,0,46,0,0,28,0,0])):x;
  assert.deepEqual(Buffer.from(stripPhotoMetadata(webp(x,vp,ex(a),ex(b)))),a===1?webp(h,vp):webp(h,vp,ex(a)));
 }
});

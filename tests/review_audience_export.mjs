import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync, inflateSync} from 'node:zlib';
import {stripAudiencePngMetadata, isPngBytes, AUDIENCE_PNG_STRIP_CHUNKS} from '../src/core/audiencePng.ts';
import {stripPrivateForAudience} from '../src/core/audienceStrip.ts';

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(typeBytes.length + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, typeBytes.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function textData(keyword, text) {
  return concat([new TextEncoder().encode(keyword), Uint8Array.of(0), new TextEncoder().encode(text)]);
}

function ztxtData(keyword, text) {
  return concat([new TextEncoder().encode(keyword), Uint8Array.of(0, 0), deflateSync(new TextEncoder().encode(text))]);
}

function itxtData(keyword, text, compressed = false) {
  const raw = new TextEncoder().encode(text);
  return concat([
    new TextEncoder().encode(keyword), Uint8Array.of(0, compressed ? 1 : 0, 0),
    new TextEncoder().encode('ja'), Uint8Array.of(0, 0),
    compressed ? deflateSync(raw) : raw,
  ]);
}

/** 2x2 RGBA PNG with one fully transparent pixel and one semi-transparent pixel. */
function makePng(extraChunks = [], trailing = new Uint8Array(0)) {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, 2, false);
  iv.setUint32(4, 2, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const rows = Uint8Array.from([
    0, 255, 0, 0, 0, 0, 255, 0, 128, 0, 0, 255,
    0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 128,
  ]);
  const ihdrChunk = chunk('IHDR', ihdr);
  const idatChunk = chunk('IDAT', deflateSync(rows));
  const iendChunk = chunk('IEND', new Uint8Array(0));
  const chunks = [signature, ihdrChunk, ...extraChunks, idatChunk, iendChunk];
  if (trailing.length) chunks.push(trailing);
  return {bytes: concat(chunks), ihdrChunk, idatChunk, iendChunk, rows};
}

function chunkTypes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const types = [];
  let off = 8;
  while (off + 12 <= bytes.length) {
    const len = view.getUint32(off, false);
    types.push(String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]));
    off += 12 + len;
  }
  return types;
}

function idatOf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [];
  let off = 8;
  while (off + 12 <= bytes.length) {
    const len = view.getUint32(off, false);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    if (type === 'IDAT') parts.push(bytes.subarray(off + 8, off + 8 + len));
    off += 12 + len;
  }
  return concat(parts);
}

test('TDD P1 red: stripAudiencePngMetadata removes every text/EXIF/tIME/private chunk and keeps pixels, alpha and dimensions', () => {
  const extra = [
    chunk('tEXt', textData('chara', 'SECRET-LORE-AND-READING')),
    chunk('zTXt', ztxtData('ccv3', 'SECRET-COMPRESSED-READING')),
    chunk('iTXt', itxtData('chara', 'SECRET-ITXT-READING', false)),
    chunk('iTXt', itxtData('Comment', 'SECRET-COMPRESSED-ITXT', true)),
    chunk('eXIf', new TextEncoder().encode('SECRET-EXIF')),
    chunk('tIME', Uint8Array.of(0x07, 0xea, 12, 23, 0, 0, 0)),
    chunk('prVt', new TextEncoder().encode('SECRET-PRIVATE-CHUNK')),
    chunk('gAMA', Uint8Array.of(0, 0, 0xb1, 0x8f)), // safe rendering chunk must survive
  ];
  const src = makePng(extra);
  assert.equal(isPngBytes(src.bytes), true);
  const out = stripAudiencePngMetadata(src.bytes);
  assert.ok(out instanceof Uint8Array);
  assert.notEqual(out, src.bytes);
  assert.deepEqual(chunkTypes(out), ['IHDR', 'gAMA', 'IDAT', 'IEND']);
  for (const secret of ['SECRET-LORE-AND-READING', 'SECRET-COMPRESSED-READING', 'SECRET-ITXT-READING', 'SECRET-COMPRESSED-ITXT', 'SECRET-EXIF', 'SECRET-PRIVATE-CHUNK']) {
    assert.equal(new TextDecoder('latin1').decode(out).includes(secret), false, secret);
  }
  // Chunk bytes for IHDR/IDAT/IEND are untouched, so dimensions, pixels and alpha are identical.
  const ihdrOut = out.slice(8, 8 + 8 + 13 + 4);
  assert.deepEqual(ihdrOut, src.ihdrChunk);
  assert.deepEqual(idatOf(out), idatOf(src.bytes));
  assert.deepEqual(new Uint8Array(inflateSync(idatOf(out))), src.rows);
  const iendOut = out.slice(out.length - 12);
  assert.deepEqual(iendOut, src.iendChunk);
  assert.equal(out.length, 8 + src.ihdrChunk.length + 16 + src.idatChunk.length + src.iendChunk.length);
  assert.ok(AUDIENCE_PNG_STRIP_CHUNKS.includes('tEXt'));
  assert.ok(AUDIENCE_PNG_STRIP_CHUNKS.includes('iTXt'));
  assert.ok(AUDIENCE_PNG_STRIP_CHUNKS.includes('zTXt'));
  assert.ok(AUDIENCE_PNG_STRIP_CHUNKS.includes('eXIf'));
});

test('stripAudiencePngMetadata drops trailing bytes after IEND and returns clean PNGs byte-identical', () => {
  const clean = makePng();
  assert.equal(stripAudiencePngMetadata(clean.bytes), clean.bytes);

  const polluted = makePng([], new TextEncoder().encode('SECRET-TRAILING-DATA'));
  const out = stripAudiencePngMetadata(polluted.bytes);
  assert.deepEqual(out, clean.bytes);
  assert.equal(new TextDecoder('latin1').decode(out).includes('SECRET-TRAILING-DATA'), false);
});

test('stripAudiencePngMetadata fails closed with a Japanese reason for malformed PNG data', () => {
  const {bytes} = makePng();
  const truncated = bytes.slice(0, bytes.length - 20);
  assert.throws(() => stripAudiencePngMetadata(truncated), /PNG.*(途中|壊れ|不正)/);

  const badChunkType = concat([bytes.slice(0, 8), Uint8Array.of(0, 0, 0, 0, 0x21, 0x21, 0x21, 0x21, 0, 0, 0, 0)]);
  assert.throws(() => stripAudiencePngMetadata(badChunkType), /PNG/);

  const noIdat = concat([
    bytes.slice(0, 8 + 25),
    chunk('IEND', new Uint8Array(0)),
  ]);
  assert.throws(() => stripAudiencePngMetadata(noIdat), /PNG/);
});

test('P1 JSON snapshot removal: audience strip rebuilds by allowlist and only keeps playback extensions', () => {
  const card = {
    character_book: 'SECRET-BOOK',
    characterBook: 'SECRET-CAMEL',
    topLevelKeep: 'keep-top',
    extensions: {
      byobuTerms: 'SECRET-TERMS',
      byobuLore: 'SECRET-LORE',
      byobuRegex: 'SECRET-REGEX',
      stCard: {extensions: {byobuTerms: 'SECRET-NESTED-TERMS'}},
      risuai: {customScripts: ['SECRET-SCRIPT'], keepRisu: 'keep-risu'},
      custom: {keep: true},
    },
    data: {
      name: 'Vale',
      first_mes: 'Rain.',
      character_book: 'SECRET-BOOK-DATA',
      characterBook: 'SECRET-CAMEL-DATA',
      extensions: {
        byobuTerms: {ja: [{reading: 'SECRET-READING'}]},
        byobuLore: 'SECRET-LORE-DATA',
        byobuRegex: 'SECRET-REGEX-DATA',
        stCard: {extensions: {byobuTerms: 'SECRET-NESTED-READING', stCard: 'SECRET-DOUBLE'}},
        risuai: {customScripts: ['SECRET-SCRIPT-DATA'], keepRisu: 'keep-risu-data'},
        custom: {keep: true},
        byobu: {cast: {n: {name: 'Vale'}}, lines: [{speaker: 'n', text: 'Rain.'}]},
        byobuWorld: {keep: 'world'},
        byobuEngine: {keep: 'engine'},
      },
    },
  };
  stripPrivateForAudience(card);
  const text = JSON.stringify(card);
  assert.equal(text.includes('SECRET'), false);
  assert.equal(Object.hasOwn(card, 'character_book'), false);
  assert.equal(Object.hasOwn(card.data, 'character_book'), false);
  assert.equal(card.data.extensions.byobu.lines.length, 1);
  assert.equal(Object.hasOwn(card.data.extensions, 'custom'), false);
  assert.equal(Object.hasOwn(card.data.extensions, 'risuai'), false);
  assert.equal(card.data.extensions.byobuWorld.keep, 'world');
  assert.equal(card.data.extensions.byobuEngine.keep, 'engine');
  assert.equal(Object.hasOwn(card, 'topLevelKeep'), false);
  assert.equal(Object.hasOwn(card, 'extensions'), false);
});

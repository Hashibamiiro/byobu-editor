// TDD regression tests for Phase 6.3.0-r3 safe audience export:
// - P1 audience card/data/extensions allowlist (no production prompts/readings leak)
// - PNG metadata stripping and real decode integrity are separate fail-closed stages
import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {
  stripAudiencePngMetadata,
  verifyAudiencePngDecodes,
  isPngBytes,
  AUDIENCE_PNG_LIMITS,
  AUDIENCE_PNG_STRIP_CHUNKS,
} from '../src/core/audiencePng.ts';
import {
  stripPrivateForAudience,
  AUDIENCE_CARD_KEYS,
  AUDIENCE_DATA_KEYS,
  AUDIENCE_EXTENSION_KEYS,
} from '../src/core/audienceStrip.ts';
import {buildStCardJson} from '../src/core/stCards.ts';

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

function makePng({width = 2, height = 2, extra = [], trailing = new Uint8Array(0)} = {}) {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, width, false);
  iv.setUint32(4, height, false);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = new Uint8Array((width * 4 + 1) * height);
  const ihdrChunk = chunk('IHDR', ihdr);
  const idatChunk = chunk('IDAT', deflateSync(rows));
  const iendChunk = chunk('IEND', new Uint8Array(0));
  return {bytes: concat([signature, ihdrChunk, ...extra, idatChunk, iendChunk, trailing]), ihdrChunk, idatChunk, iendChunk};
}

/** Corrupt the first IDAT payload byte and recompute its CRC so only real decoding can catch it. */
function corruptPixelsWithValidChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [bytes.subarray(0, 8)];
  let off = 8;
  let corrupted = false;
  while (off + 12 <= bytes.length) {
    const len = view.getUint32(off, false);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    const data = bytes.subarray(off + 8, off + 8 + len);
    if (type === 'IDAT' && !corrupted) {
      const bad = new Uint8Array(data);
      bad[0] ^= 0xff;
      parts.push(chunk('IDAT', bad));
      corrupted = true;
    } else {
      parts.push(bytes.subarray(off, off + 12 + len));
    }
    off += 12 + len;
  }
  return {bytes: concat(parts), corrupted};
}

test('TDD r3 P1: stripPrivateForAudience rebuilds card/data/extensions by allowlist and leaks no private field', () => {
  const card = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    description: 'TOP-DESCRIPTION-SECRET',
    personality: 'TOP-PERSONALITY-SECRET',
    world_info: 'TOP-WORLD-SECRET',
    character_book: {entries: [{content: 'TOP-BOOK-SECRET'}]},
    extensions: {topCustom: 'TOP-CUSTOM-SECRET', stCard: {top: 'TOP-STCARD-SECRET'}},
    data: {
      name: 'Vale',
      description: 'DATA-DESCRIPTION-SECRET',
      personality: 'DATA-PERSONALITY-SECRET',
      scenario: 'DATA-SCENARIO-SECRET',
      mes_example: 'DATA-MES-SECRET',
      creator_notes: 'DATA-NOTES-SECRET',
      system_prompt: 'DATA-SYSTEM-SECRET',
      post_history_instructions: 'DATA-POSTHIST-SECRET',
      first_mes: 'DATA-FIRST-MES-SECRET',
      alternate_greetings: ['DATA-ALT-SECRET'],
      world_info: 'DATA-WORLD-SECRET',
      lorebook: 'DATA-LOREBOOK-SECRET',
      character_book: {entries: [{content: 'DATA-BOOK-SECRET'}]},
      assets: [
        {name: 'avatar', uri: 'embeded://assets/1.png', type: 'image', ext: 'png'},
        {name: 'vo', uri: 'embeded://assets/2.wav', type: 'audio', ext: 'wav'},
      ],
      extensions: {
        byobu: {
          credits: {staff: ['CREDITS-KEEP'], title: 'Staff'},
          book: {base: {zoom: 100}, scenes: {}, lines: {}, presets: [{name: 'PRESET-SECRET', value: {}}]},
          cast: {
            n: {
              name: 'Vale', voice: 'voice-keep', slot: 1, sprites: {normal: 'avatar'},
              credit: 'CAST-CREDIT-KEEP',
              guestProfile: 'CAST-GUEST-SECRET', shareGuestProfile: true,
              imagePrompt: 'CAST-IMAGE-PROMPT-SECRET', imageNegativePrompt: 'CAST-NEG-SECRET',
            },
          },
          initialCast: ['n'],
          regexRules: ['SCRIPT-REGEX-SECRET'],
          lines: [{
            lineId: 'line_1', speaker: 'n', text: 'Rain.', image: 'avatar', audioParts: ['vo'],
            reading: 'LINE-READING-SECRET',
            takeDraft: {text: 'LINE-DRAFT-SECRET'},
            voiceReview: {originalText: 'LINE-REVIEW-SECRET', status: 'keep'},
            detachedAudioParts: ['LINE-DETACHED-SECRET'],
          }],
        },
        byobuWorld: {
          version: 2,
          axes: [],
          boards: [{id: 'board_keep', label: 'Board', backgroundImage: 'avatar', pins: [], hotkey: 'I'}],
          statusItems: [],
        },
        byobuEngine: {api: 1, lua: '-- ENGINE-KEEP', assets: ['vo']},
        byobuEpisodes: {version: 1, items: [{id: 'e1', kind: 'memory', title: 'EPISODE-KEEP', createdAt: 1, who: {}, note: 'FOREIGN-SECRET', script: {initialCast: [], lines: [{speaker: 'narrator', text: 'EPISODE-LINE', reading: 'LINE-READING-SECRET'}]}}]},
        byobuTerms: {ja: [{reading: 'EXT-TERMS-SECRET'}]},
        byobuLore: 'EXT-LORE-SECRET',
        byobuRegex: ['EXT-REGEX-SECRET'],
        stCard: {
          extensions: {
            byobuTerms: 'EXT-TERMS-SECRET',
            byobuLore: 'EXT-LORE-SECRET',
            byobuRegex: 'EXT-REGEX-SECRET',
            foreignExt: {keep: 'FOREIGN-SECRET'},
            risuai: {customScripts: ['EXT-SCRIPT-SECRET']},
          },
        },
        risuai: {customScripts: ['EXT-SCRIPT-SECRET'], keepRisu: 'RISU-SECRET'},
        foreignExt: {keep: 'FOREIGN-SECRET'},
      },
    },
  };
  const production = structuredClone(card);
  const productionBefore = JSON.stringify(production);

  stripPrivateForAudience(card);

  const text = JSON.stringify(card);
  for (const value of [
    'TOP-DESCRIPTION-SECRET', 'TOP-PERSONALITY-SECRET', 'TOP-WORLD-SECRET', 'TOP-BOOK-SECRET',
    'TOP-CUSTOM-SECRET', 'TOP-STCARD-SECRET',
    'DATA-DESCRIPTION-SECRET', 'DATA-PERSONALITY-SECRET', 'DATA-SCENARIO-SECRET', 'DATA-MES-SECRET',
    'DATA-NOTES-SECRET', 'DATA-SYSTEM-SECRET', 'DATA-POSTHIST-SECRET', 'DATA-FIRST-MES-SECRET',
    'DATA-ALT-SECRET', 'DATA-WORLD-SECRET', 'DATA-LOREBOOK-SECRET', 'DATA-BOOK-SECRET',
    'PRESET-SECRET', 'CAST-GUEST-SECRET', 'CAST-IMAGE-PROMPT-SECRET', 'CAST-NEG-SECRET',
    'SCRIPT-REGEX-SECRET', 'LINE-READING-SECRET', 'LINE-DRAFT-SECRET', 'LINE-REVIEW-SECRET',
    'LINE-DETACHED-SECRET', 'EXT-TERMS-SECRET', 'EXT-LORE-SECRET', 'EXT-REGEX-SECRET',
    'EXT-STCARD-SECRET', 'EXT-SCRIPT-SECRET', 'RISU-SECRET', 'FOREIGN-SECRET',
  ]) {
    assert.equal(text.includes(value), false, `audience card must not contain ${value}`);
  }

  assert.deepEqual(Object.keys(card).sort(), [...AUDIENCE_CARD_KEYS].sort());
  assert.deepEqual(Object.keys(card.data).sort(), [...AUDIENCE_DATA_KEYS].sort());
  assert.deepEqual(Object.keys(card.data.extensions).sort(), [...AUDIENCE_EXTENSION_KEYS].sort());

  // Playback/boards/stage/credits compatibility survives the allowlist rebuild.
  assert.equal(card.spec, 'chara_card_v2');
  assert.equal(card.spec_version, '2.0');
  assert.equal(card.data.name, 'Vale');
  assert.equal(card.data.assets.length, 2);
  const script = card.data.extensions.byobu;
  assert.equal(script.cast.n.name, 'Vale');
  assert.equal(script.cast.n.voice, 'voice-keep');
  assert.deepEqual(script.cast.n.sprites, {normal: 'avatar'});
  assert.equal(script.cast.n.credit, 'CAST-CREDIT-KEEP');
  assert.deepEqual(script.credits, {staff: ['CREDITS-KEEP'], title: 'Staff'});
  assert.deepEqual(script.book.base, {zoom: 100});
  assert.equal(script.lines[0].text, 'Rain.');
  assert.equal(script.lines[0].image, 'avatar');
  assert.deepEqual(script.lines[0].audioParts, ['vo']);
  assert.equal('reading' in script.lines[0], false);
  assert.equal('takeDraft' in script.lines[0], false);
  assert.equal('voiceReview' in script.lines[0], false);
  assert.equal('detachedAudioParts' in script.lines[0], false);
  assert.equal(card.data.extensions.byobuWorld.boards[0].id, 'board_keep');
  assert.equal(card.data.extensions.byobuWorld.boards[0].backgroundImage, 'avatar');
  assert.deepEqual(card.data.extensions.byobuEngine, {api: 1, lua: '-- ENGINE-KEEP', assets: ['vo']});

  // Production object and production ST JSON re-export keep the original metadata.
  assert.equal(JSON.stringify(production), productionBefore);
  for (const value of ['EXT-TERMS-SECRET', 'EXT-LORE-SECRET', 'EXT-REGEX-SECRET']) {
    assert.equal(JSON.stringify(production).includes(value), true, `production object must keep ${value}`);
  }
  const exported = JSON.stringify(buildStCardJson(production));
  for (const value of [
    'DATA-DESCRIPTION-SECRET', 'DATA-PERSONALITY-SECRET', 'DATA-SCENARIO-SECRET', 'DATA-MES-SECRET',
    'DATA-NOTES-SECRET', 'DATA-SYSTEM-SECRET', 'DATA-POSTHIST-SECRET', 'DATA-FIRST-MES-SECRET',
    'DATA-ALT-SECRET', 'DATA-WORLD-SECRET', 'DATA-LOREBOOK-SECRET', 'DATA-BOOK-SECRET',
    'EXT-TERMS-SECRET', 'EXT-LORE-SECRET', 'EXT-REGEX-SECRET', 'FOREIGN-SECRET',
  ]) {
    assert.equal(exported.includes(value), true, `production ST re-export must keep ${value}`);
  }
});

test('TDD r3 P1: PNG stripping fails closed on chunk CRC corruption and excessive pixel count; APNG/color chunks stay', () => {
  const clean = makePng();
  assert.equal(isPngBytes(clean.bytes), true);

  // Flip one IDAT byte without updating the CRC: structural validation must reject it.
  const view = new DataView(clean.bytes.buffer, clean.bytes.byteOffset, clean.bytes.byteLength);
  const parts = [clean.bytes.subarray(0, 8 + clean.ihdrChunk.length)];
  let off = 8 + clean.ihdrChunk.length;
  while (off + 12 <= clean.bytes.length) {
    const len = view.getUint32(off, false);
    const type = String.fromCharCode(clean.bytes[off + 4], clean.bytes[off + 5], clean.bytes[off + 6], clean.bytes[off + 7]);
    const raw = new Uint8Array(clean.bytes.subarray(off, off + 12 + len));
    if (type === 'IDAT') raw[8] ^= 0xff;
    parts.push(raw);
    off += 12 + len;
  }
  assert.throws(() => stripAudiencePngMetadata(concat(parts)), /PNG.*壊れ/);

  // Over the documented 48MP limit: rejected before any large allocation.
  const huge = makePng({width: 9000, height: 6000});
  assert.throws(() => stripAudiencePngMetadata(huge.bytes), /PNG.*(画素|大きすぎ|上限)/);
  assert.equal(AUDIENCE_PNG_LIMITS.maxPixels, 48_000_000);
  assert.equal(AUDIENCE_PNG_LIMITS.maxBytes, 128 * 1024 * 1024);
  assert.ok(AUDIENCE_PNG_STRIP_CHUNKS.includes('tEXt'));

  // Color profile and APNG chunks are documented as preserved safe chunks.
  const extra = [
    chunk('iCCP', new TextEncoder().encode('profile\0\0x')),
    chunk('sRGB', Uint8Array.of(0)),
    chunk('cICP', Uint8Array.of(1, 1, 1, 1)),
    chunk('acTL', Uint8Array.of(0, 0, 0, 1, 0, 0, 0, 0)),
    chunk('fcTL', Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)),
    chunk('fdAT', Uint8Array.of(0, 0, 0, 1, 0)),
    chunk('tEXt', new TextEncoder().encode('chara\0SECRET-APNG-META')),
  ];
  const withApng = stripAudiencePngMetadata(makePng({extra}).bytes);
  const keptTypes = [];
  const outView = new DataView(withApng.buffer, withApng.byteOffset, withApng.byteLength);
  let outOff = 8;
  while (outOff + 12 <= withApng.length) {
    const len = outView.getUint32(outOff, false);
    keptTypes.push(String.fromCharCode(withApng[outOff + 4], withApng[outOff + 5], withApng[outOff + 6], withApng[outOff + 7]));
    outOff += 12 + len;
  }
  for (const type of ['IHDR', 'iCCP', 'sRGB', 'cICP', 'acTL', 'fcTL', 'fdAT', 'IDAT', 'IEND']) {
    assert.ok(keptTypes.includes(type), `safe chunk ${type} must survive`);
  }
  assert.equal(keptTypes.includes('tEXt'), false);
});

test('TDD r3 PNG: metadata removal and real decode verification are separate fail-closed stages', async () => {
  const clean = makePng();
  const corrupt = corruptPixelsWithValidChunks(clean.bytes);
  assert.equal(corrupt.corrupted, true);
  // Metadata structure/CRC is valid, so the stripping stage succeeds...
  assert.doesNotThrow(() => stripAudiencePngMetadata(corrupt.bytes));
  // ...the real decode stage is what must catch corrupted pixels.
  await assert.rejects(
    verifyAudiencePngDecodes(corrupt.bytes, async () => { throw new Error('decode failed'); }),
    /PNG.*デコード/,
  );

  // Missing/remote/broken decoder and dimension mismatch fail closed with Japanese reason.
  assert.deepEqual(await verifyAudiencePngDecodes(clean.bytes, async () => ({width: 2, height: 2})), {width: 2, height: 2});
  await assert.rejects(
    verifyAudiencePngDecodes(clean.bytes, async () => ({width: 3, height: 2})),
    /PNG.*デコード/,
  );
  await assert.rejects(
    verifyAudiencePngDecodes(new Uint8Array([1, 2, 3]), async () => ({width: 2, height: 2})),
    /PNG/,
  );
});

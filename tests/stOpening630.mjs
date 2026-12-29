import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  buildStCardJson,
  parseStCard,
  splitStOpeningParagraphs,
} from '../src/core/stCards.ts';
import { nativeIssue } from '../src/core/native.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';

const jsonFile = (value, name = 'card.json') =>
  new File([typeof value === 'string' ? value : JSON.stringify(value)], name, {
    type: 'application/json',
  });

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

function pngChunk(type, data) {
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

function concatBytes(parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function makePng(textChunks) {
  const signature = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, 1, false);
  ihdrView.setUint32(4, 1, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [signature, pngChunk('IHDR', ihdr)];
  for (const chunk of textChunks) {
    if (chunk.kind === 'tEXt') {
      const data = concatBytes([
        new TextEncoder().encode(chunk.keyword),
        Uint8Array.of(0),
        new TextEncoder().encode(chunk.text),
      ]);
      parts.push(pngChunk('tEXt', data));
    } else if (chunk.kind === 'iTXt') {
      const raw = new TextEncoder().encode(chunk.text);
      const payload = chunk.compressed ? deflateSync(raw) : raw;
      const data = concatBytes([
        new TextEncoder().encode(chunk.keyword),
        Uint8Array.of(0, chunk.compressed ? 1 : 0, 0),
        new TextEncoder().encode('en'),
        Uint8Array.of(0, 0),
        payload,
      ]);
      parts.push(pngChunk('iTXt', data));
    }
  }
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concatBytes(parts);
}

const pngFile = (chunks, name = 'character.png') =>
  new File([makePng(chunks)], name, { type: 'image/png' });
const b64 = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');

const longV1 = {
  name: 'Aria',
  description: 'A wandering bard.',
  first_mes: 'First paragraph about Aria.\n\nSecond paragraph with a question?',
};

const longV2 = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Test Card',
    description: 'Detailed description',
    first_mes: '  Opening one.\r\n\r\nOpening two.\r\n  ',
    alternate_greetings: ['Alt one\n\nAlt two'],
    extensions: {
      talkativeness: '0.7',
      custom: { nested: [1, 2, 3] },
    },
  },
};

const longV3 = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: 'V3 キャラ',
    description: 'V3 description',
    first_mes: 'V3 first.\n\nV3 second.',
    nickname: 'Three',
    extensions: {
      talkativeness: '0.3',
      risuai: { customScripts: [{ scriptName: 'script' }] },
    },
  },
};

test('paragraph splitting handles blank lines, CRLF, single line breaks and inner lines', () => {
  assert.deepEqual(splitStOpeningParagraphs('one\n\ntwo'), ['one', 'two']);
  assert.deepEqual(splitStOpeningParagraphs('one\r\n\r\n\r\ntwo\r\n'), ['one', 'two']);
  assert.deepEqual(splitStOpeningParagraphs('one\ntwo'), ['one', 'two']);
  assert.deepEqual(splitStOpeningParagraphs('one\ncontinued\n\ntwo'), ['one\ncontinued', 'two']);
  assert.deepEqual(splitStOpeningParagraphs('   '), []);
});

test('V1 JSON multi-paragraph opening defaults to narrator and preserves first_mes exactly on export', async () => {
  const parsed = await parseStCard(jsonFile(longV1, 'aria.json'));
  assert.equal(parsed.version, 1);
  const byobu = parsed.card.data.extensions.byobu;
  assert.equal(byobu.lines.length, 2);
  assert.deepEqual(byobu.lines.map((l) => l.speaker), ['narrator', 'narrator']);
  assert.deepEqual(byobu.lines.map((l) => l.lineId), ['line_1', 'line_2']);
  assert.deepEqual(byobu.lines.map((l) => l.text), [
    'First paragraph about Aria.',
    'Second paragraph with a question?',
  ]);
  assert.equal(byobu.cast.narrator.name, '地の文');
  assert.equal(nativeIssue(byobu), null);
  assert.equal(parsed.card.data.first_mes, longV1.first_mes);
  assert.ok(parsed.warnings.some((w) => w.includes('2行')));
  assert.ok(parsed.warnings.some((w) => w.includes('地の文')));

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.data.first_mes, longV1.first_mes);
  assert.equal(exported.spec, 'chara_card_v2');
  assert.deepEqual(exported.data.extensions, {});
});

test('V2 JSON preserves first_mes whitespace/CRLF exactly while splitting trimmed paragraphs as narrator', async () => {
  const parsed = await parseStCard(jsonFile(longV2));
  const byobu = parsed.card.data.extensions.byobu;
  assert.deepEqual(byobu.lines.map((l) => l.text), ['Opening one.', 'Opening two.']);
  assert.deepEqual(byobu.lines.map((l) => l.speaker), ['narrator', 'narrator']);
  assert.equal(parsed.card.data.first_mes, longV2.data.first_mes);

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.data.first_mes, longV2.data.first_mes);
  assert.deepEqual(exported.data.alternate_greetings, longV2.data.alternate_greetings);
  assert.deepEqual(exported.data.extensions, longV2.data.extensions);
});

test('V3 PNG ccv3 splits multi-paragraph opening as narrator and exports exact first_mes', async () => {
  const parsed = await parseStCard(
    pngFile([{ kind: 'tEXt', keyword: 'ccv3', text: b64(longV3) }]),
  );
  assert.equal(parsed.version, 3);
  assert.equal(parsed.source, 'png');
  assert.equal(parsed.pngTextChunk, 'ccv3');
  const byobu = parsed.card.data.extensions.byobu;
  assert.deepEqual(byobu.lines.map((l) => l.speaker), ['narrator', 'narrator']);
  assert.deepEqual(byobu.lines.map((l) => l.text), ['V3 first.', 'V3 second.']);
  assert.equal(byobu.cast[Object.keys(byobu.cast)[1]].expressions.normal, 'avatar');
  assert.equal(parsed.assets.length, 1);
  assert.equal(nativeIssue(byobu), null);

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.spec, 'chara_card_v3');
  assert.equal(exported.data.first_mes, longV3.data.first_mes);
  assert.deepEqual(exported.data.extensions, longV3.data.extensions);
});

test('explicit character mode assigns every paragraph to the card character', async () => {
  const parsed = await parseStCard(jsonFile(longV2), { openingMode: 'character' });
  const byobu = parsed.card.data.extensions.byobu;
  const actorId = Object.keys(byobu.cast).find((id) => id !== 'narrator');
  assert.ok(actorId);
  assert.equal(byobu.cast[actorId].name, 'Test Card');
  assert.deepEqual(byobu.lines.map((l) => l.speaker), [actorId, actorId]);
  assert.deepEqual(byobu.lines.map((l) => l.text), ['Opening one.', 'Opening two.']);
  assert.equal(nativeIssue(byobu), null);
  assert.ok(parsed.warnings.some((w) => w.includes('キャラクター')));

  // Accepted aliases resolve to the same explicit mode.
  const alias = await parseStCard(jsonFile(longV1), { speaker: 'character' });
  const aliasByobu = alias.card.data.extensions.byobu;
  const aliasActor = Object.keys(aliasByobu.cast).find((id) => id !== 'narrator');
  assert.equal(aliasByobu.lines[0].speaker, aliasActor);

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.data.first_mes, longV2.data.first_mes);
});

test('alternate greeting fallback still splits into narrator paragraphs and keeps metadata unchanged', async () => {
  const alt = await parseStCard(jsonFile({
    spec: 'chara_card_v2',
    data: { name: 'Alt', alternate_greetings: ['Hello alt\n\nSecond alt'] },
  }));
  const byobu = alt.card.data.extensions.byobu;
  assert.deepEqual(byobu.lines.map((l) => l.speaker), ['narrator', 'narrator']);
  assert.deepEqual(byobu.lines.map((l) => l.text), ['Hello alt', 'Second alt']);
  assert.ok(alt.warnings.some((w) => w.includes('alternate_greetings')));
  assert.equal('first_mes' in buildStCardJson(alt.card).data, false);
});

test('ChatStream renders narrator lines without a speaker-name prefix', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../src/components/LeftPane/ChatStream.tsx', import.meta.url), 'utf8');
  assert.match(source, /const isNarrator = line\.speaker === 'narrator'/);
  assert.match(source, /!isNarrator \?/);
  assert.match(source, /<span className="byobu-chat-line-speaker">\{line\.speakerName\}<\/span>/);
  assert.match(source, /\) : \(\s*line\.text\s*\)\}/);

  const script = {
    cast: { narrator: { name: '地の文', slot: 0, voice: '' }, hero: { name: 'Hero', slot: 1, voice: '' } },
    lines: [{ speaker: 'narrator', text: 'Narration.' }],
  };
  const parsed = parseChatReply('Narration.\n\nMore narration.', script);
  assert.deepEqual(parsed.lines.map((l) => l.speaker), ['narrator', 'narrator']);
  assert.equal(parsed.lines.every((l) => l.text === 'Narration.' || l.text === 'More narration.'), true);
});

test('shelf exposes scenario/character opening options and defaults to scenario narrator', async () => {
  const { readFileSync } = await import('node:fs');
  const empty = readFileSync(new URL('../src/components/ByobuEmpty.tsx', import.meta.url), 'utf8');
  const store = readFileSync(new URL('../src/store/useViewerStore.ts', import.meta.url), 'utf8');
  const charx = readFileSync(new URL('../src/core/charxParser.ts', import.meta.url), 'utf8');
  assert.match(empty, /data-st-opening-mode-option="scenario"/);
  assert.match(empty, /data-st-opening-mode-option="character"/);
  assert.match(empty, /シナリオ（地の文・カード名なし）/);
  assert.match(empty, /キャラクター（カード名で発言）/);
  assert.match(empty, /checked=\{stOpeningMode === 'scenario'\}/);
  assert.match(empty, /importCharx\(file, \{ openingMode: stOpeningMode \}\)/);
  assert.match(store, /stOpeningMode: 'scenario'/);
  assert.match(store, /parseAndStoreStCard\(file, stCardOptions\)/);
  assert.match(store, /parseAndStoreCharx\(file, stCardOptions\)/);
  assert.match(charx, /parseAndStoreStCard\(\s*file: File,\s*options\?: StCardImportOptions/);
  assert.match(charx, /parseStCard\(file, options\)/);
});

test('opening translations exist for all new shelf labels and warnings', async () => {
  const { readFileSync } = await import('node:fs');
  const dict = JSON.parse(
    readFileSync(new URL('../src/i18n/dict/stOpening.json', import.meta.url), 'utf8'),
  );
  for (const key of [
    'SillyTavern カードの導入文',
    'シナリオ（地の文・カード名なし）',
    'キャラクター（カード名で発言）',
    'first_mes を段落ごとに{0}行へ分割して取り込みました。',
    '導入文を地の文（ナレーター）として取り込みました。',
    '導入文をキャラクター「{0}」の発言として取り込みました。',
  ]) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, key);
    assert.equal(dict[key].every((s) => typeof s === 'string' && s.length > 0), true, key);
  }
});

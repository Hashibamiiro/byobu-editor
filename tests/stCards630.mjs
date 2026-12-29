import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import {
  ST_CARD_LIMITS,
  buildStCardJson,
  parseStCard,
  serializeStCardJson,
  stCardJsonFilename,
} from '../src/core/stCards.ts';
import { nativeIssue, nativeVars } from '../src/core/native.ts';

const jsonFile = (value, name = 'card.json') =>
  new File([JSON.stringify(value)], name, { type: 'application/json' });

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
    } else if (chunk.kind === 'zTXt') {
      const data = concatBytes([
        new TextEncoder().encode(chunk.keyword),
        Uint8Array.of(0, 0),
        deflateSync(new TextEncoder().encode(chunk.text)),
      ]);
      parts.push(pngChunk('zTXt', data));
    }
  }
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return concatBytes(parts);
}

const pngFile = (chunks, name = 'character.png') =>
  new File([makePng(chunks)], name, { type: 'image/png' });

const b64 = (value) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64');

const v1Card = {
  name: 'Aria',
  description: 'A wandering bard.',
  personality: 'Bright and nosy.',
  scenario: 'A tavern at dusk.',
  first_mes: 'Well met, traveler.',
  mes_example: '<START>',
  creatorcomment: 'v1 note',
  avatar: 'none',
  talkativeness: '0.5',
  fav: false,
  tags: ['music', 'tavern'],
};

const v2Card = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Test Card',
    description: 'Detailed description',
    personality: 'Calm',
    scenario: 'Station',
    first_mes: 'こんにちは、テストです。',
    mes_example: 'Example dialogue',
    creator_notes: 'Creator note preserved',
    system_prompt: 'sys prompt',
    post_history_instructions: 'post instruction',
    alternate_greetings: ['Alt one', 'Alt two'],
    character_book: { entries: [{ keys: ['test'], content: 'lore text' }] },
    tags: ['tag1', 'tag2'],
    creator: 'someone',
    character_version: '2.1',
    extensions: {
      talkativeness: '0.7',
      fav: true,
      world: 'lorebook-name',
      depth_prompt: { depth: 4, prompt: 'injected' },
      risuai: { customScripts: [{ scriptName: 'evil' }], defaultVariables: 'x=1' },
      custom: { nested: { a: [1, 2, 3] } },
    },
  },
};

const v3Card = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: 'V3 キャラ',
    description: 'V3 description',
    first_mes: 'V3 greeting',
    nickname: 'Three',
    group_only_greetings: ['group hello'],
    creator_notes: 'V3 notes',
    assets: [
      { type: 'icon', uri: 'https://example.invalid/remote.png', name: 'remote', ext: 'png' },
      { type: 'background', uri: 'embeded://assets/bg.png', name: 'bg', ext: 'png' },
    ],
    character_book: { entries: [] },
    extensions: {
      talkativeness: '0.3',
      risuai: { customScripts: [{ scriptName: 'script' }] },
      byobuEngine: { lua: 'os.execute("bad")' },
    },
  },
};

test('V1 JSON imports as a playable new work and exports V2 metadata', async () => {
  const parsed = await parseStCard(jsonFile(v1Card, 'aria.json'));
  assert.equal(parsed.version, 1);
  assert.equal(parsed.source, 'json');
  assert.equal(parsed.card.data.name, 'Aria');
  assert.equal(parsed.card.data.description, v1Card.description);
  assert.equal(parsed.card.data.personality, v1Card.personality);
  assert.equal(parsed.card.data.scenario, v1Card.scenario);
  assert.equal(parsed.card.data.first_mes, v1Card.first_mes);
  assert.deepEqual(parsed.card.data.tags, v1Card.tags);
  assert.equal(parsed.card.data.extensions.byobu.lines[0].text, v1Card.first_mes);
  assert.equal(nativeIssue(parsed.card.data.extensions.byobu), null);
  assert.ok(nativeVars(parsed.card.data.extensions.byobu));

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.spec, 'chara_card_v2');
  assert.equal(exported.spec_version, '2.0');
  assert.equal(exported.data.name, 'Aria');
  assert.equal(exported.data.description, v1Card.description);
  assert.equal(exported.data.first_mes, v1Card.first_mes);
  assert.deepEqual(exported.data.tags, v1Card.tags);
  assert.deepEqual(exported.data.extensions, {});
  assert.equal(exported.data.creatorcomment, 'v1 note');
});

test('V2 JSON preserves metadata and keeps foreign extensions inert but round-trips them', async () => {
  const parsed = await parseStCard(jsonFile(v2Card));
  assert.equal(parsed.version, 2);
  assert.equal(parsed.card.data.name, 'Test Card');
  assert.equal(parsed.card.data.creator_notes, 'Creator note preserved');
  assert.equal(parsed.card.data.system_prompt, 'sys prompt');
  assert.deepEqual(parsed.card.data.alternate_greetings, ['Alt one', 'Alt two']);
  assert.deepEqual(parsed.card.data.character_book, v2Card.data.character_book);
  assert.deepEqual(parsed.card.data.tags, ['tag1', 'tag2']);

  const ext = parsed.card.data.extensions;
  assert.equal(ext.risuai, undefined);
  assert.equal(ext.byobuEngine, undefined);
  assert.equal(ext.byobuWorld, undefined);
  assert.equal(ext.world, undefined);
  assert.equal(ext.stCard.source, 'sillytavern');
  assert.equal(ext.stCard.version, 2);
  assert.deepEqual(ext.stCard.extensions, v2Card.data.extensions);
  assert.equal(ext.byobu.lines[0].text, v2Card.data.first_mes);
  assert.equal(nativeIssue(ext.byobu), null);

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.spec, 'chara_card_v2');
  assert.equal(exported.spec_version, '2.0');
  for (const key of [
    'name', 'description', 'personality', 'scenario', 'first_mes', 'mes_example',
    'creator_notes', 'system_prompt', 'post_history_instructions', 'alternate_greetings',
    'character_book', 'tags', 'creator', 'character_version',
  ]) {
    assert.deepEqual(exported.data[key], v2Card.data[key], key);
  }
  assert.deepEqual(exported.data.extensions, v2Card.data.extensions);
  assert.equal(JSON.stringify(exported).includes('stCard'), false);
});

test('V3 JSON plus PNG ccv3 uses the avatar asset and preserves V3 fields', async () => {
  const chunks = [
    { kind: 'tEXt', keyword: 'chara', text: b64(v2Card) },
    { kind: 'tEXt', keyword: 'ccv3', text: b64(v3Card) },
  ];
  const parsed = await parseStCard(pngFile(chunks));
  assert.equal(parsed.version, 3);
  assert.equal(parsed.source, 'png');
  assert.equal(parsed.pngTextChunk, 'ccv3');
  assert.equal(parsed.card.data.name, 'V3 キャラ');
  assert.equal(parsed.card.data.nickname, 'Three');
  assert.deepEqual(parsed.card.data.group_only_greetings, ['group hello']);
  assert.deepEqual(parsed.card.data.assets, v3Card.data.assets);
  assert.equal(parsed.card.data.extensions.risuai, undefined);
  assert.equal(parsed.card.data.extensions.byobuEngine, undefined);
  assert.equal(parsed.assets.length, 1);
  assert.equal(parsed.assets[0].name, 'avatar');
  assert.equal(parsed.assets[0].mime, 'image/png');
  assert.ok(parsed.assets[0].blob.size > 0);
  assert.deepEqual(parsed.card.data.extensions.byobu.cast[Object.keys(parsed.card.data.extensions.byobu.cast)[1]].expressions, { normal: 'avatar' });
  assert.equal(nativeIssue(parsed.card.data.extensions.byobu), null);
  assert.ok(parsed.warnings.some((w) => w.includes('外部取得')));

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.spec, 'chara_card_v3');
  assert.equal(exported.spec_version, '3.0');
  assert.equal(exported.data.nickname, 'Three');
  assert.deepEqual(exported.data.assets, v3Card.data.assets);
  assert.deepEqual(exported.data.extensions, v3Card.data.extensions);
});

test('PNG with only legacy chara chunk reads V2 and handles iTXt and zTXt', async () => {
  const legacy = await parseStCard(pngFile([{ kind: 'tEXt', keyword: 'chara', text: b64(v2Card) }]));
  assert.equal(legacy.version, 2);
  assert.equal(legacy.pngTextChunk, 'chara');
  assert.equal(legacy.card.data.name, 'Test Card');

  const itxt = await parseStCard(pngFile([{ kind: 'iTXt', keyword: 'ccv3', text: b64(v3Card), compressed: false }]));
  assert.equal(itxt.version, 3);
  assert.equal(itxt.card.data.name, 'V3 キャラ');

  const ztxt = await parseStCard(pngFile([{ kind: 'zTXt', keyword: 'chara', text: b64(v2Card) }]));
  assert.equal(ztxt.version, 2);
  assert.equal(ztxt.card.data.name, 'Test Card');
});

test('import and export never fetch remote assets or execute foreign scripts', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = () => {
    fetchCalls += 1;
    throw new Error('fetch must not be called');
  };
  try {
    const parsed = await parseStCard(pngFile([
      { kind: 'tEXt', keyword: 'ccv3', text: b64(v3Card) },
    ]));
    const exported = buildStCardJson(parsed.card);
    assert.equal(fetchCalls, 0);
    assert.equal(JSON.stringify(exported).includes('https://example.invalid/remote.png'), true);
    assert.equal(JSON.stringify(exported).includes('os.execute'), true);
    // Foreign engine/script values are data only, never active keys.
    assert.equal(parsed.card.data.extensions.byobuEngine, undefined);
    assert.equal(parsed.card.data.extensions.risuai, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('missing first_mes falls back to alternate greeting or placeholder', async () => {
  const alt = await parseStCard(jsonFile({ spec: 'chara_card_v2', data: { name: 'Alt', alternate_greetings: ['Hello alt'] } }));
  assert.equal(alt.card.data.extensions.byobu.lines[0].text, 'Hello alt');
  assert.ok(alt.warnings.some((w) => w.includes('alternate_greetings')));

  const empty = await parseStCard(jsonFile({ name: 'Empty' }));
  assert.equal(empty.card.data.extensions.byobu.lines[0].text, '（導入文なし）');
  assert.ok(empty.warnings.some((w) => w.includes('導入文なし')));
  assert.equal(empty.version, 1);
});

test('native Byobu work exports as a V2 JSON card without internal extensions', () => {
  const work = {
    id: 'w1',
    name: 'Native',
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: 'Native',
        description: 'desc',
        extensions: {
          byobu: {
            cast: { n: { name: 'Native', slot: 1, voice: '' } },
            lines: [{ speaker: 'n', text: 'First native line' }],
          },
          byobuLore: [{ keys: ['a'], content: 'b' }],
          customKept: { ok: true },
        },
      },
    },
  };
  const exported = buildStCardJson(work);
  assert.equal(exported.spec, 'chara_card_v2');
  assert.equal(exported.data.name, 'Native');
  assert.equal(exported.data.description, 'desc');
  assert.equal(exported.data.first_mes, 'First native line');
  assert.deepEqual(exported.data.extensions, { customKept: { ok: true } });
  assert.equal(serializeStCardJson(work).includes('\n  "spec"'), true);
  assert.equal(stCardJsonFilename('A/B:C*D?'), 'A_B_C_D_.json');
  assert.equal(stCardJsonFilename(''), 'character.json');
});

test('top-level metadata is preserved and __proto__ extension keys stay inert', async () => {
  const raw = JSON.parse(
    '{"spec":"chara_card_v2","spec_version":"2.0","x_top":"top",' +
    '"data":{"name":"Proto","first_mes":"hi","extensions":{"__proto__":{"polluted":true},"safe":1}}}',
  );
  const parsed = await parseStCard(jsonFile(raw));
  assert.equal(({}).polluted, undefined);
  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.x_top, 'top');
  assert.equal(exported.data.extensions.safe, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(exported.data.extensions, '__proto__'), true);
  assert.equal(({}).polluted, undefined);
  assert.equal(parsed.card.data.extensions.risuai, undefined);
});

test('invalid cards fail closed with clear errors', async () => {
  await assert.rejects(() => parseStCard(new File(['not-json'], 'bad.json')), /JSONとして読み取れません/);
  await assert.rejects(() => parseStCard(jsonFile({ description: 'no name' })), /キャラクターカード形式ではありません/);
  await assert.rejects(() => parseStCard(jsonFile({ name: '   ' })), /キャラクター名/);
  await assert.rejects(
    () => parseStCard(pngFile([])),
    /chara \/ ccv3/,
  );
  const badChunk = concatBytes([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Uint8Array.of(0, 0, 0, 50, 0x74, 0x45, 0x58, 0x74, 1, 2, 3),
  ]);
  await assert.rejects(() => parseStCard(new File([badChunk], 'broken.png')), /壊れています/);

  const tooBig = new File(['x'], 'huge.json');
  Object.defineProperty(tooBig, 'size', { value: ST_CARD_LIMITS.fileBytes + 1 });
  await assert.rejects(() => parseStCard(tooBig), /大きすぎます/);
});

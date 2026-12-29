import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { registerHooks } from 'node:module';
import { zipSync, strToU8 } from 'fflate';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        !specifier.endsWith('.ts') &&
        !specifier.endsWith('.js')
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { buildStCardJson, listStIntroductions, parseStCard } = await import('../src/core/stCards.ts');
const { prepareCharxCard, previewCardImport } = await import('../src/core/charxParser.ts');
const { nativeIssue } = await import('../src/core/native.ts');

const jsonFile = (value, name = 'card.json', type = 'application/json') =>
  new File([typeof value === 'string' ? value : JSON.stringify(value)], name, { type });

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

const v1Card = {
  name: 'Aria',
  description: 'A wandering bard.',
  first_mes: 'V1 first paragraph.\n\nV1 second paragraph.',
  alternate_greetings: ['V1 alt one\n\nV1 alt two', 'V1 alt three'],
  talkativeness: '0.5',
};

const v2Card = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Test Card',
    description: 'Detailed description',
    first_mes: '  First opening.\r\n\r\nSecond opening.\r\n',
    alternate_greetings: [
      'Alt one paragraph.\n\nAlt one second.',
      'Alt two paragraph.',
    ],
    tags: ['tag1'],
    extensions: { custom: { nested: [1, 2, 3] } },
  },
};

const v3Card = {
  spec: 'chara_card_v3',
  spec_version: '3.0',
  data: {
    name: 'V3 キャラ',
    description: 'V3 description',
    nickname: 'Three',
    alternate_greetings: ['V3 alt one.\n\nV3 alt two.', 'V3 alt three.'],
    group_only_greetings: ['group hello'],
    extensions: { talkativeness: '0.3' },
  },
};

test('listStIntroductions enumerates first_mes and alternate_greetings with stable indexes', () => {
  const intros = listStIntroductions(v2Card.data);
  assert.deepEqual(
    intros.map((i) => [i.index, i.source, i.text]),
    [
      [0, 'first_mes', v2Card.data.first_mes],
      [1, 'alternate_greetings', 'Alt one paragraph.\n\nAlt one second.'],
      [2, 'alternate_greetings', 'Alt two paragraph.'],
    ],
  );
  assert.equal(intros[1].alternateIndex, 0);
  assert.equal(intros[2].alternateIndex, 1);
  // Blank intro entries are skipped without renumbering the real indexes.
  const sparse = listStIntroductions({ first_mes: '   ', alternate_greetings: ['  ', 'ok'] });
  assert.deepEqual(sparse.map((i) => [i.index, i.text]), [[2, 'ok']]);
});

test('V1 JSON can pick an alternate greeting while metadata and JSON export stay unchanged', async () => {
  const parsed = await parseStCard(jsonFile(v1Card, 'aria.json'), { introductionIndex: 2 });
  assert.equal(parsed.version, 1);
  assert.equal(parsed.selectedIntroduction, 2);
  assert.deepEqual(parsed.introductions.map((i) => i.index), [0, 1, 2]);
  const byobu = parsed.card.data.extensions.byobu;
  assert.deepEqual(byobu.lines.map((l) => l.text), ['V1 alt three']);
  assert.deepEqual(byobu.lines.map((l) => l.speaker), ['narrator']);
  assert.equal(nativeIssue(byobu), null);
  assert.equal(parsed.card.data.first_mes, v1Card.first_mes);
  assert.deepEqual(parsed.card.data.alternate_greetings, v1Card.alternate_greetings);
  assert.ok(parsed.warnings.some((w) => w.includes('alternate_greetings')));

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.data.first_mes, v1Card.first_mes);
  assert.deepEqual(exported.data.alternate_greetings, v1Card.alternate_greetings);
  assert.deepEqual(exported.data.extensions, {});
});

test('V2 JSON alternate selection works with character mode and keeps export identical', async () => {
  const parsed = await parseStCard(jsonFile(v2Card), {
    openingMode: 'character',
    introductionIndex: 1,
  });
  assert.equal(parsed.selectedIntroduction, 1);
  const byobu = parsed.card.data.extensions.byobu;
  const actorId = Object.keys(byobu.cast).find((id) => id !== 'narrator');
  assert.ok(actorId);
  assert.deepEqual(byobu.lines.map((l) => l.text), ['Alt one paragraph.', 'Alt one second.']);
  assert.deepEqual(byobu.lines.map((l) => l.speaker), [actorId, actorId]);
  assert.equal(nativeIssue(byobu), null);
  assert.equal(parsed.card.data.first_mes, v2Card.data.first_mes);

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.data.first_mes, v2Card.data.first_mes);
  assert.deepEqual(exported.data.alternate_greetings, v2Card.data.alternate_greetings);
  assert.deepEqual(exported.data.extensions, v2Card.data.extensions);
  assert.equal(JSON.stringify(exported).includes('stCard'), false);
});

test('V2 PNG iTXt alternate selection uses the card character and exports original first_mes', async () => {
  const parsed = await parseStCard(
    pngFile([{ kind: 'iTXt', keyword: 'chara', text: b64(v2Card), compressed: false }]),
    { openingMode: 'character', introductionIndex: 2 },
  );
  assert.equal(parsed.source, 'png');
  assert.equal(parsed.selectedIntroduction, 2);
  const byobu = parsed.card.data.extensions.byobu;
  const actorId = Object.keys(byobu.cast).find((id) => id !== 'narrator');
  assert.deepEqual(byobu.lines.map((l) => l.text), ['Alt two paragraph.']);
  assert.deepEqual(byobu.lines.map((l) => l.speaker), [actorId]);
  assert.equal(byobu.cast[actorId].expressions.normal, 'avatar');
  assert.equal(nativeIssue(byobu), null);

  const exported = buildStCardJson(parsed.card);
  assert.equal(exported.data.first_mes, v2Card.data.first_mes);
  assert.deepEqual(exported.data.alternate_greetings, v2Card.data.alternate_greetings);
});

test('V3 PNG with empty first_mes defaults to the first available alternate and can switch', async () => {
  const defaulted = await parseStCard(
    pngFile([{ kind: 'tEXt', keyword: 'ccv3', text: b64(v3Card) }]),
  );
  assert.equal(defaulted.version, 3);
  assert.equal(defaulted.selectedIntroduction, 1);
  assert.deepEqual(defaulted.card.data.extensions.byobu.lines.map((l) => l.text), [
    'V3 alt one.',
    'V3 alt two.',
  ]);

  const switched = await parseStCard(
    pngFile([{ kind: 'tEXt', keyword: 'ccv3', text: b64(v3Card) }]),
    { introductionIndex: 2 },
  );
  assert.equal(switched.selectedIntroduction, 2);
  assert.deepEqual(switched.card.data.extensions.byobu.lines.map((l) => l.text), ['V3 alt three.']);
  assert.equal('first_mes' in switched.card.data, false);
  assert.deepEqual(switched.card.data.alternate_greetings, v3Card.data.alternate_greetings);
  assert.deepEqual(buildStCardJson(switched.card).data.alternate_greetings, v3Card.data.alternate_greetings);
});

test('out-of-range or old option aliases stay safe and fall back to the default introduction', async () => {
  const fallback = await parseStCard(jsonFile(v2Card), { introductionIndex: 99 });
  assert.equal(fallback.selectedIntroduction, 0);
  assert.equal(fallback.card.data.extensions.byobu.lines[0].text, 'First opening.');
  const negative = await parseStCard(jsonFile(v2Card), { introductionIndex: -3 });
  assert.equal(negative.selectedIntroduction, 0);
  const alias = await parseStCard(jsonFile(v2Card), { alternateGreetingIndex: 1 });
  assert.equal(alias.selectedIntroduction, 2);
  assert.equal(alias.card.data.extensions.byobu.lines[0].text, 'Alt two paragraph.');
});

function makeCharx(cardJson, extra = {}) {
  const entries = {
    'card.json': strToU8(JSON.stringify(cardJson)),
    ...extra,
  };
  return new File([zipSync(entries)], 'sample.charx', { type: 'application/zip' });
}

test('previewCardImport exposes ST JSON introductions and chooser eligibility', async () => {
  const preview = await previewCardImport(jsonFile(v2Card));
  assert.equal(preview.kind, 'st-card');
  assert.equal(preview.cardName, 'Test Card');
  assert.equal(preview.source, 'json');
  assert.equal(preview.canChooseIntroduction, true);
  assert.equal(preview.selectedIntroduction, 0);
  assert.deepEqual(preview.introductions.map((i) => i.index), [0, 1, 2]);

  const single = await previewCardImport(jsonFile({ spec: 'chara_card_v2', data: { name: 'One', first_mes: 'Only' } }));
  assert.equal(single.canChooseIntroduction, false);
  assert.equal(single.introductions.length, 1);

  const project = await previewCardImport(jsonFile('{}', 'work.byobu'));
  assert.equal(project, null);
});

test('previewCardImport lists alternate greetings inside charx card.json', async () => {
  const card = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Charx Card',
      first_mes: 'Charx first.',
      alternate_greetings: ['Charx alt one.', 'Charx alt two.'],
    },
  };
  const preview = await previewCardImport(makeCharx(card));
  assert.equal(preview.kind, 'charx');
  assert.equal(preview.cardName, 'Charx Card');
  assert.equal(preview.source, 'charx');
  assert.equal(preview.version, 3);
  assert.equal(preview.canChooseIntroduction, true);
  assert.equal(preview.hasNativeScript, false);
  assert.deepEqual(preview.introductions.map((i) => i.text), [
    'Charx first.',
    'Charx alt one.',
    'Charx alt two.',
  ]);

  const selected = await previewCardImport(makeCharx(card), { introductionIndex: 2 });
  assert.equal(selected.selectedIntroduction, 2);
});

test('charx with an authored Byobu script is detected and never overwritten by an intro choice', async () => {
  const script = {
    cast: { narrator: { name: '地の文', slot: 0, voice: '' } },
    lines: [{ speaker: 'narrator', text: 'Authored line.' }],
  };
  const card = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Authored',
      first_mes: 'Metadata first.',
      alternate_greetings: ['Metadata alt.'],
      extensions: { byobu: script },
    },
  };
  const preview = await previewCardImport(makeCharx(card), { introductionIndex: 1 });
  assert.equal(preview.hasNativeScript, true);
  assert.equal(preview.canChooseIntroduction, false);
  assert.equal(preview.introductions.length, 2);

  const prepared = prepareCharxCard(card, { introductionIndex: 1 });
  assert.equal(prepared.data.extensions.byobu, script);
  assert.deepEqual(prepared.data.extensions.byobu.lines, script.lines);
  assert.equal(prepared.data.first_mes, 'Metadata first.');
});

test('prepareCharxCard builds a native script from the chosen alternate when no byobu script exists', () => {
  const card = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: 'Charx Card',
      first_mes: 'Charx first.',
      alternate_greetings: ['Charx alt one.\n\nSecond paragraph.', 'Charx alt two.'],
      extensions: { risuai: { additionalAssets: [] } },
    },
  };
  const warnings = [];
  const prepared = prepareCharxCard(card, { introductionIndex: 1, openingMode: 'character' }, warnings);
  assert.equal(card.data.extensions.byobu, undefined, 'input card must not be mutated');
  const byobu = prepared.data.extensions.byobu;
  const actorId = Object.keys(byobu.cast).find((id) => id !== 'narrator');
  assert.equal(byobu.cast[actorId].name, 'Charx Card');
  assert.deepEqual(byobu.lines.map((l) => l.text), ['Charx alt one.', 'Second paragraph.']);
  assert.deepEqual(byobu.lines.map((l) => l.speaker), [actorId, actorId]);
  assert.equal(nativeIssue(byobu), null);
  assert.equal(prepared.data.first_mes, 'Charx first.');
  assert.deepEqual(prepared.data.alternate_greetings, card.data.alternate_greetings);
  assert.deepEqual(prepared.data.extensions.risuai, { additionalAssets: [] });
  assert.ok(warnings.some((w) => w.includes('alternate_greetings')));
});

test('introduction chooser and alternate warning translations exist in four languages', async () => {
  const { readFileSync } = await import('node:fs');
  const dict = JSON.parse(
    readFileSync(new URL('../src/i18n/dict/stOpening.json', import.meta.url), 'utf8'),
  );
  for (const key of [
    'alternate_greetings の{0}番目を導入文として取り込みました。',
    '取り込み前の導入文プレビュー',
    '取り込む導入文を選ぶ',
    'first_mes（最初の導入文）',
    '代替導入 {0}（alternate_greetings）',
    'この導入文で取り込む',
    '取り込み中…',
    '選んだ導入文を段落ごとに分けて台本にします。元の first_mes と alternate_greetings は変更せず、JSON書き出しもそのままです。キャンセルすると何も保存しません。',
  ]) {
    assert.ok(Array.isArray(dict[key]) && dict[key].length === 4, key);
    assert.equal(dict[key].every((s) => typeof s === 'string' && s.length > 0), true, key);
  }
});
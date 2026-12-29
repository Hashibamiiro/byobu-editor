import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ST_CARD_LIMITS,
  buildStCardJson,
  parseStCard,
} from '../src/core/stCards.ts';
import { validTranslation } from '../src/core/translation.ts';
import { translateLocal } from '../src/core/plamo.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => readFileSync(resolve(ROOT, rel), 'utf8');

const jsonFile = (value, name = 'card.json') =>
  new File([JSON.stringify(value)], name, { type: 'application/json' });

test('P1: buildStCardJson strips internal byobuTerms from native/charx works while preserving foreign extensions', () => {
  const nativeCard = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Vale',
      description: 'Watcher of the moon.',
      extensions: {
        byobu: {
          cast: { narrator: { name: '地の文', slot: 0, voice: '' } },
          initialCast: [],
          lines: [{ lineId: 'line_1', speaker: 'narrator', text: 'Rain.' }],
        },
        byobuTerms: {
          ja: [{ source: 'Moon', target: '月影', reading: '非公開の読みメモ' }],
        },
        byobuLore: { hidden: true },
        customExt: { keep: 'ok' },
      },
    },
  };

  const exported = buildStCardJson(nativeCard);
  assert.equal(Object.hasOwn(exported.data.extensions, 'byobuTerms'), false);
  assert.equal(Object.hasOwn(exported.data.extensions, 'byobu'), false);
  assert.equal(Object.hasOwn(exported.data.extensions, 'byobuLore'), false);
  assert.deepEqual(exported.data.extensions.customExt, { keep: 'ok' });
});

test('P2: validTranslation rejects dropped non-empty dialogue lines and leaked control tags', () => {
  const source = 'The Moon rises.\nUSER: Look!\nCHAR: Where?';

  // Dropped dialogue lines converted to blank lines despite matching newline count
  assert.equal(validTranslation(source, '月が昇る。\n\n'), false);
  assert.equal(validTranslation(source, '月が昇る。\nUSER: 見て！\n   '), false);

  // Valid line-preserving translation (including CRLF and blank lines / token-only lines)
  assert.equal(validTranslation(source, '月が昇る。\nUSER: 見て！\nCHAR: どこ？'), true);
  assert.equal(
    validTranslation('The Moon rises.\r\n\r\n{{user}}\r\nUSER: Look!', '月が昇る。\r\n\r\n{{user}}\r\nUSER: 見て！'),
    true,
  );

  // Leaked LLM / PLaMo control tags not present in source
  assert.equal(validTranslation('Hello.', 'こんにちは。<|plamo:op|>'), false);
  assert.equal(validTranslation('Hello.', 'こんにちは。<|im_end|>'), false);
  assert.equal(validTranslation('Hello.', '<|endoftext|>'), false);
});

test('P2: translateLocal rejects finish_reason=stop responses with omitted lines or control tags and preserves source', async () => {
  const opts = {
    url: 'http://127.0.0.1:8093/v1/chat/completions',
    form: 'plain',
    glossary: [],
    signal: new AbortController().signal,
  };

  const loreEntry = 'The Moon rises.\n\nUSER: Look!\nCHAR: Where?';
  const request = async (_url, init) => {
    const body = JSON.parse(init.body);
    const content = body.messages.at(-1).content;
    if (content === 'The Moon rises.') {
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '月が昇る。' } }] });
    }
    if (content === 'USER: Look!\nCHAR: Where?') {
      // Simulates dialogue omission on finish_reason: "stop"
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'USER: 見て！\n' } }] });
    }
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '訳文<|plamo:op|>' } }],
    });
  };

  const loreRes = await translateLocal([loreEntry], { ...opts, lore: true }, request);
  assert.deepEqual(loreRes.failed, [0]);
  assert.equal(loreRes.texts[0], loreEntry);

  const lineRes = await translateLocal(['Moonlight.'], opts, request);
  assert.deepEqual(lineRes.failed, [0]);
  assert.equal(lineRes.texts[0], 'Moonlight.');
});

test('P3: parseStCard uses accurate warning label for alternate_greetings and clean size-limit message', async () => {
  const vale = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'Vale',
      description: 'Minimal test card.',
      first_mes: 'Rain.\n\nThe Moon rises.',
      alternate_greetings: ['Snow.\n\nThe Moon sets.'],
      character_book: {
        entries: [
          {
            keys: ['Moon'],
            comment: 'Sky',
            content: 'The Moon rises.\n\nUSER: Look!\nCHAR: Where?',
          },
        ],
      },
    },
  };

  const parsedAlt = await parseStCard(jsonFile(vale, 'vale.json'), {
    openingMode: 'scenario',
    introductionIndex: 1,
  });
  assert.equal(parsedAlt.selectedIntroduction, 1);
  assert.ok(parsedAlt.warnings.some((w) => w.includes('導入文 を段落ごとに2行へ分割して取り込みました。')));
  assert.equal(
    parsedAlt.warnings.some((w) => w.includes('first_mes を段落ごとに')),
    false,
  );
  const reExported = buildStCardJson(parsedAlt.card);
  assert.equal(reExported.data.first_mes, 'Rain.\n\nThe Moon rises.');

  const fakeOversized = {
    name: 'huge.json',
    size: ST_CARD_LIMITS.fileBytes + 1,
    arrayBuffer: async () => new ArrayBuffer(0),
  };
  await assert.rejects(
    () => parseStCard(fakeOversized),
    (err) => err instanceof Error && err.message.startsWith('カードファイルが大きすぎます'),
  );
});

test('P2/P3 source contracts: PlamoPanel abort/guard, charx MIME parity, store stale length check, floatingStack observer, ByobuEmpty onChange', () => {
  const plamoPanel = readSrc('src/components/LeftPane/PlamoPanel.tsx');
  assert.match(plamoPanel, /const prev=ctrl\.current;ctrl\.current=null;prev\?\.abort\(\)/);
  assert.match(plamoPanel, /finally\{if\(ctrl\.current===c\)ctrl\.current=null\}/);

  const loreTranslate = readSrc('src/components/LeftPane/LoreTranslate.tsx');
  assert.match(loreTranslate, /<PlamoPanel[\s\S]*?key=\{signature\}/);

  const charxParser = readSrc('src/core/charxParser.ts');
  assert.match(charxParser, /function isStCardFile\(/);
  assert.match(charxParser, /export async function parseAndStoreCharx[\s\S]*?if \(isStCardFile\(file\)\)/);

  const store = readSrc('src/store/useViewerStore.ts');
  assert.match(store, /activeLines\.length !== input\.source\.length\s*\|\|\s*activeLines\.some\(/);

  const floatingStack = readSrc('src/components/floatingStack.ts');
  assert.match(floatingStack, /attributes:\s*true/);
  assert.match(floatingStack, /attributeFilter:\s*\[[^\]]*'open'/);
  assert.match(floatingStack, /querySelectorAll\(BLOCKING_MODAL_SELECTOR\)\)\.some\(isVisible\)/);

  const byobuEmpty = readSrc('src/components/ByobuEmpty.tsx');
  assert.match(byobuEmpty, /onChange=\{\(e\) => \{\s*const files = e\.target\.files \? Array\.from\(e\.target\.files\) : \[\];\s*e\.target\.value = '';\s*if \(files\.length > 0 && !locked\) void handleFiles\(files\);/);
});

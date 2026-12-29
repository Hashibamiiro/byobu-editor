import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  ST_HISTORY_LIMITS,
  StHistoryError,
  buildStChatSessionPlan,
  confirmStLoreImport,
  createStLoreImportPlan,
  lorebookSignature,
  parseStChatJsonl,
  parseStWorldInfoJson,
  uniqueSessionTitle,
} from '../src/core/stHistory.ts';
import {
  extractWorkLorebook,
  selectActiveLorebookEntries,
  serializeWorkLorebookEntries,
} from '../src/core/lorebook.ts';
import { buildDictionary, translateString, t } from '../src/i18n/runtime.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

function expectStError(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof StHistoryError, `expected StHistoryError, got ${error}`);
    assert.equal(error.code, code);
    return true;
  });
}

test('stHistory: parses SillyTavern World Info map, maps fields, and ignores script/extension data', () => {
  const source = JSON.stringify({
    name: 'Crystal Archive',
    entries: {
      0: {
        uid: 0,
        key: ['dragon', 'wing'],
        keysecondary: ['fire'],
        comment: 'Dragons',
        content: 'Dragons breathe fire. {{char}} <script>alert(1)</script>',
        constant: false,
        disable: false,
        caseSensitive: true,
        position: 0,
        order: 100,
        depth: 4,
        extensions: { script: 'alert("not executed")', regex: '/x/g' },
      },
      1: {
        uid: 1,
        key: 'sword, blade',
        comment: 'Comment Name',
        name: 'Blade',
        content: 'A reliable blade.',
        constant: true,
        disable: true,
        position: 1,
        displayIndex: 7,
      },
      2: {
        uid: 2,
        key: ['deep'],
        content: 'At depth lore.',
        position: 4,
        depth: 99,
      },
      3: {
        uid: 3,
        key: ['empty'],
        content: '   ',
      },
      4: 'not-an-entry',
      5: {
        uid: 'abc',
        key: ['secret'],
        content: 'Secret note.',
        position: 2,
        case_sensitive: true,
        order: 5,
      },
    },
    scripts: [{ command: '/run-evil' }],
    originalData: { nested: { script: 'ignored' } },
    __proto__: { polluted: true },
  });

  const parsed = parseStWorldInfoJson(source, { fileName: 'crystal.json' });
  assert.equal(parsed.format, 'sillytavern-world-info');
  assert.equal(parsed.worldName, 'Crystal Archive');
  assert.equal(parsed.total, 6);
  assert.equal(parsed.entries.length, 4);
  assert.equal(parsed.skipped, 2);
  assert.equal(parsed.entries[0].id, 'st_0');
  assert.equal(parsed.entries[0].name, 'Dragons');
  assert.deepEqual(parsed.entries[0].keys, ['dragon', 'wing']);
  assert.deepEqual(parsed.entries[0].secondaryKeys, ['fire']);
  assert.equal(parsed.entries[0].content, 'Dragons breathe fire. {{char}} <script>alert(1)</script>');
  assert.equal(parsed.entries[0].enabled, true);
  assert.equal(parsed.entries[0].constant, false);
  assert.equal(parsed.entries[0].caseSensitive, true);
  assert.equal(parsed.entries[0].position, 'before_char');
  assert.equal(parsed.entries[0].order, 100);
  assert.equal(parsed.entries[0].depth, 4);

  assert.equal(parsed.entries[1].id, 'st_1');
  assert.equal(parsed.entries[1].name, 'Blade');
  assert.deepEqual(parsed.entries[1].keys, ['sword', 'blade']);
  assert.equal(parsed.entries[1].enabled, false);
  assert.equal(parsed.entries[1].constant, true);
  assert.equal(parsed.entries[1].position, 'after_char');
  assert.equal(parsed.entries[1].order, 7);

  assert.equal(parsed.entries[2].position, 'at_depth');
  assert.equal(parsed.entries[2].depth, 20);
  assert.equal(parsed.entries[3].id, 'st_abc');
  assert.equal(parsed.entries[3].caseSensitive, true);
  assert.equal(parsed.entries[3].position, 'before_history');
  assert.equal(parsed.entries[3].order, 5);

  assert.deepEqual(
    parsed.warnings.map((warning) => [warning.code, warning.index, warning.reason]),
    [
      ['worldEntrySkipped', 4, 'emptyContent'],
      ['worldEntrySkipped', 5, 'invalid'],
    ],
  );

  const serialized = JSON.stringify(parsed.entries);
  assert.ok(!serialized.includes('not executed'));
  assert.ok(!serialized.includes('ignored'));
  assert.ok(!serialized.includes('/run-evil'));
  assert.equal({}.polluted, undefined);
  assert.ok(parsed.entries.every((entry) => !Object.prototype.hasOwnProperty.call(entry, '__proto__')));
});

test('stHistory: World Info parser supports array forms, dedupes IDs, and rejects unsupported/oversized files', () => {
  const direct = parseStWorldInfoJson(
    JSON.stringify([
      { uid: 0, key: ['one'], content: 'First' },
      { uid: 0, key: ['two'], content: 'Second' },
    ]),
    { fileName: 'list.json' },
  );
  assert.equal(direct.worldName, 'list');
  assert.deepEqual(direct.entries.map((entry) => entry.id), ['st_0', 'st_0_2']);

  const wrapped = parseStWorldInfoJson(
    JSON.stringify({ entries: [{ uid: 7, key: ['a'], content: 'B' }] }),
    { fileName: 'wrapped.json' },
  );
  assert.equal(wrapped.entries.length, 1);
  assert.equal(wrapped.entries[0].id, 'st_7');

  const viaData = parseStWorldInfoJson(JSON.stringify({ data: [{ content: 'C' }] }));
  assert.equal(viaData.entries.length, 1);
  assert.equal(viaData.entries[0].name, 'ST Lore 1');

  expectStError(() => parseStWorldInfoJson(''), 'emptyFile');
  expectStError(() => parseStWorldInfoJson('  \n '), 'emptyFile');
  expectStError(() => parseStWorldInfoJson('{broken'), 'invalidJson');
  expectStError(() => parseStWorldInfoJson('{"hello":1}'), 'notWorldInfo');
  expectStError(() => parseStWorldInfoJson('{"entries":{}}'), 'noEntries');
  expectStError(() => parseStWorldInfoJson('{"entries":[{"content":""},42]}'), 'noEntries');

  const tooMany = { entries: Array.from({ length: ST_HISTORY_LIMITS.worldEntries + 1 }, (_, i) => ({ content: `L${i}` })) };
  expectStError(() => parseStWorldInfoJson(JSON.stringify(tooMany)), 'tooManyEntries');

  const huge = 'x'.repeat(ST_HISTORY_LIMITS.worldInfoBytes + 8);
  expectStError(() => parseStWorldInfoJson(huge), 'tooLarge');

  const polluted = parseStWorldInfoJson(
    '{"entries":{"0":{"uid":0,"content":"Safe","__proto__":{"x":1}},"__proto__":{"content":"Evil"},"constructor":{"content":"Evil2"}},"__proto__":{"polluted":true}}',
  );
  assert.equal({}.polluted, undefined);
  assert.equal(polluted.entries.length, 1);
  assert.equal(polluted.entries[0].content, 'Safe');
});

test('stHistory: lore merge preserves existing entries on append and requires explicit consent on replace', () => {
  const existing = [
    {
      id: 'lore_1',
      name: 'Existing One',
      keys: ['alpha'],
      secondaryKeys: [],
      content: 'Keep me',
      enabled: true,
      constant: false,
      caseSensitive: false,
      position: 'before_history',
      depth: 2,
      order: 10,
    },
    {
      id: 'st_0',
      name: 'Existing ST',
      keys: ['beta'],
      secondaryKeys: ['gamma'],
      content: 'Keep me too',
      enabled: false,
      constant: true,
      caseSensitive: true,
      position: 'at_depth',
      depth: 3,
      order: 20,
    },
  ];
  const imported = [
    {
      id: 'st_0',
      name: 'Imported Collision',
      keys: ['delta'],
      secondaryKeys: [],
      content: 'Imported one',
      enabled: true,
      constant: false,
      caseSensitive: false,
      position: 'before_char',
      depth: 2,
      order: 30,
    },
    {
      id: 'st_5',
      name: 'Imported Fresh',
      keys: ['epsilon'],
      secondaryKeys: [],
      content: 'Imported two',
      enabled: true,
      constant: false,
      caseSensitive: false,
      position: 'after_char',
      depth: 2,
      order: 40,
    },
  ];
  const existingSnapshot = structuredClone(existing);
  const importedSnapshot = structuredClone(imported);

  const appendPlan = createStLoreImportPlan(existing, imported, 'append');
  assert.equal(appendPlan.mode, 'append');
  assert.equal(appendPlan.needsReplaceConsent, false);
  assert.equal(appendPlan.existingCount, 2);
  assert.equal(appendPlan.importedCount, 2);
  assert.equal(appendPlan.resultCount, 4);
  assert.equal(appendPlan.removedCount, 0);
  assert.deepEqual(appendPlan.entries.slice(0, 2), existingSnapshot);
  assert.deepEqual(appendPlan.entries.slice(2).map((entry) => entry.id), ['st_0_2', 'st_5']);
  assert.deepEqual(appendPlan.appendedEntries.map((entry) => entry.id), ['st_0_2', 'st_5']);
  assert.deepEqual(existing, existingSnapshot);
  assert.deepEqual(imported, importedSnapshot);

  const appendConfirmed = confirmStLoreImport(appendPlan, {
    existing,
    imported,
    allowReplace: false,
  });
  assert.equal(appendConfirmed.mode, 'append');
  assert.deepEqual(appendConfirmed.appendedEntries.map((entry) => entry.id), ['st_0_2', 'st_5']);
  appendConfirmed.appendedEntries[0].keys.push('mutated');
  assert.deepEqual(appendPlan.appendedEntries[0].keys, ['delta']);

  const replacePlan = createStLoreImportPlan(existing, imported, 'replace');
  assert.equal(replacePlan.mode, 'replace');
  assert.equal(replacePlan.needsReplaceConsent, true);
  assert.equal(replacePlan.existingCount, 2);
  assert.equal(replacePlan.removedCount, 2);
  assert.equal(replacePlan.resultCount, 2);
  assert.deepEqual(replacePlan.entries.map((entry) => entry.name), ['Imported Collision', 'Imported Fresh']);
  assert.notEqual(replacePlan.existingSignature, lorebookSignature(imported));

  expectStError(
    () => confirmStLoreImport(replacePlan, { existing, imported, allowReplace: false }),
    'replaceConsentRequired',
  );
  expectStError(
    () => confirmStLoreImport(replacePlan, { existing, imported }),
    'replaceConsentRequired',
  );
  const replaced = confirmStLoreImport(replacePlan, { existing, imported, allowReplace: true });
  assert.equal(replaced.mode, 'replace');
  assert.deepEqual(replaced.entries.map((entry) => entry.name), ['Imported Collision', 'Imported Fresh']);

  const staleExisting = [...existing, { ...existing[0], id: 'lore_2', name: 'Added elsewhere' }];
  expectStError(
    () => confirmStLoreImport(replacePlan, { existing: staleExisting, imported, allowReplace: true }),
    'stalePreview',
  );
  const staleEdit = structuredClone(existing);
  staleEdit[0].content = 'Changed elsewhere';
  expectStError(
    () => confirmStLoreImport(appendPlan, { existing: staleEdit, imported, allowReplace: false }),
    'stalePreview',
  );
  const staleImported = structuredClone(imported);
  staleImported[0].content = 'Changed import';
  expectStError(
    () => confirmStLoreImport(appendPlan, { existing, imported: staleImported, allowReplace: false }),
    'stalePreview',
  );
});

test('stHistory: imported World Info entries integrate with Byobu work lorebook extraction and selection', () => {
  const parsed = parseStWorldInfoJson(
    JSON.stringify({
      entries: {
        0: { uid: 0, key: ['dragon'], content: 'Dragons hoard crystals.', constant: false },
        1: { uid: 1, key: [], content: 'Always on lore.', constant: true },
      },
    }),
  );
  const plan = createStLoreImportPlan([], parsed.entries, 'append');
  const card = {
    data: {
      name: 'Work',
      extensions: {
        byobuLore: serializeWorkLorebookEntries(plan.entries),
      },
    },
  };
  const roundTrip = extractWorkLorebook(card);
  assert.equal(roundTrip.length, 2);
  assert.equal(roundTrip[0].name, 'ST Lore 1');
  assert.equal(roundTrip[0].content, 'Dragons hoard crystals.');
  assert.deepEqual(roundTrip[1].keys, []);
  assert.equal(roundTrip[1].constant, true);
  const active = selectActiveLorebookEntries({
    entries: roundTrip,
    recentTexts: ['the dragon appears'],
    tokenBudget: 2048,
  });
  assert.deepEqual(active.map((entry) => entry.content).sort(), [
    'Always on lore.',
    'Dragons hoard crystals.',
  ]);
});

test('stHistory: parses SillyTavern chat JSONL with metadata, swipes, skipped lines, and plain-text preservation', () => {
  const lines = [
    JSON.stringify({
      user_name: 'Alice',
      character_name: 'Mira',
      create_date: '2026-12-22T00:00:00Z',
      chat_metadata: { script: 'alert(1)' },
      extensions: { command: '/run' },
    }),
    JSON.stringify({
      name: 'Alice',
      is_user: true,
      is_system: false,
      send_date: '2026-12-22T00:00:01Z',
      mes: 'Hello <script>alert(1)</script>',
      swipes: ['Hello <script>alert(1)</script>', 'Alt greeting'],
      swipe_id: 0,
      extra: { command: '/run-evil', eval: '1+1' },
    }),
    JSON.stringify({
      name: 'Mira',
      is_user: false,
      is_system: false,
      send_date: 1766361602000,
      mes: 'Hi there',
      swipes: ['first draft', 'Hi there'],
      swipe_id: 1,
    }),
    JSON.stringify({ is_system: true, mes: 'secret system prompt' }),
    JSON.stringify({ is_user: true, mes: '   ' }),
    'not-json-at-all',
    JSON.stringify({ role: 'assistant', message: 'Final reply', send_date: 'not a date' }),
    JSON.stringify({ role: 'system', mes: 'system by role' }),
  ].join('\n');

  const parsed = parseStChatJsonl(lines, { fileName: 'Mira.jsonl' });
  assert.equal(parsed.format, 'sillytavern-chat-jsonl');
  assert.equal(parsed.headerFound, true);
  assert.equal(parsed.characterName, 'Mira');
  assert.equal(parsed.userName, 'Alice');
  assert.equal(parsed.suggestedTitle, 'Mira');
  assert.equal(parsed.messages.length, 3);
  assert.equal(parsed.skipped, 4);
  assert.deepEqual(parsed.messages.map((message) => [message.role, message.data]), [
    ['user', 'Hello <script>alert(1)</script>'],
    ['char', 'Hi there'],
    ['char', 'Final reply'],
  ]);
  assert.equal(parsed.messages[0].time, Date.parse('2026-12-22T00:00:01Z'));
  assert.equal(parsed.messages[0].activeSwipe, 0);
  assert.deepEqual(parsed.messages[0].swipes, ['Hello <script>alert(1)</script>', 'Alt greeting']);
  assert.equal(parsed.messages[1].time, 1766361602000);
  assert.equal(parsed.messages[1].activeSwipe, 1);
  assert.equal(parsed.messages[2].time, undefined);

  assert.deepEqual(
    parsed.warnings.map((warning) => [warning.code, warning.line]),
    [
      ['systemMessageSkipped', 4],
      ['emptyMessageSkipped', 5],
      ['jsonlLineSkipped', 6],
      ['systemMessageSkipped', 8],
    ],
  );
  const serializedMessages = JSON.stringify(parsed.messages);
  assert.ok(!serializedMessages.includes('/run-evil'));
  assert.ok(!serializedMessages.includes('secret system prompt'));
  assert.ok(serializedMessages.includes('first draft'));
  assert.ok(!JSON.stringify(parsed).includes('/run'));

  const noHeader = parseStChatJsonl(
    [JSON.stringify({ is_user: true, mes: 'One' }), JSON.stringify({ is_user: false, mes: 'Two' })].join('\n'),
    { fileName: 'my-chat.jsonl' },
  );
  assert.equal(noHeader.headerFound, false);
  assert.equal(noHeader.suggestedTitle, 'my-chat');
  assert.equal(noHeader.messages.length, 2);

  const onlyHeader = JSON.stringify({ user_name: 'A', character_name: 'B' });
  expectStError(() => parseStChatJsonl(onlyHeader), 'noMessages');
  expectStError(() => parseStChatJsonl('bad\nworse'), 'noMessages');
  expectStError(() => parseStChatJsonl(''), 'emptyFile');
  expectStError(() => parseStChatJsonl('x'.repeat(ST_HISTORY_LIMITS.chatJsonlBytes + 8)), 'tooLarge');

  const tooMany = Array.from(
    { length: ST_HISTORY_LIMITS.chatMessages + 1 },
    () => JSON.stringify({ is_user: true, mes: 'm' }),
  ).join('\n');
  expectStError(() => parseStChatJsonl(tooMany), 'tooManyMessages');

  const longMessage = JSON.stringify({ is_user: true, mes: 'a'.repeat(ST_HISTORY_LIMITS.chatMessageChars + 10) });
  const truncated = parseStChatJsonl(longMessage);
  assert.equal(truncated.messages[0].data.length, ST_HISTORY_LIMITS.chatMessageChars);
  assert.deepEqual(truncated.warnings, [{ code: 'messageTruncated', line: 1 }]);
});

test('stHistory: creates a separate new chat session with unique title and cloned messages', () => {
  const parsed = parseStChatJsonl(
    [
      JSON.stringify({ user_name: 'A', character_name: 'Mira' }),
      JSON.stringify({ is_user: true, mes: 'Hi', time: 100 }),
      JSON.stringify({
        is_user: false,
        mes: 'Hello',
        send_date: '2026-12-22T00:00:00Z',
        swipes: ['Old draft', 'Hello'],
        swipe_id: 1,
      }),
    ].join('\n'),
  );
  const existingTitles = ['SillyTavern履歴：Mira', 'SillyTavern履歴：Mira (2)'];
  const plan = buildStChatSessionPlan({
    workId: 'work-1',
    title: 'SillyTavern履歴：Mira',
    messages: parsed.messages,
    existingTitles,
    now: 1_700_000_000_000,
    sessionId: 'st_session_test',
  });

  assert.equal(plan.title, 'SillyTavern履歴：Mira (3)');
  assert.equal(plan.session.id, 'st_session_test');
  assert.equal(plan.session.cartridgeId, 'work-1');
  assert.equal(plan.session.kind, 'chat');
  assert.equal(plan.session.title, plan.title);
  assert.equal(plan.session.fmIndex, 0);
  assert.equal(plan.session.updatedAt, 1_700_000_000_000);
  assert.deepEqual(plan.session.scriptstate, {});
  assert.equal(plan.messageCount, 2);
  assert.equal(plan.userCount, 1);
  assert.equal(plan.charCount, 1);
  assert.equal(plan.session.messages[0].id, 'st_session_test_m1');
  assert.equal(plan.session.messages[1].id, 'st_session_test_m2');
  assert.equal(plan.session.messages[0].role, 'user');
  assert.equal(plan.session.messages[1].role, 'char');
  assert.deepEqual(plan.session.messages[1].swipes, ['Old draft', 'Hello']);
  assert.equal(plan.session.messages[1].activeSwipe, 1);
  assert.equal(plan.session.messages[1].time, Date.parse('2026-12-22T00:00:00Z'));
  assert.deepEqual(existingTitles, ['SillyTavern履歴：Mira', 'SillyTavern履歴：Mira (2)']);

  plan.session.messages[1].swipes.push('mutated');
  assert.deepEqual(parsed.messages[1].swipes, ['Old draft', 'Hello']);
  assert.equal(plan.session.messages[1].swipes.length, 3);

  assert.equal(uniqueSessionTitle('Same', ['Same', 'Same (2)']), 'Same (3)');
  assert.equal(uniqueSessionTitle('   '), 'SillyTavern');
  expectStError(
    () => buildStChatSessionPlan({ workId: '', title: 'x', messages: parsed.messages }),
    'workMissing',
  );
  expectStError(
    () => buildStChatSessionPlan({ workId: 'work-1', title: 'x', messages: [] }),
    'noMessages',
  );
});

test('stHistory: component is a standalone default export with inline previews/consent and no unsafe execution paths', () => {
  const component = read('src/components/StHistory.tsx');
  const core = read('src/core/stHistory.ts');

  assert.match(component, /export default function StHistory\(\)/);
  assert.doesNotMatch(component, /export default function StHistory\([^)]+\)/);
  assert.match(component, /data-st-history/);
  assert.match(component, /data-st-world-input/);
  assert.match(component, /data-st-chat-input/);
  assert.match(component, /data-st-lore-preview/);
  assert.match(component, /data-st-chat-preview/);
  assert.match(component, /data-st-lore-consent/);
  assert.match(component, /data-st-lore-confirm/);
  assert.match(component, /data-st-chat-confirm/);
  assert.match(component, /accept="\.json,application\/json,text\/json"/);
  assert.match(component, /accept="\.jsonl,\.json,application\/x-ndjson,text\/plain"/);

  assert.match(component, /confirmStLoreImport\(/);
  assert.match(component, /allowReplace: lorePlan\.mode === 'replace' && replaceConsent/);
  assert.match(component, /saveWorkLorebook\(\{ appendItems: confirmed\.appendedEntries \}/);
  assert.match(component, /extractWorkLorebook\(/);
  assert.match(component, /db\.sessions\.put\(plan\.session\)/);
  assert.match(component, /db\.transaction\('rw', \[db\.cartridges, db\.sessions\]/);
  assert.match(component, /useViewerStore\.setState\(\{ sessions: nextSessions, chatMode: true \}\)/);
  assert.match(component, /selectSession\(plan\.session\.id\)/);
  assert.match(component, /useLanguage\(\)/);
  assert.doesNotMatch(component, /db\.sessions\.delete|db\.sessions\.clear|db\.sessions\.bulkPut/);
  assert.doesNotMatch(component, /db\.sessions\.put\((?!plan\.session)/);
  assert.doesNotMatch(component, /window\.confirm|dangerouslySetInnerHTML/);

  const forbidden = /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|\bimport\s*\(|\bdocument\.cookie\b/;
  assert.doesNotMatch(component, forbidden);
  assert.doesNotMatch(core, forbidden);
  assert.doesNotMatch(core, /\bdb\b|\buseViewerStore\b|\blocalStorage\b/);
  assert.doesNotMatch(component, /\blocalStorage\b|\bwindow\.fetch\b/);
});

test('stHistory: five-locale dictionary covers every UI key and error/warning key', () => {
  const component = read('src/components/StHistory.tsx');
  const dictDir = path.join(ROOT, 'src/i18n/dict');
  const modules = {};
  for (const name of fs.readdirSync(dictDir).filter((file) => file.endsWith('.json'))) {
    modules[name] = JSON.parse(read(`src/i18n/dict/${name}`));
  }
  const rawDict = modules['stHistory.json'];
  assert.ok(rawDict, 'stHistory.json is loaded by the i18n glob');
  const dict = buildDictionary(modules);

  for (const [key, tuple] of Object.entries(rawDict)) {
    assert.ok(Array.isArray(tuple), `tuple for ${key}`);
    assert.equal(tuple.length, 4, `four locales for ${key}`);
    for (const value of tuple) {
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `non-empty translation for ${key}`);
    }
  }

  const keys = new Set();
  for (const match of component.matchAll(/\bt\(\s*'([^']*)'/g)) keys.add(match[1]);
  const errorBlock = component.slice(
    component.indexOf('const ERROR_KEYS'),
    component.indexOf('const panelStyle'),
  );
  for (const match of errorBlock.matchAll(/:\s*'([^']*)'/g)) keys.add(match[1]);
  assert.ok(keys.size >= 60, `expected full UI key coverage, found ${keys.size}`);

  for (const key of keys) {
    assert.ok(Object.prototype.hasOwnProperty.call(rawDict, key), `missing stHistory dictionary key: ${key}`);
    assert.ok(dict.has(key), `missing dictionary key: ${key}`);
    for (const language of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      const translated = translateString(key, language, dict);
      assert.ok(translated && translated !== key, `${language} translation missing for ${key}`);
      assert.notEqual(translated, key);
    }
    assert.equal(t(key, undefined, 'ja', dict), key);
  }

  const usedErrorKeys = new Set(
    Object.values(
      Object.fromEntries(
        [...errorBlock.matchAll(/([A-Za-z]+):\s*'([^']*)'/g)].map((match) => [match[1], match[2]]),
      ),
    ),
  );
  for (const errorKey of usedErrorKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(rawDict, errorKey), `missing stHistory error key: ${errorKey}`);
    assert.ok(dict.has(errorKey), `missing error translation: ${errorKey}`);
  }

  const warningKeys = [
    'World Info の {0} 件目は内容が空のためスキップしました。',
    'World Info の {0} 件目は形式が不正なためスキップしました。',
    'World Info の {0} 件目は長すぎるため一部を切り詰めました。',
    'JSONL の {0} 行目は解釈できないためスキップしました。',
    'JSONL の {0} 行目はシステムメッセージのためスキップしました。',
    'JSONL の {0} 行目は空のメッセージのためスキップしました。',
    'JSONL の {0} 行目は長すぎるため一部を切り詰めました。',
  ];
  for (const key of warningKeys) {
    assert.ok(dict.has(key), `missing warning translation: ${key}`);
    for (const language of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      assert.ok(translateString(key, language, dict));
    }
  }
});

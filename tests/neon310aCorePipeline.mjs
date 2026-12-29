import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPersonaPromptBlock,
  clearPersonaState,
  defaultPersonaState,
  loadPersonaState,
  resolveUserIdentity,
  savePersonaState,
} from '../src/core/persona.ts';
import {
  applyRegexRules,
  clearGlobalRegexRules,
  extractWorkRegexRules,
  loadGlobalRegexRules,
  saveGlobalRegexRules,
  validateRegexPattern,
} from '../src/core/regexEngine.ts';
import {
  clearGlobalLorebook,
  extractWorkLorebook,
  loadGlobalLorebook,
  saveGlobalLorebook,
  selectActiveLorebookEntries,
  serializeWorkLorebookEntries,
} from '../src/core/lorebook.ts';
import {
  buildPromptPipeline,
  expandPromptMacros,
} from '../src/core/promptPipeline.ts';
import { defaultLlmConfig } from '../src/core/llmConfig.ts';

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const sampleScript = {
  cast: {
    narrator: { name: '地の文', slot: 0, voice: '' },
    rubi: { name: 'ロッビア', slot: 1, voice: 'v1', expressions: { normal: 'r.png', happy: 'rh.png' } },
    sapph: { name: 'セリュレアン', slot: 2, voice: 'v2', expressions: { normal: 's.png' } },
  },
  lines: [{ speaker: 'rubi', text: 'おはよう' }],
};

test('Persona: save/load/clear roundtrip and cast-actor roleplay anti-impersonation prompt', () => {
  const st = makeMemoryStorage();
  const initial = loadPersonaState(st);
  assert.equal(initial.personas[0].name, 'You');

  savePersonaState({
    activePersonaId: 'p2',
    personas: [
      ...initial.personas,
      { id: 'p2', name: '旅人', description: '古時計を集める旅人', note: '丁寧語' },
    ],
  }, st);
  const loaded = loadPersonaState(st);
  assert.equal(loaded.activePersonaId, 'p2');
  assert.equal(loaded.personas.length, 2);

  const normalId = resolveUserIdentity(loaded, sampleScript, null);
  assert.equal(normalId.userName, '旅人');
  assert.equal(normalId.isCastRoleplay, false);
  assert.match(buildPersonaPromptBlock(normalId), /名前: 旅人/);

  // Experimental cast-actor roleplay mode
  const castId = resolveUserIdentity(loaded, sampleScript, 'rubi');
  assert.equal(castId.userName, 'ロッビア');
  assert.equal(castId.isCastRoleplay, true);
  const block = buildPersonaPromptBlock(castId);
  assert.match(block, /登場人物「ロッビア」として会話に参加/);
  assert.match(block, /代わりに描写せず/);

  clearPersonaState(st);
  assert.equal(loadPersonaState(st).activePersonaId, defaultPersonaState().activePersonaId);
});

test('RegexEngine: non-destructive scoped transforms, RisuAI customScripts extraction, and invalid pattern safety', () => {
  const st = makeMemoryStorage();
  const rules = [
    { id: 'r1', name: '思考タグ除去', enabled: true, pattern: '<think>[\\s\\S]*?</think>', replacement: '', flags: 'gi', scopes: ['display', 'tts', 'import'], order: 10 },
    { id: 'r2', name: 'TTS記号除去', enabled: true, pattern: '……', replacement: '、', flags: 'g', scopes: ['tts'], order: 20 },
    { id: 'r3', name: '無効ルール', enabled: false, pattern: 'テスト', replacement: 'NG', flags: 'g', scopes: ['display'], order: 30 },
    { id: 'r4', name: '壊れた正規表現', enabled: true, pattern: '[unclosed', replacement: '', flags: 'g', scopes: ['display'], order: 40 },
  ];
  saveGlobalRegexRules(rules, st);
  assert.equal(loadGlobalRegexRules(st).length, 4);

  const raw = '<think>内部思考</think>ロッビア「……おはよう！テスト」';
  assert.equal(applyRegexRules(raw, rules, 'display'), 'ロッビア「……おはよう！テスト」');
  assert.equal(applyRegexRules(raw, rules, 'tts'), 'ロッビア「、おはよう！テスト」');
  assert.equal(applyRegexRules(raw, rules, 'input'), raw);

  assert.equal(validateRegexPattern('foo\\d+', 'gi'), null);
  assert.ok(validateRegexPattern('[unclosed', 'g'));

  // RisuAI customScripts auto-extraction
  const risuCard = {
    data: {
      extensions: {
        risuai: {
          customScripts: [
            { comment: 'Clean OOC', in: '\\(OOC:.*?\\)', out: '', type: 'editdisplay', flag: 'g', ableFlag: true },
          ],
        },
      },
    },
  };
  const extracted = extractWorkRegexRules(risuCard);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].name, 'Clean OOC');
  assert.deepEqual(extracted[0].scopes, ['display']);

  clearGlobalRegexRules(st);
  assert.equal(loadGlobalRegexRules(st).length, 0);
});

test('Lorebook: keyword, secondaryKeys, constant, caseSensitive, token budget, and character_book roundtrip', () => {
  const st = makeMemoryStorage();
  const entries = [
    { id: 'l1', name: '常時', keys: [], secondaryKeys: [], content: '世界観の基本設定', enabled: true, constant: true, caseSensitive: false, position: 'before_char', depth: 2, order: 10 },
    { id: 'l2', name: '時計塔', keys: ['時計塔', '鐘'], secondaryKeys: ['六時'], content: '六時の鐘の秘密', enabled: true, constant: false, caseSensitive: false, position: 'before_history', depth: 2, order: 20 },
    { id: 'l3', name: '大文字区別', keys: ['SecretKey'], secondaryKeys: [], content: '大文字限定情報', enabled: true, constant: false, caseSensitive: true, position: 'at_depth', depth: 1, order: 30 },
  ];
  saveGlobalLorebook(entries, st);
  assert.equal(loadGlobalLorebook(st).length, 3);

  // Without secondaryKey '六時', l2 does not trigger
  const res1 = selectActiveLorebookEntries({ entries, recentTexts: ['時計塔を見上げた', 'secretkey'] });
  assert.deepEqual(res1.map((e) => e.id), ['l1']);

  // With both primary + secondary + exact case
  const res2 = selectActiveLorebookEntries({ entries, recentTexts: ['六時の鐘が時計塔で鳴った', 'SecretKey'] });
  assert.deepEqual(res2.map((e) => e.id), ['l1', 'l2', 'l3']);

  // CharacterCard V2/V3 character_book roundtrip
  const serialized = serializeWorkLorebookEntries(entries);
  const roundtrip = extractWorkLorebook({ data: { character_book: { entries: serialized } } });
  assert.equal(roundtrip.length, 3);
  assert.equal(roundtrip[1].secondaryKeys[0], '六時');

  clearGlobalLorebook(st);
  assert.equal(loadGlobalLorebook(st).length, 0);
});

test('PromptPipeline: expands macros, places lorebook at positions/depth, applies input regex, and trims oldest history within maxContextTokens', () => {
  assert.equal(
    expandPromptMacros('{{char}}と{{user}}（{{cast}}）', {
      charName: '六時の鐘',
      userName: '旅人',
      castNames: ['ロッビア', 'セリュレアン'],
    }),
    '六時の鐘と旅人（ロッビア、セリュレアン）',
  );

  const preset = {
    ...defaultLlmConfig().presets[0],
    systemPrompt: '舞台は{{char}}。相手は{{user}}。',
    phiPrompt: 'PHI: {{user}}に丁寧に応答して。',
    maxContextTokens: 1024,
    maxTokens: 256,
  };
  const lore = [
    { id: 'lb1', name: 'Before', keys: [], secondaryKeys: [], content: 'BEFORE_CHAR {{char}}', enabled: true, constant: true, caseSensitive: false, position: 'before_char', depth: 0, order: 1 },
    { id: 'lb2', name: 'Depth1', keys: ['合言葉'], secondaryKeys: [], content: 'AT_DEPTH_1', enabled: true, constant: false, caseSensitive: false, position: 'at_depth', depth: 1, order: 2 },
  ];
  const regexRules = [
    { id: 'rx_in', name: '入力置換', enabled: true, pattern: 'SECRET_WORD', replacement: '合言葉', flags: 'g', scopes: ['input'], order: 1 },
  ];

  // Long history to trigger trimming
  const longHistory = Array.from({ length: 30 }, (_, i) => ({
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `過去メッセージ#${i + 1}：` + 'あいうえお'.repeat(25),
  }));

  const out = buildPromptPipeline({
    preset,
    workName: '六時の鐘',
    script: sampleScript,
    stageTagGuide: true,
    history: longHistory,
    userInput: 'これがSECRET_WORDだよ（合言葉）',
    identity: { userName: '旅人', description: '旅人です', note: '', isCastRoleplay: false },
    lorebookEntries: lore,
    regexRules,
  });

  assert.equal(out.messages[0].content, 'BEFORE_CHAR 六時の鐘');
  assert.match(out.messages[1].content, /舞台は六時の鐘。相手は旅人。/);
  assert.equal(out.activeLoreCount, 2);
  assert.ok(out.trimmedHistoryCount > 0, 'oldest history turns trimmed to fit context budget');
  // at_depth=1 is inserted right before the final user message, and PHI is last
  assert.equal(out.messages[out.messages.length - 1].content, 'PHI: 旅人に丁寧に応答して。');
  assert.equal(out.messages[out.messages.length - 2].content, 'これが合言葉だよ（合言葉）');
  assert.equal(out.messages[out.messages.length - 3].content, 'AT_DEPTH_1');
});

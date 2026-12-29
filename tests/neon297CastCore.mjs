import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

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

const {
  suggestSlot,
  generateActorId,
  guessExpressionFromFileName,
  actorUsageSummary,
  canDeleteActor,
  planAddActor,
  planUpdateActor,
  planDeleteActor,
} = await import('../src/core/castManager.ts');
const { buildNewWorkCard } = await import('../src/core/newWork.ts');
const { IrodoriTtsClient } = await import('../src/core/ttsClient.ts');

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function baseScript() {
  return {
    version: 1,
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      alice: {
        name: 'アリス',
        slot: 1,
        voice: 'yantar',
        expressions: { normal: 'alice_normal.png', happy: 'alice_happy.png' },
        sprites: { normal: 'alice_normal.png', happy: 'alice_happy.png' },
      },
      bob: {
        name: 'ボブ',
        slot: 2,
        voice: 'ken',
        expressions: { normal: 'bob_normal.png' },
        sprites: { normal: 'bob_normal.png' },
      },
    },
    initialCast: ['alice', 'bob'],
    lines: [
      { lineId: 'l1', speaker: 'alice', text: 'こんにちは。' },
      { lineId: 'l2', speaker: 'narrator', text: '風が吹いた。' },
    ],
  };
}

test('suggestSlot auto-picks first free slot 1..7 and surfaces partnersBySlot when all 7 are occupied', () => {
  const s1 = suggestSlot({
    narrator: { name: '地の文', slot: 0 },
    a: { name: 'アリス', slot: 1 },
    c: { name: 'キャロル', slot: 3 },
  });
  assert.equal(s1.freeSlot, 2);
  assert.deepEqual(s1.occupiedSlots, [1, 3]);
  assert.deepEqual(s1.partnersBySlot[1], [{ id: 'a', name: 'アリス' }]);
  assert.deepEqual(s1.partnersBySlot[2], []);
  assert.deepEqual(s1.partnersBySlot[3], [{ id: 'c', name: 'キャロル' }]);

  const fullCast = {
    narrator: { name: '地の文', slot: 0 },
    p1: { name: '一', slot: 1 },
    p2: { name: '二', slot: 2 },
    p3: { name: '三', slot: 3 },
    p4: { name: '四', slot: 4 },
    p5: { name: '五', slot: 5 },
    p6: { name: '六', slot: 6 },
    p7: { name: '七', slot: 7 },
    p7b: { name: '七の交代', slot: 7 },
  };
  const sFull = suggestSlot(fullCast, ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
  assert.equal(sFull.freeSlot, null);
  assert.deepEqual(sFull.occupiedSlots, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(sFull.partnersBySlot[5].length, 1);
  assert.equal(sFull.partnersBySlot[6].length, 1);
  assert.equal(sFull.partnersBySlot[7].length, 2);
  assert.deepEqual(sFull.partnersBySlot[7], [
    { id: 'p7', name: '七' },
    { id: 'p7b', name: '七の交代' },
  ]);
});

test('generateActorId handles Japanese names, ASCII slugs, and collision suffixes', () => {
  assert.equal(generateActorId({}, 'アリス'), 'actor');
  assert.equal(generateActorId({ actor: {} }, 'アリス'), 'actor_1');
  assert.equal(generateActorId({ actor: {}, actor_1: {} }, 'ボブ'), 'actor_2');
  assert.equal(generateActorId({}, 'Robbia Von-Test!'), 'robbia_von_test');
  assert.equal(generateActorId({ robbia: {} }, 'Robbia'), 'robbia_1');
  assert.equal(generateActorId({}, 'narrator'), 'narrator_1');
});

test('guessExpressionFromFileName infers known expressions and preserves Japanese custom names', () => {
  assert.equal(guessExpressionFromFileName('robbia_standing_normal_transparent.png'), 'normal');
  assert.equal(guessExpressionFromFileName('standing_happy.png'), 'happy');
  assert.equal(guessExpressionFromFileName('武装時.png'), '武装時');
  assert.equal(guessExpressionFromFileName('robbia_standing_武装時_transparent.png', 'robbia'), '武装時');
  assert.equal(guessExpressionFromFileName('path/to/char_smile_v2.webp'), 'smile');
  assert.equal(guessExpressionFromFileName('standing_01.png'), 'normal');
});

test('planAddActor adds new actor immutably and rejects startOnStage on an occupied slot', () => {
  const script = baseScript();
  const snapshot = structuredClone(script);

  const added = planAddActor(script, {
    name: 'キャロル',
    voice: 'mio',
    slot: 3,
    startOnStage: true,
    expressions: { normal: 'carol_normal.png', smile: 'carol_smile.png' },
  });
  assert.deepEqual(script, snapshot, 'input script must not be mutated');
  assert.equal(added.actorId, 'actor');
  assert.equal(added.script.cast.actor.name, 'キャロル');
  assert.equal(added.script.cast.actor.slot, 3);
  assert.deepEqual(added.script.cast.actor.expressions, {
    normal: 'carol_normal.png',
    smile: 'carol_smile.png',
  });
  assert.ok(added.script.initialCast.includes('actor'));

  // Rejects adding startOnStage: true to an already occupied slot (slot 1 is alice)
  assert.throws(
    () =>
      planAddActor(script, {
        name: '交代役',
        slot: 1,
        startOnStage: true,
      }),
    /枠1にはすでに初期登場/,
  );

  // Allows adding replacement actor to occupied slot when startOnStage is false
  const replacement = planAddActor(script, {
    name: '交代役',
    slot: 1,
    startOnStage: false,
  });
  assert.equal(replacement.script.cast[replacement.actorId].slot, 1);
  assert.equal(replacement.script.initialCast.includes(replacement.actorId), false);
});

test('planUpdateActor updates fields, expressions, outfits, and initialCast safely', () => {
  const script = baseScript();
  const res = planUpdateActor(script, 'bob', {
    name: 'ボブ改',
    voice: 'ken2',
    slot: 0,
    startOnStage: false,
    expressions: { normal: 'bob_new.png' },
    outfits: { 制服: 'bob_uniform.png' },
  });
  assert.equal(res.script.cast.bob.name, 'ボブ改');
  assert.equal(res.script.cast.bob.slot, 0);
  assert.equal(res.script.cast.bob.voice, 'ken2');
  assert.deepEqual(res.script.cast.bob.outfits, { 制服: 'bob_uniform.png' });
  assert.equal(res.script.initialCast.includes('bob'), false);
  assert.equal(script.cast.bob.name, 'ボブ', 'input script must not be mutated');
});

test('canDeleteActor and planDeleteActor block referenced actors and allow unused ones', () => {
  const script = baseScript();

  // alice speaks in line 0 -> blocked
  const checkAlice = canDeleteActor(script, 'alice');
  assert.equal(checkAlice.ok, false);
  assert.match(checkAlice.reason, /台本の発話 1行/);
  assert.throws(() => planDeleteActor(script, 'alice'), /使用中のため削除できません/);

  // narrator -> blocked
  assert.equal(canDeleteActor(script, 'narrator').ok, false);

  // bob is unused in lines -> allowed
  const checkBob = canDeleteActor(script, 'bob');
  assert.equal(checkBob.ok, true);
  const deleted = planDeleteActor(script, 'bob');
  assert.equal('bob' in deleted.script.cast, false);
  assert.equal(deleted.script.initialCast.includes('bob'), false);

  // bob referenced in a cast cue (enter/exit/replace/reaction/looks) -> blocked
  const withCue = structuredClone(script);
  withCue.lines[1].reaction = { bob: 'happy' };
  const checkCue = canDeleteActor(withCue, 'bob');
  assert.equal(checkCue.ok, false);
  assert.match(checkCue.reason, /登退場・表情指定 1行/);
  assert.throws(() => planDeleteActor(withCue, 'bob'), /使用中のため削除できません/);

  // bob referenced only in archivedLines (lineTrash) -> blocked
  const archived = [{ id: 't1', line: { speaker: 'bob', text: '削除された台詞' } }];
  const checkArchived = canDeleteActor(script, 'bob', archived);
  assert.equal(checkArchived.ok, false);
  assert.match(checkArchived.reason, /削除した台詞 1件/);
  assert.equal(actorUsageSummary(script, 'bob', archived).inArchivedLines, 1);
  assert.throws(() => planDeleteActor(script, 'bob', archived), /使用中のため削除できません/);
});

test('buildNewWorkCard builds valid character + bg work, narration-only work, and rejects empty fields', () => {
  const withChar = buildNewWorkCard({
    title: '春の屏風',
    firstLineText: 'おはよう、いい天気だね。',
    bgAsset: 'bg_garden.png',
    character: {
      name: 'アリス',
      voice: 'yantar',
      expressions: { normal: 'alice_normal.png', happy: 'alice_happy.png' },
    },
  });
  assert.equal(withChar.card.spec, 'chara_card_v2');
  assert.equal(withChar.card.data.name, '春の屏風');
  assert.equal(withChar.actorId, 'actor');
  const byobu1 = withChar.card.data.extensions.byobu;
  assert.equal(byobu1.background, 'bg_garden.png');
  assert.deepEqual(byobu1.initialCast, ['actor']);
  assert.equal(byobu1.lines[0].speaker, 'actor');
  assert.equal(byobu1.lines[0].text, 'おはよう、いい天気だね。');
  assert.equal(byobu1.cast.actor.slot, 1);

  const narrationOnly = buildNewWorkCard({
    title: '静かな夜',
    firstLineText: '遠くで鐘が鳴った。',
    character: null,
  });
  assert.equal(narrationOnly.actorId, null);
  const byobu2 = narrationOnly.card.data.extensions.byobu;
  assert.deepEqual(byobu2.initialCast, []);
  assert.equal(byobu2.lines[0].speaker, 'narrator');
  assert.equal(byobu2.stage, undefined);

  assert.throws(() => buildNewWorkCard({ title: '   ', firstLineText: '本文' }), /タイトル/);
  assert.throws(() => buildNewWorkCard({ title: '題名', firstLineText: '  ' }), /最初の1行/);
});

test('ttsClient.listVoices parses multiple shapes, falls back on 404, and never throws offline', async () => {
  const origFetch = globalThis.fetch;
  try {
    const client = new IrodoriTtsClient();

    // 1. Empty server URL -> []
    client.configure({ endpointUrl: '' });
    assert.deepEqual(await client.listVoices(), []);

    // 2. Direct string[] with duplicates -> deduplicated & sorted
    client.configure({ endpointUrl: 'http://127.0.0.1:8092/v1/audio/speech' });
    const seenUrls = [];
    globalThis.fetch = async (url) => {
      seenUrls.push(String(url));
      return new Response(JSON.stringify(['yantar', 'akira', 'yantar', '  ']), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    assert.deepEqual(await client.listVoices(), ['akira', 'yantar']);
    assert.deepEqual(seenUrls, ['http://127.0.0.1:8092/v1/voices']);

    // 3. { voices: [{ id, name }] } shape
    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({
          voices: [{ id: 'sara' }, { name: 'ken' }, { id: 'sara', name: 'Sara' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    assert.deepEqual(await client.listVoices(), ['ken', 'sara']);

    // 4. 404 on /v1/voices falls back to /voices with { data: [...] }
    const fallbackUrls = [];
    globalThis.fetch = async (url) => {
      fallbackUrls.push(String(url));
      if (String(url).endsWith('/v1/voices')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(JSON.stringify({ data: ['mio', { id: 'ren' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    assert.deepEqual(await client.listVoices(), ['mio', 'ren']);
    assert.deepEqual(fallbackUrls, [
      'http://127.0.0.1:8092/v1/voices',
      'http://127.0.0.1:8092/voices',
    ]);

    // 5. Network / CORS rejection -> returns [] without throwing
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    assert.deepEqual(await client.listVoices(), []);

    // 6. Malformed JSON -> returns [] without throwing
    globalThis.fetch = async () => new Response('not-json', { status: 200 });
    assert.deepEqual(await client.listVoices(), []);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Phase 2.9.7 lazy features, icon, ViewerBar, App, and store actions are wired cleanly', () => {
  const lazy = read('src/components/lazyFeatures.ts');
  assert.match(lazy, /export const CastManagerFeature\s*=\s*createLazyFeature/);
  assert.match(lazy, /import\('\.\/RightPane\/CastManager'\)\.then\(\(module\)\s*=>\s*module\.CastManager\)/);
  assert.match(lazy, /export const NewWorkFeature\s*=\s*createLazyFeature/);
  assert.match(lazy, /import\('\.\/NewWorkModal'\)\.then\(\(module\)\s*=>\s*module\.NewWorkModal\)/);

  const icons = read('src/components/IconControls.tsx');
  assert.match(icons, /\|\s*'cast'/);
  assert.match(icons, /\bcast:\s*\(/);

  const bar = read('src/components/LeftPane/ViewerBar.tsx');
  assert.match(bar, /CastManagerFeature/);
  assert.match(bar, /label="人物"[\s\S]{0,200}aria-expanded=\{castOpen\}/);
  assert.match(bar, /toggle\('人物',\(\)=>setCastOpen\(true\)\)/);
  assert.match(bar, /if\(label==='人物'\)CastManagerFeature\.preload\(\)/);

  const app = read('src/App.tsx');
  assert.match(app, /CastManagerFeature\.Component/);
  assert.match(app, /featureName="cast-manager"/);
  assert.match(app, /castOpen={castOpen}\s+setCastOpen={setCastOpen}/);

  const store = read('src/store/useViewerStore.ts');
  assert.match(store, /export type PendingImageAsset/);
  assert.match(store, /saveCastActor:\s*async/);
  assert.match(store, /deleteCastActor:\s*async/);
  assert.match(store, /createNewWork:\s*async/);
});

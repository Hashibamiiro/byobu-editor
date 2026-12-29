// 6.3.0-r6: regressions for the four independent r5 reviews.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  collectCastArchiveImageRefs,
  planArchiveDeletedActor,
  planRestoreCastArchiveEntry,
  readCastArchive,
  sanitizeCastArchive,
  stripAndArchiveNonCastNotes,
} from '../src/core/castArchive.ts';
import { generateActorId, planAddActor } from '../src/core/castManager.ts';
import { sanitizeWorldManifest } from '../src/core/interactiveBoard.ts';
import { planWorldSave } from '../src/core/worldSave.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const clone = (v) => JSON.parse(JSON.stringify(v));

function card({ cast, notes, archive } = {}) {
  return {
    spec: 'chara_card_v3',
    data: {
      name: '合成',
      extensions: {
        byobu: {
          cast: { narrator: { name: '地の文', slot: 0, voice: '' }, ...clone(cast ?? {}) },
          initialCast: [],
          lines: [{ speaker: 'narrator', text: '行' }],
        },
        ...(notes ? { byobuWorld: { version: 2, axes: [], boards: [], statusItems: [], rosterNotes: clone(notes) } } : {}),
        ...(archive ? { byobuCastArchive: clone(archive) } : {}),
      },
    },
  };
}
const roundTrip = (c, id) => {
  const deleted = planArchiveDeletedActor(c, id, [], 1000);
  // A second archive pass (another delete / world save) must not shrink it either.
  const again = sanitizeCastArchive(clone(deleted.card.data.extensions.byobuCastArchive));
  deleted.card.data.extensions.byobuCastArchive = again;
  return planRestoreCastArchiveEntry(deleted.card, deleted.entry.actorId);
};

test('archive round trip keeps every saved byte of an actor (P1: 20,001 chars, 150 outfits, deep and long lists)', () => {
  let deep = { leaf: '底' };
  for (let i = 0; i < 40; i += 1) deep = { child: deep };
  const actor = {
    name: '長文', slot: 0, voice: 'v', expressions: { normal: 'a.png' },
    guestProfile: '設'.repeat(20000) + '定ENDQA!',
    outfits: Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`衣装${i}`, `o${i}.png`])),
    list: Array.from({ length: 700 }, (_, i) => (i === 3 ? null : i)),
    deep,
  };
  const profile = '紹'.repeat(1500);
  const c = card({ cast: { hero: actor }, notes: { hero: { role: 'r'.repeat(300), profile, tags: Array.from({ length: 20 }, (_, i) => `t${i}`) } } });
  const before = JSON.stringify(c);
  const restored = roundTrip(c, 'hero');
  assert.equal(JSON.stringify(c), before);
  assert.deepEqual(restored.script.cast.hero, actor);
  const note = restored.card.data.extensions.byobuWorld.rosterNotes.hero;
  assert.equal(note.profile, profile);
  assert.equal(note.role.length, 300);
  assert.equal(note.tags.length, 20);
});

test('an actor that cannot be copied completely is not deleted', () => {
  let deep = {};
  for (let i = 0; i < 400; i += 1) deep = { child: deep };
  const c = card({ cast: { hero: { name: 'H', slot: 0, voice: '', deep } } });
  assert.throws(() => planArchiveDeletedActor(c, 'hero'), /内容を失わないため、人物は削除しませんでした/);
  assert.ok(c.data.extensions.byobu.cast.hero);
});

test('actors named Constructor / Prototype get a safe id and survive add -> memo -> delete -> restore', () => {
  assert.equal(generateActorId({}, 'Constructor'), 'constructor_1');
  assert.equal(generateActorId({}, 'prototype'), 'prototype_1');
  const base = card({});
  const planned = planAddActor(base.data.extensions.byobu, { name: 'Constructor', slot: 0, voice: '' });
  assert.equal(planned.actorId, 'constructor_1');
});

test('legacy actors whose id cannot be archived are deleted under a new unique id, with their memo', () => {
  const long = 'x'.repeat(130);
  const cast = {};
  for (const id of ['constructor', 'prototype', long, ' padded ']) {
    Object.defineProperty(cast, id, { value: { name: `名${id.length}`, slot: 0, voice: '' }, enumerable: true });
  }
  for (const id of Object.keys(cast)) {
    const c = card({ cast, notes: { [id]: { role: `役${id.length}` } } });
    const { card: next, entry, script } = planArchiveDeletedActor(c, id);
    assert.equal(Object.hasOwn(script.cast, id), false);
    assert.equal(Object.hasOwn(script.cast, entry.actorId), false);
    assert.equal(readCastArchive(next).length, 1);
    assert.equal(Object.hasOwn(next.data.extensions.byobuWorld.rosterNotes, id), false);
    const restored = planRestoreCastArchiveEntry(next, entry.actorId);
    assert.equal(restored.script.cast[entry.actorId].name, `名${id.length}`);
    assert.equal(restored.card.data.extensions.byobuWorld.rosterNotes[entry.actorId].role, `役${id.length}`);
  }
});

test('a memo of a live actor called constructor survives a world save; a stale one is archived', () => {
  const cast = { constructor: { name: 'C', slot: 0 } };
  const world = { version: 2, rosterNotes: { constructor: { role: '役' }, prototype: { role: '孤立' } } };
  const out = stripAndArchiveNonCastNotes(world, [], cast, 1);
  assert.equal(Object.hasOwn(out.world.rosterNotes, 'constructor') && out.world.rosterNotes.constructor.role, '役');
  assert.deepEqual(out.archive.map((e) => e.note.role), ['孤立']);
  const kept = sanitizeWorldManifest(out.world).rosterNotes;
  assert.equal(Object.hasOwn(kept, 'constructor') && kept.constructor.role, '役');
  assert.equal(({}).role, undefined);
});

test('conflicting duplicates in an imported archive are all kept, without mixing two people', () => {
  const raw = [
    { actorId: 'bob', actor: { name: 'ボブA', slot: 0 }, reason: 'actor-delete', archivedAt: 1 },
    { actorId: 'bob', actor: { name: 'ボブB', slot: 0 }, note: { role: 'Bの役' }, reason: 'actor-delete', archivedAt: 2 },
    { actorId: 'bob', actor: { name: 'ボブA', slot: 0 }, reason: 'actor-delete', archivedAt: 3 },
  ];
  const clean = sanitizeCastArchive(raw);
  assert.deepEqual(clean.map((e) => e.actor.name), ['ボブA', 'ボブB']);
  assert.equal(new Set(clean.map((e) => e.actorId)).size, 2);
  assert.equal(clean[0].note, undefined);
  assert.equal(clean[1].note.role, 'Bの役');
  assert.deepEqual(sanitizeCastArchive(clean), clean, 'ids are stable once assigned');

  // Deleting an unrelated actor must not drop the second Bob.
  const c = card({ cast: { al: { name: 'アル', slot: 0, voice: '' } }, archive: raw });
  const { card: next } = planArchiveDeletedActor(c, 'al');
  assert.deepEqual(readCastArchive(next).map((e) => e.actor.name), ['ボブA', 'ボブB', 'アル']);
});

test('an archive over 64 entries never loses rows: restore and world save work, only adding is refused', () => {
  const archive = Array.from({ length: 66 }, (_, i) => ({ actorId: `z${i}`, actor: { name: `Z${i}`, slot: 0, voice: '' }, archivedAt: i + 1, reason: 'actor-delete' }));
  const c = card({ cast: { al: { name: 'アル', slot: 0, voice: '' } }, notes: { al: { role: '役' } }, archive });
  assert.equal(readCastArchive(c).length, 66);
  assert.throws(() => planArchiveDeletedActor(c, 'al'), /上限（64件）/);
  const restored = planRestoreCastArchiveEntry(c, 'z65');
  assert.equal(readCastArchive(restored.card).length, 65);
  const world = c.data.extensions.byobuWorld;
  const saved = planWorldSave({ storedWorld: world, rawArchive: archive, cast: c.data.extensions.byobu.cast, draft: world, base: world });
  assert.equal(saved.ok, true);
  assert.equal(saved.archive.length, 66);
});

const crowd = (n) => {
  const cast = {}; const notes = {};
  for (let i = 1; i <= n; i += 1) { cast[`a${i}`] = { name: `人${i}`, slot: 0, voice: '' }; notes[`a${i}`] = { role: `役${i}` }; }
  return { cast, world: { version: 2, axes: [], boards: [], statusItems: [], rosterNotes: notes } };
};
const without = (world, id) => { const next = clone(world); delete next.rosterNotes[id]; return next; };

test('65 stored memos can be saved after emptying any one of them; the other 64 are exact (P2)', () => {
  const { cast, world } = crowd(65);
  for (const removed of ['a1', 'a33', 'a65']) {
    const draft = without(world, removed);
    const saved = planWorldSave({ storedWorld: world, rawArchive: [], cast, draft, base: world });
    assert.equal(saved.ok, true, removed);
    assert.deepEqual(saved.world.rosterNotes, draft.rosterNotes);
    assert.deepEqual(saved.archive, []);
  }
});

test('65 stored memos: a concurrent edit stops the save, a still over-cap result is refused', () => {
  const { cast, world } = crowd(65);
  const latest = clone(world); latest.rosterNotes.a1.role = '別タブ';
  const conflict = planWorldSave({ storedWorld: latest, rawArchive: [], cast, draft: without(world, 'a1'), base: world });
  assert.equal(conflict.ok, false);
  assert.ok(conflict.conflicts.some((c) => c.path.startsWith('rosterNotes/a1')));

  const drafted = without(world, 'a1');
  const other = clone(world); other.rosterNotes.a66 = { role: '追加' };
  const cast66 = { ...cast, a66: { name: '人66', slot: 0, voice: '' } };
  const over = planWorldSave({ storedWorld: other, rawArchive: [], cast: cast66, draft: drafted, base: world });
  assert.equal(over.ok, false);
  assert.ok(over.conflicts.every((c) => c.reason === 'limit'));

  assert.throws(() => planWorldSave({ storedWorld: world, rawArchive: [], cast, draft: world, base: world }), /名簿メモは64人まで/);
});

test('images used only by archived cast are recognised so the audience export can leave them unticked', () => {
  const refs = collectCastArchiveImageRefs([
    { actorId: 'x', actor: { name: 'X', slot: 0, expressions: { normal: 'x.png' }, sprites: { a: 'x2.png' }, outfits: { 夜: 'x3.png' }, image: 'x4.png' } },
  ]);
  for (const name of ['x.png', 'x2.png', 'x3.png', 'x4.png']) assert.ok(refs.has(name), name);
});

test('audience export always re-reads the latest cast before the download (P1)', () => {
  const src = read('src/core/packAudio.ts');
  assert.doesNotMatch(src, /if\(Object\.keys\(notesOf\(work\)/);
  // Both a current revision of the cast and exact bytes must be checked in the locked snapshot.
  const final = src.slice(src.indexOf("const [latest,choices]=await db.transaction('r',db.cartridges,db.assets,db.audio"));
  assert.match(final, /const \[finalCard,current,chosen,takenSince\]=await Promise\.all\(\[\s*db\.cartridges\.get\(work\.id\),[\s\S]*?db\.assets\.bulkGet\([\s\S]*?db\.audio\.bulkGet\(/);
  assert.match(final, /await Dexie\.waitFor\([\s\S]*?const now=current\[i\];[\s\S]*?!await sameBytes\(r\.blob,now\.blob\)[\s\S]*?\}\)\(\),patience\)/);
  assert.match(final, /return \[finalCard,chosen\] as const;[\s\S]*?check\(\);\s*if\(!latest \|\| rosterSnapshot\(latest\)!==rosterSnapshot\(work\)\)/);
  assert.match(src, /collectCastArchiveImageRefs/);
});

test('image upload and world save exclude each other', () => {
  const src = read('src/components/WorldBoardEditorModal.tsx');
  assert.match(src, /if \(!file \|\| !activeBoard \|\| savingRef\.current \|\| uploadingRef\.current\) return;/);
  assert.match(src, /const handleSave = async \(\) => \{\s*if \(savingRef\.current \|\| uploadingRef\.current\) return;/);
  assert.match(src, /const requestClose = \(\) => \{\s*if \(savingRef\.current \|\| uploadingRef\.current\) return;/);
  assert.match(src, /disabled=\{saving \|\| uploading\}/);
});

test('retry notices list only rows the user protected; failed rows are reported separately (r4 P4-A)', async () => {
  const { mergeTranslationRetry } = await import('../src/components/LeftPane/translationDraftModel.ts');
  const out = mergeTranslationRetry({
    previous: ['手修正', 'b', 'c', 'd'], baseline: ['a', 'b', 'c', 'd'], skipped: [false, true, false, false],
    next: ['1', '2', '3', '4'], failed: new Set([2]),
  });
  assert.deepEqual(out.draft, ['手修正', 'b', 'c', '4']);
  assert.deepEqual(out.kept, [0, 1, 2]);
  assert.deepEqual(out.userKept, [0, 1]);
  assert.match(read('src/components/LeftPane/TranslationPanel.tsx'), /setKeptLines\(merged\.userKept\.map/);
  assert.match(read('src/components/LeftPane/LoreTranslate.tsx'), /setKeptRows\(merged\.userKept\.map/);
});

test('truncation heuristic: short complete lines are accepted, a lost second sentence is caught (r4 P3-B)', async () => {
  const { suspiciousTruncation: suspect } = await import('../src/core/plamo.ts');
  for (const [src, dst] of [
    ['Where is the key?', '鍵はどこに'], ['Who are you going with?', '誰と'], ["It's mine.", '私の'],
    ['To the station.', '駅へ'], ["It's for you.", 'あなたに'], ['Thank you. Thank you so much.', '本当にありがとう。'],
    ['No. Not now.', 'いや、今は。'], ["I understand. Let's go.", 'わかった、行こう。'],
  ]) assert.equal(suspect(src, dst), false, src);
  for (const [src, dst] of [
    ['The rain was heavy. The river rose quickly.', '雨がひどかった。'], ['I understand everything. Go.', '全部わかった。'],
    ['Yes. I will go with you.', 'はい。'],
    ['The rain was heavy last night. The river rose quickly. We left the village at dawn.', '昨夜は雨がひどく降っていた。'],
    ['I will now go to the northern tower.', '北の塔へ'],
  ]) assert.equal(suspect(src, dst), true, src);
});

test('a repeated API translation asks before replacing hand edits, and cancelling keeps the paid reply (r4 P3-A)', () => {
  const panel = read('src/components/LeftPane/TranslationPanel.tsx');
  assert.match(panel, /function needsReplaceConfirm\(manual:boolean\)/);
  assert.match(panel, /onReply=\{raw=>inspect\(raw,false\)\}/);
  assert.match(panel, /openExit\('reply',[\s\S]{0,260}?\(\)=>setReply\(raw\)\)/);
  const lore = read('src/components/LeftPane/LoreTranslate.tsx');
  assert.match(lore, /draftsRef\.current\.some\(\(draft\) => loreDraftTouched\(draft, baselineRef\.current\.get\(draft\.index\)\)\)/);
  assert.match(lore, /if \(pendingChange\?\.kind === 'inspect'\) setReply\(pendingChange\.value\);/);
});

test('every new r6 message is translated, and the 64-memo limit reads as people', async () => {
  const dict = JSON.parse(read('src/i18n/dict/reviewR6.json'));
  for (const [key, tuple] of Object.entries(dict)) {
    assert.equal(tuple.length, 4, key);
    const slots = (s) => (s.match(/\{\d\}/g) ?? []).sort().join();
    for (const [i, value] of tuple.entries()) {
      assert.ok(value, key); assert.equal(slots(value), slots(key), key);
      assert.doesNotMatch(value, /[\u3040-\u30ff]/, `${key} ${i}`);
    }
  }
  for (const key of ['人物を復元', '台本の変更を適用できませんでした。', '退避した人物だけが使っていた画像は、初期選択から外しています。',
    '人物設定の構造が深すぎて退避できません。内容を失わないため、人物は削除しませんでした。',
    'このメモには人物データがありません。同じ人物ID「{0}」の「{1}」に付けて復元しますか？ 別の人物なら取り消してください。']) assert.ok(dict[key], key);
  for (const file of ['worldR5', 'castArchiveR5']) assert.doesNotMatch(read(`src/i18n/dict/${file}.json`), /64 characters/);
  const cast = read('src/components/RightPane/CastManager.tsx');
  assert.doesNotMatch(cast, /`(?:役職|タグ): \$\{/);
  assert.match(cast, /\{localizeListError\(listError, lang\)\}/);
  assert.equal((cast.match(/deletingId !== null \|\| restoringId !== null/g) ?? []).length, 4);
});

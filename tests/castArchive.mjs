import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { buildDictionary, translateString } from '../src/i18n/runtime.ts';
import {
  CAST_ARCHIVE_EXTENSION_KEY,
  MAX_CAST_ARCHIVE_ENTRIES,
  MAX_WORLD_ROSTER_NOTES,
  appendCastArchiveEntry,
  collectReservedCastActorIds,
  countMeaningfulCastArchiveEntries,
  countMeaningfulRosterNotes,
  planArchiveDeletedActor,
  planRestoreCastArchiveEntry,
  readCastArchive,
  sanitizeCastArchive,
  sanitizeCastRosterNote,
  stripAndArchiveNonCastNotes,
} from '../src/core/castArchive.ts';
import { generateActorId, planAddActor } from '../src/core/castManager.ts';

const clone = (v) => JSON.parse(JSON.stringify(v));

function makeCard({ cast, worldNotes, archive, lines } = {}) {
  const baseCast = cast ?? {
    narrator: { name: '地の文', slot: 0, voice: '' },
    a1: {
      name: 'アリス',
      slot: 1,
      voice: 'voice_a1',
      expressions: { normal: 'a1_normal.png' },
      guestProfile: 'プロフィール秘密',
    },
    a2: {
      name: 'ボブ',
      slot: 2,
      voice: 'voice_a2',
      expressions: { normal: 'a2_normal.png' },
    },
  };
  const defaultInitial = ['a1', 'a2'].every((id) => Object.hasOwn(baseCast, id))
    ? ['a1', 'a2']
    : undefined;
  const extensions = {
    byobu: {
      cast: clone(baseCast),
      ...(defaultInitial ? { initialCast: defaultInitial } : {}),
      lines: clone(lines ?? [{ speaker: 'narrator', text: 'テスト行' }]),
    },
  };
  if (worldNotes !== undefined) {
    extensions.byobuWorld = {
      version: 2,
      axes: [],
      boards: [],
      statusItems: [],
      rosterNotes: clone(worldNotes),
    };
  }
  if (archive !== undefined) extensions[CAST_ARCHIVE_EXTENSION_KEY] = clone(archive);
  return {
    spec: 'chara_card_v3',
    data: { name: '合成テスト作品', extensions },
  };
}

const note = (role, profile, tags) => ({
  role,
  profile,
  ...(tags ? { tags } : {}),
});

test('delete archives actor and roster note together at extensions.byobuCastArchive', () => {
  const card = makeCard({
    worldNotes: {
      a1: note('主人公', 'アリスの紹介'),
      a2: note('相棒', 'ボブの紹介', ['仲間']),
      orphanOld: note('孤立', '孤立メモ'),
    },
  });
  const before = JSON.stringify(card);
  const { card: next, script, entry } = planArchiveDeletedActor(card, 'a2', [], 1700000000000);

  assert.equal(JSON.stringify(card), before, 'input card must not be mutated');
  assert.equal(Object.hasOwn(script.cast, 'a2'), false);
  assert.equal(Object.hasOwn(next.data.extensions.byobu.cast, 'a2'), false);

  // Protected location: card.data.extensions.byobuCastArchive (not inside byobu)
  assert.equal(Object.hasOwn(next.data.extensions, 'byobuCastArchive'), true);
  assert.equal(Object.hasOwn(next.data.extensions.byobu, 'byobuCastArchive'), false);
  const archive = next.data.extensions.byobuCastArchive;
  assert.equal(Array.isArray(archive), true);
  assert.equal(archive.length, 1);
  assert.equal(archive[0].actorId, 'a2');
  assert.equal(archive[0].actor.name, 'ボブ');
  assert.equal(archive[0].actor.slot, 2);
  assert.deepEqual(archive[0].note, note('相棒', 'ボブの紹介', ['仲間']));
  assert.equal(archive[0].reason, 'actor-delete');
  assert.equal(archive[0].initialCast, true);
  assert.equal(archive[0].archivedAt, 1700000000000);

  // Note removed from world, other notes preserved
  assert.equal(Object.hasOwn(next.data.extensions.byobuWorld.rosterNotes, 'a2'), false);
  assert.deepEqual(next.data.extensions.byobuWorld.rosterNotes.a1, note('主人公', 'アリスの紹介'));
  assert.deepEqual(next.data.extensions.byobuWorld.rosterNotes.orphanOld, note('孤立', '孤立メモ'));
  assert.equal(entry.actorId, 'a2');
});

test('delete stores actor without note when no roster note exists', () => {
  const card = makeCard({ worldNotes: {} });
  const { card: next } = planArchiveDeletedActor(card, 'a2');
  const entry = next.data.extensions.byobuCastArchive[0];
  assert.equal(entry.actorId, 'a2');
  assert.equal(entry.actor.name, 'ボブ');
  assert.equal(Object.hasOwn(entry, 'note'), false);
});

test('archive deduplicates entries and drops empty notes', () => {
  const raw = [
    { actorId: 'x', note: { role: '役割', profile: '' }, archivedAt: 1, reason: 'orphan-note' },
    { actorId: 'x', note: { role: '', profile: '紹介', tags: ['t'] }, archivedAt: 2, reason: 'orphan-note' },
    { actorId: 'empty', note: { role: '  ', profile: '', tags: [''] }, archivedAt: 3, reason: 'orphan-note' },
    { actorId: '__proto__', note: { role: '危険' } },
    { actorId: 'actor', actor: { name: 'A', slot: 1 }, note: { role: '主役' }, archivedAt: 4, reason: 'actor-delete' },
    { actorId: 'actor', actor: { name: 'A', slot: 1 }, note: { role: '主役' }, archivedAt: 5, reason: 'actor-delete' },
  ];
  const clean = sanitizeCastArchive(raw);
  assert.deepEqual(clean.map((e) => e.actorId), ['x', 'actor']);
  assert.deepEqual(clean[0].note, { role: '役割', profile: '紹介', tags: ['t'] });
  assert.equal(countMeaningfulCastArchiveEntries(raw), 2);
  assert.equal(countMeaningfulCastArchiveEntries([{ actorId: 'e', note: {} }]), 0);
  assert.equal(MAX_CAST_ARCHIVE_ENTRIES, 64);
  assert.equal(MAX_WORLD_ROSTER_NOTES, 64);
  assert.equal(sanitizeCastArchive(Array.from({ length: 80 }, (_, i) => ({
    actorId: `n${i}`,
    note: { role: `役 ${i}` },
    archivedAt: i,
    reason: 'orphan-note',
  }))).length, 80, 'reading never drops rows; the 64 cap only refuses additions');
  assert.equal(sanitizeCastRosterNote({ role: ' ', profile: '\n' }), undefined);
});

test('delete refuses 65th archive entry but ignores empty archive entries', () => {
  const full = Array.from({ length: 64 }, (_, i) => ({
    actorId: `old${i}`,
    actor: { name: `旧${i}`, slot: 0 },
    archivedAt: 100 + i,
    reason: 'actor-delete',
  }));
  const cardFull = makeCard({ worldNotes: { a2: note('相棒', '紹介') }, archive: full });
  assert.throws(() => planArchiveDeletedActor(cardFull, 'a2'), /上限（64件）/);
  assert.equal((full.length), 64);

  // 63 meaningful + one empty entry: empty does not consume a slot.
  const mixed = [
    ...full.slice(0, 63),
    { actorId: 'empty', note: {}, archivedAt: 999, reason: 'orphan-note' },
  ];
  const cardMixed = makeCard({ worldNotes: { a2: note('相棒', '紹介') }, archive: mixed });
  const { card: next } = planArchiveDeletedActor(cardMixed, 'a2');
  const archive = next.data.extensions.byobuCastArchive;
  assert.equal(archive.length, 64);
  assert.equal(archive.some((e) => e.actorId === 'empty'), false);
  assert.equal(archive.some((e) => e.actorId === 'a2'), true);
});

test('orphan roster notes are archived instead of dropped; cast notes keep 64 cap before sanitize', () => {
  const cast = {
    narrator: { name: '地の文', slot: 0, voice: '' },
    a1: { name: 'アリス', slot: 1, voice: '' },
  };
  const world = {
    version: 2,
    axes: [],
    boards: [],
    statusItems: [],
    rosterNotes: {
      a1: note('主人公', 'アリス'),
      ghost1: note('', '孤立その1'),
      ghost2: note('亡霊', '', ['旧']),
      empty: { role: '  ' },
    },
  };
  const first = stripAndArchiveNonCastNotes(world, [], cast, 5000);
  assert.deepEqual(Object.keys(first.world.rosterNotes), ['a1']);
  assert.deepEqual(first.archive.map((e) => e.actorId), ['ghost1', 'ghost2']);
  assert.deepEqual(first.archive[0].note, { profile: '孤立その1' });
  assert.equal(first.archive[0].reason, 'orphan-note');
  assert.equal(first.archive[0].archivedAt, 5000);

  // Idempotent: running again against the archived result adds no duplicate.
  const second = stripAndArchiveNonCastNotes(first.world, first.archive, cast, 6000);
  assert.deepEqual(second.archive, first.archive);
  assert.deepEqual(second.archived, []);

  // 64 meaningful cast notes + empty notes succeeds and drops only the empties.
  const cast65 = { narrator: { name: '地の文', slot: 0, voice: '' } };
  const notes65 = {};
  for (let i = 0; i < 65; i += 1) {
    cast65[`c${i}`] = { name: `人物${i}`, slot: 0, voice: '' };
    notes65[`c${i}`] = note(`役${i}`, '');
  }
  const fiftyPlus = {};
  for (let i = 0; i < 64; i += 1) fiftyPlus[`c${i}`] = notes65[`c${i}`];
  fiftyPlus.blank1 = {};
  fiftyPlus.blank2 = { role: '   ', profile: '' };
  const ok = stripAndArchiveNonCastNotes({ version: 2, rosterNotes: fiftyPlus }, [], cast65, 7000);
  assert.equal(Object.keys(ok.world.rosterNotes).length, 64);
  assert.equal(ok.archive.length, 0);

  assert.throws(
    () => stripAndArchiveNonCastNotes({ version: 2, rosterNotes: notes65 }, [], cast65, 8000),
    /名簿メモは64人まで/,
  );

  const fullArchive = Array.from({ length: 65 }, (_, i) => ({
    actorId: `z${i}`,
    note: { role: `r${i}` },
    archivedAt: i,
    reason: 'orphan-note',
  }));
  assert.throws(
    () => stripAndArchiveNonCastNotes({ version: 2, rosterNotes: { ghost: note('x', 'y') } }, fullArchive, cast, 9000),
    /上限（64件）/,
  );
});

test('countMeaningfulRosterNotes excludes empty notes and invalid keys', () => {
  const raw = JSON.parse('{"a":{"role":"r"},"b":{"role":" ","profile":""},"c":{"tags":["t"]},"__proto__":{"role":"r"}}');
  assert.equal(countMeaningfulRosterNotes(raw), 2);
  assert.equal(countMeaningfulRosterNotes(JSON.parse('{"__proto__":{"role":"r"},"ok":{"role":"r"}}')), 1);
});

test('new actor IDs avoid archived IDs and orphan roster-note keys', () => {
  assert.equal(generateActorId({}, 'Hero', ['hero']), 'hero_1');
  assert.deepEqual(collectReservedCastActorIds(makeCard({
    worldNotes: { hero: note('孤立', '元メモ'), emptyNote: {} },
    archive: [{ actorId: 'old_actor', note: { role: '旧' } }],
  })).sort(), ['hero', 'old_actor']);

  const card = makeCard({
    worldNotes: { hero: note('元の人物', '引き継いではいけない') },
    archive: [{ actorId: 'legacy', actor: { name: '旧', slot: 0 }, reason: 'actor-delete', archivedAt: 1 }],
  });
  const script = card.data.extensions.byobu;
  const reserved = collectReservedCastActorIds(card);
  assert.deepEqual(reserved.sort(), ['hero', 'legacy']);

  const planned = planAddActor(script, { name: 'Hero', slot: 0, voice: '' }, { reservedActorIds: reserved });
  assert.equal(planned.actorId, 'hero_1');
  assert.equal(Object.hasOwn(planned.script.cast, 'hero'), false);
  assert.equal(planned.script.cast.hero_1.name, 'Hero');

  // Explicit reuse of an archived / orphan-note id is refused.
  assert.throws(
    () => planAddActor(script, { id: 'hero', name: 'Hero', slot: 0, voice: '' }, { reservedActorIds: reserved }),
    /退避データまたは名簿メモ/,
  );
  assert.throws(
    () => planAddActor(script, { id: 'legacy', name: 'Legacy', slot: 0, voice: '' }, { reservedActorIds: reserved }),
    /退避データまたは名簿メモ/,
  );
  // Without reserved IDs legacy behavior is unchanged.
  assert.equal(planAddActor(script, { id: 'legacy', name: 'Legacy', slot: 0, voice: '' }).actorId, 'legacy');
});

test('restore returns actor, initialCast, and note, and removes the archive entry', () => {
  const card = makeCard({
    worldNotes: { a1: note('主人公', 'アリス'), a2: note('相棒', 'ボブ') },
  });
  const deleted = planArchiveDeletedActor(card, 'a2', [], 1234);
  const before = JSON.stringify(deleted.card);
  const restored = planRestoreCastArchiveEntry(deleted.card, 'a2');

  assert.equal(JSON.stringify(deleted.card), before, 'restore must not mutate input');
  assert.equal(restored.actorRestored, true);
  assert.equal(restored.noteRestored, true);
  assert.equal(restored.initialCastRestored, true);
  assert.equal(Object.hasOwn(restored.script.cast, 'a2'), true);
  assert.equal(restored.script.cast.a2.name, 'ボブ');
  assert.equal(restored.script.cast.a2.voice, 'voice_a2');
  assert.deepEqual(restored.script.initialCast, ['a1', 'a2']);
  assert.deepEqual(restored.card.data.extensions.byobuWorld.rosterNotes.a2, note('相棒', 'ボブ'));
  assert.deepEqual(restored.card.data.extensions.byobuCastArchive, []);

  // Second restore is refused (entry is gone).
  assert.throws(() => planRestoreCastArchiveEntry(restored.card, 'a2'), /見つかりません/);
});

test('restore refuses same actorId already in cast (wrong-person inheritance guard)', () => {
  const card = makeCard({
    worldNotes: { a2: note('現在のボブ', '') },
    archive: [{
      actorId: 'a2',
      actor: { name: '別の人物', slot: 2, voice: '' },
      note: { role: '過去' },
      archivedAt: 10,
      reason: 'actor-delete',
    }],
  });
  assert.throws(() => planRestoreCastArchiveEntry(card, 'a2'), /すでに使われています/);
  // Unchanged
  assert.equal(card.data.extensions.byobu.cast.a2.name, 'ボブ');
  assert.equal(card.data.extensions.byobuCastArchive.length, 1);
});

test('restore note-only orphan entry attaches to existing actor or creates minimal actor', () => {
  const existing = makeCard({
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      a1: { name: 'アリス', slot: 1, voice: '' },
    },
    worldNotes: {},
    archive: [{ actorId: 'a1', note: note('主人公', 'メモ'), archivedAt: 10, reason: 'orphan-note' }],
  });
  const attached = planRestoreCastArchiveEntry(existing, 'a1');
  assert.equal(attached.actorRestored, false);
  assert.equal(attached.noteRestored, true);
  assert.equal(attached.createdMinimalActor, false);
  assert.deepEqual(attached.card.data.extensions.byobuWorld.rosterNotes.a1, note('主人公', 'メモ'));
  assert.equal(attached.card.data.extensions.byobu.cast.a1.name, 'アリス');
  assert.deepEqual(attached.card.data.extensions.byobuCastArchive, []);

  const orphanOnly = makeCard({
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      a1: { name: 'アリス', slot: 1, voice: '' },
    },
    worldNotes: {},
    archive: [{ actorId: 'lost', note: note('旧役', '説明'), archivedAt: 10, reason: 'orphan-note' }],
  });
  const minimal = planRestoreCastArchiveEntry(orphanOnly, 'lost');
  assert.equal(minimal.createdMinimalActor, true);
  assert.equal(minimal.actorRestored, true);
  assert.deepEqual(minimal.script.cast.lost, { name: 'lost', slot: 0, voice: '', expressions: {} });
  assert.deepEqual(minimal.card.data.extensions.byobuWorld.rosterNotes.lost, note('旧役', '説明'));
  assert.deepEqual(minimal.card.data.extensions.byobuCastArchive, []);
});

test('restore refuses conflicting roster note and 65th roster note without data loss', () => {
  const conflict = makeCard({
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      a1: { name: 'アリス', slot: 1, voice: '' },
    },
    worldNotes: { a1: note('現在', '現在のメモ') },
    archive: [{ actorId: 'a1', note: note('過去', '過去のメモ'), archivedAt: 10, reason: 'orphan-note' }],
  });
  assert.throws(() => planRestoreCastArchiveEntry(conflict, 'a1'), /上書きせず復元を中止/);
  assert.equal(conflict.data.extensions.byobuWorld.rosterNotes.a1.role, '現在');

  const cast = { narrator: { name: '地の文', slot: 0, voice: '' } };
  const notes = {};
  for (let i = 0; i < 64; i += 1) {
    cast[`c${i}`] = { name: `人物${i}`, slot: 0, voice: '' };
    notes[`c${i}`] = note(`役${i}`, '');
  }
  cast.target = { name: '対象', slot: 0, voice: '' };
  const fullNotes = makeCard({
    cast,
    worldNotes: notes,
    archive: [{ actorId: 'target', note: note('対象役', '対象メモ'), archivedAt: 10, reason: 'orphan-note' }],
  });
  assert.throws(() => planRestoreCastArchiveEntry(fullNotes, 'target'), /名簿メモは64人まで/);
  assert.equal(fullNotes.data.extensions.byobuCastArchive.length, 1);
  assert.equal(Object.hasOwn(fullNotes.data.extensions.byobuWorld.rosterNotes, 'target'), false);
});

test('restore keeps actor off initialCast when the slot is already occupied', () => {
  const card = makeCard({
    cast: {
      narrator: { name: '地の文', slot: 0, voice: '' },
      a1: { name: 'アリス', slot: 1, voice: '' },
      b1: { name: '現在の枠1', slot: 1, voice: '' },
    },
    worldNotes: {},
    archive: [{
      actorId: 'old1',
      actor: { name: '旧枠1', slot: 1, voice: '' },
      archivedAt: 10,
      reason: 'actor-delete',
      initialCast: true,
    }],
  });
  // Ensure consistent explicit cast: only a1 starts on stage in slot 1.
  card.data.extensions.byobu.initialCast = ['a1'];
  const restored = planRestoreCastArchiveEntry(card, 'old1');
  assert.equal(restored.actorRestored, true);
  assert.equal(restored.initialCastRestored, false);
  assert.deepEqual(restored.script.initialCast, ['a1']);
  assert.equal(restored.script.cast.old1.name, '旧枠1');
});

test('malformed archive rows cannot inject prototype keys or bypass entry cap', () => {
  const raw = JSON.parse('[{"actorId":"__proto__","note":{"role":"x"}},{"actorId":"a","note":{"__proto__":{"polluted":true},"role":"ok"}}]');
  const clean = sanitizeCastArchive(raw);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].actorId, 'a');
  assert.equal(Object.hasOwn(clean[0].note, '__proto__'), false);
  assert.equal(({}).polluted, undefined);
  assert.equal(readCastArchive({ data: { extensions: { byobuCastArchive: raw } } }).length, 1);
});

test('cast archive dictionary covers all new messages in five languages without duplicate keys', () => {
  const dictDir = path.join(import.meta.dirname, '..', 'src', 'i18n', 'dict');
  const files = readdirSync(dictDir).filter((f) => f.endsWith('.json')).sort();
  const modules = {};
  const owners = new Map();
  for (const file of files) {
    const data = JSON.parse(readFileSync(path.join(dictDir, file), 'utf8'));
    modules[file] = data;
    for (const key of Object.keys(data)) {
      assert.equal(owners.has(key), false, `duplicate dictionary key ${key} (${owners.get(key)} and ${file})`);
      owners.set(key, file);
    }
  }
  const mine = modules['castArchiveR5.json'];
  assert.ok(mine && Object.keys(mine).length >= 20);
  for (const [key, tuple] of Object.entries(mine)) {
    assert.equal(Array.isArray(tuple) && tuple.length, 4, key);
    for (const value of tuple) {
      assert.equal(typeof value, 'string');
      assert.ok(value.length > 0, key);
    }
    assert.match(tuple[0], /[A-Za-z]/, `${key} en must be translated`);
    for (const idx of [0, 2, 3]) {
      assert.doesNotMatch(tuple[idx], /[\u3040-\u30ff]/, `${key} idx ${idx}`);
    }
  }
  const dict = buildDictionary(modules);
  const messages = [
    '退避した人物・名簿メモ',
    '退避した人物・名簿メモ（1件）',
    '「ボブ」を削除し、人物と名簿メモを退避しました。下の「退避した人物・名簿メモ」から復元できます。',
    '退避データに人物ID「a2」が見つかりません（すでに復元された可能性があります）。',
    '人物ID「a2」はすでに使われています。別人と取り違えないため復元できません。',
    '退避データが上限（64件）に達しているため、これ以上退避できません。人物管理の退避一覧から復元して空きを作ってください。',
    '名簿メモは64人までです（空のメモは数えません）。不要なメモを整理してから保存してください。',
    '人物ID「hero」は退避データまたは名簿メモで使用中のため使えません。別のIDを指定するか、先に退避した人物・名簿を復元してください。',
  ];
  for (const message of messages) {
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      const translated = translateString(message, lang, dict);
      assert.ok(translated, `missing ${lang} translation for: ${message}`);
      assert.notEqual(translated, message, `untranslated ${lang} for: ${message}`);
    }
  }
});

test('appendCastArchiveEntry rejects conflicting duplicate instead of overwriting data', () => {
  const base = [{ actorId: 'x', note: { role: 'A' }, archivedAt: 1, reason: 'orphan-note' }];
  assert.throws(
    () => appendCastArchiveEntry(base, { actorId: 'x', note: { role: 'B' }, archivedAt: 2, reason: 'orphan-note' }),
    /異なる名簿メモ/,
  );
  // Identical duplicate is merged (no extra slot).
  const merged = appendCastArchiveEntry(base, { actorId: 'x', note: { role: 'A' }, archivedAt: 2, reason: 'orphan-note' });
  assert.equal(merged.length, 1);
  // Note-only incoming merges into an actor entry.
  const withActor = [{ actorId: 'x', actor: { name: 'X', slot: 1 }, archivedAt: 1, reason: 'actor-delete' }];
  const filled = appendCastArchiveEntry(withActor, { actorId: 'x', note: { role: 'A' }, archivedAt: 2, reason: 'orphan-note' });
  assert.equal(filled.length, 1);
  assert.equal(filled[0].actor.name, 'X');
  assert.deepEqual(filled[0].note, { role: 'A' });
});

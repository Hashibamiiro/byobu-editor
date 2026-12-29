import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  countRosterNotes,
  filterRosterNotesForCast,
  filterWorldRosterNotesForCast,
  isRosterNoteEmpty,
  MAX_WORLD_ROSTER_NOTES,
  sanitizeWorldManifest,
} from '../src/core/interactiveBoard.ts';
import {
  describeMergePath,
  formatWorldMergeConflicts,
  listWorldMergeConflictMessages,
  mergeEngineManifests,
  mergeWorldManifests,
  WORLD_MERGE_APPLIED_NOTICE,
  WORLD_MERGE_CONFLICT_NOTICE,
} from '../src/core/worldManifestMerge.ts';
import {
  describeMergePathLocalized,
  listLocalizedWorldMergeConflictMessages,
} from '../src/core/worldMergeMessages.ts';
import { buildDictionary, translateString } from '../src/i18n/runtime.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));

const board = (id, extra = {}) => ({
  id,
  label: `ボード ${id}`,
  backgroundImage: '',
  pins: [],
  timeOptions: ['朝', '夜'],
  actionOptions: ['見る'],
  ...extra,
});
const pin = (id) => ({ id, label: `場所 ${id}`, x: 10, y: 20 });
const axis = (id, options = []) => ({
  id,
  label: `軸 ${id}`,
  target: 'stage',
  applyMode: 'confirm',
  options,
});
const option = (id) => ({ id, label: `選択肢 ${id}` });
const statusItem = (id) => ({ id, label: `項目 ${id}`, value: '1', kind: 'text' });
const button = (id) => ({ id, label: `ボタン ${id}`, actionText: '待つ。' });
const card = (id) => ({ id, title: `カード ${id}` });
const many = (count, make) => Array.from({ length: count }, (_, index) => make(`i${index + 1}`));

const worldWith = (extra = {}) =>
  sanitizeWorldManifest({
    version: 2,
    axes: [],
    boards: [],
    statusItems: [],
    rosterNotes: {},
    ...extra,
  });

const addBoard = (world, id) =>
  sanitizeWorldManifest({ ...clone(world), boards: [...world.boards, board(id)] });
const addNested = (world, pick, add) => {
  const next = clone(world);
  const target = pick(next);
  add(target);
  return sanitizeWorldManifest(next);
};

test('r4 limit: the first tab board would be dropped past the board cap, so both save orders stop', () => {
  const base = worldWith({ boards: many(11, (id) => board(id)) });
  const draftA = addBoard(base, 'a-extra');
  const draftB = addBoard(base, 'b-extra');

  // B saved first (12 boards), then stale A saves: merged 13 would drop B's saved board.
  const aLast = mergeWorldManifests(base, draftB, draftA);
  assert.equal(aLast.ok, false);
  const aMsg = formatWorldMergeConflicts(aLast.conflicts);
  assert.match(aMsg, /ボード/, 'names the board collection');
  assert.match(aMsg, /b-extra/, 'names the previously saved board that would have vanished');
  assert.match(aMsg, /上限/);
  assert.equal('manifest' in aLast, false);

  // Reverse order: A saved first, then stale B saves would drop A's saved board.
  const bLast = mergeWorldManifests(base, draftA, draftB);
  assert.equal(bLast.ok, false);
  const bMsg = formatWorldMergeConflicts(bLast.conflicts);
  assert.match(bMsg, /ボード/);
  assert.match(bMsg, /a-extra/);
  assert.match(bMsg, /上限/);
});

test('r4 limit: pin overflow names board and pin instead of dropping the earlier pin', () => {
  const base = worldWith({
    boards: [board('b1', { pins: many(63, pin) })],
  });
  const addPinTo = (world, id) =>
    addNested(world, (w) => w.boards[0].pins, (pins) => pins.push(pin(id)));
  const draftA = addPinTo(base, 'a-pin');
  const draftB = addPinTo(base, 'b-pin');

  const aLast = mergeWorldManifests(base, draftB, draftA);
  assert.equal(aLast.ok, false);
  const msgA = formatWorldMergeConflicts(aLast.conflicts);
  assert.match(msgA, /ボード「b1」/);
  assert.match(msgA, /ピン/);
  assert.match(msgA, /b-pin/);
  assert.match(msgA, /上限/);

  const bLast = mergeWorldManifests(base, draftA, draftB);
  assert.equal(bLast.ok, false);
  assert.match(formatWorldMergeConflicts(bLast.conflicts), /a-pin/);
});

test('r4 limit: axes, status items, generic buttons, cards, options and roster notes each stop with a specific label', () => {
  // Custom axes: cap 24.
  {
    const base = worldWith({ axes: many(23, (id) => axis(id)) });
    const addAxis = (world, id) => sanitizeWorldManifest({ ...clone(world), axes: [...world.axes, axis(id)] });
    const result = mergeWorldManifests(base, addAxis(base, 'axis-latest'), addAxis(base, 'axis-mine'));
    assert.equal(result.ok, false);
    const msg = formatWorldMergeConflicts(result.conflicts);
    assert.match(msg, /カスタム軸「axis-latest」/);
    assert.match(msg, /上限/);
  }
  // Status items: cap 16.
  {
    const base = worldWith({ statusItems: many(15, statusItem) });
    const addStatus = (world, id) => sanitizeWorldManifest({
      ...clone(world),
      statusItems: [...world.statusItems, statusItem(id)],
    });
    const result = mergeWorldManifests(base, addStatus(base, 'status-latest'), addStatus(base, 'status-mine'));
    assert.equal(result.ok, false);
    const msg = formatWorldMergeConflicts(result.conflicts);
    assert.match(msg, /ステータス項目「status-latest」/);
    assert.match(msg, /上限/);
  }
  // Generic buttons: cap 32.
  {
    const base = worldWith({ buttons: many(31, button) });
    const addButton = (world, id) => sanitizeWorldManifest({
      ...clone(world),
      buttons: [...(world.buttons ?? []), button(id)],
    });
    const result = mergeWorldManifests(base, addButton(base, 'button-latest'), addButton(base, 'button-mine'));
    assert.equal(result.ok, false);
    const msg = formatWorldMergeConflicts(result.conflicts);
    assert.match(msg, /汎用ボタン「button-latest」/);
    assert.match(msg, /上限/);
  }
  // Cards per board: cap 64.
  {
    const base = worldWith({ boards: [board('b1', { kind: 'cards', cards: many(63, card) })] });
    const addCard = (world, id) => addNested(
      world,
      (w) => w.boards[0].cards,
      (cards) => cards.push(card(id)),
    );
    const result = mergeWorldManifests(base, addCard(base, 'card-latest'), addCard(base, 'card-mine'));
    assert.equal(result.ok, false);
    const msg = formatWorldMergeConflicts(result.conflicts);
    assert.match(msg, /ボード「b1」のカード「card-latest」/);
    assert.match(msg, /上限/);
  }
  // Options per axis: cap 48.
  {
    const base = worldWith({ axes: [axis('a1', many(47, option))] });
    const addOption = (world, id) => addNested(
      world,
      (w) => w.axes[0].options,
      (options) => options.push(option(id)),
    );
    const result = mergeWorldManifests(base, addOption(base, 'opt-latest'), addOption(base, 'opt-mine'));
    assert.equal(result.ok, false);
    const msg = formatWorldMergeConflicts(result.conflicts);
    assert.match(msg, /カスタム軸「a1」の選択肢「opt-latest」/);
    assert.match(msg, /上限/);
  }
  // Roster notes: cap 64.
  {
    const notes = {};
    for (let i = 1; i <= 63; i += 1) notes[`actor${i}`] = { role: `役${i}` };
    const base = worldWith({ rosterNotes: notes });
    const addNote = (world, key) => sanitizeWorldManifest({
      ...clone(world),
      rosterNotes: { ...world.rosterNotes, [key]: { role: '追加' } },
    });
    const result = mergeWorldManifests(base, addNote(base, 'latest-actor'), addNote(base, 'mine-actor'));
    assert.equal(result.ok, false);
    const msg = formatWorldMergeConflicts(result.conflicts);
    assert.match(msg, /人物名簿「/);
    assert.match(msg, /上限/);
  }
});

test('r4 limit: reaching each cap exactly still succeeds and keeps both tabs additions', () => {
  const pairs = [];

  {
    const base = worldWith({ boards: many(10, (id) => board(id)) });
    const latest = addBoard(base, 'board-latest');
    const draft = addBoard(base, 'board-mine');
    const result = mergeWorldManifests(base, latest, draft);
    assert.equal(result.ok, true, JSON.stringify(result.conflicts));
    assert.equal(result.manifest.boards.length, 12);
    assert.deepEqual(
      result.manifest.boards.map((b) => b.id),
      [...base.boards.map((b) => b.id), 'board-mine', 'board-latest'],
    );
    const reverse = mergeWorldManifests(base, draft, latest);
    assert.equal(reverse.ok, true, JSON.stringify(reverse.conflicts));
    assert.equal(reverse.manifest.boards.length, 12);
    assert.deepEqual(
      reverse.manifest.boards.map((b) => b.id).sort(),
      [...base.boards.map((b) => b.id), 'board-mine', 'board-latest'].sort(),
    );
    pairs.push('boards');
  }

  {
    const base = worldWith({ boards: [board('b1', { pins: many(62, pin) })] });
    const addPin = (world, id) => addNested(world, (w) => w.boards[0].pins, (pins) => pins.push(pin(id)));
    const result = mergeWorldManifests(base, addPin(base, 'pin-latest'), addPin(base, 'pin-mine'));
    assert.equal(result.ok, true, JSON.stringify(result.conflicts));
    assert.equal(result.manifest.boards[0].pins.length, 64);
    pairs.push('pins');
  }

  {
    const base = worldWith({ axes: many(22, (id) => axis(id)) });
    const addAxis = (world, id) => sanitizeWorldManifest({ ...clone(world), axes: [...world.axes, axis(id)] });
    const result = mergeWorldManifests(base, addAxis(base, 'axis-latest'), addAxis(base, 'axis-mine'));
    assert.equal(result.ok, true, JSON.stringify(result.conflicts));
    assert.equal(result.manifest.axes.length, 24);
    pairs.push('axes');
  }

  {
    const base = worldWith({ statusItems: many(14, statusItem) });
    const addStatus = (world, id) => sanitizeWorldManifest({
      ...clone(world),
      statusItems: [...world.statusItems, statusItem(id)],
    });
    const result = mergeWorldManifests(base, addStatus(base, 'status-latest'), addStatus(base, 'status-mine'));
    assert.equal(result.ok, true, JSON.stringify(result.conflicts));
    assert.equal(result.manifest.statusItems.length, 16);
    pairs.push('status');
  }

  {
    const base = worldWith({ buttons: many(30, button) });
    const addButton = (world, id) => sanitizeWorldManifest({
      ...clone(world),
      buttons: [...(world.buttons ?? []), button(id)],
    });
    const result = mergeWorldManifests(base, addButton(base, 'button-latest'), addButton(base, 'button-mine'));
    assert.equal(result.ok, true, JSON.stringify(result.conflicts));
    assert.equal(result.manifest.buttons.length, 32);
    pairs.push('buttons');
  }

  assert.equal(pairs.length, 5);
});

test('r4 limit: merge inputs are never mutated and exact-limit manifests are stable', () => {
  const base = worldWith({ boards: many(10, (id) => board(id)) });
  const before = JSON.stringify(base);
  const latest = addBoard(base, 'latest');
  const draft = addBoard(base, 'mine');
  const latestBefore = JSON.stringify(latest);
  const draftBefore = JSON.stringify(draft);
  const result = mergeWorldManifests(base, latest, draft);
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  assert.equal(JSON.stringify(base), before);
  assert.equal(JSON.stringify(latest), latestBefore);
  assert.equal(JSON.stringify(draft), draftBefore);
});

test('r4 limit: describeMergePath labels the five reported collections', () => {
  assert.match(describeMergePath('boards/b1'), /^ボード「b1」$/);
  assert.match(describeMergePath('boards/b1/pins/p1'), /^ボード「b1」のピン「p1」$/);
  assert.match(describeMergePath('axes/a1'), /^カスタム軸「a1」$/);
  assert.match(describeMergePath('statusItems/s1'), /^ステータス項目「s1」$/);
  assert.match(describeMergePath('buttons/btn1'), /^汎用ボタン「btn1」$/);
});

test('worldR4 dictionary covers the capacity notices in five languages without duplicates', () => {
  const dictDir = path.join(root, 'src/i18n/dict');
  const names = fs.readdirSync(dictDir).filter((name) => name.endsWith('.json')).sort();
  const modules = {};
  for (const name of names) modules[name] = JSON.parse(fs.readFileSync(path.join(dictDir, name), 'utf8'));
  const own = modules['worldR4.json'];
  assert.ok(own, 'worldR4.json must exist');
  const keys = [
    '{0}が件数の上限を超えるため保存できません。',
    '統合すると世界設定の上限や整合性条件を満たせないため保存を停止しました。',
  ];
  for (const key of keys) {
    assert.ok(Object.hasOwn(own, key), `missing dictionary key: ${key}`);
    const tuple = own[key];
    assert.ok(Array.isArray(tuple) && tuple.length === 4, `bad tuple: ${key}`);
    for (const value of tuple) assert.ok(typeof value === 'string' && value.trim(), `empty translation: ${key}`);
    assert.doesNotMatch(tuple[1] + tuple[2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['worldR4.json'], `duplicate dictionary key ${key}`);
  }
  const built = buildDictionary({ worldR4: own });
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
    for (const key of keys) assert.ok(translateString(key, lang, built), `${key} (${lang})`);
  }
  const dynamic = translateString('ボード「b13」が件数の上限を超えるため保存できません。', 'en', built);
  assert.ok(dynamic && dynamic.includes('ボード「b13」') && dynamic.includes('limit'), String(dynamic));
});

test('worldR4 wiring: modal syncs the latest boards after a Lua-only save', () => {
  const modal = read('src/components/WorldBoardEditorModal.tsx');
  const engineBranch = modal.slice(
    modal.indexOf('if (worldUnchanged && engineChanged)'),
    modal.indexOf('} else {', modal.indexOf('if (worldUnchanged && engineChanged)')),
  );
  assert.ok(engineBranch.length > 0, 'Lua-only save branch must exist');
  assert.match(
    engineBranch,
    /extractWorldManifest\(latestCartridge\.card\)/,
    'Lua-only save must adopt the latest world manifest from the saved active cartridge',
  );
  assert.match(engineBranch, /useViewerStore\.getState\(\)\.activeCartridge/);
  assert.match(
    engineBranch,
    /nextDraft\s*=/,
    'Lua-only save must replace the modal draft with the latest boards',
  );
  assert.match(engineBranch, /mergedFromOtherTab\s*=/);
});

test('worldR4 wiring: isolated browser runner pins Japanese and covers capacity/Lua sync', () => {
  const runner = read('tests/browser/run-worldBoardMerge.mjs');
  const helper = read('tests/browser/worldBoardMerge.js');
  assert.match(runner, /const PORT = 5298;/);
  assert.match(runner, /--accept-lang=ja/);
  assert.match(runner, /Navigator\.prototype, 'language'/);
  assert.match(runner, /localStorage\.setItem\('byobu\.lang', 'ja'\)/);
  assert.match(helper, /export async function setLuaSource/);
  assert.match(runner, /S6-/);
  assert.match(runner, /S8 /);
});

const readAllDicts = () => {
  const dictDir = path.join(root, 'src', 'i18n', 'dict');
  const modules = {};
  for (const name of fs.readdirSync(dictDir)) {
    if (name.endsWith('.json')) {
      modules[name] = JSON.parse(fs.readFileSync(path.join(dictDir, name), 'utf8'));
    }
  }
  return modules;
};

test('r5 roster notes: empty notes never occupy the 64 slots and cast pruning removes orphans', () => {
  assert.equal(MAX_WORLD_ROSTER_NOTES, 64);
  assert.equal(isRosterNoteEmpty({}), true);
  assert.equal(isRosterNoteEmpty({ role: '  ', profile: '\n', tags: [' ', ''] }), true);
  assert.equal(isRosterNoteEmpty({ role: '主人公' }), false);
  assert.equal(isRosterNoteEmpty({ tags: [' 鍵 '] }), false);
  assert.equal(countRosterNotes({ a: { role: 'x' }, b: { role: ' ' }, c: { tags: ['t'] } }), 2);

  // Empty notes between valid ones must not consume one of the 64 slots.
  const notes = { empty: { role: ' ', profile: '' }, orphanEmpty: { tags: [] } };
  for (let i = 1; i <= 64; i += 1) notes[`actor${i}`] = { role: `役${i}` };
  notes.late = { role: '65人目' };
  const world = sanitizeWorldManifest({ version: 2, axes: [], boards: [], statusItems: [], rosterNotes: notes });
  assert.equal(Object.keys(world.rosterNotes ?? {}).length, 64);
  assert.equal(Object.hasOwn(world.rosterNotes ?? {}, 'empty'), false);
  assert.equal(Object.hasOwn(world.rosterNotes ?? {}, 'orphanEmpty'), false);
  assert.equal(Object.hasOwn(world.rosterNotes ?? {}, 'late'), false);

  const filtered = filterRosterNotesForCast(
    {
      a: { role: '主人公' },
      ghost: { role: '削除済み' },
      empty: { role: '   ' },
      c: { tags: [' 鍵 '] },
    },
    ['a', 'empty', 'c'],
  );
  assert.deepEqual(Object.keys(filtered).sort(), ['a', 'c']);
  assert.deepEqual(filtered.a, { role: '主人公' });
  assert.deepEqual(filtered.c, { tags: ['鍵'] });

  const worldWithCast = sanitizeWorldManifest({
    version: 2,
    axes: [],
    boards: [board('b1')],
    statusItems: [],
    rosterNotes: { a: { role: '主人公' }, ghost: { role: '孤立' }, empty: { role: '' } },
  });
  const pruned = filterWorldRosterNotesForCast(worldWithCast, ['a']);
  assert.deepEqual(Object.keys(pruned.rosterNotes ?? {}), ['a']);
  assert.equal(pruned.boards.length, 1);
  assert.deepEqual(worldWithCast.rosterNotes?.ghost, { role: '孤立' }, 'source manifest is not mutated');
});

test('r5 roster guard wiring: count display, 64 pre-check, empty and orphan pruning in draft/base', () => {
  const modal = read('src/components/WorldBoardEditorModal.tsx');
  assert.match(modal, /MAX_WORLD_ROSTER_NOTES/);
  assert.match(modal, /filterWorldRosterNotesForCast\(/);
  assert.match(modal, /countRosterNotes\(/);
  assert.match(modal, /isRosterNoteEmpty\(/);
  assert.match(modal, /data-world-count-roster=/);
  assert.match(modal, /data-world-roster-note-ids=/);
  assert.match(modal, /data-world-roster-limit=/);
  assert.match(modal, /名簿プロフィール（\{0\} \/ \{1\}）/);
  assert.match(modal, /人物名簿プロフィール（\{0\} \/ \{1\}）/);
  assert.match(modal, /人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。/);
  assert.match(modal, /rosterCount\s*>\s*MAX_WORLD_ROSTER_NOTES|>\s*MAX_WORLD_ROSTER_NOTES/, 'overflow must block before sanitize truncates silently');
  assert.match(modal, /data-world-roster-role=/);
  assert.match(modal, /data-world-roster-profile=/);
  // Draft and base both start from the cast-pruned manifest.
  assert.match(modal, /filterWorldRosterNotesForCast\(extractWorldManifest\(activeCartridge\.card\)/);
  assert.match(modal, /baseRef = useRef[\s\S]{0,250}JSON\.parse\(JSON\.stringify\(draft\)\)/);
  // Successful saves also prune the merged manifest before adopting it.
  assert.match(modal, /filterWorldRosterNotesForCast\(nextDraft/);
  assert.match(modal, /filterWorldRosterNotesForCast\(\s*latestWorld/);
});

test('r5 save guard wiring: close/double-save blocked while saving and editing restored after failure', () => {
  const modal = read('src/components/WorldBoardEditorModal.tsx');
  assert.match(modal, /const savingRef = useRef\(false\)/);
  assert.match(modal, /if \(savingRef\.current\) return;/);
  assert.match(modal, /savingRef\.current = true;/);
  assert.match(modal, /savingRef\.current = false;/);
  const closeBlock = modal.slice(modal.indexOf('const requestClose'), modal.indexOf('const requestCloseRef'));
  assert.match(closeBlock, /savingRef\.current/);
  assert.match(modal, /<fieldset[\s\S]*?disabled=\{saving \|\| uploading\}[\s\S]*?aria-busy=\{saving \|\| uploading\}[\s\S]*?inert = saving \|\| uploading/);
  assert.match(modal, /data-world-editor-saving-state=/);
  assert.match(modal, /role="status"/);
  assert.match(modal, /finally\s*\{[\s\S]*?setSaving\(false\)/);
  // The guarded setter blocks programmatic edits during a pending save.
  assert.match(modal, /const setDraft = \([\s\S]{0,160}savingRef\.current/);
  assert.match(modal, /const setEngineDraft = \([\s\S]{0,160}savingRef\.current/);
});

test('r5 conflict i18n: each conflict line and item/notice names translate in five languages', () => {
  const modules = readAllDicts();
  const dict = buildDictionary(modules);
  const own = modules['worldR5.json'];
  assert.ok(own, 'worldR5.json must exist');

  // Multiple conflicts: field, item, capacity, nested capacity, hotkey, engine.
  const base = worldWith({ boards: [board('b1'), board('b2')] });
  const latest = clone(base);
  latest.boards[0].label = '他タブの名前';
  const draft = clone(base);
  draft.boards[0].label = '自分の名前';
  const field = mergeWorldManifests(base, sanitizeWorldManifest(latest), sanitizeWorldManifest(draft));
  assert.equal(field.ok, false);

  const baseItem = worldWith({ boards: [board('b1'), board('b2')] });
  const latestItem = clone(baseItem);
  latestItem.boards[1].label = '他タブで変更';
  const draftItem = clone(baseItem);
  draftItem.boards = draftItem.boards.filter((b) => b.id !== 'b2');
  const item = mergeWorldManifests(baseItem, sanitizeWorldManifest(latestItem), sanitizeWorldManifest(draftItem));
  assert.equal(item.ok, false);

  const capBase = worldWith({ boards: [board('b1', { label: 'Map B1', pins: many(63, pin) })], axes: many(23, (id) => axis(id)) });
  let capLatest = addNested(capBase, (w) => w.boards[0].pins, (pins) => pins.push(pin('pin-latest')));
  capLatest = addNested(capLatest, (w) => w.axes, (axes) => axes.push(axis('axis-latest')));
  let capDraft = addNested(capBase, (w) => w.boards[0].pins, (pins) => pins.push(pin('pin-mine')));
  capDraft = addNested(capDraft, (w) => w.axes, (axes) => axes.push(axis('axis-mine')));
  const cap = mergeWorldManifests(capBase, capLatest, capDraft);
  assert.equal(cap.ok, false);

  const hkBase = worldWith({ boards: [board('b1', { label: 'Harbor' }), board('b2', { label: 'Castle' })] });
  const hkLatest = clone(hkBase);
  hkLatest.boards[0].hotkey = 'I';
  const hkDraft = clone(hkBase);
  hkDraft.boards[1].hotkey = 'I';
  const hk = mergeWorldManifests(hkBase, sanitizeWorldManifest(hkLatest), sanitizeWorldManifest(hkDraft));
  assert.equal(hk.ok, false);

  const engineBase = { api: 1, lua: 'print("base")' };
  const engineLatest = { api: 1, lua: 'print("latest")' };
  const engineDraft = { api: 1, lua: 'print("draft")' };
  const eng = mergeEngineManifests(engineBase, engineLatest, engineDraft);
  assert.equal(eng.ok, false);

  const conflicts = [...field.conflicts, ...item.conflicts, ...cap.conflicts, ...hk.conflicts, ...eng.conflicts];
  const raw = listWorldMergeConflictMessages(conflicts);
  assert.ok(raw.length >= 5, JSON.stringify(raw));
  assert.equal(formatWorldMergeConflicts(conflicts), raw.join(' '));
  assert.equal(new Set(raw).size, raw.length, 'raw conflict lines are deduplicated');

  const labels = ['ボード', 'ピン', 'カスタム軸', 'ステータス項目', '汎用ボタン', '人物名簿', 'カード', '選択肢', '名前'];
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
    const lines = listLocalizedWorldMergeConflictMessages(conflicts, lang, dict);
    assert.equal(lines.length, raw.length, `${lang} line count`);
    lines.forEach((line, i) => {
      assert.ok(line && line.trim(), `${lang} line ${i} non-empty`);
      assert.notEqual(line, raw[i], `${lang} line ${i} must change from Japanese`);
      assert.doesNotMatch(line, /[\u3040-\u30ff]/, `${lang} line must not leak kana: ${line}`);
      for (const label of labels) {
        assert.ok(!line.includes(label), `${lang} line leaked Japanese item name ${label}: ${line}`);
      }
      // The dictionary alone also translates each raw conflict sentence
      // (including item names) without the component helper.
      const direct = translateString(raw[i], lang, dict);
      assert.ok(direct && direct !== raw[i], `${lang} direct dictionary translation: ${raw[i]}`);
      assert.doesNotMatch(direct, /[\u3040-\u30ff]/, `${lang} direct translation leaked kana: ${direct}`);
      for (const label of labels) {
        assert.ok(!direct.includes(label), `${lang} direct translation leaked Japanese item name ${label}: ${direct}`);
      }
    });
  }
  assert.match(describeMergePathLocalized('boards/b1', 'ja', dict), /^ボード「b1」$/);
  assert.match(describeMergePathLocalized('boards/b1/pins/p1', 'en', dict), /^Board "b1" › Pin "p1"$/);
  assert.match(describeMergePathLocalized('boards/b1/pins/p1', 'zh-CN', dict), /^面板“b1”的图钉“p1”$/);
  assert.match(describeMergePathLocalized('boards/b1/label', 'ko', dict), /^보드 "b1"의 이름$/);
  assert.match(describeMergePathLocalized('engine', 'en', dict), /^Engine \(Lua\)$/);
  assert.match(describeMergePathLocalized('', 'en', dict), /^World settings$/);

  const required = [
    '世界設定',
    'ボード「{0}」',
    'ピン「{0}」',
    'カスタム軸「{0}」',
    'ステータス項目「{0}」',
    '汎用ボタン「{0}」',
    '人物名簿「{0}」',
    'カード「{0}」',
    '選択肢「{0}」',
    '{0}の{1}',
    'ショートカット {0}',
    '{0}が他のタブで別の内容に変更されています。',
    '{0}が他のタブで変更または削除されています。',
    'ショートカット {0} が複数のボード（{1}）に割り当てられています。',
    'エンジン（Lua）が他のタブで別の内容に変更されています。',
    '人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。',
    '名簿プロフィール（{0} / {1}）',
    '人物名簿プロフィール（{0} / {1}）',
    ...labels,
    WORLD_MERGE_CONFLICT_NOTICE,
    WORLD_MERGE_APPLIED_NOTICE,
  ];
  const uniqueRequired = [...new Set(required)];
  for (const key of uniqueRequired) {
    assert.ok(dict.has(key), `dictionary is missing required key: ${key}`);
  }
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
    for (const key of [
      '人物名簿のメモは最大 64 人分までです。超過分を空にしてから保存してください。',
      '名簿プロフィール（{0} / {1}）',
      '人物名簿プロフィール（{0} / {1}）',
      '{0}が他のタブで別の内容に変更されています。',
      '{0}が他のタブで変更または削除されています。',
      'ショートカット {0} が複数のボード（{1}）に割り当てられています。',
      'エンジン（Lua）が他のタブで別の内容に変更されています。',
      '世界設定',
      'ボード「{0}」',
      'カスタム軸「{0}」',
    ]) {
      const ownTuple = own[key];
      assert.ok(Array.isArray(ownTuple) && ownTuple.length === 4, `worldR5 must own the new key: ${key}`);
      assert.ok(ownTuple.every((value) => typeof value === 'string' && value.trim()), `empty translation: ${key}`);
      assert.doesNotMatch(ownTuple[1] + ownTuple[2], /[\u3040-\u30ff]/, `kana leaked into Chinese for ${key}`);
      assert.ok(translateString(key, lang, dict), `${key} (${lang})`);
    }
  }
  // Existing keys stay owned by their original dictionary file.
  for (const [key, owner] of [
    ['{0}が件数の上限を超えるため保存できません。', 'worldR4.json'],
    [WORLD_MERGE_CONFLICT_NOTICE, 'worldBoardMerge.json'],
    [WORLD_MERGE_APPLIED_NOTICE, 'worldBoardMerge.json'],
  ]) {
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, [owner], `duplicate dictionary key ${key}`);
  }
});

test('r5 conflict i18n wiring: modal renders one localized line per conflict', () => {
  const modal = read('src/components/WorldBoardEditorModal.tsx');
  assert.match(modal, /listWorldMergeConflictMessages\(conflicts\)/);
  assert.match(modal, /listLocalizedWorldMergeConflictMessages\(/);
  assert.match(modal, /conflictDetails\.map\(/);
  assert.match(modal, /useLanguage\(\)/);
  assert.match(modal, /t\(errorMsg/);
});

test('r5 browser wiring: runner 5298 simulates a real DB wait and roster pruning', () => {
  const runner = read('tests/browser/run-worldBoardMerge.mjs');
  const helper = read('tests/browser/worldBoardMerge.js');
  assert.match(runner, /const PORT = 5298;/);
  assert.match(runner, /S9-/);
  assert.match(runner, /S10-/);
  assert.match(helper, /export async function holdDbPut/);
  assert.match(helper, /export async function releaseDbPut/);
  assert.match(helper, /export async function startSave/);
  assert.match(helper, /export async function setRosterNote/);
  assert.match(helper, /export async function clearRosterNote/);
});

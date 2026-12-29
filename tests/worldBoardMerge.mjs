import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assignBoardHotkey,
  sanitizeByobuEngineManifest,
  sanitizeWorldManifest,
} from '../src/core/interactiveBoard.ts';
import {
  mergeEngineManifests,
  mergeWorldManifests,
} from '../src/core/worldManifestMerge.ts';
import { buildDictionary, translateString } from '../src/i18n/runtime.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const clone = (v) => JSON.parse(JSON.stringify(v));

const board = (id, extra = {}) => ({
  id,
  label: `ボード ${id}`,
  backgroundImage: `bg_${id}.png`,
  pins: [{ id: `pin_${id}`, label: `場所 ${id}`, x: 20, y: 30 }],
  timeOptions: ['朝', '夜'],
  actionOptions: ['調べる'],
  ...extra,
});

const baseWorld = () =>
  sanitizeWorldManifest({
    version: 2,
    axes: [
      {
        id: 'outfit',
        label: '服装',
        target: 'character',
        applyMode: 'confirm',
        options: [{ id: 'robe', label: '法衣' }],
      },
    ],
    boards: [board('b1'), board('b2')],
    statusItems: [{ id: 'day', label: '日時', value: '1日目 10:00' }],
    rosterNotes: { a: { role: '主人公', profile: '紹介' } },
    buttons: [{ id: 'btn1', label: '待機', actionText: '待つ。' }],
  });

const addThirdBoard = (world) => {
  const next = clone(world);
  next.boards.push(
    board('b3', {
      label: '三番目のボード',
      pins: [{ id: 'pin_b3_a', label: '港', x: 12.5, y: 88.5 }],
      cards: undefined,
    }),
  );
  return sanitizeWorldManifest(next);
};

test('mergeWorldManifests: A changes I, B adds a third board, A saves -> keeps both', () => {
  const base = baseWorld();
  const before = JSON.stringify(base);
  const draftA = assignBoardHotkey(clone(base), 'b1', 'I');
  const latestB = addThirdBoard(base);

  const result = mergeWorldManifests(base, latestB, draftA);
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  const merged = result.manifest;
  assert.deepEqual(merged.boards.map((b) => b.id), ['b1', 'b2', 'b3']);
  assert.equal(merged.boards.find((b) => b.id === 'b1')?.hotkey, 'I');
  const b3 = merged.boards.find((b) => b.id === 'b3');
  assert.equal(b3?.label, '三番目のボード');
  assert.deepEqual(b3?.pins, [{ id: 'pin_b3_a', label: '港', x: 12.5, y: 88.5 }]);
  assert.equal(merged.boards.filter((b) => b.hotkey === 'I').length, 1);
  assert.equal(JSON.stringify(base), before, 'inputs must not be mutated');
  assert.equal(result.mergedLatest, true);
});

test('mergeWorldManifests: reverse save order (A saves first, then B saves) converges to the same manifest', () => {
  const base = baseWorld();
  const draftA = assignBoardHotkey(clone(base), 'b1', 'I');
  const draftB = addThirdBoard(base);

  // Order 1: B saved first, A saves against B's latest.
  const aLast = mergeWorldManifests(base, draftB, draftA);
  // Order 2: A saved first, B saves against A's latest.
  const bLast = mergeWorldManifests(base, draftA, draftB);
  assert.equal(aLast.ok, true, JSON.stringify(aLast.conflicts));
  assert.equal(bLast.ok, true, JSON.stringify(bLast.conflicts));
  assert.deepEqual(aLast.manifest, bLast.manifest);
  assert.deepEqual(aLast.manifest.boards.map((b) => b.id), ['b1', 'b2', 'b3']);
  assert.equal(aLast.manifest.boards.find((b) => b.id === 'b1')?.hotkey, 'I');
});

test('mergeWorldManifests: unchanged boards are never replaced by a stale draft', () => {
  const base = baseWorld();
  const latest = clone(base);
  latest.boards[0].label = '他タブで改名済み';
  latest.boards[0].pins[0].label = '他タブの場所名';
  // Draft only edits board b2; b1 is stale (still old base content).
  const draft = clone(base);
  draft.boards[1].label = '自分の変更';

  const result = mergeWorldManifests(base, sanitizeWorldManifest(latest), sanitizeWorldManifest(draft));
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  assert.equal(result.manifest.boards[0].label, '他タブで改名済み');
  assert.equal(result.manifest.boards[0].pins[0].label, '他タブの場所名');
  assert.equal(result.manifest.boards[1].label, '自分の変更');
});

test('mergeWorldManifests: same field edited differently is a conflict and returns no manifest', () => {
  const base = baseWorld();
  const latest = clone(base);
  latest.boards[0].label = 'Bの名前';
  const draft = clone(base);
  draft.boards[0].label = 'Aの名前';

  const result = mergeWorldManifests(base, sanitizeWorldManifest(latest), sanitizeWorldManifest(draft));
  assert.equal(result.ok, false);
  assert.ok(result.conflicts.some((c) => c.path.includes('boards/b1/label')), JSON.stringify(result.conflicts));
  assert.equal('manifest' in result, false);
});

test('mergeWorldManifests: same board but different fields merges both changes', () => {
  const base = baseWorld();
  const latest = clone(base);
  latest.boards[0].label = 'Bの名前';
  const draft = clone(base);
  draft.boards[0].hotkey = 'I';

  const result = mergeWorldManifests(base, sanitizeWorldManifest(latest), sanitizeWorldManifest(draft));
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  assert.equal(result.manifest.boards[0].label, 'Bの名前');
  assert.equal(result.manifest.boards[0].hotkey, 'I');
});

test('mergeWorldManifests: same shortcut assigned to different boards stops with hotkey conflict', () => {
  const base = baseWorld();
  const draftA = assignBoardHotkey(clone(base), 'b1', 'I');
  const draftB = assignBoardHotkey(clone(base), 'b2', 'I');

  const aLast = mergeWorldManifests(base, draftB, draftA);
  const bLast = mergeWorldManifests(base, draftA, draftB);
  for (const result of [aLast, bLast]) {
    assert.equal(result.ok, false);
    assert.ok(result.conflicts.some((c) => c.kind === 'hotkey'), JSON.stringify(result.conflicts));
    assert.match(result.conflicts.find((c) => c.kind === 'hotkey').message, /I/);
  }
});

test('mergeWorldManifests: moving a shortcut is preserved when the other tab did not touch that shortcut', () => {
  const base = assignBoardHotkey(baseWorld(), 'b1', 'I');
  // Latest moves I from b1 to b2.
  const latest = assignBoardHotkey(clone(base), 'b2', 'I');
  // Draft only renames b1; on the hotkey field draft still equals base.
  const draft = clone(base);
  draft.boards[0].label = 'Aの改名';
  draft.boards[0].pins[0].x = 55;

  const result = mergeWorldManifests(base, latest, sanitizeWorldManifest(draft));
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  const b1 = result.manifest.boards.find((b) => b.id === 'b1');
  const b2 = result.manifest.boards.find((b) => b.id === 'b2');
  assert.equal(b1?.label, 'Aの改名');
  assert.equal(b1?.pins[0].x, 55);
  assert.equal(Object.hasOwn(b1 ?? {}, 'hotkey'), false);
  assert.equal(b2?.hotkey, 'I');
  assert.equal(result.manifest.boards.filter((b) => b.hotkey === 'I').length, 1);
});

test('mergeWorldManifests: both tabs can assign different shortcuts without conflict', () => {
  const base = baseWorld();
  const draftA = assignBoardHotkey(clone(base), 'b1', 'I');
  const draftB = assignBoardHotkey(clone(base), 'b2', 'M');
  const result = mergeWorldManifests(base, draftB, draftA);
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  assert.equal(result.manifest.boards.find((b) => b.id === 'b1')?.hotkey, 'I');
  assert.equal(result.manifest.boards.find((b) => b.id === 'b2')?.hotkey, 'M');
});

test('mergeWorldManifests: deleting an item unchanged elsewhere merges, deleting a concurrently edited item conflicts', () => {
  const base = baseWorld();
  const deleteB2 = clone(base);
  deleteB2.boards = deleteB2.boards.filter((b) => b.id !== 'b2');
  const renameB1 = clone(base);
  renameB1.boards[0].label = '改名';
  const okResult = mergeWorldManifests(base, sanitizeWorldManifest(deleteB2), sanitizeWorldManifest(renameB1));
  assert.equal(okResult.ok, true, JSON.stringify(okResult.conflicts));
  assert.deepEqual(okResult.manifest.boards.map((b) => b.id), ['b1']);
  assert.equal(okResult.manifest.boards[0].label, '改名');

  const editB2 = clone(base);
  editB2.boards[1].label = '同時編集';
  const conflict = mergeWorldManifests(base, sanitizeWorldManifest(deleteB2), sanitizeWorldManifest(editB2));
  assert.equal(conflict.ok, false);
  assert.ok(conflict.conflicts.some((c) => c.path.includes('boards/b2')));
});

test('mergeWorldManifests: additions from both tabs are kept and nested pins merge by id', () => {
  const base = baseWorld();
  const latest = clone(base);
  latest.boards[0].pins.push({ id: 'pin_b1_new', label: '追加ピン', x: 80, y: 10 });
  const draft = clone(base);
  draft.boards[0].pins[0].label = '自分の場所名';
  draft.boards[0].pins[0].x = 44;

  const result = mergeWorldManifests(base, sanitizeWorldManifest(latest), sanitizeWorldManifest(draft));
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  const pins = result.manifest.boards[0].pins;
  assert.equal(pins.length, 2);
  assert.equal(pins.find((p) => p.id === 'pin_b1')?.label, '自分の場所名');
  assert.equal(pins.find((p) => p.id === 'pin_b1')?.x, 44);
  assert.equal(pins.find((p) => p.id === 'pin_b1_new')?.label, '追加ピン');
});

test('mergeWorldManifests: axes, status items, buttons and roster notes merge field-wise', () => {
  const base = baseWorld();
  const latest = clone(base);
  latest.axes[0].label = '衣装';
  latest.statusItems[0].value = '2日目 08:00';
  latest.rosterNotes.a.profile = '他タブ紹介';
  const draft = clone(base);
  draft.statusItems.push({ id: 'mood', label: '気分', value: '良好', kind: 'text' });
  draft.buttons[0].label = '休憩';
  draft.rosterNotes.a.role = '案内役';
  draft.rosterNotes.b = { role: '通行人' };

  const result = mergeWorldManifests(base, sanitizeWorldManifest(latest), sanitizeWorldManifest(draft));
  assert.equal(result.ok, true, JSON.stringify(result.conflicts));
  assert.equal(result.manifest.axes[0].label, '衣装');
  assert.equal(result.manifest.statusItems.find((s) => s.id === 'day')?.value, '2日目 08:00');
  assert.equal(result.manifest.statusItems.find((s) => s.id === 'mood')?.value, '良好');
  assert.equal(result.manifest.buttons?.[0]?.label, '休憩');
  assert.deepEqual(result.manifest.rosterNotes?.a, { role: '案内役', profile: '他タブ紹介' });
  assert.equal(result.manifest.rosterNotes?.b?.role, '通行人');
});

test('mergeEngineManifests: unchanged draft adopts latest, same change succeeds, divergent change conflicts', () => {
  const base = sanitizeByobuEngineManifest({ api: 1, lua: 'print("base")' });
  const latest = sanitizeByobuEngineManifest({ api: 1, lua: 'print("latest")' });
  const draftUnchanged = clone(base);
  const adopted = mergeEngineManifests(base, latest, draftUnchanged);
  assert.equal(adopted.ok, true);
  assert.equal(adopted.engine.lua, 'print("latest")');

  const draftSame = sanitizeByobuEngineManifest({ api: 1, lua: 'print("latest")' });
  const bothSame = mergeEngineManifests(base, latest, draftSame);
  assert.equal(bothSame.ok, true);
  assert.equal(bothSame.engine.lua, 'print("latest")');

  const draftOther = sanitizeByobuEngineManifest({ api: 1, lua: 'print("draft")' });
  const conflict = mergeEngineManifests(base, latest, draftOther);
  assert.equal(conflict.ok, false);
  assert.ok(conflict.conflicts.some((c) => c.kind === 'engine'));
});

test('world board merge dictionary covers the conflict/merge notices in five languages without duplicates', () => {
  const dictDir = path.join(root, 'src/i18n/dict');
  const names = fs.readdirSync(dictDir).filter((name) => name.endsWith('.json')).sort();
  const modules = {};
  for (const name of names) modules[name] = JSON.parse(fs.readFileSync(path.join(dictDir, name), 'utf8'));
  const own = modules['worldBoardMerge.json'];
  assert.ok(own, 'worldBoardMerge.json must exist');
  const keys = [
    '他のタブと競合したため保存を停止しました。',
    '他のタブの変更を引き継いで保存しました。',
  ];
  for (const key of keys) {
    assert.ok(Object.hasOwn(own, key), `missing dictionary key: ${key}`);
    const tuple = own[key];
    assert.ok(Array.isArray(tuple) && tuple.length === 4, `bad tuple: ${key}`);
    for (const value of tuple) assert.ok(typeof value === 'string' && value.trim(), `empty translation: ${key}`);
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['worldBoardMerge.json'], `duplicate dictionary key ${key}`);
    const built = buildDictionary({ worldBoardMerge: own });
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      assert.ok(translateString(key, lang, built), `${key} (${lang})`);
    }
  }
});

test('world board merge wiring: store transaction merges world/engine against fresh data and modal passes base drafts', () => {
  const storeSrc = read('src/store/useViewerStore.ts');
  const modalSrc = read('src/components/WorldBoardEditorModal.tsx');
  assert.match(storeSrc, /planWorldSave\(\{/);
  assert.match(read('src/core/worldSave.ts'), /mergeWorldManifests\(input\.base/);
  assert.match(storeSrc, /mergeEngineManifests/);
  assert.match(storeSrc, /db\.transaction\('rw', db\.cartridges/);
  assert.match(modalSrc, /baseRef|initialSnap|savedSnapRef/);
  assert.match(modalSrc, /saveWorldManifest\(/);
  assert.match(modalSrc, /WORLD_MERGE_CONFLICT_NOTICE/);
  assert.match(modalSrc, /WORLD_MERGE_APPLIED_NOTICE/);
  assert.match(read('src/core/worldManifestMerge.ts'), /他のタブと競合したため保存を停止しました。/);
  assert.ok(
    modalSrc.indexOf('sanitizeByobuEngineManifest(engineDraft)') < modalSrc.indexOf('await saveWorldManifest('),
    'engine validation still happens before saving world manifest',
  );
});

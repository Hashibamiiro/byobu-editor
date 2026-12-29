import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assignBoardHotkey,
  extractWorldManifest,
  findBoardForHotkey,
  normalizeBoardHotkey,
  sanitizeWorldManifest,
} from '../src/core/interactiveBoard.ts';
import { buildDictionary, translateString } from '../src/i18n/runtime.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const board = (id, extra = {}) => ({
  id,
  label: `ボード ${id}`,
  backgroundImage: `bg_${id}.png`,
  pins: [{ id: `pin_${id}`, label: `場所 ${id}`, x: 25, y: 75 }],
  ...extra,
});

test('world board hotkeys: normalize only accepts I/M and is case-insensitive', () => {
  assert.equal(normalizeBoardHotkey('I'), 'I');
  assert.equal(normalizeBoardHotkey(' i '), 'I');
  assert.equal(normalizeBoardHotkey('m'), 'M');
  for (const bad of ['', ' ', 'L', 'A', 'X', 'II', '1', null, undefined, 42, {}]) {
    assert.equal(normalizeBoardHotkey(bad), null, String(bad));
  }
});

test('sanitizeWorldManifest preserves existing board data and accepts optional unique hotkeys only', () => {
  const raw = {
    version: 2,
    axes: [
      {
        id: 'outfit',
        label: '服装',
        target: 'character',
        applyMode: 'confirm',
        options: [{ id: 'robe', label: '法衣', lockedWhen: { flag: 'locked' } }],
      },
    ],
    boards: [
      board('map', { actionTemplate: '{pin}へ行く' }),
      board('inv', {
        kind: 'cards',
        defaultLayout: 'list',
        pins: [],
        cards: [{ id: 'key', title: '星の鍵', badge: 'x1', actionText: '{title}を使う。' }],
        hotkey: 'i',
      }),
      board('app', { hotkey: 'M' }),
      board('extra', { hotkey: 'I' }),
      board('invalid', { hotkey: 'L' }),
      board('empty', { hotkey: '' }),
    ],
    statusItems: [{ id: 'day', label: '日時', value: '1日目 10:00' }],
    rosterNotes: { rubi: { role: '案内役', profile: '元気' } },
    buttons: [{ id: 'btn1', label: '待機', dock: 'left', actionText: '待つ。' }],
  };

  const clean = sanitizeWorldManifest(raw);
  assert.equal(clean.version, 2);
  assert.equal(clean.axes.length, 1);
  assert.equal(clean.axes[0].options[0].label, '法衣');
  assert.equal(clean.statusItems[0].value, '1日目 10:00');
  assert.equal(clean.rosterNotes?.rubi?.role, '案内役');
  assert.equal(clean.buttons?.[0]?.dock, 'left');

  // Existing unassigned board keeps all data and does not gain a hotkey field.
  assert.deepEqual(clean.boards[0], {
    id: 'map',
    label: 'ボード map',
    backgroundImage: 'bg_map.png',
    pins: [{ id: 'pin_map', label: '場所 map', x: 25, y: 75 }],
    actionTemplate: '{pin}へ行く',
  });
  assert.equal(Object.hasOwn(clean.boards[0], 'hotkey'), false);

  // Card board fields are preserved while lowercase input normalizes to uppercase.
  assert.equal(clean.boards[1].kind, 'cards');
  assert.equal(clean.boards[1].defaultLayout, 'list');
  assert.equal(clean.boards[1].cards?.[0]?.actionText, '{title}を使う。');
  assert.equal(clean.boards[1].hotkey, 'I');

  // Duplicate key (extra claims I after inv) and invalid/empty keys are dropped.
  assert.equal(clean.boards[2].hotkey, 'M');
  assert.equal(Object.hasOwn(clean.boards[3], 'hotkey'), false);
  assert.equal(Object.hasOwn(clean.boards[4], 'hotkey'), false);
  assert.equal(Object.hasOwn(clean.boards[5], 'hotkey'), false);

  // Extracting from a card round-trips the assignment and preserves board order.
  const extracted = extractWorldManifest({ data: { extensions: { byobuWorld: raw } } });
  assert.deepEqual(extracted.boards.map((b) => b.hotkey ?? ''), ['', 'I', 'M', '', '', '']);
});

test('assignBoardHotkey assigns per-board key, clears conflicts, supports unassign, and never mutates input', () => {
  const start = sanitizeWorldManifest({
    version: 2,
    axes: [],
    boards: [board('b1'), board('b2'), board('b3')],
    statusItems: [],
  });
  const snapshot = JSON.stringify(start);

  const withI = assignBoardHotkey(start, 'b1', 'i');
  assert.equal(withI.boards[0].hotkey, 'I');
  assert.equal(Object.hasOwn(withI.boards[1], 'hotkey'), false);
  assert.equal(JSON.stringify(start), snapshot, 'input manifest must not be mutated');

  const moved = assignBoardHotkey(withI, 'b2', 'I');
  assert.equal(Object.hasOwn(moved.boards[0], 'hotkey'), false);
  assert.equal(moved.boards[1].hotkey, 'I');
  assert.equal(moved.boards[2].label, 'ボード b3');
  assert.equal(JSON.stringify(withI), JSON.stringify(withI), 'earlier snapshot object still valid');

  const withBoth = assignBoardHotkey(assignBoardHotkey(moved, 'b3', 'm'), 'b1', 'I');
  assert.deepEqual(withBoth.boards.map((b) => [b.id, b.hotkey ?? '']), [
    ['b1', 'I'],
    ['b2', ''],
    ['b3', 'M'],
  ]);

  const cleared = assignBoardHotkey(withBoth, 'b1', '');
  assert.deepEqual(cleared.boards.map((b) => [b.id, b.hotkey ?? '']), [
    ['b1', ''],
    ['b2', ''],
    ['b3', 'M'],
  ]);
  assert.equal(Object.hasOwn(cleared.boards[0], 'hotkey'), false);

  const invalid = assignBoardHotkey(withBoth, 'b1', 'L');
  assert.deepEqual(invalid.boards.map((b) => [b.id, b.hotkey ?? '']), [
    ['b1', ''],
    ['b2', ''],
    ['b3', 'M'],
  ]);

  // Assigning to an unknown board leaves existing assignments intact.
  const unknown = assignBoardHotkey(withBoth, 'missing', 'M');
  assert.deepEqual(unknown.boards.map((b) => [b.id, b.hotkey ?? '']), [
    ['b1', 'I'],
    ['b2', ''],
    ['b3', 'M'],
  ]);
});

test('findBoardForHotkey resolves only the active manifest board for I/M', () => {
  const world = sanitizeWorldManifest({
    version: 2,
    axes: [],
    boards: [board('inv', { hotkey: 'M' }), board('map', { hotkey: 'I' }), board('free')],
    statusItems: [],
  });
  assert.equal(findBoardForHotkey(world, 'i')?.id, 'map');
  assert.equal(findBoardForHotkey(world, 'I')?.id, 'map');
  assert.equal(findBoardForHotkey(world, 'm')?.id, 'inv');
  assert.equal(findBoardForHotkey(world, 'M')?.id, 'inv');
  for (const key of ['', 'l', 'a', 'x', ' ', 'q']) {
    assert.equal(findBoardForHotkey(world, key), null, key);
  }
  assert.equal(findBoardForHotkey(null, 'I'), null);
  assert.equal(findBoardForHotkey(undefined, 'M'), null);
  assert.equal(findBoardForHotkey({ version: 2, axes: [], boards: [board('free')], statusItems: [] }, 'I'), null);
});

const NEW_KEYS = [
  'キーボード割当（任意）',
  'なし（未割当）',
  'I キー',
  'M キー',
  'I / M はこの作品の割当ボードだけを開閉します（未割当は何もしません）。入力中・編集中・モーダル表示中は無効です。',
  '割当ボード（世界編集） /',
];

test('world board hotkeys: five-language dictionary covers all new UI strings without duplicate keys', () => {
  const dictDir = path.join(root, 'src/i18n/dict');
  const names = fs.readdirSync(dictDir).filter((name) => name.endsWith('.json')).sort();
  const modules = {};
  for (const name of names) modules[name] = JSON.parse(fs.readFileSync(path.join(dictDir, name), 'utf8'));
  const own = modules['worldBoardHotkeys.json'];
  assert.ok(own, 'worldBoardHotkeys.json must exist');
  for (const key of NEW_KEYS) {
    assert.ok(Object.hasOwn(own, key), `missing dictionary key: ${key}`);
    const tuple = own[key];
    assert.ok(Array.isArray(tuple) && tuple.length === 4, `bad tuple: ${key}`);
    for (const value of tuple) assert.ok(typeof value === 'string' && value.trim(), `empty translation: ${key}`);
    const owners = Object.entries(modules).filter(([, data]) => Object.hasOwn(data, key)).map(([name]) => name);
    assert.deepEqual(owners, ['worldBoardHotkeys.json'], `duplicate dictionary key ${key}`);
    const built = buildDictionary({ worldBoardHotkeys: own });
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
      assert.ok(translateString(key, lang, built), `${key} (${lang})`);
    }
  }
  assert.ok(translateString('キーボード割当（任意）', 'en', buildDictionary({ worldBoardHotkeys: own }))?.includes('Keyboard'));
});

test('world board hotkeys: keyboard handler removes old global L/A/I/M shortcuts and guards editable/modal/modifier states', () => {
  const shortcuts = read('src/hooks/useShortcuts.ts');
  assert.doesNotMatch(shortcuts, /toggleSubTab/);
  assert.doesNotMatch(shortcuts, /lower\s*===\s*['"](?:a|l)['"]/);
  assert.doesNotMatch(shortcuts, /toggleSubTab\(['"](?:map|inv|app|look)['"]\)/);
  assert.match(shortcuts, /findBoardForHotkey/);
  assert.match(shortcuts, /extractWorldManifest/);
  assert.match(shortcuts, /shiftKey/);
  assert.match(shortcuts, /INPUT|input/);
  assert.match(shortcuts, /TEXTAREA|textarea/);
  assert.match(shortcuts, /SELECT|select/);
  assert.match(shortcuts, /isContentEditable|contenteditable/);
  assert.match(shortcuts, /byobu-floating-pane/);
  assert.match(shortcuts, /overlayMode/);
  assert.match(shortcuts, /aria-modal/);
});

test('world board hotkeys: editor exposes selector/wiring and Settings help no longer advertises global M/I/A/L', () => {
  const modal = read('src/components/WorldBoardEditorModal.tsx');
  const settings = read('src/components/SettingsModal.tsx');
  assert.match(modal, /data-world-board-hotkey/);
  assert.match(modal, /assignBoardHotkey/);
  assert.ok(modal.includes('キーボード割当（任意）'));
  assert.ok(modal.includes('なし（未割当）'));
  assert.doesNotMatch(settings, /M, I, A, L/);
  assert.doesNotMatch(settings, /地図・所持品・アプリ・外見/);
  assert.ok(settings.includes('割当ボード（世界編集）'));
});

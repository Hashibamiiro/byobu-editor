import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buttonVisibleOnSurface,
  collectEngineAssetRefs,
  evalWorldCondition,
  formatWorldActionText,
  isOptionLocked,
  MAX_BYOBU_ENGINE_LUA_BYTES,
  replayWorldStateWithManual,
  sanitizeByobuEngineManifest,
  sanitizeWorldManifest,
} from '../src/core/interactiveBoard.ts';
import { assetUsages } from '../src/core/assetTrashModel.ts';
import { optionalImages } from '../src/core/packed.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Phase 5.0: WorldCondition supports flagValue: false, all (AND), and not', () => {
  const state = {
    axes: { pose: 'sit', outfit: 'uniform' },
    location: 'library',
    flags: { met: true, locked_out: false },
    statusValues: { mood: 'happy' },
  };

  assert.equal(evalWorldCondition({ flag: 'met' }, state), true);
  assert.equal(evalWorldCondition({ flag: 'locked_out', flagValue: false }, state), true);
  assert.equal(evalWorldCondition({ flag: 'never_set', flagValue: false }, state), true);
  assert.equal(evalWorldCondition({ flag: 'met', flagValue: false }, state), false);

  assert.equal(
    evalWorldCondition(
      {
        all: [
          { axisId: 'pose', optionId: 'sit' },
          { location: 'library' },
          { not: { flag: 'locked_out' } },
        ],
      },
      state,
    ),
    true,
  );
  assert.equal(
    evalWorldCondition(
      {
        all: [
          { axisId: 'pose', optionId: 'sit' },
          { not: { flag: 'met' } },
        ],
      },
      state,
    ),
    false,
  );
});

test('Phase 5.0: isOptionLocked honors static locked, lockedWhen, and disabledWhen', () => {
  const state = {
    axes: { mood: 'tired' },
    location: 'home',
    flags: { vip: false },
    statusValues: {},
  };

  assert.equal(isOptionLocked({ id: 'a', label: 'A', locked: true }, state), true);
  assert.equal(
    isOptionLocked({ id: 'b', label: 'B', lockedWhen: { not: { flag: 'vip' } } }, state),
    true,
  );
  assert.equal(
    isOptionLocked({ id: 'c', label: 'C', disabledWhen: { axisId: 'mood', optionId: 'tired' } }, state),
    true,
  );
  assert.equal(
    isOptionLocked({ id: 'd', label: 'D', lockedWhen: { flag: 'vip' } }, state),
    false,
  );
});

test('Phase 5.0: sanitizeWorldManifest preserves axis.visibleWhen, option.lockedWhen/disabledWhen, and buttons', () => {
  const manifest = sanitizeWorldManifest({
    version: 2,
    axes: [
      {
        id: 'pose',
        label: '姿勢',
        target: 'stage',
        applyMode: 'confirm',
        dock: 'left',
        visibleWhen: { not: { flag: 'hidden_ui' } },
        options: [
          {
            id: 'stand',
            label: '立つ',
            actionText: '{location}で{axis:pose}になる',
            lockedWhen: { flag: 'exhausted' },
            disabledWhen: { all: [{ flag: 'injured' }, { location: 'field' }] },
            lockReason: '体力不足',
          },
        ],
      },
    ],
    buttons: [
      {
        id: 'rest',
        label: '休む',
        dock: 'right',
        surfaces: ['stage', 'boards'],
        visibleWhen: { flag: 'can_rest' },
        disabledWhen: { flag: 'in_combat' },
        disabledReason: '戦闘中は不可',
        actionText: '{location}で休む（体力:{stat:hp}）',
        clearPending: true,
      },
      {
        id: 'rest', // duplicate id should be skipped
        label: '重複',
      },
    ],
  });

  assert.equal(manifest.axes.length, 1);
  assert.deepEqual(manifest.axes[0].visibleWhen, { not: { flag: 'hidden_ui' } });
  assert.deepEqual(manifest.axes[0].options[0].lockedWhen, { flag: 'exhausted' });
  assert.deepEqual(manifest.axes[0].options[0].disabledWhen, {
    all: [{ flag: 'injured' }, { location: 'field' }],
  });

  assert.equal(manifest.buttons?.length, 1);
  assert.equal(manifest.buttons?.[0].id, 'rest');
  assert.equal(manifest.buttons?.[0].dock, 'right');
  assert.equal(manifest.buttons?.[0].clearPending, true);
  assert.equal(buttonVisibleOnSurface(manifest.buttons[0], 'stage'), true);
  assert.equal(buttonVisibleOnSurface(manifest.buttons[0], 'board:map1'), true);
  assert.equal(buttonVisibleOnSurface(manifest.buttons[0], 'cutin'), false);
});

test('Phase 5.0: formatWorldActionText performs single-pass placeholder expansion', () => {
  const expanded = formatWorldActionText(
    '場所={location} / 姿勢={axis:pose} / 衣装={{outfit}} / 体力={stat:hp} / 未知={unknown}',
    {
      axes: { pose: 'sit', outfit: 'maid' },
      axisLabels: { pose: '{stat:hp}', outfit: 'メイド服' }, // must NOT be re-expanded
      location: 'salon',
      locationLabel: '談話室',
      stats: { hp: '100' },
    },
  );
  assert.equal(
    expanded,
    '場所=談話室 / 姿勢={stat:hp} / 衣装=メイド服 / 体力=100 / 未知={unknown}',
  );
});

test('Phase 5.0: replayWorldStateWithManual interleaves manual events and LLM snapshots chronologically', () => {
  const world = {
    version: 2,
    axes: [
      {
        id: 'outfit',
        label: '衣装',
        target: 'stage',
        applyMode: 'confirm',
        options: [
          { id: 'casual', label: '私服' },
          { id: 'dress', label: 'ドレス' },
          { id: 'pajama', label: 'パジャマ' },
        ],
      },
      {
        id: 'time',
        label: '時間',
        target: 'stage',
        applyMode: 'immediate',
        options: [
          { id: 'morning', label: '朝' },
          { id: 'night', label: '夜' },
        ],
      },
    ],
  };

  const messages = [
    { id: 'm1', role: 'user', data: '着替えて' },
    // Untagged reply: should preserve manual outfit='dress' set before m1
    { id: 'm2', role: 'char', activeSwipe: 0, stageSnapshots: [{}] },
    { id: 'm3', role: 'user', data: '夜にしよう' },
    // Explicit LLM tag overrides outfit to 'pajama', while manual time='night' set after m2 remains
    { id: 'm4', role: 'char', activeSwipe: 0, stageSnapshots: [{ axes: { outfit: 'pajama' } }] },
  ];

  const manualEvents = [
    { atMessageId: null, axes: { outfit: 'dress', bogus: 'x' }, createdAt: 100 },
    { atMessageId: 'm2', axes: { time: 'night' }, createdAt: 200 },
  ];

  const replayed = replayWorldStateWithManual(world, messages, manualEvents);
  assert.deepEqual(replayed.axes, { outfit: 'pajama', time: 'night' });

  // Newer manual event after m4 overrides m4's LLM tag
  const replayed2 = replayWorldStateWithManual(world, messages, [
    ...manualEvents,
    { atMessageId: 'm4', axes: { outfit: 'casual' }, createdAt: 300 },
  ]);
  assert.deepEqual(replayed2.axes, { outfit: 'casual', time: 'night' });
});

test('Phase 5.0: sanitizeByobuEngineManifest enforces api=1, 512KB limit, and wires asset protection/export', () => {
  assert.equal(sanitizeByobuEngineManifest(null), null);
  assert.equal(sanitizeByobuEngineManifest({ api: 2, lua: 'return 1' }), null);
  assert.equal(sanitizeByobuEngineManifest({ api: 1, lua: '   ' }), null);
  assert.equal(
    sanitizeByobuEngineManifest({ api: 1, lua: 'a'.repeat(MAX_BYOBU_ENGINE_LUA_BYTES + 1) }),
    null,
  );

  const eng = sanitizeByobuEngineManifest({
    api: 1,
    lua: 'function onOutput() end',
    assets: ['cg_secret_01.png', 'cg_secret_01.png', 'se_bell.mp3'],
  });
  assert.ok(eng);
  assert.deepEqual(eng.assets, ['cg_secret_01.png', 'se_bell.mp3']);
  assert.equal(collectEngineAssetRefs(eng).length, 2);

  // Trash protection via assetUsages
  const card = {
    data: {
      extensions: {
        byobuEngine: eng,
      },
    },
  };
  const usages = assetUsages(card);
  assert.deepEqual(usages.get('cg_secret_01.png'), ['エンジン参照素材']);
  assert.deepEqual(usages.get('se_bell.mp3'), ['エンジン参照素材']);

  // Export bundling via optionalImages (referenced engine assets must NOT be marked optional)
  const opts = optionalImages(
    [
      { name: 'cg_secret_01.png', mime: 'image/png' },
      { name: 'unused.png', mime: 'image/png' },
    ],
    [],
    { cast: {}, lines: [] },
    undefined,
    true,
    undefined,
    eng,
  );
  assert.deepEqual(opts, ['unused.png']);
});

test('Phase 5.0: store and WorldAxisBar wiring checks', () => {
  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  assert.match(storeSrc, /replayWorldStateWithManual/);
  assert.match(storeSrc, /worldManualEvents/);
  assert.match(storeSrc, /confirmAllWorldAxes/);

  const axisBarSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'),
    'utf8',
  );
  assert.match(axisBarSrc, /allPendingAxes/);
  assert.match(axisBarSrc, /isOptionLocked/);
  assert.match(axisBarSrc, /formatWorldActionText/);
  assert.match(axisBarSrc, /data-world-button=/);
  assert.match(axisBarSrc, /confirmAllWorldAxes/);
});

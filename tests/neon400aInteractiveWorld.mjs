import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  axisVisibleOnSurface,
  clearAllBoardAutoSendConsent,
  collectWorldImageRefs,
  evalWorldCondition,
  extractWorldManifest,
  formatCardBoardActionText,
  formatPinBoardActionText,
  getBoardAutoSendConsent,
  pruneBoardAutoSendConsent,
  replayWorldStateFromSnapshots,
  sanitizeWorldManifest,
  setBoardAutoSendConsent,
  validateWorldSnapshotUpdates,
} from '../src/core/interactiveBoard.ts';
import { assetUsages, guessMimeForName, imageMimeFromBytes } from '../src/core/assetTrashModel.ts';
import { batchKindForFile } from '../src/core/batchAssign.ts';
import { optionalImages } from '../src/core/packed.ts';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { applyRegexRules, detectUnsafeRegexPattern, detectUnsafeReplacement } from '../src/core/regexEngine.ts';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function makeMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('Phase 4.0a: interactiveBoard sanitizes axes, pin boards, coordinates, status items, and roster notes', () => {
  const manifest = sanitizeWorldManifest({
    version: 2,
    axes: [
      {
        id: 'outfit',
        label: '服装',
        target: 'character',
        applyMode: 'confirm',
        options: [
          { id: 'robe', label: '法衣', image: 'char_robe' },
          { id: 'bride', label: '花嫁', locked: true, lockReason: '好感度3で解放' },
        ],
      },
    ],
    boards: [
      {
        id: 'map',
        label: '地図',
        backgroundImage: 'city_map',
        pins: [
          { id: 'tower', label: '時計塔', x: 150, y: -20, description: '六時の鐘が鳴る場所' },
          { id: 'cafe', label: 'カフェ', x: 42.34, y: 61.89 },
        ],
        timeOptions: ['10:00', '18:00'],
        actionOptions: ['会いに行く', '調べる'],
      },
    ],
    statusItems: [{ id: 'day', label: '日時', value: '5月12日 18:20' }],
    rosterNotes: { rubi: { role: '時計塔の番人', profile: '元気な案内役', tags: ['明るい', '鍵'] } },
  });

  assert.equal(manifest.version, 2);
  assert.equal(manifest.axes.length, 1);
  assert.equal(manifest.axes[0].applyMode, 'confirm');
  assert.equal(manifest.axes[0].options[1].locked, true);
  assert.equal(manifest.boards.length, 1);
  // Coordinates clamped to [0, 100]
  assert.equal(manifest.boards[0].pins[0].x, 100);
  assert.equal(manifest.boards[0].pins[0].y, 0);
  assert.equal(manifest.boards[0].pins[1].x, 42.3);
  assert.equal(manifest.rosterNotes?.rubi?.role, '時計塔の番人');

  const extracted = extractWorldManifest({ data: { extensions: { byobuWorld: manifest } } });
  assert.equal(extracted.boards[0].pins.length, 2);

  const text = formatPinBoardActionText({
    board: manifest.boards[0],
    pin: manifest.boards[0].pins[0],
    time: '10:00',
    action: '会いに行く',
    target: 'ロッビア',
  });
  assert.equal(text, '10:00に「時計塔」へ行き、ロッビアと会いに行く。');
});

test('Phase 4.0a: per-work board auto-send consent defaults OFF (safe draft insert) and cleans up on delete/prune', () => {
  const st = makeMemoryStorage();
  assert.equal(getBoardAutoSendConsent('work-a', st), false);

  setBoardAutoSendConsent('work-a', true, st);
  setBoardAutoSendConsent('work-b', true, st);
  assert.equal(getBoardAutoSendConsent('work-a', st), true);
  assert.equal(getBoardAutoSendConsent('work-b', st), true);

  pruneBoardAutoSendConsent(new Set(['work-a']), st);
  assert.equal(getBoardAutoSendConsent('work-a', st), true);
  assert.equal(getBoardAutoSendConsent('work-b', st), false);

  clearAllBoardAutoSendConsent(st);
  assert.equal(getBoardAutoSendConsent('work-a', st), false);
});

test('Phase 4.0a: parseChatReply extracts [[byobu:axis=...]] and [[byobu:loc=...]] into stageSnapshot and strips tags from display', () => {
  const script = {
    cast: {
      rubi: { name: 'ロッビア', slot: 1, voice: 'v1', expressions: { normal: 'r_n', happy: 'r_h' } },
    },
  };
  const parsed = parseChatReply(
    '[[byobu:loc=tower]][[byobu:axis=outfit:robe]]\n[ロッビア:happy] 「時計塔に着いたよ！」',
    script,
  );
  assert.equal(parsed.stageSnapshot.location, 'tower');
  assert.deepEqual(parsed.stageSnapshot.axes, { outfit: 'robe' });
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].text, '「時計塔に着いたよ！」');
  assert.ok(!parsed.lines[0].text.includes('[[byobu:'));
});

test('Phase 4.0a wiring: seamless layout, RosterPanel, WorldStatusBar, InteractiveBoardView, WorldAxisBar, and safe composer draft handoff', () => {
  const appSrc = read('src/App.tsx');
  const paneSrc = read('src/components/RightPane/VisualPane.tsx');
  const compSrc = read('src/components/LeftPane/ChatComposer.tsx');
  const boardSrc = read('src/components/RightPane/InteractiveBoardView.tsx');
  const storeSrc = read('src/store/useViewerStore.ts');

  assert.ok(appSrc.includes('data-seamless={layout.seamless}'));
  assert.ok(appSrc.includes('<RosterPanel />'));
  assert.ok(appSrc.includes('<WorldStatusBar />'));
  assert.ok(appSrc.includes('WorldBoardEditorFeature'));
  assert.ok(paneSrc.includes('<InteractiveBoardView />'));
  assert.ok(paneSrc.includes('<WorldAxisBar'));
  assert.ok(compSrc.includes('pendingComposerDraft'));
  assert.ok(boardSrc.includes('data-board-autosend-checkbox'));
  assert.ok(boardSrc.includes('自己責任'));
  assert.ok(storeSrc.includes('dispatchBoardAction'));
  assert.ok(storeSrc.includes('saveWorldManifest'));
  assert.ok(storeSrc.includes('addImageAsset'));
});

test('Phase 3.1.3 review fixes: regexEngine /u surrogate zero-width, native $10/$01/$<name>, Fibonacci ReDoS, and anchor delimiter guard', () => {
  // DeepSeek K1: /u + zero-width match before UTF-16 surrogate pair must advance by code point (+2), not split surrogate
  const zwRes = applyRegexRules(
    '😀abc',
    [{ id: 'k1', name: 'zw', enabled: true, pattern: '^\\s*', flags: 'gu', replacement: '-', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(zwRes, '-😀abc');

  const zwEvery = applyRegexRules(
    '😀a',
    [{ id: 'k1b', name: 'zw2', enabled: true, pattern: '(?:)', flags: 'gu', replacement: '|', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(zwEvery, '|😀|a|');

  // DeepSeek K3 / Neon P3-1 / Astra P2: JS native replacement semantics for $10, $01, $<name>
  const r10 = applyRegexRules(
    'abc',
    [{ id: 'k3a', name: 'r10', enabled: true, pattern: '(a)', flags: 'g', replacement: '$10', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(r10, 'a0bc');

  const r01 = applyRegexRules(
    'abc',
    [{ id: 'k3b', name: 'r01', enabled: true, pattern: '(a)', flags: 'g', replacement: '$01', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(r01, 'abc');

  const rNamedMissing = applyRegexRules(
    'abc',
    [{ id: 'k3c', name: 'rn', enabled: true, pattern: '(a)', flags: 'g', replacement: '$<foo>', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(rNamedMissing, '$<foo>bc');

  const rNamedHit = applyRegexRules(
    'abc',
    [{ id: 'k3d', name: 'rnh', enabled: true, pattern: '(?<ch>a)', flags: 'g', replacement: '[$<ch>]', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(rNamedHit, '[a]bc');

  // Neon P2-1 & 4-reviewer review: Fibonacci-type overlapping optional repetition must be rejected
  for (const [pat, flags] of [
    ['(?:aa?)+$', 'g'],
    ['(?:a?a)+$', 'g'],
    ['(?:\\d\\d?)+$', 'g'],
    ['(?:\\d?\\d)+$', 'g'],
    ['(?:[a-z][a-z]?)+$', 'g'],
    ['(?:aA?)+$', 'gi'],
    ['(?:a\\w?)+$', 'g'],
    ['(?:a(?:a)?)+$', 'g'],
    ['((?:aa?))+$', 'g'],
    ['(?:(?:aa?))+$', 'g'],
    ['(?:a(?:a?))+$', 'g'],
    ['(?:(?:a?)(?:a))+$', 'g'],
    ['(?:(?:a)(?:a?))+$', 'g'],
  ]) {
    assert.ok(detectUnsafeRegexPattern(pat, flags) !== null, `expected reject: ${pat}`);
  }
  // Benign linear patterns must remain allowed
  for (const [pat, flags] of [
    ['(?:a\\\\?)+$', 'g'],
    ['(?:\\r?\\n)*', 'g'],
    ['(?:-?\\d)+', 'g'],
    ['(?:aa?){2}$', 'g'],
  ]) {
    assert.equal(detectUnsafeRegexPattern(pat, flags), null, `expected allow: ${pat}`);
  }

  // Zero-padded $01 must be counted in detectUnsafeReplacement
  assert.ok(detectUnsafeReplacement('$01$01$01') !== null);
  assert.ok(detectUnsafeReplacement('$01$1$1') !== null);

  // Empty named backref $<> with named group matches JS native empty string
  const rEmptyNamed = applyRegexRules(
    'abc',
    [{ id: 'r_en', name: 'ren', enabled: true, pattern: '(?<ch>a)', flags: 'g', replacement: '[$<>]', scopes: ['display'], order: 0 }],
    'display',
  );
  assert.equal(rEmptyNamed, '[]bc');

  // Helium #4: anchor ^/$ must not be treated as a safe delimiter in isDelimiterSeparatedSafeGroup
  assert.ok(detectUnsafeRegexPattern('(?:^[^^]+)+$', 'g') !== null);
});

test('Phase 4.0a-r2: byobuWorld image refs protected in assetUsages & optionalImages, snapshot validation blocks locked/unknown, and manifest clamps bounds', () => {
  const world = sanitizeWorldManifest({
    version: 2,
    axes: [
      {
        id: 'outfit',
        label: '服装',
        options: [
          { id: 'robe', label: '法衣', image: 'img_robe.png' },
          { id: 'bride', label: '花嫁', image: 'img_bride.png', locked: true },
        ],
      },
    ],
    boards: [
      {
        id: 'map',
        label: '地図',
        backgroundImage: 'map_bg.png',
        pins: [
          { id: 'tower', label: '時計塔', previewImage: 'pin_tower.png', x: null, y: undefined },
        ],
      },
    ],
    statusItems: [],
    rosterNotes: {
      __proto__: { role: 'evil' },
      constructor: { role: 'evil2' },
      rubi: { role: '案内役', profile: 'x'.repeat(2000) },
    },
  });

  // null/undefined coordinate falls back to 50 (not 0)
  assert.equal(world.boards[0].pins[0].x, 50);
  assert.equal(world.boards[0].pins[0].y, 50);
  // rosterNotes blocks __proto__ and clamps profile length. A memo of a legacy actor whose id is
  // literally `constructor` is plain own data and must not be lost on save (r5 review).
  assert.equal(Object.getPrototypeOf(world.rosterNotes), Object.prototype);
  assert.equal(Object.hasOwn(world.rosterNotes, '__proto__'), false);
  assert.equal(({}).role, undefined);
  assert.deepEqual(Object.getOwnPropertyDescriptor(world.rosterNotes, 'constructor').value, { role: 'evil2' });
  assert.equal(world.rosterNotes.rubi.profile.length, 1000);

  // collectWorldImageRefs + assetUsages + optionalImages protect all 4 world images
  const refs = collectWorldImageRefs(world).map((r) => r.asset);
  assert.deepEqual(refs.sort(), ['img_bride.png', 'img_robe.png', 'map_bg.png', 'pin_tower.png']);

  const card = { data: { extensions: { byobu: { cast: {}, lines: [] }, byobuWorld: world } } };
  const usageMap = assetUsages(card);
  assert.ok(usageMap.has('map_bg.png'));
  assert.ok(usageMap.has('pin_tower.png'));
  assert.ok(usageMap.has('img_robe.png'));

  const opt = optionalImages(
    [
      { name: 'map_bg.png', mime: 'image/png' },
      { name: 'pin_tower.png', mime: 'image/png' },
      { name: 'unused.png', mime: 'image/png' },
    ],
    [],
    { cast: {}, lines: [] },
    undefined,
    true,
    world,
  );
  assert.deepEqual(opt, ['unused.png']);

  // validateWorldSnapshotUpdates accepts unlocked/known and rejects locked/unknown/__proto__
  const v = validateWorldSnapshotUpdates(world, {
    axes: { outfit: 'bride', __proto__: 'x', unknown: 'y' },
    location: 'tower',
  });
  assert.deepEqual(v.axes, {});
  assert.equal(v.location, 'tower');

  const v2 = validateWorldSnapshotUpdates(world, {
    axes: { outfit: 'robe' },
    location: 'nonexistent',
  });
  assert.deepEqual(v2.axes, { outfit: 'robe' });
  assert.equal(v2.location, undefined);
});

test('Phase 4.0a polish & 3.1.3 hardening wiring: floating panes, pin drag, image upload, user import, sequential TTS, seamless fixes, and black-flash fix', () => {
  const appSrc = read('src/App.tsx');
  const paneSrc = read('src/components/RightPane/VisualPane.tsx');
  const chatSrc = read('src/components/LeftPane/ChatStream.tsx');
  const modalSrc = read('src/components/WorldBoardEditorModal.tsx');
  const assetsSrc = read('src/components/RightPane/SoundAssets.tsx');
  const cssSrc = read('src/styles/interactiveWorld.css');
  const imgSrc = read('src/components/AssetImg.tsx');
  const tabsSrc = read('src/components/LlmPhase31Tabs.tsx');
  const storeSrc = read('src/store/useViewerStore.ts');

  // FloatingPane for WorldBoardEditor, SoundAssets, and CastManager
  assert.ok(modalSrc.includes('FloatingPane'));
  assert.ok(modalSrc.includes('defaultSide="right"'));
  assert.ok(modalSrc.includes('handlePinPointerDown'));
  assert.ok(modalSrc.includes('handlePinPointerMove'));
  assert.ok(modalSrc.includes('data-world-upload-bg'));
  assert.ok(assetsSrc.includes('data-asset-add-image'));
  assert.ok(appSrc.includes('title="素材管理"'));
  assert.ok(appSrc.includes('title="人物管理"'));
  assert.ok(appSrc.includes('clampSeamlessRect'));
  assert.ok(appSrc.includes('data-seamless-resize-top'));
  assert.ok(appSrc.includes('data-seamless-resize-br'));

  // Hide WorldAxisBar during direction editing
  assert.ok(paneSrc.includes('directionEditing'));
  assert.ok(paneSrc.includes('data-axis-edit-toggle'));

  // Seamless settings click-offset fix, side-split guard, top resize z-index > header, map canvas & themed close/scrollbars
  assert.ok(cssSrc.includes("html[data-split='side'] .byobu-shell[data-seamless='true'] > .settings-shade"));
  assert.ok(cssSrc.includes('z-index: 85 !important'));
  assert.ok(cssSrc.includes('z-index: 5020'));
  assert.ok(cssSrc.includes('.byobu-board-map-canvas'));
  assert.ok(cssSrc.includes('.seamless-resize-top'));
  assert.ok(cssSrc.includes('.seamless-resize-br'));
  assert.ok(cssSrc.includes('.byobu-floating-actions .byobu-icon-button'));
  assert.ok(cssSrc.includes('::-webkit-scrollbar-thumb'));

  // FloatingPane keeps children mounted when minimized & InteractiveBoardView syncs storage + passes allowAutoSend
  const floatSrc = read('src/components/FloatingPane.tsx');
  const boardSrc = read('src/components/RightPane/InteractiveBoardView.tsx');
  assert.ok(floatSrc.includes('hidden={displayMinimized}'));
  assert.ok(boardSrc.includes("addEventListener('storage'"));
  assert.ok(boardSrc.includes('allowAutoSend: autoSend'));
  // Escape goes through the window stack, which yields it to the settings in front.
  assert.match(modalSrc, /<FloatingPane[\s\S]*?onEscape=\{escape\}/);
  assert.match(read('src/components/floatingStack.ts'), /EXTERNAL_MODAL_SELECTOR = '\.settings-shade/);
  assert.ok(modalSrc.includes('data-world-add-axis-opt'));
  assert.ok(storeSrc.includes('primaryKeys()'));
  assert.ok(storeSrc.includes('createImageBitmap'));

  // Minimal audio dock toggle, user message script import & true sequential TTS playback
  assert.ok(chatSrc.includes('data-audio-dock-minimal-toggle'));
  assert.ok(chatSrc.includes('audio-dock--minimal'));
  assert.ok(chatSrc.includes('data-user-import-btn'));
  assert.ok(chatSrc.includes('<ChatReplyPlay'));
  assert.ok(chatSrc.includes('parsed.lines.length > 0'));

  // Sync cached URL in AssetImg to eliminate 1-frame black flash on remount
  assert.ok(imgSrc.includes('syncCached'));

  // Phase 3.1.3 review hardening in tabs & store
  assert.ok(tabsSrc.includes('pendingGlobalTimerRef'));
  assert.ok(storeSrc.includes('get().activeCartridge?.id !== cart.id'));

  // 4.0a-r2 polish checks
  const statusSrc = read('src/components/LeftPane/WorldStatusBar.tsx');
  const castCss = read('src/components/RightPane/castManager.css');
  assert.ok(statusSrc.includes('boardEditorDirty'));
  assert.match(castCss, /\.cast-manager-head \.byobu-icon-button\[data-cast-head-close\]\s*\{\s*display:\s*none/);
  assert.ok(!castCss.includes("[aria-label='人物管理を閉じる']"));
  assert.ok(cssSrc.includes('z-index: 55;'));
  assert.ok(cssSrc.includes('width: calc(100% * var(--byobu-map-zoom, 1))'));
  assert.ok(cssSrc.includes('@media (min-width: 700px)'));
  assert.ok(paneSrc.includes("effectiveStyle === 'cut'"));
  assert.ok(modalSrc.includes('data-world-editor-zoom'));
});

test('Phase 4.0b: card-list boards, visibleWhen evaluation, flag/stat chat tags, and cumulative session replay', () => {
  const world = sanitizeWorldManifest({
    version: 2,
    axes: [
      {
        id: 'outfit',
        label: '服装',
        options: [
          { id: 'robe', label: '法衣' },
          { id: 'bride', label: '花嫁', locked: true },
        ],
      },
    ],
    boards: [
      {
        id: 'map',
        label: '地図',
        backgroundImage: 'map.png',
        pins: [{ id: 'tower', label: '時計塔', x: 30, y: 40 }],
      },
      {
        id: 'inv',
        label: '持ち物',
        kind: 'cards',
        backgroundImage: '',
        pins: [],
        cards: [
          {
            id: 'key',
            title: '星の鍵',
            subtitle: '貴重品',
            badge: 'x1',
            image: 'item_key.png',
            tags: ['鍵', '重要'],
            actionText: '「{title}」（{subtitle}）を取り出す。',
            visibleWhen: { flag: 'found_key', statusId: 'affection', min: 2 },
          },
        ],
      },
    ],
    statusItems: [{ id: 'affection', label: '好感度', value: '1', kind: 'gauge', max: 5 }],
  });

  // Card image is included in collectWorldImageRefs for packAudio / assetTrash protection
  const refs = collectWorldImageRefs(world).map((r) => r.asset);
  assert.ok(refs.includes('item_key.png'));

  // Card action text formats safely in a single pass
  const card = world.boards[1].cards[0];
  assert.equal(formatCardBoardActionText(world.boards[1], card), '「星の鍵」（貴重品）を取り出す。');

  // visibleWhen evaluates AND across flag + status min
  assert.equal(
    evalWorldCondition(card.visibleWhen, {
      axes: {},
      location: null,
      flags: { found_key: true },
      statusValues: { affection: '1' },
    }),
    false,
  );
  assert.equal(
    evalWorldCondition(card.visibleWhen, {
      axes: {},
      location: null,
      flags: { found_key: true },
      statusValues: { affection: '3' },
    }),
    true,
  );

  // parseChatReply extracts [[byobu:flag=...]] and [[byobu:stat=...]] and strips them from display
  const parsed = parseChatReply(
    '[[byobu:loc=tower]][[byobu:axis=outfit:robe]][[byobu:flag=found_key:on]][[byobu:stat=affection:3]]\n鍵を見つけた。',
    { cast: {} },
  );
  assert.deepEqual(parsed.stageSnapshot.flags, { found_key: true });
  assert.deepEqual(parsed.stageSnapshot.stats, { affection: '3' });
  assert.equal(parsed.lines[0].text, '鍵を見つけた。');

  // replayWorldStateFromSnapshots preserves state across later tag-free replies and blocks locked options
  const replayed = replayWorldStateFromSnapshots(world, [
    parsed.stageSnapshot,
    { axes: { outfit: 'bride' }, location: 'invalid_pin', flags: {}, stats: { unknown_stat: '99' } },
    { emotions: {} }, // tag-free reply
  ]);
  assert.deepEqual(replayed.axes, { outfit: 'robe' });
  assert.equal(replayed.location, 'tower');
  assert.deepEqual(replayed.flags, { found_key: true });
  assert.deepEqual(replayed.stats, { affection: '3' });
});

test('Phase 4.0b extended: axis surface/dock/hover placement, map zoom, card/list toggle, and tablet stack clamp', () => {
  const world = sanitizeWorldManifest({
    version: 2,
    axes: [
      { id: 'default_ax', label: '既定', options: [{ id: 'a', label: 'A' }] },
      {
        id: 'cutin_ax',
        label: '行動',
        dock: 'left',
        reveal: 'hover',
        surfaces: ['cutin', 'board:map'],
        options: [{ id: 'act', label: '攻撃' }],
      },
      {
        id: 'all_boards_ax',
        label: '共通メニュー',
        dock: 'right',
        surfaces: ['boards'],
        options: [{ id: 'menu', label: 'メニュー' }],
      },
    ],
    boards: [
      { id: 'inv', label: '持ち物', kind: 'cards', defaultLayout: 'list', backgroundImage: '', pins: [], cards: [] },
    ],
    statusItems: [],
  });

  assert.equal(world.axes[1].dock, 'left');
  assert.equal(world.axes[1].reveal, 'hover');
  assert.deepEqual(world.axes[1].surfaces, ['cutin', 'board:map']);
  assert.equal(world.boards[0].defaultLayout, 'list');

  assert.equal(axisVisibleOnSurface(world.axes[0], 'stage'), true);
  assert.equal(axisVisibleOnSurface(world.axes[0], 'solo'), true);
  assert.equal(axisVisibleOnSurface(world.axes[0], 'cutin'), false);
  assert.equal(axisVisibleOnSurface(world.axes[1], 'cutin'), true);
  assert.equal(axisVisibleOnSurface(world.axes[1], 'board:map'), true);
  assert.equal(axisVisibleOnSurface(world.axes[1], 'board:inv'), false);
  assert.equal(axisVisibleOnSurface(world.axes[2], 'board:inv'), true);

  const floatSrc = read('src/components/FloatingPane.tsx');
  const boardSrc = read('src/components/RightPane/InteractiveBoardView.tsx');
  const axisSrc = read('src/components/RightPane/WorldAxisBar.tsx');
  const modalSrc = read('src/components/WorldBoardEditorModal.tsx');
  assert.ok(floatSrc.includes("belowTools ? Math.max(58, Math.min(tools + 6, window.innerHeight - 180)) : 8"));
  assert.ok(boardSrc.includes('data-map-zoom-controls'));
  assert.ok(boardSrc.includes('data-card-layout-btn'));
  assert.ok(axisSrc.includes("renderDock('left')"));
  assert.ok(axisSrc.includes("renderDock('right')"));
  assert.ok(axisSrc.includes('byobu-axis-bar--hover'));
  assert.ok(modalSrc.includes('data-world-axis-dock'));
  assert.ok(modalSrc.includes('data-world-axis-reveal'));
  assert.ok(modalSrc.includes('data-world-board-default-layout'));
});

test('AVIF image support: ISO BMFF ftyp brand detection, MP4 rejection, MIME & batch kind mapping', () => {
  const ascii = (s) => [...s].map((c) => c.charCodeAt(0));
  const ftypBox = (major, compat = []) => {
    const size = 16 + compat.length * 4;
    return new Uint8Array([
      (size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff,
      ...ascii('ftyp'),
      ...ascii(major),
      0, 0, 0, 0,
      ...compat.flatMap(ascii),
    ]);
  };

  assert.equal(imageMimeFromBytes(ftypBox('avif', ['avif', 'mif1'])), 'image/avif');
  assert.equal(imageMimeFromBytes(ftypBox('mif1', ['miaf', 'avif'])), 'image/avif');
  assert.equal(imageMimeFromBytes(ftypBox('avis', ['msf1', 'avis'])), 'image/avif');
  // MP4 video ftyp must NOT be misclassified as AVIF
  assert.equal(imageMimeFromBytes(ftypBox('mp42', ['isom', 'mp42'])), '');
  assert.equal(imageMimeFromBytes(ftypBox('isom', ['iso2', 'avc1'])), '');

  assert.equal(guessMimeForName('portrait_01.avif'), 'image/avif');
  assert.equal(batchKindForFile('portrait_01.avif'), 'image');
});

test('Phase 4.0b review hardening: evalWorldCondition fail-closed/hasOwn, strict flag parsing, and UI/store wiring', () => {
  // Empty / whitespace status must NOT evaluate as 0
  assert.equal(
    evalWorldCondition(
      { statusId: 'hp', max: 50 },
      { axes: {}, location: null, flags: {}, statusValues: { hp: '' } },
    ),
    false,
  );
  assert.equal(
    evalWorldCondition(
      { statusId: 'hp', min: 0 },
      { axes: {}, location: null, flags: {}, statusValues: { hp: '   ' } },
    ),
    false,
  );
  // Prototype keys like toString must NOT pass as truthy flags
  assert.equal(
    evalWorldCondition(
      { flag: 'toString' },
      { axes: {}, location: null, flags: {}, statusValues: {} },
    ),
    false,
  );
  // Missing axis/statusId fails closed
  assert.equal(
    evalWorldCondition(
      { equals: 'x' },
      { axes: {}, location: null, flags: {}, statusValues: {} },
    ),
    false,
  );

  // Strict flag marker parsing: trailing colon or arbitrary words ignored
  const p = parseChatReply(
    '[[byobu:flag=bad:]][[byobu:flag=unknown:maybe]][[byobu:flag=ok:on]][[byobu:flag=off1:off]]\nテスト。',
    { cast: {} },
  );
  assert.deepEqual(p.stageSnapshot.flags, { ok: true, off1: false });

  // UI & store hardening wiring
  const boardSrc = read('src/components/RightPane/InteractiveBoardView.tsx');
  const axisSrc = read('src/components/RightPane/WorldAxisBar.tsx');
  const appSrc = read('src/App.tsx');
  const storeSrc = read('src/store/useViewerStore.ts');
  assert.ok(boardSrc.includes('{ passive: false }'));
  assert.ok(boardSrc.includes('activeCardTag'));
  assert.ok(boardSrc.includes('byobu-board-autosend-changed'));
  assert.ok(axisSrc.includes('byobu-board-autosend-changed'));
  assert.ok(axisSrc.includes('visibleOptByAxis'));
  assert.ok(appSrc.includes('const seamlessActive'));
  assert.ok(storeSrc.includes('options?.allowAutoSend === true'));
});

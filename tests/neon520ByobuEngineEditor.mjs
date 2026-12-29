import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ENGINE_TEMPLATES,
  extractAssetHintsFromLua,
} from '../src/core/byobuEngineTemplates.ts';
import { createSandboxedLuaRuntime } from '../src/core/byobuEngineRuntime.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Phase 5.2: built-in scene_composer template runs cleanly inside wasmoon Lua 5.4 sandbox', async () => {
  const tpl = ENGINE_TEMPLATES.find((t) => t.id === 'scene_composer');
  assert.ok(tpl);
  const rt = await createSandboxedLuaRuntime(tpl.lua);
  try {
    const baseCtx = {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: { pose: 'sit', mood: 'happy' },
      text: 'こんにちは',
      seed: 7,
    };

    const initRes = await rt.callHook('init', baseCtx);
    assert.equal(initRes.ok, true);
    assert.equal(initRes.statePatch?.vars?.turn_count, 0);

    const replyRes = await rt.callHook('on_reply', {
      ...baseCtx,
      state: { ...baseCtx.state, vars: { turn_count: 2 } },
    });
    assert.equal(replyRes.ok, true);
    assert.equal(replyRes.statePatch?.vars?.turn_count, 3);

    const confirmRes = await rt.callHook('confirm', baseCtx, baseCtx.pending);
    assert.equal(confirmRes.ok, true);
    assert.equal(confirmRes.text, '【行動確定】mood=happy / pose=sit');

    const btnRes = await rt.callHook('on_button', baseCtx, 'rest');
    assert.equal(btnRes.ok, true);
    assert.equal(btnRes.send, 'ボタン「rest」を実行する。');
    assert.equal(btnRes.clearPending, true);
  } finally {
    rt.close();
  }
});

test('Phase 5.2: built-in fuf_shim_starter template runs cleanly with FUF thin shim', async () => {
  const tpl = ENGINE_TEMPLATES.find((t) => t.id === 'fuf_shim_starter');
  assert.ok(tpl);
  const rt = await createSandboxedLuaRuntime(tpl.lua);
  try {
    const startRes = await rt.callFufHook('onStart', { vars: {}, messages: [] });
    assert.equal(startRes.ok, true);
    assert.equal(startRes.fufVars?.fuf_day, '1');

    const outRes = await rt.callFufHook('onOutput', {
      vars: startRes.fufVars,
      messages: [{ role: 'char', data: 'そして翌日になった。' }],
    });
    assert.equal(outRes.ok, true);
    assert.equal(outRes.fufVars?.fuf_day, '2');
    assert.deepEqual(outRes.fufEvents, [{ type: 'reloadDisplay' }]);

    const btnRes = await rt.callFufHook('onButtonClick', {
      vars: outRes.fufVars,
      messages: [],
      buttonCode: 'move_salon',
    });
    assert.equal(btnRes.ok, true);
    assert.deepEqual(btnRes.fufEvents, [
      { type: 'addChat', role: 'user', data: '【操作】move_salon' },
      { type: 'sendChat' },
    ]);
  } finally {
    rt.close();
  }
});

test('Phase 5.2: extractAssetHintsFromLua detects image/audio literals and filters by availableAssets', () => {
  const lua = `
    local a = "bg_room.png"
    local b = 'cg_event_01.webp'
    local c = "se_bell.mp3"
    local d = "not_in_work.png"
    local e = "bg_room.png"
  `;
  assert.deepEqual(
    extractAssetHintsFromLua(lua, ['bg_room.png', 'cg_event_01.webp', 'se_bell.mp3']),
    ['bg_room.png', 'cg_event_01.webp', 'se_bell.mp3'],
  );
  assert.deepEqual(extractAssetHintsFromLua(lua, []), [
    'bg_room.png',
    'cg_event_01.webp',
    'se_bell.mp3',
    'not_in_work.png',
  ]);
});

test('Phase 5.2: WorldBoardEditorModal, WorldEngineEditorTab, and store wiring checks', () => {
  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorldBoardEditorModal.tsx'), 'utf8');
  assert.match(modalSrc, /data-world-tab-engine/);
  assert.match(modalSrc, /data-world-add-button/);
  assert.match(modalSrc, /WorldEngineEditorTab/);
  assert.match(modalSrc, /saveEngineManifest/);

  const tabSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorldEngineEditorTab.tsx'), 'utf8');
  assert.match(tabSrc, /data-engine-lua-editor/);
  assert.match(tabSrc, /data-engine-test-run/);
  assert.match(tabSrc, /data-engine-scan-assets/);
  assert.match(tabSrc, /ENGINE_TEMPLATES/);

  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  assert.match(storeSrc, /saveEngineManifest:/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createSandboxedLuaRuntime } from '../src/core/byobuEngineRuntime.ts';
import { stripFufDisplayMarkers } from '../src/core/byobuEngineProtocol.ts';
import {
  replayWorldStateWithManual,
  validateWorldSnapshotUpdates,
} from '../src/core/interactiveBoard.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

test('Phase 5.4 (1)(3): sendChat(tid, text) preserves text arg and onButtonClick receives 3rd arg draft', async () => {
  const rt = await createSandboxedLuaRuntime(`
    function onButtonClick(tid, code, draft)
      print("FUF_BTN:" .. tostring(code) .. ":" .. tostring(draft))
      setChatVar(tid, "fuf_draft", tostring(draft or ""))
      sendChat(tid, "SENT:" .. tostring(code) .. ":" .. tostring(draft or ""))
    end
  `);
  try {
    const res = await rt.callFufHook('onButtonClick', {
      vars: {},
      messages: [],
      buttonCode: 'B_ACT_GO',
      draft: '下書きメモ',
    });
    assert.equal(res.ok, true);
    assert.equal(res.handled, true);
    assert.equal(res.fufVars?.fuf_draft, '下書きメモ');
    assert.deepEqual(res.fufEvents, [{ type: 'sendChat', data: 'SENT:B_ACT_GO:下書きメモ' }]);
    assert.deepEqual(res.logs, ['FUF_BTN:B_ACT_GO:下書きメモ']);
  } finally {
    rt.close();
  }
});

test('Phase 5.4 (4): validateWorldSnapshotUpdates and replayWorldStateWithManual preserve engine-provided options via extraOptions', () => {
  const world = {
    version: 2,
    axes: [
      {
        id: 'decl_ax',
        label: '宣言軸',
        target: 'stage',
        applyMode: 'confirm',
        options: [{ id: 'a', label: 'A' }],
      },
    ],
  };

  // Without extraOptions, engine-only option is rejected (existing fail-closed behavior)
  const vWithout = validateWorldSnapshotUpdates(world, { axes: { ax1: 'x', decl_ax: 'a' } });
  assert.deepEqual(vWithout.axes, { decl_ax: 'a' });

  // With extraOptions (from session.engineOptionIds), engine option survives replay
  const extraOptions = { ax1: ['x', 'y'] };
  const vWith = validateWorldSnapshotUpdates(
    world,
    { axes: { ax1: 'x', ax1_bad: 'z', __proto__: 'bad' } },
    { extraOptions },
  );
  assert.deepEqual(vWith.axes, { ax1: 'x' });

  const replayed = replayWorldStateWithManual(
    world,
    [{ id: 'm1', role: 'char', activeSwipe: 0, stageSnapshots: [{}] }],
    [{ atMessageId: null, axes: { ax1: 'x' }, createdAt: 100 }],
    { extraOptions },
  );
  assert.deepEqual(replayed.axes, { ax1: 'x' });
});

test('Phase 5.4 (6): stripFufDisplayMarkers removes <<act:...>> while keeping [[FUF]] and prose', () => {
  const raw = '「……ん」<<act:missionary:in>>\n<< ACT : cowgirl : out >>\n[[FUF]]';
  const cleaned = stripFufDisplayMarkers(raw);
  assert.equal(cleaned.includes('<<act'), false);
  assert.equal(cleaned.includes('<< ACT'), false);
  assert.equal(cleaned.includes('「……ん」'), true);
  assert.equal(cleaned.includes('[[FUF]]'), true);
});

test('Phase 5.4 (1)(2)(5)(6): store, WorldAxisBar, ChatComposer, and editor wiring checks', () => {
  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  assert.match(storeSrc, /extractEngineOptionIds/);
  assert.match(storeSrc, /persistSessionEngineOptionIds/);
  assert.match(storeSrc, /stripFufDisplayMarkers\(ev\.data\)/);
  assert.match(storeSrc, /setComposerText:/);
  assert.match(storeSrc, /setWorldLocationId:[\s\S]{0,120}refreshEngineUi/);
  assert.match(storeSrc, /cancelWorldAxisPreview:[\s\S]{0,240}refreshEngineUi/);

  const axisBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'), 'utf8');
  assert.match(axisBarSrc, /runFufEngineHook\('onButtonClick', btn\.id, composerDraft\)/);

  const composerSrc = fs.readFileSync(path.join(ROOT, 'src/components/LeftPane/ChatComposer.tsx'), 'utf8');
  assert.match(composerSrc, /const draft = useViewerStore\(\(s\) => s\.composerText\);/);

  const tabSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorldEngineEditorTab.tsx'), 'utf8');
  assert.match(tabSrc, /data-engine-test-draft/);
});

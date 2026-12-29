import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createSandboxedLuaRuntime } from '../src/core/byobuEngineRuntime.ts';
import {
  ENGINE_CONSENT_STORAGE_KEY,
  getEngineConsentState,
  hashLuaSource,
} from '../src/core/byobuEngineProtocol.ts';
import { replayWorldStateWithManual } from '../src/core/interactiveBoard.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function createMemStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('Phase 5.4-r1 (H1): coroutine/string.dump are stripped and load() blocks bytecode chunks', async () => {
  const rt = await createSandboxedLuaRuntime(`
    function init(ctx)
      local co_type = type(coroutine)
      local dump_type = type(string.dump)
      local text_fn, text_err = load("return 21 + 21")
      local text_val = text_fn and text_fn() or -1
      local bin_chunk = "\\27Lua\\84\\0\\25\\147\\13\\10\\26\\10"
      local bin_fn, bin_err = load(bin_chunk, "evil", "b")
      local bin_fn2 = load(bin_chunk)
      return {
        state = {
          vars = {
            co_type = co_type,
            dump_type = dump_type,
            text_val = text_val,
            text_ok = text_err == nil,
            bin_blocked = bin_fn == nil and bin_fn2 == nil,
          }
        }
      }
    end
  `);
  try {
    const res = await rt.callHook('init', {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: {},
    });
    assert.equal(res.ok, true);
    assert.equal(res.statePatch?.vars?.co_type, 'nil');
    assert.equal(res.statePatch?.vars?.dump_type, 'nil');
    assert.equal(res.statePatch?.vars?.text_val, 42);
    assert.equal(res.statePatch?.vars?.text_ok, true);
    assert.equal(res.statePatch?.vars?.bin_blocked, true);
  } finally {
    rt.close();
  }
});

test('Phase 5.4-r1 (H2/M3): pcall/xpcall preserve arbitrary multi-returns & nil count, and xpcall msgh cannot swallow budget errors', async () => {
  const rt = await createSandboxedLuaRuntime(
    `
    local function six_vals()
      return 1, 2, 3, 4, 5, 6
    end
    local function zero_vals()
    end
    local function with_trailing_nil()
      return "a", nil
    end

    function init(ctx)
      local ok6, a, b, c, d, e, f = pcall(six_vals)
      local cnt0 = select("#", pcall(zero_vals))
      local cntNil = select("#", pcall(with_trailing_nil))
      local xok6, xa, xb, xc, xd, xe, xf = xpcall(six_vals, function(err) return err end)
      local xcnt0 = select("#", xpcall(zero_vals, function(err) return err end))
      return {
        state = {
          vars = {
            ok6 = ok6,
            sum6 = a + b + c + d + e + f,
            cnt0 = cnt0,
            cntNil = cntNil,
            xok6 = xok6,
            xsum6 = xa + xb + xc + xd + xe + xf,
            xcnt0 = xcnt0,
          }
        }
      }
    end

    function on_input(ctx)
      xpcall(
        function() error("ordinary error") end,
        function(err)
          while true do end
        end
      )
      return { text = "escaped" }
    end
    `,
    { instructionBudget: 20_000, timeoutMs: 80 },
  );
  try {
    const baseCtx = {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: {},
    };
    const res = await rt.callHook('init', baseCtx);
    assert.equal(res.ok, true);
    assert.equal(res.statePatch?.vars?.ok6, true);
    assert.equal(res.statePatch?.vars?.sum6, 21);
    assert.equal(res.statePatch?.vars?.cnt0, 1); // only `ok`
    assert.equal(res.statePatch?.vars?.cntNil, 3); // `ok`, `"a"`, `nil`
    assert.equal(res.statePatch?.vars?.xok6, true);
    assert.equal(res.statePatch?.vars?.xsum6, 21);
    assert.equal(res.statePatch?.vars?.xcnt0, 1);

    const msghRes = await rt.callHook('on_input', baseCtx);
    assert.equal(msghRes.ok, false);
    assert.match(msghRes.error, /byobuEngine:|timeout exceeded/i);
  } finally {
    rt.close();
  }
});

test('Phase 5.4-r1 (M3/UI): malformed Lua ui() entries are sanitized while preserving valid conditions and blocking forbidden IDs', async () => {
  const rt = await createSandboxedLuaRuntime(`
    function ui(ctx)
      return {
        axes = {
          {
            id = "good_ax",
            label = "OK",
            visibleWhen = { flag = "show_ax" },
            options = {
              { id = "o1", label = "Opt1", group = "bonus", visibleWhen = { flag = "vf" }, lockedWhen = { flag = "lk" } },
              { id = "__proto__", label = "Bad" },
              "bad_opt"
            }
          },
          "not_a_table"
        },
        buttons = {
          { id = "b1", label = { nested = true }, visibleWhen = { flag = "night" } },
          { id = "b2", label = "Valid", disabledWhen = { ["not"] = { flag = "ready" } } }
        },
        status = {
          { id = "s1", label = "HP", value = { bad = 1 } }
        }
      }
    end
  `);
  try {
    const res = await rt.callHook('ui', {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: {},
    });
    assert.equal(res.ok, true);
    assert.equal(res.ui?.axes?.length, 1);
    assert.deepEqual(res.ui?.axes?.[0].visibleWhen, { flag: 'show_ax' });
    assert.equal(res.ui?.axes?.[0].options?.length, 1);
    assert.equal(res.ui?.axes?.[0].options?.[0].group, 'bonus');
    assert.deepEqual(res.ui?.axes?.[0].options?.[0].visibleWhen, { flag: 'vf' });
    assert.deepEqual(res.ui?.axes?.[0].options?.[0].lockedWhen, { flag: 'lk' });
    assert.equal(res.ui?.buttons?.[0].label, 'b1');
    assert.deepEqual(res.ui?.buttons?.[0].visibleWhen, { flag: 'night' });
    assert.deepEqual(res.ui?.buttons?.[1].disabledWhen, { not: { flag: 'ready' } });
    assert.equal(res.ui?.status?.[0].value, '');
  } finally {
    rt.close();
  }
});

test('Phase 5.4-r1 (P1 Consent): hashless legacy or pre-save consent fails closed when luaHash is supplied', () => {
  const st = createMemStorage({
    [ENGINE_CONSENT_STORAGE_KEY]: JSON.stringify({
      work_legacy: true,
      work_nohash: { decision: 'granted' },
    }),
  });
  const h = hashLuaSource('function init() end');
  assert.equal(getEngineConsentState('work_legacy', h, st), 'prompt');
  assert.equal(getEngineConsentState('work_nohash', h, st), 'prompt');
  assert.equal(getEngineConsentState('work_legacy', undefined, st), 'granted');
});

test('Phase 5.4-r1 (H3): replayWorldStateWithManual restores statePatch saved on user messages', () => {
  const world = {
    version: 2,
    axes: [
      {
        id: 'pose',
        label: '姿勢',
        target: 'stage',
        applyMode: 'confirm',
        options: [{ id: 'sit', label: '座る' }],
      },
    ],
  };
  const replayed = replayWorldStateWithManual(
    world,
    [
      { id: 'u1', role: 'user', activeSwipe: 0, stageSnapshots: [{ axes: { pose: 'sit' }, flags: { ready: true } }] },
      { id: 'c1', role: 'char', activeSwipe: 0, stageSnapshots: [{}] },
    ],
    [],
  );
  assert.deepEqual(replayed.axes, { pose: 'sit' });
  assert.deepEqual(replayed.flags, { ready: true });
});

test('Phase 5.4-r1: multi-tab delta write, auto-send guard, swipe non-mutation, cleanup, and UI wiring checks', () => {
  const workerSrc = fs.readFileSync(path.join(ROOT, 'src/core/byobuEngineWorker.ts'), 'utf8');
  assert.ok(
    workerSrc.indexOf('if (!runtime)') < workerSrc.indexOf("if (msg.type === 'updateAssets')"),
    'worker must reject updateAssets when runtime is null',
  );

  const clientSrc = fs.readFileSync(path.join(ROOT, 'src/core/byobuEngineClient.ts'), 'utf8');
  assert.match(clientSrc, /export class ByobuEngineClient/);
  assert.match(clientSrc, /ensureLoaded[\s\S]{0,200}this\.enqueue/);

  const tabSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorldEngineEditorTab.tsx'), 'utf8');
  assert.match(tabSrc, /new ByobuEngineClient\(\)/);
  assert.match(tabSrc, /previewClientRef\.current\?\.dispose\(\)/);
  assert.match(tabSrc, /engineConsentStatus === 'none'/);

  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  assert.match(storeSrc, /if \(allowed && !luaHash\)/);
  assert.match(storeSrc, /function mergeEngineOptionIds/);
  assert.match(storeSrc, /const isUserActionHook = hook === 'on_button' \|\| hook === 'confirm' \|\| hook === 'on_select'/);
  assert.match(storeSrc, /const isUserFufHook = hook === 'onButtonClick'/);
  assert.match(storeSrc, /deleteCartridge:\s*async[\s\S]{0,4500}pruneEngineExecConsent/);
  assert.match(storeSrc, /closeCartridge:\s*\(\)\s*=>[\s\S]{0,400}byobuEngineClient\.dispose\(\)/);
  assert.match(storeSrc, /findInputRegexLengthError\([\s\S]{0,120}effectiveUserText/);
  assert.match(storeSrc, /Viewing an existing swipe must NOT re-run side-effecting/);

  const axisBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'), 'utf8');
  assert.match(axisBarSrc, /for \(const a of mergedAxes\)/);
  assert.match(axisBarSrc, /if \(res\.text && !res\.send\)/);

  const composerSrc = fs.readFileSync(path.join(ROOT, 'src/components/LeftPane/ChatComposer.tsx'), 'utf8');
  // The draft has one home; closing the chat or the work clears it there.
  assert.doesNotMatch(composerSrc, /setDraft|draftRef/);
  const chatStore = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8').replace(/\r\n/g, '\n');
  const exits = chatStore.split('chatMode: false').slice(1);
  assert.ok(exits.length > 5 && exits.every((after) => after.slice(0, 1400).includes("composerText: ''")), 'every way out of the chat clears it');

  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/WorldBoardEditorModal.tsx'), 'utf8');
  assert.ok(
    modalSrc.indexOf('sanitizeByobuEngineManifest(engineDraft)') < modalSrc.indexOf('await saveWorldManifest('),
    'validate engineDraft before saving world manifest',
  );

  const naiSrc = fs.readFileSync(path.join(ROOT, 'src/components/NaiStudioPanel.tsx'), 'utf8');
  assert.ok(naiSrc.includes('targetIndex(state.characters, spliceTarget)'));

  const packAudioSrc = fs.readFileSync(path.join(ROOT, 'src/core/packAudio.ts'), 'utf8');
  assert.match(packAudioSrc, /engineAudioRefs/);
});
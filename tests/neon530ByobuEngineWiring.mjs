import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getEngineConsentState,
  getEngineExecConsent,
  hashLuaSource,
  setEngineExecConsent,
} from '../src/core/byobuEngineProtocol.ts';
import { createSandboxedLuaRuntime } from '../src/core/byobuEngineRuntime.ts';
import { matchAssetPattern } from '../src/core/byobuEngineTemplates.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeMemStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('Phase 5.3 (j): pcall/xpcall cannot swallow budget/timeout errors and internal helpers are not global', async () => {
  const rt = await createSandboxedLuaRuntime(
    `
    function init(ctx)
      return {
        state = {
          vars = {
            no_run_guarded = __byobu_run_guarded == nil,
            no_call_named = __byobu_call_named == nil,
            no_load_chunk = __byobu_load_user_chunk == nil,
          }
        }
      }
    end

    function on_input(ctx)
      while true do
        pcall(function()
          while true do end
        end)
      end
    end

    function on_button(ctx, id)
      while true do
        xpcall(function()
          while true do end
        end, function(e) return "swallowed" end)
      end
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
      seed: 1,
    };

    const initRes = await rt.callHook('init', baseCtx);
    assert.equal(initRes.ok, true);
    assert.deepEqual(initRes.statePatch?.vars, {
      no_run_guarded: true,
      no_call_named: true,
      no_load_chunk: true,
    });

    const pRes = await rt.callHook('on_input', baseCtx);
    assert.equal(pRes.ok, false);
    assert.match(pRes.error, /byobuEngine:|timeout exceeded/i);

    const xpRes = await rt.callHook('on_button', baseCtx, 'x');
    assert.equal(xpRes.ok, false);
    assert.match(xpRes.error, /byobuEngine:|timeout exceeded/i);
  } finally {
    rt.close();
  }
});

test('Phase 5.3: full-source hash binds consent and persists denied state until Lua changes', () => {
  const st = makeMemStorage();
  const h1 = hashLuaSource('function init() return { text = "A" } end');
  const h2 = hashLuaSource('function init() return { text = "B" } end');
  assert.notEqual(h1, h2);

  // Denied persists for same hash
  setEngineExecConsent('work-1', false, st, h1);
  assert.equal(getEngineConsentState('work-1', h1, st), 'denied');
  assert.equal(getEngineExecConsent('work-1', st, h1), false);

  // Changed Lua hash re-prompts
  assert.equal(getEngineConsentState('work-1', h2, st), 'prompt');

  // Granted persists for matching hash, re-prompts if changed
  setEngineExecConsent('work-1', true, st, h1);
  assert.equal(getEngineConsentState('work-1', h1, st), 'granted');
  assert.equal(getEngineExecConsent('work-1', st, h1), true);
  assert.equal(getEngineConsentState('work-1', h2, st), 'prompt');
  assert.equal(getEngineExecConsent('work-1', st, h2), false);
});

test('Phase 5.3: ui(), on_select(), confirm(), on_button(), image(), and FUF setChat/sendChat runtime contract', async () => {
  const rt = await createSandboxedLuaRuntime(
    `
    function ui(ctx)
      return {
        axes = {
          {
            id = "act_pos",
            label = "体位",
            dock = "left",
            options = {
              { id = "missionary", label = "正常位" },
              { id = "cowgirl", label = "騎乗位" },
            },
          },
        },
        buttons = {
          { id = "do_kiss", label = "キスする", dock = "bottom" },
        },
        status = {
          { id = "mood", label = "雰囲気", value = "親密", kind = "text" },
        },
      }
    end

    function on_select(ctx, axis, opt)
      return {
        state = { vars = { picked = axis .. ":" .. opt } },
        pending = { [axis] = opt },
      }
    end

    function confirm(ctx, pending)
      return { text = "確定:" .. tostring(pending.act_pos) }
    end

    function on_button(ctx, id)
      return { send = "実行:" .. tostring(id), clearPending = true }
    end

    function on_reply(ctx)
      return {
        text = string.gsub(ctx.text or "", "<<act:[^>]+>>", ""),
        state = { flags = { eng_reply = true } },
      }
    end

    function onOutput(tid)
      local len = getChatLength(tid)
      local last = getChatData(tid, len - 1)
      local cleaned = string.gsub(last, "<<act:[^>]+>>", "")
      setChat(tid, len - 1, cleaned .. "\\n[[FUF]]")
    end

    function onButtonClick(tid, code)
      addChat(tid, "user", "行動:" .. tostring(code))
      sendChat(tid)
    end
    `,
  );

  try {
    const ctx = {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: {},
      text: 'セリフ<<act:missionary:in>>',
      seed: 1,
    };

    // (a) ui()
    const uiRes = await rt.callHook('ui', ctx);
    assert.equal(uiRes.ok, true);
    assert.equal(uiRes.ui?.axes?.[0]?.id, 'act_pos');
    assert.equal(uiRes.ui?.buttons?.[0]?.id, 'do_kiss');
    assert.equal(uiRes.ui?.status?.[0]?.id, 'mood');

    // on_select()
    const selRes = await rt.callHook('on_select', ctx, 'act_pos', 'missionary');
    assert.equal(selRes.ok, true);
    assert.equal(selRes.statePatch?.vars?.picked, 'act_pos:missionary');
    assert.deepEqual(selRes.pendingPatch, { act_pos: 'missionary' });

    // (b) confirm()
    const confRes = await rt.callHook('confirm', ctx, { act_pos: 'missionary' });
    assert.equal(confRes.ok, true);
    assert.equal(confRes.text, '確定:missionary');

    // (c) on_button()
    const btnRes = await rt.callHook('on_button', ctx, 'do_kiss');
    assert.equal(btnRes.ok, true);
    assert.equal(btnRes.send, '実行:do_kiss');
    assert.equal(btnRes.clearPending, true);

    // (d) on_reply() text + flags
    const repRes = await rt.callHook('on_reply', ctx);
    assert.equal(repRes.ok, true);
    assert.equal(repRes.text, 'セリフ');
    assert.equal(repRes.statePatch?.flags?.eng_reply, true);

    // (e) FUF setChat cleans <<act:...>> and appends [[FUF]]; sendChat emits addChat + sendChat
    const fufOut = await rt.callFufHook('onOutput', {
      vars: {},
      messages: [{ role: 'char', data: 'セリフ<<act:missionary:in>>' }],
    });
    assert.equal(fufOut.ok, true);
    assert.deepEqual(fufOut.fufEvents, [
      { type: 'setChat', index: 0, data: 'セリフ\n[[FUF]]' },
    ]);

    const fufBtn = await rt.callFufHook('onButtonClick', {
      vars: {},
      messages: [],
      buttonCode: 'kiss',
    });
    assert.equal(fufBtn.ok, true);
    assert.deepEqual(fufBtn.fufEvents, [
      { type: 'addChat', role: 'user', data: '行動:kiss' },
      { type: 'sendChat' },
    ]);
  } finally {
    rt.close();
  }
});

test('Phase 5.3: matchAssetPattern supports FUF-style glob patterns', () => {
  const assets = [
    'yantar_normal_act_01.webp',
    'yantar_coat_act_02.png',
    'bg_room.png',
    'saya_normal_act_01.webp',
  ];
  assert.deepEqual(matchAssetPattern('yantar_*_act_*', assets), [
    'yantar_normal_act_01.webp',
    'yantar_coat_act_02.png',
  ]);
});

test('Phase 5.3 (a-i) & regression checks: store, UI wiring, Vite 6.4.6+, Node 24 CI', () => {
  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  // (a)(b)(c)(d)(e)(f)(g)(h)(i) wiring in store
  assert.match(storeSrc, /refreshEngineUi:/);
  assert.match(storeSrc, /setCurrentVisualSurface:/);
  assert.match(storeSrc, /runEngineHook\('on_input'/);
  assert.match(storeSrc, /ev\.type === 'setChat'/);
  assert.match(storeSrc, /ev\.type === 'addChat'/);
  assert.match(storeSrc, /ev\.type === 'sendChat'/);
  assert.match(storeSrc, /Object\.entries\(st\.worldVars \?\? \{\}\)/);
  assert.match(storeSrc, /hashLuaSource/);

  const axisBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/WorldAxisBar.tsx'), 'utf8');
  assert.match(axisBarSrc, /engineUi\?\.axes/);
  assert.match(axisBarSrc, /engineUi\?\.buttons/);
  assert.match(axisBarSrc, /runEngineHook\('on_select'/);
  assert.match(axisBarSrc, /runEngineHook\('confirm'/);
  assert.match(axisBarSrc, /runEngineHook\('on_button'/);

  const statusBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/LeftPane/WorldStatusBar.tsx'), 'utf8');
  assert.match(statusBarSrc, /engineUi\?\.status/);

  const visualSrc = fs.readFileSync(path.join(ROOT, 'src/components/RightPane/VisualPane.tsx'), 'utf8');
  assert.match(visualSrc, /setCurrentVisualSurface\(currentSurface\)/);
  assert.match(visualSrc, /engineImage\?\.asset/);

  // Regression check: Vite 6.4.6+ and Node 24 CI
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.devDependencies.vite, /^\^6\./);
  const ciYml = fs.readFileSync(path.join(ROOT, '.github/workflows/build.yml'), 'utf8');
  assert.match(ciYml, /node-version:\s*24/);
});

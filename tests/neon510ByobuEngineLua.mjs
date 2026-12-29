import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyJsonMergePatch,
  clearAllEngineExecConsent,
  createDeterministicRng,
  deterministicRngSeed,
  getEngineExecConsent,
  pruneEngineExecConsent,
  setEngineExecConsent,
} from '../src/core/byobuEngineProtocol.ts';
import { createSandboxedLuaRuntime } from '../src/core/byobuEngineRuntime.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function makeMemStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('Phase 5.1: JSON Merge Patch handles nesting, null deletion, and blocks prototype pollution', () => {
  const base = { a: 1, nested: { keep: true, drop: 'bye' } };
  const patch = JSON.parse(
    '{"a":2,"nested":{"drop":null,"added":"ok"},"__proto__":{"polluted":true},"constructor":{"bad":1}}',
  );
  const merged = applyJsonMergePatch(base, patch);
  assert.deepEqual(merged, { a: 2, nested: { keep: true, added: 'ok' } });
  assert.equal(({}).polluted, undefined);
});

test('Phase 5.1: per-work engine execution consent defaults to false and supports prune/clear', () => {
  const st = makeMemStorage();
  assert.equal(getEngineExecConsent('work-a', st), false);
  setEngineExecConsent('work-a', true, st);
  setEngineExecConsent('work-b', true, st);
  assert.equal(getEngineExecConsent('work-a', st), true);
  assert.equal(getEngineExecConsent('work-b', st), true);

  pruneEngineExecConsent(['work-a'], st);
  assert.equal(getEngineExecConsent('work-a', st), true);
  assert.equal(getEngineExecConsent('work-b', st), false);

  clearAllEngineExecConsent(st);
  assert.equal(getEngineExecConsent('work-a', st), false);
});

test('Phase 5.1: deterministic PRNG produces identical sequences for same (msgIndex, swipe, counter)', () => {
  const s1 = deterministicRngSeed(5, 1, 0);
  const s2 = deterministicRngSeed(5, 1, 0);
  const s3 = deterministicRngSeed(5, 2, 0);
  assert.equal(s1, s2);
  assert.notEqual(s1, s3);

  const r1 = createDeterministicRng(s1);
  const r2 = createDeterministicRng(s2);
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()]);
});

test('Phase 5.1: wasmoon Lua 5.4 sandbox strips dangerous globals and enforces instruction budget', async () => {
  const rt = await createSandboxedLuaRuntime(
    `
    function init(ctx)
      local globals = {
        os = os == nil,
        io = io == nil,
        package = package == nil,
        require = require == nil,
        loadfile = loadfile == nil,
        dofile = dofile == nil,
        debug = debug == nil,
      }
      return { state = { vars = globals } }
    end

    function on_input(ctx)
      while true do end
    end
    `,
    { instructionBudget: 20_000, timeoutMs: 200 },
  );

  try {
    const baseCtx = {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: {},
      seed: 42,
    };

    const res = await rt.callHook('init', baseCtx);
    assert.equal(res.ok, true);
    assert.equal(res.handled, true);
    assert.deepEqual(res.statePatch?.vars, {
      os: true,
      io: true,
      package: true,
      require: true,
      loadfile: true,
      dofile: true,
      debug: true,
    });

    const loopRes = await rt.callHook('on_input', baseCtx);
    assert.equal(loopRes.ok, false);
    assert.match(loopRes.error, /budget exceeded|timeout exceeded/i);
  } finally {
    rt.close();
  }
});

test('Phase 5.1: native byobuEngine ABI supports host.assetExists, host.log, deterministic host.rng, and hooks', async () => {
  const rt = await createSandboxedLuaRuntime(
    `
    function on_reply(ctx)
      host.log("reply received", ctx.text)
      local r = host.rng()
      local hasBg = host.assetExists("bg_salon.png")
      local hasFake = host.assetExists("missing.png")
      return {
        text = "modified:" .. (ctx.text or ""),
        state = {
          vars = { roll = r, hasBg = hasBg, hasFake = hasFake },
          flags = { greeted = true },
        },
      }
    end

    function image(ctx)
      return { asset = "cg_event.png", fallbacks = { "bg_salon.png" } }
    end

    function on_button(ctx, id)
      return { send = "pressed:" .. tostring(id), clearPending = true }
    end
    `,
    { assetList: ['bg_salon.png', 'cg_event.png'] },
  );

  try {
    const ctx = {
      api: 1,
      surface: 'stage',
      state: { axes: {}, location: null, flags: {}, stats: {}, vars: {} },
      pending: {},
      text: 'こんにちは',
      seed: 12345,
    };

    const r1 = await rt.callHook('on_reply', ctx);
    const r2 = await rt.callHook('on_reply', ctx);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r1.text, 'modified:こんにちは');
    assert.equal(r1.statePatch?.vars?.hasBg, true);
    assert.equal(r1.statePatch?.vars?.hasFake, false);
    assert.equal(r1.statePatch?.vars?.roll, r2.statePatch?.vars?.roll);
    assert.deepEqual(r1.logs, ['reply received こんにちは']);

    const imgRes = await rt.callHook('image', ctx);
    assert.equal(imgRes.ok, true);
    assert.deepEqual(imgRes.image, { asset: 'cg_event.png', fallbacks: ['bg_salon.png'] });

    const btnRes = await rt.callHook('on_button', ctx, 'act_hug');
    assert.equal(btnRes.ok, true);
    assert.equal(btnRes.send, 'pressed:act_hug');
    assert.equal(btnRes.clearPending, true);
  } finally {
    rt.close();
  }
});

test('Phase 5.1: FUF thin shim provides all 9 RisuAI host functions and 4 callbacks', async () => {
  const rt = await createSandboxedLuaRuntime(
    `
    function onStart(tid)
      setChatVar(tid, "fuf_day", "1")
    end

    function onOutput(tid)
      local len = getChatLength(tid)
      local lastRole = getChatRole(tid, len - 1)
      local lastData = getChatData(tid, len - 1)
      local prev = tonumber(getChatVar(tid, "fuf_day") or "0") or 0
      setChatVar(tid, "fuf_day", tostring(prev + 1))
      setChatVar(tid, "fuf_last_role", lastRole)
      setChat(tid, len - 1, lastData .. " [processed]")
      reloadDisplay(tid)
    end

    function onButtonClick(tid, code)
      addChat(tid, "user", "CLICK:" .. tostring(code))
      sendChat(tid)
    end
    `,
  );

  try {
    const startRes = await rt.callFufHook('onStart', {
      vars: {},
      messages: [],
    });
    assert.equal(startRes.ok, true, startRes.ok ? '' : startRes.error);
    assert.equal(startRes.fufVars?.fuf_day, '1');

    const outRes = await rt.callFufHook('onOutput', {
      vars: startRes.fufVars,
      messages: [
        { role: 'user', data: 'おはよう' },
        { role: 'char', data: 'おはようございます！' },
      ],
    });
    assert.equal(outRes.ok, true);
    assert.equal(outRes.fufVars?.fuf_day, '2');
    assert.equal(outRes.fufVars?.fuf_last_role, 'char');
    assert.deepEqual(outRes.fufEvents, [
      { type: 'setChat', index: 1, data: 'おはようございます！ [processed]' },
      { type: 'reloadDisplay' },
    ]);

    const btnRes = await rt.callFufHook('onButtonClick', {
      vars: outRes.fufVars,
      messages: [],
      buttonCode: 'go_salon',
    });
    assert.equal(btnRes.ok, true);
    assert.deepEqual(btnRes.fufEvents, [
      { type: 'addChat', role: 'user', data: 'CLICK:go_salon' },
      { type: 'sendChat' },
    ]);
  } finally {
    rt.close();
  }
});

test('Phase 4.2-r2 review regression & Phase 5.1 wiring checks', () => {
  const imgSrc = fs.readFileSync(path.join(ROOT, 'src/components/ImageGenModal.tsx'), 'utf8');
  assert.match(imgSrc, /mountedRef\.current = true;/);
  assert.match(imgSrc, /disabled=\{batchRunning \|\| generating \|\| baseUrlInvalid/);
  assert.match(imgSrc, /if \(baseUrlInvalid\)/);

  const sfxSrc = fs.readFileSync(path.join(ROOT, 'src/components/SfxGenModal.tsx'), 'utf8');
  assert.match(sfxSrc, /mountedRef\.current = true;/);
  assert.match(sfxSrc, /data-sfxgen-download[\s\S]{0,120}disabled=\{saving \|\| generating\}/);

  const naiSrc = fs.readFileSync(path.join(ROOT, 'src/components/NaiStudioPanel.tsx'), 'utf8');
  assert.match(naiSrc, /subSeqRef\.current \+= 1;/);

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.match(appSrc, /EngineConsentBanner/);

  const storeSrc = fs.readFileSync(path.join(ROOT, 'src/store/useViewerStore.ts'), 'utf8');
  assert.match(storeSrc, /setEngineConsent/);
  assert.match(storeSrc, /runEngineHook/);
  assert.match(storeSrc, /runFufEngineHook/);
  assert.match(storeSrc, /clearAllEngineExecConsent/);
});

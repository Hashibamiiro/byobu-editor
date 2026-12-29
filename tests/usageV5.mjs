import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  fetchNovelAiSubscription,
  isNovelAiOpusFreeEligible,
  isNovelAiV5Model,
  parseNovelAiSubscriptionResponse,
  parseNovelAiUsageStatus,
} from '../src/core/imageGenClient.ts';
import { buildDictionary } from '../src/i18n/runtime.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const OFFICIAL_OPUS_FIXTURE = {
  tier: 3,
  active: true,
  paymentProcessor: 'stripe',
  expiresAt: 1_900_000_000,
  perks: {
    maxPriorityActions: 1000,
    startPriority: 10,
    contextTokens: 8192,
    unlimitedMaxPriority: true,
    moduleTrainingSteps: 10000,
  },
  paymentProcessorData: null,
  trainingStepsLeft: { fixedTrainingStepsLeft: 5000, purchasedTrainingSteps: 688 },
  accountType: 1,
  isGracePeriod: false,
  isPaypal: false,
  usage: {
    percent: 29,
    purchasedPercent: 12,
    isNegative: false,
    timeUntilNextPercent: 143,
  },
};

test('NovelAI subscription parser: official usage schema, breakdown, expiry, timestamp and unknowns', () => {
  const fixedNow = 1_800_000_000_000;
  const info = parseNovelAiSubscriptionResponse(OFFICIAL_OPUS_FIXTURE, fixedNow);
  assert.equal(info.tier, 3);
  assert.equal(info.active, true);
  assert.equal(info.expiresAt, 1_900_000_000);
  assert.equal(info.isGracePeriod, false);
  assert.equal(info.fixedAnlas, 5000);
  assert.equal(info.purchasedAnlas, 688);
  assert.equal(info.totalAnlas, 5688);
  assert.equal(info.opusUnlimited, true);
  assert.equal(info.fetchedAt, fixedNow);
  assert.deepEqual(info.usage, {
    percent: 29,
    purchasedPercent: 12,
    isNegative: false,
    timeUntilNextPercent: 143,
  });
  assert.equal(info.opusRemainingPct, 29);

  // Missing fields are unknown (null), never fabricated zeros or a 100% bar.
  const minimal = parseNovelAiSubscriptionResponse({ tier: 3, active: true }, fixedNow);
  assert.equal(minimal.fixedAnlas, null);
  assert.equal(minimal.purchasedAnlas, null);
  assert.equal(minimal.totalAnlas, null);
  assert.equal(minimal.expiresAt, null);
  assert.equal(minimal.usage, null);
  assert.equal(minimal.opusRemainingPct, null);
  assert.equal(minimal.isGracePeriod, null);

  // A real zero balance stays zero when the API explicitly reports both parts.
  const zero = parseNovelAiSubscriptionResponse(
    { tier: 1, active: false, trainingStepsLeft: { fixedTrainingStepsLeft: 0, purchasedTrainingSteps: 0 } },
    fixedNow,
  );
  assert.equal(zero.fixedAnlas, 0);
  assert.equal(zero.purchasedAnlas, 0);
  assert.equal(zero.totalAnlas, 0);
  assert.equal(zero.opusUnlimited, false);

  // Partial breakdown cannot be summed reliably -> total unknown.
  const partial = parseNovelAiSubscriptionResponse(
    { tier: 3, active: true, trainingStepsLeft: { fixedTrainingStepsLeft: 1200 } },
    fixedNow,
  );
  assert.equal(partial.fixedAnlas, 1200);
  assert.equal(partial.purchasedAnlas, null);
  assert.equal(partial.totalAnlas, null);

  // `perks.unlimitedImageGenerationLimits` is not a remaining-usage field and
  // must not become a fake 100% quota. Likewise unknown invented fields are ignored.
  const perksOnly = parseNovelAiSubscriptionResponse(
    {
      tier: 3,
      active: true,
      opusGenerationsRemainingPct: 77,
      perks: { unlimitedImageGenerationLimits: [{ resolution: 1048576, maxPrompts: 1 }] },
    },
    fixedNow,
  );
  assert.equal(perksOnly.usage, null);
  assert.equal(perksOnly.opusRemainingPct, null);
  assert.equal(perksOnly.totalAnlas, null);

  // Missing active/tier are unknown, not false/0.
  const unknownTier = parseNovelAiSubscriptionResponse({}, fixedNow);
  assert.equal(unknownTier.tier, null);
  assert.equal(unknownTier.active, null);
  assert.equal(unknownTier.opusUnlimited, false);
});

test('NovelAI usage parser: percent 0-100+, boost breakdown, paused refill and missing fields', () => {
  assert.deepEqual(parseNovelAiUsageStatus({ percent: 150, purchasedPercent: 40, isNegative: false, timeUntilNextPercent: 0 }), {
    percent: 150,
    purchasedPercent: 40,
    isNegative: false,
    timeUntilNextPercent: 0,
  });
  assert.deepEqual(parseNovelAiUsageStatus({ percent: 0, purchasedPercent: 0, isNegative: true, timeUntilNextPercent: 12 }), {
    percent: 0,
    purchasedPercent: 0,
    isNegative: true,
    timeUntilNextPercent: 12,
  });
  assert.deepEqual(parseNovelAiUsageStatus({ percent: 5 }), {
    percent: 5,
    purchasedPercent: null,
    isNegative: null,
    timeUntilNextPercent: null,
  });
  assert.equal(parseNovelAiUsageStatus({}), null);
  assert.equal(parseNovelAiUsageStatus({ percent: null }), null);
  assert.equal(parseNovelAiUsageStatus(null), null);
  assert.equal(parseNovelAiUsageStatus([]), null);
});

test('NovelAI V5 model detection and Opus free-condition heuristic remains partial', () => {
  assert.equal(isNovelAiV5Model('nai-diffusion-5-full'), true);
  assert.equal(isNovelAiV5Model('nai-diffusion-5-curated'), true);
  assert.equal(isNovelAiV5Model('nai-diffusion-5-full-medium'), true);
  assert.equal(isNovelAiV5Model('nai-diffusion-4-5-full'), false);
  assert.equal(isNovelAiV5Model(''), false);

  assert.equal(isNovelAiOpusFreeEligible(832, 1216, 28), true);
  assert.equal(isNovelAiOpusFreeEligible(1024, 1024, 28), true);
  assert.equal(isNovelAiOpusFreeEligible(1024, 1024, 29), false);
  assert.equal(isNovelAiOpusFreeEligible(1344, 1344, 25), false);
});

test('fetchNovelAiSubscription uses local fixtures, preserves missing fields, and sends bearer token only to endpoint', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let body = OFFICIAL_OPUS_FIXTURE;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const info = await fetchNovelAiSubscription('/nai', 'pst-local-fixture');
    assert.equal(calls[0].url, '/nai/user/subscription');
    assert.equal(calls[0].init.headers.Authorization, 'Bearer pst-local-fixture');
    assert.equal(info.usage.percent, 29);
    assert.equal(info.totalAnlas, 5688);
    assert.ok(Number.isFinite(info.fetchedAt));

    // Legacy/partial response without usage or balance fields must not invent zeros.
    body = { tier: 3, active: true, perks: { unlimitedImageGenerationLimits: [{ resolution: 1048576, maxPrompts: 1 }] } };
    const missing = await fetchNovelAiSubscription('/nai', 'pst-local-fixture');
    assert.equal(missing.usage, null);
    assert.equal(missing.totalAnlas, null);
    assert.equal(missing.fixedAnlas, null);
    assert.equal(missing.purchasedAnlas, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('NaiStudioPanel usage display wiring: V5-only gauge, unknown states, timestamps and stale guard', () => {
  const panel = read('src/components/NaiStudioPanel.tsx');
  assert.match(panel, /isNovelAiV5Model/);
  assert.match(panel, /data-nai-v5-usage/);
  assert.match(panel, /data-nai-v5-percent/);
  assert.match(panel, /data-nai-v5-boost/);
  assert.match(panel, /data-nai-v5-refill/);
  assert.match(panel, /data-nai-anlas-total/);
  assert.match(panel, /data-nai-plan-status/);
  assert.match(panel, /data-nai-plan-expiry/);
  assert.match(panel, /data-nai-sub-updated/);
  assert.match(panel, /data-nai-v5-not-opus/);
  assert.match(panel, /data-nai-v5-not-target/);
  assert.match(panel, /data-nai-sub-error/);
  assert.match(panel, /data-nai-free-context/);

  // No fabricated quota or old "guaranteed free" wording.
  assert.doesNotMatch(panel, /opusGenerationsRemainingPct/);
  assert.doesNotMatch(panel, /unlimitedImageGenerationLimits/);
  assert.doesNotMatch(panel, /無料枠対象目安|無料枠目安内/);
  assert.match(panel, /無料保証ではなく/);
  assert.match(panel, /API 応答に usage がありません/);
  assert.match(panel, /購入ブースト/);
  assert.match(panel, /最終更新:/);
  assert.match(panel, /期限:/);

  // Refresh guard: request sequence/key checks and last snapshot retained on failure.
  assert.match(panel, /subKeyRef/);
  assert.match(panel, /seq === subSeqRef\.current && !ac\.signal\.aborted && subKeyRef\.current === requestKey/);
  assert.match(panel, /前回取得値/);
  const catchBlock = /catch \(e\) \{([\s\S]*?)\n    \} finally/.exec(panel);
  assert.ok(catchBlock, 'refresh catch block should exist');
  assert.doesNotMatch(catchBlock[1], /setSubInfo\(null\)/);
});

test('usage.json: valid 4-language tuples and every t() key in NaiStudioPanel resolves', () => {
  const raw = JSON.parse(read('src/i18n/dict/usage.json'));
  assert.ok(Object.keys(raw).length >= 25);
  for (const [key, value] of Object.entries(raw)) {
    assert.ok(Array.isArray(value) && value.length === 4, `${key} should have 4 translations`);
    for (const s of value) assert.equal(typeof s, 'string');
  }
  // Merge every dict file the way the runtime does so shared keys such as
  // '取得中…' can live in an existing dictionary without duplication.
  const modules = {};
  for (const name of fs.readdirSync(path.join(ROOT, 'src/i18n/dict'))) {
    if (!name.endsWith('.json')) continue;
    modules[name] = JSON.parse(read(`src/i18n/dict/${name}`));
  }
  const dict = buildDictionary(modules);
  const panel = read('src/components/NaiStudioPanel.tsx');
  const keys = new Set();
  for (const m of panel.matchAll(/\bt\('([^']+)'/g)) keys.add(m[1]);
  assert.ok(keys.size >= 15, 'panel should use translated usage keys');
  for (const key of keys) assert.ok(dict.has(key), `dictionary missing key: ${key}`);
});
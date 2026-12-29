import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (err) {
      if (
        (specifier.startsWith('./') || specifier.startsWith('../')) &&
        !specifier.endsWith('.ts') &&
        !specifier.endsWith('.js')
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      throw err;
    }
  },
});

const { sameValue } = await import('../src/core/scriptPersist.ts');
const { resolveCueActorAnim } = await import('../src/core/castAnim.ts');

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

function extractActionBody(source, actionName, nextAnchor) {
  const start = source.indexOf(`  ${actionName}: async`);
  assert.ok(start >= 0, `action ${actionName} not found`);
  const end = nextAnchor ? source.indexOf(nextAnchor, start + 1) : source.length;
  assert.ok(end > start, `anchor after ${actionName} not found`);
  return source.slice(start, end);
}

test('MED-3: CAS optimistic locking (baseSnapshot check) in all 4 character/stage store actions', () => {
  const store = read('src/store/useViewerStore.ts');
  const actions = [
    ['saveCastActor', '  deleteCastActor: async'],
    ['deleteCastActor', '  setStageBackground: async'],
    ['setStageBackground', '  updateNarratorVoice: async'],
    ['updateNarratorVoice', '  createNewWork: async'],
  ];

  for (const [name, nextAnchor] of actions) {
    const body = extractActionBody(store, name, nextAnchor);
    assert.match(
      body,
      /const\s+baseSnapshot\s*=\s*structuredClone\(work\.card\);/,
      `${name} must capture baseSnapshot before transaction`,
    );
    assert.match(
      body,
      /if\s*\(!sameValue\(fresh\.card,\s*baseSnapshot\)\s*\|\|\s*!sameValue\(current\.card,\s*baseSnapshot\)\)\s*\{\s*throw\s+Error\('ほかの画面で作品が更新されています。台本を読み込み直してください。'\);/,
      `${name} must verify fresh.card against baseSnapshot inside transaction`,
    );
    assert.match(
      body,
      /if\s*\(!sameValue\(stillCurrent\.card,\s*baseSnapshot\)\)\s*\{\s*throw\s+Error\('ほかの画面で作品が更新されています。台本を読み込み直してください。'\);/,
      `${name} must re-verify stillCurrent.card before db.cartridges.put`,
    );
  }

  // Verify sameValue detects concurrent card edits reliably
  const cardA = { data: { name: '作品', extensions: { byobu: { cast: { a: { name: 'A', slot: 1 } } } } } };
  const snap = structuredClone(cardA);
  assert.equal(sameValue(cardA, snap), true);
  cardA.data.extensions.byobu.cast.a.name = 'A改';
  assert.equal(sameValue(cardA, snap), false);
});

test('DEEPSEEK R3 / MED-4: Store-boundary asset validation in saveCastActor, setStageBackground, and createNewWork', () => {
  const store = read('src/store/useViewerStore.ts');

  // Helper rejects empty blob and >128MB blob with exact Japanese errors
  assert.match(store, /const\s+MAX_PENDING_IMAGE_BYTES\s*=\s*128\s*\*\s*1024\s*\*\s*1024;/);
  assert.match(store, /if\s*\(!asset\?\.blob\s*\|\|\s*asset\.blob\.size\s*<=\s*0\)\s*throw\s+Error\('空の素材は保存できません。'\);/);
  assert.match(store, /if\s*\(asset\.blob\.size\s*>\s*MAX_PENDING_IMAGE_BYTES\)\s*throw\s+Error\('画像サイズは128MB以下にしてください。'\);/);

  // saveCastActor validates assets, rejects batch duplicates, and verifies referenced assets
  const saveBody = extractActionBody(store, 'saveCastActor', '  deleteCastActor: async');
  assert.match(saveBody, /validatePendingImageAsset\(asset\)/);
  assert.match(saveBody, /if\s*\(batchNames\.has\(valid\.name\)\)\s*\{\s*throw\s+Error\(`同じ名前の素材「\$\{valid\.name\}」が重複しています。`\);/);
  assert.match(saveBody, /for\s*\(const\s+ref\s+of\s+collectActorReferencedAssets\(effectiveInput\)\)\s*\{\s*if\s*\(!existingNames\.has\(ref\)\)\s*\{\s*throw\s+Error\(`参照されている素材「\$\{ref\}」が見つかりません。`\);/);

  // setStageBackground validates background asset
  const bgBody = extractActionBody(store, 'setStageBackground', '  updateNarratorVoice: async');
  assert.match(bgBody, /const\s+validatedBg\s*=\s*asset\s*\?\s*validatePendingImageAsset\(asset\)\s*:\s*null;/);

  // createNewWork validates assets, rejects duplicate names, checks background + actor refs, and preserves selectCartridge error/notice
  const createBody = extractActionBody(store, 'createNewWork', '}));');
  assert.match(createBody, /validatePendingImageAsset\(a\)/);
  assert.match(createBody, /if\s*\(seen\.has\(valid\.name\)\)\s*\{\s*throw\s+Error\(`同じ名前の素材「\$\{valid\.name\}」が重複しています。`\);/);
  assert.match(createBody, /if\s*\(typeof\s+byobu\.background\s*===\s*'string'\s*&&\s*byobu\.background\.trim\(\)\s*&&\s*!seen\.has\(byobu\.background\.trim\(\)\)\)/);
  assert.match(createBody, /collectActorReferencedAssets/);
  assert.match(createBody, /参照されている素材「\$\{ref\}」が見つかりません。/);

  // Preserves error / warning notice from selectCartridge(id)
  assert.doesNotMatch(
    createBody,
    /await\s+get\(\)\.selectCartridge\(id\);\s*set\(\{\s*notice:\s*`新しい作品「\$\{card\.data\.name\}」を作成しました。`,\s*error:\s*null\s*\}\);/,
    'createNewWork must not blindly overwrite error/notice from selectCartridge',
  );
  assert.match(createBody, /const\s+afterSelect\s*=\s*get\(\);/);
  assert.match(createBody, /if\s*\(afterSelect\.error\)\s*\{\s*set\(\{\s*notice:\s*createdMsg\s*\}\);/);
  assert.match(createBody, /else\s+if\s*\(afterSelect\.notice\)\s*\{\s*set\(\{\s*notice:\s*`\$\{createdMsg\}（\$\{afterSelect\.notice\}）`\s*\}\);/);
});

test('Worker 1 compatibility: remapActorInputAssets & collectActorReferencedAssets support both flat and nested outfits', () => {
  const store = read('src/store/useViewerStore.ts');

  // Verify flat Record<string, string> branch and nested Record<string, Record<string, string>> branch both exist
  assert.match(store, /if\s*\(typeof\s+oVal\s*===\s*'string'\)\s*\{\s*const\s+trimmed\s*=\s*oVal\.trim\(\);\s*out\[oName\]\s*=\s*renameMap\.get\(trimmed\)\s*\?\?\s*oVal;/);
  assert.match(store, /else\s+if\s*\(oVal\s*&&\s*typeof\s+oVal\s*===\s*'object'\s*&&\s*!Array\.isArray\(oVal\)\)\s*\{\s*out\[oName\]\s*=\s*remapMap\(oVal\s+as\s+Record<string,\s*string>\)\s*\?\?\s*\{\};/);

  // collectActorReferencedAssets handles both flat string and nested object values
  const collectStart = store.indexOf('function collectActorReferencedAssets');
  const collectEnd = store.indexOf('interface ViewerState');
  const collectBody = store.slice(collectStart, collectEnd);
  assert.match(collectBody, /if\s*\(typeof\s+oVal\s*===\s*'string'\)/);
  assert.match(collectBody, /else\s+if\s*\(oVal\s*&&\s*typeof\s+oVal\s*===\s*'object'\s*&&\s*!Array\.isArray\(oVal\)\)/);
});

test('HIGH-1 Anti-lockout: ViewerBar keeps editing buttons accessible for native Byobu works even when nativeStage is null', () => {
  const bar = read('src/components/LeftPane/ViewerBar.tsx');
  assert.match(
    bar,
    /const\s+canEditByobu\s*=\s*!!nativeStage\s*\|\|\s*!!activeCartridge\.card\.data\.extensions\?\.byobu;/,
  );
  assert.match(bar, /\{canEditByobu&&<>/);
  assert.doesNotMatch(bar, /\{nativeStage&&<>/);
  // Ensure all 5 editing buttons are inside the nav
  assert.match(bar, /label="台本"/);
  assert.match(bar, /label="演出"/);
  assert.match(bar, /label="音響"/);
  assert.match(bar, /label="素材"/);
  assert.match(bar, /label="人物"/);
});

test('LOW-2 & LOW-4: VisualPane syncs portrait dropdown highlight and uses 0ms instant exit when exitAnim is none or 0ms', () => {
  const vp = read('src/components/RightPane/VisualPane.tsx');

  // LOW-2: curP includes lookAssetFor(cid)
  assert.match(
    vp,
    /const\s+curP\s*=\s*portraitSel\[cid\]\s*\|\|\s*lookAssetFor\(cid\)\s*\|\|\s*pData\.defaultAsset;/,
  );

  // LOW-4: instantExit passes '--cast-anim-ms': '0ms' on PortraitSlot
  assert.match(
    vp,
    /const\s+instantExit\s*=\s*!!exitAnim\s*&&\s*\(exitAnim\.kind\s*===\s*'none'\s*\|\|\s*exitAnim\.ms\s*===\s*0\);/,
  );
  assert.match(
    vp,
    /:\s*instantExit\s*\?\s*\{\s*'--cast-anim-ms':\s*'0ms'\s*\}/,
  );

  // Behavioral check with resolveCueActorAnim
  const noneCue = [{ exit: ['alice'], exitAnim: { kind: 'none', ms: 0 } }];
  const resolvedNone = resolveCueActorAnim(noneCue, 'alice', 'exit');
  assert.deepEqual(resolvedNone, { kind: 'none', ms: 0 });
  const instantExitNone = !!resolvedNone && (resolvedNone.kind === 'none' || resolvedNone.ms === 0);
  assert.equal(instantExitNone, true);

  const zeroMsCue = [{ exit: ['alice'], exitAnim: { kind: 'fade', ms: 0 } }];
  const resolvedZero = resolveCueActorAnim(zeroMsCue, 'alice', 'exit');
  assert.equal(resolvedZero?.ms, 0);
  const instantExitZero = !!resolvedZero && (resolvedZero.kind === 'none' || resolvedZero.ms === 0);
  assert.equal(instantExitZero, true);

  const fadeCue = [{ exit: ['alice'], exitAnim: { kind: 'fade', ms: 400 } }];
  const resolvedFade = resolveCueActorAnim(fadeCue, 'alice', 'exit');
  assert.deepEqual(resolvedFade, { kind: 'fade', ms: 400 });
  const instantExitFade = !!resolvedFade && (resolvedFade.kind === 'none' || resolvedFade.ms === 0);
  assert.equal(instantExitFade, false);
});

test('DEEPSEEK R4: README documents cast manager, new work creation, cast animations, and take draft portability', () => {
  const readme = read('README.md');
  assert.match(readme, /###\s+人物管理パネル/);
  assert.match(readme, /立ち位置枠/);
  assert.match(readme, /声ID/);
  assert.match(readme, /表情差分/);
  assert.match(readme, /衣装差分/);
  assert.match(readme, /背景画像/);
  assert.match(readme, /地の文/);
  assert.match(readme, /削除保護/);

  assert.match(readme, /###\s+新しい作品をつくる/);
  assert.match(readme, /作品棚/);
  assert.match(readme, /ネイティブ/);

  assert.match(readme, /登退場の見せ方アニメーション/);
  assert.match(readme, /読み上げ下書きの持ち運び/);
  assert.match(readme, /\.byobu/);
  assert.match(readme, /初期OFF/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('ScriptEditor uses the shared lazy feature pattern with cancel and retry recovery', () => {
  const lazy = read('src/components/lazyFeatures.ts');
  assert.match(
    lazy,
    /export const ScriptEditorFeature\s*=\s*createLazyFeature<ScriptEditorProps>\(\(\)\s*=>\s*import\('\.\/LeftPane\/ScriptEditor'\)\.then\(\(module\)\s*=>\s*module\.ScriptEditor\)/,
  );
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /import\s*\{[^}]*ScriptEditor[^}]*\}\s*from\s*'\.\/components\/LeftPane\/ScriptEditor'/);
  assert.match(app, /ScriptEditorFeature\.Component/);
  assert.match(app, /featureName="script-editor"/);
  assert.match(app, /data-lazy-loading="script-editor"/);
  assert.match(app, /errorTitle="台本編集を読み込めませんでした。"/);
  assert.match(app, /dismissLabel="閉じる"/);
  assert.match(app, /onDismiss=\{\(\)=>closeScript\(\)\}/);
});

test('ViewerBar preloads the lazy ScriptEditor from the toolbar entry without breaking dirty navigation', () => {
  const bar = read('src/components/LeftPane/ViewerBar.tsx');
  assert.match(bar, /ScriptEditorFeature/);
  assert.match(bar, /if\(label==='台本'\)\s*ScriptEditorFeature\.preload\(\)/);
  assert.match(bar, /label="台本"[^\n]*onPointerEnter=/);
  // While the chunk is still loading no leave() exists, so switching editors must close the script first.
  const scriptOpenBlock = bar.slice(bar.indexOf('if(scriptOpen){'), bar.indexOf('if(materials)setMaterials(false);'));
  assert.match(scriptOpenBlock, /if\(!?leave\)[^{]*\{?[\s\S]{0,120}closeScript\(\)/);
});

test('heavy backup, project, charx and ZIP export modules stay out of the initial import graph', () => {
  const lazy = read('src/components/lazyFeatures.ts');
  assert.match(lazy, /createLazyLoader/);
  for (const module of ['backup', 'project', 'charxParser', 'packAudio']) {
    assert.match(lazy, new RegExp(`import\\('\\.\\./core/${module}'\\)`), `${module} must be loaded through the shared lazy loader`);
  }
  const store = read('src/store/useViewerStore.ts');
  assert.doesNotMatch(store, /import\s*\{[^}]*\}\s*from\s*'\.\.\/core\/backup'/);
  assert.doesNotMatch(store, /import\s*\{[^}]*\}\s*from\s*'\.\.\/core\/project'/);
  assert.doesNotMatch(store, /import\s*\{[^}]*\}\s*from\s*'\.\.\/core\/charxParser'/);
  const empty = read('src/components/ByobuEmpty.tsx');
  assert.doesNotMatch(empty, /import\s*\{[^}]*saveProject[^}]*\}\s*from\s*'\.\.\/core\/project'/);
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.doesNotMatch(chat, /import\s*\{[^}]*packAudio[^}]*\}\s*from\s*'\.\.\/\.\.\/core\/packAudio'/);
  // Real dynamic imports, not a threshold change or manual chunking.
  const vite = read('vite.config.ts');
  assert.doesNotMatch(vite, /manualChunks|chunkSizeWarningLimit/);
});

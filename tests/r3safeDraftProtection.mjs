import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {buildDictionary} from '../src/i18n/runtime.ts';
import {
  createLoreDrafts,
  loreDraftBaseline,
  loreDraftTouched,
  loreRows,
  retainLoreDraftsOnRetry,
} from '../src/components/LeftPane/loreTranslateModel.ts';
import {mergeTranslationRetry} from '../src/components/LeftPane/translationDraftModel.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const entry = (over = {}) => ({
  id: 'l1',
  name: 'Hero',
  keys: ['hero'],
  secondaryKeys: [],
  content: 'A hero {{char}} and %s.',
  enabled: true,
  constant: false,
  caseSensitive: false,
  position: 'before_history',
  depth: 2,
  order: 10,
  ...over,
});

test('lore retry keeps edited successful rows, manual/chosen keys, and failed rows; untouched rows update', () => {
  const entries = [entry(), entry({id: 'l2', name: 'Villain', keys: ['villain'], content: 'Villain {{char}} %s.'})];
  const rows = loreRows(entries, [0, 1]);
  assert.equal(rows.length, 2);
  const initial = createLoreDrafts(entries, rows, ['英雄{{char}}%s。', '悪役{{char}}%s。'], []);
  const baselines = new Map(initial.map((d) => [d.index, loreDraftBaseline(d)]));

  // Row 0: text edited + chosen suggestion + manual key. Row 1 untouched.
  const edited = initial.map((d, i) => (i === 0 ? {...d, content: '手修正{{char}}%s。', chosen: ['勇者'], manual: '追加'} : d));
  assert.equal(loreDraftTouched(edited[0], baselines.get(edited[0].index)), true);
  assert.equal(loreDraftTouched(edited[1], baselines.get(edited[1].index)), false);

  const retry = createLoreDrafts(entries, rows, ['新英雄{{char}}%s。', '新悪役{{char}}%s。'], []);
  const merged = retainLoreDraftsOnRetry({
    previous: edited,
    baselines,
    next: retry,
    failed: new Set(),
  });
  assert.deepEqual(merged.drafts.map((d) => d.content), ['手修正{{char}}%s。', '新悪役{{char}}%s。']);
  assert.deepEqual(merged.drafts[0].chosen, ['勇者']);
  assert.equal(merged.drafts[0].manual, '追加');
  assert.deepEqual(merged.kept, [0]);
  // The kept row keeps its old baseline, so later retries still protect it.
  assert.equal(merged.baselines.get(0).content, '英雄{{char}}%s。');
  assert.equal(merged.baselines.get(1).content, '新悪役{{char}}%s。');

  // Partial success: failed row 1 keeps its previous even if untouched; row 0 edited also keeps.
  const retry2 = createLoreDrafts(entries, rows, ['もっと新{{char}}%s。', '失敗訳{{char}}%s。'], []);
  const merged2 = retainLoreDraftsOnRetry({
    previous: merged.drafts,
    baselines: merged.baselines,
    next: retry2,
    failed: new Set([1]),
  });
  assert.deepEqual(merged2.drafts.map((d) => d.content), ['手修正{{char}}%s。', '新悪役{{char}}%s。']);
  assert.equal(merged2.drafts[0].manual, '追加');
  assert.deepEqual(merged2.kept, [0, 1]);
  // PLaMo-skipped rows are protected just like touched/failed rows.
  const skippedRetry = retainLoreDraftsOnRetry({
    previous: merged.drafts,
    baselines: merged.baselines,
    next: createLoreDrafts(entries, rows, ['skip英雄{{char}}%s。', 'skip悪役{{char}}%s。'], []),
    failed: new Set(),
    skipped: new Set([1]),
  });
  assert.deepEqual(skippedRetry.drafts.map((d) => d.content), ['手修正{{char}}%s。', '新悪役{{char}}%s。']);
  assert.deepEqual(skippedRetry.kept, [0, 1]);
});

test('body retry preserves failed, skipped and edited rows plus skip flags; only untouched rows update', () => {
  const first = mergeTranslationRetry({
    next: ['月が昇る。', '雪が降る。', '風が吹く。'],
    failed: new Set(),
  });
  assert.deepEqual(first.draft, ['月が昇る。', '雪が降る。', '風が吹く。']);
  assert.deepEqual(first.baseline, first.draft);
  assert.deepEqual(first.skip, [false, false, false]);
  assert.deepEqual(first.kept, []);

  // Row 0 edited, row 1 skipped, row 2 untouched.
  const edited = ['手修正の月。', '雪が降る。', '風が吹く。'];
  const skipped = [false, true, false];
  const retry = mergeTranslationRetry({
    previous: edited,
    baseline: first.baseline,
    skipped,
    next: ['新しい月。', '新しい雪。', '新しい風。'],
    failed: new Set(),
  });
  assert.deepEqual(retry.draft, ['手修正の月。', '雪が降る。', '新しい風。']);
  assert.deepEqual(retry.skip, [false, true, false]);
  assert.deepEqual(retry.kept, [0, 1]);
  assert.equal(retry.baseline[0], '月が昇る。');
  assert.equal(retry.baseline[2], '新しい風。');

  // Partial failure: row 2 now untouched but failed => previous kept, row 0 edited still kept.
  const partial = mergeTranslationRetry({
    previous: retry.draft,
    baseline: retry.baseline,
    skipped: retry.skip,
    next: ['別の月。', '別の雪。', '別の風。'],
    failed: new Set([2]),
  });
  assert.deepEqual(partial.draft, ['手修正の月。', '雪が降る。', '新しい風。']);
  assert.deepEqual(partial.kept, [0, 1, 2]);
  assert.deepEqual(partial.skip, [false, true, false]);

  // A cleared skip on an untouched row lets the retry apply normally.
  const unskipped = mergeTranslationRetry({
    previous: retry.draft,
    baseline: retry.baseline,
    skipped: [false, false, false],
    next: ['別の月。', '別の雪。', '別の風。'],
    failed: new Set(),
  });
  assert.deepEqual(unskipped.draft, ['手修正の月。', '別の雪。', '別の風。']);
  assert.deepEqual(unskipped.skip, [false, false, false]);
  assert.deepEqual(unskipped.kept, [0]);
});

test('owned sources wire the shared draft protections and new confirmation dictionary key', () => {
  const lore = read('src/components/LeftPane/LoreTranslate.tsx');
  const panel = read('src/components/LeftPane/TranslationPanel.tsx');
  const script = read('src/components/LeftPane/ScriptEditor.tsx');
  const pane = read('src/components/FloatingPane.tsx');
  const windowSrc = read('src/components/LeftPane/LoreTranslateWindow.tsx');

  // Lore: method/notes confirm, guard registration, retry merge, focus trap.
  assert.match(lore, /retainLoreDraftsOnRetry\(\{/);
  assert.match(lore, /function requestNotesChange\(/);
  assert.match(lore, /setPendingChange\(\{kind: 'method', value: next\}\)/);
  assert.match(lore, /setPendingChange\(\{kind: 'notes', value\}\)/);
  assert.match(lore, /data-lore-change-confirm-dialog/);
  assert.match(lore, /data-draft-confirm-dialog/);
  assert.match(lore, /registerGuard\(guard\)/);
  assert.match(lore, /installDraftConfirmTrap\(dialogEl/);
  assert.match(lore, /onConfirmOpenChange/);
  assert.match(lore, /discard: \(\) => discardAll\(\)/);

  // Panel: combined guard, retry merge, target/fold/notes/method confirms, focus trap.
  assert.match(panel, /mergeTranslationRetry\(\{/);
  assert.match(panel, /registerDraftGuard\?\.\(guard\)/);
  assert.match(panel, /requestDiscard\('fold'/);
  assert.match(panel, /hasAnyPending\(\)/);
  assert.match(panel, /data-translation-confirm-dialog/);
  assert.match(panel, /installDraftConfirmTrap\(dialog/);
  assert.match(panel, /loreGuardRef\.current\?\.hasPending\(\)/);
  assert.match(panel, /loreGuardRef\.current\?\.discard\(\)/);
  assert.match(panel, /setNotes\(''\)/);

  // Window: confirm state keeps the minimized window body visible for the dialog.
  assert.match(windowSrc, /onConfirmOpenChange=\{setConfirmOpen\}/);
  assert.match(windowSrc, /modalOpen=\{confirmOpen\}/);
  assert.match(pane, /modalOpen = false/);
  assert.match(pane, /const displayMinimized = minimized && !modalOpen/);
  assert.match(pane, /hidden=\{displayMinimized\}/);
  assert.match(pane, /byobu-floating-pane--confirm/);
  const loreCss = read('src/components/LeftPane/loreTranslate.css');
  assert.doesNotMatch(loreCss, /byobu-floating-body\[hidden\]\s*\{[^}]*display:\s*block !important/);

  // Script editor: child guard registration, explicit discard, minimized visibility, Esc.
  assert.match(script, /registerDraftGuard=\{guard=>\{childDraftGuardRef\.current=guard\}\}/);
  assert.match(script, /function requestChildDiscard\(/);
  assert.match(script, /function expandForDraftConfirm\(/);
  assert.match(script, /function restoreMinimizedAfterCancel\(/);
  assert.match(script, /dismissOpenDraftConfirm\(\)/);
  assert.match(script, /data-confirm-draft-note/);
  assert.match(script, /childDraftGuardRef\.current\?\.hasPending\(\)/);

  const dictDir = new URL('../src/i18n/dict/', import.meta.url);
  const modules = {};
  for (const name of readdirSync(dictDir).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(readFileSync(new URL(name, dictDir), 'utf8'));
  }
  const dict = buildDictionary(modules);
  const key = '翻訳方法や追加の指定を変えると、未保存の対訳は破棄されます。';
  assert.equal(lore.includes(`tr('${key}')`), true);
  const tuple = dict.get(key);
  assert.ok(Array.isArray(tuple) && tuple.length === 4);
  assert.doesNotMatch(tuple[1] + tuple[2], /[\u3040-\u30ff]/);
});

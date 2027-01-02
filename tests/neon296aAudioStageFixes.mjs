import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { OUTFIT_KEYS } from '../src/core/appearance.ts';
import { actorHasOutfits, outfitAbsenceNote } from '../src/components/LeftPane/lookEditorModel.ts';
import { planCastCue, validateChronology } from '../src/core/castCue.ts';
import { offstageSpeakerWarnings } from '../src/core/structurePlan.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('MEDIUM-2: ttsClient.setSaving(true) guards against concurrent take: deletion/modification and orphan note: rows', () => {
  const tts = read('src/core/ttsClient.ts');
  const conflictMsg = 'ほかの画面で音声の採用やメモが更新されています。再読み込みしてからやり直してください。';
  const helperIdx = tts.indexOf('const verifyTakeNotes=');
  assert.ok(helperIdx >= 0, 'ttsClient must define verifyTakeNotes helper');
  const helperBlock = tts.slice(helperIdx, helperIdx + 900);
  assert.match(helperBlock, /dbTakeKeys=new Set\(keys\.map\(\(\[,k\]\)=>k\)\.filter\(k=>k\.startsWith\('take:'\)\)\)/);
  assert.match(helperBlock, /savedTakeKeys=new Set\(Array\.from\(saved\)\.filter\(k=>k\.startsWith\('take:'\)\)\)/);
  assert.match(helperBlock, /if\(dbTakeKeys\.size!==savedTakeKeys\.size\|\|!Array\.from\(dbTakeKeys\)\.every\(k=>savedTakeKeys\.has\(k\)\)\) throw Error\(conflictMsg\);/);
  assert.match(helperBlock, /validTakeIds/);
  assert.match(helperBlock, /row\.key\.startsWith\('note:'\)&&!validTakeIds\.has\(row\.key\.slice\(5\)\)\) throw Error\(conflictMsg\);/);

  const setSavingIdx = tts.indexOf('async setSaving(');
  assert.ok(setSavingIdx >= 0, 'ttsClient must define setSaving');
  const block = tts.slice(setSavingIdx, setSavingIdx + 3200);
  assert.ok(block.includes(conflictMsg), 'conflict message must match exactly');

  const txIdx = block.indexOf("db.transaction('rw',db.audio");
  const verifyCallIdx = block.indexOf('verifyTakeNotes(keys,this.saved,data,conflictMsg)');
  const deleteIdx = block.indexOf('db.audio.bulkDelete');
  const putIdx = block.indexOf('db.audio.bulkPut');

  assert.ok(txIdx >= 0, 'setSaving(true) must use db.transaction');
  assert.ok(verifyCallIdx > txIdx && verifyCallIdx < deleteIdx, 'verifyTakeNotes must run inside tx before bulkDelete/bulkPut');
  assert.ok(deleteIdx < putIdx, 'bulkDelete must precede bulkPut');
  // Conflict error is preserved in storageWarning instead of generic quota error.
  assert.match(block, /e instanceof Error&&e\.message===conflictMsg\)\?\(e as Error\)\.message:/);
});

test('MEDIUM-3: useViewerStore exposes atomic single-transaction saveCastCuesBatch with full guards', () => {
  const store = read('src/store/useViewerStore.ts');

  // Exact interface signature
  assert.match(
    store,
    /saveCastCuesBatch:\s*\(steps:\s*ReadonlyArray<\{\s*index:\s*number;\s*timing:\s*CastTiming;\s*cue:\s*CastCue\s*\}>,\s*baseScript:\s*any,\s*allowOffstage:\s*boolean\)\s*=>\s*Promise<void>;/,
  );

  const implIdx = store.indexOf('saveCastCuesBatch: async (');
  assert.ok(implIdx >= 0, 'useViewerStore must implement saveCastCuesBatch');
  const nextMethodIdx = store.indexOf('duplicateScriptLine: async (', implIdx);
  assert.ok(nextMethodIdx > implIdx);
  const block = store.slice(implIdx, nextMethodIdx);

  // Single rw transaction on db.cartridges with ONE put
  const txMatches = block.match(/db\.transaction\('rw',\s*db\.cartridges/g) ?? [];
  assert.equal(txMatches.length, 1, 'saveCastCuesBatch must use a single db.transaction on db.cartridges');
  const putMatches = block.match(/db\.cartridges\.put\(/g) ?? [];
  assert.equal(putMatches.length, 1, 'saveCastCuesBatch must commit ONE db.cartridges.put');

  // Concurrent-edit guards matching saveCastCue
  assert.match(block, /const fresh = await freshWork\(workId\);/);
  assert.match(block, /if \(!sameValue\(fresh\.card, baseSnapshot\) \|\| !sameValue\(current\.card, baseSnapshot\)\)/);
  assert.match(block, /if \(!sameValue\(baseExpected, storedScript\)\)/);
  assert.match(block, /for \(const step of steps\)\s*\{\s*cur = planCastCue\(cur, step\.index, step\.timing, step\.cue\);\s*\}/);
  assert.match(block, /validateChronology\(cur\);/);
  assert.match(block, /offstageSpeakerWarnings\(storedScript, cur\)/);
  assert.match(block, /if \(warnings\.length && allowOffstage !== true\)/);
  assert.match(block, /const issue = scriptEditIssue\(cur\);/);
  assert.match(block, /invalidateStructureHistoryFor\(workId\);/);
  assert.match(block, /if \(state\.activeCartridge\?\.id !== workId\)/);

  // Behavioral verification of multi-step sequential batch planning + offstage guard
  const baseScript = {
    cast: {
      narrator: { name: '地の文', slot: 0 },
      a: { name: '翠露', slot: 1 },
      b: { name: '紅玉', slot: 2 },
    },
    initialCast: ['a'],
    lines: [
      { lineId: 'l0', speaker: 'a', text: '1行目' },
      { lineId: 'l1', speaker: 'b', text: '2行目' },
      { lineId: 'l2', speaker: 'a', text: '3行目' },
    ],
  };
  const steps = [
    { index: 1, timing: 'start', cue: { enter: ['b'] } },
    { index: 1, timing: 'end', cue: { exit: ['a'] } },
  ];
  let cur = baseScript;
  for (const step of steps) {
    cur = planCastCue(cur, step.index, step.timing, step.cue);
  }
  assert.doesNotThrow(() => validateChronology(cur));
  assert.deepEqual(cur.lines[1].enter, ['b']);
  assert.deepEqual(cur.lines[1].afterCast, { exit: ['a'] });
  // Line 2 has speaker 'a' who exited at line 1 end -> offstage warning must be detected
  const warnings = offstageSpeakerWarnings(baseScript, cur);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].afterLine, 3);
  assert.equal(warnings[0].speakerName, '翠露');
});

test('MEDIUM-5: SoundWave.tsx and useCueLengths.ts block stale (pending-review) voice and pass 0-based line index', () => {
  const wave = read('src/components/RightPane/SoundWave.tsx');
  assert.match(wave, /!ttsClient\.isStaleLine\(i\)/, 'SoundWave must check ttsClient.isStaleLine(i) before reading audio');
  assert.match(
    wave,
    /ttsClient\.original\(l\.audioParts,\s*script\.cast\[l\.speaker\]\.voice,\s*(?:lineAudioText\(l\)|l\.text),\s*i\)/,
    'SoundWave must pass 0-based line index as 4th arg to ttsClient.original',
  );
  // Stale check must precede takeData/original
  const waveStaleIdx = wave.indexOf('!ttsClient.isStaleLine(i)');
  const waveTakeIdx = wave.indexOf('ttsClient.takeData(take)');
  assert.ok(waveStaleIdx >= 0 && waveStaleIdx < waveTakeIdx, 'SoundWave stale check must run before takeData/original');

  const cueLengths = read('src/components/RightPane/useCueLengths.ts');
  assert.match(
    cueLengths,
    /ttsClient\.isStaleLine\(voiceLine\(work,start\+i\)\)\?null:ttsClient\.measurementKey\(/,
    'useCueLengths must treat stale lines as null (unready) in measurement keys',
  );
  assert.match(
    cueLengths,
    /if\(ttsClient\.isStaleLine\(at\)\)throw Error\(\);/,
    'useCueLengths must re-check ttsClient.isStaleLine(i) before reading audio in effect',
  );
  assert.match(
    cueLengths,
    /ttsClient\.original\(l\.audioParts,\s*voice,\s*(?:lineAudioText\(l\)|l\.text),\s*at\)/,
    'useCueLengths must pass 0-based line index as 4th arg to ttsClient.original',
  );
});

test('LOW / Helium Task #2: TheatreViewer.tsx adds setTimeout fallback for exit ghost cleanup with pause/unmount guards', () => {
  const theatre = read('src/components/RightPane/TheatreViewer.tsx');
  assert.match(theatre, /ghostTimersRef=useRef<Map<string,ReturnType<typeof setTimeout>>>\(new Map\(\)\)/);
  assert.match(theatre, /if\(paused\|\|!ghosts\.length\)\{\s*clearAll\(\);/);
  assert.match(theatre, /const delay=Math\.max\(0,ghost\.anim\.ms\)\+120;/);
  assert.match(theatre, /setTimeout\(\(\)=>\{[\s\S]*timers\.delete\(ghost\.key\);[\s\S]*setGhosts\(prev=>/);
  assert.match(theatre, /\},\[ghosts,paused\]\);/);
  // Unmount cleanup clears all remaining timers
  assert.match(theatre, /useEffect\(\(\)=>\(\)=>\{\s*for\(const timer of ghostTimersRef\.current\.values\(\)\)clearTimeout\(timer\);\s*ghostTimersRef\.current\.clear\(\);\s*\},\[\]\);/);
});

test('LOW / Helium Task #3 + Low #1: VisualPane restricts exitActorId to activeCues exit/replace and fuf-pane.css uses --cast-anim-ms', () => {
  const visual = read('src/components/RightPane/VisualPane.tsx');
  assert.doesNotMatch(
    visual,
    /const exitActorId[\s\S]{0,120}Object\.keys\(script\.cast\)/,
    'exitActorId must not scan all Object.keys(script.cast)',
  );
  assert.match(visual, /const activeExitIds:\s*string\[\]\s*=\s*\[\];/);
  assert.match(visual, /if \(Array\.isArray\(c\.exit\)\)/);
  assert.match(visual, /for \(const from of Object\.keys\(c\.replace\)\)/);
  assert.match(
    visual,
    /const exitActorId = slotHidden && activeExitIds\.length && script\?\.cast\s*\?\s*activeExitIds\.find\(/,
  );
  assert.match(
    visual,
    /\.\.\.\(useExitAnim\s+\?\s+\{\s*'--cast-anim-ms':\s*`\$\{exitAnim!\.ms\}ms`,\s*animationPlayState:\s*pausedStyle\s*\}\s*:/,
  );

  const css = read('src/styles/fuf-pane.css');
  const hiddenRuleMatch = css.match(/\.fuf-multi > figure\[aria-hidden="true"\]\s*\{[^}]*\}/);
  assert.ok(hiddenRuleMatch, 'fuf-pane.css must define .fuf-multi > figure[aria-hidden="true"]');
  const hiddenRule = hiddenRuleMatch[0];
  assert.match(hiddenRule, /visibility 0s var\(--cast-anim-ms,\s*500ms\)/);
  assert.doesNotMatch(hiddenRule, /visibility 0s 500ms/);
});

test('LOW #2: lookEditorModel.ts actorHasOutfits uses OUTFIT_KEYS (outfits, outfit, costume)', () => {
  assert.deepEqual([...OUTFIT_KEYS], ['outfits', 'outfit', 'costume']);
  const src = read('src/components/LeftPane/lookEditorModel.ts');
  assert.match(src, /import \{OUTFIT_KEYS\} from '\.\.\/\.\.\/core\/appearance\.ts';/);
  assert.match(src, /for \(const key of OUTFIT_KEYS\)/);

  assert.equal(actorHasOutfits(null), false);
  assert.equal(actorHasOutfits({}), false);
  assert.equal(actorHasOutfits({ outfits: {} }), false);
  assert.equal(actorHasOutfits({ outfits: { ' ': 'img.png' }, outfit: { a: '   ' }, costume: ['bad'] }), false);
  assert.equal(actorHasOutfits({ outfits: { casual: 'hero_casual' } }), true);
  assert.equal(actorHasOutfits({ outfit: { formal: 'hero_formal' } }), true);
  assert.equal(actorHasOutfits({ costume: { battle: 'hero_battle' } }), true);

  // outfitAbsenceNote uses actorHasOutfits so costume-only actors with missing assets get the missing-asset note.
  assert.equal(
    outfitAbsenceNote({ costume: { battle: 'hero_battle' } }, []),
    '衣装の差分素材が見つからないため、衣装は変更できません。',
  );
  assert.equal(
    outfitAbsenceNote({ expressions: { normal: 'hero_normal' } }, []),
    'この人物には衣装の差分がありません。表情のみ変更できます。',
  );
});

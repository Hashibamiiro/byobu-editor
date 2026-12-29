import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const chat = () => read('src/components/LeftPane/ChatStream.tsx').replace(/\r\n/g, '\n');

test('a body click near the natural line end keeps its pending selection until the 350ms timer fires', () => {
  const src = chat();
  // Independent token, not the playback run id: a natural end clears castTurn
  // without invalidating the click that happened just before it.
  assert.match(src, /const selection=React\.useRef\(0\);/);
  assert.match(src, /const cancelPendingSeek=\(\)=>\{/);
  assert.match(src, /const token=selection\.current;/);
  assert.match(src, /if \(selection\.current!==token\) return;\s*seek\(index\);/);
  assert.doesNotMatch(src, /castTurn\?\.run===castTurn\.run/);

  // Explicit follow-up operations must cancel the pending selection.
  for (const snippet of [
    'const playManual=(index:number,continuous:boolean)=>{cancelPendingSeek();play(index,continuous);};',
    'const toggle=async()=>{\n    cancelPendingSeek();',
    'const seek=(index:number)=>{\n    cancelPendingSeek();',
    'const stop=()=>{cancelPendingSeek();clearScene(true);};',
    'const goHome=()=>{\n    cancelPendingSeek();',
    'onDoubleClick={()=>{cancelPendingSeek();if(!nav&&!soundOpen&&!scriptOpen)play(i,true)}}',
  ]) {
    assert.ok(src.includes(snippet), `missing pending-seek invalidation: ${snippet}`);
  }
  // Natural transitions (final stop and automatic next-line advance) keep the
  // pending selection; only explicit actions invalidate it.
  assert.match(src, /useViewerStore\.setState\(\{stagePosition:\{owner:activeCartridge!,index\}\}\);\s*clearScene\(true\);/);
  assert.match(src, /if \(index \+ 1 < lines\.length\) play\(index\+1,true,run\);/);
  assert.match(src, /play\(index \+ 1, true, run\);/);
  // The automatic and voiceless-skip paths call play() without cancellation.
  assert.doesNotMatch(src, /const play = [^\n]*=>\{\s*\n\s*cancelPendingSeek\(\);/);
  // Pending selection must not rely on a stale render's castTurn.
  assert.match(src, /if\(useViewerStore\.getState\(\)\.castTurn\) clearScene\(true\);/);
});

test('folded minimal dock can run Home through the shared keyboard target', () => {
  const src = chat();
  assert.match(
    src,
    /<button hidden data-first-line title="最初に戻る" disabled=\{!pos&&!castTurn\} onClick=\{goHome\}>↺<\/button>/,
  );
  assert.match(
    src,
    /<button data-first-line title="最初に戻る" disabled=\{!pos&&!castTurn\} onClick=\{goHome\}>↺<\/button>/,
  );
  assert.match(src, /\['home','\[data-first-line\]'\]/);
});

test('voice skips resolve the next voiced target before seeking the shared loops', () => {
  const src = chat();
  assert.match(src, /let seekIndex = index;/);
  assert.match(src, /if \(candActor && \(candActor\.voice \|\| candAudio\)\) break;/);
  assert.match(src, /moving\.current = !!\(prior && line && seekIndex < lines\.length && previous\?\.owner===activeCartridge\);/);
  assert.match(src, /if \(moving\.current\) mix\.seek\(script\.sounds \?\? \[\],seekIndex\+1\);/);
});

test('line audio edit button exposes data-edit-line-audio for the matching CSS', () => {
  const src = chat();
  assert.match(
    src,
    /<button data-edit-line-audio title="この行の音声を編集" onClick=\{\(\)=>openEditor\(pos\)\}>編集<\/button>/,
  );
});

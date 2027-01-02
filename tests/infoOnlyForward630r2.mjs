import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nextLineTarget} from '../src/core/playback.ts';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const line = (name, extra = {}) => ({speaker: 'a', text: name, ...extra});

test('nextLineTarget resolves the next voiced line forward across info-only lines', () => {
  const lines = [
    line('one', {lineId: 'l0'}),
    line('info', {lineId: 'l1', infoOnly: true}),
    line('three', {lineId: 'l2'}),
    line('four', {lineId: 'l3'}),
  ];
  const voiced = () => true;
  assert.deepEqual(nextLineTarget(lines, 0, voiced), {index: 2, voiced: true});
  assert.deepEqual(nextLineTarget(lines, 1, voiced), {index: 2, voiced: true});
  assert.deepEqual(nextLineTarget(lines, 2, voiced), {index: 3, voiced: true});
  assert.equal(nextLineTarget(lines, 3, voiced), null);
});

test('nextLineTarget skips consecutive info-only and voiceless rows', () => {
  const lines = [
    line('voiced', {lineId: 'l0'}),
    line('info1', {lineId: 'l1', infoOnly: true}),
    line('mute', {lineId: 'l2'}),
    line('info2', {lineId: 'l3', infoOnly: true}),
    line('last', {lineId: 'l4'}),
  ];
  const hasVoice = (index) => index === 4;
  assert.deepEqual(nextLineTarget(lines, 0, hasVoice), {index: 4, voiced: true});
  assert.deepEqual(nextLineTarget(lines, 1, hasVoice), {index: 4, voiced: true});
  assert.deepEqual(nextLineTarget(lines, 2, hasVoice), {index: 4, voiced: true});
  assert.deepEqual(nextLineTarget(lines, 3, hasVoice), {index: 4, voiced: true});
  assert.equal(nextLineTarget(lines, 4, hasVoice), null);
});

test('nextLineTarget falls back to selecting the immediately next line when no voiced line follows', () => {
  const trailingInfo = [
    line('audio0', {lineId: 'l0'}),
    line('audio1', {lineId: 'l1'}),
    line('info2', {lineId: 'l2', infoOnly: true}),
    line('info3', {lineId: 'l3', infoOnly: true}),
  ];
  assert.deepEqual(nextLineTarget(trailingInfo, 0, (i) => i === 0 || i === 1), {index: 1, voiced: true});
  assert.deepEqual(nextLineTarget(trailingInfo, 1, (i) => i === 0 || i === 1), {index: 2, voiced: false});
  assert.deepEqual(nextLineTarget(trailingInfo, 2, (i) => i === 0 || i === 1), {index: 3, voiced: false});
  assert.equal(nextLineTarget(trailingInfo, 3, (i) => i === 0 || i === 1), null);

  // Text-only works (for example narrator voice unset) still advance one row per press.
  const textOnly = [line('t0'), line('t1'), line('t2')];
  assert.deepEqual(nextLineTarget(textOnly, 0, () => false), {index: 1, voiced: false});
  assert.deepEqual(nextLineTarget(textOnly, 1, () => false), {index: 2, voiced: false});
  assert.equal(nextLineTarget(textOnly, 2, () => false), null);

  // Explicit `infoOnly: true` only; a truthy string is not an info-only line.
  assert.deepEqual(nextLineTarget([line('x', {infoOnly: 'true'}), line('y')], 0, () => true), {index: 1, voiced: true});
  assert.equal(nextLineTarget([], 0, () => true), null);
  assert.equal(nextLineTarget(textOnly, -1, () => true), null);
  assert.equal(nextLineTarget(textOnly, Number.NaN, () => true), null);
});

test('ChatStream routes K, the full dock and the folded minimal dock through the forward resolver', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /import\s*\{[^}]*nextLineTarget[^}]*\}\s*from\s*'\.\.\/\.\.\/core\/playback'/);
  assert.match(chat, /const\s+playNext=\(\)=>/);
  const forward = chat.slice(chat.indexOf('const playNext=()=>'), chat.indexOf('const toggle=async'));
  assert.ok(forward.length > 0, 'playNext implementation is present');
  // Read the live cursor so repeated K/button presses each advance once.
  assert.match(forward, /const live=useViewerStore\.getState\(\);/);
  assert.match(forward, /const livePos=Math\.max\(0,Math\.min\(soundLine \?\? live\.castTurn\?\.index \?\? \(live\.stagePosition\?\.owner===activeCartridge\?live\.stagePosition\.index:0\),lines\.length-1\)\);/);
  assert.match(forward, /nextLineTarget\(lines,\s*livePos,\s*i=>\{/);
  assert.match(forward, /ttsClient\.chosen\(at\(i\)\)/);
  assert.match(forward, /candAudio/);
  assert.match(forward, /actor\.voice\s*\|\|\s*candAudio/);
  assert.match(forward, /if\s*\(!forward\)return;/);
  assert.match(forward, /cancelPendingSeek\(\);/);
  assert.match(forward, /if\s*\(forward\.voiced\)\s*play\(forward\.index,\s*true\);/);
  assert.match(forward, /else\s+seek\(forward\.index\);/);
  // Both the full and folded minimal dock next buttons share the forward resolver.
  const nextButtons = [...chat.matchAll(/<button data-next-line title="次の台詞" disabled=\{pos===lines\.length-1\} onClick=\{\(\)=>([^}]*)\}>▶<\/button>/g)];
  assert.equal(nextButtons.length, 2);
  for (const match of nextButtons) assert.equal(match[1].trim(), 'playNext()');
  assert.doesNotMatch(chat, /data-next-line[^>]*playManual\(pos\+1/);
  // K still targets the visible next-line button; info click and repeat keep their paths.
  assert.match(chat, /\[['"]k['"],'\[data-next-line\]'\]/);
  assert.match(chat, /if\(infoOnlyLine\)\{playManual\(i,true\);return;\}/);
  assert.match(chat, /data-repeat onClick=\{\(\)=>playManual\(pos,false\)\}/);
  // Shortcut guards stay intact: overlays/editors/held modifiers/inputs never trigger K/J.
  assert.ok(chat.includes("if(useSoundNav.getState().line!==null||document.querySelector('dialog:modal,[aria-modal=\"true\"],[role=\"alertdialog\"],.direction-panel,.script-editor,"));
  assert.match(chat, /if\(e\.defaultPrevented\|\|e\.isComposing\|\|e\.metaKey\|\|e\.altKey\|\|e\.ctrlKey\|\|e\.shiftKey\|\|e\.repeat\|\|st\.overlayMode\|\|st\.openMenu\|\|st\.mobDrawer\) return;/);
  assert.match(chat, /if\(el\.closest\?\.\('input,select,textarea,\[contenteditable=true\],a'\) \|\| \(el\.closest\?\.\('button'\) && !el\.closest\('\.audio-controls'\) && e\.key===' '\)\) return;/);
});
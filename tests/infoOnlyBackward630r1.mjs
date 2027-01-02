import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {previousLineTarget} from '../src/core/playback.ts';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const line = (name, extra = {}) => ({speaker: 'a', text: name, ...extra});

test('previousLineTarget resolves the previous voiced line backward across info-only lines', () => {
  const lines = [
    line('one', {lineId: 'l0'}),
    line('info', {lineId: 'l1', infoOnly: true}),
    line('three', {lineId: 'l2'}),
    line('four', {lineId: 'l3'}),
  ];
  const voiced = () => true;
  assert.deepEqual(previousLineTarget(lines, 3, voiced), {index: 2, voiced: true});
  assert.deepEqual(previousLineTarget(lines, 2, voiced), {index: 0, voiced: true});
  assert.deepEqual(previousLineTarget(lines, 1, voiced), {index: 0, voiced: true});
  assert.equal(previousLineTarget(lines, 0, voiced), null);
});

test('previousLineTarget skips consecutive info-only and voiceless rows', () => {
  const lines = [
    line('voiced', {lineId: 'l0'}),
    line('info1', {lineId: 'l1', infoOnly: true}),
    line('mute', {lineId: 'l2'}),
    line('info2', {lineId: 'l3', infoOnly: true}),
    line('last', {lineId: 'l4'}),
  ];
  const hasVoice = (index) => index === 0 || index === 4;
  assert.deepEqual(previousLineTarget(lines, 4, hasVoice), {index: 0, voiced: true});
  assert.deepEqual(previousLineTarget(lines, 3, hasVoice), {index: 0, voiced: true});
  assert.deepEqual(previousLineTarget(lines, 2, hasVoice), {index: 0, voiced: true});
});

test('previousLineTarget falls back to selecting the immediately previous line when no voiced line is before it', () => {
  const leadingInfo = [
    line('info0', {lineId: 'l0', infoOnly: true}),
    line('info1', {lineId: 'l1', infoOnly: true}),
    line('audio2', {lineId: 'l2'}),
    line('audio3', {lineId: 'l3'}),
  ];
  assert.deepEqual(previousLineTarget(leadingInfo, 2, (i) => i === 2 || i === 3), {index: 1, voiced: false});
  assert.deepEqual(previousLineTarget(leadingInfo, 3, (i) => i === 2 || i === 3), {index: 2, voiced: true});
  assert.deepEqual(previousLineTarget(leadingInfo, 1, () => true), {index: 0, voiced: false});
  // Explicit `infoOnly: true` only; a truthy string is not an info-only line.
  assert.deepEqual(previousLineTarget([line('x', {infoOnly: 'true'}), line('y')], 1, () => true), {index: 0, voiced: true});
  assert.equal(previousLineTarget([], 1, () => true), null);
});

test('ChatStream resolves manual backward separately from forward playback and never replays the current line at an info-only barrier', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /import\s*\{[^}]*previousLineTarget[^}]*\}\s*from\s*'\.\.\/\.\.\/core\/playback'/);
  assert.match(chat, /const\s+playPrevious=\(\)=>/);
  const backward = chat.slice(chat.indexOf('const playPrevious=()=>'), chat.indexOf('const toggle=async'));
  assert.ok(backward.length > 0, 'playPrevious implementation is present');
  assert.match(backward, /cancelPendingSeek\(\);/);
  assert.match(backward, /previousLineTarget\(lines,\s*livePos,\s*i=>\{/);
  assert.match(backward, /ttsClient\.chosen\(at\(i\)\)/);
  assert.match(backward, /candAudio/);
  assert.match(backward, /actor\.voice\s*\|\|\s*candAudio/);
  assert.match(backward, /if\s*\(backward\.voiced\)\s*play\(backward\.index,\s*true\);/);
  assert.match(backward, /else\s+seek\(backward\.index\);/);
  // Both the full and folded minimal dock prev buttons share the backward resolver.
  const prevButtons = [...chat.matchAll(/<button data-prev-line title="前の台詞" disabled=\{!pos\} onClick=\{\(\)=>([^}]*)\}>◀<\/button>/g)];
  assert.equal(prevButtons.length, 2);
  for (const match of prevButtons) assert.equal(match[1].trim(), 'playPrevious()');
  assert.doesNotMatch(chat, /data-prev-line[^>]*playManual\(pos-1/);
  // J still targets the visible previous-line button; forward next now shares
  // the mirrored forward resolver (nextLineTarget) for text-only works; info click and repeat are unchanged.
  assert.match(chat, /\['j','\[data-prev-line\]'\]/);
  assert.match(chat, /\['k','\[data-next-line\]'\]/);
  assert.match(chat, /data-next-line title="次の台詞"[^>]*onClick=\{\(\)=>playNext\(\)\}/);
  assert.match(chat, /if\(infoOnlyLine\)\{playManual\(i,true\);return;\}/);
  assert.match(chat, /data-repeat onClick=\{\(\)=>playManual\(pos,false\)\}/);
});

test('generation button shows the voice and info-only line breakdown when info-only rows exist', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /const \{ready, total: audioTotal, infoOnly: infoTotal\}=audioProgress\(lines,/);
  assert.match(chat, /\{ready\}\/\{audioTotal\}\{infoTotal\?`（音声\$\{audioTotal\}行・情報\$\{infoTotal\}行）`:''\}/);
});

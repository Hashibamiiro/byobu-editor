import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  isInfoOnlyLine,
  lineAudioText,
  audioProgress,
} from '../src/core/playback.ts';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('infoOnly helper only treats explicit true as audio-less and reading falls back to text', () => {
  assert.equal(isInfoOnlyLine({infoOnly: true, text: 'x'}), true);
  assert.equal(isInfoOnlyLine({infoOnly: 'true', text: 'x'}), false);
  assert.equal(isInfoOnlyLine({infoOnly: 1, text: 'x'}), false);
  assert.equal(isInfoOnlyLine({text: 'x'}), false);
  assert.equal(isInfoOnlyLine(null), false);

  assert.equal(lineAudioText({text: '**本文**', reading: '読み上げ'}), '読み上げ');
  assert.equal(lineAudioText({text: '本文', reading: '   '}), '本文');
  assert.equal(lineAudioText({text: '本文'}), '本文');
  assert.equal(lineAudioText({text: '本文', infoOnly: true}), '本文');
  assert.equal(lineAudioText(null), '');
});

test('audioProgress excludes info-only lines from both readiness and totals', () => {
  const lines = [
    {text: 'a'},
    {text: '説明', infoOnly: true},
    {text: 'b'},
    {text: '説明2', infoOnly: true},
  ];
  const progress = audioProgress(lines, (i) => i === 0 || i === 2);
  assert.deepEqual(progress, {ready: 2, total: 2, infoOnly: 2});
  assert.deepEqual(audioProgress(lines, (i) => i === 0), {ready: 1, total: 2, infoOnly: 2});
  assert.deepEqual(audioProgress([{text: 'only', infoOnly: true}], () => true), {ready: 0, total: 0, infoOnly: 1});
});

test('ChatStream excludes info-only lines from jobs, batch queue, progress counts and direct editors', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /import\s*\{\s*StoryText\s*\}\s*from\s*'\.\.\/StoryText'/);
  assert.match(chat, /isInfoOnlyLine/);
  assert.match(chat, /lineAudioText/);
  assert.match(chat, /audioProgress/);
  // Every audio text path uses reading || text, never line.text directly.
  assert.match(chat, /const\s+audioTexts=lines\.map\(lineAudioText\)/);
  assert.match(chat, /text:audioTexts\[i\]/);
  assert.match(chat, /ttsClient\.failure\(actor\.voice,\s*speakText\)/);
  assert.match(chat, /ttsClient\.speak\(actor\.voice,\s*speakText,\s*at\(index\)\)/);
  assert.match(chat, /ttsClient\.knownSeconds\(ctx,\s*at\(n-1\),\s*l\.audioParts,\s*script\.cast\[l\.speaker\]\.voice,\s*lineAudioText\(l\)\)/);
  assert.doesNotMatch(chat, /ttsClient\.speak\(actor\.voice,\s*line\.text/);
  assert.doesNotMatch(chat, /ttsClient\.failure\(actor\.voice,\s*line\.text/);
  assert.doesNotMatch(chat, /ttsClient\.knownSeconds\([^)]*,\s*l\.text\)/);
  assert.match(chat, /<TakeEditorFeature\.Component[^>]*text=\{lineAudioText\(lines\[editor\]\)\}/);

  // Info-only lines are marked before origin/status calculation and never standard jobs.
  assert.match(chat, /infoOnly\[j\.quoteIndex\]\?'info'/);
  assert.match(chat, /if\(infoOnly\[i\]\)return 'info';/);
  assert.match(chat, /audioProgress\(lines/);
  assert.match(chat, /const\s+standard=jobs\.filter\(j=>origins\[j\.quoteIndex\]==='generated'&&!!j\.voice\);/);
  assert.match(chat, /ready===\s*audioTotal/);
  assert.match(chat, /\{ready\}\/\{audioTotal\}/);
  assert.doesNotMatch(chat, /\{ready\}\/\{lines\.length\}/);
  // Direct editor paths refuse info-only lines.
  assert.match(chat, /const openEditor=\(i:number\)=>\{\s*if\(reading\|\|ttsClient\.loadingAudio\|\|isInfoOnlyLine\(lines\[i\]\)\)return;/);
});

test('ChatStream skips audio for info-only lines while applying start/end visual cues and forwarding', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  const playStart = chat.indexOf('const play = ');
  const playEnd = chat.indexOf('const style: React.CSSProperties', playStart);
  const play = chat.slice(playStart, playEnd);
  assert.match(play, /const infoLine=isInfoOnlyLine\(line\);/);
  assert.match(play, /if \(!infoLine && ttsClient\.loadingAudio\) return;/);
  assert.match(play, /if\(!infoLine && ttsClient\.isStaleLine\(at\(index\)\)\)/);
  // Skip info-only/voiceless targets before seeking the mixer.
  assert.match(play, /if \(isInfoOnlyLine\(cand\)\) \{ seekIndex\+\+; continue; \}/);
  // Info-only branch comes before actor/voice rejection and audio playback.
  const infoBranch = play.indexOf('if (infoLine)');
  const voiceGuard = play.indexOf('if (!silent && (!actor || (!actor.voice && !hasAudio)))');
  assert.ok(infoBranch > 0 && infoBranch < voiceGuard, 'info-only branch must precede voice guard');
  const branch = play.slice(infoBranch, voiceGuard);
  assert.match(branch, /const turn: NonNullable<typeof castTurn>\s*=\s*\{run,paused:false,leaving:false,index,previousIndex,\s*slot:/);
  assert.match(branch, /useViewerStore\.setState\(\{castTurn:turn,stagePosition:\{owner:activeCartridge,index\}\}\);/);
  assert.match(branch, /markCastEnded\(ownerId,index\);/);
  assert.match(branch, /if \(index \+ 1 < lines\.length\) play\(index \+ 1, true, run\);/);
  assert.match(branch, /clearScene\(true\);/);
  assert.doesNotMatch(branch, /ttsClient\.(speak|playTake|playPacked)|mix\.prepare/);
  // Clicking an info-only line's play control manually forwards instead of blocking.
  assert.match(chat, /if\(infoOnlyLine\)\{playManual\(i,true\);return;\}\s*selected\?stop\(\):playManual\(i,false\)/);
  // CastStory entry accepts info-only lines that lack a cast voice/actor.
  assert.match(chat, /story\.lines\.every\(l => l && typeof l\.text === 'string' && \(isInfoOnlyLine\(l\) \|\| typeof story\.cast\[l\.speaker\]\?\.voice === 'string'\)\)/);
});

test('ChatStream renders info status/style without actor label and StoryText for normal cast lines', () => {
  const chat = read('src/components/LeftPane/ChatStream.tsx');
  assert.match(chat, /data-info-only=\{infoOnlyLine\?'true':undefined\}/);
  assert.match(chat, /className=\{infoOnlyLine\?'audio-line audio-line--info':'audio-line'\}/);
  assert.ok(chat.includes(`className="info-only-status" data-i18n-ignore="">{ui('情報のみ')}`));
  assert.match(chat, /infoOnlyLine \? <span className="info-only-mark" aria-hidden="true">ℹ<\/span>/);
  // Normal actor formatting keeps actor.name plain with data-i18n-ignore and uses StoryText for text.
  assert.match(chat, /<span className="audio-line-speaker" data-i18n-ignore="">\{actor\.name\}<\/span>/);
  assert.match(chat, /<StoryText text=\{line\.text\}\/>/);
  // Info-only render branch has no speaker prefix or brackets around text.
  const infoRenderIdx = chat.indexOf('infoOnlyLine ? (<>\n');
  assert.ok(infoRenderIdx > 0, 'info-only render branch present');
  const infoRenderEnd = chat.indexOf('</>)', infoRenderIdx);
  const infoRender = chat.slice(infoRenderIdx, infoRenderEnd > 0 ? infoRenderEnd + 3 : infoRenderIdx + 320);
  assert.doesNotMatch(infoRender, /actor\.name/);
  assert.doesNotMatch(infoRender, /「|\」/);

  const css = read('src/styles/stage.css');
  assert.match(css, /\.audio-line--info\{/);
  assert.match(css, /\.info-only-status\{/);
  assert.match(css, /\.info-only-play\{/);
});

test('related audio preview/measurement paths honor reading and skip info-only audio without hanging', () => {
  const mix = read('src/components/RightPane/MixPreview.ts');
  assert.match(mix, /isInfoOnlyLine/);
  assert.match(mix, /lineAudioText/);
  assert.match(mix, /if\(isInfoOnlyLine\(l\)\)return \[\];/);
  assert.match(mix, /ttsClient\.original\(l\.audioParts,script\.cast\[l\.speaker\]\.voice,lineAudioText\(l\),i\)/);
  assert.match(mix, /ttsClient\.knownSeconds\(ctx,n-1,l\.audioParts,script\.cast\[l\.speaker\]\.voice,lineAudioText\(l\)\)/);
  assert.match(mix, /情報のみの行は音声を再生しません/);

  const lengths = read('src/components/RightPane/useCueLengths.ts');
  assert.match(lengths, /isInfoOnlyLine\(l\)\?'info':/);
  assert.match(lengths, /isInfoOnlyLine\(l\)\)\{lengths\.push\(0\);continue;\}/);
  assert.match(lengths, /ttsClient\.original\(l\.audioParts,voice,lineAudioText\(l\),at\)/);

  const wave = read('src/components/RightPane/SoundWave.tsx');
  assert.match(wave, /!isInfoOnlyLine\(l\)/);
  assert.match(wave, /ttsClient\.original\(l\.audioParts,script\.cast\[l\.speaker\]\.voice,lineAudioText\(l\),i\)/);
});

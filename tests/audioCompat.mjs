import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_EXT_MIMES,
  audioExtForMime,
  audioMimeForExt,
  audioMimeForFile,
} from '../src/core/audioMime.ts';
import {ext} from '../src/core/stable.ts';
import {audioMimeFromFile, guessMimeForName, AUDIO_EXT_MIMES as MODEL_AUDIO_EXT_MIMES} from '../src/core/assetTrashModel.ts';
import {wavPcm16Bytes, segmentWav, audioFormatSummary, audioSummaryLine} from '../src/core/trimExport.ts';

test('shared MIME table covers every supported audio container', () => {
  assert.deepEqual(
    Object.fromEntries(['wav','mp3','ogg','m4a','mp4','flac','opus','aac'].map(k => [k, AUDIO_EXT_MIMES[k]])),
    {
      wav: 'audio/wav',
      mp3: 'audio/mpeg',
      ogg: 'audio/ogg',
      m4a: 'audio/mp4',
      mp4: 'audio/mp4',
      flac: 'audio/flac',
      opus: 'audio/ogg',
      aac: 'audio/aac',
    },
  );
  assert.equal(MODEL_AUDIO_EXT_MIMES, AUDIO_EXT_MIMES);
  assert.equal(audioMimeForExt('WAV'), 'audio/wav');
  assert.equal(audioMimeForExt('M4A'), 'audio/mp4');
  assert.equal(audioMimeForExt('opus'), 'audio/ogg');
  assert.equal(audioMimeForExt('exe'), '');
  assert.equal(audioMimeForExt('toString'), '');
  assert.equal(audioMimeForExt('__proto__'), '');
});

test('audio extension selection preserves consistent original suffixes and otherwise canonicalises', () => {
  assert.equal(audioExtForMime('audio/wav'), 'wav');
  assert.equal(audioExtForMime('audio/mpeg'), 'mp3');
  assert.equal(audioExtForMime('audio/ogg'), 'ogg');
  assert.equal(audioExtForMime('audio/ogg', 'opus'), 'opus');
  assert.equal(audioExtForMime('audio/mp4'), 'm4a');
  assert.equal(audioExtForMime('audio/mp4', 'mp4'), 'mp4');
  assert.equal(audioExtForMime('audio/mp4', 'm4a'), 'm4a');
  assert.equal(audioExtForMime('audio/flac'), 'flac');
  assert.equal(audioExtForMime('audio/aac'), 'aac');
  assert.equal(audioExtForMime('audio/x-opus'), 'opus');
  assert.equal(audioExtForMime('audio/ogg', 'mp3'), 'ogg');
  assert.equal(audioExtForMime('audio/ogg', '../x'), 'ogg');
  assert.equal(audioExtForMime('audio/webm'), 'webm');
  assert.equal(audioExtForMime('audio/mpeg', 'wav'), 'mp3');
  assert.equal(audioExtForMime('audio/not valid!'), 'bin');
});

test('stable ext uses the shared audio rules without changing image or unknown behaviour', () => {
  assert.equal(ext('image/jpeg'), 'jpg');
  assert.equal(ext('image/svg+xml'), 'svg');
  assert.equal(ext('application/octet-stream', '../x'), 'bin');
  assert.equal(ext('audio/mpeg'), 'mp3');
  assert.equal(ext('audio/wav'), 'wav');
  assert.equal(ext('audio/ogg'), 'ogg');
  assert.equal(ext('audio/ogg', 'opus'), 'opus');
  assert.equal(ext('audio/mp4'), 'm4a');
  assert.equal(ext('audio/mp4', 'mp4'), 'mp4');
  assert.equal(ext('audio/flac'), 'flac');
  assert.equal(ext('audio/aac'), 'aac');
});

test('asset model helpers use the shared audio table', () => {
  assert.deepEqual(audioMimeForFile('a.MP3', 'audio/mpeg'), {ext: 'mp3', mime: 'audio/mpeg'});
  assert.deepEqual(audioMimeForFile('voice.mp4', 'audio/mp4'), {ext: 'mp4', mime: 'audio/mp4'});
  assert.deepEqual(audioMimeForFile('voice.opus', ''), {ext: 'opus', mime: 'audio/ogg'});
  assert.equal(audioMimeForFile('voice.aac', 'video/mp4'), null);
  assert.deepEqual(audioMimeFromFile('loop.aac', ''), {ext: 'aac', mime: 'audio/aac'});
  assert.equal(guessMimeForName('track.m4a'), 'audio/mp4');
  assert.equal(guessMimeForName('track.opus'), 'audio/ogg');
});

test('PCM16 size helper agrees with segmentWav and rejects invalid frame counts', () => {
  assert.equal(wavPcm16Bytes(4, 2), 60);
  const pcm = {sampleRate: 1000, length: 4, numberOfChannels: 2, getChannelData: i => Float32Array.from([1, i ? 1 : -1, 0, 1])};
  assert.equal(segmentWav(pcm, 1, 3, 100).length, wavPcm16Bytes(2, 2));
  for (const args of [[-1, 1], [1.5, 2], [1, 0]]) assert.throws(() => wavPcm16Bytes(...args));
});

const records = [
  {name: 'tone', mime: 'audio/mpeg', size: 1000, ext: 'mp3'},
  {name: 'bgm', mime: 'audio/flac', size: 2000, ext: 'flac'},
  {name: 'voice1', mime: 'audio/wav', size: 500, ext: 'wav'},
  {name: 'unused', mime: 'audio/mp4', size: 300, ext: 'm4a'},
  {name: 'pic', mime: 'image/png', size: 4000, ext: 'png'},
];
const tracks = [
  {asset: 'tone', enabled: true, trimStartMs: 100, trimEndMs: 500},
  {asset: 'bgm', enabled: true},
];
const base = {
  records,
  optional: new Set(['unused']),
  selected: new Set(),
  tracks,
  voices: new Set(['voice1']),
  reserved: new Set(records.map(r => r.name)),
  original: false,
  compat: false,
};

test('summary reports accurate final formats for default cuts, full originals and compatibility', () => {
  const cut = audioFormatSummary(base);
  assert.deepEqual(cut.formats, {wav: 2, flac: 1});
  assert.equal(cut.total, 3);
  assert.equal(cut.converted, 1);
  assert.equal(cut.sourceBytes, 3500);
  assert.equal(cut.sizeRisk, true);

  const full = audioFormatSummary({...base, original: true});
  assert.deepEqual(full.formats, {mp3: 1, flac: 1, wav: 1});
  assert.equal(full.converted, 0);
  assert.equal(full.sourceBytes, 3500);
  assert.equal(full.sizeRisk, false);

  const compat = audioFormatSummary({...base, compat: true});
  assert.deepEqual(compat.formats, {wav: 3});
  assert.equal(compat.converted, 3);
  assert.equal(compat.sizeRisk, true);

  const fullCompat = audioFormatSummary({...base, original: true, compat: true});
  assert.deepEqual(fullCompat.formats, {wav: 3});
  assert.equal(fullCompat.converted, 3);
  assert.equal(fullCompat.original, true);
});

test('summary counts extra selected audio, generated voice entries and shared full sources', () => {
  const selected = audioFormatSummary({...base, selected: new Set(['unused']), voiceEntries: 2});
  assert.deepEqual(selected.formats, {wav: 4, flac: 1, m4a: 1});
  assert.equal(selected.total, 6);
  assert.equal(selected.converted, 1);
  assert.equal(selected.sourceBytes, 3800);

  const selectedCompat = audioFormatSummary({...base, selected: new Set(['unused']), voiceEntries: 2, compat: true});
  assert.deepEqual(selectedCompat.formats, {wav: 6});
  assert.equal(selectedCompat.converted, 6);

  const shared = audioFormatSummary({
    ...base,
    optional: new Set(['unused', 'bgm']),
    selected: new Set(),
    tracks: [{asset: 'tone', enabled: true, trimStartMs: 100, trimEndMs: 500}, {asset: 'tone', enabled: true}],
  });
  assert.deepEqual(shared.formats, {wav: 2, mp3: 1});
  assert.equal(shared.total, 3);
  assert.equal(shared.converted, 1);
});

test('summary keeps cut deduplication, preserves opus suffix and never exposes names or memos', () => {
  const dup = audioFormatSummary({
    ...base,
    optional: new Set(['unused', 'bgm']),
    selected: new Set(['unused']),
    tracks: [
      {asset: 'tone', enabled: true, trimStartMs: 100, trimEndMs: 500},
      {asset: 'tone', enabled: true, trimStartMs: 100, trimEndMs: 500},
    ],
  });
  assert.deepEqual(dup.formats, {wav: 2, m4a: 1});
  assert.equal(dup.total, 3);
  assert.equal(dup.converted, 1);

  const opus = audioFormatSummary({
    ...base,
    records: [{name: 'secret-title', mime: 'audio/ogg', size: 90, ext: 'opus'}],
    optional: new Set(),
    tracks: [],
    voices: new Set(),
    reserved: new Set(['secret-title']),
    original: true,
  });
  assert.deepEqual(opus.formats, {opus: 1});
  const serialized = JSON.stringify(opus);
  assert.equal(serialized.includes('secret-title'), false);
  assert.equal(serialized.includes('memo'), false);
});

test('summary line shows final selected formats in a stable order', () => {
  const line = audioSummaryLine(audioFormatSummary({...base, compat: true}));
  assert.equal(line, '収録する音声 3件（最終形式：WAV 3件）');
  const mixed = audioSummaryLine(audioFormatSummary(base));
  assert.equal(mixed, '収録する音声 3件（最終形式：WAV 2件 ／ FLAC 1件）');
  assert.equal(audioSummaryLine(audioFormatSummary({
    ...base,
    tracks: [],
    voices: new Set(),
    optional: new Set(records.map(r => r.name)),
    selected: new Set(),
  })), '収録する音声 0件');
});

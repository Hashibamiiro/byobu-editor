import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_EXT_MIMES,
  audioExtForMime,
  audioMimeForExt,
  audioMimeForFile,
  audioMimeFromBytes,
  resolveAudioCandidate,
  videoContainerFromBytes,
} from '../src/core/audioMime.ts';
import { audioFormatSummary, planCuts, sceneAudioNames } from '../src/core/trimExport.ts';

const ascii = (s) => Uint8Array.from([...s].map(c => c.charCodeAt(0)));
const concat = (...parts) => Uint8Array.from(parts.flatMap(p => [...p]));

function wavHead() {
  return concat(ascii('RIFF'), Uint8Array.from([0x46, 0x96, 0, 0]), ascii('WAVE'), ascii('fmt '));
}
function oggHead(codec) {
  // Ogg page header + the first packet marker that identifies the codec.
  return concat(
    ascii('OggS'), new Uint8Array(22),
    codec === 'vorbis' ? concat(Uint8Array.from([0x01]), ascii('vorbis'))
      : codec === 'opus' ? ascii('OpusHead')
        : concat(Uint8Array.from([0x80]), ascii('theora')),
  );
}
function ftyp(major, compatible = []) {
  const box = concat(
    Uint8Array.from([0, 0, 0, 0]),
    ascii('ftyp'),
    ascii(major.padEnd(4, ' ')),
    Uint8Array.from([0, 0, 0, 0]),
    ...compatible.map(b => ascii(b.padEnd(4, ' '))),
  );
  const size = box.length;
  box[0] = (size >>> 24) & 255;
  box[1] = (size >>> 16) & 255;
  box[2] = (size >>> 8) & 255;
  box[3] = size & 255;
  return box;
}

test('audioMimeFromBytes detects real container magic and rejects images and video', () => {
  assert.equal(audioMimeFromBytes(wavHead()), 'audio/wav');
  assert.equal(audioMimeFromBytes(concat(ascii('RIFF'), new Uint8Array(4), ascii('WEBP'), ascii('VP8 '))), '');
  assert.equal(audioMimeFromBytes(ascii('fLaC\x00\x00\x00"')), 'audio/flac');
  assert.equal(audioMimeFromBytes(oggHead('vorbis')), 'audio/ogg');
  assert.equal(audioMimeFromBytes(oggHead('opus')), 'audio/ogg');
  assert.equal(audioMimeFromBytes(oggHead('theora')), '');
  assert.equal(audioMimeFromBytes(concat(ascii('ID3'), new Uint8Array(8))), 'audio/mpeg');
  assert.equal(audioMimeFromBytes(Uint8Array.from([0xff, 0xfb, 0x54, 0xc0])), 'audio/mpeg');
  assert.equal(audioMimeFromBytes(Uint8Array.from([0xff, 0xf1, 0x4c, 0x40])), 'audio/aac');
  assert.equal(audioMimeFromBytes(concat(ascii('ADIF'), new Uint8Array(4))), 'audio/aac');
  assert.equal(audioMimeFromBytes(ftyp('M4A ', ['M4A ', 'isom', 'iso2'])), 'audio/mp4');
  assert.equal(audioMimeFromBytes(ftyp('isom', ['isom', 'iso2', 'mp41'])), 'audio/mp4');
  assert.equal(audioMimeFromBytes(ftyp('isom', ['isom', 'iso2', 'avc1', 'mp41'])), '');
  assert.equal(audioMimeFromBytes(ftyp('M4V ', ['M4V ', 'mp42'])), '');
  assert.equal(audioMimeFromBytes(Uint8Array.from([1, 2, 3, 4, 5, 6])), '');
  assert.equal(audioMimeFromBytes(new Uint8Array(0)), '');
});

test('videoContainerFromBytes flags real video containers without flagging audio containers', () => {
  assert.equal(videoContainerFromBytes(ftyp('isom', ['isom', 'iso2', 'avc1', 'mp41'])), true);
  assert.equal(videoContainerFromBytes(ftyp('M4V ', ['M4V ', 'mp42'])), true);
  assert.equal(videoContainerFromBytes(oggHead('theora')), true);
  assert.equal(videoContainerFromBytes(ftyp('M4A ', ['M4A ', 'isom', 'iso2'])), false);
  assert.equal(videoContainerFromBytes(oggHead('vorbis')), false);
  assert.equal(videoContainerFromBytes(wavHead()), false);
});

test('audioMimeForFile accepts generic and container-specific browser MIME quirks', () => {
  assert.deepEqual(audioMimeForFile('voice.wav', 'application/octet-stream'), {ext: 'wav', mime: 'audio/wav'});
  assert.deepEqual(audioMimeForFile('voice.mp3', ''), {ext: 'mp3', mime: 'audio/mpeg'});
  assert.deepEqual(audioMimeForFile('voice.ogg', 'application/ogg'), {ext: 'ogg', mime: 'audio/ogg'});
  assert.deepEqual(audioMimeForFile('voice.opus', 'application/ogg'), {ext: 'opus', mime: 'audio/ogg'});
  assert.deepEqual(audioMimeForFile('voice.ogg', 'video/ogg'), {ext: 'ogg', mime: 'audio/ogg'});
  assert.deepEqual(audioMimeForFile('voice.mp4', 'video/mp4'), {ext: 'mp4', mime: 'audio/mp4'});
  assert.deepEqual(audioMimeForFile('voice.m4a', 'video/mp4'), {ext: 'm4a', mime: 'audio/mp4'});
  // An .aac container is ADTS, not an ftyp MP4: keep rejecting video/mp4 there.
  assert.equal(audioMimeForFile('voice.aac', 'video/mp4'), null);
  assert.equal(audioMimeForFile('voice.wav', 'video/mp4'), null);
  assert.equal(audioMimeForFile('voice.mp4', 'video/ogg'), null);
  // Explicit non-audio types and unsupported extensions are still rejected.
  assert.equal(audioMimeForFile('evil.wav', 'text/plain'), null);
  assert.equal(audioMimeForFile('evil.wav', 'image/png'), null);
  assert.equal(audioMimeForFile('evil.exe', 'application/octet-stream'), null);
  assert.equal(audioMimeForFile('nocase', 'audio/wav'), null);
});

test('magic-based normalization maps mismatched audio names to their real container', () => {
  const wav = wavHead();
  const mp3 = Uint8Array.from([0xff, 0xfb, 0x54, 0xc0]);
  assert.equal(audioExtForMime(audioMimeFromBytes(wav), 'mp3'), 'wav');
  assert.equal(audioExtForMime(audioMimeFromBytes(mp3), 'wav'), 'mp3');
  assert.equal(audioExtForMime(audioMimeFromBytes(oggHead('vorbis')), 'wav'), 'ogg');
  assert.equal(audioExtForMime(audioMimeFromBytes(oggHead('opus')), 'opus'), 'opus');
  assert.equal(audioExtForMime(audioMimeFromBytes(ftyp('M4A ', ['M4A ', 'isom'])), 'wav'), 'm4a');
  // A mismatched but still real container maps to the canonical suffix, not the old one.
  assert.equal(audioExtForMime(audioMimeFromBytes(ftyp('M4A ', ['M4A ', 'isom'])), 'mp3'), 'm4a');
  // Shared table remains the single source for supported extensions.
  assert.equal(audioMimeForExt('opus'), AUDIO_EXT_MIMES.opus);
});

test('resolveAudioCandidate normalizes real bytes and reports type, bytes and video failures', () => {
  const wav = wavHead();
  const mp3 = Uint8Array.from([0xff, 0xfb, 0x54, 0xc0]);
  assert.deepEqual(resolveAudioCandidate('fake.mp3', 'audio/mpeg', wav), {ok: true, ext: 'wav', mime: 'audio/wav'});
  assert.deepEqual(resolveAudioCandidate('fake.wav', 'audio/wav', mp3), {ok: true, ext: 'mp3', mime: 'audio/mpeg'});
  assert.deepEqual(resolveAudioCandidate('tone.opus', 'video/ogg', oggHead('opus')), {ok: true, ext: 'opus', mime: 'audio/ogg'});
  assert.deepEqual(resolveAudioCandidate('notes.txt', 'audio/wav', wav), {ok: false, reason: 'type'});
  assert.equal(resolveAudioCandidate('x.aac', 'video/mp4', mp3).ok, false);
  assert.deepEqual(resolveAudioCandidate('broken.wav', 'audio/wav', Uint8Array.from([1, 2, 3, 4])), {ok: false, reason: 'bytes'});
  assert.deepEqual(resolveAudioCandidate('photo.wav', 'audio/wav', concat(ascii('RIFF'), new Uint8Array(4), ascii('WEBP'))), {ok: false, reason: 'bytes'});
  assert.deepEqual(resolveAudioCandidate('video.mp4', 'video/mp4', ftyp('isom', ['isom', 'iso2', 'avc1', 'mp41'])), {ok: false, reason: 'video'});
  assert.deepEqual(resolveAudioCandidate('video.ogg', 'application/ogg', oggHead('theora')), {ok: false, reason: 'video'});
});

test('sceneAudioNames extracts unique, non-empty stage.audio references only', () => {
  const manifest = {
    version: 1,
    scenes: [
      {id: 'a', charId: 'c', label: 'A', stages: [
        {index: 0, image: 'p', text: '', audio: 'scene_a'},
        {index: 1, image: 'p', text: '', audio: ''},
        {index: 2, image: 'p', text: '', audio: '  '},
        {index: 3, image: 'p', text: ''},
      ]},
      {id: 'b', charId: 'c', label: 'B', stages: [
        {index: 0, image: 'p', text: '', audio: 'scene_a'},
        {index: 1, image: 'p', text: '', audio: 'scene_b'},
      ]},
    ],
  };
  assert.deepEqual(sceneAudioNames(manifest), ['scene_a', 'scene_b']);
  assert.deepEqual(sceneAudioNames(undefined), []);
  assert.deepEqual(sceneAudioNames({version: 1}), []);
  assert.deepEqual(sceneAudioNames({version: 1, scenes: [{stages: [{audio: 5}, null]}]}), []);
});

test('trimmed source shared with stage audio counts both the cut and the full original', () => {
  const records = [
    {name: 'scene_a', mime: 'audio/mpeg', size: 1000, ext: 'mp3'},
    {name: 'voice', mime: 'audio/wav', size: 500, ext: 'wav'},
    {name: 'unused', mime: 'audio/ogg', size: 300, ext: 'ogg'},
  ];
  const tracks = [
    {asset: 'scene_a', enabled: true, trimStartMs: 100, trimEndMs: 500},
  ];
  const fullSources = new Set(['voice', 'scene_a']); // voices + scene stage audio
  const plan = planCuts(tracks, fullSources, new Set(records.map(r => r.name)));
  assert.equal(plan.cuts.get('scene_a')?.length, 1);
  assert.equal(plan.full.has('scene_a'), true, 'stage audio must keep the full original available');
  assert.equal(plan.full.has('voice'), true);

  const summary = audioFormatSummary({
    records,
    optional: new Set(['unused']),
    selected: new Set(),
    tracks,
    voices: fullSources,
    reserved: new Set(records.map(r => r.name)),
    original: false,
    compat: false,
  });
  // One cut WAV for the sound plus the original MP3 still required by the scene.
  assert.deepEqual(summary.formats, {wav: 2, mp3: 1});
  assert.equal(summary.total, 3);
  assert.equal(summary.converted, 1);
  assert.equal(summary.sourceBytes, 1500);
});

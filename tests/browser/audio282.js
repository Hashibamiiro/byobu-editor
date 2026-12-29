// Isolated browser checks for phase 2.7.8 audio integrity (localhost:4184 only).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {prepareReplacement, buildReplacementBlob} from '/src/core/assetReplace.ts';
import {restoreTrash} from '/src/core/assetTrash.ts';
import {replaceBatch, restoreBatch} from '/src/core/batchAssets.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {zipSync, unzipSync, strToU8, strFromU8} from '/node_modules/fflate/esm/browser.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    let value;
    try { value = await fn(); } catch { value = null; }
    if (value) return value;
    await sleep(50);
  }
  throw Error('timeout: ' + label);
}

async function fetchBytes(url, opts) {
  const res = await fetch(url, {cache: 'no-store', ...opts});
  if (!res.ok) throw Error(`fixture fetch failed: ${url} ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function makeWav(ms, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 8000), true);
  return new Uint8Array(buf);
}

async function makePng() {
  const canvas = document.createElement('canvas');
  canvas.width = 16; canvas.height = 12;
  const g = canvas.getContext('2d');
  g.fillStyle = '#3366aa'; g.fillRect(0, 0, 16, 12);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

function wavInfo(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = o => String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let off = 12, fmt = null, payload = null;
  while (off + 8 <= data.length) {
    const id = tag(off), size = view.getUint32(off + 4, true);
    if (id === 'fmt ') fmt = {format: view.getUint16(off + 8, true), channels: view.getUint16(off + 10, true), rate: view.getUint32(off + 12, true), bits: view.getUint16(off + 22, true)};
    else if (id === 'data') { payload = {offset: off + 8, size}; break; }
    off += 8 + size + (size & 1);
  }
  if (!fmt || !payload) return null;
  const frames = fmt.bits === 16 ? payload.size / (fmt.channels * 2) : payload.size / (fmt.channels * (fmt.bits / 8));
  return {...fmt, dataSize: payload.size, frames, durationMs: fmt.rate ? frames * 1000 / fmt.rate : 0};
}

async function decodeMs(data) {
  try {
    const buffer = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(data.slice().buffer);
    return buffer.duration * 1000;
  } catch { return 0; }
}

async function readZip(blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const card = JSON.parse(strFromU8(files['card.json']));
  const assetBytes = entry => {
    const path = entry.uri.replace(/^embeded:\/\//, '');
    return files[path] ?? files['assets/' + path];
  };
  return {files, card, assetBytes};
}

async function resetAll() {
  for (const dialog of [...document.querySelectorAll('dialog[aria-label="鑑賞版の収録確認"]')]) {
    const cancel = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'キャンセル');
    cancel?.click();
  }
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch {}
}

async function putWork(id, card, files, sceneManifest) {
  await db.cartridges.put({id, name: card.data.name || id, fileName: id + '.charx', importedAt: Date.now(), card, assetCount: files.length, sceneManifest});
  for (const f of files) {
    await db.assets.put({cartridgeId: id, name: f.name, mime: f.mime, blob: new Blob([f.bytes], {type: f.mime})});
  }
  await ttsClient.openAudio(id);
  return db.cartridges.get(id);
}

function makeCard(name, assetDefs, sounds = [], audioParts = ['vo']) {
  return {
    spec: 'chara_card_v3',
    data: {
      name,
      assets: assetDefs.map(a => ({name: a.name, uri: `embeded://assets/${a.file}`, type: a.mime.startsWith('audio/') ? 'audio' : 'image', ext: a.ext})),
      extensions: {
        byobu: {
          cast: {n: {voice: 'v'}},
          lines: [{speaker: 'n', text: 'hello', ...(audioParts ? {audioParts} : {})}],
          sounds,
        },
      },
    },
  };
}

function sceneManifestFor(image, audio) {
  return {version: 1, scenes: [{id: 's1', charId: 'n', label: '場面', stages: [{index: 0, label: '通常', image, text: '', audio}]}]};
}

async function exportWork(work, choose, {expectNoDialog = false} = {}) {
  const origCreate = URL.createObjectURL, origRevoke = URL.revokeObjectURL, origClick = HTMLAnchorElement.prototype.click;
  let captured = null, downloaded = '';
  URL.createObjectURL = obj => {
    if (obj instanceof Blob && obj.type === 'application/zip') captured = obj;
    return origCreate.call(URL, obj);
  };
  HTMLAnchorElement.prototype.click = function () { downloaded = this.download; };
  let dialog;
  try {
    const pending = packAudio(work, () => {});
    pending.catch(() => {});
    if (expectNoDialog) {
      const outcome = await Promise.race([
        pending.then(name => ({ok: true, name}), e => ({ok: false, error: e?.message ?? String(e)})),
        sleep(4000).then(() => ({timeout: true})),
      ]);
      dialog = document.querySelector('dialog[aria-label="鑑賞版の収録確認"]');
      if (dialog) {
        const cancel = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'キャンセル');
        cancel?.click();
      }
      if (outcome.timeout) return {ok: false, error: 'timeout waiting for rejection', dialogShown: !!dialog, downloaded, blob: captured};
      return {...outcome, dialogShown: !!dialog, downloaded, blob: captured};
    }
    dialog = await waitFor(() => document.querySelector('dialog[aria-label="鑑賞版の収録確認"]'), 'confirm dialog');
    const info = await choose(dialog);
    const exportBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === '鑑賞版を書き出す');
    if (!exportBtn) throw Error('export button missing');
    exportBtn.click();
    try {
      const name = await pending;
      return {ok: true, name, downloaded, blob: captured, info};
    } catch (e) {
      return {ok: false, error: e?.message ?? String(e), downloaded, blob: captured, info};
    }
  } finally {
    URL.createObjectURL = origCreate; URL.revokeObjectURL = origRevoke; HTMLAnchorElement.prototype.click = origClick;
    if (dialog?.isConnected) {
      const cancel = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'キャンセル');
      cancel?.click();
    }
  }
}

async function rejectMessage(fn) {
  try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
}

export async function exercise(fixtureBase, fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated origin http://localhost:4184');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const results = {formats: {}, scenarios: {}};

  await resetAll();

  // ---------- Real fixture import / structure ----------
  const fixtureBytes = await fetchBytes(fixtureUrl);
  const imported = await parseAndStoreCharx(new File([fixtureBytes.slice()], 'bell-278f-qa.charx', {type: 'application/zip'}));
  const fixtureWork = await db.cartridges.get(imported.id);
  const fixtureAssets = await db.assets.where('cartridgeId').equals(imported.id).toArray();
  ok('fixture imports 65 assets', fixtureWork?.assetCount === 65 && fixtureAssets.length === 65, `${fixtureWork?.assetCount}/${fixtureAssets.length}`);
  ok('fixture keeps sounds and scenes', fixtureWork?.card?.data?.extensions?.byobu?.sounds?.length === 5 && fixtureWork?.sceneManifest?.scenes?.length > 0);
  ok('fixture audio assets keep audio mime', fixtureAssets.filter(a => /\.(wav|mp3|ogg|m4a|mp4|flac|opus|aac)$/i.test(a.name || '') || a.mime.startsWith('audio/')).every(a => a.mime.startsWith('audio/')));

  // ---------- charx import integrity: magic normalization, conflicts, scenes, video ----------
  {
    const png = await makePng();
    const wav = makeWav(300);
    const mp3 = await fetchBytes(fixtureBase + '/tone.mp3');
    const videoMp4 = await fetchBytes(fixtureBase + '/video.mp4');

    const misCard = {spec: 'chara_card_v3', data: {name: 'mismatch', assets: [{name: 'tone', uri: 'embeded://assets/1.mp3', type: 'audio', ext: 'mp3'}]}};
    const misZip = zipSync({'card.json': strToU8(JSON.stringify(misCard)), 'assets/1.mp3': wav});
    const mis = await parseAndStoreCharx(new File([misZip], 'mismatch.charx'));
    const misAsset = await db.assets.get([mis.id, 'tone']);
    ok('charx audio magic normalizes WAV stored as .mp3', misAsset?.mime === 'audio/wav' && same(await bytesOf(misAsset.blob), wav), misAsset?.mime);
    ok('charx audio magic normalizes blob type', misAsset?.blob?.type === 'audio/wav', misAsset?.blob?.type);

    const octetCard = {spec: 'chara_card_v3', data: {name: 'octet', assets: [{name: 'raw', uri: 'embeded://assets/1.bin', type: 'audio', ext: 'bin'}]}};
    const octetZip = zipSync({'card.json': strToU8(JSON.stringify(octetCard)), 'assets/1.bin': mp3});
    const octet = await parseAndStoreCharx(new File([octetZip], 'octet.charx'));
    const octetAsset = await db.assets.get([octet.id, 'raw']);
    ok('charx generic extension audio is detected by magic', octetAsset?.mime === 'audio/mpeg', octetAsset?.mime);

    const conflictZip = zipSync({
      'card.json': strToU8(JSON.stringify({spec: 'chara_card_v3', data: {name: 'conflict'}})),
      'assets/bell.png': png,
      'assets/bell.wav': wav,
    });
    const conflict = await parseAndStoreCharx(new File([conflictZip], 'conflict.charx'));
    const conflictAssets = await db.assets.where('cartridgeId').equals(conflict.id).toArray();
    ok('charx same-name conflict keeps one asset', conflictAssets.length === 1 && conflictAssets[0].name === 'bell', JSON.stringify(conflictAssets.map(a => [a.name, a.mime])));
    ok('charx same-name conflict warns instead of silent drop', /同名/.test(conflict.warning || '') && /bell/.test(conflict.warning || ''), conflict.warning || '');

    const missingSceneCard = {spec: 'chara_card_v3', data: {name: 'missing-scene', assets: [{name: 'pic', uri: 'embeded://assets/pic.png', type: 'image', ext: 'png'}]}};
    const missingSceneZip = zipSync({
      'card.json': strToU8(JSON.stringify(missingSceneCard)),
      'assets/pic.png': png,
      'byobu/scenes.json': strToU8(JSON.stringify(sceneManifestFor('pic', 'lost_audio'))),
    });
    const missingErr = await rejectMessage(() => parseAndStoreCharx(new File([missingSceneZip], 'missing-scene.charx')));
    ok('charx missing stage.audio fails closed', /場面音声/.test(missingErr), missingErr);

    const validSceneCard = {spec: 'chara_card_v3', data: {name: 'scene-ok', assets: [
      {name: 'pic', uri: 'embeded://assets/pic.png', type: 'image', ext: 'png'},
      {name: 'scene_audio', uri: 'embeded://assets/s.wav', type: 'audio', ext: 'wav'},
    ]}};
    const validSceneZip = zipSync({
      'card.json': strToU8(JSON.stringify(validSceneCard)),
      'assets/pic.png': png,
      'assets/s.wav': wav,
      'byobu/scenes.json': strToU8(JSON.stringify(sceneManifestFor('pic', 'scene_audio'))),
    });
    const sceneOk = await parseAndStoreCharx(new File([validSceneZip], 'scene-ok.charx'));
    const sceneWork = await db.cartridges.get(sceneOk.id);
    const sceneAudioAsset = await db.assets.get([sceneOk.id, 'scene_audio']);
    ok('charx scene audio import works', sceneWork?.sceneManifest?.scenes?.[0]?.stages?.[0]?.audio === 'scene_audio' && sceneAudioAsset?.mime === 'audio/wav');

    const videoCard = {spec: 'chara_card_v3', data: {name: 'video', assets: [{name: 'vid', uri: 'embeded://assets/vid.mp4', type: 'audio', ext: 'mp4'}]}};
    const videoZip = zipSync({'card.json': strToU8(JSON.stringify(videoCard)), 'assets/vid.mp4': videoMp4});
    const videoErr = await rejectMessage(() => parseAndStoreCharx(new File([videoZip], 'video.charx')));
    ok('charx video in audio slot fails closed', /動画/.test(videoErr), videoErr);
  }

  // ---------- asset replacement: real browser formats, magic normalization, video rejection ----------
  {
    const formats = [
      ['wav', 'fake.mp3', 'audio/mpeg', 'audio/wav', 'wav'],
      ['mp3', 'fake.wav', 'audio/wav', 'audio/mpeg', 'mp3'],
      ['ogg', 'tone.ogg', 'application/ogg', 'audio/ogg', 'ogg'],
      ['opus', 'tone.opus', 'video/ogg', 'audio/ogg', 'opus'],
      ['m4a', 'tone.m4a', 'audio/mp4', 'audio/mp4', 'm4a'],
      ['m4a', 'tone.m4a', 'video/mp4', 'audio/mp4', 'm4a'],
      ['flac', 'tone.flac', 'application/octet-stream', 'audio/flac', 'flac'],
      ['aac', 'tone.aac', 'audio/aac', 'audio/aac', 'aac'],
      ['mp3', 'tone.mp3', 'application/octet-stream', 'audio/mpeg', 'mp3'],
    ];
    for (const [file, name, type, mime, ext] of formats) {
      const raw = await fetchBytes(`${fixtureBase}/tone.${file}`);
      const decoded = await decodeMs(raw);
      results.formats[`${file}:${type}`] = {decodeSupported: decoded > 0, decodeMs: Math.round(decoded)};
      let prepared;
      try {
        prepared = await prepareReplacement({mime: 'audio/wav'}, new File([raw], name, {type}), []);
      } catch (e) {
        ok(`replace ${file} as ${name} (${type}) accepted`, false, String(e?.message ?? e));
        continue;
      }
      ok(`replace ${file} as ${name} normalizes mime`, prepared.kind === 'audio' && prepared.mime === mime, `${prepared.mime}/${prepared.ext}`);
      ok(`replace ${file} as ${name} normalizes ext`, prepared.ext === ext, prepared.ext);
      ok(`replace ${file} as ${name} decodes`, prepared.durationMs > 0 && prepared.durationMs < 2000, String(prepared.durationMs));
      const built = await buildReplacementBlob(prepared, undefined, []);
      const builtBytes = await bytesOf(built.blob);
      ok(`replace ${file} full preserves bytes`, built.mime === mime && built.blob.type === mime && same(builtBytes, raw), `${built.mime}/${built.blob.type}`);
    }
    // Audio-only mp4 (isom brand, no video brands) accepted.
    {
      const raw = await fetchBytes(fixtureBase + '/tone_audio.mp4');
      const decoded = await decodeMs(raw);
      results.formats['mp4audio'] = {decodeSupported: decoded > 0, decodeMs: Math.round(decoded)};
      if (decoded > 0) {
        try {
          const prepared = await prepareReplacement({mime: 'audio/wav'}, new File([raw], 'voice.mp4', {type: 'video/mp4'}), []);
          ok('replace audio-only mp4 with video/mp4 accepted as audio/mp4', prepared.kind === 'audio' && prepared.mime === 'audio/mp4', prepared.mime);
        } catch (e) {
          ok('replace audio-only mp4 with video/mp4 accepted as audio/mp4', false, String(e?.message ?? e));
        }
      }
    }
    // Rejections.
    const rejections = [
      ['video.mp4', 'video/mp4', /動画|音声を読み取れません/, 'video mp4'],
      ['video.ogg', 'application/ogg', /動画|音声を読み取れません/, 'video ogg'],
    ];
    for (const [file, type, pattern, label] of rejections) {
      const raw = await fetchBytes(fixtureBase + '/' + file);
      const err = await rejectMessage(() => prepareReplacement({mime: 'audio/wav'}, new File([raw], file, {type}), []));
      ok(`replace rejects ${label}`, pattern.test(err), err);
    }
    const png = await makePng();
    ok('replace rejects image bytes named .wav', /音声を読み取れません|音声ファイル/.test(await rejectMessage(() => prepareReplacement({mime: 'audio/wav'}, new File([png], 'fake.wav', {type: 'audio/wav'}), []))));
    ok('replace rejects corrupt wav', /音声を読み取れません/.test(await rejectMessage(() => prepareReplacement({mime: 'audio/wav'}, new File([Uint8Array.from([1,2,3,4,5,6,7,8])], 'broken.wav', {type: 'audio/wav'}), []))));
    ok('replace rejects wrong extension', /音声ファイル/.test(await rejectMessage(() => prepareReplacement({mime: 'audio/wav'}, new File([makeWav(200)], 'notes.txt', {type: 'audio/wav'}), []))));
    ok('replace rejects aac named with video/mp4', /音声ファイル/.test(await rejectMessage(() => prepareReplacement({mime: 'audio/wav'}, new File([makeWav(200)], 'voice.aac', {type: 'video/mp4'}), []))));
  }

  // ---------- packAudio: stage.audio mandatory, shared trimmed source full exposure, fail closed ----------
  {
    await resetAll();
    const png = await makePng();
    const voiceWav = makeWav(250, 8000, 330);
    const sceneWav = makeWav(400, 8000, 550);
    const sceneMp3 = await fetchBytes(fixtureBase + '/tone.mp3');
    const scene = sceneManifestFor('pic', 'scene_audio');

    // A: scene audio with no sound track is required and exported.
    const cardA = makeCard('scene-required', [
      {name: 'pic', file: 'pic.png', mime: 'image/png', ext: 'png'},
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'scene_audio', file: 'scene.wav', mime: 'audio/wav', ext: 'wav'},
    ]);
    const workA = await putWork('sceneA', cardA, [
      {name: 'pic', bytes: png, mime: 'image/png'},
      {name: 'vo', bytes: voiceWav, mime: 'audio/wav'},
      {name: 'scene_audio', bytes: sceneWav, mime: 'audio/wav'},
    ], scene);
    const expA = await exportWork(workA, d => ({text: d.textContent || '', optionalNames: [...d.querySelectorAll('input[type=checkbox]')].map(b => b.closest('label')?.textContent || '')}));
    ok('packAudio stage.audio export ok', expA.ok, expA.error);
    ok('packAudio stage.audio counted as mandatory audio', expA.info?.text?.includes('収録する音声 2件'), expA.info?.text?.slice(0, 300));
    ok('packAudio stage.audio is not offered as optional exclusion', !(expA.info?.optionalNames || []).some(t => t.includes('scene_audio')), JSON.stringify(expA.info?.optionalNames));
    if (expA.ok) {
      const z = await readZip(expA.blob);
      const entry = z.card.data.assets.find(a => a.name === 'scene_audio');
      ok('packAudio stage.audio asset present in archive', !!entry && same(z.assetBytes(entry), sceneWav));
      const re = await parseAndStoreCharx(new File([expA.blob], 're-scene.charx', {type: 'application/zip'}));
      const reWork = await db.cartridges.get(re.id);
      const reAsset = await db.assets.get([re.id, 'scene_audio']);
      ok('packAudio stage.audio reimport keeps scene ref and audio', reWork?.sceneManifest?.scenes?.[0]?.stages?.[0]?.audio === 'scene_audio' && reAsset?.mime === 'audio/wav');
    }

    // B: scene audio shared with a trimmed sound track keeps the full original + warns.
    const cardB = makeCard('scene-shared', [
      {name: 'pic', file: 'pic.png', mime: 'image/png', ext: 'png'},
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'scene_audio', file: 'scene.mp3', mime: 'audio/mpeg', ext: 'mp3'},
    ], [{id: 's1', kind: 'se', asset: 'scene_audio', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 100, trimEndMs: 300}]);
    const workB = await putWork('sceneB', cardB, [
      {name: 'pic', bytes: png, mime: 'image/png'},
      {name: 'vo', bytes: voiceWav, mime: 'audio/wav'},
      {name: 'scene_audio', bytes: sceneMp3, mime: 'audio/mpeg'},
    ], scene);
    const expB = await exportWork(workB, d => ({text: d.textContent || ''}));
    ok('packAudio shared trimmed+scene export ok', expB.ok, expB.error);
    ok('packAudio warns full source exposure for shared scene audio', /場面音声/.test(expB.info?.text || '') && /元ファイル全体/.test(expB.info?.text || '') && /scene_audio/.test(expB.info?.text || ''), (expB.info?.text || '').slice(0, 500));
    ok('packAudio summary counts cut + full original', /WAV 2件/.test(expB.info?.text || '') && /MP3 1件/.test(expB.info?.text || ''), expB.info?.text);
    if (expB.ok) {
      const z = await readZip(expB.blob);
      const snd = z.card.data.extensions.byobu.sounds[0];
      ok('packAudio shared trim sound points at clip', /^byobu_clip_\d+\.wav$/.test(snd.asset), snd.asset);
      const clipEntry = z.card.data.assets.find(a => a.name === snd.asset);
      const clipData = clipEntry && z.assetBytes(clipEntry);
      const ci = clipData && wavInfo(clipData);
      ok('packAudio shared clip is PCM16 48k ~200ms', !!ci && ci.format === 1 && ci.bits === 16 && ci.rate === 48000 && Math.abs(ci.durationMs - 200) < 40, JSON.stringify(ci));
      const fullEntry = z.card.data.assets.find(a => a.name === 'scene_audio');
      ok('packAudio shared keeps full original mp3 bytes', fullEntry?.ext === 'mp3' && same(z.assetBytes(fullEntry), sceneMp3), fullEntry?.ext);
      const scenesBytes = z.files['byobu/scenes.json'];
      const scenes = JSON.parse(strFromU8(scenesBytes));
      ok('packAudio keeps stage.audio pointing at full asset', scenes?.scenes?.[0]?.stages?.[0]?.audio === 'scene_audio');
      ok('packAudio production source unchanged', same(await bytesOf((await db.assets.get(['sceneB', 'scene_audio'])).blob), sceneMp3));
      const re = await parseAndStoreCharx(new File([expB.blob], 're-shared.charx', {type: 'application/zip'}));
      const reWork = await db.cartridges.get(re.id);
      const reAssets = await db.assets.where('cartridgeId').equals(re.id).toArray();
      const reClip = reAssets.find(a => a.name === snd.asset);
      const reFull = reAssets.find(a => a.name === 'scene_audio');
      ok('packAudio shared reimport integrity', reWork?.sceneManifest?.scenes?.[0]?.stages?.[0]?.audio === 'scene_audio' && reClip?.mime === 'audio/wav' && reFull?.mime === 'audio/mpeg' && same(await bytesOf(reFull.blob), sceneMp3));
    }

    // C: missing scene audio fails closed before any archive.
    const cardC = makeCard('scene-missing', [
      {name: 'pic', file: 'pic.png', mime: 'image/png', ext: 'png'},
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
    ]);
    const workC = await putWork('sceneC', cardC, [
      {name: 'pic', bytes: png, mime: 'image/png'},
      {name: 'vo', bytes: voiceWav, mime: 'audio/wav'},
    ], sceneManifestFor('pic', 'lost_audio'));
    const expC = await exportWork(workC, () => {}, {expectNoDialog: true});
    ok('packAudio missing stage.audio fails closed', !expC.ok && /場面音声/.test(expC.error || '') && expC.downloaded === '' && !expC.dialogShown, JSON.stringify(expC));

    // D: scene audio pointing at a non-audio asset fails closed.
    const cardD = makeCard('scene-wrong-kind', [
      {name: 'pic', file: 'pic.png', mime: 'image/png', ext: 'png'},
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
    ]);
    const workD = await putWork('sceneD', cardD, [
      {name: 'pic', bytes: png, mime: 'image/png'},
      {name: 'vo', bytes: voiceWav, mime: 'audio/wav'},
    ], sceneManifestFor('pic', 'pic'));
    const expD = await exportWork(workD, () => {}, {expectNoDialog: true});
    ok('packAudio non-audio stage.audio fails closed', !expD.ok && /場面音声/.test(expD.error || '') && expD.downloaded === '' && !expD.dialogShown, JSON.stringify(expD));

    // E: legacy stored MIME mismatch is normalized from the real bytes on export.
    const legacyCard = makeCard('legacy-mismatch', [
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'tone', file: 'tone.mp3', mime: 'audio/mpeg', ext: 'mp3'},
    ], [{id: 's1', kind: 'se', asset: 'tone', start: 1, end: 1, volume: 50, loop: false, enabled: true}]);
    const legacyWav = await fetchBytes(fixtureBase + '/tone.wav');
    const workF = await putWork('legacyF', legacyCard, [
      {name: 'vo', bytes: voiceWav, mime: 'audio/wav'},
      {name: 'tone', bytes: legacyWav, mime: 'audio/mpeg'},
    ]);
    const expF = await exportWork(workF, d => ({text: d.textContent || ''}));
    ok('packAudio legacy mismatch export ok', expF.ok, expF.error);
    ok('packAudio legacy mismatch summary uses actual WAV', /最終形式：WAV 2件/.test(expF.info?.text || ''), expF.info?.text);
    if (expF.ok) {
      const z = await readZip(expF.blob);
      const entry = z.card.data.assets.find(a => a.name === 'tone');
      ok('packAudio legacy mismatch exports real wav extension and bytes', entry?.ext === 'wav' && entry?.type === 'audio' && same(z.assetBytes(entry), legacyWav), `${entry?.ext}/${entry?.type}`);
      const re = await parseAndStoreCharx(new File([expF.blob], 're-legacy.charx', {type: 'application/zip'}));
      const reTone = await db.assets.get([re.id, 'tone']);
      ok('packAudio legacy mismatch reimports audio/wav', reTone?.mime === 'audio/wav' && same(await bytesOf(reTone.blob), legacyWav), reTone?.mime);
    }

    // F: video bytes stored in an audio slot must not leak into export.
    const videoMp4 = await fetchBytes(fixtureBase + '/video.mp4');
    const vidCard = makeCard('legacy-video', [
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'vid', file: 'vid.mp4', mime: 'audio/mp4', ext: 'mp4'},
    ], []);
    const workG = await putWork('legacyG', vidCard, [
      {name: 'vo', bytes: voiceWav, mime: 'audio/wav'},
      {name: 'vid', bytes: videoMp4, mime: 'audio/mp4'},
    ]);
    const expG = await exportWork(workG, () => {}, {expectNoDialog: true});
    ok('packAudio video bytes in audio slot fail closed', !expG.ok && /音声素材ではない/.test(expG.error || '') && expG.downloaded === '' && !expG.dialogShown, JSON.stringify(expG));
  }

  // ---------- packAudio: one shared decoder context across assets ----------
  {
    await resetAll();
    const png = await makePng();
    const cardE = makeCard('decoder-reuse', [
      {name: 'pic', file: 'pic.png', mime: 'image/png', ext: 'png'},
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'a', file: 'a.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'b', file: 'b.wav', mime: 'audio/wav', ext: 'wav'},
    ], [{id: 's1', kind: 'se', asset: 'a', start: 1, end: 1, volume: 50, loop: false, enabled: true}, {id: 's2', kind: 'bgm', asset: 'b', start: 1, end: 1, volume: 20, loop: true, enabled: true}]);
    const workE = await putWork('decE', cardE, [
      {name: 'pic', bytes: png, mime: 'image/png'},
      {name: 'vo', bytes: makeWav(200, 8000, 330), mime: 'audio/wav'},
      {name: 'a', bytes: makeWav(300, 8000, 440), mime: 'audio/wav'},
      {name: 'b', bytes: makeWav(350, 8000, 550), mime: 'audio/wav'},
    ]);
    const Real = window.OfflineAudioContext;
    let constructed = 0;
    window.OfflineAudioContext = new Proxy(Real, {
      construct(target, args) { constructed += 1; return new target(...args); },
    });
    let expE;
    try {
      expE = await exportWork(workE, d => {
        const box = d.querySelector('input[name="audioCompat"]');
        box?.click();
        return {checked: box?.checked ?? null};
      });
    } finally { window.OfflineAudioContext = Real; }
    results.scenarios.decoderConstructed = constructed;
    ok('packAudio compat export ok', expE.ok, expE.error);
    ok('packAudio reuses a single decoder context', expE.ok && constructed === 1, String(constructed));
  }

  // ---------- Batch replace: magic normalization and video rejection ----------
  {
    await resetAll();
    const voice = makeWav(200, 8000, 330);
    const card = makeCard('replace-magic', [
      {name: 'vo', file: 'vo.wav', mime: 'audio/wav', ext: 'wav'},
      {name: 'tone', file: 'tone.wav', mime: 'audio/wav', ext: 'wav'},
    ], []);
    const oldTone = makeWav(400, 8000, 440);
    const work = await putWork('rw1', card, [
      {name: 'vo', bytes: voice, mime: 'audio/wav'},
      {name: 'tone', bytes: oldTone, mime: 'audio/wav'},
    ]);
    const wavBytes = makeWav(600, 8000, 610);
    // Crafted prepared item declares a stale MIME; replaceBatch must trust the bytes.
    const crafted = {
      kind: 'audio',
      blob: new Blob([wavBytes], {type: 'audio/mpeg'}),
      mime: 'audio/mpeg',
      ext: 'mp3',
      size: wavBytes.length,
      durationMs: 600,
      audioBuffer: null,
      fileName: 'fake.mp3',
    };
    await replaceBatch('rw1', [{name: 'tone', prepared: crafted}]);
    const live = await db.assets.get(['rw1', 'tone']);
    ok('replaceBatch normalizes mismatched audio MIME from bytes', live?.mime === 'audio/wav' && live?.blob?.type === 'audio/wav' && same(await bytesOf(live.blob), wavBytes), `${live?.mime}/${live?.blob?.type}`);
    const tr = await db.assetTrash.where('owner').equals('rw1').toArray();
    ok('replaceBatch archives old audio with audio/wav', tr.length === 1 && tr[0].blob.type === 'audio/wav' && same(await bytesOf(tr[0].blob), oldTone));

    const videoBytes = await fetchBytes(fixtureBase + '/video.mp4');
    await putWork('rw2', card, [
      {name: 'vo', bytes: voice, mime: 'audio/wav'},
      {name: 'tone', bytes: oldTone, mime: 'audio/wav'},
    ]);
    const craftedVideo = {
      kind: 'audio',
      blob: new Blob([videoBytes], {type: 'audio/mp4'}),
      mime: 'audio/mp4',
      ext: 'mp4',
      size: videoBytes.length,
      durationMs: 400,
      audioBuffer: null,
      fileName: 'video.mp4',
    };
    const errVid = await rejectMessage(() => replaceBatch('rw2', [{name: 'tone', prepared: craftedVideo}]));
    ok('replaceBatch rejects video prepared as audio', /音声を読み取れません/.test(errVid), errVid);
    ok('replaceBatch video rejection leaves asset and trash unchanged', same(await bytesOf((await db.assets.get(['rw2', 'tone'])).blob), oldTone) && (await db.assetTrash.where('owner').equals('rw2').count()) === 0);
  }

  // ---------- Trash restore: extensionless generic MIME, no current, draft/saved trims ----------
  {
    await resetAll();
    const png = await makePng();
    const card = {spec: 'chara_card_v3', data: {name: 'trash-single', extensions: {byobu: {
      cast: {n: {}},
      lines: [{speaker: 'n', text: 'x'}],
      sounds: [{id: 's1', kind: 'se', asset: '二つの音', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 250, trimEndMs: 1750}],
    }}}};
    await putWork('tw1', card, []);
    const shortWav = makeWav(1000);
    await db.assetTrash.add({id: 't1', owner: 'tw1', name: '二つの音', blob: new Blob([shortWav], {type: ''}), created: 1, reason: 'delete'});
    const err1 = await rejectMessage(() => restoreTrash('tw1', 't1'));
    ok('single restore extensionless empty MIME saved trim rejects', /1750|より短い/.test(err1), err1);
    ok('single trim rejection leaves asset absent', !(await db.assets.get(['tw1', '二つの音'])));
    ok('single trim rejection keeps trash row', !!(await db.assetTrash.get('t1')));
    const longWav = makeWav(2200);
    await db.assetTrash.put({id: 't1', owner: 'tw1', name: '二つの音', blob: new Blob([longWav], {type: ''}), created: 2, reason: 'delete'});
    await restoreTrash('tw1', 't1');
    const restored1 = await db.assets.get(['tw1', '二つの音']);
    ok('single restore extensionless empty MIME succeeds with audio/wav', restored1?.mime === 'audio/wav' && restored1?.blob?.type === 'audio/wav' && same(await bytesOf(restored1.blob), longWav), `${restored1?.mime}/${restored1?.blob?.type}`);
    ok('single restore consumes trash row', !(await db.assetTrash.get('t1')));

    // Draft trim on extensionless octet-stream with no current and no saved refs.
    await db.cartridges.add({id: 'tw2', name: 'tw2', fileName: 'tw2.charx', importedAt: 1, assetCount: 0, card: {data: {name: 'tw2', extensions: {byobu: {cast: {n: {}}, lines: [{speaker: 'n', text: 'x'}], sounds: []}}}}});
    const draftWav = makeWav(900);
    await db.assetTrash.add({id: 't2', owner: 'tw2', name: 'door', blob: new Blob([draftWav], {type: 'application/octet-stream'}), created: 1, reason: 'delete'});
    const draft = [{id: 'd1', kind: 'se', asset: 'door', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 100, trimEndMs: 1200}];
    const err2 = await rejectMessage(() => restoreTrash('tw2', 't2', draft));
    ok('single restore extensionless octet draft trim rejects', /1200|より短い/.test(err2), err2);
    ok('draft reject leaves asset absent', !(await db.assets.get(['tw2', 'door'])));
    await restoreTrash('tw2', 't2');
    const restored2 = await db.assets.get(['tw2', 'door']);
    ok('single restore extensionless octet succeeds after removing draft', restored2?.mime === 'audio/wav' && restored2?.blob?.type === 'audio/wav', `${restored2?.mime}/${restored2?.blob?.type}`);

    // No current and no references at all: magic alone still identifies audio.
    await db.cartridges.add({id: 'tw3', name: 'tw3', fileName: 'tw3.charx', importedAt: 1, assetCount: 0, card: {data: {name: 'tw3'}}});
    await db.assetTrash.add({id: 't3', owner: 'tw3', name: 'lonely', blob: new Blob([makeWav(250)], {type: ''}), created: 1, reason: 'delete'});
    await restoreTrash('tw3', 't3');
    const restored3 = await db.assets.get(['tw3', 'lonely']);
    ok('single restore extensionless magic-only succeeds with audio mime', restored3?.mime === 'audio/wav' && restored3?.blob?.type === 'audio/wav', `${restored3?.mime}/${restored3?.blob?.type}`);

    // Video bytes in a trash audio slot must not restore as audio.
    const videoMp4 = await fetchBytes(fixtureBase + '/video.mp4');
    await db.cartridges.add({id: 'tw4', name: 'tw4', fileName: 'tw4.charx', importedAt: 1, assetCount: 0, card: {data: {name: 'tw4', extensions: {byobu: {
      cast: {n: {}}, lines: [{speaker: 'n', text: 'x'}],
      sounds: [{id: 's1', kind: 'se', asset: 'vid', start: 1, end: 1, volume: 50, loop: false, enabled: true}],
    }}}}});
    await db.assetTrash.add({id: 't4', owner: 'tw4', name: 'vid', blob: new Blob([videoMp4], {type: 'video/mp4'}), created: 1, reason: 'delete'});
    const err4 = await rejectMessage(() => restoreTrash('tw4', 't4'));
    ok('single restore rejects video in referenced audio trash slot', /音声を読み取れません/.test(err4), err4);
    ok('video trash rejection leaves asset absent', !(await db.assets.get(['tw4', 'vid'])));

    // Corrupt bytes referenced as audio fail closed.
    await db.cartridges.add({id: 'tw5', name: 'tw5', fileName: 'tw5.charx', importedAt: 1, assetCount: 0, card: {data: {name: 'tw5', extensions: {byobu: {
      cast: {n: {}}, lines: [{speaker: 'n', text: 'x'}], sounds: [],
    }}}}});
    await db.assetTrash.add({id: 't5', owner: 'tw5', name: 'broken', blob: new Blob([Uint8Array.from([1,2,3,4,5,6,7,8])], {type: ''}), created: 1, reason: 'delete'});
    const err5 = await rejectMessage(() => restoreTrash('tw5', 't5', [{asset: 'broken', enabled: true, trimStartMs: 0, trimEndMs: 500}]));
    ok('single restore corrupt referenced audio fails closed', /音声を読み取れません/.test(err5), err5);
    ok('corrupt trash rejection leaves asset absent', !(await db.assets.get(['tw5', 'broken'])));
  }

  // ---------- Batch restore: extensionless generic MIME, saved/draft trims, no current ----------
  {
    await resetAll();
    const png = await makePng();
    const soundCard = (id, trim) => ({spec: 'chara_card_v3', data: {name: id, extensions: {byobu: {
      cast: {n: {}},
      lines: [{speaker: 'n', text: 'x'}],
      sounds: [{id: 's1', kind: 'se', asset: '二つの音', start: 1, end: 1, volume: 50, loop: false, enabled: true, ...(trim ? {trimStartMs: 250, trimEndMs: 1750} : {})}],
    }}}});

    // Saved trim + extensionless empty MIME + no current live asset for the audio row.
    await putWork('bw1', soundCard('bw1', true), [
      {name: 'pic', bytes: png, mime: 'image/png'},
    ]);
    await db.assetTrash.add({id: 'b1a', owner: 'bw1', name: 'pic', blob: new Blob([png], {type: 'image/png'}), created: 10, reason: 'replace', groupId: 'g1', groupSize: 2, groupIndex: 0});
    await db.assetTrash.add({id: 'b1b', owner: 'bw1', name: '二つの音', blob: new Blob([makeWav(1000)], {type: ''}), created: 10, reason: 'replace', groupId: 'g1', groupSize: 2, groupIndex: 1});
    const errB1 = await rejectMessage(() => restoreBatch('bw1', 'g1'));
    ok('batch restore extensionless empty MIME saved trim no-current rejects', /復元できません/.test(errB1) && /1750|より短い/.test(errB1), errB1);
    ok('batch trim rejection leaves trash group intact', (await db.assetTrash.where('owner').equals('bw1').count()) === 2);
    ok('batch trim rejection leaves live image unchanged', same(await bytesOf((await db.assets.get(['bw1', 'pic'])).blob), png));

    // Current live assets present: short archived audio rejects, long succeeds with normalized MIME.
    await putWork('bw2', soundCard('bw2', true), [
      {name: 'pic', bytes: png, mime: 'image/png'},
      {name: '二つの音', bytes: makeWav(500, 8000, 660), mime: 'audio/wav'},
    ]);
    const liveAudioBefore = makeWav(500, 8000, 660);
    await db.assetTrash.add({id: 'b2a', owner: 'bw2', name: 'pic', blob: new Blob([png], {type: 'image/png'}), created: 20, reason: 'replace', groupId: 'g2', groupSize: 2, groupIndex: 0});
    await db.assetTrash.add({id: 'b2b', owner: 'bw2', name: '二つの音', blob: new Blob([makeWav(1000)], {type: ''}), created: 20, reason: 'replace', groupId: 'g2', groupSize: 2, groupIndex: 1});
    const errB2 = await rejectMessage(() => restoreBatch('bw2', 'g2'));
    ok('batch restore extensionless empty MIME short audio rejects', /復元できません/.test(errB2) && /1750|より短い/.test(errB2), errB2);
    ok('batch short rejection leaves live audio unchanged', same(await bytesOf((await db.assets.get(['bw2', '二つの音'])).blob), liveAudioBefore));

    const oldAudio = makeWav(2200, 8000, 550);
    await db.assetTrash.put({id: 'b2b', owner: 'bw2', name: '二つの音', blob: new Blob([oldAudio], {type: ''}), created: 21, reason: 'replace', groupId: 'g2', groupSize: 2, groupIndex: 1});
    // Snapshot is re-read by restoreBatch; both rows still form a complete group.
    await restoreBatch('bw2', 'g2');
    const liveAfter = await db.assets.get(['bw2', '二つの音']);
    ok('batch restore extensionless empty MIME succeeds with audio/wav', liveAfter?.mime === 'audio/wav' && liveAfter?.blob?.type === 'audio/wav' && same(await bytesOf(liveAfter.blob), oldAudio), `${liveAfter?.mime}/${liveAfter?.blob?.type}`);
    const swapped = await db.assetTrash.get('b2b');
    ok('batch restore swaps current audio into trash with audio mime', !!swapped && swapped.blob.type === 'audio/wav' && same(await bytesOf(swapped.blob), liveAudioBefore), swapped?.blob?.type);
    ok('batch restore keeps group metadata', swapped?.groupId === 'g2' && swapped?.groupSize === 2 && swapped?.groupIndex === 1);

    // Draft trim on batch restore: saved has no trim, draft supplies one.
    await db.cartridges.add({id: 'bw3', name: 'bw3', fileName: 'bw3.charx', importedAt: 1, assetCount: 2, card: soundCard('bw3', false)});
    await db.assets.put({cartridgeId: 'bw3', name: 'pic', mime: 'image/png', blob: new Blob([png], {type: 'image/png'})});
    await db.assets.put({cartridgeId: 'bw3', name: 'door', mime: 'audio/wav', blob: new Blob([makeWav(400)], {type: 'audio/wav'})});
    await db.cartridges.put({...await db.cartridges.get('bw3'), assetCount: 2});
    await db.assetTrash.add({id: 'b3a', owner: 'bw3', name: 'pic', blob: new Blob([png], {type: 'image/png'}), created: 30, reason: 'replace', groupId: 'g3', groupSize: 2, groupIndex: 0});
    await db.assetTrash.add({id: 'b3b', owner: 'bw3', name: 'door', blob: new Blob([makeWav(900)], {type: ''}), created: 30, reason: 'replace', groupId: 'g3', groupSize: 2, groupIndex: 1});
    const draft3 = [{id: 'd3', kind: 'se', asset: 'door', start: 1, end: 1, volume: 50, loop: false, enabled: true, trimStartMs: 100, trimEndMs: 1200}];
    const errB3 = await rejectMessage(() => restoreBatch('bw3', 'g3', draft3));
    ok('batch restore extensionless draft trim rejects', /復元できません/.test(errB3) && /1200|より短い/.test(errB3), errB3);
    ok('batch draft rejection leaves live unchanged', same(await bytesOf((await db.assets.get(['bw3', 'door'])).blob), makeWav(400)));
    await restoreBatch('bw3', 'g3');
    const restoredB3 = await db.assets.get(['bw3', 'door']);
    ok('batch restore succeeds after removing draft', restoredB3?.mime === 'audio/wav' && restoredB3?.blob?.type === 'audio/wav' && same(await bytesOf(restoredB3.blob), makeWav(900)), `${restoredB3?.mime}/${restoredB3?.blob?.type}`);
  }

  // ---------- SoundEditor add: magic/MIME normalization, naming, video rejection, conflicts ----------
  {
    await resetAll();
    useViewerStore.setState({overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null, loading: false});
    await useViewerStore.getState().bootstrap();
    const id = (await parseAndStoreCharx(new File([fixtureBytes.slice()], 'bell-278f-qa-ui.charx', {type: 'application/zip'}))).id;
    await useViewerStore.getState().bootstrap();
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => document.querySelector('.byobu-viewer-bar button[aria-label="音響"]'), 'viewer bar ready');
    document.querySelector('.byobu-viewer-bar button[aria-label="音響"]').click();
    const dialog = await waitFor(() => document.querySelector('dialog.sound-editor'), 'sound editor open');
    await waitFor(() => {
      const b = dialog.querySelector('button[aria-label="閉じる"]');
      return b && !b.disabled;
    }, 'sound editor ready');
    const fieldsets = [...dialog.querySelectorAll('fieldset')].filter(f => f.querySelector('select[aria-label="効果音 素材"]'));
    ok('sound editor has SE rows', fieldsets.length >= 2, String(fieldsets.length));
    const fieldset = fieldsets[0];
    const fieldset2 = fieldsets[1];
    const input = fieldset.querySelector('input[type=file]');
    const input2 = fieldset2.querySelector('input[type=file]');
    const wavBytes = makeWav(320, 8000, 520);
    const pick = (el, bytes, name, type) => {
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, {type}));
      el.files = dt.files;
      el.dispatchEvent(new Event('change', {bubbles: true}));
    };
    pick(input, wavBytes, 'fake.mp3', 'audio/mpeg');
    await waitFor(() => fieldset.querySelector('select[aria-label="効果音 素材"]')?.value === 'fake.wav', 'sound editor normalize name fake.wav');
    const options = [...fieldset.querySelectorAll('select[aria-label="効果音 素材"] option')].map(o => o.value);
    ok('sound editor adds normalized .wav option', options.includes('fake.wav') && !options.includes('fake.mp3'), JSON.stringify(options.slice(-4)));
    // Same base/name conflict on another track becomes fake_2.wav.
    pick(input2, wavBytes, 'fake.mp3', 'audio/mpeg');
    await waitFor(() => fieldset2.querySelector('select[aria-label="効果音 素材"]')?.value === 'fake_2.wav', 'sound editor conflict suffix fake_2.wav');
    ok('sound editor same-name conflict adds suffixed asset', fieldset2.querySelector('select[aria-label="効果音 素材"]')?.value === 'fake_2.wav');
    // Video must be rejected and leave the current selection unchanged.
    const beforeValue = fieldset.querySelector('select[aria-label="効果音 素材"]').value;
    const videoMp4 = await fetchBytes(fixtureBase + '/video.mp4');
    pick(input, videoMp4, 'video.mp4', 'video/mp4');
    await waitFor(() => dialog.textContent.includes('音声を読み込めません') || dialog.textContent.includes('音声ファイル'), 'sound editor video rejected');
    ok('sound editor rejects video without changing selection', fieldset.querySelector('select[aria-label="効果音 素材"]').value === beforeValue, fieldset.querySelector('select[aria-label="効果音 素材"]').value);
    // Corrupt bytes are rejected too.
    pick(input, Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), 'broken.wav', 'audio/wav');
    await waitFor(() => dialog.textContent.includes('音声を読み込めません'), 'sound editor corrupt rejected');
    // Save and verify the stored imported asset uses the real audio MIME and bytes.
    const saveBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === '音響を保存');
    ok('sound editor save enabled', !!saveBtn && !saveBtn.disabled);
    saveBtn.click();
    await waitFor(() => !document.querySelector('dialog.sound-editor'), 'sound editor saved and closed');
    const savedAsset = await db.assets.get([id, 'fake.wav']);
    const savedAsset2 = await db.assets.get([id, 'fake_2.wav']);
    ok('sound editor stored normalized audio/wav asset', savedAsset?.mime === 'audio/wav' && savedAsset?.blob?.type === 'audio/wav' && same(await bytesOf(savedAsset.blob), wavBytes), `${savedAsset?.mime}/${savedAsset?.blob?.type}`);
    ok('sound editor stored suffixed conflict asset', savedAsset2?.mime === 'audio/wav');
    const work = await db.cartridges.get(id);
    ok('sound editor saved sound track references', work?.card?.data?.extensions?.byobu?.sounds?.some(t => t.asset === 'fake.wav') && work?.card?.data?.extensions?.byobu?.sounds?.some(t => t.asset === 'fake_2.wav'));
    ok('sound editor rejects video/corrupt without importing them', !(await db.assets.get([id, 'video.wav'])) && !(await db.assets.get([id, 'broken.wav'])));
  }

  return {failed, results};
}

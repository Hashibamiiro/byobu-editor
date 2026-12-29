// Real-Chrome synthetic P1 audience export verification (port 5271 only, no external network).
// Uses the actual ST PNG import and packAudio export code with synthetic files, synthetic WAV,
// real IndexedDB and real ZIP bytes. No real TTS, LLM, network or user data.
import {db} from '/src/db/database.ts';
import {parseAndStoreStCard, parseAndStoreCharx} from '/src/core/charxParser.ts';
import {buildStCardJson} from '/src/core/stCards.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {stripAudiencePngMetadata, verifyAudiencePngDecodes} from '/src/core/audiencePng.ts';
import {saveProject} from '/src/core/project.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {unzipSync, strFromU8, zlibSync} from '/node_modules/fflate/esm/browser.js';

const ORIGIN = 'http://localhost:5271';
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

function pngChunk(type, data) {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out.set(typeBytes, 4);
  out.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return out;
}

function pngChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = [];
  let off = 8;
  while (off + 12 <= bytes.length) {
    const len = view.getUint32(off, false);
    const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
    out.push({type, raw: bytes.subarray(off, off + 12 + len), data: bytes.subarray(off + 8, off + 8 + len)});
    off += 12 + len;
  }
  return out;
}

function chunkTypes(bytes) {
  return pngChunks(bytes).map(c => c.type);
}

const SAFE_TYPES = new Set(['IHDR','PLTE','IDAT','IEND','tRNS','cHRM','gAMA','iCCP','sBIT','sRGB','bKGD','hIST','pHYs','sPLT','acTL','fcTL','fdAT','cICP','mDCV','cLLI']);
const TEXT_TYPES = ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME'];

function textData(keyword, text) {
  return concat([new TextEncoder().encode(keyword), Uint8Array.of(0), new TextEncoder().encode(text)]);
}
function ztxtData(keyword, text) {
  return concat([new TextEncoder().encode(keyword), Uint8Array.of(0, 0), zlibSync(new TextEncoder().encode(text))]);
}
function itxtData(keyword, text, compressed = true) {
  const raw = new TextEncoder().encode(text);
  return concat([
    new TextEncoder().encode(keyword), Uint8Array.of(0, compressed ? 1 : 0, 0),
    new TextEncoder().encode('en'), Uint8Array.of(0, 0),
    compressed ? zlibSync(raw) : raw,
  ]);
}

function injectAfterIhdr(base, extras) {
  const chunks = pngChunks(base);
  const out = [base.subarray(0, 8)];
  for (const c of chunks) {
    out.push(c.raw);
    if (c.type === 'IHDR') out.push(...extras);
  }
  return concat(out);
}

/** Corrupt the first IDAT payload byte but keep chunk CRCs valid (strip succeeds, decode must fail). */
function corruptPixelsWithValidChunks(bytes) {
  const chunks = pngChunks(bytes);
  const out = [bytes.subarray(0, 8)];
  let corrupted = false;
  for (const c of chunks) {
    if (c.type === 'IDAT' && !corrupted) {
      const bad = new Uint8Array(c.data);
      bad[0] ^= 0xff;
      out.push(pngChunk('IDAT', bad));
      corrupted = true;
    } else {
      out.push(c.raw);
    }
  }
  return {bytes: concat(out), corrupted};
}

function b64Bytes(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function b64Json(value) {
  return b64Bytes(new TextEncoder().encode(JSON.stringify(value)));
}

async function makeBasePng(w, h, seed) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.fillStyle = `rgb(${40 + seed * 30},${70 + seed * 20},${160 - seed * 20})`;
  g.fillRect(1, 1, w - 2, h - 2);
  // Transparent hole and a semi-transparent pixel to verify alpha is preserved.
  g.clearRect(2, 2, 3, 3);
  g.clearRect(5, 4, 4, 4);
  g.fillStyle = 'rgba(255,210,60,0.5)';
  g.fillRect(5, 4, 4, 4);
  g.clearRect(w - 4, h - 4, 2, 2);
  g.fillStyle = 'rgba(255,255,255,0.25)';
  g.fillRect(w - 4, h - 4, 2, 2);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

function makeWav(ms = 300, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 9000), true);
  return new Uint8Array(buf);
}

const bytesOf = async blob => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const latin1 = bytes => new TextDecoder('latin1').decode(bytes);

async function imagePixels(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width; canvas.height = bmp.height;
  const g = canvas.getContext('2d');
  g.clearRect(0, 0, bmp.width, bmp.height);
  g.drawImage(bmp, 0, 0);
  const data = g.getImageData(0, 0, bmp.width, bmp.height).data;
  bmp.close?.();
  return {width: canvas.width, height: canvas.height, data: Array.from(data)};
}

async function decodeWav(bytes) {
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const buf = await ctx.decodeAudioData(bytes.slice().buffer);
  return {duration: buf.duration, sampleRate: buf.sampleRate, channels: buf.numberOfChannels, length: buf.length};
}

async function clearAll() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
}

async function exportAudience(work) {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origClick = HTMLAnchorElement.prototype.click;
  let captured = null;
  let downloaded = '';
  let clicks = 0;
  URL.createObjectURL = obj => {
    if (obj instanceof Blob && obj.type === 'application/zip' && !captured) captured = obj;
    return origCreate.call(URL, obj);
  };
  HTMLAnchorElement.prototype.click = function () {
    clicks += 1;
    downloaded = this.download || '';
  };
  let dialog;
  try {
    let earlyError = null;
    const pending = packAudio(work, () => {});
    pending.catch(e => { earlyError = e; });
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const found = document.querySelector('dialog[aria-label="鑑賞版の収録確認"]');
      if (found) { dialog = found; break; }
      if (earlyError) {
        return {ok: false, error: earlyError?.message ?? String(earlyError), stack: earlyError?.stack ?? '', downloaded, blob: captured, clicks};
      }
      await sleep(50);
    }
    if (!dialog) {
      return {ok: false, error: earlyError ? (earlyError?.message ?? String(earlyError)) : 'timeout: confirm dialog', stack: earlyError?.stack ?? '', downloaded, blob: captured, clicks};
    }
    const info = {
      dialogText: dialog.textContent || '',
      buttonLabels: [...dialog.querySelectorAll('button')].map(b => b.textContent),
    };
    // Since 6.6.5 the lorebook is offered as chosen; here nothing is to go along.
    const lore = dialog.querySelector('input[name="extra-lore"]');
    if (lore?.checked) lore.click();
    const exportBtn = [...dialog.querySelectorAll('button')].find(b => b.textContent === '鑑賞版を書き出す');
    if (!exportBtn) throw Error('export button missing');
    exportBtn.click();
    try {
      const name = await pending;
      return {ok: true, name, downloaded, blob: captured, clicks, info};
    } catch (e) {
      return {ok: false, error: e?.message ?? String(e), downloaded, blob: captured, clicks, info};
    }
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    HTMLAnchorElement.prototype.click = origClick;
    if (dialog?.isConnected) {
      const cancel = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'キャンセル');
      cancel?.click();
    }
  }
}

export async function run() {
  if (location.origin !== ORIGIN) throw Error('Use isolated origin ' + ORIGIN);
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(name + (detail ? `: ${String(detail).slice(0, 400)}` : ''));
  };

  await clearAll();

  // ---------- synthetic ST V2 PNG card containing private markers ----------
  const PRE_LORE = 'PRE-LORE-630-MOON';
  const PRE_READING = 'PRE-READING-630-TSUKI';
  const POST_READING = 'POST-READING-630-KAGE';
  const POST_LORE = 'POST-LORE-630-WORLD';
  const POST_REGEX = 'POST-REGEX-630-RULE';
  const POST_BOOK = 'POST-BOOK-630-ENTRY';
  const POST_DRAFT = 'POST-DRAFT-630-VOICE';
  const TOP_READING = 'TOP-READING-630-CARD';
  const TOP_LORE = 'TOP-LORE-630-CARD';
  const TOP_BOOK = 'TOP-BOOK-630-CARD';
  const TOP_NESTED = 'TOP-NESTED-630-CARD';
  const STAGE_SECRET = 'STAGE-PNG-SECRET-630';
  // Markers in every raw card/data field the r3 P1 allowlist must drop.
  const PRE_DESC = 'PRE-DESC-630-MIST';
  const PRE_PERSONALITY = 'PRE-PERSONALITY-630-MIST';
  const PRE_SCENARIO = 'PRE-SCENARIO-630-MIST';
  const PRE_MES = 'PRE-MES-630-MIST';
  const PRE_NOTES = 'PRE-NOTES-630-MIST';
  const PRE_SYSTEM = 'PRE-SYSTEM-630-MIST';
  const PRE_POSTHIST = 'PRE-POSTHIST-630-MIST';
  const PRE_ALT = 'PRE-ALT-630-MIST';
  const PRE_FIRST = 'PRE-FIRST-630-MIST';
  const TOP_DESC = 'TOP-DESC-630-MIST';
  const TOP_WORLD = 'TOP-WORLD-630-MIST';
  const DATA_WORLD = 'DATA-WORLD-630-MIST';
  const DATA_LOREBOOK = 'DATA-LOREBOOK-630-MIST';
  const LINE_READING = 'LINE-READING-630-MIST';
  const CAST_GUEST = 'CAST-GUEST-630-MIST';
  const CAST_IMAGE_PROMPT = 'CAST-IMAGE-PROMPT-630-MIST';
  const CAST_NEG_PROMPT = 'CAST-NEG-630-MIST';
  // Audience compatibility values that MUST survive (credits, boards, stage audio, engine).
  const CREDITS_KEEP = 'CREDITS-KEEP-630';
  const BOARD_KEEP = 'board_keep_630';
  const ENGINE_KEEP = 'ENGINE-KEEP-630';
  const SCENE_AUDIO_KEEP = 'vo';
  const PUBLIC_LINE_TEXT = 'The Moon rises.';
  const stCard = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    description: `Top-level description ${TOP_DESC}`,
    world_info: TOP_WORLD,
    data: {
      name: 'Vale',
      description: `Synthetic ST card for audience boundary check. ${PRE_DESC}`,
      personality: PRE_PERSONALITY,
      scenario: PRE_SCENARIO,
      mes_example: PRE_MES,
      creator_notes: PRE_NOTES,
      system_prompt: PRE_SYSTEM,
      post_history_instructions: PRE_POSTHIST,
      first_mes: `The Moon rises. ${PRE_FIRST}`,
      alternate_greetings: [`Snow falls. ${PRE_ALT}`],
      world_info: DATA_WORLD,
      lorebook: DATA_LOREBOOK,
      character_book: {entries: [{keys: ['Moon'], comment: 'Sky', content: PRE_LORE}]},
      extensions: {
        byobuTerms: {ja: [{source: 'Moon', target: '月影', reading: PRE_READING}]},
        foreignExt: {keep: 'original-extension-marker'},
      },
    },
  };
  const avatarBase = await makeBasePng(16, 24, 1);
  const originalPng = injectAfterIhdr(avatarBase, [
    pngChunk('tEXt', textData('chara', b64Json(stCard))),
    pngChunk('zTXt', ztxtData('Comment', 'PRE-ZTXT-SECRET-630')),
    pngChunk('iTXt', itxtData('Comment', 'PRE-ITXT-SECRET-630', true)),
    pngChunk('tEXt', textData('Software', 'PRE-TEXT-SECRET-630')),
    pngChunk('eXIf', concat([Uint8Array.of(0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0, 0, 0, 0, 0, 0), new TextEncoder().encode('PRE-EXIF-SECRET-630')])),
  ]);
  ok('synthetic ST PNG indeed carries chara/card metadata chunks', chunkTypes(originalPng).includes('tEXt') && chunkTypes(originalPng).includes('zTXt') && chunkTypes(originalPng).includes('iTXt') && chunkTypes(originalPng).includes('eXIf'), chunkTypes(originalPng).join(','));
  ok('synthetic original PNG decodes', (await imagePixels(avatarBase)).width === 16);

  const stageBase = await makeBasePng(12, 10, 2);
  const stagePng = injectAfterIhdr(stageBase, [
    pngChunk('tEXt', textData('chara', b64Json({secret: STAGE_SECRET}))),
    pngChunk('iTXt', itxtData('Comment', STAGE_SECRET, false)),
    pngChunk('gAMA', Uint8Array.of(0, 0, 0xb1, 0x8f)),
  ]);
  const wav = makeWav(300);

  // ---------- actual ST PNG import path ----------
  const imported = await parseAndStoreStCard(
    new File([originalPng], 'vale-st630.png', {type: 'image/png'}),
    {openingMode: 'scenario'},
  );
  const id = imported.id;
  const importedWork = await db.cartridges.get(id);
  const importedAssets = await db.assets.where('cartridgeId').equals(id).toArray();
  ok('ST PNG import creates work and avatar asset', importedWork?.card?.data?.name === 'Vale' && importedAssets.length === 1 && importedAssets[0].name === 'avatar', JSON.stringify({name: importedWork?.card?.data?.name, assets: importedAssets.map(a => a.name)}));
  ok('import stores original PNG bytes unchanged in production DB', importedAssets.length === 1 && same(await bytesOf(importedAssets[0].blob), originalPng));
  ok('import stores stCard snapshot and original character_book in production DB', JSON.stringify(importedWork.card).includes(PRE_READING) && JSON.stringify(importedWork.card).includes(PRE_LORE));

  // ---------- simulate post-import terms/lore/rules/draft, extra PNG asset and synthetic WAV ----------
  const card = structuredClone(importedWork.card);
  const script = card.data.extensions.byobu;
  const actorKey = Object.keys(script.cast).find(k => k !== 'narrator');
  script.cast[actorKey].expressions = {...script.cast[actorKey].expressions, extra: 'stage_pic'};
  script.cast[actorKey].sprites = {...script.cast[actorKey].sprites, extra: 'stage_pic'};
  script.cast[actorKey].guestProfile = CAST_GUEST;
  script.cast[actorKey].shareGuestProfile = true;
  script.cast[actorKey].imagePrompt = CAST_IMAGE_PROMPT;
  script.cast[actorKey].imageNegativePrompt = CAST_NEG_PROMPT;
  // Script line was edited after import: audience sees only the edited public text, not original first_mes.
  script.lines[0].text = PUBLIC_LINE_TEXT;
  script.lines[0].reading = LINE_READING;
  script.credits = {staff: [CREDITS_KEEP], title: 'Synthetic Credits'};
  script.lines[0].audioParts = ['vo'];
  script.lines[0].takeDraft = {text: POST_DRAFT, voice: 'mock', seed: '9', sourceText: 'The Moon rises.', sourceSpeaker: 'narrator', savedAt: 1700000000000};
  card.data.character_book = {entries: [{keys: ['Moon'], content: PRE_LORE}, {keys: ['Post'], content: POST_BOOK}]};
  card.data.extensions.byobuTerms = {ja: [{source: 'Moon', target: '影', reading: POST_READING}]};
  card.data.extensions.byobuLore = {used: [{content: POST_LORE}]};
  card.data.extensions.byobuRegex = [{pattern: POST_REGEX}];
  // The narrator is in no roster; its note would stay behind.
  const liveId = Object.keys(script.cast).find((id) => id !== 'narrator') ?? 'live';
  script.cast[liveId] ??= {name: '残る人物', slot: 0, voice: '', expressions: {}};
  const privateRoster = ['DELETED_PROFILE_R5','ARCHIVED_PROFILE_R5'];
  card.data.extensions.byobuCastArchive = [{actorId:'gone',note:{profile:privateRoster[1]}}];
  card.data.extensions.byobuWorld = {
    rosterNotes: {[liveId]:{profile:'LIVE_PROFILE_R5'},gone:{profile:privateRoster[0]}},
    version: 2,
    axes: [],
    boards: [{id: BOARD_KEEP, label: 'Confirm Board', backgroundImage: 'stage_pic', pins: [], hotkey: 'I'}],
    statusItems: [],
  };
  card.data.extensions.byobuEngine = {api: 1, lua: `-- ${ENGINE_KEEP}`, assets: [SCENE_AUDIO_KEEP]};
  // Top-level card copies (some imported cards carry foreign extension snapshots here).
  card.character_book = {entries: [{content: TOP_BOOK}]};
  card.characterBook = TOP_BOOK;
  card.extensions = {
    byobuTerms: {ja: [{reading: TOP_READING}]},
    byobuLore: TOP_LORE,
    stCard: {extensions: {byobuTerms: TOP_NESTED}},
    customTop: {keep: 'top-custom'},
  };
  card.data.assets = [
    {name: 'avatar', uri: 'embeded://assets/1.png', type: 'image', ext: 'png'},
    {name: 'stage_pic', uri: 'embeded://assets/2.png', type: 'image', ext: 'png'},
    {name: 'vo', uri: 'embeded://assets/3.wav', type: 'audio', ext: 'wav'},
  ];
  const sceneManifest = {
    version: 1,
    scenes: [{
      id: 'scene_1', charId: actorKey, label: 'Synthetic Scene',
      stages: [
        {index: 0, label: 'Stage 1', image: 'stage_pic', text: 'Stage one.', audio: SCENE_AUDIO_KEEP},
        {index: 1, label: 'Stage 2', image: 'stage_pic', text: 'Stage two.'},
      ],
    }],
  };
  await db.transaction('rw', db.cartridges, db.assets, async () => {
    await db.cartridges.put({...importedWork, card, assetCount: 3, sceneManifest});
    await db.assets.put({cartridgeId: id, name: 'stage_pic', mime: 'image/png', blob: new Blob([stagePng], {type: 'image/png'})});
    await db.assets.put({cartridgeId: id, name: 'vo', mime: 'audio/wav', blob: new Blob([wav], {type: 'audio/wav'})});
  });

  await ttsClient.openAudio(id);
  const work = await db.cartridges.get(id);
  const workJsonBefore = JSON.stringify(work);
  const dbCardBefore = JSON.stringify(work.card);
  const dbAvatarBefore = await bytesOf((await db.assets.get([id, 'avatar'])).blob);
  const dbStageBefore = await bytesOf((await db.assets.get([id, 'stage_pic'])).blob);
  const dbVoBefore = await bytesOf((await db.assets.get([id, 'vo'])).blob);

  // Production/original re-export still has the original private metadata (not changed by our audience fix).
  const reexport = buildStCardJson(work.card);
  const reexportText = JSON.stringify(reexport);
  const productionMarkers = [PRE_LORE, PRE_READING, PRE_DESC, PRE_PERSONALITY, PRE_SCENARIO, PRE_MES, PRE_NOTES, PRE_SYSTEM, PRE_POSTHIST, PRE_FIRST, PRE_ALT, TOP_DESC, TOP_WORLD, DATA_WORLD, DATA_LOREBOOK];
  const missingReexport = productionMarkers.filter(m => !reexportText.includes(m));
  ok('original ST JSON re-export keeps every original prompt/lore/terms/top-level field', missingReexport.length === 0, missingReexport.join(','));

  // Production .byobu project export must keep the original card snapshot and original PNG bytes.
  const projectBlob = await saveProject(id, false, {aliases: false, memos: false}, {includeTakeDraft: true});
  const projectFiles = unzipSync(new Uint8Array(await projectBlob.arrayBuffer()));
  const projectCardText = strFromU8(projectFiles['project.json']);
  ok('production retains both legacy and archived notes',privateRoster.every(x=>projectCardText.includes(x)));
  ok('production .byobu project keeps original card metadata and draft', projectCardText.includes(PRE_READING) && projectCardText.includes(POST_READING) && projectCardText.includes(POST_DRAFT), projectCardText.slice(0, 300));
  ok('production .byobu project keeps original metadata-bearing avatar PNG bytes', !!projectFiles['assets/0'] && same(projectFiles['assets/0'], originalPng) && chunkTypes(projectFiles['assets/0']).includes('tEXt'), JSON.stringify(Object.keys(projectFiles)));

  // ---------- actual packAudio export ----------
  const exp = await exportAudience(work);
  ok('packAudio completed and produced a .charx download', exp.ok && /\.charx$/.test(exp.name || '') && /\.charx$/.test(exp.downloaded || '') && exp.clicks === 1 && !!exp.blob, JSON.stringify({ok: exp.ok, error: exp.error, name: exp.name, downloaded: exp.downloaded, clicks: exp.clicks, hasBlob: !!exp.blob, dialog: exp.info?.dialogText?.slice(0, 200)}));
  if (!exp.ok || !exp.blob) {
    failed.push('main export failed: ' + String(exp.error));
    if (exp.stack) notes.push('stack: ' + exp.stack);
    return {checks, failed, notes};
  }
  const zipBytes = await bytesOf(exp.blob);
  const files = unzipSync(zipBytes);
  const fileNames = Object.keys(files).sort();
  ok('ZIP contains card.json, scenes.json, 2 PNG assets and 1 WAV asset', fileNames.length === 5 && fileNames.includes('card.json') && fileNames.includes('byobu/scenes.json') && fileNames.includes('assets/1.png') && fileNames.includes('assets/2.png') && fileNames.includes('assets/3.wav'), fileNames.join(','));
  const cardText = strFromU8(files['card.json']);
  const audCard = JSON.parse(cardText);
  ok('all audience JSON excludes deleted roster entries',fileNames.filter(n=>n.endsWith('.json')).every(n=>privateRoster.every(m=>!strFromU8(files[n]).includes(m))));
  ok('audience keeps live profile',JSON.parse(cardText).data.extensions.byobuWorld.rosterNotes[liveId]?.profile==='LIVE_PROFILE_R5');
  const markers = [...privateRoster,PRE_LORE, PRE_READING, POST_READING, POST_LORE, POST_REGEX, POST_BOOK, POST_DRAFT, TOP_READING, TOP_LORE, TOP_BOOK, TOP_NESTED,
    PRE_DESC, PRE_PERSONALITY, PRE_SCENARIO, PRE_MES, PRE_NOTES, PRE_SYSTEM, PRE_POSTHIST, PRE_ALT, PRE_FIRST,
    TOP_DESC, TOP_WORLD, DATA_WORLD, DATA_LOREBOOK, LINE_READING, CAST_GUEST, CAST_IMAGE_PROMPT, CAST_NEG_PROMPT];
  const leaked = markers.filter(m => cardText.includes(m));
  ok('audience card.json has no private markers from any prompt/lore/terms/reading/cast field', leaked.length === 0, leaked.join(','));
  ok('audience card.json is rebuilt by allowlist (top-level spec/spec_version/data only)', Object.keys(audCard).sort().join(',') === 'data,spec,spec_version', Object.keys(audCard).sort().join(','));
  ok('audience data keys are allowlisted (name/assets/extensions only)', Object.keys(audCard.data).sort().join(',') === 'assets,extensions,name', Object.keys(audCard.data).sort().join(','));
  ok('audience extensions are playback/boards/engine only (byobu/byobuWorld/byobuEngine)', Object.keys(audCard.data.extensions).sort().join(',') === 'byobu,byobuEngine,byobuWorld', Object.keys(audCard.data.extensions).sort().join(','));
  ok('audience card.json has no stCard / byobuTerms / byobuLore / byobuRegex snapshots (incl. top-level card)', audCard.data?.extensions?.stCard === undefined && audCard.data?.extensions?.byobuTerms === undefined && audCard.data?.extensions?.byobuLore === undefined && audCard.data?.extensions?.byobuRegex === undefined && audCard.extensions?.stCard === undefined && audCard.extensions?.byobuTerms === undefined && audCard.extensions?.byobuLore === undefined, JSON.stringify({nested: Object.keys(audCard.data?.extensions || {}), top: Object.keys(audCard.extensions || {})}));
  ok('audience card.json has no character_book (direct or nested)', audCard.character_book === undefined && audCard.characterBook === undefined && audCard.data?.character_book === undefined);
  ok('audience card.json drops unknown top-level/custom/risuai/stCard extensions', audCard.extensions === undefined && audCard.extensions?.customTop === undefined && audCard.data.extensions.foreignExt === undefined && audCard.data.extensions.risuai === undefined);
  ok('audience card.json keeps edited public line text and audio reference, not raw first_mes', audCard.data?.name === 'Vale' && Array.isArray(audCard.data?.assets) && audCard.data.assets.length === 3 && audCard.data?.extensions?.byobu?.lines?.length === 1 && audCard.data.extensions.byobu.lines[0].text === PUBLIC_LINE_TEXT && audCard.data.extensions.byobu.lines.some(l => l.audioParts?.includes('vo')) && !cardText.includes(PRE_FIRST), cardText.slice(0, 500));
  ok('audience card.json lines contain no takeDraft', audCard.data?.extensions?.byobu?.lines?.every(l => !('takeDraft' in l)) === true);
  ok('audience card.json lines contain no reading/voiceReview/detachedAudioParts', audCard.data?.extensions?.byobu?.lines?.every(l => !('reading' in l) && !('voiceReview' in l) && !('detachedAudioParts' in l)) === true);
  ok('audience cast drops guestProfile/image prompts but keeps playback fields', audCard.data?.extensions?.byobu?.cast?.[actorKey]?.guestProfile === undefined && audCard.data?.extensions?.byobu?.cast?.[actorKey]?.imagePrompt === undefined && audCard.data?.extensions?.byobu?.cast?.[actorKey]?.imageNegativePrompt === undefined && typeof audCard.data?.extensions?.byobu?.cast?.[actorKey]?.voice === 'string', JSON.stringify(audCard.data?.extensions?.byobu?.cast?.[actorKey]));
  ok('audience card.json preserves credits, boards and engine extensions', audCard.data?.extensions?.byobu?.credits?.staff?.[0] === CREDITS_KEEP && audCard.data?.extensions?.byobuWorld?.boards?.[0]?.id === BOARD_KEEP && audCard.data?.extensions?.byobuEngine?.lua?.includes(ENGINE_KEEP), JSON.stringify({credits: audCard.data?.extensions?.byobu?.credits, boards: audCard.data?.extensions?.byobuWorld?.boards, engine: audCard.data?.extensions?.byobuEngine}));
  ok('audience ZIP keeps byobu/scenes.json with stage audio reference', (() => { try { const m = JSON.parse(strFromU8(files['byobu/scenes.json'])); return m.version === 1 && m.scenes?.[0]?.stages?.[0]?.audio === SCENE_AUDIO_KEEP && m.scenes?.[0]?.stages?.[0]?.image === 'stage_pic'; } catch { return false; } })());
  ok('audience card.json keeps character name and audio reference', audCard.data?.extensions?.byobu?.cast?.[actorKey]?.name === 'Vale' && audCard.data?.extensions?.byobu?.lines?.[0]?.audioParts?.[0] === 'vo');

  const assetByName = name => audCard.data.assets.find(a => a.name === name);
  const avatarEntry = assetByName('avatar');
  const stageEntry = assetByName('stage_pic');
  const voEntry = assetByName('vo');
  const pathOf = entry => entry.uri.replace(/^embeded:\/\//, '');
  const avatarOut = files[pathOf(avatarEntry)];
  const stageOut = files[pathOf(stageEntry)];
  const voOut = files[pathOf(voEntry)];
  ok('asset URIs point at the expected PNG/WAV entries', !!avatarOut && !!stageOut && !!voOut, JSON.stringify({avatar: avatarEntry?.uri, stage: stageEntry?.uri, vo: voEntry?.uri}));

  // Every PNG in the audience ZIP must be metadata-free, including non-avatar PNG assets.
  for (const [label, original, clean, sourceType] of [['avatar', originalPng, avatarOut, 'ST-card'], ['stage_pic', stagePng, stageOut, 'extra']]) {
    const types = clean ? chunkTypes(clean) : [];
    const badTypes = types.filter(t => !SAFE_TYPES.has(t));
    const raw = clean ? latin1(clean) : '';
    ok(`${label} PNG (${sourceType}) has no text/private metadata chunks`, !!clean && badTypes.length === 0, types.join(','));
    ok(`${label} PNG bytes differ from metadata-bearing source and leak no plaintext`,
      !!clean && !same(clean, original) && !raw.includes('SECRET') && !raw.includes('PRE-') && !raw.includes('POST-') && !raw.includes(STAGE_SECRET),
      JSON.stringify({cleanLen: clean?.length, origLen: original.length}));
    ok(`${label} PNG decodes with identical dimensions, pixels and alpha`,
      !!clean && JSON.stringify(await imagePixels(clean)) === JSON.stringify(await imagePixels(original)),
      JSON.stringify({clean: await imagePixels(clean).catch(() => null), original: await imagePixels(original).catch(() => null)}).slice(0, 300));
    const cleanPixels = clean ? (await imagePixels(clean)).data : [];
    const expectedPixels = (label === 'avatar' ? 16 * 24 : 12 * 10) * 4;
    const alphaValues = [...new Set(cleanPixels.filter((_, i) => i % 4 === 3))];
    ok(`${label} PNG keeps all pixels with transparent and semi-transparent alpha`,
      cleanPixels.length === expectedPixels
        && cleanPixels.some((v, i) => i % 4 === 3 && v === 0)
        && cleanPixels.some((v, i) => i % 4 === 3 && v > 0 && v < 255),
      JSON.stringify({len: cleanPixels.length, expected: expectedPixels, alphaValues}));
  }
  // The safe gAMA chunk in the extra PNG must survive metadata stripping.
  ok('safe rendering chunk (gAMA) survives PNG cleaning', chunkTypes(stageOut).includes('gAMA'));

  // WAV remains intact and playable.
  ok('audience WAV bytes equal synthetic WAV', !!voOut && same(voOut, wav));
  const wavInfo = await decodeWav(voOut);
  ok('audience WAV decodes in browser with original duration', Math.abs(wavInfo.duration - 0.3) < 0.02 && wavInfo.channels === 1, JSON.stringify(wavInfo));
  ok('normal PNG export downloaded exactly 1 ZIP file', exp.clicks === 1 && /\.charx$/.test(exp.downloaded || ''));

  // Original production project/DB is untouched.
  const afterCard = await db.cartridges.get(id);
  ok('production card in IndexedDB is unchanged (incl. stCard/terms/lore/draft)', JSON.stringify(afterCard.card) === dbCardBefore);
  ok('work object passed to packAudio was not mutated', JSON.stringify(work) === workJsonBefore);
  ok('production avatar PNG blob still has original metadata bytes', same(await bytesOf((await db.assets.get([id, 'avatar'])).blob), dbAvatarBefore) && same(dbAvatarBefore, originalPng) && chunkTypes(dbAvatarBefore).includes('tEXt'));
  ok('production stage_pic and vo blobs are unchanged', same(await bytesOf((await db.assets.get([id, 'stage_pic'])).blob), dbStageBefore) && same(await bytesOf((await db.assets.get([id, 'vo'])).blob), dbVoBefore));

  // A second tab removed a profile after the first tab loaded the work.
  const newer = structuredClone(afterCard);
  delete newer.card.data.extensions.byobuWorld.rosterNotes[liveId];
  await db.cartridges.put(newer);
  const staleExport = await exportAudience(work);
  ok('stale roster cannot be exported from old tab', !staleExport.ok && staleExport.clicks===0 && String(staleExport.error).includes('名簿'), String(staleExport.error));

  // r6: the same check must hold when the work has no roster notes at all.
  const bare = structuredClone(afterCard);
  delete bare.card.data.extensions.byobuWorld.rosterNotes;
  bare.card.data.extensions.byobu.cast.goner = {name: '取り下げた人物', slot: 0, voice: '', expressions: {}};
  await db.cartridges.put(bare);
  const opened = structuredClone(bare);
  const withdrawnCard = structuredClone(bare);
  delete withdrawnCard.card.data.extensions.byobu.cast.goner;
  await db.cartridges.put(withdrawnCard);
  const staleCast = await exportAudience(opened);
  ok('r6 cast removed in another tab stops the export even with 0 roster notes', !staleCast.ok && staleCast.clicks === 0 && String(staleCast.error).includes('人物'), String(staleCast.error ?? 'exported'));
  const freshCast = await exportAudience(withdrawnCard);
  const freshText = freshCast.blob ? strFromU8(unzipSync(new Uint8Array(await freshCast.blob.arrayBuffer()))['card.json']) : '';
  ok('r6 reopened work exports once without the removed person', freshCast.ok && freshCast.clicks === 1 && !!freshText && !freshText.includes('取り下げた人物'), String(freshCast.error ?? ''));
  // Images only an archived character used are listed but not preselected.
  const archivedOnly = structuredClone(withdrawnCard);
  const actorKeep = Object.values(archivedOnly.card.data.extensions.byobu.cast).find(a => JSON.stringify(a).includes('avatar'));
  archivedOnly.card.data.extensions.byobuCastArchive = [{actorId: 'goner', actor: {...actorKeep, name: '退避者'}, archivedAt: 1, reason: 'actor-delete'}];
  for (const a of Object.values(archivedOnly.card.data.extensions.byobu.cast)) { delete a.sprites; delete a.expressions; delete a.image; a.expressions = {}; }
  await db.cartridges.put(archivedOnly);
  const withdrawnExport = await exportAudience(archivedOnly);
  const withdrawnNames = withdrawnExport.blob ? JSON.parse(strFromU8(unzipSync(new Uint8Array(await withdrawnExport.blob.arrayBuffer()))['card.json'])).data.assets.map(a => a.name) : null;
  ok('r6 an image only an archived person used is left out unless ticked', withdrawnExport.ok && !!actorKeep && !withdrawnNames.includes('avatar') && withdrawnExport.info.dialogText.includes('初期選択から外しています'), JSON.stringify({error: withdrawnExport.error, withdrawnNames}));

  // Stage backdrops: images named only by an end cue or a board rule are required,
  // the author's rules travel, and nothing from a chat session does.
  const staged = structuredClone(withdrawnCard);
  const stagedExt = staged.card.data.extensions;
  const picture = await db.assets.get([staged.id, 'avatar']);
  await db.assets.bulkPut(['bd_end', 'bd_board', 'bd_unused'].map(name => ({...picture, name})));
  staged.assetCount += 3;
  stagedExt.byobu.lines[0].backdrop = {end: {op: 'show', asset: 'bd_end', fx: 'fade', ms: 700}};
  stagedExt.byobuWorld.boards = [{id: 'bdmap', label: '地図', backgroundImage: '', pins: [{id: 'p', label: '森', x: 1, y: 1, stageBackdrop: {op: 'show', asset: 'bd_board'}}]}];
  await db.cartridges.put(staged);
  await db.sessions.put({id: 'bdsess', cartridgeId: staged.id, kind: 'chat', title: 't', updatedAt: 1, fmIndex: 0, scriptstate: {},
    messages: [{id: 'm', role: 'user', data: 'SECRET_CHAT_LINE', backdrop: {cue: {op: 'hide'}}}], backdropEvents: [{id: 'SECRET_EVENT', atMessageId: 'm', cue: {op: 'reset'}}]});
  const stagedOut = await exportAudience(staged);
  const stagedBytes = stagedOut.blob ? new Uint8Array(await stagedOut.blob.arrayBuffer()) : null;
  const stagedText = stagedBytes ? strFromU8(unzipSync(stagedBytes)['card.json']) : '{}';
  const stagedNames = stagedBytes ? JSON.parse(stagedText).data.assets.map(a => a.name) : [];
  ok('backdrops used only at a line end or on a board are always included', stagedOut.ok && stagedNames.includes('bd_end') && stagedNames.includes('bd_board'), JSON.stringify({error: stagedOut.error, stagedNames}));
  ok('chat history and confirmations never enter the audience ZIP', !!stagedBytes && !/SECRET_|backdropEvents/.test(stagedText));
  await db.assets.delete([staged.id, 'bd_end']);
  await db.cartridges.put({...staged, assetCount: staged.assetCount - 1});
  const brokenOut = await exportAudience({...staged, assetCount: staged.assetCount - 1});
  ok('a missing backdrop image stops the export', !brokenOut.ok && brokenOut.clicks === 0 && String(brokenOut.error).includes('bd_end'), String(brokenOut.error ?? 'exported'));
  // The same for an image only a board uses: stop, and say where it is used.
  await db.assets.put({...picture, name: 'bd_end'});
  await db.assets.delete([staged.id, 'bd_board']);
  const brokenBoard = await exportAudience({...staged, assetCount: staged.assetCount - 1});
  ok('a missing board backdrop stops the export and names the pin', !brokenBoard.ok && brokenBoard.clicks === 0 && /地図／森.*bd_board/.test(String(brokenBoard.error)), String(brokenBoard.error ?? 'exported'));
  await db.assets.put({...picture, name: 'bd_board'});
  // Production ZIP with logs: rules, stamps and events come back byte for byte.
  await db.assets.put({...picture, name: 'bd_end'});
  await db.cartridges.put(staged);
  const {exportFullBackup, importBackup} = await import('/src/core/backup.ts');
  const production = await exportFullBackup();
  const beforeSession = await db.sessions.get('bdsess');
  await clearAll();
  await importBackup(new File([production], 'p.byobu.zip', {type: 'application/zip'}));
  const restoredWork = (await db.cartridges.toArray()).find(c => c.card.data.extensions?.byobu?.lines?.[0]?.backdrop);
  const restoredSession = (await db.sessions.toArray()).find(s => s.backdropEvents);
  ok('production backup restores cues, board rules, stamps and confirmations',
    JSON.stringify(restoredWork?.card.data.extensions.byobu.lines[0].backdrop) === JSON.stringify(stagedExt.byobu.lines[0].backdrop)
    && restoredWork.card.data.extensions.byobuWorld.boards[0].pins[0].stageBackdrop.asset === 'bd_board'
    && !!(await db.assets.get([restoredWork.id, 'bd_end']))
    && JSON.stringify(restoredSession?.messages) === JSON.stringify(beforeSession.messages)
    && JSON.stringify(restoredSession.backdropEvents) === JSON.stringify(beforeSession.backdropEvents));
  await clearAll();
  const reStaged = await parseAndStoreCharx(new File([stagedBytes], 'staged.charx', {type: 'application/zip'}));
  const reStagedCard = (await db.cartridges.get(reStaged.id)).card.data.extensions;
  ok('the audience ZIP re-imports with its backdrop rules and images',
    reStagedCard.byobu.lines[0].backdrop.end.asset === 'bd_end' && reStagedCard.byobuWorld.boards[0].pins[0].stageBackdrop.asset === 'bd_board'
    && !!(await db.assets.get([reStaged.id, 'bd_end'])) && !!(await db.assets.get([reStaged.id, 'bd_board'])));

  // ---------- re-import cleaned audience ZIP into an empty profile ----------
  await clearAll();
  const re = await parseAndStoreCharx(new File([zipBytes], 'vale-st630-voiced.charx', {type: 'application/zip'}));
  const reWork = await db.cartridges.get(re.id);
  const reAssets = await db.assets.where('cartridgeId').equals(re.id).toArray();
  const reCardText = JSON.stringify(reWork.card);
  ok('cleaned audience .charx re-imports into empty DB', reWork?.card?.data?.name === 'Vale' && reAssets.length === 3 && reWork.card.data.extensions.byobu.lines.length === 1 && reWork.card.data.extensions.byobu.lines[0].audioParts?.includes('vo'), JSON.stringify({name: reWork?.card?.data?.name, assets: reAssets.map(a => [a.name, a.mime])}));
  ok('re-imported live profile survives',reCardText.includes('LIVE_PROFILE_R5'));
  ok('re-imported audience card still has no private markers', !markers.some(m => reCardText.includes(m)) && reWork.card.data.extensions.stCard === undefined && reWork.card.data.character_book === undefined);
  ok('re-imported audience card keeps allowlist shape, credits, boards, engine and stage audio', Object.keys(reWork.card).sort().join(',') === 'data,spec,spec_version' && Object.keys(reWork.card.data.extensions).sort().join(',') === 'byobu,byobuEngine,byobuWorld' && reWork.card.data.extensions.byobu.credits?.staff?.[0] === CREDITS_KEEP && reWork.card.data.extensions.byobuWorld?.boards?.[0]?.id === BOARD_KEEP && reWork.card.data.extensions.byobuEngine?.lua?.includes(ENGINE_KEEP) && reWork.sceneManifest?.scenes?.[0]?.stages?.[0]?.audio === SCENE_AUDIO_KEEP, JSON.stringify({card: Object.keys(reWork.card), data: Object.keys(reWork.card.data), ext: Object.keys(reWork.card.data.extensions), scenes: reWork.sceneManifest}));
  const reAvatar = (await db.assets.get([re.id, 'avatar']));
  const reVo = (await db.assets.get([re.id, 'vo']));
  ok('re-imported avatar is the cleaned PNG and has no metadata chunks', !!reAvatar && same(await bytesOf(reAvatar.blob), avatarOut) && !chunkTypes(await bytesOf(reAvatar.blob)).some(t => TEXT_TYPES.includes(t) || !SAFE_TYPES.has(t)), chunkTypes(await bytesOf(reAvatar.blob)).join(','));
  ok('re-imported WAV still decodes', !!reVo && Math.abs((await decodeWav(await bytesOf(reVo.blob))).duration - 0.3) < 0.02);

  return {checks, failed, notes, summary: {zipEntries: fileNames, cleanedSizes: {avatar: avatarOut.length, stage_pic: stageOut.length, wav: voOut.length}, originalSizes: {avatar: originalPng.length, stage_pic: stagePng.length, wav: wav.length}, dialogText: exp.info.dialogText.slice(0, 300)}};
}

// ---------- fail-closed checks: truncated tail and corrupted pixels (1/0/0 downloads) ----------
export async function runFailClosed() {
  if (location.origin !== ORIGIN) throw Error('Use isolated origin ' + ORIGIN);
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(name + (detail ? `: ${String(detail).slice(0, 400)}` : ''));
  };

  async function metadataPng(seed) {
    const base = await makeBasePng(16, 24, seed);
    return injectAfterIhdr(base, [
      pngChunk('tEXt', textData('Comment', `BAD-PNG-META-630-${seed}`)),
      pngChunk('gAMA', Uint8Array.of(0, 0, 0xb1, 0x8f)),
    ]);
  }

  async function badPngCase(label, id, pngBytes, expectedReason) {
    await clearAll();
    const wav = makeWav(120);
    const card = {
      spec: 'chara_card_v3', spec_version: '3.0',
      data: {
        name: 'BadPngWork',
        assets: [
          {name: 'avatar', uri: 'embeded://assets/1.png', type: 'image', ext: 'png'},
          {name: 'vo', uri: 'embeded://assets/2.wav', type: 'audio', ext: 'wav'},
        ],
        extensions: {
          byobu: {
            cast: {n: {name: 'N', slot: 1, voice: '', expressions: {normal: 'avatar'}}},
            initialCast: ['n'],
            lines: [{lineId: 'line_1', speaker: 'n', text: 'Bad png work.', audioParts: ['vo']}],
          },
        },
      },
    };
    await db.cartridges.put({id, name: 'BadPngWork', fileName: `${id}.charx`, importedAt: Date.now(), card, assetCount: 2});
    await db.assets.put({cartridgeId: id, name: 'avatar', mime: 'image/png', blob: new Blob([pngBytes], {type: 'image/png'})});
    await db.assets.put({cartridgeId: id, name: 'vo', mime: 'audio/wav', blob: new Blob([wav], {type: 'audio/wav'})});
    await ttsClient.openAudio(id);
    const work = await db.cartridges.get(id);
    const beforeCard = JSON.stringify(work.card);
    const beforeAvatar = await bytesOf((await db.assets.get([id, 'avatar'])).blob);
    const beforeVo = await bytesOf((await db.assets.get([id, 'vo'])).blob);

    const exp = await exportAudience(work);
    ok(`${label}: export fails closed with 0 downloads (normal=1, truncated=0, corrupt=0)`,
      !exp.ok && exp.clicks === 0 && !exp.downloaded && !exp.blob,
      JSON.stringify({ok: exp.ok, error: exp.error, clicks: exp.clicks, downloaded: exp.downloaded, hasBlob: !!exp.blob}));
    ok(`${label}: failure message names the asset and PNG reason in Japanese`,
      !exp.ok && /avatar/.test(exp.error || '') && /PNG/.test(exp.error || '')
        && expectedReason.test(exp.error || '') && /書き出しを中止/.test(exp.error || ''),
      exp.error);
    ok(`${label}: failed export leaves production card, original PNG and WAV bytes unchanged`,
      JSON.stringify((await db.cartridges.get(id)).card) === beforeCard
        && same(await bytesOf((await db.assets.get([id, 'avatar'])).blob), beforeAvatar)
        && same(await bytesOf((await db.assets.get([id, 'vo'])).blob), beforeVo));
    return exp.error || '';
  }

  // 1. Truncated tail: metadata stage itself must reject before decode/write.
  const goodPng = await metadataPng(5);
  const truncated = goodPng.slice(0, goodPng.length - 20);
  let truncatedStripRejected = false;
  try { stripAudiencePngMetadata(truncated); } catch { truncatedStripRejected = true; }
  ok('truncated tail PNG is rejected by the metadata stage', truncatedStripRejected);
  const truncatedError = await badPngCase('truncated tail PNG', 'bad-png-truncated-630', truncated, /メタデータを除去できない/);

  // 2. Corrupted pixels with valid chunk CRCs: metadata stage succeeds, real decode stage stops export.
  const corruptSource = await metadataPng(6);
  const corrupt = corruptPixelsWithValidChunks(corruptSource);
  ok('corrupt-pixel PNG fixture has valid chunk CRCs', corrupt.corrupted === true);
  let corruptStripped = false;
  try { corruptStripped = stripAudiencePngMetadata(corrupt.bytes) instanceof Uint8Array; } catch { corruptStripped = false; }
  ok('corrupt-pixel PNG passes metadata stripping (stages are separate)', corruptStripped);
  let corruptDecodeRejected = false;
  try { await verifyAudiencePngDecodes(corrupt.bytes); } catch { corruptDecodeRejected = true; }
  ok('corrupt-pixel PNG is rejected by the real browser decode stage', corruptDecodeRejected);
  const corruptError = await badPngCase('corrupt-pixel PNG', 'bad-png-pixels-630', corrupt.bytes, /デコードできない/);

  return {checks, failed, notes, error: `truncated: ${truncatedError} | corrupt: ${corruptError}`};
}

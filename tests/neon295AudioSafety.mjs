import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { OUTFIT_KEYS } from '../src/core/appearance.ts';
import { optionalImages } from '../src/core/packed.ts';
import { checkWorks } from '../src/core/projectFormat.ts';
import { assetUsages, canDeleteAsset } from '../src/core/assetTrashModel.ts';
import { preparePublicVoice } from '../src/core/publicVoice.ts';
import { stalePlaybackLines } from '../src/core/scriptPersist.ts';
import { appearanceAsset } from '../src/store/lookPreview.ts';
import { audioMimeFromBytes, audioExtForMime } from '../src/core/audioMime.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('Fix 1: MixPreview and ttsClient.original block stale (pending-review) voice playback including embedded audio', () => {
  const mix = read('src/components/RightPane/MixPreview.ts');
  const voiceIdx = mix.indexOf('async function voice(i:number)');
  assert.ok(voiceIdx >= 0, 'MixPreview must define voice(i)');
  const voiceBlock = mix.slice(voiceIdx, voiceIdx + 500);
  const staleCheckIdx = voiceBlock.indexOf('ttsClient.isStaleLine(i)');
  const tryIdx = voiceBlock.indexOf('try{');
  assert.ok(staleCheckIdx >= 0, 'MixPreview.voice must check ttsClient.isStaleLine(i)');
  assert.ok(staleCheckIdx < tryIdx, 'stale check must throw before try/catch so the stale message is not swallowed');
  assert.match(voiceBlock, /確認待ちのため試聴できません/);
  assert.match(voiceBlock, /ttsClient\.original\(l\.audioParts,script\.cast\[l\.speaker\]\.voice,(?:lineAudioText\(l\)|l\.text),i\)/);

  const tts = read('src/core/ttsClient.ts');
  const origIdx = tts.indexOf('async original(');
  assert.ok(origIdx >= 0);
  const origBlock = tts.slice(origIdx, origIdx + 420);
  const origStaleIdx = origBlock.indexOf('this.staleLines.has(line)');
  const partsCheckIdx = origBlock.indexOf('!parts?.length');
  assert.ok(origStaleIdx >= 0, 'ttsClient.original must check this.staleLines.has(line)');
  assert.ok(origStaleIdx < partsCheckIdx, 'ttsClient.original must block stale lines BEFORE embedded parts check');
});

test('Fix 2: ttsClient.speak tracks playingLine so switching lines with the same (voice, text) does not toggle-stop and hang', () => {
  const tts = read('src/core/ttsClient.ts');
  assert.match(tts, /private playingLine:\s*number \| undefined = undefined;/);

  const stopIdx = tts.indexOf('stopPlaybackOnly(): void');
  assert.ok(stopIdx >= 0);
  const stopBlock = tts.slice(stopIdx, stopIdx + 400);
  assert.match(stopBlock, /this\.playingHk = null;/);
  assert.match(stopBlock, /this\.playingLine = undefined;/);

  const speakIdx = tts.indexOf('async speak(');
  assert.ok(speakIdx >= 0);
  const speakBlock = tts.slice(speakIdx, speakIdx + 1200);
  assert.match(speakBlock, /if \(this\.playingHk === hk\)/);
  assert.match(speakBlock, /this\.playingLine === quoteIndex/);
  // Existing autoplay job for a different line should retarget instead of cancelling silently.
  assert.match(speakBlock, /if \(existing\.quoteIndex === quoteIndex\)\s*\{\s*this\.cancelJob\(hk\);/);

  const playJobIdx = tts.indexOf('private async playJob(job: TtsJob)');
  assert.ok(playJobIdx >= 0);
  const playJobBlock = tts.slice(playJobIdx, playJobIdx + 1400);
  assert.match(playJobBlock, /this\.playingLine = job\.quoteIndex;/);
  assert.match(playJobBlock, /if \(mySeq === this\.playSeq\)\s*\{\s*this\.playingHk = null;\s*this\.playingLine = undefined;/);
});

test('Fix 3: ttsClient.setSaving(true) aborts on concurrent DB choice:/note: updates before deleting/overwriting', () => {
  const tts = read('src/core/ttsClient.ts');
  const setSavingIdx = tts.indexOf('async setSaving(');
  assert.ok(setSavingIdx >= 0);
  const block = tts.slice(setSavingIdx, setSavingIdx + 3200);
  assert.match(block, /ほかの画面で音声の採用やメモが更新されています。再読み込みしてからやり直してください。/);
  const txIdx = block.indexOf("db.transaction('rw',db.audio");
  const compareIdx = block.indexOf('this.persistedChoices');
  const notesCompareIdx = block.indexOf('this.persistedNotes');
  const deleteIdx = block.indexOf('db.audio.bulkDelete');
  const putIdx = block.indexOf('db.audio.bulkPut');
  assert.ok(txIdx >= 0);
  assert.ok(compareIdx > txIdx && compareIdx < deleteIdx, 'persistedChoices must be compared inside tx before bulkDelete');
  assert.ok(notesCompareIdx > txIdx && notesCompareIdx < deleteIdx, 'persistedNotes must be compared inside tx before bulkDelete');
  assert.ok(deleteIdx < putIdx);
  // Conflict message is surfaced in storageWarning instead of generic quota error.
  assert.match(block, /e instanceof Error&&e\.message===conflictMsg\)\?\(e as Error\)\.message:/);
});

test('Fix 4: OUTFIT_KEYS unifies outfits, outfit, and costume across appearance, packed, projectFormat, assetTrashModel, and VisualPane', () => {
  assert.deepEqual([...OUTFIT_KEYS], ['outfits', 'outfit', 'costume']);

  // packed.ts optionalImages protects outfits, outfit, and costume assets.
  const records = ['a_outfits', 'a_outfit', 'a_costume', 'unused'].map((name) => ({ name, mime: 'image/png' }));
  const script = {
    cast: {
      hero: {
        outfits: { casual: 'a_outfits' },
        outfit: { formal: 'a_outfit' },
        costume: { battle: 'a_costume' },
      },
    },
    lines: [{ speaker: 'hero', text: 'hi' }],
  };
  assert.deepEqual(optionalImages(records, [], script, undefined, true), ['unused']);

  // projectFormat.ts checkWorks validates costume references (missing and wrong-kind rejected, valid accepted).
  const baseWork = (castActor) => ({
    id: 'w1',
    name: 'Test',
    fileName: 'test.charx',
    importedAt: 1,
    assetCount: 1,
    card: {
      data: {
        name: 'Test',
        extensions: {
          byobu: {
            cast: { hero: { name: 'Hero', slot: 1, voice: 'v1', ...castActor } },
            lines: [{ lineId: 'l1', speaker: 'hero', text: 'hello' }],
          },
        },
      },
    },
  });
  // Valid costume image passes.
  assert.doesNotThrow(() => checkWorks(
    [baseWork({ costume: { battle: 'hero_costume' } })],
    [{ cartridgeId: 'w1', name: 'hero_costume', mime: 'image/png', path: 'assets/0' }],
    [],
    [],
    false,
  ));
  // Missing costume image fails.
  assert.throws(() => checkWorks(
    [baseWork({ costume: { battle: 'missing_costume' } })],
    [{ cartridgeId: 'w1', name: 'other_img', mime: 'image/png', path: 'assets/0' }],
    [],
    [],
    false,
  ), /配役（hero）の画像が素材一覧にありません/);
  // Audio asset in costume slot fails.
  assert.throws(() => checkWorks(
    [baseWork({ costume: { battle: 'hero_costume' } })],
    [{ cartridgeId: 'w1', name: 'hero_costume', mime: 'audio/wav', path: 'assets/0' }],
    [],
    [],
    false,
  ), /画像素材ではありません/);

  // assetTrashModel.ts detects costume references and blocks deletion.
  const card = {
    data: {
      name: 'Test',
      extensions: {
        byobu: {
          cast: {
            hero: {
              name: 'Hero',
              slot: 1,
              voice: 'v1',
              expressions: { normal: 'hero_normal' },
              outfits: { casual: 'img_outfits' },
              outfit: { formal: 'img_outfit' },
              costume: { battle: 'img_costume' },
            },
          },
          lines: [{ lineId: 'l1', speaker: 'hero', text: 'hello' }],
        },
      },
    },
  };
  const usages = assetUsages(card);
  assert.deepEqual(usages.get('img_outfits'), ['衣装（hero）']);
  assert.deepEqual(usages.get('img_outfit'), ['衣装（hero）']);
  assert.deepEqual(usages.get('img_costume'), ['衣装（hero）']);
  const delCheck = canDeleteAsset(card, 'img_costume');
  assert.equal(delCheck.ok, false);
  assert.match(delCheck.reason ?? '', /衣装（hero）/);

  // VisualPane.tsx uses OUTFIT_KEYS in outfitsFor.
  const visualPane = read('src/components/RightPane/VisualPane.tsx');
  assert.match(visualPane, /import \{appearanceAt, OUTFIT_KEYS\} from '\.\.\/\.\.\/core\/appearance';/);
  assert.match(visualPane, /for\(const key of OUTFIT_KEYS\)/);
});

test('Fix 5a: packAudio runs exportGuard first and detects non-WAV extension when compat is false', () => {
  const pack = read('src/core/packAudio.ts');
  const guardIdx = pack.indexOf('const check=client.exportGuard(work.id)');
  const staleIdx = pack.indexOf('stalePlaybackLines(');
  const prepareIdx = pack.indexOf('preparePublicVoice(');
  assert.ok(guardIdx >= 0, 'packAudio must call client.exportGuard(work.id)');
  assert.ok(guardIdx < staleIdx, 'exportGuard must run before stalePlaybackLines');
  assert.ok(guardIdx < prepareIdx, 'exportGuard must run before preparePublicVoice');
  assert.match(pack, /const magic=audioMimeFromBytes\(raw\);\s*const ext=magic\?audioExtForMime\(magic\):'wav';/);

  // Verify extension detection behavior for non-WAV and unknown bytes.
  const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);
  const flac = new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22]);
  const unknown = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
  assert.equal(audioExtForMime(audioMimeFromBytes(mp3)), 'mp3');
  assert.equal(audioExtForMime(audioMimeFromBytes(ogg)), 'ogg');
  assert.equal(audioExtForMime(audioMimeFromBytes(flac)), 'flac');
  assert.equal(audioMimeFromBytes(unknown) ? audioExtForMime(audioMimeFromBytes(unknown)) : 'wav', 'wav');
});

test('Fix 5b: keep review with changed originalSpeaker and missing/mismatched reviewedSpeaker is treated as stale', () => {
  const unapprovedLine = {
    speaker: 'b',
    text: 'hello',
    audioParts: ['old_voice'],
    voiceReview: {
      status: 'keep',
      originalText: 'hello',
      reviewedText: 'hello',
      originalSpeaker: 'a',
      // reviewedSpeaker intentionally omitted
    },
  };
  const approvedLine = {
    speaker: 'b',
    text: 'hello',
    audioParts: ['kept_voice'],
    voiceReview: {
      status: 'keep',
      originalText: 'hello',
      reviewedText: 'hello',
      originalSpeaker: 'a',
      reviewedSpeaker: 'b',
    },
  };

  // scriptPersist.stalePlaybackLines blocks the unapproved line and allows the approved one.
  assert.deepEqual(stalePlaybackLines({ lines: [unapprovedLine, approvedLine] }), [0]);

  // publicVoice.preparePublicVoice prompts, discards, and strips audioParts for the unapproved line.
  const copy = structuredClone([unapprovedLine, approvedLine]);
  let prompted = '';
  const result = preparePublicVoice(copy, (msg) => { prompted = msg; return true; });
  assert.match(prompted, /1行目/);
  assert.doesNotMatch(prompted, /2行目/);
  assert.equal(result.discardVoice.has(0), true);
  assert.equal(result.discardVoice.has(1), false);
  assert.equal(copy[0].audioParts, undefined);
  assert.deepEqual(copy[1].audioParts, ['kept_voice']);
});

test('Fix 5c: TheatreStage and lookPreview merge actor.expressions and actor.sprites preserving priority', () => {
  const script = {
    cast: {
      hero: {
        name: 'Hero',
        slot: 1,
        voice: 'v1',
        expressions: { normal: 'expr_normal', '武装時': 'expr_armed' },
        sprites: { normal: 'sprite_normal' },
        costume: { armor: 'costume_armor' },
      },
    },
    initialCast: ['hero'],
    lines: [{ lineId: 'l1', speaker: 'hero', text: 'ready' }],
  };

  // Expression defined only in actor.expressions works as placementEmotion even when actor.sprites exists.
  assert.equal(
    appearanceAsset(script, 0, 'hero', { placementEmotion: '武装時' }),
    'expr_armed',
  );
  // When both sprites and expressions define the same key, sprites retains priority for placementEmotion.
  assert.equal(
    appearanceAsset(script, 0, 'hero', { placementEmotion: 'normal' }),
    'sprite_normal',
  );
  // Outfit defined in costume resolves in appearanceAsset.
  assert.equal(
    appearanceAsset(script, 0, 'hero', { appearanceAt: () => ({ outfit: 'armor' }), lookOptions: () => [] }),
    'costume_armor',
  );

  // TheatreStage.tsx merges actor.expressions and actor.sprites for both rendering and emotion select.
  const stage = read('src/components/RightPane/TheatreStage.tsx');
  assert.match(stage, /function actorSprites\(/);
  assert.match(stage, /\.\.\.\(actor\.expressions\?\?\{\}\),\.\.\.\(actor\.sprites\?\?\{\}\)/);
  assert.match(stage, /sprite\(actorSprites\(actor\),/);
  assert.match(stage, /Object\.keys\(actorSprites\(script\.cast\[target\]\)\?\?\{\}\)/);
});

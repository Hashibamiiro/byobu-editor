import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('[HIGH-4] castManager.css uses 0,3,0 .sound-editor.material-pane.cast-pane specificity, mobile 699px viewport calc, and 480px bg-row stack', () => {
  const css = read('src/components/RightPane/castManager.css');

  // Desktop / base 0,3,0 selector beating .sound-editor.material-pane (0,2,0)
  assert.match(
    css,
    /\.sound-editor\.material-pane\.cast-pane\s*\{[\s\S]*?height:\s*min\(86vh,\s*780px\);[\s\S]*?max-height:\s*calc\(100dvh - 72px\);[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?overflow:\s*hidden;[\s\S]*?padding:\s*0;/,
  );
  assert.doesNotMatch(css, /^\.cast-pane\s*\{/m);

  // Mobile @media (max-width: 699px) pins header/footer while body scrolls
  assert.match(
    css,
    /@media \(max-width: 699px\)\s*\{[\s\S]*?\.sound-editor\.material-pane\.cast-pane\s*\{[\s\S]*?height:\s*calc\(100dvh - var\(--byobu-main-header-h, 44px\) - env\(safe-area-inset-top, 0px\) - env\(safe-area-inset-bottom, 0px\) - 16px\);[\s\S]*?max-height:\s*calc\(100dvh - var\(--byobu-main-header-h, 44px\) - env\(safe-area-inset-top, 0px\) - env\(safe-area-inset-bottom, 0px\) - 16px\);[\s\S]*?overflow:\s*hidden;/,
  );

  // Narrow 320px/480px stacks .cast-bg-row to 1fr
  assert.match(
    css,
    /@media \(max-width: 480px\)\s*\{[\s\S]*?\.cast-bg-row\s*\{\s*grid-template-columns:\s*1fr;\s*\}/,
  );
});

test('[HIGH-2] CastManager.tsx aligns outfits UI to flat Record<string, string> and omits untouched empty outfits on save', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  // Flat OutfitEntry & flat actorOutfitsMap
  assert.match(
    tsx,
    /type OutfitEntry = \{[\s\S]*?key:\s*string;[\s\S]*?assetName:\s*string;[\s\S]*?file\?:\s*File;[\s\S]*?previewUrl\?:\s*string;/,
  );
  assert.match(tsx, /function actorOutfitsMap\(actor:\s*any\):\s*Record<string,\s*string>/);
  assert.match(tsx, /const outfitsMap:\s*Record<string,\s*string> = \{\};/);

  // 1 image per outfit dropzone
  assert.match(tsx, /multiple=\{false\}/);
  assert.match(tsx, /data-cast-outfit-preview/);

  // Do not flatten untouched existing outfits; only new rows on add or an explicit wardrobe edit.
  assert.match(tsx, /const \[outfitsTouched,\s*setOutfitsTouched\] = useState\(false\);/);
  assert.match(tsx, /const shouldIncludeOutfits = outfitsTouched \|\| \(mode === 'add' && Object\.keys\(outfitsMap\)\.length > 0\);/);
  assert.match(tsx, /\.\.\.\(shouldIncludeOutfits \? \{ outfits: outfitsMap \} : \{\}\),/);
});

test('[MED-2] CastManager.tsx protects saving/deleting and dirty form on Escape with stopImmediatePropagation and inline discard confirm', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  // Guard while saving or deleting
  assert.match(
    tsx,
    /if \(saving \|\| deletingId\) \{\s*e\.preventDefault\(\);\s*e\.stopImmediatePropagation\(\);\s*return;\s*\}/,
  );

  // Guard dirty form on Escape and show inline discard confirm
  assert.match(
    tsx,
    /if \(mode !== 'list'\) \{\s*e\.preventDefault\(\);\s*e\.stopImmediatePropagation\(\);\s*if \(!formDirty\) \{\s*cancelForm\(\);\s*\} else \{\s*setConfirmDiscard\(true\);\s*\}\s*return;\s*\}/,
  );

  assert.match(tsx, /data-cast-discard-confirm/);
  assert.match(tsx, /未保存の変更があります。破棄して一覧に戻りますか？/);
  assert.match(tsx, /data-cast-discard-confirm-ok/);
  assert.match(tsx, /data-cast-discard-confirm-cancel/);
});

test('[MED-5] CastManager.tsx & NewWorkModal.tsx fetch ttsClient.listVoices() only on user click with monotonic generation ref', () => {
  const cm = read('src/components/RightPane/CastManager.tsx');
  const nw = read('src/components/NewWorkModal.tsx');

  // CastManager: no mount useEffect calling reloadVoices
  assert.doesNotMatch(cm, /useEffect\(\(\) => \{\s*void reloadVoices\(\);\s*\}/);
  assert.match(cm, /const voiceReqGenRef = useRef\(0\);/);
  assert.match(cm, /const reqGen = \+\+voiceReqGenRef\.current;/);
  assert.match(cm, /if \(!mountedRef\.current \|\| voiceReqGenRef\.current !== reqGen\) return;/);
  assert.match(cm, /voicesLoaded \? '再取得' : '声一覧を取得'/);

  // NewWorkModal: no mount useEffect calling listVoices
  assert.doesNotMatch(nw, /useEffect\(\(\) => \{[\s\S]*?listVoices[\s\S]*?\}, \[\]\);/);
  assert.match(nw, /const voiceReqGenRef = useRef\(0\);/);
  assert.match(nw, /const reqGen = \+\+voiceReqGenRef\.current;/);
  assert.match(nw, /if \(!alive \|\| voiceReqGenRef\.current !== reqGen\) return;/);
  assert.match(nw, /data-new-work-voice-refresh/);
  assert.match(nw, /voicesLoaded \? '再取得' : '声一覧を取得'/);
});

test('[LOW-1] CastManager.tsx recomputes queued expression & outfit asset names from final slug on save', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(
    tsx,
    /const finalActorPrefix =\s*cleanSlug \|\| editingId \|\| generateActorId\(script\?\.cast, trimmedName \|\| 'actor'(?:, reservedActorIds)?\);/,
  );
  assert.match(
    tsx,
    /const finalAssetName = entry === normal \? normalName : !entry\.file \? entry\.assetName\s*: faceOnly\.has\(entry\) \? facePartName\(normalName, k, imageExtFromFile\(entry\.file\)\)\s*: makeUniqueAssetName\(finalActorPrefix, k, entry\.file, usedSaveAssets\);/,
  );
  assert.match(
    tsx,
    /const finalAssetName = outfit\.file\s*\?\s*makeUniqueAssetName\(finalActorPrefix, oKey, outfit\.file, usedSaveAssets, 'outfit'\)\s*:\s*outfit\.assetName;/,
  );
});

test('[MED-2 & MED-4] NewWorkModal.tsx passes id from slug, validates image size/MIME, and rejects duplicate expressions', () => {
  const nw = read('src/components/NewWorkModal.tsx');

  // Image size & MIME validation
  assert.match(nw, /const MAX_IMAGE_BYTES = 128 \* 1024 \* 1024;/);
  assert.match(nw, /function validateImageFile\(file:\s*File\):\s*string \| null/);
  assert.match(nw, /if \(file\.size <= 0\)/);
  assert.match(nw, /if \(file\.size > MAX_IMAGE_BYTES\)/);

  // Duplicate expression guard before submit
  assert.match(nw, /const seenExprs = new Set<string>\(\);/);
  assert.match(nw, /if \(seenExprs\.has\(place\)\)/);
  assert.match(nw, /表情名「\$\{exprKey\}」が重複しています。別の名前にしてください。/);

  // Pass slug as id in NewWorkCharacterInput
  assert.match(nw, /const cleanSlug = sanitizeAsciiSlug\(charSlug\);/);
  assert.match(nw, /character = \{\s*id:\s*cleanSlug \|\| undefined,/);
});

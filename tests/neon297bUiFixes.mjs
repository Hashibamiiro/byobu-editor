import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('castManager.css constrains .cast-pane and enables flex scrolling on .cast-manager-body and .cast-form-body', () => {
  const css = read('src/components/RightPane/castManager.css');

  // .cast-pane constrained flex container
  assert.match(
    css,
    /\.cast-pane\s*\{[\s\S]*?height:\s*min\(86vh,\s*780px\);[\s\S]*?max-height:\s*calc\(100dvh - 72px\);[\s\S]*?display:\s*flex;[\s\S]*?flex-direction:\s*column;[\s\S]*?overflow:\s*hidden;/,
  );

  // .cast-manager fills parent flex container without overflowing it
  assert.match(
    css,
    /\.cast-manager\s*\{[\s\S]*?flex:\s*1 1 auto;[\s\S]*?height:\s*100%;[\s\S]*?max-height:\s*100%;[\s\S]*?min-height:\s*0;[\s\S]*?overflow:\s*hidden;/,
  );

  // .cast-manager-body scrolls smoothly on PC and touch devices
  assert.match(
    css,
    /\.cast-manager-body\s*\{[\s\S]*?flex:\s*1 1 auto;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;[\s\S]*?-webkit-overflow-scrolling:\s*touch;[\s\S]*?overscroll-behavior:\s*contain;/,
  );

  // .cast-form-body also scrolls smoothly
  assert.match(
    css,
    /\.cast-form-body\s*\{[\s\S]*?flex:\s*1 1 auto;[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto;[\s\S]*?-webkit-overflow-scrolling:\s*touch;[\s\S]*?overscroll-behavior:\s*contain;/,
  );
});

test('CastManager.tsx provides stage background card calling setStageBackground', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /data-cast-stage-bg-card/);
  assert.match(tsx, /舞台の背景画像/);
  assert.match(tsx, /<AssetImg[\s\S]*?name=\{stageBg\}[\s\S]*?className="cast-bg-thumb-img"/);
  assert.match(tsx, /背景画像を設定／変更/);
  assert.match(tsx, /背景を外す/);
  assert.match(tsx, /data-cast-bg-pick/);
  assert.match(tsx, /data-cast-bg-clear/);
  assert.match(tsx, /data-cast-bg-file-input/);
  assert.match(tsx, /store\.setStageBackground\(/);
  assert.match(tsx, /store\.setStageBackground\(null\)/);
});

test('CastManager.tsx provides inline narrator voice editing calling updateNarratorVoice', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /data-cast-narrator-note/);
  assert.match(tsx, /data-cast-narrator-voice-select/);
  assert.match(tsx, /data-cast-narrator-voice-input/);
  assert.match(tsx, /data-cast-narrator-voice-save/);
  assert.match(tsx, /store\.updateNarratorVoice\(narratorVoiceInput\.trim\(\)\)/);
});

test('CastManager.tsx provides optional ASCII slug input, standing asset naming, and normal auto-default with helper hint', () => {
  const tsx = read('src/components/RightPane/CastManager.tsx');

  assert.match(tsx, /ファイル名用の英字名（任意）/);
  assert.match(tsx, /data-actor-slug/);
  assert.match(tsx, /'standing',/);
  assert.match(tsx, /if \(!hasNormalAlready && added\.length > 0 && !added\.some\(\(e\) => e\.key === 'normal'\)\)/);
  assert.match(tsx, /first\.key = 'normal';/);
  assert.match(tsx, /data-cast-normal-hint/);
  assert.match(
    tsx,
    /「normal」が基本立ち絵になります。画像名に normal がなくても、最初の1枚が自動で normal になります。/,
  );
});

test('NewWorkModal.tsx provides optional ASCII slug input, standing asset naming, and normal auto-default with helper hint', () => {
  const tsx = read('src/components/NewWorkModal.tsx');

  assert.match(tsx, /ファイル名用の英字名（任意）/);
  assert.match(tsx, /data-actor-slug/);
  assert.match(tsx, /`\$\{actorSlugPrefix\}_standing_\$\{cleanExpr\}\.\$\{ext\}`/);
  assert.match(
    tsx,
    /const hasNormal =\s*prev\.some\(\(s\) => !s\.blink && s\.expression\.trim\(\) === 'normal'\) \|\|\s*added\.some\(\(s\) => !s\.blink && s\.expression\.trim\(\) === 'normal'\);/,
  );
  assert.match(tsx, /if \(!hasNormal && first >= 0\) \{\s*added\[first\] = \{ \.\.\.added\[first\], expression: 'normal' \};\s*\}/);
  assert.match(tsx, /data-new-work-normal-hint/);
  assert.match(
    tsx,
    /「normal」が基本立ち絵になります。画像名に normal がなくても、最初の1枚が自動で normal になります。/,
  );
});

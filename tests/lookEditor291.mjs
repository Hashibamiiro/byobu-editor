import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  LOOK_VIEWS,
  LOOK_FACE_ZOOM,
  lookViewLabel,
  analyzeLookPixels,
  faceCropTransform,
} from '../src/components/LeftPane/lookEditorModel.ts';
import {THEMES,accentInk} from '../src/core/themes.ts';

const css = readFileSync(new URL('../src/components/lookEditor.css', import.meta.url), 'utf8');

/* ---------- 顔 mode model ---------- */

test('view modes are 上半身・顔・全身 with 上半身 kept as default', () => {
  assert.deepEqual(LOOK_VIEWS, ['upper', 'face', 'full']);
  assert.equal(lookViewLabel('upper'), '上半身');
  assert.equal(lookViewLabel('face'), '顔');
  assert.equal(lookViewLabel('full'), '全身');
  assert.ok(LOOK_FACE_ZOOM > 1.12, '顔 mode must zoom more than 上半身 (1.12)');
});

function blank(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4);
  const px = (x, y, r, g, b, a = 255) => {
    const i = (y * w + x) * 4;
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  };
  paint(px);
  return data;
}

test('analyzeLookPixels ignores transparent padding and centers on the opaque head band', () => {
  const w = 40, h = 50;
  const data = blank(w, h, px => {
    // Faint noise everywhere must be ignored as transparent padding.
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px(x, y, 200, 200, 200, 20);
    // Opaque content is off-center: x 12..31, y 8..47.
    for (let y = 8; y <= 47; y++) for (let x = 12; x <= 31; x++) px(x, y, 180, 130, 110, 255);
  });
  const align = analyzeLookPixels(data, w, h);
  assert.ok(align, 'opaque pixels must produce an alignment');
  assert.ok(Math.abs(align.x - 22 / w) < 0.001, `x=${align.x}`);
  assert.ok(Math.abs(align.top - 8 / h) < 0.001, `top=${align.top}`);
  assert.ok(Math.abs(align.left - 12 / w) < 0.001, `left=${align.left}`);
  assert.ok(Math.abs(align.right - 32 / w) < 0.001, `right=${align.right}`);
  assert.ok(Math.abs(align.bottom - 48 / h) < 0.001, `bottom=${align.bottom}`);

  // Alpha weighting in the head band follows the denser side instead of the image center.
  const weighted = blank(w, h, px => {
    for (let y = 6; y <= 24; y++) {
      for (let x = 6; x <= 13; x++) px(x, y, 180, 130, 110, 255);   // heavier left side
      for (let x = 14; x <= 21; x++) px(x, y, 180, 130, 110, 60);    // light right side
      for (let x = 8; x <= 19; x++) px(x, y + 18, 180, 130, 110, 255);
    }
  });
  const shifted = analyzeLookPixels(weighted, w, h);
  assert.ok(shifted.x < 21 / w - 0.01, `expected a left-weighted head centroid, got ${shifted.x}`);

  assert.equal(analyzeLookPixels(blank(w, h, () => {}), w, h), null);
  assert.equal(analyzeLookPixels(null, w, h), null);
  assert.equal(analyzeLookPixels(data, 1, 1), null);
});

function coverDims(aspect, box = 0.8) {
  return aspect <= box ? {dw: 1, dh: box / aspect} : {dw: aspect / box, dh: 1};
}
function mapPoint(crop, imageAspect, sx, sy) {
  const {dw, dh} = coverDims(imageAspect);
  return {
    x: crop.zoom * ((1 - dw) * 0.5 + sx * dw) + crop.tx / 100,
    y: crop.zoom * (sy * dh) + crop.ty / 100,
  };
}
function assertCovers(crop, imageAspect) {
  const {dw, dh} = coverDims(imageAspect);
  assert.ok(crop.tx / 100 <= 1e-6, `left gap: tx=${crop.tx}`);
  assert.ok(crop.tx / 100 + crop.zoom * dw >= 1 - 1e-6, `right gap: tx=${crop.tx}`);
  assert.ok(crop.ty / 100 <= 1e-6, `top gap: ty=${crop.ty}`);
  assert.ok(crop.ty / 100 + crop.zoom * dh >= 1 - 1e-6, `bottom gap: ty=${crop.ty}`);
}

test('face crop maps the head band to the center and the opaque top flush without gaps', () => {
  const aspect = 640 / 937;
  const base = faceCropTransform({x: 0.5, top: 0}, 640, 937);
  assert.equal(base.zoom, LOOK_FACE_ZOOM);
  assert.ok(Math.abs(base.tx - -37.5) < 0.01, `tx=${base.tx}`);
  assert.equal(base.ty, 0);
  assertCovers(base, aspect);
  const center = mapPoint(base, aspect, 0.5, 0.2);
  assert.ok(Math.abs(center.x - 0.5) < 1e-9);

  // Padded, off-center pose: content top lands on y=0 and the head centroid lands on x=0.5.
  const padded = faceCropTransform({x: 0.53, top: 0.16}, 640, 937);
  assertCovers(padded, aspect);
  const topLeft = mapPoint(padded, aspect, 0, 0.16);
  assert.ok(Math.abs(topLeft.y) < 0.01, `content top maps to ${topLeft.y}`);
  const head = mapPoint(padded, aspect, 0.53, 0.34);
  assert.ok(Math.abs(head.x - 0.5) < 0.01, `head maps to ${head.x}`);
  const contentLeft = mapPoint(padded, aspect, 0.172, 0.5);
  const contentRight = mapPoint(padded, aspect, 0.891, 0.5);
  assert.ok(contentLeft.x <= 0.001 && contentRight.x >= 0.999, `opaque content must cover the thumb: ${contentLeft.x}..${contentRight.x}`);

  // Extremes clamp to the image edge so no transparent gap opens on either side.
  const left = faceCropTransform({x: 0.02, top: 0}, 640, 937);
  assert.equal(left.tx, 0);
  assertCovers(left, aspect);
  const right = faceCropTransform({x: 0.98, top: 0}, 640, 937);
  assert.ok(Math.abs(right.tx - (100 - LOOK_FACE_ZOOM * 100)) < 0.01, `tx=${right.tx}`);
  assertCovers(right, aspect);

  // Wide images and missing analysis fall back safely.
  const wide = faceCropTransform({x: 0.2, top: 0.1}, 1600, 900);
  assertCovers(wide, 1600 / 900);
  assert.ok(Math.abs(mapPoint(wide, 1600 / 900, 0.2, 0.1).y) < 0.01);
  const fallback = faceCropTransform(null, 640, 937);
  assert.ok(Math.abs(fallback.tx - -37.5) < 0.01 && fallback.ty === 0);
});

/* ---------- CSS: contrast states, face crop, mobile dock ---------- */

function cssBlock(pattern) {
  const match = css.match(pattern);
  return match ? match[0] : '';
}

test('pressed, hover and primary look buttons keep explicit theme-safe foreground/background', () => {
  const base = cssBlock(/\.look-editor button\s*\{[^}]*\}/);
  assert.match(base, /color:\s*var\(--fuf-text\)/, 'base button color must be explicit');
  const hover = cssBlock(/\.look-editor button:hover:not\(:disabled\)\s*\{[^}]*\}/);
  assert.match(hover, /background:\s*color-mix\(in srgb,\s*var\(--fuf-accent\)\s+\d+%,\s*var\(--fuf-bg\)\)/);
  assert.match(hover, /color:\s*var\(--fuf-text\)/, 'hover must not leave a pressed button with its dark pressed color');
  const pressed = css.match(/\.look-editor button\[aria-pressed="true"\][^{]*\{[^}]*\}/g)?.join('\n') ?? '';
  assert.match(pressed, /button\[aria-pressed="true"\]:hover:not\(:disabled\)/, 'pressed hover must be handled explicitly');
  assert.match(pressed, /button\[aria-pressed="true"\]:focus-visible/, 'pressed focus-visible must be handled explicitly');
  assert.match(pressed, /background:\s*var\(--fuf-accent\)/);
  assert.match(pressed, /color:\s*var\(--fuf-on-accent\)/);
  const primary = css.match(/\.look-editor button\.primary[^{]*\{[^}]*\}/g)?.join('\n') ?? '';
  assert.match(primary, /button\.primary:hover:not\(:disabled\)/, 'primary hover must keep the accent fill');
  assert.match(primary, /button\.primary:focus-visible/, 'primary focus-visible must keep the accent fill');
  assert.match(primary, /background:\s*var\(--fuf-accent\)/);
  assert.match(primary, /color:\s*var\(--fuf-on-accent\)/);
});

function channel(hex, i) {
  return parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
}
function luminance(hex) {
  const c = [0, 1, 2].map(i => channel(hex, i) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function contrast(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function mix(a, b, weight) {
  return '#' + [0, 1, 2].map(i => {
    const value = Math.round(channel(a, i) * weight + channel(b, i) * (1 - weight));
    return value.toString(16).padStart(2, '0');
  }).join('');
}

test('every built-in theme keeps WCAG AA button contrast for normal, hover, pressed and primary states', () => {
  const hover = cssBlock(/\.look-editor button:hover:not\(:disabled\)\s*\{[^}]*\}/);
  const weight = Number((hover.match(/var\(--fuf-accent\)\s+(\d+)%/) ?? [])[1] ?? 14) / 100;
  const entries = Object.entries(THEMES);
  assert.ok(entries.length >= 10, 'theme list must be present');
  for (const [name, t] of entries) {
    const hoverBg = mix(t.accent, t.bg, weight);
    assert.ok(contrast(t.text, t.bg) >= 4.5, `${name}: text on bg ${contrast(t.text, t.bg).toFixed(2)}`);
    assert.ok(contrast(t.text, hoverBg) >= 4.5, `${name}: text on hover ${contrast(t.text, hoverBg).toFixed(2)}`);
    assert.ok(contrast(accentInk(t), t.accent) >= 4.5, `${name}: pressed text on accent ${contrast(accentInk(t), t.accent).toFixed(2)}`);
  }
});

test('顔 mode zooms the thumbnail with local crop variables and never contain-crops', () => {
  const face = cssBlock(/\.look-editor\[data-view="face"\] \.look-card \.look-thumb\s*\{[^}]*\}/);
  assert.ok(face, 'missing 顔 mode rule');
  assert.match(face, /object-fit:\s*cover/);
  assert.match(face, /transform-origin:\s*0 0/);
  assert.match(face, /transform:[^;]*translate\(var\(--look-face-tx[^;]*scale\(var\(--look-face-k/);
  const upper = cssBlock(/\.look-editor\[data-view="upper"\] \.look-card \.look-thumb\s*\{[^}]*\}/);
  assert.match(upper, /transform:\s*scale\(1\.12\)/);
  const full = cssBlock(/\.look-editor\[data-view="full"\] \.look-card \.look-thumb\s*\{[^}]*\}/);
  assert.match(full, /object-fit:\s*contain/);
});

test('mobile look sheet docks directly under the measured work header and keeps safe areas', () => {
  const mobile = cssBlock(/@media \(max-width: 699px\)\s*\{[\s\S]*$/);
  assert.match(mobile, /top:\s*calc\(var\(--byobu-main-header-h,\s*44px\)\s*\+\s*env\(safe-area-inset-top,\s*0px\)\)\s*!important/);
  assert.doesNotMatch(mobile, /top:\s*calc\(54px/, 'the fixed 54px offset leaves a gap / ignores the real header height');
  assert.match(mobile, /left:\s*calc\(6px \+ env\(safe-area-inset-left,\s*0px\)\)/);
  assert.match(mobile, /right:\s*calc\(6px \+ env\(safe-area-inset-right,\s*0px\)\)/);
});
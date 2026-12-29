import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = p => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8');
const script = read('components/LeftPane/ScriptEditor.tsx');
const scriptCss = read('components/scriptEditor.css');
const sound = read('components/RightPane/SoundEditor.tsx');
const soundCss = read('components/RightPane/soundEditor.css');
const block = (src, start, end) => {
  const from = src.indexOf(start);
  return from < 0 ? '' : src.slice(from, src.indexOf(end, from + 1));
};

test('place() clamps flush to viewport edges using safe-area insets, not an 8px gap', () => {
  for (const [name, src] of [['script', script], ['sound', sound]]) {
    const place = block(src, 'function place', 'function resetPosition');
    assert.ok(place.length > 0, name + ' place() found');
    assert.doesNotMatch(place, /[+-]\s*8(?![\d.])/, name + ' place() has no hardcoded 8px gap');
    assert.match(place, new RegExp(`minY\\s*=\\s*b\\.top\\s*\\+\\s*safeInset\\(el,\\s*'top'\\)`), name + ' clamps top to safe inset');
    assert.match(place, /minX\s*=\s*b\.left\s*\+\s*safeInset\(el,\s*'left'\)/, name + ' clamps left to safe inset');
    assert.match(place, /b\.right\s*-\s*safeInset\(el,\s*'right'\)\s*-\s*el\.offsetWidth/, name + ' clamps right to safe inset');
    assert.match(place, /b\.bottom\s*-\s*safeInset\(el,\s*'bottom'\)\s*-\s*el\.offsetHeight/, name + ' clamps bottom to safe inset');
    const helper = block(src, 'function safeInset', 'function place');
    assert.match(helper, /--float-safe-\$\{side\}/, name + ' reads --float-safe-*');
    assert.match(helper, /getComputedStyle\(el\)/, name + ' resolves insets from computed CSS');
  }
});

test('CSS resolves env(safe-area-inset-*) into --float-safe-* for both panels', () => {
  for (const [name, css] of [['script', scriptCss], ['sound', soundCss]]) {
    for (const side of ['top', 'right', 'bottom', 'left']) {
      assert.match(css, new RegExp(`--float-safe-${side}\\s*:\\s*env\\(safe-area-inset-${side},\\s*0px\\)`), `${name} --float-safe-${side}`);
    }
  }
});

test('desktop floating panels sit above the work header and stay inside safe horizontal bounds', () => {
  const scriptDesktop = scriptCss.slice(scriptCss.indexOf('@media (min-width: 700px)'));
  const scriptZ = scriptDesktop.match(/\.script-editor\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(scriptZ && Number(scriptZ[1]) > 5010, 'script panel z-index above work header (5010)');
  assert.match(scriptDesktop, /width:\s*min\(clamp\(360px,[\s\S]*?100vw - var\(--float-safe-left/, 'script desktop width respects safe left/right');
  assert.doesNotMatch(scriptCss, /max-height:\s*calc\(100dvh - 16px\)/, 'script desktop max-height uses safe areas, not fixed 16px');

  const soundDesktop = soundCss.slice(soundCss.indexOf('@media(min-width:700px)'));
  const soundZ = soundDesktop.match(/\.sound-editor\s*\{[^}]*z-index:\s*(\d+)/);
  assert.ok(soundZ && Number(soundZ[1]) > 5010, 'sound panel z-index above work header (5010)');
  assert.match(soundDesktop, /width:min\(clamp\(390px,[\s\S]*?100vw - var\(--float-safe-left/, 'sound desktop width respects safe left/right');
  assert.doesNotMatch(soundDesktop, /max-height:calc\(100dvh - 16px\)/, 'sound desktop max-height uses safe areas, not fixed 16px');
});

test('mobile script sheet stays below the work header and inside safe-area edges', () => {
  const mobile = scriptCss.slice(scriptCss.indexOf('@media (max-width: 699px)'));
  const rule = mobile.match(/\.script-editor\s*\{[^}]*\}/)?.[0] ?? '';
  assert.ok(rule.length > 0, 'mobile script rule found');
  assert.match(rule, /left:\s*calc\(6px \+ var\(--float-safe-left/, 'left respects safe area');
  assert.match(rule, /right:\s*calc\(6px \+ var\(--float-safe-right/, 'right respects safe area');
  assert.match(rule, /bottom:\s*calc\(6px \+ var\(--float-safe-bottom/, 'bottom respects safe area');
  assert.match(rule, /max-height:\s*min\(62dvh,\s*520px,\s*calc\(100dvh - var\(--byobu-main-header-h,\s*44px\) - var\(--float-safe-top/, 'max-height reserves measured work header and safe top');
  const z = rule.match(/z-index:\s*(\d+)/);
  assert.ok(z && Number(z[1]) > 5010, 'mobile script sheet layered above work header if edges meet');
});

test('mobile sound dialog docks below the measured work header and safe areas', () => {
  const mobile = soundCss.slice(soundCss.indexOf('@media(max-width:699px)'));
  const dialogRule = mobile.match(/dialog\.sound-editor\s*\{[^}]*\}/)?.[0] ?? '';
  assert.ok(dialogRule.length > 0, 'mobile sound dialog rule found');
  assert.match(dialogRule, /top:\s*calc\(var\(--byobu-main-header-h,\s*44px\) \+ var\(--float-safe-top/, 'top follows measured header + safe top');
  assert.match(dialogRule, /max-height:\s*calc\(100dvh - var\(--byobu-main-header-h,\s*44px\) - var\(--float-safe-top[\s\S]*?var\(--float-safe-bottom/, 'max-height reserves header and both safe vertical insets');
  assert.match(dialogRule, /var\(--float-safe-left/, 'width/margins respect safe left');
  assert.match(dialogRule, /var\(--float-safe-right/, 'width/margins respect safe right');
  assert.ok(Number(dialogRule.match(/z-index:\s*(\d+)/)?.[1] ?? 0) > 5010, 'mobile sound dialog above work header if edges meet');
  assert.doesNotMatch(soundCss, /inset:54px|top:82px|100dvh - 64px|100dvh - 90px/, 'no hardcoded mobile offsets that ignore header/safe-area');
});

test('sound drag releases capture safely and handles pointer cancel/up', () => {
  const handlers = sound.slice(sound.indexOf('className="sound-handle"'));
  assert.match(handlers, /try\s*\{\s*e\.currentTarget\.setPointerCapture\(e\.pointerId\)\s*\}\s*catch/, 'pointer capture guarded for synthetic pointers');
  assert.match(handlers, /onPointerUp=\{/, 'pointer up clears drag');
  assert.match(handlers, /onPointerCancel=\{/, 'pointer cancel clears drag');
});

test('both panels re-center when returning from the mobile dock to desktop', () => {
  for (const [name, src] of [['script', script], ['sound', sound]]) {
    assert.match(src, /const wasMobile\s*=\s*useRef\(innerWidth\s*<\s*700\)/, name + ' tracks mobile dock state');
    assert.match(src, /fromMobile/, name + ' handles desktop re-entry');
  }
});

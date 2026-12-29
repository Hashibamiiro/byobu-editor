// The small movements of a face: a blink, eyes that are never quite still, and what a breath does to the mouth and the chest.
// Synthetic data only.
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { setLanguage } from '/src/i18n/runtime.ts';
import { LiveSprite, held, HEADROOM } from '/src/core/liveSprite.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 12000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(30);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const q = (sel) => document.querySelector(sel);
const qa = (sel) => [...document.querySelectorAll(sel)];
const json = (v) => JSON.stringify(v);
const store = () => useViewerStore.getState();
const frames = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); };

const W = 400, H = 1200, SKIN = '#f0c8a8', EYES = [[150, 170, 30, 16], [250, 170, 30, 16]];
const canvas = (paint) => { const c = document.createElement('canvas'); c.width = W; c.height = H; paint(c.getContext('2d')); return new Promise((r) => c.toBlob(r, 'image/png')); };
const oval = (g, color, x, y, rx, ry) => { g.fillStyle = color; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
/** `mouth`: how high it is drawn; `eyes`: how many of them are to be seen. */
const person = (mouth, eyes = 2) => canvas((g) => {
  g.fillStyle = '#406080'; g.fillRect(80, 300, 240, 900); g.fillStyle = '#204060'; for (let y = 320; y < 1200; y += 40) g.fillRect(80, y, 240, 8);
  oval(g, SKIN, 200, 180, 130, 140);
  EYES.slice(0, eyes).forEach(([x, y, rx, ry]) => { oval(g, '#ffffff', x, y, rx, ry); oval(g, '#102040', x, y, 12, 14); });
  oval(g, '#802020', 200, 260, 30, mouth);
});
const lids = (eyes, color, high, more) => canvas((g) => { if (more) { g.fillStyle = '#e01050'; g.fillRect(180, 60, 40, 30); } EYES.slice(0, eyes).forEach(([x, y]) => { g.fillStyle = SKIN; g.fillRect(x - 40, y - 24, 80, 48); g.fillStyle = color; g.fillRect(x - 28, y - high / 2, 56, high); }); });
const lip = (rx, ry, color = '#802020') => canvas((g) => { g.fillStyle = SKIN; g.fillRect(150, 230, 100, 60); oval(g, color, 200, 260, rx, ry); });

const PICTURES = { shut: ['shut', 4, 2], wide: ['wide', 22, 2], one: ['one', 4, 1], bare: ['bare', 4, 2], odd: ['odd', 22, 2] };
async function seed(motion) {
  if (store().activeCartridge) store().closeCartridge(); useViewerStore.setState({ cartridges: [] });
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  const files = {};
  for (const [name, mouth, eyes] of Object.values(PICTURES)) {
    files[`aki_${name}.png`] = await person(mouth, eyes);
    if (name === 'bare') continue;
    // One whose half closed eyes cover a place more than the closed ones, and of whose mouths one cannot be measured.
    files[`aki_${name}_blink1.png`] = await lids(eyes, '#a06000', 16, name === 'odd'); files[`aki_${name}_blink2.png`] = await lids(eyes, '#006000', 6);
    files[`aki_${name}_lip1.png`] = await lip(30, 12); files[`aki_${name}_lip2.png`] = await lip(32, 24, name === 'odd' ? '#e8c0a0' : undefined);
  }
  const assets = Object.entries(files).map(([name, blob]) => ({ cartridgeId: 'fm', name, mime: 'image/png', blob }));
  await db.assets.bulkPut(assets);
  const a = { name: 'アキ', slot: 1, voice: 'a', expressions: Object.fromEntries(Object.keys(PICTURES).map((k) => [k === 'shut' ? 'normal' : k, `aki_${k}.png`])), faces: Object.keys(files).filter((n) => /_(blink|lip)\d/.test(n)), ...(motion ? { motion } : {}) };
  const lines = ['normal', 'wide', 'one', 'bare', 'odd'].map((expression, n) => ({ lineId: 'l' + n, speaker: 'a', expression, text: `${n}行目の台詞` }));
  await db.cartridges.put({ id: 'fm', name: '顔の動き', fileName: 'fm.charx', importedAt: 1, assetCount: assets.length, card: { spec: 'chara_card_v3', data: { name: '顔の動き', extensions: { byobu: { cast: { narrator: { name: '語り', slot: 0, voice: 'n' }, a }, initialCast: ['a'], lines } } } } });
  await store().bootstrap(); await store().selectCartridge('fm');
  await waitFor(() => store().activeCartridge?.id === 'fm' && !store().loading && q('.theatre'), 'work');
}

let sprite = null, over = {};
const draw = LiveSprite.prototype.draw;
LiveSprite.prototype.draw = function (plan) { if (this.key !== 'fm:a') return draw.call(this, plan); sprite = this; const own = this.motion; this.motion = { ...own, ...over }; try { return draw.call(this, plan); } finally { this.motion = own; } };
const show = async (n, name) => { sprite = null; useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index: n } }); await waitFor(() => sprite?.ready === `aki_${name}.png` && (name === 'bare' || (sprite.closed && sprite.lips[1])), name); await frames(4); };
const copy = () => { const cv = sprite.canvas, k = document.createElement('canvas'); k.width = cv.width; k.height = cv.height; const g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(cv, 0, 0); return g.getImageData(0, 0, k.width, k.height); };
/** How many dots differ within these ovals (in shares of the picture), and how many outside of them. */
const compare = (a, z, ovals) => {
  let inside = 0, outside = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    // As it is seen: the colour of a dot that is almost clear comes back rounded, a little differently each time.
    const seen = (im, c) => (c === 3 ? im.data[i + 3] : (im.data[i + c] * im.data[i + 3]) / 255);
    if ([0, 1, 2, 3].every((c) => Math.abs(seen(a, c) - seen(z, c)) < 3)) continue;
    const u = ((i / 4) % a.width + 0.5) / a.width, v = ((Math.floor(i / 4 / a.width) + 0.5) / a.height) * (1 + HEADROOM) - HEADROOM;
    if (ovals.some((o) => o && ((u - o.x) / o.rx) ** 2 + ((v - o.y) / o.ry) ** 2 <= 1.05)) inside++; else outside++;
  }
  return [inside, outside];
};
const still = () => Object.assign(held, { breath: 0, blink: 0, pose: {}, time: 0, mouth: null, eyeShift: null });
const free = () => Object.assign(held, { breath: null, blink: null, pose: null, time: null, mouth: null, eyeShift: null });
const at = (im, x, y) => { const i = 4 * (Math.floor(((y / H + HEADROOM) / (1 + HEADROOM)) * im.height) * im.width + Math.floor((x / W) * im.width)); return [...im.data.slice(i, i + 3)]; };

async function scenario(checks, failed) {
  const ok = (name, value, detail = '') => { console.log(`step: ${value ? 'ok' : 'NG'} ${name}`); if (value) checks.push(name); else failed.push(name + (detail ? ` — ${detail}` : '')); };
  const part = async (name, run) => { try { await run(); } catch (e) { failed.push(`${name}: ${e?.message ?? e}`); console.log(`step: NG ${name}`); } finally { over = {}; } };
  setLanguage('ja', { persist: false });
  const theirs = (n) => EYES.slice(0, n).map(([x, y, rx, ry]) => ({ x: x / W, y: y / H, rx: (rx + 6) / W, ry: ((ry + 6) / H) * 1.15 }));

  await part('eyes', async () => {
    still(); await seed(); await show(0, 'shut');
    const was = copy(); held.eyeShift = [2, 1]; await frames(4); const both = compare(was, copy(), theirs(2));
    ok('both eyes move, and nothing beside them', both[0] > 100 && both[1] === 0, json(both));
    held.eyeShift = null; await show(2, 'one'); const lone = copy(); held.eyeShift = [2, 1]; await frames(4); const one = compare(lone, copy(), theirs(1));
    ok('with one eye to be seen, that one moves', one[0] > 50 && one[1] === 0, json(one));
    held.eyeShift = null; await show(3, 'bare'); const bare = copy(); held.eyeShift = [2, 1]; await frames(4);
    ok('without a picture of them shut they stay as they are', json(compare(bare, copy(), [])) === '[0,0]');
  });
  await part('eyes by themselves', async () => {
    const moved = async (motion) => { free(); await seed(motion); await show(0, 'shut'); Object.assign(held, { pose: {}, blink: 0 }); await frames(3); const a = copy(); let most = 0; for (let i = 0; i < 12; i++) { await sleep(180); most = Math.max(most, compare(a, copy(), theirs(2))[0]); } return most; };
    const calm = { breath: false, head: 0, sway: 0, lean: 0, chest: 0, hip: 0, look: 'off' };
    ok('left alone, the eyes stir', (await moved({ ...calm, eye: 2.5 })) > 20);
    ok('set to nothing, they do not', (await moved({ ...calm, eye: 0 })) === 0);
    ok('nor where an older version has stopped everything', (await moved({ ...calm, blink: false, mouth: 0 })) === 0);
  });
  await part('blink', async () => {
    still(); await seed(); await show(0, 'shut');
    held.blink = 0.55; await frames(4); const im = copy(), [r, g, b] = at(im, 150, 170);
    // The dark middle of the open eye would make it bluer and darker than the two pictures of the lids.
    ok('halfway nothing of the open eye shows through', Math.abs(r - 135) < 10 && Math.abs(g - 96) < 10 && b < 10, json([r, g, b]));
    held.blink = 1; await frames(4); const shut = at(copy(), 150, 170); ok('and at the end they are shut', shut[0] < 10 && Math.abs(shut[1] - 96) < 10, json(shut));
    held.blink = null; await show(4, 'odd'); const seen = []; for (const v of [0.6, 0.849, 0.851]) { held.blink = v; await frames(4); seen.push(at(copy(), 200, 75)); }
    ok('what only the half closed eyes cover fades, and does not vanish at once', seen[0][0] - seen[0][1] > 60 && seen[1].every((c, i) => Math.abs(c - seen[2][i]) < 6), json(seen)); held.blink = 0;
  });
  await part('mouth', async () => {
    still(); await seed(); await show(0, 'shut');
    const opened = async () => { await sleep(1200); return sprite.mouth[0]; };
    const rest = await opened(); held.breath = 1; const full = await opened();
    ok('with a breath the mouth opens a little', rest === 0 && Math.abs(full - 0.14) < 0.004, json([rest, full]));
    over = { mouth: 0 }; ok('not when the mouth is not to move', (await opened()) === 0); over = {};
    held.breath = 3; ok('and with the deepest no further than a third', Math.abs((await opened()) - 0.35) < 0.004);
    held.breath = 1; held.mouth = 2; await sleep(500); ok('a mouth that speaks is not touched', json(sprite.mouth) === '[0,1,0]', json(sprite.mouth)); held.mouth = null;
    await show(1, 'wide'); ok('one that is drawn wide open does not get smaller', (await opened()) === 0, String(sprite.mouth[0]));
    held.breath = 0; await show(4, 'odd'); await opened(); const drawnSo = sprite.lips.map((l) => !!l?.rim); held.breath = 1; ok('nor does one that cannot be measured change', (await opened()) === 0 && !drawnSo.some(Boolean), json([sprite.mouth, drawnSo]));
    held.breath = 0; await show(0, 'shut'); sprite.wide = 0.1; await opened(); ok('how loud the last word was is forgotten once it is shut', Math.abs(sprite.wide - 0.7) < 0.01, String(sprite.wide));
  });
  await part('chest', async () => {
    still(); await seed({ chestPart: { x: 0.5, y: 0.45, rx: 0.2, ry: 0.08 } }); await show(0, 'shut'); held.breath = 1;
    // A breath begins shallow where a figure has only just come.
    const calmly = async () => { for (let was = copy(), n = 0; ; n++) { await sleep(300); const now = copy(); if (!compare(was, now, []).some(Boolean) || n > 20) return now; was = now; } };
    over = { chest: 0, mouth: 0 }; await sleep(1500); const flat = await calmly(); over = { chest: 1, mouth: 0 }; await sleep(300);
    const grown = compare(flat, await calmly(), [{ x: 0.5, y: 0.45, rx: 0.2, ry: 0.08 }]);
    ok('with a breath the chest grows, and nothing beside it', grown[0] > 100 && grown[1] === 0, json(grown));
  });
  await part('setting', async () => {
    free(); await seed({ breath: false, blink: false, head: 0, sway: 0, lean: 0, chest: 0, hip: 0, mouth: 0, look: 'off' });
    const button = await waitFor(() => qa('button').find((b) => /人物管理/.test(b.textContent + b.title + (b.getAttribute('aria-label') ?? '')) && !b.disabled), 'manager button'); button.click();
    await waitFor(() => q('[data-cast-manager]'), 'manager'); await sleep(150); qa('[data-cast-manager] button').find((b) => /編集/.test(b.textContent)).click();
    (await waitFor(() => q('[data-cast-motion-section]'), 'movement')).open = true; await sleep(250);
    const knob = () => q('[data-motion-fields] [data-motion="eye"]'); ok('there is a slider for the eyes', knob()?.type === 'range' && knob().closest('label').textContent.includes('目を微小に動かす'), knob()?.outerHTML);
    for (const [lang, said] of [['en', 'Tiny eye movements'], ['zh-CN', '眼球的细微移动'], ['zh-TW', '眼球的細微移動'], ['ko', '눈의 미세한 움직임']]) { setLanguage(lang, { persist: false }); await sleep(200); ok(`named in ${lang}`, knob()?.closest('label').textContent.includes(said), knob()?.closest('label').textContent); }
    setLanguage('ja', { persist: false });
    const slide = (v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(knob(), v); knob().dispatchEvent(new Event('input', { bubbles: true })); };
    const press = (name) => q(`[data-motion-fields] [data-motion="${name}"]`), other = (v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(press('breath'), v); press('breath').dispatchEvent(new Event('input', { bubbles: true })); };
    ok('stopped by an older version, the eyes stand at nothing', knob().value === '0', knob().value); other('0.5'); await sleep(100); ok('to set the breath going does not set the eyes going', press('breath').value === '0.5' && knob().value === '0', knob().value); press('usual').click(); await sleep(100); ok('and all can be as usual again', knob().value === '1', knob().value);
    slide('0.5'); await sleep(100); q('[data-cast-save]').click();
    ok('and what it is set to is kept', await waitFor(async () => (await db.cartridges.get('fm')).card.data.extensions.byobu.cast.a.motion?.eye === 0.5, 'saved', 5000).then(() => true, () => false), json((await db.cartridges.get('fm')).card.data.extensions.byobu.cast.a.motion));
  });
}

/** A stuck step is reported with what came before it, instead of hanging the runner. */
export async function run() {
  const checks = [], failed = [];
  try { await Promise.race([scenario(checks, failed), sleep(200000).then(() => failed.push(`TIMEOUT after "${checks.at(-1)}"`))]); } finally { free(); LiveSprite.prototype.draw = draw; }
  if (window.__castArchiveFetchCalls.length) failed.push('external request ' + json(window.__castArchiveFetchCalls));
  return { checks, failed };
}

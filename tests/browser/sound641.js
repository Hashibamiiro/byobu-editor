// Isolated checks: file-picker cancel, looped audition, seam level, shelf titles.
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { setSoundLine } from '/src/store/soundNav.ts';
import { setLanguage } from '/src/i18n/runtime.ts';
import { SoundPlayback } from '/src/core/soundPlayback.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { try { const v = await fn(); if (v) return v; } catch {} await sleep(30); }
  throw Error('timeout: ' + label);
}
const q = (s) => document.querySelector(s), qa = (s) => [...document.querySelectorAll(s)];
const st = () => useViewerStore.getState();
const shoot = async (n) => { window.__shot = n; await waitFor(() => !window.__shot, 'shot ' + n); };
const RATE = 16000;
function wav(seconds, fn) {
  const n = RATE * seconds, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => { for (let i = 0; i < t.length; i += 1) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) v.setInt16(44 + i * 2, fn(i / n) * 32767, true);
  return new Blob([b], { type: 'audio/wav' });
}
// Noise that swells: quiet at the start, loud at the end, so a plain loop drops 20 dB at each turn.
const swell = () => wav(4, (p) => (Math.random() * 2 - 1) * 0.5 * 10 ** (-1 + p));
const track = (extra) => ({ id: 'amb', kind: 'ambient', asset: 'wind.wav', start: 1, end: 2, volume: 100, loop: true, enabled: true, ...extra });

async function seed() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  const line = (n) => ({ lineId: 'l' + n, speaker: 'a', text: n + '行目', audioParts: ['voice.wav'] });
  await db.assets.bulkPut([
    { cartridgeId: 'sw', name: 'wind.wav', mime: 'audio/wav', blob: swell() },
    { cartridgeId: 'sw', name: 'voice.wav', mime: 'audio/wav', blob: wav(1, () => 0) }]);
  await db.cartridges.put({ id: 'sw', name: '音響テスト', fileName: 'sw.charx', importedAt: 1, assetCount: 2, card: { spec: 'chara_card_v3', data: { name: '音響テスト', extensions: { byobu: {
    cast: { a: { name: 'A', slot: 0, voice: 'v' } }, initialCast: [], lines: [line(1), line(2)], sounds: [track()] } } } } });
  await st().bootstrap(); await st().selectCartridge('sw');
  await waitFor(() => st().activeCartridge?.id === 'sw' && !st().loading, 'open');
}
/** Render the real mixer offline and return the level (dB) of each 100 ms. */
async function levels(extra) {
  const ctx = new OfflineAudioContext(1, 48000 * 12, 48000);
  const mix = new SoundPlayback();
  const row = await db.assets.get(['sw', 'wind.wav']);
  const t = track(extra);
  await mix.prepare([t], 1, async () => ctx.decodeAudioData(await row.blob.arrayBuffer()));
  mix.start(ctx, 0, false);
  const d = (await ctx.startRendering()).getChannelData(0), out = [];
  for (let i = 0; i + 4800 <= d.length; i += 4800) { let s = 0; for (let j = i; j < i + 4800; j += 1) s += d[j] * d[j]; out.push(10 * Math.log10(s / 4800 + 1e-10)); }
  return out;
}
const biggestStep = (l) => Math.max(...l.slice(1).map((v, i) => Math.abs(v - l[i])));

export async function run() {
  const checks = [], failed = [];
  const ok = (n, v, d = '') => (v ? checks.push(n) : failed.push(n + (d ? ' — ' + d : '')));
  const realConfirm = window.confirm; let confirms = 0;
  window.confirm = () => { confirms += 1; return true; };
  const contexts = [], Real = window.AudioContext;
  window.AudioContext = class extends Real { constructor(...a) { super(...a); contexts.push(this); } };
  try {
    setLanguage('ja', { persist: false });
    await st().bootstrap();
    /* shelf titles */
    const drawings = new Set();
    for (const [lang, text] of [['ja', '屏風エディタ'], ['en', 'Byobu Editor'], ['zh-CN', ''], ['zh-TW', ''], ['ko', '']]) {
      setLanguage(lang, { persist: false });
      const logo = await waitFor(() => q(`[data-shelf-logo="${lang}"] svg`), 'logo ' + lang);
      await sleep(150);
      const box = logo.getBoundingClientRect(), title = q('.byobu-shelf-title').textContent;
      drawings.add(logo.outerHTML);
      ok(`title drawing for ${lang}`, box.width > 200 && box.height >= 60 && title.length > 4 && title.includes(text), JSON.stringify([box.width, box.height, title]));
      await shoot('title-' + lang);
    }
    ok('five different drawings', drawings.size === 5);
    setLanguage('en', { persist: false }); await sleep(100);
    await shoot('390-title-en');
    ok('the widest title fits 390px', window.__logo.right <= 390 && window.__logo.left >= 0, JSON.stringify(window.__logo));
    setLanguage('ja', { persist: false });
    const smoothBox = () => [...document.querySelectorAll('dialog.sound-editor fieldset')].find((f) => f.querySelector('select').value === 'wind.wav')?.querySelector('[data-smooth-loop]');
    const ink = () => getComputedStyle(q('.byobu-shelf-logo path[fill="#5a4a36"]')).fill;
    if (q('[data-paper-switch]').dataset.paperSwitch === 'dark') { q('[data-paper-switch]').click(); await sleep(200); }
    ok('light paper keeps the drawn ink', ink() === 'rgb(90, 74, 54)', ink());
    await shoot('title-light');
    q('[data-paper-switch]').click(); await sleep(200);
    ok('dark paper lifts the lettering', ink() === 'rgb(217, 200, 170)', ink());
    await shoot('title-dark');

    /* file picker cancel */
    await seed();
    setSoundLine(0);
    const dialog = await waitFor(() => q('dialog.sound-editor'), 'sound editor');
    await waitFor(() => smoothBox() && !q('dialog.sound-editor fieldset').disabled, 'rows ready');
    const input = dialog.querySelector('input[type=file]');
    input.dispatchEvent(new Event('cancel', { bubbles: true })); await sleep(120);
    ok('cancelling the picker keeps an unchanged panel open', !!q('dialog.sound-editor') && confirms === 0, String(confirms));
    const box = smoothBox();
    ok('music is not smoothed by default', !q('[data-smooth-loop]').checked);
    ok('ambience is smoothed by default', box.checked);
    box.click(); await sleep(60);
    dialog.querySelector('input[type=file]').dispatchEvent(new Event('cancel', { bubbles: true })); await sleep(120);
    ok('cancelling the picker with unsaved edits asks nothing and keeps them', !!q('dialog.sound-editor') && confirms === 0 && !smoothBox().checked, String(confirms));

    /* looped audition */
    const audition = () => [...dialog.querySelectorAll('fieldset button')].find((b) => /素材試聴|停止/.test(b.textContent) && b.closest('fieldset').querySelector('select').value === 'wind.wav');
    smoothBox().click(); await sleep(60);
    ok('returning to the default leaves nothing to save', dialog.querySelector('footer .primary').disabled);
    const before = contexts.length;
    audition().click();
    const ctx = await waitFor(() => contexts.length > before && contexts.at(-1).state === 'running' && contexts.at(-1), 'audition running');
    ok('the audition toggles to stop', audition().textContent === '停止');
    await shoot('sound-editor');
    audition().click(); await waitFor(() => ctx.state === 'closed', 'audition closed');
    ok('stopping releases the audio context', audition().textContent === '素材試聴');
    audition().click();
    const second = await waitFor(() => contexts.at(-1) !== ctx && contexts.at(-1).state === 'running' && contexts.at(-1), 'second audition');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await waitFor(() => !q('dialog.sound-editor'), 'closed by its own cancel');
    await waitFor(() => second.state === 'closed', 'released on close');
    ok("the dialog's own cancel still closes it and stops the sound", confirms <= 1, String(confirms));

    // A range past the end of the file is silent on the stage, so the audition must not play the whole file.
    const work = await db.cartridges.get('sw'); work.card.data.extensions.byobu.sounds = [track({ trimStartMs: 5000, trimEndMs: 6000 })];
    await db.cartridges.put(work); await st().selectCartridge('sw'); await sleep(200);
    const starts = [], realStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...a) { starts.push(a); return realStart.apply(this, a); };
    setSoundLine(0); await waitFor(() => smoothBox() && !q('dialog.sound-editor fieldset').disabled, 'rows again');
    [...smoothBox().closest('fieldset').querySelectorAll('button')].find((b) => b.textContent === '素材試聴').click();
    await waitFor(() => q('dialog.sound-editor footer [role=alert]'), 'range message');
    AudioBufferSourceNode.prototype.start = realStart;
    ok('an empty range is reported instead of looping the whole file', starts.length === 0, JSON.stringify(starts));
    setSoundLine(null); await sleep(80);

    /* what is heard */
    const plain = biggestStep(await levels({ smoothLoop: false })), smooth = biggestStep(await levels({}));
    ok('the level drop at the seam is gone', plain > 15 && smooth < 6, JSON.stringify({ plain, smooth }));
    checks.push(`seam step plain ${plain.toFixed(1)} dB, smoothed ${smooth.toFixed(1)} dB`);
    ok('no external request', window.__castArchiveFetchCalls.length === 0);
  } catch (e) { failed.push('ABORT ' + (e?.stack ?? e)); }
  finally { window.confirm = realConfirm; window.AudioContext = Real; setSoundLine(null); }
  return { checks, failed };
}

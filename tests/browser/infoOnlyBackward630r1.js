// Synthetic browser verification for info-only backward playback (infoOnlyBackward630r1).
// No fixture files, no TTS/LLM/network: works and a synthetic WAV asset are seeded in IndexedDB.
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {ttsClient} from '/src/core/ttsClient.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, label, timeout = 8000) => {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(40);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
};

function makeWav(ms = 1200, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) {
    v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  }
  return new Uint8Array(buf);
}

const WAV = makeWav();

async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    ready: true, overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], cartridges: [],
    error: null, notice: null, stagePosition: undefined, castTurn: undefined, nativeStage: null,
    localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1, leftViewMode: 'story',
  });
  await sleep(80);
}

function makeWork(id, lines) {
  return {
    id,
    name: '合成検証作品',
    fileName: 'synthetic.charx',
    importedAt: 1,
    assetCount: 1,
    card: {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: '合成検証作品',
        description: '',
        extensions: {
          byobu: {
            cast: {
              narrator: {name: '地の文', slot: 0, voice: ''},
              a: {name: '検証話者', slot: 1, voice: 'v1'},
            },
            initialCast: ['a'],
            lines,
          },
        },
      },
    },
  };
}

async function seedWork(id, lines) {
  await db.transaction('rw', db.tables, async () => {
    await db.cartridges.add(makeWork(id, lines));
    await db.assets.add({
      cartridgeId: id, name: 'voice.wav', mime: 'audio/wav',
      blob: new Blob([WAV.slice()], {type: 'audio/wav'}),
    });
  });
}

async function selectWork(id) {
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await waitFor(() => !ttsClient.loadingAudio, 'audio ready');
  await waitFor(() => document.querySelector('[data-line="0"] .audio-line'), 'story rows rendered');
  await sleep(80);
}

const row = i => document.querySelector(`[data-line="${i}"]`);
const body = i => row(i)?.querySelector('.audio-line');
const prevButton = () => document.querySelector('.audio-dock [data-prev-line]');
const pressKey = key => document.body.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));

async function clickBody(i) {
  const el = body(i);
  if (!el) throw Error(`missing line body ${i}`);
  el.click();
  await waitFor(() => useViewerStore.getState().stagePosition?.index === i, `select line ${i}`);
  await sleep(80);
}

export async function run() {
  const checks = [];
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => {
    if (cond) checks.push(name);
    else failed.push(detail ? `${name}: ${detail}` : name);
  };
  const starts = [];
  const errors = [];
  const removeCallbacks = ttsClient.setCallbacks({
    onLineStart: index => starts.push(index),
    onError: message => errors.push(message),
  });
  try {
    // ---------- A: audio, info, audio, audio (full dock, J then prev button) ----------
    {
      await resetApp();
      const id = 'work-backward-a';
      await seedWork(id, [
        {lineId: 'l0', speaker: 'a', text: 'いち 音声', audioParts: ['voice.wav']},
        {lineId: 'l1', speaker: 'a', text: '情報行です', infoOnly: true},
        {lineId: 'l2', speaker: 'a', text: 'さん 音声', audioParts: ['voice.wav']},
        {lineId: 'l3', speaker: 'a', text: 'よん 音声', audioParts: ['voice.wav']},
      ]);
      await selectWork(id);
      await clickBody(2);
      starts.length = 0; errors.length = 0;

      pressKey('j');
      await waitFor(() => useViewerStore.getState().castTurn?.index === 0, 'J plays previous voiced line 1');
      await sleep(120);
      ok('A: J from line 3 across info line starts line 1', starts.includes(0) && !starts.includes(2), `starts=${JSON.stringify(starts)}`);
      ok('A: J selects line 1 as current', useViewerStore.getState().castTurn?.index === 0 && useViewerStore.getState().stagePosition?.index === 0, `turn=${useViewerStore.getState().castTurn?.index} pos=${useViewerStore.getState().stagePosition?.index}`);
      ok('A: prev button is disabled at line 1', prevButton()?.disabled === true, `disabled=${prevButton()?.disabled}`);

      pressKey('j');
      await sleep(80);
      prevButton()?.click();
      await sleep(120);
      ok('A: repeated J and prev button do not replay line 3 or line 1', JSON.stringify(starts) === '[0]', `starts=${JSON.stringify(starts)}`);

      // Replay (r) still plays only the current voiced line; info-only replay emits no audio.
      useViewerStore.getState().clearScene();
      await sleep(60);
      await clickBody(2);
      starts.length = 0;
      pressKey('r');
      await waitFor(() => useViewerStore.getState().castTurn?.index === 2, 'r replays current voiced line 3');
      await sleep(100);
      ok('A: r replays the current voiced line only', JSON.stringify(starts) === '[2]', `starts=${JSON.stringify(starts)}`);
      ok('A: info-only line remains unvoiced in jobs/origins', row(1)?.getAttribute('data-info-only') === 'true' && row(0)?.getAttribute('data-info-only') === null, `info=${row(1)?.getAttribute('data-info-only')}`);

      useViewerStore.getState().clearScene();
      await sleep(60);
      await clickBody(1);
      starts.length = 0;
      pressKey('r');
      await sleep(120);
      ok('A: r on an info-only line starts no audio', starts.length === 0, `starts=${JSON.stringify(starts)}`);
      ok('A: no playback errors during backward/replay checks', errors.length === 0, JSON.stringify(errors));
      await useViewerStore.getState().clearScene();
    }

    // ---------- B: leading info-only lines fall back to selecting previous info line ----------
    {
      await resetApp();
      const id = 'work-backward-b';
      await seedWork(id, [
        {lineId: 'l0', speaker: 'a', text: '先頭 情報0', infoOnly: true},
        {lineId: 'l1', speaker: 'a', text: '先頭 情報1', infoOnly: true},
        {lineId: 'l2', speaker: 'a', text: 'さん 音声', audioParts: ['voice.wav']},
        {lineId: 'l3', speaker: 'a', text: 'よん 音声', audioParts: ['voice.wav']},
      ]);
      await selectWork(id);
      await clickBody(2);
      starts.length = 0; errors.length = 0;

      pressKey('j');
      await sleep(120);
      ok('B: J before leading info lines selects info line 2 without replaying current line', useViewerStore.getState().stagePosition?.index === 1 && useViewerStore.getState().castTurn === undefined && starts.length === 0, `pos=${useViewerStore.getState().stagePosition?.index} turn=${useViewerStore.getState().castTurn?.index} starts=${JSON.stringify(starts)}`);
      ok('B: selected info line is marked current', row(1)?.getAttribute('data-current') === 'true' && row(1)?.getAttribute('data-info-only') === 'true');

      pressKey('j');
      await sleep(120);
      ok('B: next J selects the earlier info line without audio', useViewerStore.getState().stagePosition?.index === 0 && starts.length === 0, `pos=${useViewerStore.getState().stagePosition?.index} starts=${JSON.stringify(starts)}`);
      ok('B: prev button is disabled at the first line', prevButton()?.disabled === true, `disabled=${prevButton()?.disabled}`);

      pressKey('j');
      await sleep(80);
      ok('B: J at first line stays on first line', useViewerStore.getState().stagePosition?.index === 0 && starts.length === 0, `pos=${useViewerStore.getState().stagePosition?.index} starts=${JSON.stringify(starts)}`);
    }

    // ---------- C: consecutive info-only lines, folded minimal dock, expanded button ----------
    {
      await resetApp();
      const id = 'work-backward-c';
      await seedWork(id, [
        {lineId: 'l0', speaker: 'a', text: 'いち 音声', audioParts: ['voice.wav']},
        {lineId: 'l1', speaker: 'a', text: '情報1', infoOnly: true},
        {lineId: 'l2', speaker: 'a', text: '情報2', infoOnly: true},
        {lineId: 'l3', speaker: 'a', text: 'よん 音声', audioParts: ['voice.wav']},
      ]);
      await selectWork(id);
      await clickBody(3);
      starts.length = 0; errors.length = 0;

      const collapse = document.querySelector('[aria-label="ミニマル表示に折りたたむ"]');
      collapse?.click();
      await waitFor(() => document.querySelector('.audio-dock--minimal'), 'minimal dock');
      const minimalPrev = prevButton();
      ok('C: folded minimal dock exposes prev button', !!minimalPrev && minimalPrev.disabled === false);

      pressKey('j');
      pressKey('j');
      await waitFor(() => useViewerStore.getState().castTurn?.index === 0, 'J in minimal dock plays line 1');
      await sleep(120);
      ok('C: rapid J presses from line 4 across consecutive info lines play line 1 once', JSON.stringify(starts) === '[0]' && useViewerStore.getState().castTurn?.index === 0, `starts=${JSON.stringify(starts)} turn=${useViewerStore.getState().castTurn?.index}`);

      useViewerStore.getState().clearScene();
      await sleep(60);
      const expand = document.querySelector('[aria-label="音声コントロールを展開"]');
      expand?.click();
      await waitFor(() => !document.querySelector('.audio-dock--minimal'), 'expanded dock');
      ok('C: expanded dock exposes prev button', !!prevButton());
      await clickBody(3);
      ok('C: prev button enabled at line 4 after selection', prevButton()?.disabled === false);
      starts.length = 0;
      prevButton().click();
      await waitFor(() => useViewerStore.getState().castTurn?.index === 0, 'prev button plays line 1');
      await sleep(120);
      ok('C: full dock prev button across consecutive info lines plays line 1', JSON.stringify(starts) === '[0]', `starts=${JSON.stringify(starts)}`);
      ok('C: no playback errors in folded/expanded checks', errors.length === 0, JSON.stringify(errors));
      await useViewerStore.getState().clearScene();
    }

    // Generation button breakdown for info-only works (synthetic 4-line work A style).
    {
      await resetApp();
      const id = 'work-breakdown';
      await seedWork(id, [
        {lineId: 'l0', speaker: 'a', text: 'いち 音声', audioParts: ['voice.wav']},
        {lineId: 'l1', speaker: 'a', text: '情報行です', infoOnly: true},
        {lineId: 'l2', speaker: 'a', text: 'さん 音声', audioParts: ['voice.wav']},
        {lineId: 'l3', speaker: 'a', text: 'よん 音声', audioParts: ['voice.wav']},
      ]);
      await selectWork(id);
      const prepare = document.querySelector('[data-prepare]');
      ok('breakdown: prepare button shows voice and info-only counts', !!prepare
        && (prepare.textContent ?? '').includes('音声3行・情報1行')
        && (prepare.textContent ?? '').includes('3/3'), prepare?.textContent ?? '');
    }
    notes.push('isolated synthetic IndexedDB work + synthetic WAV; no external network/TTS/LLM');
  } finally {
    try { removeCallbacks(); } catch { /* ignore */ }
    try { await useViewerStore.getState().clearScene(); } catch { /* ignore */ }
  }
  return {checks, failed, notes};
}

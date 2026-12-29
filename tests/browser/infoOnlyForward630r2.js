// Synthetic browser verification for forward text-only navigation (infoOnlyForward630r2).
// No fixture files, no TTS/LLM/network: works and a synthetic WAV asset are seeded in IndexedDB.
// Covers K and the next button in both the full and folded minimal docks.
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
    ready: true, overlayMode: '', openMenu: '', mobDrawer: false, activeCartridge: null, activeSession: null,
    sessions: [], cartridges: [], error: null, notice: null, stagePosition: undefined, castTurn: undefined,
    nativeStage: null, localVarOverrides: {}, loading: false, chatMode: false, chatGenerating: false,
    chatStreamingText: '', chatStageSnapshot: null, fmIndex: -1, leftViewMode: 'story',
  });
  await sleep(80);
}

function makeWork(id, lines, castOverrides = {}) {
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
              ...castOverrides,
            },
            initialCast: ['a'],
            lines,
          },
        },
      },
    },
  };
}

async function seedWork(id, lines, castOverrides) {
  await db.transaction('rw', db.tables, async () => {
    await db.cartridges.add(makeWork(id, lines, castOverrides));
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
const nextButton = () => document.querySelector('.audio-dock [data-next-line]');
const pressKey = key => document.body.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}));
const pressKeyOn = (target, key, extra = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...extra}));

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
    // ---------- A: text-only 7-line work with narrator voice unset (K + next in both docks) ----------
    {
      await resetApp();
      const id = 'work-forward-text';
      const lines = Array.from({length: 7}, (_, i) => ({
        lineId: 't' + i, speaker: 'narrator', text: `本文${i + 1}`,
      }));
      await seedWork(id, lines);
      await selectWork(id);
      starts.length = 0; errors.length = 0;

      const work = useViewerStore.getState().activeCartridge;
      const narratorVoice = work?.card?.data?.extensions?.byobu?.cast?.narrator?.voice;
      ok('A: narrator voice is unset in the synthetic work', narratorVoice === '', `voice=${JSON.stringify(narratorVoice)}`);
      const prepare = document.querySelector('[data-prepare]');
      ok('A: audio progress shows 0/7 for the voice-unset work', !!prepare && (prepare.textContent ?? '').includes('0/7'), prepare?.textContent ?? '');
      ok('A: initial line is 1 / 7', (document.querySelector('.audio-track b')?.textContent ?? '').startsWith('1 / 7'));

      // K advances from line 1 to line 2 without voice and without starting audio.
      pressKey('k');
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 1, 'K advances to line 2');
      await sleep(80);
      ok('A: K advances one row in text-only work', useViewerStore.getState().stagePosition?.index === 1, `pos=${useViewerStore.getState().stagePosition?.index}`);
      ok('A: text-only advance starts no audio and creates no cast turn', starts.length === 0 && useViewerStore.getState().castTurn === undefined, `starts=${JSON.stringify(starts)} turn=${JSON.stringify(useViewerStore.getState().castTurn)}`);
      ok('A: line 2 is marked current', row(1)?.getAttribute('data-current') === 'true');

      // Rapid repeated K presses each step once from the live position.
      pressKey('k');
      pressKey('k');
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 3, 'two more K presses reach line 4');
      await sleep(80);
      ok('A: repeated K presses advance from the live cursor', useViewerStore.getState().stagePosition?.index === 3, `pos=${useViewerStore.getState().stagePosition?.index}`);
      ok('A: repeated text-only K presses start no audio', starts.length === 0, `starts=${JSON.stringify(starts)}`);

      // Shortcut guards: held modifiers, repeat, overlay/menu/mobile drawer and inputs do not trigger K.
      const guardedAt = useViewerStore.getState().stagePosition?.index;
      pressKeyOn(document.body, 'k', {ctrlKey: true});
      pressKeyOn(document.body, 'k', {metaKey: true});
      pressKeyOn(document.body, 'k', {altKey: true});
      pressKeyOn(document.body, 'k', {shiftKey: true});
      pressKeyOn(document.body, 'k', {repeat: true});
      const input = document.createElement('input');
      input.type = 'text';
      document.body.appendChild(input);
      pressKeyOn(input, 'k');
      input.remove();
      useViewerStore.setState({overlayMode: 'settings'});
      await sleep(40);
      pressKey('k');
      useViewerStore.setState({overlayMode: ''});
      useViewerStore.setState({openMenu: 'settings'});
      await sleep(40);
      pressKey('k');
      useViewerStore.setState({openMenu: ''});
      useViewerStore.setState({mobDrawer: true});
      await sleep(40);
      pressKey('k');
      useViewerStore.setState({mobDrawer: false});
      await sleep(80);
      ok('A: shortcut guards ignore modified/repeat/input/overlay/menu/drawer K', useViewerStore.getState().stagePosition?.index === guardedAt, `expected=${guardedAt} got=${useViewerStore.getState().stagePosition?.index}`);
      ok('A: guarded K starts no audio', starts.length === 0, `starts=${JSON.stringify(starts)}`);

      // Full dock next button advances from line 4 to line 5.
      ok('A: full dock next button is visible and enabled', !!nextButton() && nextButton()?.disabled === false);
      nextButton()?.click();
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 4, 'full dock next advances to line 5');
      await sleep(80);
      ok('A: full dock next button advances in text-only work', useViewerStore.getState().stagePosition?.index === 4, `pos=${useViewerStore.getState().stagePosition?.index}`);
      ok('A: full dock next starts no audio', starts.length === 0 && useViewerStore.getState().castTurn === undefined, `starts=${JSON.stringify(starts)}`);

      // Folded minimal dock next button advances to line 6, then K advances to the last line.
      const collapse = document.querySelector('[aria-label="ミニマル表示に折りたたむ"]');
      collapse?.click();
      await waitFor(() => document.querySelector('.audio-dock--minimal'), 'minimal dock');
      ok('A: folded minimal dock exposes enabled next button', !!nextButton() && nextButton()?.disabled === false);
      nextButton()?.click();
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 5, 'minimal dock next advances to line 6');
      await sleep(80);
      ok('A: minimal dock next button advances in text-only work', useViewerStore.getState().stagePosition?.index === 5, `pos=${useViewerStore.getState().stagePosition?.index}`);
      const minimalPos = document.querySelector('.audio-dock-minimal-pos')?.textContent ?? '';
      ok('A: minimal dock label shows 6/7 narrator', minimalPos.includes('6/7') && minimalPos.includes('地の文'), minimalPos);

      pressKey('k');
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 6, 'K advances to line 7');
      await sleep(80);
      ok('A: K advances to the final line in minimal dock', useViewerStore.getState().stagePosition?.index === 6, `pos=${useViewerStore.getState().stagePosition?.index}`);
      const finalPos = document.querySelector('.audio-dock-minimal-pos')?.textContent ?? '';
      ok('A: minimal dock label shows 7/7 narrator', finalPos.includes('7/7') && finalPos.includes('地の文'), finalPos);
      ok('A: next button disabled on the final line', nextButton()?.disabled === true, `disabled=${nextButton()?.disabled}`);
      pressKey('k');
      await sleep(100);
      ok('A: K on the final line stays on 7/7 and starts no audio', useViewerStore.getState().stagePosition?.index === 6 && starts.length === 0, `pos=${useViewerStore.getState().stagePosition?.index} starts=${JSON.stringify(starts)}`);
      ok('A: no notice and no playback errors in text-only navigation', useViewerStore.getState().notice == null && errors.length === 0, `notice=${useViewerStore.getState().notice} errors=${JSON.stringify(errors)}`);
      await useViewerStore.getState().clearScene();
    }

    // ---------- B: voiced target past info rows, then text-only fallback past info rows ----------
    {
      await resetApp();
      const id = 'work-forward-mixed';
      await seedWork(id, [
        {lineId: 'm0', speaker: 'a', text: '音声0', audioParts: ['voice.wav']},
        {lineId: 'm1', speaker: 'a', text: '情報1', infoOnly: true},
        {lineId: 'm2', speaker: 'a', text: '情報2', infoOnly: true},
        {lineId: 'm3', speaker: 'a', text: '音声3', audioParts: ['voice.wav']},
        {lineId: 'm4', speaker: 'narrator', text: '音声なし4'},
        {lineId: 'm5', speaker: 'a', text: '情報5', infoOnly: true},
      ]);
      await selectWork(id);
      await clickBody(0);
      starts.length = 0; errors.length = 0;

      // K skips two info-only rows and plays the next voiced line (index 3).
      pressKey('k');
      await waitFor(() => useViewerStore.getState().castTurn?.index === 3, 'K plays voiced line 4 across info lines');
      await waitFor(() => starts.includes(3), 'voiced line 4 starts audio');
      await sleep(80);
      ok('B: K skips info-only rows and plays the next voiced line', starts.includes(3) && !starts.includes(1) && !starts.includes(2) && !starts.includes(0), `starts=${JSON.stringify(starts)}`);
      ok('B: voiced playback sets castTurn and stage position to line 4', useViewerStore.getState().castTurn?.index === 3 && useViewerStore.getState().stagePosition?.index === 3, `turn=${useViewerStore.getState().castTurn?.index} pos=${useViewerStore.getState().stagePosition?.index}`);
      ok('B: no playback errors during voiced forward', errors.length === 0, JSON.stringify(errors));
      useViewerStore.getState().clearScene();
      await sleep(80);
      const voicedStarts = JSON.stringify(starts);

      // Full dock next after the last voiced line falls back to the immediate text row (4).
      nextButton()?.click();
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 4, 'fallback next selects line 5');
      await sleep(80);
      ok('B: next without any voiced line ahead selects the immediate next row', useViewerStore.getState().stagePosition?.index === 4 && useViewerStore.getState().castTurn === undefined, `pos=${useViewerStore.getState().stagePosition?.index} turn=${JSON.stringify(useViewerStore.getState().castTurn)}`);
      ok('B: fallback selection starts no audio', JSON.stringify(starts) === voicedStarts, `starts=${JSON.stringify(starts)}`);

      // K from the voiceless row selects the following info-only row without audio.
      pressKey('k');
      await waitFor(() => useViewerStore.getState().stagePosition?.index === 5, 'fallback next selects line 6');
      await sleep(80);
      ok('B: text-only K advances to the trailing info-only row', useViewerStore.getState().stagePosition?.index === 5 && useViewerStore.getState().castTurn === undefined, `pos=${useViewerStore.getState().stagePosition?.index}`);
      ok('B: trailing info-only selection is marked current without audio', row(5)?.getAttribute('data-current') === 'true' && row(5)?.getAttribute('data-info-only') === 'true' && JSON.stringify(starts) === voicedStarts, `starts=${JSON.stringify(starts)}`);
      ok('B: next button disabled on the final row', nextButton()?.disabled === true, `disabled=${nextButton()?.disabled}`);
    }
    notes.push('isolated synthetic IndexedDB works + synthetic WAV; no external network/TTS/LLM');
  } finally {
    try { removeCallbacks(); } catch { /* ignore */ }
    try { await useViewerStore.getState().clearScene(); } catch { /* ignore */ }
  }
  return {checks, failed, notes};
}

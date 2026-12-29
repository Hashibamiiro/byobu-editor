// Isolated real-backend browser checks for voice-only offstage speakers (offstageVoice287, localhost:4185).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav, closeScript} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {availableSpeakers} from '/src/core/structurePlan.ts';
import {speakerChoices} from '/src/core/speakerEdit.ts';
import {nativeVars} from '/src/core/native.ts';
import {stageAt} from '/src/core/stage.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 20000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const barBtn = label => document.querySelector(`.byobu-viewer-bar button[aria-label="${label}"]`);
const panel = () => document.querySelector('dialog.script-editor');
const txt = (sel, root = document) => (root.querySelector(sel)?.textContent ?? '').trim();
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const speakerDialog = () => panel()?.querySelector('[data-speaker-dialog]');
const speakerOpen = () => panel()?.querySelector('[data-speaker-change-open]');
const structureDialog = () => panel()?.querySelector('[data-structure-dialog]:not([data-move-dialog])');
const insertOpen = () => panel()?.querySelector('[data-insert-open]');
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
const theatre = () => document.querySelector('.theatre');
const theatreButtons = () => [...document.querySelectorAll('.theatre > button')];
const theatreButton = name => theatreButtons().find(b => b.getAttribute('aria-label') === name);
function setControl(el, value) {
  if (!el) throw Error('control missing');
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(60);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));

async function resetApp() {
  await ttsClient.openAudio('');
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
    fmIndex: -1, canUndoStructure: false, canRedoStructure: false, cartridges: [],
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(180);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 30000);
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], 'bell-287-qa.charx', {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 45000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 30000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 30000);
  await sleep(250);
  return active;
}

async function openEditor() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  const p = await waitFor(() => panel(), 'script panel opens');
  await sleep(160);
  return p;
}

async function selectEditorLine(i) {
  if (!panel()) await openEditor();
  lineSpan(i).click();
  await sleep(90);
}

async function closeEditor() {
  closeScript();
  await waitFor(() => !panel(), 'script panel closes');
  await sleep(100);
}

async function selectTranscriptLine(i) {
  lineSpan(i).click();
  await waitFor(() => useViewerStore.getState().stagePosition?.index === i, 'stagePosition line ' + i, 5000);
  await sleep(120);
}

function groupsOf(select) {
  return [...(select?.querySelectorAll('optgroup') ?? [])].map(g => ({
    key: g.getAttribute('data-speaker-group'),
    label: g.getAttribute('label'),
    values: [...g.querySelectorAll('option')].map(o => o.value),
    names: [...g.querySelectorAll('option')].map(o => o.textContent.trim()),
  }));
}

const SOUNDS_AFTER_INSERT_BEFORE_ONYX = [
  {id: 'sound0', end: 15},
  {id: 'sound1', end: 10},
  {id: 'sound2', start: 5, end: 6},
  {id: 'sound3', start: 8, end: 9},
  {id: 'sound4', start: 15, end: 15},
];
const SOUNDS_AFTER_INSERT_AFTER_CUILU = [
  {id: 'sound0', end: 15},
  {id: 'sound1', end: 9},
  {id: 'sound2', start: 5, end: 6},
  {id: 'sound3', start: 7, end: 8},
  {id: 'sound4', start: 15, end: 15},
];

function checkSounds(ok, label, sounds, expected) {
  const actual = (sounds ?? []).map(s => ({id: s.id, start: s.start, end: s.end}));
  const match = expected.every(exp => actual.some(a => a.id === exp.id
    && (exp.start === undefined || a.start === exp.start)
    && (exp.end === undefined || a.end === exp.end)));
  ok(label + ': sound ranges preserved/shifted correctly', match && actual.length === expected.length,
    JSON.stringify(actual));
}

async function exerciseCommon(fixtureUrl, mobile) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated offstageVoice287 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  let originalPlayPacked = null;
  let origFetch = null;
  let fetchRestored = false;
  const restoreFetch = () => {
    if (origFetch && !fetchRestored) {
      window.fetch = origFetch;
      fetchRestored = true;
    }
  };
  try {
    if (mobile) ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const script0 = await dbScript(id);
    const lines0 = structuredClone(script0.lines);
    const cast0 = structuredClone(script0.cast);
    const initialCast0 = structuredClone(script0.initialCast);
    ok('fixture has 14 lines and onyx/cuilu share slot 5',
      lines0.length === 14 && cast0.onyx.slot === 5 && cast0.cuilu.slot === 5
      && lines0[6].enter?.[0] === 'onyx' && lines0[9].replace?.onyx === 'cuilu',
      JSON.stringify({n: lines0.length, onyx: cast0.onyx?.slot, cuilu: cast0.cuilu?.slot}));
    ok('fixture runs on native stage with sound cues',
      !!useViewerStore.getState().nativeStage && Array.isArray(script0.sounds) && script0.sounds.length === 5);
    const audioRowsBefore = (await db.audio.where('owner').equals(id).toArray()).length;
    const ttsFetches = [];
    origFetch = window.fetch;
    const capturedFetch = origFetch;
    window.fetch = function(input, init) {
      const u = typeof input === 'string' ? input : input?.url ?? '';
      if (u.includes('/v1/audio/speech')) ttsFetches.push(u);
      return capturedFetch.apply(this, arguments);
    };

    // ---------- A. insert before Onyx (voice-only, default checkbox off) ----------
    await openEditor();
    await selectEditorLine(6);
    await click(insertOpen(), 'open insert before onyx');
    let d = await waitFor(() => structureDialog(), 'insert dialog before onyx');
    const insertToggle = d.querySelector('[data-insert-offstage]');
    const insertSelect = d.querySelector('[data-insert-speaker]');
    ok('insert checkbox defaults off and is labelled 舞台外の人物も表示する',
      !!insertToggle && insertToggle.type === 'checkbox' && insertToggle.checked === false
      && insertToggle.closest('label')?.textContent.includes('舞台外の人物も表示する'),
      JSON.stringify({checked: insertToggle?.checked, label: insertToggle?.closest('label')?.textContent}));
    ok('insert dialog shows explicit voice-only note',
      txt('[data-offstage-note]', d).includes('声のみ') && txt('[data-offstage-note]', d).includes('舞台')
      && /登場|交代|枠/.test(txt('[data-offstage-note]', d)) && d.querySelector('[data-offstage-note]')?.dataset.voiceOnly === 'true',
      txt('[data-offstage-note]', d));
    const defaultAfterOptions = [...insertSelect.options].map(o => o.value);
    const expectedDefaultAfter = availableSpeakers(script0, 6, false);
    ok('insert default options equal default availableSpeakers (no offstage)',
      JSON.stringify(defaultAfterOptions) === JSON.stringify(expectedDefaultAfter)
      && !defaultAfterOptions.includes('cuilu'),
      JSON.stringify({defaultAfterOptions, expectedDefaultAfter}));
    let groups = groupsOf(insertSelect);
    ok('insert default groups are narrator/onstage only',
      groups.map(g => g.key).join(',') === 'narrator,onstage'
      && groups[0].label === '地の文' && groups[1].label === '舞台上'
      && groups.every(g => g.key !== 'offstage'), JSON.stringify(groups));
    await click(d.querySelector('[data-insert-before]'), 'choose before');
    await sleep(70);
    const beforeDefaultOptions = [...d.querySelector('[data-insert-speaker]').options].map(o => o.value);
    ok('before keeps only onstage choices when offstage display is off',
      JSON.stringify(beforeDefaultOptions) === JSON.stringify(availableSpeakers(script0, 6, true))
      && !beforeDefaultOptions.includes('onyx') && !beforeDefaultOptions.includes('cuilu'),
      JSON.stringify(beforeDefaultOptions));
    await click(insertToggle, 'toggle offstage on');
    await sleep(80);
    groups = groupsOf(d.querySelector('[data-insert-speaker]'));
    const onOptions = [...d.querySelector('[data-insert-speaker]').options].map(o => o.value);
    const expectedOn = availableSpeakers(script0, 6, true, {includeOffstage: true});
    ok('insert grouped narrator/onstage/offstage options include real offstage actors',
      groups.map(g => g.key).join(',') === 'narrator,onstage,offstage'
      && groups[2].label.includes('舞台外') && groups[2].label.includes('声のみ')
      && groups[2].values.includes('onyx') && groups[2].values.includes('cuilu')
      && groups[2].names.some(n => n.includes('オニキス')) && groups[2].names.some(n => n.includes('ツイリュ'))
      && JSON.stringify(onOptions) === JSON.stringify(expectedOn), JSON.stringify({groups, onOptions, expectedOn}));
    setControl(d.querySelector('[data-insert-speaker]'), 'onyx');
    await sleep(70);
    ok('selecting offstage speaker marks voice-only note with the selected name',
      d.querySelector('[data-offstage-note]')?.dataset.selectedOffstage === 'true'
      && txt('[data-offstage-note]', d).includes('オニキス') && txt('[data-offstage-note]', d).includes('声のみ'),
      txt('[data-offstage-note]', d));
    // Turning the checkbox off must fall back to an onstage choice (default guard).
    await click(insertToggle, 'toggle offstage off');
    await sleep(80);
    const fallbackOptions = [...d.querySelector('[data-insert-speaker]').options].map(o => o.value);
    const fallbackValue = d.querySelector('[data-insert-speaker]').value;
    ok('turning offstage display off removes offstage choices and resets selection',
      !fallbackOptions.includes('onyx') && !fallbackOptions.includes('cuilu')
      && !['onyx', 'cuilu'].includes(fallbackValue) && fallbackOptions.includes(fallbackValue),
      JSON.stringify({fallbackOptions, fallbackValue}));
    await click(insertToggle, 'toggle offstage on again');
    await sleep(70);
    setControl(d.querySelector('[data-insert-speaker]'), 'onyx');
    setControl(d.querySelector('[data-insert-text]'), '舞台外からの声（前）');
    await sleep(90);
    ok('insert offstage preview validates with planStructure and shows position/speaker',
      d.querySelector('[data-structure-preview]')?.dataset.valid === 'true'
      && txt('[data-structure-preview-text]', d).includes('7行目の前')
      && txt('[data-structure-preview-text]', d).includes('オニキス'),
      txt('[data-structure-preview]', d));
    if (mobile) {
      const inner = d.querySelector(':scope > div');
      const rect = inner.getBoundingClientRect();
      ok('mobile insert dialog fits viewport without horizontal overflow',
        rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1
        && inner.scrollWidth <= inner.clientWidth + 1,
        JSON.stringify({l: rect.left, r: rect.right, t: rect.top, b: rect.bottom, sw: inner.scrollWidth, cw: inner.clientWidth}));
      ok('mobile offstage checkbox row is touch sized',
        insertToggle.closest('label').getBoundingClientRect().height >= 44,
        String(insertToggle.closest('label').getBoundingClientRect().height));
    }
    await click(d.querySelector('[data-structure-confirm]'), 'confirm insert before onyx');
    await waitFor(() => !structureDialog() || structureDialog()?.querySelector('[data-structure-error]'), 'insert response', 20000);
    if (structureDialog()) throw Error('insert failed: ' + txt('[data-structure-error]', structureDialog()));
    await waitFor(() => !structureDialog(), 'insert closes', 20000);
    await waitFor(async () => (await dbScript(id)).lines.length === 15, 'inserted line persisted', 20000);
    await waitFor(() => panel()?.dataset.line === '6' && panel()?.dataset.lines === '15', 'editor selects inserted line', 5000);
    const scriptA = await dbScript(id);
    const addedA = scriptA.lines[6];
    ok('inserted offstage line persists with chosen speaker/text and no implicit stage cues or audio',
      addedA.speaker === 'onyx' && addedA.text === '舞台外からの声（前）'
      && addedA.enter === undefined && addedA.exit === undefined && addedA.replace === undefined
      && addedA.audioParts === undefined && typeof addedA.lineId === 'string' && addedA.lineId.length > 0,
      JSON.stringify(addedA));
    ok('insert keeps original onyx entry, initialCast, cast and unique lineIds intact',
      JSON.stringify(scriptA.lines[7].enter) === JSON.stringify(['onyx'])
      && scriptA.lines[7].text === lines0[6].text
      && JSON.stringify(scriptA.initialCast) === JSON.stringify(initialCast0)
      && JSON.stringify(scriptA.cast) === JSON.stringify(cast0)
      && new Set(scriptA.lines.map(l => l.lineId)).size === 15,
      JSON.stringify({enter: scriptA.lines[7]?.enter, initialCast: scriptA.initialCast}));
    checkSounds(ok, 'insert before onyx', scriptA.sounds, SOUNDS_AFTER_INSERT_BEFORE_ONYX);
    ok('insert before onyx performed no TTS generation or audio row changes',
      ttsFetches.length === 0 && ttsClient.generating === false
      && (await db.audio.where('owner').equals(id).toArray()).length === audioRowsBefore,
      JSON.stringify({ttsFetches, rows: (await db.audio.where('owner').equals(id).toArray()).length}));
    ok('structural undo is available after offstage insert',
      panel()?.querySelector('[data-structure-undo]')?.disabled === false);
    // Stage display: before onyx's entry line, the voice-only speaker must not appear on stage.
    await closeEditor();
    await selectTranscriptLine(6);
    ok('inserted line is still voice-only on stage before onyx enters (onyx not shown)',
      !!theatre() && !theatreButton('オニキス') && !theatreButton('ツイリュ')
      && theatreButtons().map(b => b.getAttribute('aria-label')).join(',') === 'ルビー,アメティスタ,サフィール,シンジュ',
      theatreButtons().map(b => b.getAttribute('aria-label')).join(','));
    await selectTranscriptLine(7);
    ok('line after inserted line shows onyx entering normally',
      !!theatreButton('オニキス') && !!theatreButton('ルビー'), theatreButtons().map(b => b.getAttribute('aria-label')).join(','));
    // Undo/redo keeps the offstage speaker line reversible.
    await openEditor();
    await click(panel()?.querySelector('[data-structure-undo]'), 'structural undo offstage insert');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'undo restores 14 lines', 20000);
    await sleep(120);
    const undoneA = await dbScript(id);
    ok('structural undo restores original lines and history controls',
      undoneA.lines[6].text === lines0[6].text && undoneA.lines[6].enter?.[0] === 'onyx'
      && !undoneA.lines.some(l => l.text === '舞台外からの声（前）')
      && panel()?.querySelector('[data-structure-undo]')?.disabled === true
      && panel()?.querySelector('[data-structure-redo]')?.disabled === false,
      JSON.stringify({line6: undoneA.lines[6], undo: panel()?.querySelector('[data-structure-undo]')?.disabled}));
    await click(panel()?.querySelector('[data-structure-redo]'), 'structural redo offstage insert');
    await waitFor(async () => (await dbScript(id)).lines.length === 15, 'redo restores 15 lines', 20000);
    await sleep(100);
    ok('structural redo restores offstage line without cues',
      (await dbScript(id)).lines[6].speaker === 'onyx'
      && (await dbScript(id)).lines[6].text === '舞台外からの声（前）'
      && (await dbScript(id)).lines[6].enter === undefined);
    await click(panel()?.querySelector('[data-structure-undo]'), 'structural undo again');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'undo back to 14 lines', 20000);
    await sleep(120);

    // ---------- B. insert after Cuilu (after replace line), offstage onyx ----------
    await selectEditorLine(9);
    await click(insertOpen(), 'open insert after cuilu');
    d = await waitFor(() => structureDialog(), 'insert dialog after cuilu');
    ok('insert after defaults to after position', d.querySelector('[data-insert-after]')?.checked === true);
    await click(d.querySelector('[data-insert-offstage]'), 'toggle offstage after cuilu');
    await sleep(80);
    groups = groupsOf(d.querySelector('[data-insert-speaker]'));
    ok('after Cuilu replace, offstage group contains onyx but not onstage cuilu',
      groups.find(g => g.key === 'offstage')?.values.join(',') === 'onyx'
      && groups.find(g => g.key === 'onstage')?.values.includes('cuilu')
      && !groups.find(g => g.key === 'onstage')?.values.includes('onyx'),
      JSON.stringify(groups));
    setControl(d.querySelector('[data-insert-speaker]'), 'onyx');
    setControl(d.querySelector('[data-insert-text]'), '舞台外からの声（後）');
    await sleep(80);
    ok('insert after Cuilu preview valid for offstage onyx',
      d.querySelector('[data-structure-preview]')?.dataset.valid === 'true'
      && txt('[data-structure-preview-text]', d).includes('10行目の後')
      && txt('[data-structure-preview-text]', d).includes('オニキス'),
      txt('[data-structure-preview]', d));
    await click(d.querySelector('[data-structure-confirm]'), 'confirm insert after cuilu');
    await waitFor(() => !structureDialog() || structureDialog()?.querySelector('[data-structure-error]'), 'insert after response', 20000);
    if (structureDialog()) throw Error('insert after failed: ' + txt('[data-structure-error]', structureDialog()));
    await waitFor(async () => (await dbScript(id)).lines.length === 15, 'insert after cuilu persisted', 20000);
    await waitFor(() => panel()?.dataset.line === '10' && panel()?.dataset.lines === '15', 'editor selects after-cuilu line', 5000);
    const scriptB = await dbScript(id);
    ok('after Cuilu insert has offstage onyx voice-only with replace cue untouched',
      scriptB.lines[10].speaker === 'onyx' && scriptB.lines[10].text === '舞台外からの声（後）'
      && scriptB.lines[10].enter === undefined && scriptB.lines[10].replace === undefined
      && JSON.stringify(scriptB.lines[9].replace) === JSON.stringify({onyx: 'cuilu'})
      && JSON.stringify(scriptB.initialCast) === JSON.stringify(initialCast0)
      && JSON.stringify(scriptB.cast) === JSON.stringify(cast0),
      JSON.stringify({added: scriptB.lines[10], replace: scriptB.lines[9].replace}));
    checkSounds(ok, 'insert after cuilu', scriptB.sounds, SOUNDS_AFTER_INSERT_AFTER_CUILU);
    ok('insert after Cuilu performed no TTS generation or audio row changes',
      ttsFetches.length === 0 && ttsClient.generating === false
      && (await db.audio.where('owner').equals(id).toArray()).length === audioRowsBefore);
    await closeEditor();
    await selectTranscriptLine(10);
    ok('stage display after Cuilu still shows cuilu on slot 5, not voice-only onyx',
      !!theatreButton('ツイリュ') && !theatreButton('オニキス')
      && (theatreButton('ツイリュ')?.getAttribute('data-sprite') ?? '').includes('cuilu'),
      JSON.stringify(theatreButtons().map(b => ({name: b.getAttribute('aria-label'), sprite: b.getAttribute('data-sprite')}))));
    await openEditor();
    await selectEditorLine(10);
    await click(panel()?.querySelector('[data-structure-undo]'), 'undo after-cuilu insert');
    await waitFor(async () => (await dbScript(id)).lines.length === 14, 'undo after-cuilu restores 14', 20000);
    await sleep(120);

    // ---------- C. change existing line 8 (index 7, rubi) to offstage cuilu (same slot 5 as onyx) ----------
    await selectEditorLine(7);
    const scriptBeforeSpeaker = await dbScript(id);
    ok('selected line 8 belongs to ルビー', panel()?.dataset.line === '7' && txt('[data-speaker]', panel()) === 'ルビー', txt('[data-speaker]', panel()));
    await click(speakerOpen(), 'open speaker change line 8');
    d = await waitFor(() => speakerDialog(), 'speaker dialog line 8');
    const speakerToggle = d.querySelector('[data-speaker-offstage]');
    const speakerSelect = d.querySelector('[data-speaker-select]');
    ok('speaker change checkbox defaults off and is labelled 舞台外の人物も表示する',
      !!speakerToggle && speakerToggle.checked === false
      && speakerToggle.closest('label')?.textContent.includes('舞台外の人物も表示する'));
    ok('speaker change dialog shows explicit voice-only note',
      txt('[data-offstage-note]', d).includes('声のみ') && /登場|交代|枠/.test(txt('[data-offstage-note]', d)),
      txt('[data-offstage-note]', d));
    const expectedSpeakerDefault = speakerChoices(script0, 7);
    const defaultSpeakerOptions = [...speakerSelect.options].map(o => o.value);
    ok('speaker default options match default speakerChoices without offstage cuilu',
      JSON.stringify(defaultSpeakerOptions) === JSON.stringify(expectedSpeakerDefault)
      && !defaultSpeakerOptions.includes('cuilu') && defaultSpeakerOptions.includes('onyx'),
      JSON.stringify(defaultSpeakerOptions));
    groups = groupsOf(speakerSelect);
    ok('speaker default groups are narrator/onstage only',
      groups.map(g => g.key).join(',') === 'narrator,onstage', JSON.stringify(groups));
    await click(speakerToggle, 'toggle speaker offstage on');
    await sleep(80);
    const withOffstageOptions = [...speakerSelect.options].map(o => o.value);
    groups = groupsOf(speakerSelect);
    const expectedSpeakerOn = speakerChoices(script0, 7, {includeOffstage: true});
    ok('speaker offstage toggle reveals grouped offstage cuilu (same slot 5 as onyx)',
      JSON.stringify(withOffstageOptions) === JSON.stringify(expectedSpeakerOn)
      && groups.map(g => g.key).join(',') === 'narrator,onstage,offstage'
      && groups[2].values.join(',') === 'cuilu'
      && groups[2].label.includes('舞台外') && groups[2].label.includes('声のみ')
      && groups[2].names[0].includes('ツイリュ'),
      JSON.stringify({withOffstageOptions, groups}));
    setControl(speakerSelect, 'cuilu');
    await click(d.querySelector('[data-speaker-decision="keep"]'), 'choose keep for offstage cuilu');
    await sleep(90);
    ok('offstage speaker selection keeps voice/keep summary and marks voice-only note',
      txt('[data-speaker-new]', d) === 'ツイリュ'
      && txt('[data-speaker-warning]', d).includes('ツイリュ')
      && d.querySelector('[data-offstage-note]')?.dataset.selectedOffstage === 'true'
      && txt('[data-offstage-note]', d).includes('ツイリュ') && txt('[data-offstage-note]', d).includes('声のみ')
      && d.querySelector('[data-speaker-confirm]')?.disabled === false,
      JSON.stringify({newName: txt('[data-speaker-new]', d), note: txt('[data-offstage-note]', d)}));
    if (mobile) {
      const inner = d.querySelector(':scope > div');
      const rect = inner.getBoundingClientRect();
      ok('mobile speaker dialog fits viewport without horizontal overflow',
        rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1
        && inner.scrollWidth <= inner.clientWidth + 1,
        JSON.stringify({l: rect.left, r: rect.right, t: rect.top, b: rect.bottom, sw: inner.scrollWidth, cw: inner.clientWidth}));
      ok('mobile speaker offstage checkbox row is touch sized',
        speakerToggle.closest('label').getBoundingClientRect().height >= 44,
        String(speakerToggle.closest('label').getBoundingClientRect().height));
    }
    await click(d.querySelector('[data-speaker-confirm]'), 'confirm offstage speaker change');
    await waitFor(() => !speakerDialog(), 'speaker dialog closes', 20000);
    await waitFor(async () => (await dbScript(id)).lines[7].speaker === 'cuilu', 'offstage speaker persisted', 20000);
    await sleep(160);
    const scriptC = await dbScript(id);
    const lineC = scriptC.lines[7];
    ok('offstage speaker change keeps text, lineId, embedded audio (keep) and adds no cues',
      lineC.speaker === 'cuilu' && lineC.text === lines0[7].text
      && typeof lineC.lineId === 'string' && lineC.lineId === scriptBeforeSpeaker.lines[7].lineId
      && JSON.stringify(lineC.audioParts) === JSON.stringify(lines0[7].audioParts)
      && lineC.detachedAudioParts === undefined
      && lineC.enter === undefined && lineC.exit === undefined && lineC.replace === undefined,
      JSON.stringify({line: lineC, beforeLineId: scriptBeforeSpeaker.lines[7].lineId}));
    ok('offstage speaker change records review metadata without touching cast/initialCast/cues',
      lineC.voiceReview?.status === 'keep' && lineC.voiceReview.originalSpeaker === 'rubi'
      && lineC.voiceReview.reviewedSpeaker === 'cuilu'
      && JSON.stringify(scriptC.lines[6].enter) === JSON.stringify(['onyx'])
      && JSON.stringify(scriptC.lines[9].replace) === JSON.stringify({onyx: 'cuilu'})
      && JSON.stringify(scriptC.initialCast) === JSON.stringify(initialCast0)
      && JSON.stringify(scriptC.cast) === JSON.stringify(cast0),
      JSON.stringify({review: lineC.voiceReview, cast: scriptC.cast}));
    ok('offstage speaker change preserves all sound cues unchanged',
      JSON.stringify(scriptC.sounds) === JSON.stringify(script0.sounds));
    ok('offstage speaker change performed no TTS generation or audio row changes',
      ttsFetches.length === 0 && ttsClient.generating === false
      && (await db.audio.where('owner').equals(id).toArray()).length === audioRowsBefore,
      JSON.stringify({ttsFetches, rows: (await db.audio.where('owner').equals(id).toArray()).length}));
    ok('native vars remain valid and still reserve slot 5 for onstage onyx',
      !!nativeVars(scriptC, 7) && nativeVars(scriptC, 7).fuf_sn5 === 'onyx'
      && JSON.stringify(stageAt(scriptC, 7).slots) === JSON.stringify([1, 2, 3, 4, 5]),
      JSON.stringify({vars: nativeVars(scriptC, 7), slots: stageAt(scriptC, 7).slots}));
    // Stage display + normal playback: same-slot voice-only speaker must not lock/dim/replace onyx.
    await closeEditor();
    await selectTranscriptLine(7);
    ok('stage display keeps onyx on slot 5 after line 8 becomes voice-only cuilu',
      !!theatreButton('オニキス') && !theatreButton('ツイリュ')
      && (theatreButton('オニキス')?.getAttribute('data-sprite') ?? '').includes('onyx'),
      JSON.stringify(theatreButtons().map(b => ({name: b.getAttribute('aria-label'), sprite: b.getAttribute('data-sprite')}))));
    const playCalls = [];
    originalPlayPacked = ttsClient.playPacked;
    ttsClient.playPacked = async (line, keys) => { playCalls.push({line, keys: [...keys]}); };
    const playBtn = document.querySelector('.byobu-chat-scroll [data-line="7"] button[aria-label*="再生"]');
    await click(playBtn, 'play offstage line 8');
    await waitFor(() => useViewerStore.getState().castTurn?.index === 7, 'castTurn for offstage line', 5000);
    await sleep(80);
    const turn = useViewerStore.getState().castTurn;
    ok('normal speaker playback uses kept embedded voice and never calls TTS',
      playCalls.length === 1 && playCalls[0].line === 7
      && JSON.stringify(playCalls[0].keys) === JSON.stringify(lines0[7].audioParts)
      && ttsFetches.length === 0 && ttsClient.generating === false,
      JSON.stringify({playCalls, ttsFetches}));
    ok('offstage castTurn is voice-only (slot 0) so no same-slot focus/lock/dim is forced',
      turn?.slot === 0 && turn?.index === 7 && turn?.image === undefined
      && document.querySelector('.fuf-multi.locked') === null && document.querySelector('.fuf-multi.mob-dim') === null
      && document.querySelectorAll('.theatre > button[data-focus="true"]').length === 0,
      JSON.stringify({slot: turn?.slot, image: turn?.image, locked: !!document.querySelector('.fuf-multi.locked'), focus: document.querySelectorAll('.theatre > button[data-focus="true"]').length}));
    ok('stage keeps onyx sprite without replacement or dimming while offstage voice plays',
      !!theatreButton('オニキス') && !theatreButton('ツイリュ')
      && (theatreButton('オニキス')?.getAttribute('data-sprite') ?? '').includes('onyx'),
      JSON.stringify(theatreButtons().map(b => ({name: b.getAttribute('aria-label'), sprite: b.getAttribute('data-sprite'), focus: b.getAttribute('data-focus')}))));
    ok('offstage playback performed no TTS generation or audio row changes',
      ttsFetches.length === 0 && ttsClient.generating === false
      && (await db.audio.where('owner').equals(id).toArray()).length === audioRowsBefore);
    ttsClient.playPacked = originalPlayPacked;
    originalPlayPacked = null;
    useViewerStore.getState().clearScene();
    await sleep(100);
    // Reload from DB: persisted offstage speaker stays voice-only and native-stage compatible.
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => useViewerStore.getState().activeCartridge?.id === id, 'cartridge reloaded', 15000);
    await sleep(200);
    const reloaded = await dbScript(id);
    ok('reloaded offstage speaker persists in script and stage layout without implicit regeneration',
      reloaded.lines[7].speaker === 'cuilu'
      && useViewerStore.getState().nativeStage !== null
      && ttsFetches.length === 0 && ttsClient.generating === false
      && (await db.audio.where('owner').equals(id).toArray()).length === audioRowsBefore,
      JSON.stringify({speaker: reloaded.lines[7].speaker, native: !!useViewerStore.getState().nativeStage, ttsFetches}));

    restoreFetch();
    notes.push(`${mobile ? 'mobile' : 'desktop'} offstage voice-only flow complete`);
  } catch (e) {
    if (originalPlayPacked) ttsClient.playPacked = originalPlayPacked;
    restoreFetch();
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exercise(fixtureUrl) {
  return exerciseCommon(fixtureUrl, false);
}

export async function exerciseMobile(fixtureUrl) {
  return exerciseCommon(fixtureUrl, true);
}

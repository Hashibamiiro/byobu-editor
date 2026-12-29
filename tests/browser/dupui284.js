// Isolated browser checks for 台本「行を複製」UI (localhost:4184, fresh profile/DB only).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {useEditorControls} from '/src/store/editorControls.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 15000) {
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
const dbLine = async (id, i) => (await db.cartridges.get(id)).card.data.extensions.byobu.lines[i];
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
function setTextarea(el, value) {
  if (!el) throw Error('textarea missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(40);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));

async function resetApp() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map(t => t.clear())));
  try { localStorage.clear(); } catch { /* ignore */ }
  useViewerStore.setState({
    overlayMode: '', activeCartridge: null, activeSession: null, sessions: [], error: null, notice: null,
    stagePosition: undefined, castTurn: undefined, nativeStage: null, localVarOverrides: {}, loading: false,
  });
  useScriptNav.setState({open: false, index: 0, minimized: false, dirty: false, takeLine: null, leave: null});
  setSoundLine(null);
  useDirectionNav.setState({nav: null, opening: false});
  await sleep(200);
}

async function importFixture(fixtureUrl) {
  const input = await waitFor(() => document.querySelector('input[type=file][accept*=".charx"]'), 'shelf file input', 15000);
  const zone = input.parentElement;
  const res = await fetch(fixtureUrl);
  if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File([bytes], 'bell-278f-qa.charx', {type: 'application/octet-stream'});
  const dt = new DataTransfer();
  dt.items.add(file);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    zone.dispatchEvent(new DragEvent(type, {bubbles: true, cancelable: true, dataTransfer: dt}));
  }
  await waitFor(() => document.querySelector('.byobu-viewer-bar'), 'viewer bar after drop', 30000);
  const active = await waitFor(() => useViewerStore.getState().activeCartridge, 'active cartridge', 15000);
  const count = active.card.data.extensions.byobu.lines.length;
  await waitFor(() => document.querySelectorAll('.byobu-chat-scroll .audio-line').length === count, 'transcript lines', 15000);
  await sleep(250);
  return active;
}

async function openEditor() {
  const btn = barBtn('台本');
  if (!btn) throw Error('台本 button missing');
  await click(btn, '台本 open');
  const p = await waitFor(() => panel(), 'script panel opens');
  await sleep(130);
  return p;
}

function installStub(initialMode = 'success') {
  const real = useViewerStore.getState().duplicateScriptLine;
  const calls = [];
  let mode = initialMode;
  let resolver = null;
  const fn = async (index, options) => {
    calls.push({index, options: {...options}});
    if (mode === 'fail') throw Error('複製テスト失敗');
    if (mode === 'pending') await new Promise(r => { resolver = r; });
    const st = useViewerStore.getState();
    const work = st.activeCartridge;
    if (!work) throw Error('active cartridge missing in stub');
    const script = work.card.data.extensions.byobu;
    const src = structuredClone(script.lines[index]);
    const copy = {lineId: 'stub-dup-' + Date.now() + '-' + Math.random().toString(36).slice(2), speaker: src.speaker, text: src.text};
    if (options.appearance) {
      if (src.expression !== undefined) copy.expression = src.expression;
      if (src.image !== undefined) copy.image = src.image;
    }
    if (options.voice && Array.isArray(src.audioParts)) copy.audioParts = [...src.audioParts];
    const lines = structuredClone(script.lines);
    lines.splice(index + 1, 0, copy);
    const next = {
      ...work,
      card: {
        ...work.card,
        data: {
          ...work.card.data,
          extensions: {...work.card.data.extensions, byobu: {...script, lines}},
        },
      },
    };
    useViewerStore.setState({
      activeCartridge: next,
      cartridges: st.cartridges.map(c => (c.id === work.id ? next : c)),
    });
  };
  useViewerStore.setState({duplicateScriptLine: fn});
  return {
    calls,
    setMode(value) { mode = value; },
    resolvePending() { resolver?.(); resolver = null; },
    restore() { useViewerStore.setState({duplicateScriptLine: real}); },
  };
}

const dupDialog = (p = panel()) => p?.querySelector('[data-dup-dialog]');
const cb = (d, name) => d?.querySelector(`[data-dup-${name}]`);
const dupOpen = (p = panel()) => p?.querySelector('[data-duplicate-open]');
const optsChecked = d => ({
  appearance: cb(d, 'appearance')?.checked,
  voice: cb(d, 'voice')?.checked,
  direction: cb(d, 'direction')?.checked,
  se: cb(d, 'se')?.checked,
});
const optsDisabled = d => ({
  appearance: cb(d, 'appearance')?.disabled,
  voice: cb(d, 'voice')?.disabled,
  direction: cb(d, 'direction')?.disabled,
  se: cb(d, 'se')?.disabled,
});

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated dupui284 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = active.card.data.extensions.byobu.lines;
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const stub = installStub();
    try {
      // ---------- button / default options / cancel / Escape / availability ----------
      let p = await openEditor();
      ok('footer offers 行を複製', !!dupOpen(p) && dupOpen(p).textContent.includes('複製'), txt('footer', p));
      ok('duplicate button is enabled on clean line', dupOpen(p)?.disabled === false);
      await click(dupOpen(p), 'open duplicate');
      let d = await waitFor(() => dupDialog(panel()), 'duplicate dialog');
      ok('duplicate dialog is a modal alertdialog', d.getAttribute('role') === 'alertdialog' && d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '行を複製');
      ok('clean line opens options stage', d.dataset.stage === 'options');
      ok('appearance defaults on', JSON.stringify(optsChecked(d)) === JSON.stringify({appearance: true, voice: false, direction: false, se: false}), JSON.stringify(optsChecked(d)));
      ok('voice available on adopted-audio line', optsDisabled(d).voice === false);
      ok('direction unavailable without line-only direction', optsDisabled(d).direction === true);
      ok('se unavailable on line without starting SE', optsDisabled(d).se === true);
      ok('reading/acting are not offered as options', d.querySelectorAll('input[type=checkbox]').length === 4 && ![...d.querySelectorAll('label')].some(l => /読み上げ文|演技/.test(l.textContent)), d.textContent);
      ok('speaker and text always copied is stated', d.textContent.includes('話者') && d.textContent.includes('本文') && d.textContent.includes('常に'));
      ok('unsupported reading and acting are explained', d.textContent.includes('読み上げ文') && d.textContent.includes('演技') && d.textContent.includes('テイク'));
      ok('excluded fields are explained', ['登場', '退場', '入れ替え', '場面', 'CG', 'BGM', '環境音', 'メモ'].every(w => d.textContent.includes(w)), d.textContent);
      ok('continuous ranges explained as carried, not duplicated', d.textContent.includes('連続') && d.textContent.includes('複製されず') && d.textContent.includes('引き継'), d.textContent);
      await click(d.querySelector('[data-dup-cancel]'), 'cancel duplicate');
      await sleep(60);
      ok('cancel closes dialog and keeps editor open', !dupDialog() && panel()?.open === true);
      ok('cancel never calls store', stub.calls.length === 0);

      await click(dupOpen(panel()), 'open duplicate for escape');
      await waitFor(() => dupDialog(panel()), 'duplicate dialog again');
      escape();
      await sleep(60);
      ok('Escape closes duplicate dialog only', !dupDialog() && panel()?.open === true && !panel()?.querySelector('[role="alertdialog"][aria-label="未保存の変更"]'));
      ok('Escape cancel never calls store', stub.calls.length === 0);

      lineSpan(4).click();
      await sleep(70);
      await click(dupOpen(panel()), 'open duplicate on line 5');
      d = await waitFor(() => dupDialog(panel()), 'duplicate dialog line 5');
      ok('SE starting here becomes available on line 5', optsDisabled(d).se === false && optsChecked(d).se === false);
      ok('SE label shows count for line 5', /効果音.*1/.test(d.textContent), d.textContent);
      await click(d.querySelector('[data-dup-cancel]'), 'cancel line 5');

      lineSpan(6).click();
      await sleep(70);
      await click(dupOpen(panel()), 'open duplicate on line 7');
      d = await waitFor(() => dupDialog(panel()), 'duplicate dialog line 7');
      ok('SE anchored to the selected line is offered even with before timing', optsDisabled(d).se === false && optsChecked(d).se === false, d.textContent);
      await click(d.querySelector('[data-dup-cancel]'), 'cancel line 7');

      // ---------- dirty: must save first, cancel/Escape keep draft, options after save ----------
      lineSpan(1).click();
      await sleep(70);
      const orig1 = lines0[1].text;
      const draft1 = orig1 + '（複製前）';
      setTextarea(ta(), draft1);
      await sleep(70);
      ok('draft makes editor dirty before duplication', panel()?.dataset.dirty === 'true' && ta().value === draft1);
      await click(dupOpen(panel()), 'open duplicate while dirty');
      d = await waitFor(() => dupDialog(panel()), 'dirty duplicate dialog');
      ok('dirty line requires saving first', d.dataset.stage === 'save-needed' && d.textContent.includes('未保存') && d.textContent.includes('保存') && d.querySelectorAll('input[type=checkbox]').length === 0);
      await click(d.querySelector('[data-dup-cancel]'), 'cancel save-needed');
      await sleep(60);
      ok('cancel on save-needed keeps draft untouched', !dupDialog() && ta().value === draft1 && panel()?.dataset.dirty === 'true' && stub.calls.length === 0);
      await click(dupOpen(panel()), 'open duplicate while dirty again');
      await waitFor(() => dupDialog(panel()), 'dirty duplicate dialog again');
      escape();
      await sleep(60);
      ok('Escape on save-needed keeps draft untouched', !dupDialog() && ta().value === draft1 && panel()?.dataset.dirty === 'true' && stub.calls.length === 0);
      await click(dupOpen(panel()), 'open duplicate while dirty third');
      d = await waitFor(() => dupDialog(panel()), 'dirty duplicate dialog third');
      await click(d.querySelector('[data-dup-save]'), 'save then options');
      d = await waitFor(() => { const el = dupDialog(panel()); return el?.dataset.stage === 'options' ? el : null; }, 'options after save');
      const saved1 = await dbLine(id, 1);
      ok('save before duplicate persists the draft', saved1.text === draft1 && typeof saved1.lineId === 'string' && saved1.lineId.length > 0, JSON.stringify(saved1));
      ok('after save editor stays open and clean', panel()?.open === true && panel()?.dataset.dirty === 'false' && ta().value === draft1);
      await click(cb(d, 'appearance'), 'uncheck appearance');
      await click(cb(d, 'voice'), 'check voice');
      await sleep(40);
      const selectedOpts = optsChecked(d);
      ok('option toggles update', selectedOpts.appearance === false && selectedOpts.voice === true, JSON.stringify(selectedOpts));
      await click(d.querySelector('[data-dup-confirm]'), 'confirm duplicate');
      await waitFor(() => !dupDialog(), 'duplicate dialog closes after success');
      await waitFor(() => panel()?.dataset.line === '2' && panel()?.dataset.lines === String(lines0.length + 1), 'duplicate selected', 5000);
      ok('store called once at selected index', stub.calls.length === 1 && stub.calls[0].index === 1, JSON.stringify(stub.calls));
      ok('store receives exact options with reading false', JSON.stringify(stub.calls[0].options) === JSON.stringify({appearance: false, reading: false, voice: true, direction: false, se: false}), JSON.stringify(stub.calls[0]?.options));
      ok('duplicated line is selected after success', panel()?.dataset.line === '2' && useScriptNav.getState().index === 2, String(panel()?.dataset.line));
      ok('selection highlight follows duplicate', document.querySelector('.byobu-chat-scroll [data-line="2"]')?.dataset.scriptSelected === 'true');
      ok('textarea follows selected duplicate', ta().value === draft1 && txt('[data-line-info]', panel())?.includes('3 / ' + (lines0.length + 1)));
      ok('draft state reset after success', panel()?.dataset.dirty === 'false' && panel()?.querySelector('[data-script-save]')?.disabled === true);
      ok('history reset after success', panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-redo]')?.disabled === true);
    } finally {
      stub.restore();
    }
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exerciseOptionsAndErrors(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated dupui284 origin http://localhost:4184');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    let active = await importFixture(fixtureUrl);
    let id = active.id;
    // Add a line-only direction to line 5 (index 4) to test the direction option.
    await db.transaction('rw', db.cartridges, async () => {
      const row = await db.cartridges.get(id);
      row.card.data.extensions.byobu.book = {
        base: {}, scenes: {}, lines: {4: {changes: {actors: {rubi: {x: 30}}}}},
      };
      await db.cartridges.put(row);
    });
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => { const st = useViewerStore.getState(); return !st.loading && st.activeCartridge?.card.data.extensions.byobu.book?.lines?.[4]; }, 'cartridge reloaded with book');
    await sleep(200);
    if (panel()) { await click(panel().querySelector('button[aria-label="台本編集を閉じる"]'), 'close before reopen'); await sleep(80); }
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const stub = installStub();
    try {
      let p = await openEditor();
      lineSpan(4).click();
      await sleep(70);
      await click(dupOpen(p), 'open duplicate line 5 with direction');
      let d = await waitFor(() => dupDialog(panel()), 'duplicate dialog options');
      ok('line-only direction becomes available', optsDisabled(d).direction === false && optsChecked(d).direction === false);
      ok('SE option available with direction', optsDisabled(d).se === false);
      await click(cb(d, 'direction'), 'check direction');
      await click(cb(d, 'se'), 'check se');
      await sleep(40);
      await click(d.querySelector('[data-dup-confirm]'), 'confirm options');
      await waitFor(() => !dupDialog(), 'dialog closes after options success');
      await waitFor(() => panel()?.dataset.line === '5', 'select duplicate line 6', 5000);
      ok('direction and se flags passed true', JSON.stringify(stub.calls[0]?.options) === JSON.stringify({appearance: true, reading: false, voice: false, direction: true, se: true}), JSON.stringify(stub.calls[0]));
      ok('duplicate line selected on line 6', panel()?.dataset.line === '5' && useScriptNav.getState().index === 5);

      // Failure keeps dialog open, shows error, does not change selection.
      stub.setMode('fail');
      stub.calls.length = 0;
      await click(dupOpen(panel()), 'open duplicate for failure');
      d = await waitFor(() => dupDialog(panel()), 'duplicate dialog failure');
      await click(d.querySelector('[data-dup-confirm]'), 'confirm failing duplicate');
      await waitFor(() => dupDialog(panel())?.querySelector('[role="alert"]')?.textContent?.includes('複製テスト失敗'), 'duplicate error shown');
      ok('failed duplicate keeps dialog open with error', !!dupDialog(panel()) && dupDialog(panel()).dataset.stage === 'options');
      ok('failed duplicate keeps selection and line count', panel()?.dataset.line === '5' && panel()?.dataset.lines === String(active.card.data.extensions.byobu.lines.length + 1));
      ok('failed duplicate does not close editor', panel()?.open === true);
      stub.setMode('success');
      await click(dupDialog(panel()).querySelector('[data-dup-cancel]'), 'cancel after failure');
      await sleep(50);

      // Missing store method is reported clearly.
      useViewerStore.setState({duplicateScriptLine: undefined});
      await click(dupOpen(panel()), 'open duplicate missing store');
      d = await waitFor(() => dupDialog(panel()), 'duplicate dialog missing');
      await click(d.querySelector('[data-dup-confirm]'), 'confirm missing method');
      await waitFor(() => dupDialog(panel())?.querySelector('[role="alert"]')?.textContent?.includes('利用できません'), 'missing method error');
      ok('missing store method stays in dialog and explains', !!dupDialog(panel()) && dupDialog(panel()).querySelector('[role="alert"]')?.textContent.includes('複製'));
      await click(dupDialog(panel()).querySelector('[data-dup-cancel]'), 'cancel missing');
      await sleep(40);

      // Double click while pending calls store once and shows busy state.
      const busyStub = installStub('pending');
      try {
        const beforeCalls = busyStub.calls.length;
        await click(dupOpen(panel()), 'open duplicate pending');
        d = await waitFor(() => dupDialog(panel()), 'duplicate dialog pending');
        const confirm = d.querySelector('[data-dup-confirm]');
        confirm.click();
        confirm.click();
        await sleep(60);
        ok('confirm double click calls duplicate once', busyStub.calls.length - beforeCalls === 1, String(busyStub.calls.length - beforeCalls));
        ok('busy confirm is disabled and labeled 複製中', dupDialog(panel())?.querySelector('[data-dup-confirm]')?.disabled === true && dupDialog(panel())?.querySelector('[data-dup-confirm]')?.textContent.includes('複製中'));
        escape();
        await sleep(50);
        ok('Escape is ignored while duplicate is pending', !!dupDialog(panel()));
        busyStub.resolvePending();
        await waitFor(() => !dupDialog(), 'pending duplicate closes');
        await waitFor(() => panel()?.dataset.line === '6', 'pending duplicate selects line 7', 5000);
        ok('pending duplicate selects new line', panel()?.dataset.line === '6');
      } finally {
        busyStub.restore();
      }
    } finally {
      stub.restore();
    }

    // Voice option unavailable when the line has no adopted audio.
    await resetApp();
    active = await importFixture(fixtureUrl);
    id = active.id;
    await db.transaction('rw', db.cartridges, async () => {
      const row = await db.cartridges.get(id);
      delete row.card.data.extensions.byobu.lines[0].audioParts;
      await db.cartridges.put(row);
    });
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => { const st = useViewerStore.getState(); return !st.loading && !st.activeCartridge?.card.data.extensions.byobu.lines[0].audioParts; }, 'cartridge reloaded without audio');
    await sleep(200);
    if (panel()) { await click(panel().querySelector('button[aria-label="台本編集を閉じる"]'), 'close before voice check'); await sleep(80); }
    const voiceStub = installStub();
    try {
      const p2 = await openEditor();
      await click(dupOpen(p2), 'open duplicate no audio');
      const d2 = await waitFor(() => dupDialog(panel()), 'duplicate dialog no audio');
      ok('voice option disabled when no adopted audio', optsDisabled(d2).voice === true && optsChecked(d2).voice === false);
      ok('voice disabled label explains absence', /音声.*(ありません|なし)/.test(d2.textContent), d2.textContent);
      await click(d2.querySelector('[data-dup-confirm]'), 'confirm no audio');
      await waitFor(() => !dupDialog(), 'dialog closes after no audio success');
      ok('disabled voice still sends voice false', voiceStub.calls[0]?.options?.voice === false && voiceStub.calls[0]?.options?.reading === false, JSON.stringify(voiceStub.calls[0]));
    } finally {
      voiceStub.restore();
    }

    // Saving dirty changes before duplication can fail; the draft must stay and the dialog must not proceed.
    await resetApp();
    active = await importFixture(fixtureUrl);
    id = active.id;
    const saveFailStub = installStub();
    try {
      const p3 = await openEditor();
      await click(dupOpen(p3), 'open duplicate for save failure');
      const d3 = await waitFor(() => dupDialog(panel()), 'duplicate dialog save failure');
      await click(d3.querySelector('[data-dup-cancel]'), 'cancel save failure setup');
      await sleep(40);
      const ta3 = panel().querySelector('textarea[aria-label="本文"]');
      const orig3 = ta3.value;
      setTextarea(ta3, orig3 + '（保存失敗）');
      await sleep(60);
      const realSave = useViewerStore.getState().saveScriptText;
      useViewerStore.setState({saveScriptText: async () => { throw Error('保存テスト失敗'); }});
      await click(dupOpen(panel()), 'open duplicate dirty save failure');
      let dFail = await waitFor(() => dupDialog(panel()), 'dirty duplicate dialog save failure');
      await click(dFail.querySelector('[data-dup-save]'), 'save failing before duplicate');
      await waitFor(() => dupDialog(panel())?.querySelector('[role="alert"]')?.textContent?.includes('保存テスト失敗'), 'save failure error in duplicate dialog');
      dFail = dupDialog(panel());
      ok('failed save stays in save-needed stage', dFail?.dataset.stage === 'save-needed');
      ok('failed save keeps draft and dirty editor', panel()?.dataset.dirty === 'true' && panel().querySelector('textarea[aria-label="本文"]').value === orig3 + '（保存失敗）');
      ok('failed save never calls duplicate', saveFailStub.calls.length === 0);
      useViewerStore.setState({saveScriptText: realSave});
      await click(dFail.querySelector('[data-dup-save]'), 'retry save before duplicate');
      await waitFor(() => dupDialog(panel())?.dataset.stage === 'options', 'options after retry save');
      ok('retry save advances to options', dupDialog(panel())?.dataset.stage === 'options');
      await click(dupDialog(panel()).querySelector('[data-dup-cancel]'), 'cancel retry save');
    } finally {
      saveFailStub.restore();
    }
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated dupui284 origin http://localhost:4184');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const lines0 = active.card.data.extensions.byobu.lines;
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    const stub = installStub();
    try {
      let p = await openEditor();
      ok('mobile editor opens as bottom sheet', p.open === true && getComputedStyle(p).position === 'fixed');
      const openBtn = dupOpen(p);
      ok('mobile footer exposes 行を複製', !!openBtn && openBtn.textContent.includes('複製'));
      const btnRect = openBtn?.getBoundingClientRect();
      ok('mobile duplicate button is inside viewport', !!btnRect && btnRect.left >= 0 && btnRect.right <= innerWidth + 1 && btnRect.top >= 0 && btnRect.bottom <= innerHeight + 1, JSON.stringify(btnRect));
      await click(openBtn, 'mobile open duplicate');
      let d = await waitFor(() => dupDialog(panel()), 'mobile duplicate dialog');
      const rect = d.querySelector('div')?.getBoundingClientRect() ?? d.getBoundingClientRect();
      ok('mobile duplicate dialog fits viewport', rect.left >= -1 && rect.right <= innerWidth + 1 && rect.top >= -1 && rect.bottom <= innerHeight + 1, JSON.stringify({l: rect.left, r: rect.right, t: rect.top, b: rect.bottom, w: innerWidth, h: innerHeight}));
      const inner = d.querySelector('div');
      ok('mobile duplicate dialog has no horizontal overflow', inner.scrollWidth <= inner.clientWidth + 1, `${inner.scrollWidth}/${inner.clientWidth}`);
      const labels = [...d.querySelectorAll('.script-dup-options label')];
      ok('mobile option rows are touch sized', labels.length === 4 && labels.every(l => l.getBoundingClientRect().height >= 34), JSON.stringify(labels.map(l => l.getBoundingClientRect().height)));
      const cancelBtn = d.querySelector('[data-dup-cancel]');
      const confirmBtn = d.querySelector('[data-dup-confirm]');
      for (const [name, b] of [['cancel', cancelBtn], ['confirm', confirmBtn]]) {
        const r = b.getBoundingClientRect();
        ok(`mobile ${name} button reachable`, r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1, JSON.stringify(r));
      }
      await click(cancelBtn, 'mobile cancel');
      await sleep(60);
      ok('mobile cancel closes duplicate dialog', !dupDialog() && panel()?.open === true);

      // Dirty flow on mobile: save first, then confirm, then select duplicate.
      lineSpan(1).click();
      await sleep(70);
      const orig = lines0[1].text;
      const draft = orig + '（携帯複製）';
      setTextarea(ta(), draft);
      await sleep(60);
      await click(dupOpen(panel()), 'mobile open duplicate dirty');
      d = await waitFor(() => dupDialog(panel()), 'mobile dirty duplicate dialog');
      ok('mobile dirty line requires save first', d.dataset.stage === 'save-needed');
      await click(d.querySelector('[data-dup-cancel]'), 'mobile cancel dirty duplicate');
      await sleep(50);
      ok('mobile cancel keeps draft', ta().value === draft && panel()?.dataset.dirty === 'true');
      await click(dupOpen(panel()), 'mobile open duplicate dirty again');
      d = await waitFor(() => dupDialog(panel()), 'mobile dirty duplicate dialog again');
      await click(d.querySelector('[data-dup-save]'), 'mobile save then options');
      d = await waitFor(() => { const el = dupDialog(panel()); return el?.dataset.stage === 'options' ? el : null; }, 'mobile options after save');
      ok('mobile saved draft and options shown', (await dbLine(active.id, 1)).text === draft && panel()?.dataset.dirty === 'false');
      const dRect = d.querySelector('div').getBoundingClientRect();
      ok('mobile options dialog still fits viewport after save', dRect.left >= -1 && dRect.right <= innerWidth + 1 && dRect.top >= -1 && dRect.bottom <= innerHeight + 1);
      await click(d.querySelector('[data-dup-confirm]'), 'mobile confirm duplicate');
      await waitFor(() => !dupDialog(), 'mobile duplicate dialog closes');
      await waitFor(() => panel()?.dataset.line === '2', 'mobile selects duplicate', 5000);
      ok('mobile selects duplicated line', panel()?.dataset.line === '2' && useScriptNav.getState().index === 2);
      ok('mobile resets drafts and history', panel()?.dataset.dirty === 'false' && ta().value === draft && panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-redo]')?.disabled === true);
      ok('mobile options default as expected', JSON.stringify(stub.calls[0]?.options) === JSON.stringify({appearance: true, reading: false, voice: false, direction: false, se: false}), JSON.stringify(stub.calls[0]?.options));
    } finally {
      stub.restore();
    }
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed};
}

// Real store integration is checked only when the store method has landed.
export async function exerciseIntegration(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated dupui284 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    const real = useViewerStore.getState().duplicateScriptLine;
    if (typeof real !== 'function') {
      notes.push('store duplicateScriptLine not available yet; UI covered with a stub');
      return {failed, notes};
    }
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = active.card.data.extensions.byobu.lines;
    const sounds0 = structuredClone(active.card.data.extensions.byobu.sounds ?? []);
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    const p = await openEditor();
    lineSpan(6).click(); // line 7: expression + audio + enter/reaction + art + SE starting here
    await sleep(80);
    await click(dupOpen(p), 'integration open duplicate');
    const d = await waitFor(() => dupDialog(panel()), 'integration duplicate dialog');
    ok('integration defaults', JSON.stringify(optsChecked(d)) === JSON.stringify({appearance: true, voice: false, direction: false, se: false}), JSON.stringify(optsChecked(d)));
    await click(d.querySelector('[data-dup-confirm]'), 'integration confirm');
    await waitFor(() => !dupDialog(), 'integration dialog closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines.length === lines0.length + 1, 'integration line inserted', 15000);
    await waitFor(() => panel()?.dataset.line === '7', 'integration selects duplicate', 5000);
    const script = await dbScript(id);
    const lines = script.lines;
    const old = lines[6];
    const dup = lines[7];
    ok('integration inserts one line after selected', lines.length === lines0.length + 1 && old.text === lines0[6].text && dup.speaker === lines0[6].speaker && dup.text === lines0[6].text);
    ok('integration gives duplicate a new unique lineId', typeof dup.lineId === 'string' && dup.lineId.length > 0 && dup.lineId !== old.lineId && new Set(lines.map(l => l.lineId)).size === lines.length, JSON.stringify({old: old.lineId, dup: dup.lineId}));
    ok('integration copies appearance by default', dup.expression === lines0[6].expression);
    ok('integration excludes entrance/exit/replace/reaction/art', dup.enter === undefined && dup.exit === undefined && dup.replace === undefined && dup.reaction === undefined && dup.art === undefined, JSON.stringify(dup));
    ok('integration excludes unselected audio/direction/se', dup.audioParts === undefined && !dup.reading && !dup.voice);
    ok('integration keeps original line content', old.speaker === lines0[6].speaker && old.text === lines0[6].text && old.expression === lines0[6].expression && typeof old.lineId === 'string' && old.lineId !== dup.lineId);
    const sounds = script.sounds ?? [];
    ok('integration never duplicates BGM/ambient/SE entries', sounds.length === sounds0.length, JSON.stringify(sounds));
    ok('integration keeps BGM and ambient unique', sounds.filter(s => s.kind === 'bgm').length === 1 && sounds.filter(s => s.kind === 'ambient').length === 1);
    ok('integration keeps sound ranges valid for new line count', sounds.every(s => s.start >= 1 && s.end >= s.start && s.end <= lines.length), JSON.stringify(sounds));
    ok('integration resets drafts/history after real duplicate', panel()?.dataset.dirty === 'false' && panel()?.querySelector('[data-undo]')?.disabled === true && panel()?.querySelector('[data-redo]')?.disabled === true);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

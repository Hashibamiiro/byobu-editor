// Isolated browser checks for the Japanese 台本 editor (localhost:4184, fresh profile only).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {useEditorControls} from '/src/store/editorControls.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {normalizeTTS} from '/src/core/ttsText.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 12000) {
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
function setTextarea(el, value) {
  if (!el) throw Error('textarea missing');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', {bubbles: true}));
}
async function click(el, label = 'element') {
  if (!el) throw Error('missing: ' + label);
  el.click();
  await sleep(35);
}
function dragPanel(dx, dy) {
  const p = panel();
  const handle = p.querySelector('.script-handle');
  const r = handle.getBoundingClientRect();
  const x = r.left + Math.min(48, r.width / 2);
  const y = r.top + r.height / 2;
  const opts = (cx, cy, buttons = 1) => ({
    bubbles: true, cancelable: true, composed: true,
    pointerId: 17, pointerType: 'mouse', isPrimary: true, button: 0, buttons,
    clientX: cx, clientY: cy,
  });
  handle.dispatchEvent(new PointerEvent('pointerdown', opts(x, y)));
  handle.dispatchEvent(new PointerEvent('pointermove', opts(x + dx, y + dy)));
  handle.dispatchEvent(new PointerEvent('pointerup', opts(x + dx, y + dy, 0)));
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

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated script283 origin http://localhost:4184');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = active.card.data.extensions.byobu.lines;
    const cast = active.card.data.extensions.byobu.cast;
    const lineName = i => cast[lines0[i].speaker]?.name ?? lines0[i].speaker;
    const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');

    // ---------- toolbar icon toggle ----------
    const openBtn = barBtn('台本');
    ok('toolbar has 台本 toggle', !!openBtn, 'missing');
    if (!openBtn) return failed;
    ok('台本 uses script icon', openBtn.querySelector('svg')?.dataset.icon === 'script');
    ok('台本 starts collapsed', openBtn.getAttribute('aria-expanded') === 'false');
    ok('no script panel before open', !panel());
    await click(openBtn, '台本 open');
    let p = await waitFor(() => panel(), 'script panel opens');
    await sleep(130);
    ok('panel is an open dialog', p.open === true && p.getAttribute('aria-label') === '台本編集');
    ok('toolbar reflects expanded state', barBtn('台本')?.getAttribute('aria-expanded') === 'true');
    ok('panel is independent of the left pane', !p.closest('.byobu-left') && p.parentElement?.id === 'root');
    ok('panel starts on current line', p.dataset.line === '0' && p.dataset.lines === String(lines0.length), `${p.dataset.line}/${p.dataset.lines}`);
    ok('header names line and speaker', txt('[data-line-info]', p).includes(`1 / ${lines0.length}`) && txt('[data-line-info]', p).includes(lineName(0)), txt('[data-line-info]', p));
    ok('textarea holds original text', ta(p)?.value === lines0[0].text);
    ok('panel edits text only', p.querySelectorAll('select').length === 0 && p.querySelectorAll('textarea').length === 1 && p.querySelectorAll('input').length === 0);
    ok('clean panel is not dirty', p.dataset.dirty === 'false' && p.querySelector('[data-script-save]')?.disabled === true);
    ok('scope note states text-only edits', txt('[data-scope-note]', p).includes('本文のみ'));

    // ---------- desktop placement / drag / reset / minimize ----------
    const pane = document.querySelector('.byobu-right').getBoundingClientRect();
    const r0 = p.getBoundingClientRect();
    ok('desktop panel sits over the art pane', r0.left >= pane.left - 2 && r0.right <= pane.right + 2, JSON.stringify({l: r0.left, rt: r0.right, pl: pane.left, pr: pane.right}));
    ok('desktop panel inside viewport', r0.left >= 0 && r0.top >= 0 && r0.right <= innerWidth + 1 && r0.bottom <= innerHeight + 1);
    dragPanel(-64, 32);
    await sleep(70);
    const r1 = p.getBoundingClientRect();
    ok('desktop panel drags by header', Math.abs((r1.left - r0.left) + 64) <= 2 && Math.abs((r1.top - r0.top) - 32) <= 2, `${r1.left - r0.left},${r1.top - r0.top}`);
    await click(p.querySelector('button[aria-label="位置を戻す"]'), 'reset position');
    await sleep(90);
    const r2 = p.getBoundingClientRect();
    ok('reset returns panel to art pane center', Math.abs(r2.left - r0.left) <= 2 && Math.abs(r2.top - r0.top) <= 2, `${r2.left},${r2.top} vs ${r0.left},${r0.top}`);
    await click(p.querySelector('button[aria-label="最小化"]'), 'minimize');
    await sleep(70);
    ok('minimize collapses to header', p.classList.contains('minimized') && ta(p).getClientRects().length === 0 && !!p.querySelector('button[aria-label="元に戻す"]'));
    const mr = p.getBoundingClientRect();
    ok('minimized panel stays in viewport', mr.left >= 0 && mr.top >= 0 && mr.right <= innerWidth + 1 && mr.bottom <= innerHeight + 1);
    await click(p.querySelector('button[aria-label="元に戻す"]'), 'restore');
    await sleep(70);
    ok('restore reopens body', !p.classList.contains('minimized') && ta(p).getClientRects().length > 0);
    await click(barBtn('台本'), '台本 toggle close');
    await sleep(90);
    ok('toolbar toggle closes the clean panel', !panel() && barBtn('台本')?.getAttribute('aria-expanded') === 'false');
    await click(barBtn('台本'), '台本 toggle reopen');
    p = await waitFor(() => panel(), 'panel reopens after toggle');
    await sleep(110);

    // ---------- transcript selection (no playback) ----------
    lineSpan(2).click();
    await sleep(70);
    ok('transcript click selects line 3', p.dataset.line === '2' && useScriptNav.getState().index === 2, p.dataset.line);
    ok('selected line is highlighted', document.querySelector('.byobu-chat-scroll [data-line="2"]')?.dataset.scriptSelected === 'true');
    ok('selection does not play', useViewerStore.getState().castTurn === undefined, JSON.stringify(useViewerStore.getState().castTurn ?? null));
    ok('selection does not move position', useViewerStore.getState().stagePosition === undefined);
    ok('selection does not start audio', ttsClient.generating === false && ttsClient.loadingAudio === false);
    ok('textarea follows selection', ta(p).value === lines0[2].text && txt('[data-line-info]', p).includes(`3 / ${lines0.length}`));
    lineSpan(3).dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true}));
    await sleep(70);
    ok('double click does not play while editing', useViewerStore.getState().castTurn === undefined);

    // ---------- draft / preview / undo / redo ----------
    lineSpan(0).click();
    await sleep(60);
    const original0 = lines0[0].text;
    const draft0 = original0 + '（草案）';
    setTextarea(ta(p), draft0);
    await sleep(70);
    ok('draft marks panel dirty', p.dataset.dirty === 'true' && p.querySelector('[data-script-save]')?.disabled === false);
    ok('preview follows draft', txt('[data-preview-line]', p).includes(draft0), txt('[data-preview-line]', p));
    ok('reading preview is shown', txt('[data-preview-reading]', p).length > 0);
    ok('transcript keeps saved text until save', lineSpan(0).textContent.includes(original0) && !lineSpan(0).textContent.includes('草案'));
    ok('undo available, redo not yet', p.querySelector('[data-undo]')?.disabled === false && p.querySelector('[data-redo]')?.disabled === true);
    await click(p.querySelector('[data-undo]'), 'undo');
    await sleep(50);
    ok('undo restores draft', ta(p).value === original0 && p.dataset.dirty === 'false' && p.querySelector('[data-script-save]').disabled === true && !txt('[data-preview-line]', p).includes('草案'));
    await click(p.querySelector('[data-redo]'), 'redo');
    await sleep(50);
    ok('redo reapplies draft', ta(p).value === draft0 && p.dataset.dirty === 'true' && txt('[data-preview-line]', p).includes(draft0));
    ta(p).focus();
    ta(p).dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true, cancelable: true}));
    await sleep(50);
    ok('Ctrl+Z undoes', ta(p).value === original0);
    ta(p).dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true}));
    await sleep(50);
    ok('Ctrl+Shift+Z redoes', ta(p).value === draft0);

    // ---------- dirty guard when navigating to another editor ----------
    await click(barBtn('台本'), '台本 toggle while dirty');
    await sleep(80);
    const toggleGuard = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    ok('dirty toolbar toggle opens close guard', !!toggleGuard && txt('[data-confirm-save]', toggleGuard) === '保存して閉じる' && txt('[data-confirm-discard]', toggleGuard) === '保存せず閉じる');
    await click(toggleGuard?.querySelector('[data-confirm-cancel]'), 'cancel toggle guard');
    await sleep(60);
    ok('cancel keeps panel open and dirty', p.open === true && p.dataset.dirty === 'true' && barBtn('台本')?.getAttribute('aria-expanded') === 'true');
    await click(barBtn('音響'), '音響 while dirty');
    await sleep(80);
    let confirm = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    ok('dirty navigation opens guard', !!confirm && p.open === true);
    ok('guard blocks sound editor', !document.querySelector('.sound-editor'));
    await click(confirm?.querySelector('[data-confirm-cancel]'), 'confirm cancel');
    await sleep(60);
    ok('guard cancel keeps editing', !p.querySelector('[role="alertdialog"]') && p.dataset.dirty === 'true' && ta(p).value === draft0 && !document.querySelector('.sound-editor'));
    await click(barBtn('音響'), '音響 while dirty again');
    await sleep(60);
    confirm = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    ok('navigation guard offers save/discard', txt('[data-confirm-save]', confirm) === '保存して移動' && txt('[data-confirm-discard]', confirm) === '保存せず移動');
    await click(confirm?.querySelector('[data-confirm-discard]'), 'confirm discard');
    await waitFor(() => !panel(), 'panel closes on discard');
    await waitFor(() => !!useEditorControls.getState().sound, 'sound editor ready after discard', 15000);
    ok('discard leaves DB unchanged', (await dbLine(id, 0)).text === original0 && (await dbLine(id, 0)).lineId === undefined);
    useEditorControls.getState().sound?.();
    await waitFor(() => !useEditorControls.getState().sound, 'sound editor closes');

    // ---------- save from guard, then open the other editor ----------
    await click(barBtn('台本'), '台本 reopen');
    const saved0 = original0 + '（保存）';
    p = await waitFor(() => panel(), 'panel reopens');
    await sleep(110);
    ok('discarded draft is gone', ta(p).value === original0 && p.dataset.dirty === 'false');
    setTextarea(ta(p), saved0);
    await sleep(60);
    await click(barBtn('音響'), '音響 to save and move');
    await sleep(70);
    confirm = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    await click(confirm?.querySelector('[data-confirm-save]'), 'confirm save and move');
    await waitFor(() => !panel(), 'panel closes after save');
    await waitFor(() => !!useEditorControls.getState().sound, 'sound editor ready after save', 15000);
    await sleep(120);
    const row0 = await dbLine(id, 0);
    ok('save persists edited text', row0.text === saved0, row0.text);
    ok('save adds a lineId', typeof row0.lineId === 'string' && row0.lineId.length > 0);
    ok('save records pending voice review', row0.voiceReview?.status === 'pending' && row0.voiceReview?.originalText === original0, JSON.stringify(row0.voiceReview));
    ok('save keeps existing audio parts', Array.isArray(row0.audioParts) && row0.audioParts.length > 0);
    const allAfter = (await db.cartridges.get(id)).card.data.extensions.byobu.lines;
    ok('edit keeps line count and speakers', allAfter.length === lines0.length && allAfter.every((l, i) => l.speaker === lines0[i].speaker));
    ok('edit leaves other lines untouched', allAfter.every((l, i) => i === 0 || l.text === lines0[i].text));
    ok('all lines have fixed ids', allAfter.every(l => typeof l.lineId === 'string' && l.lineId.length > 0));
    ok('store active cartridge updated', useViewerStore.getState().activeCartridge?.card.data.extensions.byobu.lines[0].text === saved0);
    useEditorControls.getState().sound?.();
    await waitFor(() => !useEditorControls.getState().sound, 'sound editor closes');
    await sleep(120);
    ok('transcript shows saved text', lineSpan(0).textContent.includes(saved0));

    // ---------- mismatch review: compare and keep ----------
    await click(barBtn('台本'), '台本 reopen for review');
    p = await waitFor(() => panel(), 'panel reopens for review');
    await sleep(110);
    ok('review section compares saved original and current', p.querySelector('[data-review]')?.dataset.status === 'pending' && txt('[data-review-original]', p) === original0 && txt('[data-review-current]', p) === saved0, txt('[data-review]', p));
    ok('header counts pending reviews', Number(p.dataset.reviewCount) >= 1 && txt('[data-line-info]', p).includes('要確認'));
    ok('take guide offered without generating', !!p.querySelector('[data-take-guide]') && txt('[data-take-guide]', p).includes('自動生成されません'));
    await click(p.querySelector('[data-voice-keep]'), 'voice keep');
    await sleep(60);
    ok('keep marks decision dirty', p.querySelector('[data-voice-keep]')?.getAttribute('aria-pressed') === 'true' && p.dataset.dirty === 'true');
    await click(p.querySelector('[data-script-save]'), 'save keep');
    await waitFor(() => !panel(), 'panel closes after keep save');
    const kept = await dbLine(id, 0);
    ok('keep persisted', kept.voiceReview?.status === 'keep' && kept.voiceReview?.originalText === original0 && kept.voiceReview?.reviewedText === saved0, JSON.stringify(kept.voiceReview));
    ok('keep retains audio', Array.isArray(kept.audioParts) && kept.audioParts.length > 0 && !(kept.detachedAudioParts?.length > 0));

    // ---------- mismatch review: detach ----------
    await click(barBtn('台本'), '台本 reopen for detach');
    p = await waitFor(() => panel(), 'panel reopens for detach');
    await sleep(100);
    lineSpan(1).click();
    await sleep(70);
    const orig1 = lines0[1].text;
    const new1 = orig1 + '（解除）';
    setTextarea(ta(p), new1);
    await sleep(70);
    ok('review compares saved and current for line 2', p.querySelector('[data-review]')?.dataset.status === 'pending' && txt('[data-review-original]', p) === orig1 && txt('[data-review-current]', p) === new1);
    await click(p.querySelector('[data-voice-detach]'), 'voice detach');
    await sleep(60);
    await click(p.querySelector('[data-script-save]'), 'save detach');
    await waitFor(() => !panel(), 'panel closes after detach save');
    const det = await dbLine(id, 1);
    ok('detach persisted', det.text === new1 && det.voiceReview?.status === 'detach' && det.voiceReview?.originalText === orig1, JSON.stringify({text: det.text, vr: det.voiceReview}));
    ok('detach stores audio in detachedAudioParts', Array.isArray(det.detachedAudioParts) && det.detachedAudioParts.includes(lines0[1].audioParts[0]) && !(det.audioParts?.length > 0), JSON.stringify({a: det.audioParts, d: det.detachedAudioParts}));

    // ---------- re-adopt detached audio (original text known) ----------
    await click(barBtn('台本'), '台本 reopen for readopt');
    p = await waitFor(() => panel(), 'panel reopens for readopt');
    await sleep(100);
    lineSpan(1).click();
    await sleep(70);
    ok('detached audio offers re-adopt', !!p.querySelector('[data-detached]') && txt('[data-detached]', p).includes('解除した音声') && txt('[data-detached-original]', p) === orig1, txt('[data-detached]', p));
    // Editing the detached line further blocks re-adoption until the original reading returns.
    setTextarea(ta(p), new1 + '（追加）');
    await sleep(70);
    ok('changed text blocks detached re-adopt', p.querySelector('[data-voice-readopt]')?.disabled === true && txt('[data-readopt-blocked]', p).includes('元の本文'));
    await click(p.querySelector('[data-undo]'), 'undo further edit');
    await sleep(70);
    ok('restoring the detached text re-enables re-adopt', p.querySelector('[data-voice-readopt]')?.disabled === false && !p.querySelector('[data-readopt-blocked]') && p.dataset.dirty === 'false');
    const confirms = [];
    const realConfirm = window.confirm;
    window.confirm = m => { confirms.push(String(m)); return true; };
    await click(p.querySelector('[data-voice-readopt]'), 'readopt known');
    await sleep(60);
    window.confirm = realConfirm;
    ok('known original re-adopts without confirm', confirms.length === 0 && p.querySelector('[data-voice-readopt]')?.getAttribute('aria-pressed') === 'true' && p.dataset.dirty === 'true', JSON.stringify(confirms));
    await click(p.querySelector('[data-script-save]'), 'save readopt');
    await waitFor(() => !panel(), 'panel closes after readopt save');
    const readopted = await dbLine(id, 1);
    ok('readopt restores original audio parts', JSON.stringify(readopted.audioParts) === JSON.stringify(lines0[1].audioParts) && !(readopted.detachedAudioParts?.length > 0), JSON.stringify({a: readopted.audioParts, d: readopted.detachedAudioParts}));

    // ---------- re-adopt with unknown original text requires confirmation ----------
    const unknownText = orig1 + '（不明）';
    await db.transaction('rw', db.cartridges, async () => {
      const row = await db.cartridges.get(id);
      const l = row.card.data.extensions.byobu.lines[1];
      l.text = unknownText;
      l.detachedAudioParts = [...lines0[1].audioParts];
      delete l.audioParts;
      delete l.voiceReview;
      await db.cartridges.put(row);
    });
    await useViewerStore.getState().selectCartridge(id);
    await waitFor(() => { const st = useViewerStore.getState(); return !st.loading && st.activeCartridge?.card.data.extensions.byobu.lines[1].text === unknownText; }, 'cartridge reloaded', 10000);
    await sleep(250);
    await click(barBtn('台本'), '台本 reopen unknown');
    p = await waitFor(() => panel(), 'panel reopens unknown');
    await sleep(100);
    lineSpan(1).click();
    await sleep(70);
    ok('unknown original text is called out', !!p.querySelector('[data-detached-unknown]') && txt('[data-detached-unknown]', p).includes('元の本文は不明'), txt('[data-detached]', p));
    let asked = '';
    const realConfirm2 = window.confirm;
    window.confirm = m => { asked = String(m); return false; };
    await click(p.querySelector('[data-voice-readopt]'), 'readopt unknown cancelled');
    await sleep(60);
    ok('unknown re-adopt asks for confirmation', asked.includes('元の本文が不明') && p.dataset.dirty === 'false' && p.querySelector('[data-voice-readopt]')?.getAttribute('aria-pressed') !== 'true', asked);
    window.confirm = () => true;
    await click(p.querySelector('[data-voice-readopt]'), 'readopt unknown confirmed');
    await sleep(60);
    window.confirm = realConfirm2;
    ok('confirmed unknown re-adopt marks keep', p.dataset.dirty === 'true' && p.querySelector('[data-voice-readopt]')?.getAttribute('aria-pressed') === 'true');
    await click(p.querySelector('[data-script-cancel]'), 'cancel dirty');
    await sleep(60);
    const gc = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    ok('close guard offers save/discard/cancel', !!gc && txt('[data-confirm-save]', gc) === '保存して閉じる' && txt('[data-confirm-discard]', gc) === '保存せず閉じる' && !!gc.querySelector('[data-confirm-cancel]'));
    await click(gc?.querySelector('[data-confirm-discard]'), 'discard close');
    await waitFor(() => !panel(), 'panel closes after discard');

    // ---------- Escape guard ----------
    await click(barBtn('台本'), '台本 reopen escape');
    p = await waitFor(() => panel(), 'panel reopens escape');
    await sleep(100);
    lineSpan(1).click();
    await sleep(60);
    const baseUnknown = ta(p).value;
    setTextarea(ta(p), baseUnknown + '（Esc）');
    await sleep(60);
    escape();
    await sleep(60);
    ok('Escape opens dirty guard', !!p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]'));
    escape();
    await sleep(60);
    ok('Escape cancels guard only', !p.querySelector('[role="alertdialog"]') && p.open === true && p.dataset.dirty === 'true');
    await click(p.querySelector('[data-script-cancel]'), 'cancel for escape test');
    await sleep(50);
    await click(p.querySelector('[data-confirm-discard]'), 'discard escape test');
    await waitFor(() => !panel(), 'panel closes after escape discard');

    // ---------- take editor guidance, never automatic generation ----------
    const ttsFetches = [];
    const realFetch = window.fetch;
    window.fetch = (...args) => {
      const u = typeof args[0] === 'string' ? args[0] : (args[0]?.url ?? '');
      if (u.includes('/v1/audio/speech')) ttsFetches.push(u);
      return realFetch(...args);
    };
    const takeRowsBefore = (await db.audio.where('owner').equals(id).toArray()).filter(r => r.key.startsWith('take:')).length;
    await click(barBtn('台本'), '台本 reopen for take guide');
    p = await waitFor(() => panel(), 'panel reopens for take guide');
    await sleep(100);
    lineSpan(2).click();
    await sleep(70);
    const orig2 = lines0[2].text;
    const new2 = orig2 + '（台本）';
    setTextarea(ta(p), new2);
    await sleep(70);
    ok('take guide explains manual generation', !!p.querySelector('[data-take-guide]') && txt('[data-take-guide]', p).includes('自動生成されません') && !!p.querySelector('[data-open-take]'));
    await click(p.querySelector('[data-script-save]'), 'save before take');
    await waitFor(() => !panel(), 'panel closes after saving text');
    await sleep(220);
    ok('saving text never calls TTS', ttsFetches.length === 0 && ttsClient.generating === false, JSON.stringify(ttsFetches));
    ok('saving text never creates takes', (await db.audio.where('owner').equals(id).toArray()).filter(r => r.key.startsWith('take:')).length === takeRowsBefore);
    ok('saving text never plays audio', useViewerStore.getState().castTurn === undefined);

    await click(barBtn('台本'), '台本 reopen after save');
    p = await waitFor(() => panel(), 'panel reopens after save');
    await sleep(100);
    lineSpan(2).click();
    await sleep(70);
    await click(p.querySelector('[data-open-take]'), 'open take editor');
    await waitFor(() => !panel(), 'panel closes when opening take editor');
    const takeArea = await waitFor(() => document.querySelector('.take-editor textarea[aria-label="読み上げ文"]'), 'take editor ready', 15000);
    const expectedReading = normalizeTTS(new2, ttsClient.getConfig().periodMode);
    ok('take editor opens on the edited line with new text', takeArea.value === expectedReading && document.querySelector('.take-editor header strong')?.textContent.includes('3 ｜'), takeArea.value);
    ok('take editor never generates automatically', ttsFetches.length === 0 && !ttsClient.generating && document.querySelector('.take-editor [data-generate]')?.disabled === false);
    document.querySelector('.take-editor header button[aria-label="音声編集を閉じる"]').click();
    await waitFor(() => !document.querySelector('.take-editor'), 'take editor closes');

    // dirty draft + 音声編集を開く → guard, save then open take editor
    await click(barBtn('台本'), '台本 reopen dirty take');
    p = await waitFor(() => panel(), 'panel reopens dirty take');
    await sleep(100);
    lineSpan(3).click();
    await sleep(70);
    const orig3 = lines0[3].text;
    const new3 = orig3 + '（案内）';
    setTextarea(ta(p), new3);
    await sleep(60);
    await click(p.querySelector('[data-open-take]'), 'open take while dirty');
    await sleep(70);
    const tc = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    ok('dirty take navigation is guarded', !!tc && !document.querySelector('.take-editor'));
    await click(tc?.querySelector('[data-confirm-cancel]'), 'cancel take navigation');
    await sleep(50);
    ok('cancel keeps the draft', p.open === true && ta(p).value === new3 && p.dataset.dirty === 'true');
    await click(p.querySelector('[data-open-take]'), 'open take while dirty again');
    await sleep(60);
    await click(p.querySelector('[data-confirm-save]'), 'save and open take');
    await waitFor(() => !panel(), 'panel closes after save and take');
    const takeArea2 = await waitFor(() => document.querySelector('.take-editor textarea[aria-label="読み上げ文"]'), 'take editor after save', 15000);
    ok('saved draft reaches the take editor', takeArea2.value === normalizeTTS(new3, ttsClient.getConfig().periodMode) && document.querySelector('.take-editor header strong')?.textContent.includes('4 ｜'), takeArea2.value);
    ok('take editor still never generates', ttsFetches.length === 0 && !ttsClient.generating);
    document.querySelector('.take-editor header button[aria-label="音声編集を閉じる"]').click();
    await waitFor(() => !document.querySelector('.take-editor'), 'take editor closes');
    window.fetch = realFetch;

    // ---------- save failure keeps draft and shows the error ----------
    await click(barBtn('台本'), '台本 reopen for error');
    p = await waitFor(() => panel(), 'panel reopens for error');
    await sleep(100);
    const row4 = await dbLine(id, 4);
    lineSpan(4).click();
    await sleep(70);
    const failText = row4.text + '（失敗）';
    setTextarea(ta(p), failText);
    await sleep(60);
    const realSave = useViewerStore.getState().saveScriptText;
    useViewerStore.setState({saveScriptText: async () => { throw Error('保存テスト失敗'); }});
    await click(p.querySelector('[data-script-save]'), 'save failing');
    await waitFor(() => txt('[role="alert"]', p).includes('保存テスト失敗'), 'save error shown');
    ok('failed save keeps panel dirty', p.open === true && p.dataset.dirty === 'true' && !p.querySelector('[role="alertdialog"]'));
    ok('failed save leaves DB unchanged', (await dbLine(id, 4)).text === row4.text);
    useViewerStore.setState({saveScriptText: realSave});
    await click(p.querySelector('[data-script-save]'), 'save retry');
    await waitFor(() => !panel(), 'panel closes after retry save');
    ok('retry saves the text', (await dbLine(id, 4)).text === failText);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return failed;
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated script283 origin http://localhost:4184');
  const failed = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = active.card.data.extensions.byobu.lines;
    const txt2 = (sel, root = document) => (root.querySelector(sel)?.textContent ?? '').trim();
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    ok('mobile layout is stacked', document.documentElement.dataset.split === 'stack');
    const btn = barBtn('台本');
    ok('mobile toolbar has 台本', !!btn);
    if (!btn) return failed;
    await click(btn, 'mobile 台本');
    const p = await waitFor(() => panel(), 'mobile panel opens');
    await sleep(160);
    const r = p.getBoundingClientRect();
    ok('mobile panel is a fixed sheet', getComputedStyle(p).position === 'fixed');
    ok('mobile panel fits viewport width', r.left >= 0 && r.left <= 8 && r.right <= innerWidth && r.right >= innerWidth - 8, JSON.stringify({l: r.left, r: r.right, w: innerWidth}));
    ok('mobile panel is anchored at the bottom', r.bottom <= innerHeight + 1 && r.bottom >= innerHeight - 24, `${r.bottom}/${innerHeight}`);
    ok('mobile panel is independent', !p.closest('.byobu-left') && p.parentElement?.id === 'root');
    ok('mobile panel shows the editor', !!ta(p) && ta(p).value === lines0[0].text && txt2('[data-line-info]', p).includes(`1 / ${lines0.length}`));
    const transcript = document.querySelector('.byobu-chat-scroll').getBoundingClientRect();
    ok('mobile transcript stays visible above sheet', transcript.top < r.top && transcript.height > 0);
    document.querySelector('.byobu-chat-scroll [data-line="1"] .audio-line').click();
    await sleep(90);
    ok('mobile transcript click selects without playback', p.dataset.line === '1' && ta(p).value === lines0[1].text && useViewerStore.getState().castTurn === undefined);
    const draft = lines0[1].text + '（携帯）';
    setTextarea(ta(p), draft);
    await sleep(70);
    ok('mobile draft updates preview', p.dataset.dirty === 'true' && txt2('[data-preview-line]', p).includes(draft));
    await click(p.querySelector('[data-undo]'), 'mobile undo');
    await sleep(50);
    ok('mobile undo', ta(p).value === lines0[1].text);
    await click(p.querySelector('[data-redo]'), 'mobile redo');
    await sleep(50);
    ok('mobile redo', ta(p).value === draft);
    await click(p.querySelector('button[aria-label="最小化"]'), 'mobile minimize');
    await sleep(70);
    ok('mobile minimize collapses to header', p.classList.contains('minimized') && ta(p).getClientRects().length === 0);
    const mr = p.getBoundingClientRect();
    ok('mobile minimized sheet stays on screen', mr.bottom <= innerHeight + 1 && mr.bottom >= innerHeight - 24 && mr.left >= 0 && mr.right <= innerWidth + 1);
    await click(p.querySelector('button[aria-label="元に戻す"]'), 'mobile restore');
    await sleep(70);
    ok('mobile restore shows body', !p.classList.contains('minimized') && ta(p).getClientRects().length > 0);
    await click(p.querySelector('button[aria-label="台本編集を閉じる"]'), 'mobile close dirty');
    await sleep(70);
    const c = p.querySelector('[role="alertdialog"][aria-label="未保存の変更"]');
    ok('mobile close guard opens', !!c);
    if (c) {
      const cr = c.querySelector('div').getBoundingClientRect();
      ok('mobile guard fits the viewport', cr.left >= 0 && cr.right <= innerWidth + 1 && cr.top >= 0 && cr.bottom <= innerHeight + 1, JSON.stringify({l: cr.left, r: cr.right, t: cr.top, b: cr.bottom}));
    }
    await click(c?.querySelector('[data-confirm-cancel]'), 'mobile cancel guard');
    await sleep(50);
    ok('mobile cancel keeps draft', p.open === true && ta(p).value === draft);
    await click(p.querySelector('[data-script-save]'), 'mobile save');
    await waitFor(() => !panel(), 'mobile panel closes after save');
    const saved = await dbLine(id, 1);
    ok('mobile save persists text and lineId', saved.text === draft && typeof saved.lineId === 'string' && saved.lineId.length > 0, JSON.stringify({text: saved.text, id: saved.lineId}));
    ok('mobile save never plays or generates', useViewerStore.getState().castTurn === undefined && ttsClient.generating === false);
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return failed;
}

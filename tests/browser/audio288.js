// Isolated real-browser checks for pending voice blocking, D4 baselines, long-press and detach accessors (localhost:4185).
import {db} from '/src/db/database.ts';
import {parseAndStoreCharx} from '/src/core/charxParser.ts';
import {packAudio} from '/src/core/packAudio.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ensureLineIds, editText, resolveVoice} from '/src/core/scriptEdit.ts';
import {splitSpeechChunks} from '/src/core/ttsText.ts';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const textBuf = value => new TextEncoder().encode(value).buffer;
const decode = buf => new TextDecoder().decode(buf);
function makeWav(ms = 80, rate = 8000, freq = 440) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 7000), true);
  return new Uint8Array(buf);
}
async function waitFor(fn, label, timeout = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(50);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
async function rejectMessage(fn) {
  try { await fn(); return ''; } catch (e) { return String(e?.message ?? e); }
}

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
  await sleep(120);
}
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;

async function importFresh(fixtureBytes) {
  await resetApp();
  const {id} = await parseAndStoreCharx(new File([fixtureBytes.slice()], 'bell-287-qa.charx', {type: 'application/octet-stream'}));
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await sleep(160);
  await ttsClient.openAudio(id);
  await sleep(120);
  await waitFor(() => document.querySelector('[data-line="0"]'), 'chat story rows');
  return id;
}

function captureCallbacks() {
  const errors = [], starts = [];
  const unsubscribe = ttsClient.setCallbacks({
    onError: message => errors.push(message),
    onLineStart: index => starts.push(index),
  });
  return {errors, starts, remove: () => unsubscribe()};
}

async function seedPersistedTake(owner, line, text, {note} = {}) {
  const take = {id: 'tk-' + line + '-' + Date.now(), line, voice: 'rubi', text, seed: 7, seconds: 0.5, createdAt: 100};
  const rows = [
    {owner, key: 'take:' + JSON.stringify(take), data: makeWav(90, 8000, 550).buffer.slice(0)},
    {owner, key: 'choice:' + line, data: textBuf(take.id)},
    {owner, key: 'enabled', data: new ArrayBuffer(0)},
  ];
  if (note !== undefined) rows.push({owner, key: 'note:' + take.id, data: textBuf(note)});
  await db.audio.bulkPut(rows);
  await ttsClient.openAudio(owner);
  await sleep(120);
  return take;
}

function cacheStandard(voice, text, wav = makeWav()) {
  const cfg = ttsClient.getConfig();
  const chunks = splitSpeechChunks(text, cfg.periodMode, cfg.splitMode);
  for (const chunk of chunks) {
    const key = JSON.stringify([cfg.endpointUrl, cfg.model, voice, cfg.seed, cfg.periodMode, chunk]);
    ttsClient.cache.set(key, wav.buffer.slice(0));
  }
}

const rowButton = index => document.querySelector(`[data-line="${index}"] button`);

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4185') throw Error('Use isolated audio288 origin http://localhost:4185');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    const res = await fetch(fixtureUrl);
    if (!res.ok) throw Error('fixture fetch failed: ' + res.status);
    const fixtureBytes = new Uint8Array(await res.arrayBuffer());

    // ---------- D4: saved first memo stays in sync and does not false-conflict ----------
    {
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[1].text;
      const take = await seedPersistedTake(id, 1, text);
      await ttsClient.memo(take.id, '初めてのメモ');
      const savedNote = await db.audio.get([id, 'note:' + take.id]);
      ok('D4 saved memo: first memo writes DB and saved key', !!savedNote && decode(savedNote.data) === '初めてのメモ'
        && ttsClient.saved.has('note:' + take.id), JSON.stringify({saved: [...ttsClient.saved].filter(k => k.startsWith('note:')), db: !!savedNote}));

      let err = await rejectMessage(() => useViewerStore.getState().changeScriptStructure(0, {kind: 'insert', before: false, speaker: 'narrator', text: '追加行'}));
      ok('D4 saved memo: structure insert does not false-conflict', err === '', err);
      ok('D4 saved memo: structure history retained after insert', useViewerStore.getState().canUndoStructure === true);
      err = await rejectMessage(() => useViewerStore.getState().changeScriptStructure(1, {kind: 'insert', before: true, speaker: 'narrator', text: '前の行'}));
      ok('D4 saved memo: shifted baseline survives a second structure edit', err === '', err);
      await ttsClient.memo(take.id, '移動後のメモ');
      const movedNote = await db.audio.get([id, 'note:' + take.id]);
      ok('D4 saved memo: later saved memo works after structure shift', !!movedNote && decode(movedNote.data) === '移動後のメモ');
    }

    // ---------- D4: OFF temporary memo/choice edits never conflict or persist ----------
    {
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[1].text;
      const take = await seedPersistedTake(id, 1, text, {note: '保存メモ'});
      await ttsClient.setSaving(false);
      ok('D4 OFF: saving disabled while persisted rows remain', ttsClient.saveEnabled === false
        && !!(await db.audio.get([id, 'choice:1'])) && decode((await db.audio.get([id, 'note:' + take.id])).data) === '保存メモ');
      await ttsClient.choose(1, '');
      await ttsClient.memo(take.id, '一時メモ');
      ok('D4 OFF: temporary choice/memo live only', ttsClient.getChoiceId(1) === undefined && ttsClient.notes.get(take.id) === '一時メモ');
      ok('D4 OFF: DB untouched before structure edit', decode((await db.audio.get([id, 'choice:1'])).data) === take.id
        && decode((await db.audio.get([id, 'note:' + take.id])).data) === '保存メモ');

      const err = await rejectMessage(() => useViewerStore.getState().changeScriptStructure(0, {kind: 'insert', before: false, speaker: 'narrator', text: '追加行'}));
      ok('D4 OFF: structure edit succeeds without false conflict', err === '', err);
      ok('D4 OFF: history retained after structure edit', useViewerStore.getState().canUndoStructure === true);
      const rows = await db.audio.where('owner').equals(id).toArray();
      const shiftedChoice = rows.find(r => r.key === 'choice:2');
      const noteRow = rows.find(r => r.key === 'note:' + take.id);
      ok('D4 OFF: temporary choice/memo never persisted', !!shiftedChoice && decode(shiftedChoice.data) === take.id
        && !!noteRow && decode(noteRow.data) === '保存メモ'
        && !rows.some(r => r.key.startsWith('note:') && decode(r.data) === '一時メモ'), JSON.stringify(rows.filter(r => r.key.startsWith('choice:') || r.key.startsWith('note:')).map(r => [r.key, decode(r.data).slice(0, 20)])));
      ok('D4 OFF: temporary live edits remain temporary after shift', ttsClient.getChoiceId(2) === undefined && ttsClient.notes.get(take.id) === '一時メモ');
    }

    // ---------- D4: true cross-tab conflicts remain ----------
    {
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[1].text;
      const take = await seedPersistedTake(id, 1, text, {note: '保存メモ'});
      await ttsClient.setSaving(false);
      await ttsClient.memo(take.id, '一時メモ');
      await db.audio.put({owner: id, key: 'note:' + take.id, data: textBuf('別タブ更新')});
      const err = await rejectMessage(() => useViewerStore.getState().changeScriptStructure(0, {kind: 'insert', before: false, speaker: 'narrator', text: '追加行'}));
      ok('D4 conflict: external memo update is rejected even with OFF temp memo', /音声情報がほかの画面で更新|更新/.test(err), err);
      ok('D4 conflict: external memo value is preserved', decode((await db.audio.get([id, 'note:' + take.id])).data) === '別タブ更新');
    }
    {
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[1].text;
      await seedPersistedTake(id, 1, text, {note: '保存メモ'});
      await db.audio.delete([id, 'choice:1']);
      const err = await rejectMessage(() => useViewerStore.getState().changeScriptStructure(0, {kind: 'insert', before: false, speaker: 'narrator', text: '追加行'}));
      ok('D4 conflict: external choice deletion is rejected', /音声情報がほかの画面で更新|更新/.test(err), err);
    }

    // ---------- Pending speaker on adopted take + shared standard cache ----------
    {
      const id = await importFresh(fixtureBytes);
      const script = await dbScript(id);
      const text = script.lines[1].text;
      const take = await seedPersistedTake(id, 1, text);
      cacheStandard('onyx01', text, makeWav());
      await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'pending');
      await sleep(180);
      ok('pending speaker: stale line keeps take/audio metadata but blocks', ttsClient.isStaleLine(1) === true
        && ttsClient.getChoiceId(1) === take.id && !!(await dbScript(id)).lines[1].audioParts?.length);

      const btn = rowButton(1);
      ok('pending speaker UI: row is marked 音声確認待ち', (btn?.getAttribute('aria-label') ?? '').includes('音声確認待ち')
        && (btn?.textContent ?? '').includes('🔒'), btn?.getAttribute('aria-label') ?? '');
      const pack = document.querySelector('[data-pack]');
      ok('pending speaker UI: export button is not enabled', !pack || pack.disabled === true, pack?.outerHTML ?? 'missing');
      const prep = document.querySelector('[data-prepare]');
      ok('pending speaker UI: prepare shows accurate 13/14 count and stays available', !!prep && prep.disabled === false
        && (prep.textContent ?? '').includes('一括事前生成') && (prep.textContent ?? '').includes('13/14')
        && !(prep.textContent ?? '').includes('準備完了'), prep?.textContent ?? 'missing');

      const cap = captureCallbacks();
      try {
        btn.click();
        await sleep(120);
        ok('pending speaker: normal play is blocked before starting a turn', useViewerStore.getState().castTurn === undefined
          && cap.starts.length === 0 && /音声確認待ち|再生できません/.test(useViewerStore.getState().notice ?? ''),
          JSON.stringify({starts: cap.starts, notice: useViewerStore.getState().notice}));
        await ttsClient.speak('onyx01', text, 1);
        await sleep(80);
        ok('pending speaker: shared cached standard playback is blocked', cap.starts.length === 0
          && cap.errors.some(m => /音声確認|再生できません/.test(m)), JSON.stringify(cap));
        const stdErr = await rejectMessage(() => ttsClient.standardAudio(id, 'onyx01', text, 1));
        ok('pending speaker: standardAudio rejects the shared cache for this line', /音声確認待ち/.test(stdErr), stdErr);
      } finally { cap.remove(); }

      // Prepare must include the pending line when its new standard voice is missing.
      ttsClient.cache.clear();
      const origFetchSpeech = ttsClient.fetchSpeech;
      const calls = [];
      ttsClient.fetchSpeech = async (voice, speech) => { calls.push([voice, speech]); return makeWav().buffer.slice(0); };
      try {
        document.querySelector('[data-prepare]').click();
        await waitFor(() => calls.length > 0, 'pending standard generation', 5000);
        await waitFor(() => !ttsClient.batching && !ttsClient.generating, 'pending prepare completion', 5000);
        await sleep(80);
        const cfg = ttsClient.getConfig();
        const expectedChunk = splitSpeechChunks(text, cfg.periodMode, cfg.splitMode)[0];
        ok('pending speaker: prepare generates the new speaker standard', calls.some(([v, t]) => v === 'onyx01' && t === expectedChunk), JSON.stringify({calls, expectedChunk}));
        const prepAfter = document.querySelector('[data-prepare]');
        ok('pending speaker: generated but unresolved line is still not ready', prepAfter && !(prepAfter.textContent ?? '').includes('準備完了')
          && (prepAfter.textContent ?? '').includes('13/14'), prepAfter?.textContent ?? 'missing');
      } finally { ttsClient.fetchSpeech = origFetchSpeech; }

      let confirms = 0;
      const origConfirm = window.confirm;
      window.confirm = () => { confirms += 1; return true; };
      let exportErr = '';
      try {
        exportErr = await rejectMessage(() => packAudio(useViewerStore.getState().activeCartridge, () => {}));
      } finally { window.confirm = origConfirm; }
      ok('pending speaker: export is blocked early before confirm/prompt', /音声確認待ち/.test(exportErr) && confirms === 0, JSON.stringify({exportErr, confirms}));

      // Explicit keep is supported and restores counts/play/export availability.
      const kept = resolveVoice(ensureLineIds(await dbScript(id)), 1, 'keep');
      await useViewerStore.getState().saveScriptText(kept);
      await sleep(200);
      ok('explicit keep: stale flag clears and take stays adopted', ttsClient.isStaleLine(1) === false && ttsClient.getChoiceId(1) === take.id);
      const packAfter = document.querySelector('[data-pack]');
      const prepAfterKeep = document.querySelector('[data-prepare]');
      ok('explicit keep: export button becomes available', !!packAfter && packAfter.disabled === false);
      ok('explicit keep: prepare shows ready 14/14', !!prepAfterKeep && prepAfterKeep.disabled === true
        && (prepAfterKeep.textContent ?? '').includes('準備完了') && (prepAfterKeep.textContent ?? '').includes('14/14'), prepAfterKeep?.textContent ?? 'missing');
      const capKeep = captureCallbacks();
      try {
        rowButton(1).click();
        await sleep(150);
        ok('explicit keep: normal play starts the line', (capKeep.starts.includes(1) || useViewerStore.getState().castTurn !== undefined), JSON.stringify(capKeep));
      } finally { capKeep.remove(); useViewerStore.getState().clearScene(true); await sleep(60); }
    }

    // ---------- Pending text (same speaker) blocks play/prepare count/export early ----------
    {
      const id = await importFresh(fixtureBytes);
      const draft = editText(ensureLineIds(await dbScript(id)), 0, '変更後の本文です');
      await useViewerStore.getState().saveScriptText(draft);
      await sleep(200);
      ok('pending text: stale line saved with old audio retained', ttsClient.isStaleLine(0) === true
        && !!(await dbScript(id)).lines[0].audioParts?.length);
      const pack = document.querySelector('[data-pack]');
      const prep = document.querySelector('[data-prepare]');
      ok('pending text UI: export unavailable and count 13/14', (!pack || pack.disabled === true) && !!prep
        && !(prep.textContent ?? '').includes('準備完了') && (prep.textContent ?? '').includes('13/14'), prep?.textContent ?? 'missing');
      const cap = captureCallbacks();
      try {
        rowButton(0).click();
        await sleep(120);
        ok('pending text: normal play is blocked', useViewerStore.getState().castTurn === undefined && cap.starts.length === 0,
          JSON.stringify({starts: cap.starts, notice: useViewerStore.getState().notice}));
      } finally { cap.remove(); }
      let confirms = 0;
      const origConfirm = window.confirm;
      window.confirm = () => { confirms += 1; return true; };
      let err = '';
      try { err = await rejectMessage(() => packAudio(useViewerStore.getState().activeCartridge, () => {})); }
      finally { window.confirm = origConfirm; }
      ok('pending text: export blocked early naming the line', /音声確認待ち/.test(err) && /1行目/.test(err) && confirms === 0, JSON.stringify({err, confirms}));

      const kept = resolveVoice(ensureLineIds(await dbScript(id)), 0, 'keep');
      await useViewerStore.getState().saveScriptText(kept);
      await sleep(200);
      ok('pending text keep: explicit keep clears block and restores ready 14/14', ttsClient.isStaleLine(0) === false
        && !!(document.querySelector('[data-pack]')) && (document.querySelector('[data-prepare]')?.textContent ?? '').includes('準備完了'));
    }

    // ---------- ChatStream long-press/contextmenu/keyboard suppression ----------
    {
      const id = await importFresh(fixtureBytes);
      const btn = rowButton(0);
      const down = (el, type = 'touch') => el.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, button: 0, pointerType: type, pointerId: 7, isPrimary: true}));
      const up = (el, type = 'touch') => el.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, cancelable: true, button: 0, pointerType: type, pointerId: 7, isPrimary: true}));
      const closeEditor = async () => {
        const close = document.querySelector('.take-editor button[aria-label="音声編集を閉じる"]');
        close?.click();
        await waitFor(() => !document.querySelector('.take-editor'), 'take editor closed', 3000);
        await sleep(60);
      };

      ok('longpress setup: no editor/turn before touch', !document.querySelector('.take-editor') && useViewerStore.getState().castTurn === undefined);
      const cap = captureCallbacks();
      try {
        // contextmenu fires before the 510ms timer (touch Android timing).
        down(btn);
        await sleep(120);
        btn.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, button: 1}));
        await waitFor(() => document.querySelector('.take-editor'), 'editor from early contextmenu', 5000);
        await sleep(80);
        up(btn);
        btn.click();
        await sleep(150);
        ok('touch contextmenu before timer: editor stays open and no playback starts', !!document.querySelector('.take-editor')
          && useViewerStore.getState().castTurn === undefined && cap.starts.length === 0,
          JSON.stringify({editor: !!document.querySelector('.take-editor'), starts: cap.starts}));
        await closeEditor();

        // Timer path, release outside the button, then keyboard-like click must play.
        down(btn);
        await sleep(620);
        await waitFor(() => document.querySelector('.take-editor'), 'editor from 510ms hold', 5000);
        up(document.body);
        await sleep(60);
        await closeEditor();
        btn.focus();
        btn.click();
        await sleep(160);
        ok('longpress release outside: next keyboard click is not swallowed', cap.starts.includes(0)
          || useViewerStore.getState().castTurn !== undefined, JSON.stringify({starts: cap.starts, castTurn: !!useViewerStore.getState().castTurn}));
        useViewerStore.getState().clearScene(true);
        await sleep(80);

        // Timer path with release on the button: trailing click is swallowed.
        if (document.querySelector('.take-editor')) await closeEditor();
        const btn1 = rowButton(1);
        down(btn1);
        await sleep(620);
        await waitFor(() => document.querySelector('.take-editor'), 'editor from second hold', 5000);
        up(btn1);
        btn1.click();
        await sleep(140);
        ok('longpress release on button: trailing click does not play or close editor', !!document.querySelector('.take-editor')
          && !cap.starts.includes(1) && useViewerStore.getState().castTurn === undefined,
          JSON.stringify({editor: !!document.querySelector('.take-editor'), starts: cap.starts}));
        await closeEditor();
      } finally {
        cap.remove();
        if (document.querySelector('.take-editor')) await closeEditor();
      }
    }

    // ---------- Detached choice public accessors for explicit re-adoption ----------
    {
      const id = await importFresh(fixtureBytes);
      const text = (await dbScript(id)).lines[1].text;
      const take = await seedPersistedTake(id, 1, text);
      await useViewerStore.getState().changeScriptSpeaker(1, 'narrator', 'detach');
      await sleep(160);
      ok('detach accessor: detachedChoiceId exposes the remembered take', ttsClient.detachedChoiceId(1) === take.id
        && ttsClient.getDetachedChoice(1) === take.id, JSON.stringify({detached: ttsClient.detachedChoiceId(1), take: take.id}));
      let emitted = 0;
      const unsub = ttsClient.setCallbacks({onStatusChange: () => { emitted += 1; }});
      ttsClient.setDetachedChoiceId(1, undefined);
      ok('detach accessor: setDetachedChoiceId clears and notifies', ttsClient.detachedChoiceId(1) === undefined
        && ttsClient.getDetachedChoice(1) === undefined && emitted > 0, JSON.stringify({emitted}));
      ttsClient.setDetachedChoiceId(1, take.id);
      ok('detach accessor: setDetachedChoiceId restores candidate', ttsClient.detachedChoiceId(1) === take.id);
      ttsClient.setDetachedChoiceId(1, '');
      ok('detach accessor: empty string clears candidate', ttsClient.detachedChoiceId(1) === undefined);
      unsub();
    }

  } catch (e) {
    failed.push('exception: ' + (e?.stack ?? e?.message ?? String(e)));
  }
  return {failed, notes};
}

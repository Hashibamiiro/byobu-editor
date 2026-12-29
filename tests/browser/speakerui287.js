// Isolated real-backend browser checks for existing-line 話者変更 (speakerui287, localhost:4184).
import {db} from '/src/db/database.ts';
import {useViewerStore} from '/src/store/useViewerStore.ts';
import {useScriptNav} from '/src/store/scriptNav.ts';
import {setSoundLine} from '/src/store/soundNav.ts';
import {useDirectionNav} from '/src/store/directionNav.ts';
import {ttsClient} from '/src/core/ttsClient.ts';
import {speakerChoices} from '/src/core/speakerEdit.ts';
import {stalePlaybackLines} from '/src/core/scriptPersist.ts';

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
const dbScript = async id => (await db.cartridges.get(id)).card.data.extensions.byobu;
const speakerDialog = () => panel()?.querySelector('[data-speaker-dialog]');
const speakerOpen = () => panel()?.querySelector('[data-speaker-change-open]');
const structureDialog = () => panel()?.querySelector('[data-structure-dialog]:not([data-move-dialog])');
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
  await sleep(55);
}
const escape = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
const lineSpan = i => document.querySelector(`.byobu-chat-scroll [data-line="${i}"] .audio-line`);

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
  await sleep(160);
  return p;
}

const takeRow = (owner, take, bytes) => ({owner, key: 'take:' + JSON.stringify(take), data: new Uint8Array(bytes).buffer});
const textBuf = value => new TextEncoder().encode(value).buffer;

async function seedLineAudio(owner, line, text) {
  const take = {id: 'tk-line' + line, line, voice: 'rubi', text, seed: 7, seconds: 0.5, createdAt: 100};
  await db.audio.bulkPut([
    takeRow(owner, take, [1, 2, 3, 4]),
    {owner, key: 'choice:' + line, data: textBuf(take.id)},
    {owner, key: 'note:' + take.id, data: textBuf('メモ：' + line)},
  ]);
  const snap = ttsClient.snapshotLineState();
  snap.takes.push({...take});
  snap.choices.set(line, take.id);
  snap.notes.set(take.id, 'メモ：' + line);
  snap.saved.add('take:' + JSON.stringify(take));
  snap.saved.add('choice:' + line);
  snap.saved.add('note:' + take.id);
  ttsClient.restoreLineState(snap);
  return take;
}

async function selectLine(i) {
  if (!panel()) await openEditor();
  lineSpan(i).click();
  await sleep(80);
}

async function saveDraftAndReopen(i) {
  const saveBtn = panel()?.querySelector('[data-script-save]');
  if (!saveBtn) throw Error('save button missing');
  await click(saveBtn, 'save');
  await waitFor(() => !panel(), 'panel closes after save', 15000);
  await openEditor();
  await selectLine(i);
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated speakerui287 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const script0 = await dbScript(id);
    const lines0 = structuredClone(script0.lines);
    const ta = (root = panel()) => root?.querySelector('textarea[aria-label="本文"]');
    let p = await openEditor();

    // ---------- open dialog, names, available choices, defaults, focus ----------
    ok('line head exposes speaker change button in Japanese', !!speakerOpen() && speakerOpen().textContent.includes('話者を変更'), speakerOpen()?.textContent);
    await selectLine(1);
    ok('selected line 2 belongs to ルビー', panel()?.dataset.line === '1' && txt('[data-speaker]', panel()) === 'ルビー', txt('[data-speaker]', panel()));
    await click(speakerOpen(), 'open speaker change');
    let d = await waitFor(() => speakerDialog(), 'speaker dialog');
    ok('speaker dialog is a modal alertdialog in form stage', d.getAttribute('role') === 'alertdialog'
      && d.getAttribute('aria-modal') === 'true' && d.getAttribute('aria-label') === '話者を変更'
      && d.dataset.stage === 'form', JSON.stringify({role: d.getAttribute('role'), label: d.getAttribute('aria-label'), stage: d.dataset.stage}));
    ok('dialog shows old and default new speaker names', txt('[data-speaker-old]', d) === 'ルビー'
      && txt('[data-speaker-new]', d) === '地の文', JSON.stringify({old: txt('[data-speaker-old]', d), next: txt('[data-speaker-new]', d)}));
    const select = d.querySelector('[data-speaker-select]');
    const expectedChoices = speakerChoices(script0, 1);
    const optionValues = [...(select?.options ?? [])].map(o => o.value);
    ok('available speakers at this row match speakerChoices', JSON.stringify(optionValues) === JSON.stringify(expectedChoices)
      && optionValues.includes('narrator') && !optionValues.includes('onyx') && !optionValues.includes('cuilu'), JSON.stringify(optionValues));
    ok('dialog defaults to detach', d.querySelector('[data-speaker-decision="detach"]')?.checked === true
      && d.querySelector('[data-speaker-decision="keep"]')?.checked === false
      && d.querySelector('[data-speaker-decision="pending"]')?.checked === false);
    let warning = txt('[data-speaker-warning]', d);
    ok('default detach warning names both speakers, embedded audio, takes and memos',
      warning.includes('ルビー') && warning.includes('地の文') && warning.includes('同梱音声') && warning.includes('テイク') && warning.includes('メモ'), warning);
    ok('confirm is enabled for a valid different speaker', d.querySelector('[data-speaker-confirm]')?.disabled === false);
    ok('focus starts inside the dialog', !!d && d.contains(document.activeElement), String(document.activeElement?.tagName));

    setControl(select, 'ametista');
    await sleep(70);
    ok('changing selection updates the new name and warning live', txt('[data-speaker-new]', d) === 'アメティスタ'
      && txt('[data-speaker-warning]', d).includes('アメティスタ'), JSON.stringify({next: txt('[data-speaker-new]', d), warn: txt('[data-speaker-warning]', d)}));
    setControl(select, 'rubi');
    await sleep(70);
    ok('same speaker is rejected with inline message and disabled confirm',
      txt('[data-speaker-invalid]', d).includes('同じ話者') && d.querySelector('[data-speaker-confirm]')?.disabled === true,
      txt('[data-speaker-invalid]', d));
    setControl(select, 'narrator');
    await click(d.querySelector('[data-speaker-decision="pending"]'), 'choose pending');
    await sleep(80);
    warning = txt('[data-speaker-warning]', d);
    ok('pending warning is meaningful and mentions embedded audio even when text is unchanged',
      warning.includes('確認待ち') && warning.includes('再生できません') && warning.includes('本文が変わっていなくても')
      && warning.includes('同梱音声') && warning.includes('ルビー') && warning.includes('地の文'), warning);

    // Cancel / Escape return focus and leave data untouched.
    escape();
    await waitFor(() => !speakerDialog(), 'Escape closes speaker dialog');
    await sleep(120);
    ok('Escape closes only the speaker dialog and returns focus to its opener',
      panel()?.open === true && document.activeElement === speakerOpen(), JSON.stringify({open: panel()?.open, active: document.activeElement?.tagName, matches: document.activeElement === speakerOpen()}));
    ok('cancelled dialog changes neither script nor draft', JSON.stringify((await dbScript(id)).lines[1]) === JSON.stringify(lines0[1]) && panel()?.dataset.dirty === 'false');

    // ---------- dirty guard: cancel and save-first ----------
    await selectLine(2);
    const draft2 = lines0[2].text + '（話者変更前の下書き）';
    setControl(ta(), draft2);
    await sleep(80);
    ok('text draft marks editor dirty', panel()?.dataset.dirty === 'true');
    await click(speakerOpen(), 'open speaker change while dirty');
    d = await waitFor(() => speakerDialog(), 'dirty speaker dialog');
    ok('dirty speaker change shows save-first guard', d.dataset.stage === 'save-needed'
      && !d.querySelector('[data-speaker-select]') && (d.textContent ?? '').includes('未保存') && txt('[data-speaker-error]', d) === '',
      JSON.stringify({stage: d.dataset.stage, text: (d.textContent ?? '').trim().slice(0, 80)}));
    await click(d.querySelector('[data-speaker-cancel]'), 'cancel dirty speaker dialog');
    await sleep(80);
    ok('cancel keeps draft and script untouched', !speakerDialog() && ta().value === draft2
      && panel()?.dataset.dirty === 'true' && (await dbScript(id)).lines[2].text === lines0[2].text);
    await click(speakerOpen(), 'open speaker change dirty again');
    d = await waitFor(() => speakerDialog(), 'dirty speaker dialog again');
    await click(d.querySelector('[data-speaker-save]'), 'save then speaker form');
    d = await waitFor(() => speakerDialog()?.dataset.stage === 'form' ? speakerDialog() : null, 'speaker form after save', 15000);
    ok('save-first persists the draft and continues to the form',
      (await dbScript(id)).lines[2].text === draft2 && panel()?.dataset.dirty === 'false' && !!d.querySelector('[data-speaker-select]'));
    await click(d.querySelector('[data-speaker-cancel]'), 'cancel after save-first');
    await sleep(80);
    ok('after save-first cancel only text was saved; speaker is unchanged', !speakerDialog() && (await dbScript(id)).lines[2].speaker === lines0[2].speaker);

    // ---------- real detach preserves persisted takes and memos ----------
    const seededTake = await seedLineAudio(id, 1, lines0[1].text);
    await selectLine(1);
    await click(speakerOpen(), 'open speaker change line 2');
    d = await waitFor(() => speakerDialog(), 'speaker dialog line 2');
    ok('line 2 target defaults to 地の文 with detach selected',
      txt('[data-speaker-new]', d) === '地の文' && d.querySelector('[data-speaker-decision="detach"]')?.checked === true);
    await click(d.querySelector('[data-speaker-confirm]'), 'confirm detach');
    await waitFor(() => !speakerDialog(), 'detach dialog closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines[1].speaker === 'narrator', 'detach persisted', 15000);
    await sleep(160);
    let script = await dbScript(id);
    let line1 = script.lines[1];
    ok('detach changes speaker and keeps text', line1.speaker === 'narrator' && line1.text === lines0[1].text);
    ok('detach moves embedded audio to detachedAudioParts', line1.audioParts === undefined
      && JSON.stringify(line1.detachedAudioParts) === JSON.stringify(lines0[1].audioParts) && line1.detachedAudioParts.length > 0,
      JSON.stringify({live: line1.audioParts, detached: line1.detachedAudioParts}));
    ok('detach records review metadata with old and new speaker', line1.voiceReview?.status === 'detach'
      && line1.voiceReview.originalSpeaker === 'rubi' && line1.voiceReview.reviewedSpeaker === 'narrator'
      && line1.voiceReview.originalText === lines0[1].text && line1.voiceReview.reviewedText === lines0[1].text,
      JSON.stringify(line1.voiceReview));
    const audioRows = await db.audio.where('owner').equals(id).toArray();
    const storedTake = audioRows.find(r => r.key === 'take:' + JSON.stringify(seededTake));
    ok('detach preserves persisted take bytes and memo, removes only the live choice',
      !!storedTake && new Uint8Array(storedTake.data).join(',') === '1,2,3,4'
      && audioRows.some(r => r.key === 'note:' + seededTake.id && new TextDecoder().decode(r.data) === 'メモ：1')
      && !audioRows.some(r => r.key === 'choice:1'),
      JSON.stringify(audioRows.map(r => r.key)));
    ok('detach clears live adopted choice but remembers detached choice', ttsClient.getChoiceId(1) === undefined
      && ttsClient.getDetachedChoice(1) === seededTake.id && ttsClient.isStaleLine(1) === false,
      JSON.stringify({choice: ttsClient.getChoiceId(1), detached: ttsClient.getDetachedChoice(1), stale: ttsClient.isStaleLine(1)}));
    ok('detached UI shows count, original speaker and new line speaker', !!panel()?.querySelector('[data-detached]')
      && txt('[data-detached]', panel()).includes('1件') && txt('[data-detached-speaker]', panel()) === 'ルビー'
      && txt('[data-speaker]', panel()) === '地の文', JSON.stringify({detached: txt('[data-detached]', panel()), head: txt('[data-speaker]', panel())}));
    ok('detach finishes clean with a speaker notice', panel()?.dataset.line === '1' && panel()?.dataset.dirty === 'false'
      && (useViewerStore.getState().notice ?? '').includes('話者'), useViewerStore.getState().notice ?? '');

    // ---------- pending keeps embedded audio, blocks playback, resolves keep even with same text ----------
    await selectLine(3);
    await click(speakerOpen(), 'open speaker change line 4');
    d = await waitFor(() => speakerDialog(), 'speaker dialog line 4');
    setControl(d.querySelector('[data-speaker-select]'), 'ametista');
    await click(d.querySelector('[data-speaker-decision="pending"]'), 'choose pending line 4');
    await sleep(80);
    await click(d.querySelector('[data-speaker-confirm]'), 'confirm pending');
    await waitFor(() => !speakerDialog(), 'pending dialog closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines[3].speaker === 'ametista', 'pending persisted', 15000);
    await sleep(140);
    script = await dbScript(id);
    const line3 = script.lines[3];
    ok('pending changes speaker, keeps text and embedded audio', line3.speaker === 'ametista'
      && line3.text === lines0[3].text && JSON.stringify(line3.audioParts) === JSON.stringify(lines0[3].audioParts)
      && line3.detachedAudioParts === undefined, JSON.stringify(line3));
    ok('pending review has explicit old/new speaker metadata even with same text', line3.voiceReview?.status === 'pending'
      && line3.voiceReview.originalSpeaker === 'saphir' && line3.voiceReview.reviewedSpeaker === 'ametista'
      && line3.voiceReview.originalText === line3.text && line3.voiceReview.reviewedText === line3.text,
      JSON.stringify(line3.voiceReview));
    ok('pending line is blocked in script and live playback state', stalePlaybackLines(script).includes(3) && ttsClient.isStaleLine(3) === true,
      JSON.stringify({blocked: stalePlaybackLines(script), live: ttsClient.isStaleLine(3)}));
    const review = panel()?.querySelector('[data-review][data-status="pending"]');
    ok('pending speaker review section appears with warning and resolution controls', !!review
      && txt('[data-review] strong', panel()).includes('話者') && txt('[data-review]', panel()).includes('本文が変わっていなくても')
      && !!review.querySelector('[data-voice-keep]') && !!review.querySelector('[data-voice-detach]'),
      txt('[data-review]', panel()));
    ok('speaker review compare shows old and new speaker names', txt('[data-review-original-speaker]', review) === 'サフィール'
      && txt('[data-review-current-speaker]', review) === 'アメティスタ',
      JSON.stringify({old: txt('[data-review-original-speaker]', review), cur: txt('[data-review-current-speaker]', review)}));
    ok('speaker review still exposes unchanged text comparison', txt('[data-review-original]', review) === lines0[3].text
      && txt('[data-review-current]', review) === lines0[3].text);
    await click(review.querySelector('[data-voice-keep]'), 'resolve pending keep');
    await sleep(90);
    const keptReview = panel()?.querySelector('[data-review]');
    ok('resolving speaker review keep marks draft dirty with keep pressed', panel()?.dataset.dirty === 'true'
      && keptReview?.querySelector('[data-voice-keep]')?.getAttribute('aria-pressed') === 'true'
      && keptReview?.getAttribute('data-status') === 'keep',
      JSON.stringify({dirty: panel()?.dataset.dirty, pressed: keptReview?.querySelector('[data-voice-keep]')?.getAttribute('aria-pressed'), status: keptReview?.getAttribute('data-status')}));
    await saveDraftAndReopen(3);
    script = await dbScript(id);
    const kept3 = script.lines[3];
    ok('pending resolved as keep persists same text, audio and speaker metadata', kept3.text === lines0[3].text
      && kept3.voiceReview?.status === 'keep' && kept3.voiceReview.originalSpeaker === 'saphir'
      && kept3.voiceReview.reviewedSpeaker === 'ametista' && JSON.stringify(kept3.audioParts) === JSON.stringify(lines0[3].audioParts)
      && stalePlaybackLines(script).includes(3) === false && ttsClient.isStaleLine(3) === false,
      JSON.stringify({review: kept3.voiceReview, stale: ttsClient.isStaleLine(3)}));
    ok('kept speaker review remains visible without pending state', !panel()?.querySelector('[data-review][data-status="pending"]')
      && txt('[data-review]', panel()).includes('サフィール') && txt('[data-review]', panel()).includes('アメティスタ'),
      txt('[data-review]', panel()));

    // ---------- pending resolved as detach even with same text ----------
    await selectLine(4);
    await click(speakerOpen(), 'open speaker change line 5');
    d = await waitFor(() => speakerDialog(), 'speaker dialog line 5');
    await click(d.querySelector('[data-speaker-decision="pending"]'), 'choose pending line 5');
    await sleep(70);
    await click(d.querySelector('[data-speaker-confirm]'), 'confirm pending line 5');
    await waitFor(() => !speakerDialog(), 'pending line 5 closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines[4].speaker !== lines0[4].speaker, 'pending line 5 persisted', 15000);
    await sleep(120);
    const review4 = await waitFor(() => panel()?.querySelector('[data-review][data-status="pending"]'), 'pending review line 5');
    await click(review4.querySelector('[data-voice-detach]'), 'resolve pending detach');
    await sleep(80);
    await saveDraftAndReopen(4);
    script = await dbScript(id);
    const detached4 = script.lines[4];
    ok('pending resolved as detach keeps unchanged text and moves embedded audio to detached', detached4.text === lines0[4].text
      && detached4.voiceReview?.status === 'detach' && detached4.audioParts === undefined
      && JSON.stringify(detached4.detachedAudioParts) === JSON.stringify(lines0[4].audioParts)
      && detached4.voiceReview.originalSpeaker === 'narrator'
      && detached4.voiceReview.reviewedSpeaker === detached4.speaker,
      JSON.stringify(detached4));

    // ---------- direct keep preserves old voice explicitly ----------
    await selectLine(5);
    await click(speakerOpen(), 'open speaker change line 6');
    d = await waitFor(() => speakerDialog(), 'speaker dialog line 6');
    setControl(d.querySelector('[data-speaker-select]'), 'saphir');
    await click(d.querySelector('[data-speaker-decision="keep"]'), 'choose keep line 6');
    await sleep(80);
    const keepWarn = txt('[data-speaker-warning]', d);
    ok('keep warning explains the old voice will not switch', keepWarn.includes('シンジュ') && keepWarn.includes('サフィール')
      && keepWarn.includes('切り替わりません'), keepWarn);
    await click(d.querySelector('[data-speaker-confirm]'), 'confirm keep');
    await waitFor(() => !speakerDialog(), 'keep dialog closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines[5].speaker === 'saphir', 'keep persisted', 15000);
    await sleep(140);
    script = await dbScript(id);
    const kept5 = script.lines[5];
    ok('direct keep changes speaker, keeps embedded audio and records keep review', kept5.speaker === 'saphir'
      && JSON.stringify(kept5.audioParts) === JSON.stringify(lines0[5].audioParts) && kept5.detachedAudioParts === undefined
      && kept5.voiceReview?.status === 'keep' && kept5.voiceReview.originalSpeaker === 'shinju'
      && kept5.voiceReview.reviewedSpeaker === 'saphir' && stalePlaybackLines(script).includes(5) === false,
      JSON.stringify(kept5));
    ok('direct keep shows non-pending review with old and new speakers and no detached block',
      !panel()?.querySelector('[data-review][data-status="pending"]') && !panel()?.querySelector('[data-detached]')
      && txt('[data-review]', panel()).includes('シンジュ') && txt('[data-review]', panel()).includes('サフィール'),
      txt('[data-review]', panel()));

    // ---------- errors stay in the dialog and can be retried/cancelled ----------
    await selectLine(6);
    await click(speakerOpen(), 'open speaker change line 7 for error');
    d = await waitFor(() => speakerDialog(), 'speaker dialog error test');
    const originalChange = useViewerStore.getState().changeScriptSpeaker;
    useViewerStore.setState({ changeScriptSpeaker: async () => { throw Error('テスト用の話者変更エラー'); } });
    await click(d.querySelector('[data-speaker-confirm]'), 'confirm failing speaker change');
    await waitFor(() => txt('[data-speaker-error]', speakerDialog()).includes('テスト用の話者変更エラー'), 'speaker error shown', 5000);
    ok('store error is shown in dialog and keeps it open for retry', !!speakerDialog()
      && speakerDialog().dataset.stage === 'form' && txt('[data-speaker-error]', speakerDialog()).includes('テスト用の話者変更エラー')
      && (await dbScript(id)).lines[6].speaker === lines0[6].speaker
      && speakerDialog().querySelector('[data-speaker-confirm]')?.disabled === false,
      JSON.stringify({error: txt('[data-speaker-error]', speakerDialog()), speaker: (await dbScript(id)).lines[6].speaker}));
    useViewerStore.setState({ changeScriptSpeaker: originalChange });
    await click(speakerDialog().querySelector('[data-speaker-cancel]'), 'cancel after error');
    await sleep(80);
    ok('cancel after error closes dialog and keeps line speaker', !speakerDialog() && (await dbScript(id)).lines[6].speaker === lines0[6].speaker);

    // ---------- stale deleted-line warning now mentions optional production ZIP ----------
    await selectLine(0);
    await click(panel()?.querySelector('[data-delete-open]'), 'open delete dialog for note check');
    const sd = await waitFor(() => structureDialog(), 'structure dialog');
    const deleteNote = txt('[data-structure-delete-note]', sd);
    ok('structure delete note mentions optional production ZIP inclusion for deleted lines',
      deleteNote.includes('.byobu') && deleteNote.includes('制作バックアップ') && deleteNote.includes('任意')
      && deleteNote.includes('既定') && deleteNote.includes('まだ含まれません'), deleteNote);
    escape();
    await sleep(80);
    ok('Escape closes structure dialog only', !structureDialog() && panel()?.open === true);

    await selectLine(0);
    await click(speakerOpen(), 'reopen desktop speaker dialog');
    d = await waitFor(() => speakerDialog(), 'desktop speaker dialog final');
    await sleep(100);
    ok('dialog reopens on another line with its current speaker and names',
      d.dataset.stage === 'form' && txt('[data-speaker-old]', d) === '地の文' && txt('[data-speaker-new]', d) === 'ルビー',
      JSON.stringify({old: txt('[data-speaker-old]', d), next: txt('[data-speaker-new]', d)}));

    notes.push('desktop speaker change flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

export async function exerciseMobile(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated speakerui287 origin http://localhost:4184');
  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  try {
    ok('mobile viewport active', innerWidth <= 420, String(innerWidth));
    await resetApp();
    const active = await importFixture(fixtureUrl);
    const id = active.id;
    const lines0 = structuredClone(active.card.data.extensions.byobu.lines);
    await openEditor();
    ok('speaker change button is reachable in mobile editor', !!speakerOpen() && speakerOpen().textContent.includes('話者を変更'));
    await selectLine(1);
    await click(speakerOpen(), 'open speaker change on mobile');
    const d = await waitFor(() => speakerDialog(), 'mobile speaker dialog');
    await sleep(120);
    const rect = d.getBoundingClientRect();
    ok('mobile speaker dialog stays inside viewport', rect.left >= -1 && rect.right <= innerWidth + 1
      && rect.top >= -1 && rect.bottom <= innerHeight + 1, JSON.stringify(rect));
    ok('mobile dialog avoids horizontal overflow', d.scrollWidth <= d.clientWidth + 1, JSON.stringify({sw: d.scrollWidth, cw: d.clientWidth}));
    const select = d.querySelector('[data-speaker-select]');
    const selectRect = select?.getBoundingClientRect();
    ok('mobile speaker select is full-width and touch sized', !!selectRect && selectRect.left >= rect.left - 1
      && selectRect.right <= rect.right + 1 && selectRect.height >= 44, JSON.stringify(selectRect));
    const fields = [...d.querySelectorAll('[data-speaker-decision]')];
    const labels = fields.map(input => input.closest('label')?.getBoundingClientRect() ?? null);
    ok('mobile decision options are stacked and touch sized', labels.length === 3
      && labels.every(r => r && r.left >= rect.left - 1 && r.right <= rect.right + 1 && r.height >= 44)
      && labels[0].top < labels[1].top && labels[1].top < labels[2].top,
      JSON.stringify(labels));
    const confirm = d.querySelector('[data-speaker-confirm]');
    const cancel = d.querySelector('[data-speaker-cancel]');
    ok('mobile confirm and cancel are touch sized and inside viewport', confirm && cancel
      && confirm.getBoundingClientRect().height >= 44 && cancel.getBoundingClientRect().height >= 44
      && confirm.getBoundingClientRect().right <= rect.right + 1 && cancel.getBoundingClientRect().right <= rect.right + 1,
      JSON.stringify({confirm: confirm?.getBoundingClientRect(), cancel: cancel?.getBoundingClientRect()}));
    ok('mobile focus starts inside dialog', d.contains(document.activeElement), String(document.activeElement?.tagName));
    await click(confirm, 'mobile confirm detach');
    await waitFor(() => !speakerDialog(), 'mobile dialog closes', 15000);
    await waitFor(async () => (await dbScript(id)).lines[1].speaker === 'narrator', 'mobile detach persisted', 15000);
    await sleep(140);
    ok('mobile speaker change persists and updates editor', txt('[data-speaker]', panel()) === '地の文'
      && panel()?.dataset.dirty === 'false' && (useViewerStore.getState().notice ?? '').includes('話者')
      && JSON.stringify((await dbScript(id)).lines[1].detachedAudioParts) === JSON.stringify(lines0[1].audioParts));
    // Leave the form open for the mobile screenshot.
    await selectLine(2);
    await click(speakerOpen(), 'reopen mobile speaker dialog for screenshot');
    await waitFor(() => speakerDialog(), 'mobile dialog reopened');
    await sleep(100);
    const md = speakerDialog();
    const inner = md.querySelector(':scope > div');
    const innerRect = inner?.getBoundingClientRect();
    const header = document.querySelector('.byobu-viewer-bar')?.getBoundingClientRect();
    ok('mobile dialog heading sits below the app header', !!innerRect && !!header
      && innerRect.top >= header.bottom, JSON.stringify({innerTop: innerRect?.top, headerBottom: header?.bottom}));
    notes.push('mobile speaker change flow complete');
  } catch (e) {
    failed.push('exception: ' + (e?.stack || e));
  }
  return {failed, notes};
}

// Isolated browser checks for persist283: text-only native script persistence.
// Runs only on localhost:4184 with a fresh profile and the bell-278f-qa fixture.
import { db } from '/src/db/database.ts';
import { parseAndStoreCharx } from '/src/core/charxParser.ts';
import { ensureLineIds, editText, resolveVoice } from '/src/core/scriptEdit.ts';
import { ttsClient } from '/src/core/ttsClient.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { checkWorks } from '/src/core/projectFormat.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function makeWav(ms = 120, rate = 8000, freq = 330) {
  const frames = Math.max(1, Math.round(rate * ms / 1000));
  const buf = new ArrayBuffer(44 + frames * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i += 1) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + frames * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i += 1) {
    v.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * freq * i / rate) * 4000), true);
  }
  return buf;
}

function hashBytes(data) {
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  let h = 2166136261;
  for (let i = 0; i < b.length; i += 1) { h ^= b[i]; h = Math.imul(h, 16777619); }
  return `${b.length}:${(h >>> 0).toString(16)}`;
}

function canon(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'null';
  if (Array.isArray(value)) return '[' + value.map((item) => canon(item)).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canon(value[k])).join(',') + '}';
  }
  const encoded = JSON.stringify(value);
  return encoded === undefined ? 'null' : encoded;
}

const sortedEntries = (map) => [...map.entries()].map(([k, v]) => [k, v]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));

async function snapshot() {
  const [cartridges, assets, audio, sessions, prefs, trash] = await Promise.all([
    db.cartridges.toArray(), db.assets.toArray(), db.audio.toArray(), db.sessions.toArray(), db.prefs.toArray(), db.assetTrash.toArray(),
  ]);
  const store = useViewerStore.getState();
  return {
    db: {
      cartridges: cartridges.map((c) => ({ id: c.id, name: c.name, fileName: c.fileName, importedAt: c.importedAt, assetCount: c.assetCount, card: c.card, sceneManifest: c.sceneManifest })).sort((a, b) => a.id.localeCompare(b.id)),
      assets: assets.map((a) => `${a.cartridgeId}|${a.name}|${a.mime}|${a.blob.size}`).sort(),
      audio: audio.map((a) => ({ owner: a.owner, key: a.key, hash: hashBytes(a.data) })).sort((a, b) => (a.owner + '\0' + a.key).localeCompare(b.owner + '\0' + b.key)),
      sessions: sessions.slice().sort((a, b) => a.id.localeCompare(b.id)),
      prefs: prefs.slice().sort((a, b) => a.key.localeCompare(b.key)),
      trash: trash.slice().sort((a, b) => a.id.localeCompare(b.id)),
    },
    tts: {
      owner: ttsClient.ownerId(),
      saveEnabled: ttsClient.saveEnabled,
      takes: structuredClone(ttsClient.takes),
      choices: sortedEntries(ttsClient.choices),
      notes: sortedEntries(ttsClient.notes),
      detached: sortedEntries(ttsClient.detachedChoices),
      stale: [...ttsClient.staleLines].sort((a, b) => a - b),
      temp: [...ttsClient.temporary.entries()].map(([k, v]) => [k, hashBytes(v)]).sort((a, b) => a[0].localeCompare(b[0])),
    },
    store: {
      activeId: store.activeCartridge?.id ?? null,
      activeCard: store.activeCartridge?.card ?? null,
      cards: store.cartridges.map((c) => ({ id: c.id, name: c.name, card: c.card })).sort((a, b) => a.id.localeCompare(b.id)),
      nativeStage: store.nativeStage,
    },
  };
}

const snapText = async () => canon(await snapshot());

function captureErrors() {
  const errors = [];
  const starts = [];
  const remove = ttsClient.setCallbacks({
    onError: (message) => errors.push(message),
    onLineStart: (line) => starts.push(line),
  });
  return { errors, starts, remove };
}

export async function exercise(fixtureUrl) {
  if (location.origin !== 'http://localhost:4184') throw Error('Use isolated persist283 origin http://localhost:4184');
  const initial = await Promise.all(db.tables.map((t) => t.count()));
  if (initial.some(Boolean)) throw Error('persist283 requires an empty isolated DB');

  const failed = [];
  const notes = [];
  const ok = (name, cond, detail = '') => { if (!cond) failed.push(name + (detail ? `: ${detail}` : '')); };
  const reject = async (name, fn, re) => {
    try { await fn(); failed.push(name + ': accepted'); }
    catch (e) {
      const msg = String(e?.message ?? e);
      if (re && !re.test(msg)) failed.push(name + `: wrong error: ${msg}`);
    }
  };

  const response = await fetch(fixtureUrl);
  if (!response.ok) throw Error('fixture fetch failed: ' + response.status);
  const fixtureBytes = new Uint8Array(await response.arrayBuffer());
  const { id } = await parseAndStoreCharx(new File([fixtureBytes], 'bell-278f-qa.charx'));
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await sleep(250);
  await ttsClient.openAudio(id);

  const currentScript = () => structuredClone(useViewerStore.getState().activeCartridge.card.data.extensions.byobu);
  const baseDraft = () => ensureLineIds(currentScript());
  const storedRecord = () => db.cartridges.get(id);

  let record = await storedRecord();
  ok('setup: fixture imported with 14 lines', record?.card.data.extensions?.byobu?.lines?.length === 14, String(record?.card.data.extensions?.byobu?.lines?.length));
  ok('setup: store has active work and native stage', useViewerStore.getState().activeCartridge?.id === id && !!useViewerStore.getState().nativeStage);
  ok('setup: tts owner matches work', ttsClient.ownerId() === id);

  const original0 = currentScript().lines[0].text;
  const original1 = currentScript().lines[1].text;
  const original3 = currentScript().lines[3].text;
  const original4 = currentScript().lines[4].text;
  const originalParts0 = [...currentScript().lines[0].audioParts];
  const originalParts1 = [...currentScript().lines[1].audioParts];
  const originalParts3 = [...currentScript().lines[3].audioParts];

  // Persistent log record must survive every script save.
  const log = { id: 'persist-log-1', cartridgeId: id, title: '保持ログ', updatedAt: 123456, fmIndex: 0, messages: [{ role: 'char', data: '保存前ログ' }], scriptstate: { fuf_tab: 'inv' } };
  await db.sessions.put(log);

  // Saved take + adopted choice + memo for line 1.
  const takeSaved = { id: 'take-saved-1', line: 1, voice: 'purpura', text: 'カスタム読み上げ文', seed: 111, seconds: 0.12, createdAt: 1001 };
  const takeKeySaved = 'take:' + JSON.stringify(takeSaved);
  await db.audio.bulkPut([
    { owner: id, key: takeKeySaved, data: makeWav(120, 8000, 440) },
    { owner: id, key: 'choice:1', data: new TextEncoder().encode(takeSaved.id).buffer },
    { owner: id, key: 'note:' + takeSaved.id, data: new TextEncoder().encode('残すメモ').buffer },
    { owner: id, key: 'enabled', data: new ArrayBuffer(0) },
  ]);
  await ttsClient.openAudio(id);
  ok('seed: saved take adopted with memo', ttsClient.chosen(1)?.id === takeSaved.id && ttsClient.notes.get(takeSaved.id) === '残すメモ' && ttsClient.saveEnabled === true, JSON.stringify({ chosen: ttsClient.chosen(1)?.id, note: ttsClient.notes.get(takeSaved.id), save: ttsClient.saveEnabled }));

  // Ephemeral take for line 3 (memory only, no DB take/choice row).
  const takeTemp = { id: 'take-temp-3', line: 3, voice: 'purpura', text: '一時読み上げ文', seed: 222, seconds: 0.06, createdAt: 1002 };
  const tempData = makeWav(60, 8000, 550);
  ttsClient.takes.push(takeTemp);
  ttsClient.temporary.set(takeTemp.id, tempData);
  ttsClient.notes.set(takeTemp.id, '一時メモ');
  ttsClient.choices.set(3, takeTemp.id);
  ok('seed: ephemeral take is memory-only', ttsClient.chosen(3)?.id === takeTemp.id && !(await db.audio.get([id, 'choice:3'])) && !(await db.audio.get([id, 'take:' + JSON.stringify(takeTemp)])));

  const takeRowsBefore = (await db.audio.toArray()).filter((r) => r.key.startsWith('take:') || r.key.startsWith('note:')).map((r) => `${r.owner}|${r.key}|${hashBytes(r.data)}`).sort();
  const assetsBefore = (await db.assets.toArray()).map((a) => `${a.cartridgeId}|${a.name}|${a.mime}|${a.blob.size}`).sort();
  const sessionBefore = canon(await db.sessions.get(log.id));

  // ---------- validation rejects with zero side effects ----------
  const beforeRejects = await snapText();
  await reject('reject: missing lineId', () => useViewerStore.getState().saveScriptText(currentScript()), /行ID/);
  await reject('reject: duplicate lineId', () => {
    const d = baseDraft();
    d.lines[1].lineId = d.lines[0].lineId;
    return useViewerStore.getState().saveScriptText(d);
  }, /重複/);
  await reject('reject: added line', () => {
    const d = baseDraft();
    d.lines.push({ ...d.lines[0], lineId: 'line-extra', text: '追加' });
    return useViewerStore.getState().saveScriptText(d);
  }, /行の追加/);
  await reject('reject: speaker change', () => {
    const d = baseDraft();
    d.lines[5].speaker = d.lines[5].speaker === 'rubi' ? 'ametista' : 'rubi';
    return useViewerStore.getState().saveScriptText(d);
  }, /本文以外/);
  await reject('reject: cast change', () => {
    const d = baseDraft();
    d.cast = { ...d.cast, extra: { name: 'X', slot: 0, voice: 'v' } };
    return useViewerStore.getState().saveScriptText(d);
  }, /本文以外/);
  await reject('reject: new audio reference', () => {
    const d = baseDraft();
    d.lines[0].audioParts = ['not-in-work'];
    return useViewerStore.getState().saveScriptText(d);
  }, /音声の参照/);
  await reject('reject: text edit without review on live audio', () => {
    const d = baseDraft();
    d.lines[0].text = '確認なしの変更';
    delete d.lines[0].voiceReview;
    return useViewerStore.getState().saveScriptText(d);
  }, /音声の確認/);
  await reject('reject: stale originalText', () => {
    const d = editText(baseDraft(), 0, '確認情報が古い変更');
    d.lines[0].voiceReview.originalText = '違う本文';
    return useViewerStore.getState().saveScriptText(d);
  }, /古い/);
  ok('reject: all validation failures leave state untouched', (await snapText()) === beforeRejects);

  // ---------- pending save updates stored card and live state ----------
  let d = editText(baseDraft(), 0, '時計塔の針が、六時の二分前で止まっていた。');
  await useViewerStore.getState().saveScriptText(d);
  record = await storedRecord();
  const storedLine0 = record.card.data.extensions.byobu.lines[0];
  ok('pending: stored text updated with lineId', storedLine0.text === '時計塔の針が、六時の二分前で止まっていた。' && typeof storedLine0.lineId === 'string' && storedLine0.lineId.length > 0);
  ok('pending: draft decisions persisted', storedLine0.voiceReview?.status === 'pending' && storedLine0.voiceReview?.originalText === original0, JSON.stringify(storedLine0.voiceReview));
  ok('pending: existing audioParts kept live', same(storedLine0.audioParts, originalParts0), JSON.stringify(storedLine0.audioParts));
  ok('pending: all lines received stable unique IDs', record.card.data.extensions.byobu.lines.every((l, i) => l.lineId === d.lines[i].lineId) && new Set(record.card.data.extensions.byobu.lines.map((l) => l.lineId)).size === 14);
  ok('pending: store active card updated', same(useViewerStore.getState().activeCartridge.card, record.card));
  ok('pending: shelf cartridge entry updated', same(useViewerStore.getState().cartridges.find((c) => c.id === id).card, record.card));
  ok('pending: stale playback blocked after save', ttsClient.isStaleLine(0) === true);
  {
    const cap = captureErrors();
    try { await ttsClient.playPacked(0, storedLine0.audioParts); } finally { cap.remove(); }
    ok('pending: old embedded audio refuses to play', cap.errors.some((m) => m.includes('音声確認')) && cap.starts.length === 0, JSON.stringify(cap));
  }
  ok('pending: other audio records and memo untouched', same((await db.audio.toArray()).filter((r) => r.key.startsWith('take:') || r.key.startsWith('note:')).map((r) => `${r.owner}|${r.key}|${hashBytes(r.data)}`).sort(), takeRowsBefore));

  const beforeIdRejects = await snapText();
  await reject('reject: renamed stored lineId', () => {
    const x = baseDraft();
    x.lines[0].lineId = 'renamed';
    return useViewerStore.getState().saveScriptText(x);
  }, /行ID/);
  await reject('reject: swapped stored order', () => {
    const x = baseDraft();
    [x.lines[0], x.lines[1]] = [x.lines[1], x.lines[0]];
    return useViewerStore.getState().saveScriptText(x);
  }, /行ID|並び/);
  await reject('reject: removed stored line', () => {
    const x = baseDraft();
    x.lines.pop();
    return useViewerStore.getState().saveScriptText(x);
  }, /行の追加/);
  ok('post-id rejects: leave stored state untouched', (await snapText()) === beforeIdRejects);

  // Keep resolves the pending decision.
  d = resolveVoice(baseDraft(), 0, 'keep');
  d.lines[0].voiceReview.reviewedText = '時計塔の針が、六時の二分前で止まっていた。';
  await useViewerStore.getState().saveScriptText(d);
  record = await storedRecord();
  ok('keep: reviewed text retained and playback unblocked', record.card.data.extensions.byobu.lines[0].voiceReview?.status === 'keep'
    && record.card.data.extensions.byobu.lines[0].voiceReview?.reviewedText === '時計塔の針が、六時の二分前で止まっていた。'
    && ttsClient.isStaleLine(0) === false);

  // ---------- detach adopted saved take with rollback ----------
  const pending1 = editText(baseDraft(), 1, '見て！鍵の先に、青い星がついてる。', !!ttsClient.chosen(1));
  const detach1 = resolveVoice(pending1, 1, 'detach');
  ok('detach1: draft still holds audioParts before save', same(detach1.lines[1].audioParts, originalParts1) && !detach1.lines[1].detachedAudioParts);

  const beforeRollback = await snapText();
  const origPut = db.cartridges.put;
  db.cartridges.put = async () => { throw new Error('injected cartridge put failure'); };
  let rollbackError = '';
  try { await useViewerStore.getState().saveScriptText(detach1); } catch (e) { rollbackError = String(e?.message ?? e); }
  db.cartridges.put = origPut;
  ok('rollback: failed save rejects in Japanese', /台本を保存できませんでした/.test(rollbackError), rollbackError);
  ok('rollback: DB, live choices, takes, memos and store unchanged', (await snapText()) === beforeRollback);
  ok('rollback: adopted choice remains live', ttsClient.choices.get(1) === takeSaved.id && !!(await db.audio.get([id, 'choice:1'])));

  await useViewerStore.getState().saveScriptText(detach1);
  record = await storedRecord();
  const line1 = record.card.data.extensions.byobu.lines[1];
  ok('detach: audioParts removed from live line', line1.audioParts === undefined, JSON.stringify(line1.audioParts));
  ok('detach: original audio retained as metadata', same(line1.detachedAudioParts, originalParts1), JSON.stringify(line1.detachedAudioParts));
  ok('detach: review status and custom text retained', line1.voiceReview?.status === 'detach' && line1.voiceReview?.reviewedText === '見て！鍵の先に、青い星がついてる。' && line1.voiceReview?.originalText === original1, JSON.stringify(line1.voiceReview));
  ok('detach: live adopted choice cleared in memory and DB', !ttsClient.choices.has(1) && ttsClient.chosen(1) === undefined && !(await db.audio.get([id, 'choice:1'])));
  ok('detach: previous choice remembered for re-adoption', ttsClient.detachedChoices.get(1) === takeSaved.id);
  ok('detach: take record and memo preserved', !!(await db.audio.get([id, takeKeySaved])) && (await db.audio.get([id, 'note:' + takeSaved.id])) !== undefined && ttsClient.takes.some((t) => t.id === takeSaved.id) && ttsClient.notes.get(takeSaved.id) === '残すメモ');
  ok('detach: store active card updated', same(useViewerStore.getState().activeCartridge.card, record.card));
  ok('detach: stale playback guard not needed without live audio', ttsClient.isStaleLine(1) === false);

  // Re-adopt through keep decision (audioParts still detached on draft).
  const keep1 = resolveVoice(baseDraft(), 1, 'keep');
  ok('readopt1: draft sets keep without touching detached parts', keep1.lines[1].audioParts === undefined && same(keep1.lines[1].detachedAudioParts, originalParts1));
  await useViewerStore.getState().saveScriptText(keep1);
  record = await storedRecord();
  const line1b = record.card.data.extensions.byobu.lines[1];
  ok('readopt: audioParts restored to live line', same(line1b.audioParts, originalParts1) && line1b.detachedAudioParts === undefined, JSON.stringify(line1b));
  ok('readopt: status keep with reviewed text', line1b.voiceReview?.status === 'keep' && line1b.voiceReview?.reviewedText === '見て！鍵の先に、青い星がついてる。');
  ok('readopt: adopted choice restored because audioParts returned', ttsClient.choices.get(1) === takeSaved.id && ttsClient.chosen(1)?.id === takeSaved.id);
  const restoredChoiceRow = await db.audio.get([id, 'choice:1']);
  ok('readopt: restored choice persisted with saved take', restoredChoiceRow && new TextDecoder().decode(restoredChoiceRow.data) === takeSaved.id);
  ok('readopt: take custom reading text and memo intact', ttsClient.chosen(1)?.text === 'カスタム読み上げ文' && ttsClient.notes.get(takeSaved.id) === '残すメモ');

  // ---------- ephemeral adopted take detach with rollback ----------
  const pending3 = editText(baseDraft(), 3, 'でしたら、少しだけ巻いてみましょうか！', !!ttsClient.chosen(3));
  const detach3 = resolveVoice(pending3, 3, 'detach');
  const beforeTempRollback = await snapText();
  db.cartridges.put = async () => { throw new Error('injected put failure'); };
  let tempRollbackError = '';
  try { await useViewerStore.getState().saveScriptText(detach3); } catch (e) { tempRollbackError = String(e?.message ?? e); }
  db.cartridges.put = origPut;
  ok('ephemeral rollback: rejected without touching memory choice/data', /台本を保存できませんでした/.test(tempRollbackError) && (await snapText()) === beforeTempRollback);
  ok('ephemeral rollback: choice and temp audio intact', ttsClient.choices.get(3) === takeTemp.id && ttsClient.temporary.has(takeTemp.id) && hashBytes(await ttsClient.takeData(takeTemp)) === hashBytes(tempData));

  await useViewerStore.getState().saveScriptText(detach3);
  record = await storedRecord();
  const line3 = record.card.data.extensions.byobu.lines[3];
  ok('ephemeral detach: audioParts moved to metadata', line3.audioParts === undefined && same(line3.detachedAudioParts, originalParts3));
  ok('ephemeral detach: live choice cleared without deleting temp take or memo', !ttsClient.choices.has(3) && ttsClient.takes.some((t) => t.id === takeTemp.id) && ttsClient.temporary.has(takeTemp.id) && ttsClient.notes.get(takeTemp.id) === '一時メモ');
  ok('ephemeral detach: temp audio still readable and no DB rows leaked', hashBytes(await ttsClient.takeData(takeTemp)) === hashBytes(tempData) && !(await db.audio.get([id, 'choice:3'])));

  const keep3 = resolveVoice(baseDraft(), 3, 'keep');
  await useViewerStore.getState().saveScriptText(keep3);
  record = await storedRecord();
  const line3b = record.card.data.extensions.byobu.lines[3];
  ok('ephemeral readopt: audioParts restored', same(line3b.audioParts, originalParts3) && line3b.detachedAudioParts === undefined);
  ok('ephemeral readopt: memory choice restored but never persisted to DB', ttsClient.choices.get(3) === takeTemp.id && !(await db.audio.get([id, 'choice:3'])) && ttsClient.temporary.has(takeTemp.id));
  ok('ephemeral custom reading text preserved', ttsClient.chosen(3)?.text === '一時読み上げ文' && line3b.voiceReview?.reviewedText === 'でしたら、少しだけ巻いてみましょうか！');

  // ---------- concurrent stale save is rejected ----------
  {
    const base = baseDraft();
    const d1 = resolveVoice(editText(base, 5, '先に保存する本文'), 5, 'keep');
    const d2 = resolveVoice(editText(base, 5, '遅れて届いた古い本文'), 5, 'keep');
    const [r1, r2] = await Promise.allSettled([
      useViewerStore.getState().saveScriptText(d1),
      useViewerStore.getState().saveScriptText(d2),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled').length;
    const rejected = [r1, r2].find((r) => r.status === 'rejected');
    ok('stale overwrite: exactly one concurrent save wins', fulfilled === 1 && !!rejected, JSON.stringify({ r1: r1.status, r2: r2.status }));
    ok('stale overwrite: loser rejects with Japanese stale message', rejected && /更新|保存を中止/.test(String(rejected.reason?.message ?? rejected.reason)), String(rejected?.reason?.message ?? ''));
    const winner = await storedRecord();
    const text5 = winner.card.data.extensions.byobu.lines[5].text;
    ok('stale overwrite: stored card holds only the winning draft', text5 === '先に保存する本文' || text5 === '遅れて届いた古い本文', text5);
  }

  // External DB change without store update must also be rejected.
  {
    const before = await storedRecord();
    const external = structuredClone(before);
    external.card.data.extensions.byobu.lines[6].text = '別タブで更新された本文';
    await db.cartridges.put(external);
    const draft = resolveVoice(editText(baseDraft(), 7, '別画面からの保存'), 7, 'keep');
    await reject('stale overwrite: external DB change rejected', () => useViewerStore.getState().saveScriptText(draft), /更新/);
    const after = await storedRecord();
    ok('stale overwrite: external change not overwritten', after.card.data.extensions.byobu.lines[6].text === '別タブで更新された本文');
    await db.cartridges.put(before);
  }

  // ---------- pending line survives reload with stale playback blocked ----------
  d = editText(baseDraft(), 4, '一音、二音。三音目のかわりに、扉の奥でくしゃみがした！');
  await useViewerStore.getState().saveScriptText(d);
  ok('pending reload: line4 pending before reload', ttsClient.isStaleLine(4) === true);
  await ttsClient.openAudio(id);
  record = await storedRecord();
  ok('reload: pending stored line blocks stale playback', ttsClient.isStaleLine(4) === true && record.card.data.extensions.byobu.lines[4].voiceReview?.status === 'pending');
  {
    const cap = captureErrors();
    const parts = record.card.data.extensions.byobu.lines[4].audioParts;
    try { await ttsClient.playPacked(4, parts); } finally { cap.remove(); }
    ok('reload: pending embedded audio refuses silent playback', cap.errors.some((m) => m.includes('音声確認')) && cap.starts.length === 0, JSON.stringify(cap));
  }
  ok('reload: saved choice reloads for approved line', ttsClient.chosen(1)?.id === takeSaved.id);

  // Full reopen through store bootstrap/select.
  await useViewerStore.getState().bootstrap();
  await useViewerStore.getState().selectCartridge(id);
  await sleep(250);
  await ttsClient.openAudio(id);
  record = await storedRecord();
  const reopened = useViewerStore.getState().activeCartridge;
  ok('reload: store card matches stored card', same(reopened.card, record.card));
  ok('reload: saved texts persist', record.card.data.extensions.byobu.lines[0].text === '時計塔の針が、六時の二分前で止まっていた。'
    && record.card.data.extensions.byobu.lines[1].text === '見て！鍵の先に、青い星がついてる。'
    && record.card.data.extensions.byobu.lines[3].text === 'でしたら、少しだけ巻いてみましょうか！'
    && record.card.data.extensions.byobu.lines[4].text === '一音、二音。三音目のかわりに、扉の奥でくしゃみがした！');
  ok('reload: line4 pending line still blocks old audio', ttsClient.isStaleLine(4) === true);
  ok('reload: stored line IDs stable', new Set(record.card.data.extensions.byobu.lines.map((l) => l.lineId)).size === 14
    && record.card.data.extensions.byobu.lines.every((l) => typeof l.lineId === 'string' && l.lineId.length > 0));

  // Project validation accepts detached metadata and references.
  try {
    const projectAssets = (await db.assets.where('cartridgeId').equals(id).toArray()).map((a, i) => ({ ...a, path: `assets/${i}` }));
    checkWorks([record], projectAssets, await db.sessions.where('cartridgeId').equals(id).toArray(), [], true);
    ok('integrity: stored card passes project validation', true);
  } catch (e) {
    ok('integrity: stored card passes project validation', false, String(e?.message ?? e));
  }

  // Existing takes, memos, assets and logs were never deleted.
  const takeRowsAfter = (await db.audio.toArray()).filter((r) => r.key.startsWith('take:') || r.key.startsWith('note:')).map((r) => `${r.owner}|${r.key}|${hashBytes(r.data)}`).sort();
  ok('integrity: existing take records and memos intact', same(takeRowsAfter, takeRowsBefore), JSON.stringify({ before: takeRowsBefore, after: takeRowsAfter }));
  const assetsAfter = (await db.assets.toArray()).map((a) => `${a.cartridgeId}|${a.name}|${a.mime}|${a.blob.size}`).sort();
  ok('integrity: assets untouched', same(assetsAfter, assetsBefore));
  ok('integrity: conversation log untouched', canon(await db.sessions.get(log.id)) === sessionBefore);
  ok('integrity: detached parts still reference existing audio assets', (() => {
    const names = new Set(assetsAfter.map((line) => line.split('|')[1]));
    return record.card.data.extensions.byobu.lines.every((l) => (l.detachedAudioParts ?? []).every((name) => names.has(name)));
  })());

  // Save with no open work throws a Japanese error.
  const savedCard = useViewerStore.getState().activeCartridge;
  const finalDraft = baseDraft();
  useViewerStore.setState({ activeCartridge: null });
  await reject('reject: save without active work', () => useViewerStore.getState().saveScriptText(finalDraft), /作品が開かれていません/);
  useViewerStore.setState({ activeCartridge: savedCard });

  notes.push(`ok: ${failed.length === 0} checks passed`);
  return { failed, notes };
}

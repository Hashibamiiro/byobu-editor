// Episodes through the real screens: kept from the script and from a chat, played and left again, changed, given to the work.
// Synthetic data only; the LLM and the voice are local mocks.
import { db } from '/src/db/database.ts';
import { useViewerStore } from '/src/store/useViewerStore.ts';
import { useEpisodes } from '/src/store/episodes.ts';
import { openScript, closeScript, useScriptNav } from '/src/store/scriptNav.ts';
import { workEpisodes, readable, EPISODE_VOICE } from '/src/core/episodes.ts';
import { setLanguage } from '/src/i18n/runtime.ts';
import { assetResolver } from '/src/core/assetResolver.ts';
import { ttsClient } from '/src/core/ttsClient.ts';
import { saveProject, openProject } from '/src/core/project.ts';
import { packAudio } from '/src/core/packAudio.ts';
import { exportFullBackup, exportLightBackup, importBackup } from '/src/core/backup.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, label, timeout = 12000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    try { const value = await fn(); if (value) return value; } catch (e) { last = e; }
    await sleep(25);
  }
  throw Error('timeout: ' + label + (last ? ` (${last?.message ?? last})` : ''));
}
const q = (sel, root = document) => root.querySelector(sel);
const qa = (sel, root = document) => [...root.querySelectorAll(sel)];
const store = () => useViewerStore.getState();
const json = (v) => JSON.stringify(v);
const shoot = async (name) => { window.__shot = name; await waitFor(() => !window.__shot, 'screenshot ' + name); };
const click = (el) => { if (!el) throw Error('missing element to click'); el.click(); };
const fill = (el, value) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
  Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
};
const COLORS = { inn: '#8a5a2b', forest: '#1f6b3a', snow: '#a0b8d8' };
async function picture(color, person = false) {
  const c = document.createElement('canvas'); c.width = person ? 200 : 320; c.height = person ? 600 : 200;
  const g = c.getContext('2d'); g.fillStyle = color;
  if (person) { g.beginPath(); g.arc(100, 90, 60, 0, 7); g.fill(); g.fillRect(50, 150, 100, 450); } else g.fillRect(0, 0, 320, 200);
  return new Promise((r) => c.toBlob(r, 'image/png'));
}
function wav(seconds = 0.3) {
  const rate = 8000, n = Math.floor(rate * seconds), b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => { for (let i = 0; i < t.length; i += 1) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  return new Blob([b], { type: 'audio/wav' });
}
const show = (asset) => ({ op: 'show', asset });
const L = (n, speaker, more = {}) => ({ lineId: 'l' + n, speaker, text: `${n}行目の台詞`, audioParts: ['voice.wav'], ...more });
const script = () => ({
  background: 'inn', initialCast: ['a'],
  cast: {
    narrator: { name: '地の文', slot: 0, voice: '' },
    a: { name: 'アリス', slot: 1, voice: '', expressions: { normal: 'alice', happy: 'alice-happy' } },
    b: { name: 'ボブ', slot: 2, voice: '', expressions: { normal: 'bob' } },
  },
  lines: [L(1, 'a'), L(2, 'a', { backdrop: { start: show('forest') }, looks: { a: { expression: 'happy' } } }), L(3, 'b', { enter: ['b'] }), L(4, 'a'), L(5, 'a', { exit: ['b'], backdrop: { start: { op: 'reset' } } }), L(6, 'a')],
});
const TAKE = { id: 't1', line: 3, voice: 'x', text: '4行目の台詞', seed: 1, seconds: 0.4 };
async function seed(id = 'ep', change = () => {}) {
  if (store().activeCartridge) store().closeCartridge();
  useViewerStore.setState({ cartridges: [] });
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())));
  const assets = [];
  for (const [name, color] of Object.entries(COLORS)) assets.push({ cartridgeId: id, name, mime: 'image/png', blob: await picture(color) });
  for (const [name, color] of [['alice', '#d66'], ['alice-happy', '#fa6'], ['bob', '#66d']]) assets.push({ cartridgeId: id, name, mime: 'image/png', blob: await picture(color, true) });
  assets.push({ cartridgeId: id, name: 'voice.wav', mime: 'audio/wav', blob: wav() });
  await db.assets.bulkPut(assets);
  const byobu = script(); change(byobu);
  await db.audio.bulkPut([{ owner: id, key: 'take:' + JSON.stringify(TAKE), data: await wav(0.4).arrayBuffer() }, { owner: id, key: 'choice:3', data: new TextEncoder().encode('t1').buffer }]);
  const world = { version: 2, axes: [], statusItems: [], scenes: [], boards: [{ id: 'map', label: '地図', backgroundImage: 'inn', pins: [{ id: 'snow', label: '雪原', x: 30, y: 40, stageBackdrop: show('snow') }] }] };
  await db.cartridges.put({ id, name: '挿話の試験', fileName: 'ep.charx', importedAt: 1, assetCount: assets.length, card: { spec: 'chara_card_v3', data: { name: '挿話の試験', extensions: { byobu, byobuWorld: world } } } });
  await store().bootstrap();
  await store().selectCartridge(id);
  await waitFor(() => store().activeCartridge?.id === id && !store().loading && !ttsClient.loadingAudio && q('.theatre'), 'work');
  await sleep(150);
}

const probe = document.createElement('canvas'); probe.width = probe.height = 1;
const colorOf = (img) => {
  if (!img?.complete || !img.naturalWidth) return '?';
  const g = probe.getContext('2d', { willReadFrequently: true }); g.clearRect(0, 0, 1, 1); g.drawImage(img, 0, 0, 1, 1);
  const hex = '#' + [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, '0')).join('');
  return Object.keys(COLORS).find((k) => COLORS[k] === hex) ?? hex;
};
const backdrop = () => qa('.theatre > .theatre-backdrop').map((el) => (el.dataset.emptyBg ? '' : colorOf(q('img', el)))).at(-1);
const sprites = () => qa('.theatre > button[data-sprite]').map((b) => b.dataset.sprite).sort().join(',');
const own = async () => (await db.sessions.toArray()).filter((s) => s.kind === 'memory');
const stored = async () => (await db.cartridges.get('ep')).card;
const open = () => useEpisodes.getState().open;
const said = () => qa('[data-line]').map((e) => q('.audio-line', e)?.textContent.trim());

async function scenario(checks, failed) {
  const ok = (name, value, detail = '') => {
    console.log(`step: ${value ? 'ok' : 'NG'} ${name}${value || !detail ? '' : ` — ${detail}`}`);
    if (value) checks.push(name); else failed.push(name + (detail ? ` — ${detail}` : ''));
  };
  setLanguage('ja', { persist: false });
  const realFetch = window.fetch;
  let reply = 'アリス「雪だよ」', voiceWorks = true;
  window.fetch = async (input, init) => {
    const url = String(input?.url ?? input);
    if (url.includes('/audio/speech')) return voiceWorks ? new Response(await wav(0.3).arrayBuffer(), { status: 200, headers: { 'Content-Type': 'audio/wav' } }) : new Response('no', { status: 500 });
    if (url.includes('/mock-llm/')) return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: reply } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    return realFetch(input, init);
  };
  store().updateLlmConfig({ activePresetId: 'mock', autoSpeak: false, stageTagGuide: false, presets: [{ id: 'mock', name: 'Mock', baseUrl: `${location.origin}/mock-llm/v1`, model: 'm', temperature: 0, maxTokens: 64, stream: false, systemPrompt: '', customPrompts: [], phiPrompt: '' }] });
  const form = () => waitFor(() => q('[data-keep-form]'), 'form');
  const keep = async () => { click(await waitFor(() => { const b = q('[data-keep-save]'); return b && !b.disabled && b; }, 'save button')); await waitFor(() => !q('[data-keep-form]'), 'kept'); await sleep(80); };
  const board = () => waitFor(() => q('[data-memory-board]'), 'board');
  const ended = (ms = 15000) => waitFor(() => !open(), 'end of the episode', ms);

  /* ---------- from the script ---------- */
  await seed();
  ok('without memories there is no button for them', !q('[data-memory-toggle]'));
  openScript(2);
  click(await waitFor(() => { const b = q('[data-script-keep]'); return b && !b.disabled && b; }, 'script editor'));
  await form();
  ok('the range begins at the line that is open', q('[data-keep-from]').selectedIndex === 2);
  fill(q('[data-keep-to]'), 'l4'); await sleep(60);
  ok('what will be kept is shown', qa('[data-keep-lines] li').length === 2 && /3行目.*4行目/.test(q('[data-keep-lines]').textContent), q('[data-keep-lines]').textContent);
  fill(q('[data-keep-to]'), 'l1'); await sleep(60);
  ok('a range that ends before it begins cannot be kept', q('[data-keep-save]').disabled && !!q('[data-keep-error]'));
  fill(q('[data-keep-to]'), 'l4'); fill(q('[data-keep-title]'), '森での約束'); fill(q('[data-keep-group]'), '森'); await sleep(60);
  await shoot('keep-script');
  await keep();
  closeScript();
  const first = workEpisodes(await stored())[0];
  ok('it is in the work, as its author chose', first?.title === '森での約束' && first.group === '森' && !(await own()).length);
  ok('the screen and the database have the same work', json(store().activeCartridge.card) === json(await stored()) && store().activeCartridge.assetCount === await db.assets.count());
  ok('the script is as it was', json((await stored()).data.extensions.byobu) === json(script()));
  const voices = readable(first).map((l) => l.audioParts);
  ok('the chosen take has become its voice, the other line keeps its own', voices[0][0] === 'voice.wav' && voices[1]?.[0]?.startsWith(EPISODE_VOICE), json(voices));
  await board();
  ok('the board shows it with a picture', q('[data-memory] img') && q('[data-memory-toggle]')?.getAttribute('aria-pressed') === 'true');
  await shoot('board');

  /* ---------- played, and back again ---------- */
  useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index: 5 } }); await sleep(100);
  const dockWidth = () => Math.round(q('.audio-dock').getBoundingClientRect().width), wide = dockWidth();
  click(q('[data-memory-play]'));
  await waitFor(() => open() && store().castTurn, 'playing');
  await waitFor(() => backdrop() === 'forest' && sprites() === 'alice-happy,bob', `the stage of then (${backdrop()} ${sprites()})`, 4000).catch(() => {});
  ok('the stage is as it was at that line: backdrop, faces, who is there', backdrop() === 'forest' && sprites() === 'alice-happy,bob', `${backdrop()} ${sprites()}`);
  ok('only its lines are read', said().length === 2 && /3行目/.test(said()[0]), json(said()));
  ok('nothing of it can be edited here', !q('[data-edit-line-audio]') && !q('[data-pack]') && !q('[data-prepare]') && !q('[data-store-audio]'));
  ok('the controls are as wide as for the script', dockWidth() === wide, `${wide} ${dockWidth()}`);
  const reach = (sel) => { const r = q(sel)?.getBoundingClientRect(); return !!r && !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(sel); };
  ok('the way back is in reach', reach('[data-episode-back]'));
  await shoot('episode');
  await ended();
  ok('at its end the board is there again, and the script where it was', !!(await board()) && store().stagePosition?.index === 5 && store().stagePosition.owner === store().activeCartridge && !store().castTurn);
  click(q('[data-memory-board-close]')); await sleep(60);
  ok('the script stands at its own line', q('[data-line="5"]')?.dataset.current === 'true' && said().length === 6);

  /* ---------- left on the way ---------- */
  const start = async () => { if (!q('[data-memory-board]')) click(q('[data-memory-toggle]')); await board(); click(q('[data-memory-play]')); await waitFor(() => open() && store().castTurn, 'playing'); await sleep(60); };
  await start(); click(q('[data-episode-back]')); await sleep(80);
  ok('the button leads back at once', !open() && !store().castTurn && !!q('[data-memory-board]'));
  await start(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await sleep(80);
  ok('so does Escape', !open() && !!q('[data-memory-board]'));
  await start(); store().setChatMode(true); await sleep(150);
  ok('going to the chat leaves it', !open() && !!q('.byobu-chat-input') && !store().castTurn);
  store().setChatMode(false); await sleep(100);
  ok('and the script has kept its place', store().stagePosition?.index === 5);
  await start(); click(q('[data-cast-play]')); await sleep(60);
  ok('it can be paused', store().castTurn?.paused === true);
  await sleep(900); ok('and stays so', !!open() && store().castTurn?.paused === true);
  click(q('[data-cast-play]')); await ended();
  ok('and goes on to its end', !open());
  await start(); click(qa('button').find((b) => b.title === '停止' && !b.disabled)); await sleep(80);
  const edit = qa('button').find((b) => b.title === '台本編集'); click(edit); await waitFor(() => useScriptNav.getState().open, 'editor');
  ok('the editor opens at the line of the script, not of the episode', !open() && useScriptNav.getState().index === 5, String(useScriptNav.getState().index));
  closeScript(); await sleep(80);

  /* ---------- the script changes, the memory does not ---------- */
  const before = json(workEpisodes(await stored()));
  await store().changeScriptStructure(2, { kind: 'delete' }).catch(() => {});
  await sleep(100);
  ok('what is changed in the script changes nothing in it', json(workEpisodes(await stored())) === before);

  /* ---------- from a chat ---------- */
  await seed();
  store().setChatMode(true); await waitFor(() => q('.byobu-chat-input'), 'chat'); await store().createChatSession('c'); await sleep(80);
  const say = async (text, answer) => { reply = answer; await store().sendChatMessage(text, null); await waitFor(() => !store().chatGenerating, 'reply'); await sleep(120); };
  await say('寒いね', 'アリスは窓を見た。\nアリス「雪だよ」');
  await store().commitBoardBackdrop({ boardId: 'map', itemId: 'snow' });
  await say('外に出ようか', 'ボブ「行こう」');
  const chats = store().sessions.length;
  click(q('[data-chat-tools]', qa('.byobu-chat-bubble')[3])); await sleep(40); click(q('[data-chat-keep]')); await form();
  ok('a reply goes with what it answers', q('[data-keep-from]').selectedIndex === 2 && q('[data-keep-to]').selectedIndex === 3);
  ok('from a chat it is for the reader alone', !q('[data-keep-place]'));
  fill(q('[data-keep-from]'), q('[data-keep-from]').options[0].value); await sleep(60);
  ok('all that was said is there', /寒いね.*雪だよ.*外に出ようか.*行こう/.test(q('[data-keep-lines]').textContent), q('[data-keep-lines]').textContent);
  await shoot('390x844-keep-chat');
  await keep();
  const [mine] = await own();
  ok('it is kept apart from the work', !!mine && !workEpisodes(await stored()).length && !json(await stored()).includes('寒いね'));
  ok('the reader goes on talking', store().chatMode && !!q('.byobu-chat-input') && !q('[data-memory-board]'));
  ok('it is no chat', store().sessions.length === chats && !store().sessions.some((s) => s.kind === 'memory') && store().activeSession?.kind === 'chat');
  await store().selectSession(store().activeSession.id); await sleep(700);
  ok('nor after the list was read again', !store().sessions.some((s) => s.kind === 'memory') && store().memories.length === 1);

  /* ---------- read without a voice ---------- */
  const talking = store().activeSession.id;
  click(q('[data-memory-toggle]')); await board(); click(q('[data-memory-play]'));
  await waitFor(() => open() && store().castTurn, 'reading');
  ok('the name of the reader stands before what the reader said', /^あなた|^You|^ユーザー/.test(said()[0]) || said()[0].length > '寒いね'.length, json(said()));
  const seen = new Set();
  await waitFor(() => { const i = store().castTurn?.index; if (i !== undefined) seen.add(i); if (i >= 1 && open()) seen.add(`${i}:${backdrop()}`); return !open(); }, 'read to its end', 40000);
  ok('without a voice every line stays for a while', [...seen].filter((x) => typeof x === 'number').length >= 5, json([...seen]));
  ok('and the backdrop changes where it changed', [...seen].some((x) => /:inn$/.test(x)) && [...seen].some((x) => /:snow$/.test(x)), json([...seen]));
  ok('the chat is there again, the same one', store().chatMode && store().activeSession?.id === talking);

  /* ---------- a voice that fails ---------- */
  await store().selectCartridge('ep').catch(() => {}); await sleep(100);
  await seed('ep', (s) => { s.cast.a.voice = 'va'; delete s.lines[0].audioParts; delete s.lines[1].audioParts; });
  await store().setTtsConfig(`${location.origin}/v1/audio/speech`, 'm'); voiceWorks = false;
  const part = { id: 'x1', kind: 'memory', title: '声なし', createdAt: Date.now(), who: { a: 'アリス' }, script: { initialCast: ['a'], lines: [{ lineId: 'p', speaker: 'a', text: 'やあ' }, { lineId: 'q', speaker: 'a', text: 'またね' }] } };
  await store().saveEpisode('own', 'x1', () => part); await sleep(80);
  click(q('[data-memory-toggle]')); await board(); click(q('[data-memory-play]')); await waitFor(() => open(), 'open');
  await waitFor(() => /文字だけで続けます/.test(store().notice ?? ''), 'told', 9000).then(() => ok('a voice that cannot be made is told once', true), () => ok('a voice that cannot be made is told once', false, String(store().notice)));
  await ended(20000).then(() => ok('and the memory goes on without it', true), () => ok('and the memory goes on without it', false));
  voiceWorks = true;
  await db.assets.put({ cartridgeId: 'ep', name: 'broken', mime: 'audio/wav', blob: new Blob([new Uint8Array(900)], { type: 'audio/wav' }) }); await assetResolver.refresh('ep'); store().clearNotice();
  const torn = { ...part, id: 'x2', title: '壊れた音', script: { initialCast: ['a'], lines: [{ lineId: '0', speaker: 'narrator', text: '', infoOnly: true, lead: true }, { lineId: 'p', speaker: 'b', text: 'やあ', audioParts: ['voice.wav'] }, { lineId: 'q', speaker: 'b', text: 'またね', audioParts: ['broken'] }, { lineId: 'r', speaker: 'b', text: 'おわり', audioParts: ['voice.wav'] }] } };
  await store().saveEpisode('own', 'x2', () => torn); await board(); click(q('[data-memory="x2"] [data-memory-play]')); await waitFor(() => open(), 'open');
  const passed = new Set(); await waitFor(() => { const i = store().castTurn?.index; if (i !== undefined) passed.add(i); return !open(); }, 'end', 15000).catch(() => {});
  ok('a broken sound in the middle does not stop it', !open() && [1, 2, 3].every((i) => passed.has(i)), json([...passed]));
  ok('and is told with the number of its line', /2行目/.test(store().notice ?? '') && !/\d{4,}/.test(store().notice ?? ''), String(store().notice));
  await store().saveEpisode('own', 'x2', () => null); await db.assets.delete(['ep', 'broken']); await assetResolver.refresh('ep'); store().clearNotice();

  /* ---------- changed, given to the work, deleted ---------- */
  await board();
  click(q('[data-memory-edit]')); await form(); fill(q('[data-keep-title]'), '別れの日'); fill(q('[data-keep-group]'), '喫茶店'); fill(q('[data-keep-date]'), '冬のある日'); fill(q('[data-keep-cover]'), 'alice-happy'); await keep();
  const changed = (await own())[0].episode;
  ok('its card can be changed', changed.title === '別れの日' && changed.date === '冬のある日' && changed.cover === 'alice-happy' && changed.script.lines.length === 2 && /冬のある日/.test(q('[data-memory]').textContent));
  const file = await saveProject('ep', false), text = new TextDecoder('latin1').decode(await file.arrayBuffer());
  const copy = await openProject(new File([file], 'x.byobu'));
  ok('a file of the work does not have it', (await db.sessions.where('cartridgeId').equals(copy.id).count()) === 0 && text.length > 0);
  const full = await openProject(new File([await saveProject('ep', true)], 'x.byobu'));
  const moved = (await db.sessions.where('cartridgeId').equals(full.id).toArray()).filter((s) => s.kind === 'memory');
  ok('a file with the chats does', moved.length === 1 && moved[0].episode.title === '別れの日');
  click(q('[data-memory-give]')); await waitFor(async () => !(await own()).some((s) => s.cartridgeId === 'ep'), 'given');
  ok('given to the work it is there, and only there', workEpisodes(await stored()).map((e) => e.title).join() === '別れの日' && q('[data-memory]').dataset.memoryPlace === 'work');
  const used = await db.assets.get(['ep', 'alice-happy']); void used;
  click(q('[data-memory-delete]')); await waitFor(async () => !workEpisodes(await stored()).length, 'deleted'); await sleep(60);
  ok('deleted, it is gone, and the board says how to begin', !('byobuEpisodes' in (await stored()).data.extensions) && !!q('.memory-none'));

  /* ---------- a restored work has other ids for its rows ---------- */
  await store().selectCartridge(full.id); await waitFor(() => store().activeCartridge?.id === full.id && !store().loading, 'copy'); await sleep(200);
  ok('the copy has its memory on the shelf', store().memories.length === 1);
  await store().saveEpisode('own', 'x1', (now) => ({ ...now, title: '写しの方' })); await sleep(60);
  ok('which is changed in its own row', (await db.sessions.where('cartridgeId').equals(full.id).toArray()).filter((s) => s.kind === 'memory').map((s) => s.title).join() === '写しの方');

  /* ---------- music that had begun before ---------- */
  await seed('ep', (s) => { s.sounds = [{ id: 'm', kind: 'bgm', asset: 'music', start: 1, end: 6, volume: 60, loop: true, enabled: true }]; });
  await db.assets.put({ cartridgeId: 'ep', name: 'music', mime: 'audio/wav', blob: wav(1.7) }); await assetResolver.refresh('ep');
  const begun = [], realStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer) begun.push(this.buffer.duration.toFixed(1)); return realStart.apply(this, a); };
  const { episodeFromScript } = await import('/src/core/episodes.ts'), heardPart = episodeFromScript(store().activeCartridge.card.data.extensions.byobu, 2, 3);
  await store().saveEpisode('own', 's1', () => ({ id: 's1', kind: 'memory', title: '音のある思い出', createdAt: 3, ...heardPart }));
  click(q('[data-memory-toggle]')); await board(); click(q('[data-memory-play]')); await ended();
  ok('music that had begun before the passage is heard in it, with the voices', begun.includes('1.7') && begun.filter((d) => d === '0.3').length >= 2, begun.join());
  AudioBufferSourceNode.prototype.start = realStart;

  /* ---------- a viewing build, read again ---------- */
  await seed('ep', (s) => { s.cast.a.voice = 'va'; });
  const talked = { id: 'w1', kind: 'memory', title: '書き出す思い出', createdAt: 5, who: { a: 'アリス' }, script: { initialCast: ['a'], lines: [
    { lineId: 'p', speaker: 'a', text: '採用した声', audioParts: [EPISODE_VOICE + 'one'] }, { lineId: 'q', speaker: 'a', text: '声のない行', backdrop: { start: show('snow') } }] } };
  const private1 = { ...talked, id: 'o1', title: '秘密の思い出', script: { initialCast: [], lines: [{ lineId: 'r', speaker: 'a', text: '誰にも言わない' }] } };
  await store().saveEpisode('work', 'w1', () => talked, { voices: [{ name: EPISODE_VOICE + 'one', data: await wav(0.5).arrayBuffer() }] });
  await store().saveEpisode('own', 'o1', () => private1);
  const pack = async () => {
    const realUrl = URL.createObjectURL, realClick = HTMLAnchorElement.prototype.click; let blob = null, wrong = null;
    URL.createObjectURL = (o) => { if (o instanceof Blob && o.type === 'application/zip') blob = o; return realUrl.call(URL, o); };
    HTMLAnchorElement.prototype.click = function () {};
    try { const job = packAudio(store().activeCartridge, () => {}); job.catch((e) => { wrong = e; });
      const box = await waitFor(() => { if (wrong) throw wrong; return q('dialog[aria-label="鑑賞版の収録確認"]'); }, 'export dialog');
      click(qa('button', box).find((b) => b.textContent === '鑑賞版を書き出す')); await job; return blob;
    } finally { URL.createObjectURL = realUrl; HTMLAnchorElement.prototype.click = realClick; }
  };
  const built = await pack(), { unzipSync, strFromU8 } = await import('/node_modules/.vite/deps/fflate.js').catch(() => import('/src/core/../../node_modules/fflate/esm/browser.js'));
  const inside = unzipSync(new Uint8Array(await built.arrayBuffer())), all = Object.values(inside).map((b) => (b.length < 200000 ? strFromU8(b, true) : '')).join('');
  const sent = workEpisodes(JSON.parse(strFromU8(inside['card.json'])));
  ok('a viewing build has the memory of the work', sent.length === 1 && sent[0].title === '書き出す思い出');
  ok('and nothing of those of the reader', !strFromU8(inside['card.json']).includes('秘密の思い出') && !strFromU8(inside['card.json']).includes('誰にも言わない') && !!all);
  await store().importCharx(new File([built], 'built.charx')); await waitFor(() => store().activeCartridge?.id !== 'ep' && !store().loading && q('.theatre') && !ttsClient.loadingAudio, 'built work'); await sleep(200);
  const there = (await db.assets.where('cartridgeId').equals(store().activeCartridge.id).primaryKeys()).map((k) => k[1]);
  ok('with its voice and its backdrop', readable(workEpisodes(store().activeCartridge.card)[0])[0].audioParts.every((n) => there.includes(n)) && there.includes('snow'), there.join());
  if (!q('[data-memory-board]')) click(q('[data-memory-toggle]')); await board(); click(q('[data-memory-play]')); await waitFor(() => open() && store().castTurn?.index === 1, 'its second line');
  await waitFor(() => backdrop() === 'snow', 'snow', 3000).then(() => ok('and it is played there', true), () => ok('and it is played there', false, backdrop()));
  await ended();

  /* ---------- the voice of a memory that is the reader's own ---------- */
  await store().selectCartridge('ep'); await waitFor(() => store().activeCartridge?.id === 'ep' && !store().loading, 'first work'); await sleep(150);
  const VOICE = EPISODE_VOICE + 'c'.repeat(32), secret = { ...private1, id: 'o2', title: '声の秘密', script: { initialCast: ['a'], lines: [{ lineId: 'z', speaker: 'a', text: 'ひとりごと', audioParts: [VOICE] }] } };
  await store().saveEpisode('own', 'o2', () => secret, { voices: [{ name: VOICE, data: await wav(0.6).arrayBuffer() }] });
  const proto = Object.getPrototypeOf(ttsClient), realAudio = proto.standardAudio; let big = 0;
  proto.standardAudio = function (id, voice, text, line) { if (text !== '声のない行') return realAudio.call(this, id, voice, text, line); big++; return Promise.resolve([new ArrayBuffer(128 * 1024 * 1024 + 16)]); };
  const over = await pack().then((b) => b, (e) => e); proto.standardAudio = realAudio;
  ok('a voice of a memory that is too long does not stop the export', over instanceof Blob && big > 0, String(over?.message ?? big));
  const inFile = async (logs) => JSON.parse(strFromU8(unzipSync(new Uint8Array(await (await saveProject('ep', logs)).arrayBuffer()))['project.json']));
  const bare = await inFile(false), withLogs = await inFile(true);
  ok('a file without the chats does not have it', !json(bare).includes(VOICE) && bare.work.assetCount === bare.assets.length && json(withLogs).includes(VOICE));
  ok('and can be opened', !!(await openProject(new File([await saveProject('ep', false)], 'y.byobu'))).id);
  const offered = []; const watch = new MutationObserver(() => { const d = q('dialog[aria-label="鑑賞版の収録確認"]'); if (d) offered.push(d.textContent); }); watch.observe(document.body, { childList: true, subtree: true });
  const built2 = unzipSync(new Uint8Array(await (await pack()).arrayBuffer())); watch.disconnect();
  ok('a viewing build neither has it nor offers it', !strFromU8(built2['card.json']).includes(VOICE) && offered.length > 0 && !offered.join().includes(EPISODE_VOICE + 'c'), String(offered.length));
  await store().saveEpisode('work', 'o2', (e) => e, { from: 'own' });
  ok('given to the work, its voice goes along', json(await inFile(false)).includes(VOICE)); await store().saveEpisode('work', 'o2', () => null);

  /* ---------- all of it, kept elsewhere and brought back ---------- */
  await store().selectCartridge('ep'); await waitFor(() => store().activeCartridge?.id === 'ep' && !store().loading, 'first work'); await sleep(150);
  const shelfNow = async (id = 'ep') => json([workEpisodes((await db.cartridges.get(id)).card), (await own()).filter((s) => s.cartridgeId === id).map((s) => s.episode)]), kept = await shelfNow();
  for (const [name, make] of [['full', exportFullBackup], ['light', exportLightBackup]]) {
    const copied = new File([await make()], 'all.byobu.zip');
    if (name === 'full') { const { ids: [id] } = await importBackup(copied, { workIds: ['ep'] }); ok('a backup added as another work has every memory', await shelfNow(id) === kept); await store().deleteCartridge?.(id); }
    await store().saveEpisode('own', 'o1', () => null);
    // A light one is only for the very same works; what is kept apart from them it brings back.
    if (name === 'full') await store().saveEpisode('work', 'w1', (e) => ({ ...e, title: 'x' }));
    ok(`changed meanwhile (${name})`, await shelfNow() !== kept);
    await importBackup(copied, { mode: 'replace', confirm: () => true }); ok(`a ${name} backup put in the place of all brings every memory back`, await shelfNow() === kept);
    await store().bootstrap(); await store().selectCartridge('ep'); await waitFor(() => store().activeCartridge?.id === 'ep' && !store().loading, 'restored'); await sleep(150);
  }

  /* ---------- the voice goes with the memory, if nothing else uses it ---------- */
  const voiceThere = async () => !!await db.assets.get(['ep', EPISODE_VOICE + 'one']);
  await store().saveEpisode('own', 'twin', () => ({ ...talked, id: 'twin' })); await store().saveEpisode('work', 'w1', () => null);
  ok('a voice that another memory has stays', await voiceThere());
  await store().saveEpisode('own', 'twin', () => null);
  ok('and goes with the last one', !await voiceThere() && store().activeCartridge.assetCount === await db.assets.where('cartridgeId').equals('ep').count());

  /* ---------- the menu of a character ---------- */
  await seed();
  const mem = (id, group, title, at) => ({ id, kind: 'memory', title, group, createdAt: at, who: { a: 'アリス' }, script: { initialCast: ['a'], lines: [{ lineId: id, speaker: 'a', text: title, audioParts: ['voice.wav'] }] } });
  for (const m of [mem('m1', '喫茶店での会話', '初めての珈琲', Date.UTC(2026, 11, 3)), mem('m2', '喫茶店での会話', '雨宿り', Date.UTC(2026, 11, 20)), mem('m3', undefined, '雪の朝', Date.UTC(2027, 0, 1))]) await store().saveEpisode('own', m.id, () => m);
  useViewerStore.setState({ viewMode: 'char_portrait', activeCharSlot: 1 }); await sleep(150);
  click(await waitFor(() => q('[data-memory-menu-open]'), 'menu')); await sleep(40);
  ok('the headings come first', qa('[data-memory-menu-group]').map((b) => b.textContent).join('|') === '喫茶店での会話 ›|雪の朝', qa('[data-memory-menu-group]').map((b) => b.textContent).join('|'));
  click(qa('[data-memory-menu-group]')[0]); await sleep(40);
  ok('then the days', qa('[data-memory-menu-item]').map((b) => b.textContent).join('|') === '2026年12月3日初めての珈琲|2026年12月20日雨宿り', qa('[data-memory-menu-item]').map((b) => b.textContent).join('|'));
  await shoot('menu'); await shoot('390x844-menu');
  click(qa('[data-memory-menu-item]')[1]); await waitFor(() => open(), 'from the menu');
  ok('it plays the one that was chosen', open().item.episode.id === 'm2' && !!q('.theatre'));
  await ended();
  ok('and ends at the same portrait, without the board', store().viewMode === 'char_portrait' && store().activeCharSlot === 1 && !q('[data-memory-board]'));
  useViewerStore.setState({ viewMode: 'char_portrait', activeCharSlot: 2 }); await sleep(120);
  ok('who is in none has no menu', !q('[data-memory-menu]'));

  /* ---------- a long title does not make the bar wider ---------- */
  const LONG = '胡粉と茶屋にて：好きな食べ物と、雪の庭で過ごした長い午後のこと';
  const world = structuredClone(store().activeCartridge.card.data.extensions.byobuWorld);
  for (const alone of [false, true]) {
    await store().saveWorldManifest({ ...world, axes: alone ? [] : [{ id: 'time', label: '時間帯', dock: 'left', applyMode: 'immediate', options: [{ id: 'day', label: '昼の庭にする' }, { id: 'night', label: '夜' }] }] });
    for (const m of [mem('l1', LONG + '（まとまり）', LONG, 5), mem('l2', LONG + '（まとまり）', LONG + '２', 6), mem('l3', undefined, 'Averyveryverylongtitlewithoutanyspaceswhatsoever', 7)]) await store().saveEpisode('own', m.id, () => m);
    useViewerStore.setState({ viewMode: 'char_portrait', activeCharSlot: 1 }); await sleep(150);
    const bar = await waitFor(() => q('[data-world-axis-bar="left"]'), 'bar'), wide = () => Math.round(bar.getBoundingClientRect().width * 10) / 10, inside = () => qa('[data-memory-menu] button', bar).every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= bar.getBoundingClientRect().right);
    if (q('[data-memory-menu-open]', bar).getAttribute('aria-expanded') === 'true') click(q('[data-memory-menu-open]', bar)); await sleep(40);
    const menu = q('[data-memory-menu]', bar); menu.style.display = 'none'; const without = wide(); menu.style.display = ''; const closed = wide();
    click(q('[data-memory-menu-open]', bar)); await sleep(60); const opened = wide(), fits = inside();
    click(qa('[data-memory-menu-group]', bar).find((b) => b.textContent.includes('まとまり'))); await sleep(60);
    ok(`the bar keeps its width with long titles in it${alone ? ', also alone' : ''}`, closed === opened && opened === wide() && fits && inside() && (alone || without === closed), json([without, closed, opened, wide(), fits, inside()]));
    await shoot(`menu-long${alone ? '-alone' : ''}`); await shoot(`390x844-menu-long${alone ? '-alone' : ''}`);
    click(q('[data-memory-menu-open]', bar)); await sleep(40);
  }
  for (const id of ['l1', 'l2', 'l3']) await store().saveEpisode('own', id, () => null);

  /* ---------- a figure that is held, and a script that changes meanwhile ---------- */
  store().setViewMode('multi'); useViewerStore.setState({ localVarOverrides: { fuf_fold: 'x', fuf_slk2: 'lock', fuf_slocked: 'locked', fuf_swho: 'b' }, stagePosition: { owner: store().activeCartridge, index: 4 } });
  const slots = () => json(Object.entries(store().localVarOverrides).filter(([k, v]) => /slk|slocked|swho|swtn/.test(k) && v)), held = slots(), nav = await import('/src/store/episodes.ts'), m1 = () => ({ place: 'own', episode: store().memories.find((m) => m.episode.id === 'm1').episode });
  nav.openEpisode(m1(), false); await sleep(60); store().toggleSlotLock(1); await sleep(30);
  { const c = structuredClone(store().activeCartridge); c.card.data.extensions.byobu.lines.splice(1, 1); useViewerStore.setState({ activeCartridge: c }); } await sleep(60); nav.closeEpisode(); await sleep(60);
  ok('a figure that was held is held again, and no other', slots() === held, json(store().localVarOverrides));
  const where = store().activeCartridge.card.data.extensions.byobu.lines[store().stagePosition.index];
  ok('the same line is there again, though one before it has gone', where?.lineId === 'l5' && store().stagePosition.index === 3, json([where?.lineId, store().stagePosition.index]));
  useViewerStore.setState({ localVarOverrides: {} });

  /* ---------- the end of a line, and a new name for clothes ---------- */
  await seed(); await store().saveEpisode('own', 'm1', () => mem('m1', '喫茶店での会話', '初めての珈琲', 1));
  const { markCastEnded, useCastEnd, clearCastEnded: unend } = await import('/src/store/castPreview.ts');
  useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index: 3 } }); await sleep(60); markCastEnded('ep', 3); await sleep(30);
  nav.openEpisode(m1(), false); await sleep(200); const during = useCastEnd.getState().end; nav.closeEpisode(); await sleep(200);
  ok('whoever had gone at the end of the line has gone', during === null && json(useCastEnd.getState().end) === json({ owner: 'ep', index: 3 }), json([during, useCastEnd.getState().end])); unend();
  useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index: 3 } }); await sleep(60); markCastEnded('ep', 3); await sleep(30);
  await store().saveEpisode('work', 'beside', () => ({ ...m1().episode, id: 'beside' })); await sleep(120);
  ok('and stays so when a memory of the work is saved', json(useCastEnd.getState().end) === json({ owner: 'ep', index: 3 })); await store().saveEpisode('work', 'beside', () => null); unend();
  const actor = store().activeCartridge.card.data.extensions.byobu.cast.a, faces = actor.expressions ?? actor.sprites, dressed = { name: actor.name, slot: actor.slot, voice: actor.voice ?? '', expressions: faces };
  await store().saveCastActor('a', { ...dressed, outfits: { 着物: faces.normal } });
  const one1 = m1().episode; await store().saveEpisode('own', 'worn', () => ({ ...one1, id: 'worn', script: { ...one1.script, lines: one1.script.lines.map((l, i) => (i ? l : { ...l, looks: { a: { outfit: '着物' } } })) } }));
  await store().saveCastActor('a', { ...dressed, outfits: { 晴れ着: faces.normal }, outfitMotionSources: { 晴れ着: '着物' } });
  const wornIn1 = (rows) => rows.find((s) => s.episode?.id === 'worn')?.episode.script.lines[0].looks?.a?.outfit, keptName = wornIn1(await db.sessions.toArray());
  ok('a new name for clothes is in the memories at once', wornIn1(store().memories) === '晴れ着' && keptName === '晴れ着', json([wornIn1(store().memories), keptName]));
  await store().saveEpisode('own', 'worn', () => null);

  /* ---------- music under lines that nobody speaks ---------- */
  await seed('ep', (s) => { for (const l of s.lines) delete l.audioParts; s.sounds = [{ id: 'm', kind: 'bgm', asset: 'music', start: 1, end: 6, volume: 60, loop: true, enabled: true }]; s.lines[1].art = { asset: 'cg', endLine: 6, enter: 'fade', ms: 100 }; });
  await db.assets.bulkPut([{ cartridgeId: 'ep', name: 'music', mime: 'audio/wav', blob: wav(1.7) }, { cartridgeId: 'ep', name: 'cg', mime: 'image/png', blob: await picture('#8a5a2b') }]); const row0 = await db.cartridges.get('ep'); await db.cartridges.put({ ...row0, assetCount: await db.assets.count() }); await store().bootstrap(); await store().selectCartridge('ep'); await waitFor(() => !store().loading && !ttsClient.loadingAudio, 'again'); await assetResolver.refresh('ep'); await sleep(150);
  const notes = [], start0 = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...a) { if (this.buffer) notes.push(this.buffer.duration.toFixed(1)); return start0.apply(this, a); };
  const still = (await import('/src/core/episodes.ts')).episodeFromScript(store().activeCartridge.card.data.extensions.byobu, 0, 1);
  await store().saveEpisode('own', 'q1', () => ({ id: 'q1', kind: 'memory', title: '声のない思い出', createdAt: 3, ...still }));
  nav.openEpisode({ place: 'own', episode: store().memories[0].episode }, false); await waitFor(() => store().castTurn?.playing, 'quiet line'); await sleep(500);
  ok('music is heard under lines without a voice', notes.includes('1.7'), notes.join());
  click(q('[data-cast-play]')); await sleep(60); const held1 = store().castTurn?.index; await sleep(2800);
  ok('which can be paused like any other', store().castTurn?.paused && store().castTurn.index === held1, json(store().castTurn?.index)); click(q('[data-cast-play]'));
  await ended(20000).then(() => ok('and come to their end', true), () => ok('and come to their end', false)); AudioBufferSourceNode.prototype.start = start0;
  ok('nothing was wrong with them', !store().notice, String(store().notice));

  /* ---------- a chat under a picture ---------- */
  useViewerStore.setState({ stagePosition: { owner: store().activeCartridge, index: 2 } }); store().setChatMode(true); await store().createChatSession('絵の下'); await sleep(100); await say('きれいな絵だね', 'アリス「そうね」');
  const before1 = !!q('.theatre .stage-art'); click(q('[data-chat-tools]', qa('.byobu-chat-bubble')[1])); await sleep(40); click(q('[data-chat-keep]')); await form(); await keep();
  nav.openEpisode({ place: 'own', episode: store().memories.find((m) => m.episode.id !== 'q1').episode }, false); await waitFor(() => store().castTurn?.index >= 1, 'first line'); await sleep(200);
  ok('the picture over the stage is in the memory of a chat as well', before1 && !!q('.theatre .stage-art'), json([before1, !!q('.theatre .stage-art')])); nav.closeEpisode();

  /* ---------- what would be remembered can be tried without the AI ---------- */
  const chunk = (id, summary, n, more = {}) => ({ id, summary, keywords: [], importance: 3, pinned: false, fromIndex: n, toIndex: n + 1, createdAt: n, ...more });
  useViewerStore.setState({ activeSession: { ...store().activeSession, memory: { revision: 1, clearRevision: 0, summarizedUpTo: 8, chunks: [chunk('c1', 'アリスと喫茶店で雨宿りをした。', 0), chunk('c2', '森で道に迷った。', 2), chunk('c3', '港で船を見た。', 4)] } } });
  let sentNow = 0; const fetch0 = window.fetch; window.fetch = (...a) => { if (String(a[0]?.url ?? a[0]).includes('/mock-llm/')) sentNow += 1; return fetch0(...a); };
  useViewerStore.setState({ overlayMode: 'settings', llmSettings: (store().llmSettings || 0) + 1 }); await sleep(600);
  const tab = await waitFor(() => q('#llm-tab-memory') ?? (click(qa('button').find((b) => /LLM/.test(b.textContent + b.title))), null), 'memory tab', 6000).catch(() => null);
  if (tab) { click(tab); const box = await waitFor(() => q('[data-memory-probe-words]'), 'probe'); fill(box, '前に喫茶店で話したこと、覚えてる？'); await sleep(80);
    const list = () => qa('[data-memory-probe-why]').map((e) => e.dataset.memoryProbeWhy + ':' + e.textContent);
    ok('the memory that a sentence brings back is shown, and why', list().length === 2 && /^words:.*喫茶/.test(list()[0]) && /^latest:.*港/.test(list()[1]), json(list()));
    ok('nothing goes to the AI for it', sentNow === 0); ok('it is said that each chat has its own', !!q('[data-memory-per-chat]') && !document.body.textContent.includes('Hypa')); await shoot('probe'); await shoot('390x844-probe');
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { setLanguage(lang, { persist: false }); await sleep(200); const card = q('[data-memory-probe]').cloneNode(true); qa('li span', card).forEach((e) => e.remove()); const words = card.textContent.replace(/喫茶店|喫茶|店|アリス/g, '') + q('[data-memory-probe-words]').placeholder; ok(`the trial is in the language of the reader: ${lang}`, !/[\u3040-\u30fa\u30fc-\u30ff]/.test(words), words); }
    setLanguage('ja', { persist: false });
  } else ok('the memory tab opens', false);
  window.fetch = fetch0; useViewerStore.setState({ overlayMode: '', llmSettings: 0 }); store().setChatMode(false); await sleep(100);
  await seed(); for (const m of [mem('m1', '喫茶店での会話', '初めての珈琲', 1), mem('m2', '喫茶店での会話', '雨宿り', 2), mem('m3', undefined, '雪の朝', 3)]) await store().saveEpisode('own', m.id, () => m);

  /* ---------- on a phone, and in other languages ---------- */
  const long = { ...mem('m4', '', 'とても長い題名の思い出で、狭い画面では一行に入りきらないもの', 1), script: { initialCast: ['a'], lines: Array.from({ length: 12 }, (_, i) => ({ lineId: 'x' + i, speaker: 'a', text: `長い会話の${i + 1}行目です。` })) } };
  await store().saveEpisode('own', 'm4', () => long); store().setViewMode('multi');
  for (const size of ['390x844', '390x640', '844x390']) {
    window.__hold = size; await sleep(700);
    useEpisodes.setState({ board: false }); (await import('/src/store/episodes.ts')).openEpisode({ place: 'own', episode: store().memories.find((m) => m.episode.id === 'm4').episode }, false);
    await waitFor(() => open() && store().castTurn, 'on the phone'); click(q('[data-cast-play]')); await sleep(200);
    const row = (n) => { const r = q(`[data-line="${n}"]`)?.getBoundingClientRect(); return !!r && !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest(`[data-line="${n}"]`); };
    const back = size === '844x390' ? '[data-episode-back]' : '[data-memory-toggle]';
    ok(`${size}: the line that is played can be read`, row(store().castTurn.index), `${q('.byobu-chat-scroll').clientHeight}px of lines`);
    const last = qa('[data-line] button').filter((b) => b.closest('[data-line="11"]'))[0]; click(last); await sleep(400);
    await waitFor(() => store().castTurn?.index === 11 && row(11), 'last line', 4000).catch(() => {});
    ok(`${size}: also the last one`, store().castTurn?.index === 11 && row(11), String(store().castTurn?.index));
    ok(`${size}: the title is there, and the way back in reach`, document.body.textContent.includes('とても長い題名') && reach(back) && reach('[data-cast-play]') && document.documentElement.scrollWidth <= innerWidth);
    await shoot(`held-${size}-episode`); click(q(back)); await sleep(100); ok(`${size}: which leads back`, !open());
  }
  window.__hold = ''; await sleep(500); await store().saveEpisode('own', 'm4', () => null);
  store().setViewMode('multi'); click(q('[data-memory-toggle]')); await board();
  await shoot('390x844-board'); await shoot('844x390-board');
  for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) {
    setLanguage(lang, { persist: false }); await sleep(250);
    const left = (root) => { const copyOf = root.cloneNode(true); qa('[data-i18n-ignore]', copyOf).forEach((e) => e.remove()); const words = [copyOf.textContent, ...qa('[title],[aria-label],[placeholder]', copyOf).flatMap((e) => [e.title, e.getAttribute('aria-label'), e.placeholder])].filter(Boolean); return words.filter((t) => /[\u3040-\u30fa\u30fc-\u30ff]/.test(t) || ((lang === 'en' || lang === 'ko') && /[\u4e00-\u9fff]/.test(t))); };
    const rest = left(q('[data-memory-board]'));
    click(q('[data-memory-edit]')); await form(); await sleep(200); rest.push(...left(q('.keep-pane'))); useEpisodes.setState({ keep: { from: 'script', index: 0 } }); await sleep(250); rest.push(...left(q('.keep-pane')));
    useEpisodes.setState({ keep: null }); await sleep(60);
    ok(`nothing is left in Japanese: ${lang}`, !rest.length, json(rest.slice(0, 4)));
  }
  setLanguage('ja', { persist: false });
  ok('no external request', !window.__castArchiveFetchCalls.length, json(window.__castArchiveFetchCalls));
  void assetResolver;
}

export async function run() {
  const checks = [], failed = [];
  await Promise.race([scenario(checks, failed), sleep(300000).then(() => { throw Error('overall timeout'); })]).catch((e) => { failed.push('ABORT ' + (e?.stack ?? e)); });
  return { checks, failed };
}

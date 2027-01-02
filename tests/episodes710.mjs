// Episodes: small scripts of their own, copied from the script or from a chat.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coverOf, sameEpisode, EPISODE_LINES, episodeAssets, episodeFromChat, episodeFromScript, episodeWork, firstWords, isLead, lineNumber, peopleIn, readable, readEpisode, readingTime,
  shelfGroups, voiceLine, withEpisode, workEpisodes,
} from '../src/core/episodes.ts';
import { appearanceAt, wearKey, wearValue } from '../src/core/appearance.ts';
import { backdropAt } from '../src/core/backdrop.ts';
import { castIds } from '../src/core/castCue.ts';
import { cueAt, travel } from '../src/core/curtain.ts';
import { at as directionAt } from '../src/core/placement.ts';
import { validSounds } from '../src/core/sound.ts';
import { nativeVars } from '../src/core/native.ts';
import { assetUsages, tracksForAsset } from '../src/core/assetTrashModel.ts';
import { ownVoices } from '../src/core/ownVoices.ts';
import { stripPrivateForAudience } from '../src/core/audienceStrip.ts';

const cast = () => ({
  narrator: { name: '語り', voice: '', slot: 0 },
  a: { name: 'アリス', voice: 'va', slot: 1, expressions: { normal: 'a0', happy: 'a1', sad: 'a2' }, outfits: { 冬服: 'aw' } },
  b: { name: 'ボブ', voice: 'vb', slot: 2, expressions: { normal: 'b0', happy: 'b1' } },
  c: { name: 'カイ', voice: 'vc', slot: 2, expressions: { normal: 'c0' } },
});
const L = (speaker, text, more = {}) => ({ lineId: `id-${text}`, speaker, text, ...more });
const script = () => ({
  cast: cast(), initialCast: ['a'], background: 'room',
  lines: [
    L('narrator', '0', { backdrop: { start: { op: 'show', asset: 'street' } }, art: { asset: 'cg', endLine: 4, enter: 'fade', savedCamera: { x: 1 } } }),
    L('a', '1', { looks: { a: { expression: 'sad', outfit: '冬服' } } }),
    L('a', '2', { enter: ['b'] }),
    L('b', '3', { expression: 'happy', takeDraft: { x: 1 }, detachedAudioParts: ['old'], audioParts: ['v3'] }),
    L('a', '4', { afterCast: { replace: { b: 'c' } } }),
    L('c', '5', { backdrop: { start: { op: 'reset' } } }),
    L('a', '6', { art: { asset: 'cg2', endLine: 8 } }),
    L('a', '7'),
  ],
  sounds: [
    { id: 'm', kind: 'bgm', asset: 'music', start: 1, end: 8, volume: 50, loop: true, enabled: true, timing: 'before', offsetMs: 900 },
    { id: 's', kind: 'se', asset: 'bell', start: 2, end: 2, volume: 50, loop: false, enabled: true },
    { id: 'd', kind: 'se', asset: 'door', start: 5, end: 5, volume: 50, loop: false, enabled: true },
    { id: 'off', kind: 'se', asset: 'none', start: 5, end: 5, volume: 50, loop: false, enabled: false },
  ],
  book: { base: { zoom: 110 }, scenes: { 1: { zoom: 120, changes: { zoom: 120 } }, 6: { zoom: 140, changes: { zoom: 140 } } }, lines: { 4: { light: 70, changes: { light: 70 } } } },
});
const work = (s = script(), more = {}) => ({ id: 'w', name: '作品', fileName: 'w', importedAt: 1, assetCount: 0, card: { spec: 'chara_card_v3', data: { name: '作品', extensions: { byobu: s, ...more } } } });
const whole = (part, more = {}) => ({ id: 'e', kind: 'memory', title: '題', createdAt: 1, ...part, ...more });

const chat = () => ({
  script: script(), world: undefined, regex: [], user: { name: '私' }, stageIndex: 0,
  session: {
    messages: [
      { id: 'm0', role: 'user', data: '寒いね' },
      { id: 'm1', role: 'char', data: '「アリス」が笑う。\nアリス「雪だよ」', stageSnapshots: [{ emotions: { a: 'happy' } }] },
      { id: 'm2', role: 'user', data: '本当だ\n\nきれいだね' },
      { id: 'm3', role: 'char', data: 'ボブ「帰ろう」', stageSnapshots: [{ emotions: { b: 'happy', a: 'sad' } }] },
    ],
    worldManualEvents: [{ id: 'e1', atMessageId: 'm1', axes: { [wearKey('a')]: wearValue('冬服') } }],
    backdropEvents: [{ id: 'b1', atMessageId: 'm2', at: 1, cue: { op: 'show', asset: 'snow' }, boardId: 'x', itemId: 'y' }],
  },
});

test('a range of the script looks in its copy as it does in the script, line by line', () => {
  const s = script();
  for (let from = 0; from < s.lines.length; from++) for (let to = from; to < s.lines.length; to++) {
    const part = episodeFromScript(s, from, to), shown = episodeWork(work(s), whole(part)).card.data.extensions.byobu;
    const shift = isLead(shown.lines[0]) ? 1 : 0;
    assert.equal(shown.lines.length, to - from + 1 + shift);
    assert.ok(nativeVars(shown), `${from}-${to}`);
    assert.ok(validSounds(shown.sounds ?? [], shown.lines.length));
    for (let i = from; i <= to; i++) {
      const at = i - from + shift, where = `${from}-${to}: ${i}`;
      assert.equal(shown.lines[at].text, s.lines[i].text);
      for (const phase of ['start', 'end']) {
        assert.deepEqual(castIds(shown, at, phase), castIds(s, i, phase), where);
        assert.equal(backdropAt(shown, at, phase), backdropAt(s, i, phase), where);
      }
      for (const id of castIds(s, i, 'start')) assert.deepEqual(appearanceAt(shown, at, id), appearanceAt(s, i, id), `${where} ${id}`);
      assert.equal(cueAt(shown.lines, at)?.art.asset, cueAt(s.lines, i)?.art.asset, where);
      assert.deepEqual(directionAt(shown.book, at), directionAt(s.book, i), where);
      const heard = (sounds, n) => (sounds ?? []).filter((t) => t.enabled && t.start <= n && t.end >= n).map((t) => t.asset);
      assert.deepEqual(heard(shown.sounds, at + 1), heard(s.sounds, i + 1), where);
    }
  }
});

test('whoever was given a face or clothes before coming in has them in the copy', () => {
  const s = { cast: cast(), initialCast: ['a'], lines: [L('b', '舞台の外から', { looks: { b: { expression: 'happy' } } }), L('a', '始まり'), L('a', 'まだ'), L('b', '来たよ', { enter: ['b'] }), L('b', '続き')] };
  s.cast.b.outfits = { 夏服: 'bw' }; s.lines[0].looks.b.outfit = '夏服';
  for (let from = 0; from < 4; from++) {
    const shown = episodeWork(work(s), whole(episodeFromScript(s, from, 4))).card.data.extensions.byobu, shift = isLead(shown.lines[0]) ? 1 : 0;
    assert.ok(nativeVars(shown));
    for (const i of [3, 4]) assert.deepEqual(appearanceAt(shown, i - from + shift, 'b'), { expression: 'happy', outfit: '夏服' }, `${from}: ${i}`);
  }
});

test('whoever comes in at the end of a line, without a word, is in the memory', () => {
  const s = { cast: cast(), initialCast: ['a'], lines: [L('a', '1', { afterCast: { enter: ['b'] } }), L('a', '2', { afterCast: { replace: { b: 'c' } } }), L('a', '3')] }, one = whole(episodeFromScript(s, 0, 2));
  assert.deepEqual(peopleIn(one).sort(), ['a', 'b', 'c']);
  assert.deepEqual(one.who, { a: 'アリス', b: 'ボブ', c: 'カイ' });
});

test('the picture that lay over the stage under a chat is in its copy, to the last line', () => {
  const source = { ...chat(), stageIndex: 2 }, shown = episodeWork(work(source.script), whole(episodeFromChat(source, 0, 3))).card.data.extensions.byobu;
  assert.ok(nativeVars(shown));
  for (let i = 0; i < shown.lines.length; i++) assert.equal(cueAt(shown.lines, i)?.art.asset, 'cg', String(i));
  assert.equal(cueAt(episodeFromChat({ ...chat(), stageIndex: 5 }, 0, 3).script.lines, 1), null);
  // Before the first line nothing of that line is seen.
  const early = chat(); early.script.lines[0].looks = { a: { expression: 'sad' } };
  assert.notEqual(appearanceAt(episodeWork(work(early.script), whole(episodeFromChat({ ...early, stageIndex: -1 }, 0, 0))).card.data.extensions.byobu, 0, 'a').expression, 'sad');
});

test('a picture that was there already does not come in again, and its camera goes on', () => {
  const view = (zoom) => ({ zoom, x: 50, y: 50 }), cam = (sync) => ({ sync, before: 500, after: 0, from: view(200), to: view(100), ms: 3000, ease: 'linear' });
  const s = (sync) => ({ cast: cast(), initialCast: ['a'], lines: [L('a', '1', { art: { asset: 'cg', enter: 'fade', ms: 900, exit: 'fade', endLine: 4, camera: cam(sync) } }), L('a', '2'), L('a', '3'), L('a', '4')] });
  const lead = (sync, from) => whole(episodeFromScript(s(sync), from, 3)).script.lines[0].art;
  assert.deepEqual([lead(false, 2).enter, lead(false, 2).ms, lead(false, 2).exit], [undefined, undefined, 'fade']); assert.equal(lead(false, 2).exitMs, 900, 'it takes as long to go as before');
  assert.deepEqual([lead(false, 2).camera.from.zoom, lead(false, 2).camera.to.zoom], [100, 100], 'it has arrived');
  assert.deepEqual([lead(true, 2).camera.from.zoom, lead(true, 2).camera.to.zoom, lead(true, 2).camera.before], [150, 100, 0], 'half of the lines are over');
  assert.equal(whole(episodeFromScript(s(true), 0, 3)).script.lines[0].art.enter, 'fade', 'from its own first line on it is as it was');
  assert.equal(travel(cam(true), [0, 1000, 2000]).total, 3000); assert.equal(travel({ ...cam(true), ms: 7000 }, [0, 0]).total, 7000); assert.equal(travel(cam(true), [0, 1000, 2000], 2).offset, 1000);
});

test('the camera of a passage is that of these lines, also where it ends before the picture does', () => {
  const view = (zoom) => ({ zoom, x: 50, y: 50 }), s = (ease, more = {}) => ({ cast: cast(), initialCast: ['a'], lines: [L('a', '1', { art: { asset: 'cg', endLine: 5, camera: { sync: true, before: 0, after: 0, from: view(200), to: view(100), ms: 3000, ease, ...more } } }), L('a', '2'), L('a', '3'), L('a', '4'), L('a', '5')] });
  const way = (ease, from, to, more) => whole(episodeFromScript(s(ease, more), from, to)).script.lines.find((l) => l.art).art.camera, zooms = (c) => [c.from.zoom, c.to.zoom];
  const last = cueAt(s('linear').lines, 0).end + 1, at = (n) => 200 - 100 * n / last;
  for (const [from, to] of [[1, 1], [0, 1], [1, 2], [0, 3], [1, 3], [0, 0]]) assert.deepEqual(zooms(way('linear', from, to)).map(Math.round), [at(from), at(Math.min(to + 1, last))].map(Math.round), `${from}-${to}`);
  // One passage goes on where the one before it has ended, whatever the curve is.
  for (const ease of ['linear', 'ease-in-out']) assert.equal(way(ease, 0, 1).to.zoom, way(ease, 2, 2).from.zoom, ease);
  assert.ok(way('ease-in-out', 1, 2).from.zoom > at(1), 'it begins slowly');
  const waits = way('linear', 2, last - 1, { before: 800, after: 1200 }); assert.deepEqual([waits.before, waits.after], [0, Math.round(1200 * (1 - 2 / last))]);
  const whole1 = way('ease-in-out', 0, last - 1, { before: 800, after: 1200 }); assert.deepEqual([whole1.before, whole1.after, whole1.ease, ...zooms(whole1)], [800, 1200, 'ease-in-out', 200, 100], 'all of it is as it was');
  assert.deepEqual(zooms(whole(episodeFromScript(s('linear', { sync: false }), 0, 1)).script.lines[0].art.camera), [200, 100], 'one with a time of its own keeps it');
});

test('without a backdrop on stage, the one of the script is not on the card either', () => {
  const e = whole({ who: {}, script: { background: 'room', initialCast: ['a'], lines: [{ speaker: 'narrator', text: '', infoOnly: true, lead: true, backdrop: { start: { op: 'hide' } } }, L('a', 'x')] } });
  assert.notEqual(coverOf(e, cast()), 'room');
});

test('what the reader was asked about can be told from what has been written since', () => {
  const e = whole(episodeFromScript(script(), 2, 4));
  assert.ok(sameEpisode(e, structuredClone(e)));
  for (const more of [{ title: 'x' }, { group: 'x' }, { date: 'x' }, { cover: 'x' }, { script: { ...e.script, lines: e.script.lines.slice(1) } }]) assert.ok(!sameEpisode(e, { ...e, ...more }), Object.keys(more)[0]);
});

test('a sound that only a memory of the reader has is told apart from those of the work', () => {
  const one = `byobu_episode_${'a'.repeat(32)}`, left = `byobu_episode_${'b'.repeat(32)}`, named = 'byobu_episode_song', names = [one, left, named, 'v3'];
  const mine = whole({ who: {}, script: { initialCast: ['a'], lines: [L('a', 'x', { audioParts: [one, 'v3'] })] } }), card = work().card;
  assert.deepEqual([...ownVoices(card, null, names, [{ episode: mine }])], [one, left], 'also one that an earlier version left behind');
  assert.deepEqual([...ownVoices(withEpisode(card, 'e', mine), null, names, [{ episode: mine }])], [left], 'a memory of the work has it as well');
  const script1 = script(); script1.lines[1].audioParts = [one];
  assert.deepEqual([...ownVoices(work(script1).card, null, names, [{ episode: mine }])], [left]);
});

test('a sound cannot become shorter than a memory needs it', () => {
  const s = script(); Object.assign(s.sounds[0], { trimStartMs: 0, trimEndMs: 5000 });
  const one = whole(episodeFromScript(s, 2, 4)), plain = work({ ...script(), sounds: [] }).card;
  assert.equal(tracksForAsset(plain, undefined, 'music').length, 0);
  assert.equal(tracksForAsset(withEpisode(plain, 'e', one), undefined, 'music')[0].trimEndMs, 5000);
  assert.equal(tracksForAsset(plain, undefined, 'music', [{ episode: one }])[0].trimEndMs, 5000);
});

test('it is a copy: nothing of the work on a line comes along, and the lines are others', () => {
  const s = script(), before = structuredClone(s), part = episodeFromScript(s, 3, 4);
  const line = readable(whole(part))[0];
  assert.equal(line.takeDraft, undefined);
  assert.equal(line.detachedAudioParts, undefined);
  assert.notEqual(line.lineId, s.lines[3].lineId);
  assert.deepEqual(line.audioParts, ['v3']);
  line.audioParts.push('x');
  assert.deepEqual(s, before);
  assert.throws(() => episodeFromScript(s, 4, 3));
  assert.throws(() => episodeFromScript(s, 0, 99));
});

test('a chosen take stands for the voice of its line, and one that has not been checked for none', () => {
  const s = script();
  const lines = readable(whole(episodeFromScript(s, 2, 4, (i) => ({ 2: ['take'], 3: null })[i])));
  assert.deepEqual(lines.map((l) => l.audioParts), [['take'], undefined, undefined]);
});


test('a chat is kept as it was seen: who spoke, the faces, the clothes and the backdrop', () => {
  const source = chat(), part = episodeFromChat(source, 0, 3);
  const shown = episodeWork(work(source.script), whole(part)).card.data.extensions.byobu, lines = shown.lines;
  assert.ok(nativeVars(shown));
  const row = (text) => lines.findIndex((l) => l.text === text);
  assert.equal(shown.cast[lines[row('寒いね')].speaker].name, '私');
  assert.equal(lines[row('雪だよ')].speaker, 'a');
  assert.equal(lines[row('帰ろう')].speaker, 'b');
  assert.ok(row('きれいだね') > row('本当だ'));
  // Before the reply the face was another one; the one told at the end of the chat comes only there.
  assert.notEqual(appearanceAt(shown, row('寒いね'), 'a').expression, 'happy');
  assert.equal(appearanceAt(shown, row('雪だよ'), 'a').expression, 'happy');
  assert.equal(appearanceAt(shown, row('帰ろう'), 'a').expression, 'sad');
  assert.equal(appearanceAt(shown, row('帰ろう'), 'b').expression, 'happy');
  // What was done after a message is seen from the next one on.
  assert.equal(appearanceAt(shown, row('雪だよ'), 'a').outfit, undefined);
  assert.equal(appearanceAt(shown, row('本当だ'), 'a').outfit, '冬服');
  assert.equal(backdropAt(shown, row('きれいだね'), 'start'), 'street');
  assert.equal(backdropAt(shown, row('帰ろう'), 'start'), 'snow');
});

test('a part of a chat begins as things were then', () => {
  const source = chat(), part = episodeFromChat(source, 3, 3), shown = episodeWork(work(source.script), whole(part)).card.data.extensions.byobu;
  const i = shown.lines.findIndex((l) => l.text === '帰ろう');
  assert.equal(appearanceAt(shown, i, 'a').outfit, '冬服');
  assert.equal(backdropAt(shown, i, 'start'), 'snow');
  assert.deepEqual(peopleIn(whole(part)).sort(), ['a', 'b']);
});

test('the reader is nobody of the cast, even if one is called so', () => {
  const source = chat();
  source.script.cast.reader = { name: '朗読者', voice: '', slot: 0 };
  const part = episodeFromChat(source, 0, 1), speaker = readable(whole(part))[0].speaker;
  assert.notEqual(speaker, 'reader');
  assert.equal(part.who[speaker], '私');
  // Who plays one of the cast is that one.
  assert.equal(readable(whole(episodeFromChat({ ...chat(), user: { name: 'アリス', actorId: 'a' } }, 0, 0)))[0].speaker, 'a');
});

test('it can be read when somebody has left the cast, or two share a place', () => {
  const s = script(), part = episodeFromScript(s, 2, 5), now = script();
  delete now.cast.b;
  now.cast.c.slot = 1;
  now.lines = [L('a', 'x')];
  const shown = episodeWork(work(now), whole(part)).card.data.extensions.byobu;
  assert.ok(nativeVars(shown));
  assert.equal(shown.cast.b.name, 'ボブ');
  assert.deepEqual(shown.lines.filter((l) => !isLead(l)).map((l) => l.text), ['2', '3', '4', '5']);
  assert.equal(now.cast.b, undefined);
});

test('the shelf of the work: others stay as they are written', () => {
  const strange = { id: 'later', format: 9, something: [1] };
  let card = work(script(), { byobuEpisodes: { version: 1, items: [strange], more: 1 } }).card;
  const one = whole(episodeFromScript(script(), 0, 1));
  card = withEpisode(card, 'e', one);
  assert.deepEqual(workEpisodes(card).map((e) => e.id), ['e']);
  card = withEpisode(card, 'e', { ...one, title: '別' });
  assert.equal(workEpisodes(card)[0].title, '別');
  card = withEpisode(card, 'e', null);
  assert.deepEqual(card.data.extensions.byobuEpisodes, { version: 1, items: [strange], more: 1 });
  assert.equal('byobuEpisodes' in withEpisode(work().card, 'none', null).data.extensions, false);
});

test('what a file brings along is not trusted', () => {
  const good = whole(episodeFromScript(script(), 0, 2));
  for (const bad of [null, 1, {}, { ...good, script: null }, { ...good, script: { lines: [] } }, { ...good, script: { lines: [{ speaker: '__proto__', text: 'x' }] } }, { ...good, script: { lines: [{ speaker: 'a' }] } }]) assert.equal(readEpisode(bad), null);
  const odd = readEpisode({ ...good, title: 3, cover: {}, who: { a: 1, __proto__: 'x', b: 'ボブ' }, script: { ...good.script, sounds: [{ id: 1 }], book: [], initialCast: 'a', lines: [{ speaker: 'a', text: 'x', audioParts: 'no', art: 5 }] } });
  assert.equal(odd.title, '');
  assert.deepEqual(odd.who, { b: 'ボブ' });
  assert.equal(odd.script.sounds, undefined);
  assert.deepEqual(odd.script.lines, [{ speaker: 'a', text: 'x' }]);
  assert.ok(episodeWork(work(), odd));
});

test('its materials are in use, and say where', () => {
  const part = episodeFromScript(script(), 3, 6, (i) => (i === 3 ? ['voice'] : undefined)), one = whole(part, { cover: 'front' });
  assert.deepEqual(episodeAssets(one).sort(), ['cg', 'cg2', 'door', 'front', 'music', 'room', 'street', 'voice']);
  const empty = { ...script(), lines: [L('a', 'x')], sounds: [], background: undefined };
  const inWork = assetUsages(withEpisode(work(empty).card, 'e', one));
  assert.deepEqual(inWork.get('street'), ['作品の思い出「題」']);
  const own = assetUsages(work(empty).card, undefined, undefined, [{ messages: [], scriptstate: {}, episode: one }]);
  assert.deepEqual(own.get('voice'), ['思い出「題」']);
});

test('a viewing build has those of the work, without what is only for its author', () => {
  const one = whole(episodeFromScript(script(), 0, 3), { secret: 'x' });
  one.script.lines[0].reading = 'よみ';
  const out = stripPrivateForAudience(structuredClone(withEpisode(work().card, 'e', one)));
  const [kept] = out.data.extensions.byobuEpisodes.items;
  assert.equal(kept.secret, undefined);
  assert.equal(kept.script.lines[0].reading, undefined);
  assert.equal(readEpisode(kept).script.lines.length, one.script.lines.length);
  assert.equal('byobuEpisodes' in stripPrivateForAudience(structuredClone(work().card)).data.extensions, false);
});

test('the menu of a character: by heading, and only what that one is in', () => {
  const part = (from, to) => episodeFromScript(script(), from, to);
  const shelf = [
    { place: 'own', episode: whole(part(3, 3), { id: '2', createdAt: 2, group: '喫茶店' }) },
    { place: 'work', episode: whole(part(0, 1), { id: '1', createdAt: 1, title: '雪の日' }) },
    { place: 'own', episode: whole(part(2, 3), { id: '3', createdAt: 3, group: '喫茶店' }) },
  ];
  assert.deepEqual(shelfGroups(shelf, 'a').map((g) => [g.label, g.items.map((i) => i.episode.id)]), [['雪の日', ['1']], ['喫茶店', ['2', '3']]]);
  assert.deepEqual(shelfGroups(shelf, 'b').map((g) => g.label), ['喫茶店']);
  assert.deepEqual(shelfGroups(shelf, 'c'), []);
});

test('no memory is taken for a chat, nor given to another app', async () => {
  const { readFileSync, readdirSync, statSync } = await import('node:fs');
  const { buildStCardJson } = await import('../src/core/stCards.ts');
  const root = new URL('../src/', import.meta.url);
  const files = (dir) => readdirSync(dir).flatMap((f) => { const u = new URL(f, dir); return statSync(u).isDirectory() ? files(new URL(`${f}/`, dir)) : [u]; });
  // Whoever reads the rows of a work newest first makes the list of chats of them.
  for (const file of files(root).filter((f) => /\.tsx?$/.test(f.pathname))) for (const [read] of readFileSync(file, 'utf8').matchAll(/db\.sessions\s*\.where\('cartridgeId'\)\s*\.equals\(\w+\)\s*\.reverse\(\)[\s\S]{0,160}/g)) assert.match(read, /kind !== 'memory'/, file.pathname);
  const one = whole(episodeFromScript(script(), 0, 1));
  assert.equal(JSON.stringify(buildStCardJson(withEpisode(work().card, 'e', one))).includes('byobuEpisodes'), false);
});

test('numbers, covers and names', () => {
  assert.equal(voiceLine(work(), 3), 3);
  assert.equal(voiceLine(episodeWork(work(), whole(episodeFromScript(script(), 0, 1))), 3), EPISODE_LINES + 3);
  const led = episodeWork(work(), whole(episodeFromScript(script(), 3, 5)));
  assert.ok(isLead(led.card.data.extensions.byobu.lines[0]));
  assert.equal(lineNumber(voiceLine(led, 2)), 2);
  assert.equal(lineNumber(3), 4);
  assert.equal(coverOf(whole(episodeFromScript(script(), 7, 7)), cast()), 'cg2');
  assert.equal(coverOf(whole({ who: {}, script: { initialCast: ['a'], lines: [L('a', 'x', { looks: { a: { expression: 'happy' } } })] } }), cast()), 'a1');
  assert.equal(firstWords([L('narrator', '風'), L('a', 'あ'.repeat(30))]), `${'あ'.repeat(24)}…`);
  assert.ok(readingTime('短い') < readingTime('これは少し長い台詞です') && readingTime('長'.repeat(999)) === 14000);
});

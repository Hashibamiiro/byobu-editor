import assert from 'node:assert/strict';
import test from 'node:test';
import { addExtras, extrasIn } from '../src/core/audienceExtras.ts';
import { audienceContent, stripPrivateForAudience } from '../src/core/audienceStrip.ts';
import { extractWorkLorebook, serializeWorkLorebookEntries } from '../src/core/lorebook.ts';
import { extractWorkRegexRules } from '../src/core/regexEngine.ts';
import { buildCastStageGuide } from '../src/core/llmConfig.ts';
import { Poise } from '../src/core/poise.ts';

const LORE = [{ id: 'l1', name: '雪の庭', keys: ['庭', '雪'], secondary_keys: ['茶'], content: '庭には{{char}}がいる。', enabled: true, position: 'at_depth', depth: 3, insertion_order: 7, memo: 'UNKNOWN' }, { id: 'l2', name: '下書き', keys: [], content: 'まだ', enabled: false, constant: true }];
const RULES = [{ id: 'r1', name: '記号', enabled: true, pattern: '★', replacement: '☆', flags: 'g', scopes: ['display'], order: 0 }];
const card = (more = () => {}) => {
  const c = { spec: 'chara_card_v3', data: { name: 'w', system_prompt: 'PRIVATE', creator_notes: 'PRIVATE', extensions: { byobuTerms: 'PRIVATE', byobuLore: structuredClone(LORE), byobuRegex: structuredClone(RULES), byobu: { lines: [{ speaker: 'a', text: 'x', reading: 'PRIVATE' }], cast: {
    a: { name: 'アリス', voice: 'a', guestProfile: '一人称：わたし', shareGuestProfile: true, imagePrompt: 'red hair', imageNegativePrompt: 'hat' }, b: { name: 'ボブ', voice: 'b', guestProfile: 'PRIVATE memo' }, c: { name: '', voice: 'c', guestProfile: '  ', shareGuestProfile: true } } } } } };
  more(c); return c;
};
const copyOf = (c, keep) => addExtras(stripPrivateForAudience(structuredClone(c)), c, keep), ALL = { lore: true, profiles: true, regex: true, prompts: true };

test('neither half of a chest is heavier than the other', () => {
  const p = new Poise(() => 0.5), out = []; for (let i = 0; i < 1800; i++) out.push({ ...p.at(10 + i / 60, { motion: { look: 'all' }, breath: (Math.sin(i / 40) + 1) / 2, seen: { x: Math.floor(i / 25) % 2 ? 1 : -1, y: 0 }, chestAt: 0.43, hipAt: 0.7, chest2At: 0.43 }) });
  const most = (k) => Math.max(...out.map((o) => Math.abs(o[k]))); for (const k of ['X', 'Y']) { const share = most(`chest2${k}`) / most(`chest${k}`); assert.ok(share > 0.9 && share < 1.05, `${k} ${share}`); }
  assert.ok(out.some((o) => o.chestX * o.chest2X < 0), 'but they are not one');
});
test('nothing goes along that was not chosen', () => {
  const c = card(), before = structuredClone(c), plain = stripPrivateForAudience(structuredClone(c));
  for (const keep of [undefined, {}, { lore: false, profiles: false }]) { assert.deepEqual(copyOf(c, keep), plain); assert.equal(audienceContent({ card: c }, keep), audienceContent({ card: c })); }
  const has = (keep) => { const e = copyOf(c, keep).data.extensions, a = e.byobu.cast.a; return [!!e.byobuLore, 'guestProfile' in a, !!e.byobuRegex, 'imagePrompt' in a]; };
  assert.deepEqual(has({ lore: true }), [true, false, false, false]); assert.deepEqual(has({ profiles: true }), [false, true, false, false]); assert.deepEqual(has({ regex: true }), [false, false, true, false]); assert.deepEqual(has({ prompts: true }), [false, false, false, true]);
  const all = JSON.stringify(copyOf(c, ALL)); assert.ok(!/PRIVATE|UNKNOWN/.test(all), 'notes, drafts and unknown fields stay behind'); assert.deepEqual(c, before);
});
test('what goes along is read the same way by whoever receives it', () => {
  const c = card(), got = JSON.parse(JSON.stringify(copyOf(c, ALL)));
  assert.deepEqual(extractWorkLorebook(got), extractWorkLorebook(c)); assert.equal(extractWorkLorebook(got).length, 2); assert.deepEqual(extractWorkRegexRules(got), extractWorkRegexRules(c));
  const guide = buildCastStageGuide(got.data.extensions.byobu); assert.match(guide, /一人称：わたし/); assert.ok(!guide.includes('memo')); assert.deepEqual(copyOf(got, ALL), got, 'exported once more it is the same');
});
test('a lorebook or rules that came with another card are kept, too', () => {
  const st = card((c) => { delete c.data.extensions.byobuLore; delete c.data.extensions.byobuRegex; c.data.character_book = { name: 'PRIVATE', entries: { 0: { key: ['猫'], comment: '猫', content: '猫がいる。' } } }; c.data.extensions.risuai = { customScripts: [{ comment: 'r', in: 'a', out: 'b', type: 'editdisplay' }], secret: 'PRIVATE' }; });
  const got = copyOf(st, ALL); assert.deepEqual(extractWorkLorebook(got).map((e) => [e.name, e.keys, e.content]), [['猫', ['猫'], '猫がいる。']]); assert.equal(extractWorkRegexRules(got).length, 1); assert.ok(!JSON.stringify(got).includes('PRIVATE')); assert.equal('character_book' in got.data, false);
  const long = card((c) => { c.data.extensions.byobuLore[0].content = '長'.repeat(50000); }); assert.equal(extractWorkLorebook(copyOf(long, ALL))[0].content.length, 50000);
});
test('the author is told what there is', () => {
  const told = card((c) => { c.data.extensions.byobu.cast.narrator = { name: '語り', slot: 0, guestProfile: 'x', shareGuestProfile: true }; }); assert.deepEqual(extrasIn(told).profiles, ['アリス']); assert.ok(!('guestProfile' in copyOf(told, ALL).data.extensions.byobu.cast.narrator));
  const f = extrasIn(card()); assert.deepEqual([f.lore.length, f.regex.length, f.profiles, f.prompts, f.keptProfiles], [2, 1, ['アリス'], ['アリス'], ['ボブ']]);
  for (const none of [undefined, {}, { data: { extensions: { byobu: { cast: null } } } }, { data: { extensions: { byobuLore: [], byobu: { cast: [] } } } }]) { const e = extrasIn(none); assert.deepEqual([e.lore, e.regex, e.profiles, e.prompts, e.keptProfiles].map((x) => x.length), [0, 0, 0, 0, 0]); addExtras(none, none, ALL); }
  const empty = card((c) => { c.data.extensions.byobuLore = []; }); assert.equal('byobuLore' in copyOf(empty, ALL).data.extensions, false);
});
test('a change to what goes along is noticed, one to the rest is not', () => {
  const same = (keep, change) => audienceContent({ card: card() }, keep) === audienceContent({ card: card(change) }, keep), lore = (c) => { c.data.extensions.byobuLore[0].content = 'ほか'; }, profile = (c) => { c.data.extensions.byobu.cast.a.guestProfile = 'ほか'; }, unshared = (c) => { c.data.extensions.byobu.cast.a.shareGuestProfile = false; }, memo = (c) => { c.data.extensions.byobu.cast.b.guestProfile = 'ほか'; };
  assert.deepEqual([same({}, lore), same({ lore: true }, lore), same({ lore: true }, profile), same({ profiles: true }, profile), same({ profiles: true }, unshared), same(ALL, memo)], [true, false, true, false, false, true]);
  assert.deepEqual(serializeWorkLorebookEntries(extractWorkLorebook(card())).map((e) => e.enabled), [true, false]);
});

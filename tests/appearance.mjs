import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appearanceAt, applyLook, lookAsset, lookOptions, lineAppearanceIssue} from '../src/core/appearance.ts';
import {planLineDuplicate} from '../src/core/duplicateLine.ts';
import {preparePublicVoice} from '../src/core/publicVoice.ts';
import {checkWorks} from '../src/core/projectFormat.ts';
import {scriptEditIssue} from '../src/core/scriptEdit.ts';

const actor = (name, slot, extra = {}) => ({
  name, slot, voice: `v${name}`,
  expressions: {normal: `${name}_normal`, happy: `${name}_happy`, sad: `${name}_sad`},
  ...extra,
});

function fixture() {
  return {
    cast: {
      narrator: {name: '地の文', slot: 0, voice: 'vn'},
      rubi: actor('rubi', 1, {outfits: {armor: 'rubi_armor'}}),
      ametista: actor('ametista', 2),
      saphir: actor('saphir', 3),
      onyx: {name: 'オニキス', slot: 4, voice: 'vo', expressions: {normal: 'onyx_normal', happy: 'onyx_happy'}},
      cuilu: {name: 'ツイリュ', slot: 4, voice: 'vc', expressions: {normal: 'cuilu_normal', happy: 'cuilu_happy'}},
    },
    initialCast: ['rubi', 'ametista', 'saphir'],
    lines: [
      {lineId: 'l0', speaker: 'narrator', text: 'zero'},
      {lineId: 'l1', speaker: 'rubi', text: 'one', expression: 'happy', reaction: {ametista: 'sad'}},
      {lineId: 'l2', speaker: 'narrator', text: 'two'},
      {lineId: 'l3', speaker: 'narrator', text: 'three'},
      {lineId: 'l4', speaker: 'narrator', text: 'four'},
      {lineId: 'l5', speaker: 'onyx', text: 'five', enter: ['onyx']},
      {lineId: 'l6', speaker: 'cuilu', text: 'six', replace: {onyx: 'cuilu'}, expression: 'happy'},
      {lineId: 'l7', speaker: 'narrator', text: 'seven'},
    ],
  };
}

test('forward starts immediately over legacy speaker and reaction, line-only wins', () => {
  const start = applyLook(fixture(),1,'rubi',{expression:'sad'},'forward');
  const both = applyLook(start,1,'ametista',{expression:'happy'},'forward');
  for (const i of [1,2]) {
    assert.equal(appearanceAt(both,i,'rubi').expression,'sad');
    assert.equal(appearanceAt(both,i,'ametista').expression,'happy');
  }
  assert.equal(appearanceAt(applyLook(both,1,'rubi',{expression:'normal'},'line'),1,'rubi').expression,'normal');
});

test('appearanceAt includes legacy speaker expression/outfit and silent reactions only on that line', () => {
  const script = fixture();
  assert.deepEqual(appearanceAt(script, 1, 'rubi'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(script, 1, 'ametista'), {expression: 'sad'});
  // Legacy this-line fields do not leak to the next line.
  assert.deepEqual(appearanceAt(script, 2, 'rubi'), {expression: 'normal'});
  assert.deepEqual(appearanceAt(script, 2, 'ametista'), {expression: 'normal'});
  // Legacy outfit/costume fields on the speaking line.
  script.lines[1].outfit = 'armor';
  assert.deepEqual(appearanceAt(script, 1, 'rubi'), {expression: 'happy', outfit: 'armor'});
  delete script.lines[1].outfit;
  script.lines[1].costume = 'armor';
  assert.deepEqual(appearanceAt(script, 1, 'rubi'), {expression: 'happy', outfit: 'armor'});
  // Unknown cast / invalid input is empty rather than throwing in rendering.
  assert.deepEqual(appearanceAt(script, 1, 'ghost'), {});
  assert.deepEqual(appearanceAt(null, 0, 'rubi'), {});
});

test('applyLook line scope overrides a forward look only on that line and null clears it', () => {
  const base = fixture();
  const before = structuredClone(base);
  const forward = applyLook(base, 2, 'rubi', {expression: 'happy', outfit: 'armor'}, 'forward');
  assert.deepEqual(base, before, 'applyLook must not mutate its input');
  assert.deepEqual(appearanceAt(forward, 1, 'rubi'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(forward, 0, 'rubi'), {expression: 'normal'});
  assert.deepEqual(appearanceAt(forward, 2, 'rubi'), {expression: 'happy', outfit: 'armor'});
  assert.deepEqual(appearanceAt(forward, 4, 'rubi'), {expression: 'happy', outfit: 'armor'});
  const line = applyLook(forward, 3, 'rubi', {expression: 'sad'}, 'line');
  assert.deepEqual(appearanceAt(line, 2, 'rubi'), {expression: 'happy', outfit: 'armor'});
  assert.deepEqual(appearanceAt(line, 3, 'rubi'), {expression: 'sad', outfit: 'armor'});
  // A line-scoped explicit appearance ends the forward expression after that line
  // (the forward outfit is a separate field and continues).
  assert.deepEqual(appearanceAt(line, 4, 'rubi'), {outfit: 'armor'});
  const cleared = applyLook(line, 3, 'rubi', null, 'line');
  assert.deepEqual(appearanceAt(cleared, 3, 'rubi'), {expression: 'happy', outfit: 'armor'});
});

test('applyLook supports silent reactions and forward replacement/clear', () => {
  const base = fixture();
  const silent = applyLook(base, 2, 'ametista', {expression: 'sad'}, 'line');
  assert.deepEqual(appearanceAt(silent, 2, 'ametista'), {expression: 'sad'});
  assert.deepEqual(appearanceAt(silent, 3, 'ametista'), {expression: 'normal'});
  const forward1 = applyLook(base, 2, 'ametista', {expression: 'happy'}, 'forward');
  const forward2 = applyLook(forward1, 4, 'ametista', {expression: 'sad'}, 'forward');
  assert.deepEqual(appearanceAt(forward2, 3, 'ametista'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(forward2, 4, 'ametista'), {expression: 'sad'});
  assert.deepEqual(appearanceAt(forward2, 5, 'ametista'), {expression: 'sad'});
  const cleared = applyLook(forward2, 4, 'ametista', null, 'forward');
  assert.deepEqual(appearanceAt(cleared, 4, 'ametista'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(cleared, 5, 'ametista'), {expression: 'happy'});
});

test('appearanceAt resets forward looks at exit and replace, and checks stage membership', () => {
  const base = fixture();
  // Exit on line 2, re-enter on line 4.
  base.lines[2].exit = ['saphir'];
  base.lines[4].enter = ['saphir'];
  const exited = applyLook(base, 1, 'saphir', {expression: 'happy'}, 'forward');
  assert.deepEqual(appearanceAt(exited, 1, 'saphir'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(exited, 2, 'saphir'), {});
  assert.deepEqual(appearanceAt(exited, 4, 'saphir'), {expression: 'normal'});

  const replacedBase = fixture();
  // cuilu is on stage before onyx is replaced by cuilu at line 6.
  replacedBase.initialCast = ['rubi', 'ametista', 'saphir', 'onyx', 'cuilu'];
  const withOnyx = applyLook(replacedBase, 1, 'onyx', {expression: 'happy'}, 'forward');
  const both = applyLook(withOnyx, 1, 'cuilu', {expression: 'happy'}, 'forward');
  assert.deepEqual(appearanceAt(both, 5, 'onyx'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(both, 5, 'cuilu'), {expression: 'happy'});
  // At the replace line the source leaves and the target starts fresh; the
  // target's own legacy expression still applies on that line.
  assert.deepEqual(appearanceAt(both, 6, 'onyx'), {});
  assert.deepEqual(appearanceAt(both, 6, 'cuilu'), {expression: 'happy'});
  assert.deepEqual(appearanceAt(both, 7, 'cuilu'), {expression: 'normal'});
});

test('applyLook validates stage membership, references and scope', () => {
  const script = fixture();
  const before = structuredClone(script);
  assert.throws(() => applyLook(script, -1, 'rubi', {expression: 'happy'}, 'line'), /行番号/);
  assert.throws(() => applyLook(script, 99, 'rubi', {expression: 'happy'}, 'line'), /行番号/);
  assert.throws(() => applyLook(script, 2, 'ghost', {expression: 'happy'}, 'line'), /配役/);
  assert.throws(() => applyLook(script, 2, 'onyx', {expression: 'happy'}, 'line'), /舞台|選べ/);
  assert.throws(() => applyLook(script, 2, 'rubi', {expression: 'happy'}, 'sideways'), /範囲|不正/);
  assert.throws(() => applyLook(script, 2, 'rubi', {expression: 'smug'}, 'line'), /表情/);
  assert.throws(() => applyLook(script, 2, 'rubi', {outfit: 'dress'}, 'line'), /衣装/);
  assert.throws(() => applyLook(script, 2, 'ametista', {outfit: 'armor'}, 'line'), /衣装/);
  assert.throws(() => applyLook(script, 2, 'rubi', {expression: ''}, 'line'), /見た目|表情/);
  assert.throws(() => applyLook(script, 2, 'rubi', {}, 'line'), /見た目/);
  assert.throws(() => applyLook(script, 2, 'rubi', {expression: 'happy', extra: 'x'}, 'line'), /見た目/);
  assert.deepEqual(script, before, 'failed applyLook never mutates the script');
  // A silent reaction target must be on stage.
  const onstage = applyLook(script, 2, 'rubi', {expression: 'sad', outfit: 'armor'}, 'line');
  assert.deepEqual(appearanceAt(onstage, 2, 'rubi'), {expression: 'sad', outfit: 'armor'});
});

test('lookOptions returns only registered expression/outfit assets and never guesses names', () => {
  const script = fixture();
  script.cast.rubi.expressions = {
    normal: 'rubi_standing_normal',
    happy: 'rubi_standing_happy',
    broken: '',
    missing: 5,
  };
  script.cast.rubi.sprites = {normal: 'rubi_standing_normal', angry: 'rubi_standing_angry'};
  script.cast.ametista.outfits = undefined;
  const rubi = lookOptions(script, 'rubi');
  assert.deepEqual(rubi, [
    {expression: 'normal', asset: 'rubi_standing_normal'},
    {expression: 'happy', asset: 'rubi_standing_happy'},
    {expression: 'angry', asset: 'rubi_standing_angry'},
    {expression: 'normal', outfit: 'armor', asset: 'rubi_armor'},
  ]);
  // No guessed outfit options when the cast has no outfit registry.
  const ametista = lookOptions(script, 'ametista');
  assert.ok(ametista.length > 0);
  assert.ok(ametista.every(option => !('outfit' in option)));
  assert.ok(ametista.every(option => !/standing/.test(option.asset) || option.asset === 'ametista_normal' || option.asset === 'ametista_happy' || option.asset === 'ametista_sad'));
  assert.deepEqual(lookOptions(script, 'ghost'), []);
  // lookAsset resolves the registered asset and falls back only for display.
  assert.equal(lookAsset(script, 'rubi', {expression: 'happy'}), 'rubi_standing_happy');
  assert.equal(lookAsset(script, 'rubi', {expression: 'happy', outfit: 'armor'}), 'rubi_armor');
});

test('duplicateLine copies native appearance only when appearance option is enabled', () => {
  const script = fixture();
  const withLooks = applyLook(
    applyLook(script, 1, 'rubi', {expression: 'happy'}, 'forward'),
    1, 'ametista', {expression: 'sad'}, 'line',
  );
  const source = withLooks.lines[1];
  assert.ok(source.looks && source.lineLooks);
  const without = planLineDuplicate(withLooks, 1, {
    appearance: false, reading: false, voice: false, direction: false, se: false,
  }, {lineId: 'dup-no'});
  assert.equal(without.duplicateLine.looks, undefined);
  assert.equal(without.duplicateLine.lineLooks, undefined);
  const withAppearance = planLineDuplicate(withLooks, 1, {
    appearance: true, reading: false, voice: false, direction: false, se: false,
  }, {lineId: 'dup-yes'});
  assert.deepEqual(withAppearance.duplicateLine.looks, source.looks);
  assert.deepEqual(withAppearance.duplicateLine.lineLooks, source.lineLooks);
  assert.notEqual(withAppearance.duplicateLine.looks, source.looks, 'cloned, not shared');
  assert.deepEqual(withAppearance.sourceLine.looks, source.looks);
});

test('appearance data validates and survives export/public roundtrip without touching audio', () => {
  const script = fixture();
  script.lines[1].audioParts = ['vo1'];
  script.lines[1].voiceReview = {originalText: 'one', status: 'pending', reviewedText: 'one'};
  const withLook = applyLook(script, 1, 'rubi', {expression: 'happy', outfit: 'armor'}, 'line');
  assert.equal(lineAppearanceIssue(withLook, withLook.lines[1], 1), null);
  assert.equal(scriptEditIssue(withLook), null);
  const bad = structuredClone(withLook);
  bad.lines[1].looks = {rubi: {expression: 'ghost'}};
  assert.ok(lineAppearanceIssue(bad, bad.lines[1], 1));
  assert.ok(scriptEditIssue(bad));
  // preparePublicVoice only strips voice review/old audio; appearance stays.
  const publicLines = structuredClone(withLook.lines);
  preparePublicVoice(publicLines, () => true);
  assert.deepEqual(publicLines[1].looks, withLook.lines[1].looks);
  assert.deepEqual(publicLines[1].lineLooks, withLook.lines[1].lineLooks);
  assert.equal(publicLines[1].audioParts, undefined);
  assert.equal(publicLines[1].voiceReview, undefined);
  // projectFormat checkWorks accepts appearance-bearing native scripts.
  const minimal = {
    cast: {
      narrator: {name: '地の文', slot: 0, voice: 'vn'},
      rubi: {name: 'ルビー', slot: 1, voice: 'vr', expressions: {normal: 'r_normal', happy: 'r_happy'}, outfits: {armor: 'r_armor'}},
    },
    initialCast: ['rubi'],
    lines: [
      {lineId: 'm0', speaker: 'narrator', text: 'a'},
      {lineId: 'm1', speaker: 'rubi', text: 'b', audioParts: ['vo1']},
    ],
  };
  const minimalWithLook = applyLook(minimal, 1, 'rubi', {expression: 'happy', outfit: 'armor'}, 'line');
  const assetNames = ['r_normal', 'r_happy', 'r_armor', 'vo1'];
  const work = {
    id: 'w1', name: 'work', fileName: 'work.charx', importedAt: 1, assetCount: assetNames.length,
    card: {data: {name: 'card', extensions: {byobu: structuredClone(minimalWithLook)}}},
  };
  const assets = assetNames.map(name => ({
    cartridgeId: 'w1', name, mime: name === 'vo1' ? 'audio/wav' : 'image/png', path: 'assets/' + name,
  }));
  assert.doesNotThrow(() => checkWorks([work], assets, [], [], false));
  // Serialization roundtrip keeps both scopes.
  const roundtrip = JSON.parse(JSON.stringify(withLook));
  assert.deepEqual(roundtrip.lines[1].lineLooks, withLook.lines[1].lineLooks);
  assert.deepEqual(appearanceAt(roundtrip, 1, 'rubi'), {expression: 'happy', outfit: 'armor'});
});

test('appearance source exposes the shared API', () => {
  const source = readFileSync(new URL('../src/core/appearance.ts', import.meta.url), 'utf8');
  for (const name of ['export type Look', 'export function appearanceAt', 'export function applyLook', 'export function lookOptions']) {
    assert.ok(source.includes(name), `missing ${name}`);
  }
});

test('import accepts named emotion aliases but still validates native look data', () => {
  for (const field of ['looks', 'lineLooks']) {
    const script = fixture(), line = script.lines[0];
    line[field] = {rubi: {emotion: 'happy'}};
    assert.equal(lineAppearanceIssue(script, line), null);
    assert.equal(appearanceAt(script, 0, 'rubi').expression, 'happy');
    line[field].rubi.expression = 'sad';
    assert.equal(lineAppearanceIssue(script, line), null);
    assert.equal(appearanceAt(script, 0, 'rubi').expression, 'sad');
    for (const invalid of [{emotion: 1}, {emotion: ' '}, {emotion: 'missing'},
                           {expression: '', emotion: 'happy'}, {unknown: 'happy'}]) {
      line[field].rubi = invalid;
      assert.notEqual(lineAppearanceIssue(script, line), null);
    }
  }
});

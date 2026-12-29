import test from 'node:test';
import assert from 'node:assert/strict';
import { settingsImportText } from '../src/core/settingsImportText.ts';
test('a global file selected before a wipe cannot become a new import', async () => {
  let read, epoch = null;
  const input = settingsImportText({ text: () => new Promise(done => { read = done; }) }, () => epoch);
  epoch = 'new'; read('old');
  await assert.rejects(input, /取り込みません/);
  assert.equal(await settingsImportText({ text: async () => 'new' }, () => epoch), 'new');
});
test('global import does not start or finish against an unreadable settings generation', async () => {
  let called = false;
  await assert.rejects(settingsImportText({ text: async () => { called = true; return 'old'; } }, () => undefined), /中止/);
  assert.equal(called, false);
  let epoch = 'old';
  await assert.rejects(settingsImportText({ text: async () => { epoch = undefined; return 'old'; } }, () => epoch), /取り込みません/);
});

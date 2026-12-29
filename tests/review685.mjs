import assert from 'node:assert/strict';
import test from 'node:test';
import { stillTheWork, workFileGuard, WorkMoved } from '../src/core/settingsImportText.ts';

test('the mark that goes with a work tells it from another with the same id, whatever storage says', () => {
  const read = () => null, was = { id: 't' }, now = { id: 't', workFileInstance: '1' }, guard = workFileGuard('t', read, was);
  guard(); guard(was); assert.throws(() => guard(now), WorkMoved); assert.throws(() => guard(null), WorkMoved, 'it is no more'); assert.throws(() => guard({ id: 'u' }), WorkMoved); workFileGuard('t', read, now)(now);
  // Not known which one it was: the marks in storage alone.
  workFileGuard('t', read)(now); stillTheWork(was, was); for (const gone of [null, undefined]) assert.throws(() => stillTheWork(was, gone), WorkMoved, 'it has been deleted'); assert.throws(() => stillTheWork(was, now), WorkMoved);
});

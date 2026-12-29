import test from 'node:test';
import assert from 'node:assert/strict';
import { cardAccept, notACard } from '../src/core/fileAsk.ts';

const LIST = '.charx,.zip,.byobu,.json,.png,application/json,image/png';
const at = (userAgent, maxTouchPoints = 0) => cardAccept(LIST, { userAgent, maxTouchPoints });

test('a phone or tablet is asked for a file, so that it offers no camera', () => {
  for (const [agent, touch] of [
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36', 5],
    ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36', 5],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 5],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 5],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36', 5],
  ]) assert.equal(at(agent, touch), 'application/octet-stream', agent);
});

test('on the desktop the list stays, also with a touch screen', () => {
  for (const [agent, touch] of [
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36', 10],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 0],
    ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36', 0],
  ]) assert.equal(at(agent, touch), LIST, agent);
  assert.equal(cardAccept(LIST, undefined), LIST);
});

test('a photo is told apart before it is read; a card, or a kind that is not known, is not refused', () => {
  for (const type of ['image/jpeg', 'image/heic', 'video/mp4', 'audio/mpeg']) assert.equal(notACard({ type }), true, type);
  for (const type of ['image/png', 'application/json', 'application/zip', 'application/octet-stream', '']) assert.equal(notACard({ type }), false, type);
});

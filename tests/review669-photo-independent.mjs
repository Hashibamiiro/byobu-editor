import assert from 'node:assert/strict';
import test from 'node:test';
import { stripPhotoMetadata } from '../src/core/audiencePhoto.ts';
test('JFIF: remove its separate thumbnail, preserving header density and remaining segments', () => {
  const bytes = Uint8Array.of(255, 216, 255, 224, 0, 22, 74, 70, 73, 70, 0, 1, 2, 1, 1, 44, 1, 44, 2, 1, 255, 0, 0, 0, 0, 255, 255, 217);
  const expected = Uint8Array.of(255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 2, 1, 1, 44, 1, 44, 0, 0, 255, 217);
  const input = bytes.slice();
  assert.deepEqual(stripPhotoMetadata(bytes), expected);
  assert.deepEqual(bytes, input);
  assert.deepEqual(stripPhotoMetadata(expected), expected);
});

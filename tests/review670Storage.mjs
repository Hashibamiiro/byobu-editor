import assert from 'node:assert/strict';
import test from 'node:test';
import { loadImageGenConfig, saveImageGenConfig, clearImageGenConfig, defaultImageGenConfig } from '../src/core/imageGenConfig.ts';
import { loadSfxGenConfig, saveSfxGenConfig, clearSfxGenConfig, defaultSfxGenConfig } from '../src/core/sfxGenConfig.ts';

test('denied localStorage getter does not crash image, sound or scene studio setup', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
    for (const [load, save, clear, defaults] of [[loadImageGenConfig, saveImageGenConfig, clearImageGenConfig, defaultImageGenConfig], [loadSfxGenConfig, saveSfxGenConfig, clearSfxGenConfig, defaultSfxGenConfig]]) {
      assert.deepEqual(load(), defaults());
      assert.doesNotThrow(() => save(defaults()));
      assert.doesNotThrow(() => clear());
    }
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

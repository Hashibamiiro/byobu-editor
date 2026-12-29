import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeTTS,splitSpeechChunks,splitRawSpeechChunks} from '../src/core/ttsText.ts';
test('speech removes paired prose emphasis before chunking for local and external voices',()=>{
 const text='**Kael** whispers *wait* near **Glow-Moss**';
 const spoken='Kael whispers wait near Glow-Moss';
 assert.equal(normalizeTTS(text),spoken);
 for(const split of [splitSpeechChunks,splitRawSpeechChunks]){
 assert.deepEqual(split(text),[spoken]);
 assert.equal(split('**'+'a'.repeat(501)+'**').join(''),'a'.repeat(501));
 }
});

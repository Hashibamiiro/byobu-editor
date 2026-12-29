import test from 'node:test';
import assert from 'node:assert/strict';
const items=new Map();
globalThis.localStorage={getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)};
const V=await import('../src/core/secretVault.ts');
const W='byobu:setting-wipe-generation:v1', id='ollama-cloud-default', origin='http://127.0.0.1:11434';
const wipe=()=>{items.delete(V.LLM_VAULT_STORAGE_KEY);items.set(W,Math.random().toString());};
test('peer full wipe revokes old in-memory key even before storage event; fresh input remains',()=>{
 V.setSessionSecret(id,'DUMMY',origin);assert.equal(V.getSecret(id,origin),'DUMMY');wipe();
 assert.equal(V.getSecret(id,origin),'');assert.deepEqual(V.listSecretPresetIds(),[]);
 V.setSessionSecret(id,'FRESH',origin);assert.equal(V.getSecret(id,origin),'FRESH');
});
async function delayCrypto(method,operation){
 const original=crypto.subtle[method].bind(crypto.subtle);
 let release;const entered=new Promise(r=>{
  crypto.subtle[method]=async(...args)=>{const value=await original(...args);return new Promise(done=>{release=()=>done(value);r()})};
 });
 try{const pending=operation();await entered;wipe();release();await assert.rejects(pending,/中止/);}
 finally{crypto.subtle[method]=original;}
}
test('old encrypted save cannot resurrect ciphertext after full wipe',async()=>{
 V.setSessionSecret(id,'DUMMY',origin);
 await delayCrypto('encrypt',()=>V.saveEncryptedVault('dummy-passphrase'));
 assert.equal(items.has(V.LLM_VAULT_STORAGE_KEY),false);assert.equal(V.getSecret(id,origin),'');
});
test('old unlock cannot restore a deleted ciphertext into memory',async()=>{
 V.setSessionSecret(id,'DUMMY',origin);await V.saveEncryptedVault('dummy-passphrase');V.lockVault();
 await delayCrypto('decrypt',()=>V.unlockEncryptedVault('dummy-passphrase'));
 assert.equal(V.getSecret(id,origin),'');assert.equal(items.has(V.LLM_VAULT_STORAGE_KEY),false);
});

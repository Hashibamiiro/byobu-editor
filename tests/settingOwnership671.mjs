import test from 'node:test';
import assert from 'node:assert/strict';
import { keeper, sharedSetting } from '../src/core/browserLocalStorage.ts';
test('edit baseline is the one read by this editor, not the one under an old form at a failed write', () => {
  let value='enabled', deny=false;
  const original=Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:{getItem(){if(deny)throw Error('unavailable');return value;},setItem(){throw Error('full');}}});
  try {
    const tracker=sharedSetting('cfg',(raw)=>({state:raw}),()=>false), hold=keeper('cfg');
    hold.put('temp','temp'); assert.equal(hold.held(),'temp'); value='revoked'; assert.deepEqual(tracker.put({state:'enabled',name:'n'}).value,{state:'revoked',name:'n'});
    assert.equal(hold.held(),undefined); value='enabled'; assert.equal(hold.held(),undefined);
    deny=true; assert.deepEqual(tracker.put({state:'x'}),{value:{state:'x'},saved:false,merged:false});
  } finally {if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;}
});
test('preflight distinguishes an unreadable record, and uses exactly the bytes it verified', async () => {
  const { sceneLlmConfig, defaultLlmConfig } = await import('../src/core/llmConfig.ts');
  const { scenePersonaState, defaultPersonaState } = await import('../src/core/persona.ts');
  const original=Object.getOwnPropertyDescriptor(globalThis, 'localStorage'); let reads=0;
  const fake={getItem(k){if (++reads % 2 === 0) throw Error('unavailable'); return JSON.stringify(k.includes('personas')?defaultPersonaState():defaultLlmConfig());}};
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:fake});
  try { assert.ok(sceneLlmConfig()); assert.equal(reads,1); assert.equal(sceneLlmConfig(),null); assert.ok(scenePersonaState()); assert.equal(reads,3); assert.equal(scenePersonaState(),null); }
  finally {if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;}
});

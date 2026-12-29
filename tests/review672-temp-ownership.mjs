import test from 'node:test';
import assert from 'node:assert/strict';
import { sharedSetting, unstored } from '../src/core/browserLocalStorage.ts';

test('an unrelated edit cannot republish a temporary profile after a peer A→B→A; unrelated writes and a normal quota retry are unaffected', () => {
  const originals = ['window','localStorage'].map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
  const events=new EventTarget(), data=new Map(), s={getItem:k=>data.get(k)??null}; let full=false;
  const read=raw=>JSON.parse(raw??'{"name":"A","bio":""}');
  const send=(key,newValue)=>{data.set(key,newValue);events.dispatchEvent(Object.assign(new Event('storage'),{key,newValue,storageArea:s}));};
  try {
    Object.defineProperty(globalThis,'window',{value:events,configurable:true});Object.defineProperty(globalThis,'localStorage',{value:s,configurable:true});
    const key='persona:qa';data.set(key,JSON.stringify({name:'A',bio:'original'}));
    const setting=sharedSetting(key,read,v=>{if(full)return false;data.set(key,JSON.stringify(v));return true;});
    full=true;const temp=setting.put({name:'A',bio:'only-in-this-tab'});assert.equal(temp.saved,false);
    send(key,JSON.stringify({name:'A',bio:'elsewhere'}));send(key,JSON.stringify({name:'A',bio:'original'}));
    full=false;const again=setting.put({...temp.value,name:'new name'});
    assert.deepEqual(again.value,{name:'new name',bio:'original'});assert.equal(again.saved,true);assert.equal(again.merged,true);
    full=true;const second=setting.put({...again.value,bio:'wanted'});send('unrelated','changes');
    full=false;assert.deepEqual(setting.put({...second.value,name:'retry'}).value,{name:'retry',bio:'wanted'});
  } finally {for(const [i,k] of ['window','localStorage'].entries()){if(originals[i])Object.defineProperty(globalThis,k,originals[i]);else delete globalThis[k];}unstored.clear();}
});

test('a peer global erase revokes a new, never-stored setting, not just ones with an existing key',async()=>{
  const {keeper,noteSharedSettingsWipe}=await import('../src/core/browserLocalStorage.ts');
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage'),data=new Map();let full=true;
  const s={getItem:k=>data.get(k)??null,setItem:(k,v)=>{if(full)throw new Error('full');data.set(k,v);}};
  try{
    Object.defineProperty(globalThis,'localStorage',{value:s,configurable:true});
    const key='new-persona',keep=keeper(key),read=r=>r?JSON.parse(r):{name:'A',bio:''},tab=sharedSetting(key,read,(v,b)=>keep.put(v,JSON.stringify(v),b));
    const draft=tab.put({name:'A',bio:'not saved'});assert.equal(keep.held().bio,'not saved');assert.equal(data.has(key),false);
    full=false;noteSharedSettingsWipe();assert.equal(keep.held(),undefined);
    const changed=tab.put({...draft.value,name:'later'});assert.deepEqual(changed.value,{name:'later',bio:''});assert.equal(changed.saved,true);
  }finally{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;unstored.clear();}
});

test('global erase marker also changes where crypto.randomUUID is not exposed', async()=>{
  const {noteSharedSettingsWipe}=await import('../src/core/browserLocalStorage.ts');
  const olds=['localStorage','crypto'].map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
  const values=[];let generation=0;
  try{
    Object.defineProperty(globalThis,'localStorage',{value:{setItem:(k,v)=>values.push(v)},configurable:true});
    Object.defineProperty(globalThis,'crypto',{value:{getRandomValues:b=>b.fill(++generation)},configurable:true});
    noteSharedSettingsWipe();noteSharedSettingsWipe();
    assert.equal(values.length,2);assert.notEqual(values[0],values[1]);
  }finally{for(const [i,k] of ['localStorage','crypto'].entries()){if(olds[i])Object.defineProperty(globalThis,k,olds[i]);else delete globalThis[k];}}
});

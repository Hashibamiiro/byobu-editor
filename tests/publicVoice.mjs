import test from 'node:test';import assert from 'node:assert/strict';import {preparePublicVoice} from '../src/core/publicVoice.ts';
const rows=()=>[{text:'A'},{text:'B',audioParts:['v'],voiceReview:{status:'pending',originalText:'private'},detachedAudioParts:['hidden']},{text:'C',voiceReview:{status:'keep',originalText:'private',reviewedText:'C'}}];
test('cancel before export leaves draft alone',()=>{const a=rows();let msg='';assert.throws(()=>preparePublicVoice(a,s=>{msg=s;return false}),/取り消/);assert.match(msg,/2行目/);assert.ok(a[1].voiceReview)});
test('accepted export removes private history and drops unapproved pending voice',()=>{const a=rows();const result=preparePublicVoice(a,()=>true);assert.deepEqual(a,[{text:'A'},{text:'B'},{text:'C'}]);assert.equal(result.discardVoice.has(1),true);assert.equal(result.discardVoice.has(2),false)});
test('stale approval prompts again',()=>{const a=rows().slice(2);a[0].text='D';assert.throws(()=>preparePublicVoice(a,()=>false))});

test('pending text review with the same speaker still drops the old voice and is counted once',()=>{
  const lines=[
    {speaker:'a',text:'new text',audioParts:['old-audio'],voiceReview:{status:'pending',originalText:'old text'}},
    {speaker:'a',text:'new voice',audioParts:['old-speaker-audio'],voiceReview:{status:'pending',originalText:'same',originalSpeaker:'b',reviewedSpeaker:'a'}},
    {speaker:'a',text:'ok',audioParts:['kept']},
  ];
  let message='';
  const result=preparePublicVoice(lines,msg=>{message=msg;return true});
  assert.deepEqual(lines,[
    {speaker:'a',text:'new text'},
    {speaker:'a',text:'new voice'},
    {speaker:'a',text:'ok',audioParts:['kept']},
  ]);
  assert.deepEqual([...result.discardVoice].sort(),[0,1]);
  assert.match(message,/2件/);
  assert.match(message,/1行目/);
  assert.match(message,/2行目/);
});

test('explicit keep for text or speaker is supported without prompting or dropping the voice',()=>{
  const lines=[
    {speaker:'a',text:'new text',audioParts:['old-audio'],voiceReview:{status:'keep',originalText:'old text',reviewedText:'new text'}},
    {speaker:'b',text:'same',audioParts:['old-speaker-audio'],voiceReview:{status:'keep',originalText:'same',reviewedText:'same',originalSpeaker:'a',reviewedSpeaker:'b'}},
  ];
  let asked=false;
  const result=preparePublicVoice(lines,()=>{asked=true;return false});
  assert.equal(asked,false);
  assert.deepEqual(lines,[
    {speaker:'a',text:'new text',audioParts:['old-audio']},
    {speaker:'b',text:'same',audioParts:['old-speaker-audio']},
  ]);
  assert.equal(result.discardVoice.size,0);
});

test('stale or detached reviews never export old live audio',()=>{
  const lines=[
    {speaker:'a',text:'changed',audioParts:['old'],voiceReview:{status:'keep',originalText:'old',reviewedText:'different'}},
    {speaker:'a',text:'detached',audioParts:['old2'],voiceReview:{status:'detach',originalText:'old2',reviewedText:'detached'}},
  ];
  let message='';
  const result=preparePublicVoice(lines,msg=>{message=msg;return true});
  assert.deepEqual(lines,[{speaker:'a',text:'changed'},{speaker:'a',text:'detached'}]);
  assert.deepEqual([...result.discardVoice].sort(),[0,1]);
  assert.match(message,/1件/);
  assert.match(message,/1行目/);
  assert.doesNotMatch(message,/2行目/);
});

import {test} from 'node:test';import assert from 'node:assert/strict';
import {relevantTerms,mergeLocalTerms,translationNotes} from '../src/core/termSelection.ts';
const terms=[{source:'Moon',target:'月',reading:'private'},{source:'Moon Lake',target:'月の湖'},{source:'hidden',target:'非公開'},{source:'紅',target:'Red'}];
test('share only relevant source/target pairs, longest first, never reading',()=>{
 const selected=relevantTerms(terms,[{speaker:'Moon',text:'MOON LAKEに紅がいる。'}]);assert.deepEqual(selected,[{source:'Moon Lake',target:'月の湖'},{source:'Moon',target:'月'},{source:'紅',target:'Red'}]);assert.doesNotMatch(translationNotes('memo',selected),/private|hidden/);assert.equal(translationNotes('memo',[]),'memo');assert.deepEqual(relevantTerms(terms,[{speaker:'a',text:'Moonlight'}]),[]);
});
test('temporary local override wins without modifying saved dictionary',()=>{const out=mergeLocalTerms(terms,[{source:'Moon',target:'ムーン'}]);assert.equal(out.filter(t=>t.source==='Moon').length,1);assert.equal(out.find(t=>t.source==='Moon').target,'ムーン');assert.equal(terms[0].target,'月');assert.doesNotMatch(JSON.stringify(out),/private/)});

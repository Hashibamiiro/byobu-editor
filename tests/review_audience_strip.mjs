import test from 'node:test';import assert from 'node:assert/strict';
import {stripPrivateForAudience} from '../src/core/audienceStrip.ts';
import {buildStCardJson} from '../src/core/stCards.ts';
test('audience card drops lore and glossary from every location',()=>{
 const card={character_book:'SECRET',characterBook:'SECRET',extensions:{byobuLore:'SECRET'},data:{characterBook:'SECRET',character_book:'SECRET',
  extensions:{byobuTerms:'SECRET',stCard:{topLevel:{character_book:'SECRET'},extensions:{byobuTerms:'SECRET'}}}}};
 stripPrivateForAudience(card);assert.ok(!JSON.stringify(card).includes('SECRET'));
});
test('card JSON export of a native work omits the glossary',()=>{
 const out=buildStCardJson({data:{name:'n',extensions:{byobuTerms:{ja:[{reading:'SECRET'}]}}}});
 assert.ok(!JSON.stringify(out).includes('SECRET'));
});

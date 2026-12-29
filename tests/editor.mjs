import test from 'node:test';
import assert from 'node:assert/strict';
import {wrapSelection,readSeed,outfitChoices} from '../src/core/editor.ts';
test('wrap only selected text and restore selection',()=>{
 assert.deepEqual(wrapSelection('前小声後',1,3,'whisper'),{text:'前<whisper>小声</whisper>後',start:10,end:12});
 assert.equal(wrapSelection('声',0,0,'soft').start,6);
});
test('zero is a valid seed and invalid input is rejected',()=>{
 assert.equal(readSeed('0'),0);assert.equal(readSeed(''),null);
 for(const bad of ['1.1','-1','9007199254740992'])assert.throws(()=>readSeed(bad));
});
test('only real outfit assets, never fallback portraits',()=>{
 const available=n=>n==='a_robe_standing'||n==='winter';
 assert.deepEqual(outfitChoices('b',undefined,[['robe','法衣']],available),[]);
 assert.deepEqual(outfitChoices('a',undefined,[['robe','法衣']],available),[['robe','法衣','a_robe_standing']]);
 assert.deepEqual(outfitChoices('a',{'冬':'winter','夏':'missing'},[],available),[['冬','冬','winter']]);
});
import * as editor from '../src/core/editor.ts';
test('strip direction tags while preserving edited reading and unknown markup',()=>{
 assert.equal(editor.stripTags('[笑い]<soft>きょう</soft>[pause]<whisper>だよ</whisper><X>'),'きょうだよ<X>');
 assert.equal(editor.freeTag('ためらい'),'hesitant, shy');
 assert.equal(editor.freeTag('独自指示'),'');
 assert.equal(editor.freeTag('soft inhale'),'soft inhale');
});

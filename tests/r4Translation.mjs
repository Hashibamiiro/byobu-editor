import test from 'node:test';
import assert from 'node:assert/strict';
import {suspiciousTruncation as suspect} from '../src/core/plamo.ts';
import {validTranslation} from '../src/core/translation.ts';
for (const [src,dst] of [['I refuse.','断る'],['She turned away silently.','背を向けた'],['The Moon rises over the silent city.','月が静かに昇る'],['Wait for me at the gate.','門で待って'],['I love you so much, you know that?','愛してる'],['Are you sure about this?','本当にいいの'],['Who did this to you?','誰が'],['Mr. Smith is coming.','スミス氏が来る。'],['Go. Now!','今すぐ行け！']]) {
 test('Allow compact translation: '+src,()=>assert.equal(suspect(src,dst),false));
}
test('Catch short boundary loss',()=>assert.ok(suspect('First sentence here. And a second sentence that follows.','最初の文です。')));
test('Check the end of the last sentence',()=>assert.ok(suspect('I understand. I will now go to the northern tower.','承知しました。これから北の塔へ')));
test('Protect USER only as a complete control tag',()=>{
 assert.equal(validTranslation('Hello','こんにちは[USER]'),false);
 assert.equal(validTranslation('[user] Hello','[user] こんにちは'),true);
 assert.equal(validTranslation('Hello','こんにちは[User guide]'),true);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {parseChatReply} from '../src/core/chatStageParser.ts';
const parse=x=>parseChatReply(x,{cast:{a:{name:'アリス'},b:{name:'ボブ'}}});
test('no direction crosses a line even when another direction follows it',()=>{
const p=parse('[[byobu:motion=アリス:breath=2\nアリス「消えない。」\n[[byobu:motion=ボブ:head=2]]\n犬。');
assert.deepEqual(p.lines.map(l=>l.text),['「消えない。」','犬。']);assert.deepEqual(p.stageSnapshot.motions,{'b:head':2});});
test('empty reply after removing a direction is not shown as raw text',()=>{
for(const m of ['[[byobu:motion=アリス:breath=2]]','［［byobu：motion＝アリス：breath＝2］］','[[byobu:motin=アリス:breath=2]'])assert.equal(parse(m).directionsOnly,true);});
test('ordinary label or private-use glyph survives unchanged',()=>{
for(const line of ['アリス「[byobu: この単語は屏風の意味です] と書いた」','字\uE000と字\uE000\uE000','用語【byobu：屏風】を覚える。'])assert.ok(parse(line).lines[0].text.includes(line.replace(/^アリス/,'')));});

import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSceneDraft} from '../src/core/sceneFromImage.ts';
const script={cast:{a:{name:'アリス',expressions:{笑顔:'a'}},b:{name:'ボブ'},narrator:{name:'地の文'}}};
const parse=t=>parseSceneDraft(t,script).map(r=>[r.speaker,r.text,r.expression??'']);
const post=(end)=>'アリス（笑顔）「元気？」相手にマイクを向けた。「元気だよ」'+end;
test('a named postposed speaker owns the second quote but not the first speaker’s face',()=>{
 for(const tail of ['とボブが答えた。','と、ボブは言った。'])assert.deepEqual(parse(post(tail)),[['a','元気？','笑顔'],['narrator','相手にマイクを向けた。',''],['b','元気だよ',''],['narrator',tail,'']]);
});
test('an unidentified voice, a new topic or an unlisted respondent is not assigned to the last speaker',()=>{
 for(const rest of ['扉の向こうから男の声がした。「郵便です」','店員はしばらく考えた。「少々お待ちください」','相手にマイクを向けた。「初めてです」と店主が答えた。'])assert.deepEqual(parse('アリス「どなた？」'+rest),[['a','どなた？',''],['narrator',rest,'']]);
});
test('ordinary movement, a recipient and the original speaker’s own attribution are not speaker changes',()=>{
 for (const [beat,tail] of [['窓を指さす。','とアリスが言った。'],['一歩下がった。','とボブに言った。'],['相手にマイクを向けた。','とアリスが言った。']]){
  const rows=parse('アリス（笑顔）「見て！」'+beat+'「雪だよ」'+tail);assert.deepEqual(rows.slice(0,3),[['a','見て！','笑顔'],['narrator',beat,''],['a','雪だよ','笑顔']]);
 }
});
test('ambiguous roster identities do not turn a response into the last speaker’s dialogue',()=>{
 const dupe={cast:{...script.cast,c:{name:'ボブ'}}};const rows=parseSceneDraft(post('とボブが答えた。'),dupe);assert.equal(rows.filter(r=>r.speaker==='a').length,1);assert.equal(rows[1].speaker,'narrator');assert.ok(rows[1].text.includes('「元気だよ」'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
test('a separate bracketed label on its own is a face only when known', () => {
  const script = {cast:{narrator:{name:'語り'}, a:{name:'アリス',expressions:{normal:'x',笑顔:'y'}}}};
  const parse = s => parseSceneDraft(s,script).map(r=>[r.speaker,r.text,r.expression??'']);
  for (const lead of ['【アリス】','[アリス]']) {
    const heading = lead+'（十六歳）';
    assert.deepEqual(parse(heading+'\n「いい天気」'), [['narrator',heading,''],['narrator','「いい天気」','']]);
    assert.deepEqual(parse(lead+'（笑顔）\n「いい天気」'), [['a','いい天気','笑顔']]);
  }
});

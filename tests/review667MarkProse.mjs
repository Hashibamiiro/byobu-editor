import assert from 'node:assert/strict';
import test from 'node:test';
import { parseChatReply } from '../src/core/chatStageParser.ts';
import { parseSceneDraft } from '../src/core/sceneFromImage.ts';
test('a malformed direction never consumes adjacent prose after mixed punctuation', () => {
  const text = s => parseChatReply(s, {}).lines.map(l=>l.text).join('\n');
  for (const sep of [',','、','，']) for(const prose of ['雨は止んだ。','The bell rings.'])
    assert.equal(text('[[byobu:flag=mood:on'+sep+prose),prose);
  assert.equal(text('[[byobu:flag=mood:on、雨は止んだ。]]'),'雨は止んだ。');
  assert.deepEqual(parseChatReply('[[byobu:flag=mood:on、雨は止んだ。]]',{}).stageSnapshot.flags ?? {},{});
  assert.equal(text('[[byobu:flga=mood:on、雨は止んだ。】'),'雨は止んだ。】');
  for(const complete of ['[[byobu:image=bg.png,at=start]]', '[[byobu:motin=Alice Smith:head=1]]', '[[byobu:motion=A:breath=2、首=1.5]'])
    assert.equal(text(complete+' 本文'), '本文');
  assert.equal(text('文[[byobu:flga=mood:on,The bell rings.'),'文,The bell rings.');
  assert.equal(text('[[byobu:motin=A:breath=2,head=1.5]\n本文'), '本文');
});
test('scene splitting only joins an immediate canonical closing delimiter', () => {
  const rows = raw => parseSceneDraft(raw,{}).map(r=>r.text);
  assert.deepEqual(rows('[[byobu:flag=mood:on\n]]窓が開く。'),['窓が開く。']);
  assert.deepEqual(rows('[[byobu:flag=mood:on\n次の台詞。\n本文'),['次の台詞。','本文']);
});

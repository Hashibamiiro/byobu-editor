import test from 'node:test';
import assert from 'node:assert/strict';
import { sendChatCompletion } from '../src/core/llmClient.ts';
const prefix = 'data: {"choices":[{"delta":{"content":"月🌙"}}]}\n\n';
const finish = 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}';
const lengths = 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}';
for (const [name, tail, unconfirmed, truncated] of [
  ['EOF without an application-level terminal', '', true, false],
  ['DONE then newline', 'data: [DONE]\n\n', false, false], ['DONE at EOF', 'data: [DONE]', false, false],
  ['finish at EOF',finish,false,false], ['length at EOF', lengths, false, true],
]) {
  test('scene SSE: '+name, async () => {
    const got = await sendChatCompletion({preset:{baseUrl:'http://127.0.0.1:1/v1',model:'synthetic',maxTokens:1024,temperature:.3,stream:true},apiKey:'',messages:[{role:'user',content:'fixture'}],fetchImpl:async()=>new Response(prefix+tail,{headers:{'Content-Type':'text/event-stream'}})});
    assert.equal(got.text,'月🌙');assert.equal(!!got.streamEndUnconfirmed,unconfirmed);assert.equal(got.truncated,truncated);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openTo } from '../src/core/cutFrame.ts';
import { letIn, reach, whyUnreached } from '../src/core/reach.ts';
import { comfyMissing, comfyName, comfyUrl, COMFY_URL } from '../src/core/comfy.ts';
import { defaultTtsProvidersConfig, mergeTtsProviders, saveTtsProvidersConfig } from '../src/core/ttsProviders.ts';
import { testLlmConnection } from '../src/core/llmClient.ts';
import { registerTranslations, translateString } from '../src/i18n/runtime.ts';

const words = JSON.parse(readFileSync(new URL('../src/i18n/dict/review695.json', import.meta.url), 'utf8')), SITE = 'https://someone.github.io/byobu-editor/';
/** On a page of this address, in a browser that says this of its permission. */
async function on(href, state, run, online = true) {
  const was = ['location', 'navigator'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]), asked = [];
  Object.defineProperty(globalThis, 'location', { value: new URL(href), configurable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: online, permissions: { query: async ({ name }) => { asked.push(name); if (!state) throw new TypeError('unknown'); return { state }; } } }, configurable: true });
  try { return await run(asked); } finally { for (const [k, d] of was) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
}
const dead = async () => { throw new TypeError('Failed to fetch'); };
/** It is running, but does not let the page read what it says. */
const shut = async (_, init) => { if (init?.mode === 'no-cors') return new Response(null); throw new TypeError('Failed to fetch'); };

test('what stopped a request is told apart', async () => {
  const why = (url, { state = 'granted', fetchImpl = dead, server, href = SITE, online } = {}) => on(href, state, () => whyUnreached(url, { fetchImpl, server }), online), home = 'http://127.0.0.1:8092/v1/audio/speech';
  assert.match(await why(home, { state: 'denied' }), /^このPCへの接続が、ブラウザの設定で/); assert.match(await why('http://192.168.1.5:8092/', { state: 'denied' }), /^同じネットワークの機器/); assert.match(await why(home, { state: 'prompt' }), /「許可」を選ぶ/);
  assert.match(await why(home), /「127\.0\.0\.1:8092」が応答しません/); assert.match(await why(home, { state: null }), /対応していないこともあります/); assert.match(await why(home, { fetchImpl: shut }), /CORS設定で「https:\/\/someone\.github\.io」/);
  assert.match(await why('http://voices.example/v1'), /https:\/\/ で開いたこのページ/); assert.match(await why('https://api.example/v1'), /に届きませんでした/); assert.match(await why('https://api.example/v1', { fetchImpl: shut }), /CORSに対応/); assert.match(await why('https://api.example/v1', { online: false }), /インターネット/);
  // Without the internet the own computer is still there.
  assert.match(await why(home, { online: false }), /応答しません/);
  // At home nobody is asked for a permission that is not needed.
  assert.match(await why(home, { state: 'denied', href: 'http://localhost:5173/' }), /応答しません/);
  for (const [server, url, told] of [['comfyui', 'http://127.0.0.1:8188', '--enable-cors-header https://someone.github.io'], ['sdwebui', 'http://127.0.0.1:7860', '--api --cors-allow-origins=https://someone.github.io'], [undefined, 'http://127.0.0.1:11434/v1', 'OLLAMA_ORIGINS=https://someone.github.io'], [undefined, 'http://127.0.0.1:1234/v1', 'Enable CORS']]) assert.ok((await why(url, { server, fetchImpl: shut })).includes(`「${told}」`), url);
  for (const s of ['comfyui', 'sdwebui', 'ollama']) assert.ok(!letIn(s, 'https://a.example').includes('*'));
});

test('a request goes out as before; only one without an answer is looked into', async () => {
  await on(SITE, 'granted', async () => {
    const seen = [], fetchImpl = async (url, init) => { seen.push([url, init]); return new Response('no', { status: 500 }); };
    assert.equal((await reach('http://127.0.0.1:8092/x', { method: 'POST', body: 'text' }, { fetchImpl })).status, 500); assert.equal(seen.length, 1); assert.equal(seen[0][1].targetAddressSpace, 'loopback');
    await reach('https://api.example/x', { headers: { authorization: 'k' } }, { fetchImpl }); assert.deepEqual(seen[1], ['https://api.example/x', { headers: { authorization: 'k' } }]);
    // The second look carries nothing of the first: no key, no text, no path.
    const looks = []; await assert.rejects(reach('https://api.example/v1/chat?key=k', { method: 'POST', headers: { authorization: 'k' }, body: 'text' }, { fetchImpl: async (url, init) => { looks.push([url, init]); throw new TypeError('Failed to fetch'); } }), /に届きませんでした/);
    assert.equal(looks.length, 2); assert.equal(looks[1][0], 'https://api.example/'); assert.equal(looks[1][1].method, 'GET'); assert.equal(looks[1][1].credentials, 'omit'); assert.equal(looks[1][1].referrerPolicy, 'no-referrer'); assert.equal(looks[1][1].headers, undefined); assert.equal(looks[1][1].body, undefined);
    // One that was given up is not explained.
    const ac = new AbortController(); ac.abort(); let n = 0; await assert.rejects(reach('https://api.example/', { signal: ac.signal }, { fetchImpl: async () => { n += 1; throw new DOMException('Aborted', 'AbortError'); } }), { name: 'AbortError' }); assert.equal(n, 1);
  });
});

test('the test of an LLM says what was found out', async () => {
  const got = await on(SITE, 'granted', () => testLlmConnection({ baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', fetchImpl: shut })); assert.equal(got.ok, false); assert.match(got.message, /OLLAMA_ORIGINS=https:\/\/someone\.github\.io/);
});

test('ComfyUI is looked for where it is', () => {
  const at = (href, run) => { const was = Object.getOwnPropertyDescriptor(globalThis, 'location'); Object.defineProperty(globalThis, 'location', { value: new URL(href), configurable: true }); try { return run(); } finally { if (was) Object.defineProperty(globalThis, 'location', was); else delete globalThis.location; } };
  assert.equal(COMFY_URL, 'http://127.0.0.1:8188');
  assert.equal(at(SITE, () => comfyUrl('/comfy')), 'http://127.0.0.1:8188'); for (const own of ['http://192.168.1.5:8188', 'https://someone.github.io/comfy', '']) assert.equal(at(SITE, () => comfyUrl(own)), own);
  // Where someone may have set the path up, it stays.
  for (const href of ['http://localhost:5173/', 'https://pc.tail1.ts.net/', 'https://editor.example/']) assert.equal(at(href, () => comfyUrl('/comfy')), '/comfy');
  assert.equal(comfyName('ローカル ComfyUI (/comfy プロキシ)'), 'ローカル ComfyUI'); assert.equal(comfyName('ローカル ComfyUI Audio (/comfy プロキシ)'), 'ローカル ComfyUI Audio'); assert.equal(comfyName('私のComfy (/comfy プロキシ)'), '私のComfy (/comfy プロキシ)');
  const page = new Response('<html>', { headers: { 'content-type': 'text/html' } }); assert.ok(comfyMissing('/comfy', page) && comfyMissing('/comfy', new Response('', { status: 405 }))); assert.ok(!comfyMissing('http://127.0.0.1:8188', page) && !comfyMissing('/comfy', new Response('{}', { status: 400, headers: { 'content-type': 'application/json' } })));
});

test('an address of the voices that was not stored is not said to be', () => {
  const c = defaultTtsProvidersConfig(), full = { setItem() { throw new DOMException('full', 'QuotaExceededError'); } }, no = { setItem() { throw new DOMException('no', 'SecurityError'); } };
  assert.throws(() => saveTtsProvidersConfig(c, full), /保存容量が不足/); assert.throws(() => saveTtsProvidersConfig(c, no), /サイトデータ/); assert.throws(() => saveTtsProvidersConfig(c, null), /サイトデータ/);
  const kept = []; assert.deepEqual(saveTtsProvidersConfig(c, { setItem: (...a) => kept.push(a) }), c); assert.equal(kept.length, 1);
});

test('a voice that was stopped is not listened to again, and the next one still is', async () => {
  const was = globalThis.Worker; let worker; globalThis.Worker = class { constructor() { worker = this; } postMessage() {} terminate() {} };
  try {
    const { listenAhead, forgetListener } = await import('../src/core/mouthAhead.ts'); const clip = () => { const data = new Float32Array(24000); return { numberOfChannels: 1, sampleRate: 24000, duration: 1, reads: 0, getChannelData() { this.reads += 1; return data; } }; };
    const a = clip(), b = clip(), first = {}, next = {}; void listenAhead(a, 0, 1, first); forgetListener(first); const heard = listenAhead(b, 0, 1, next); forgetListener(first);
    worker.onerror({ preventDefault() {} }); assert.equal(a.reads, 1); assert.equal((await heard).open.length, 60); assert.ok(b.reads > 1);
  } finally { if (was) globalThis.Worker = was; else delete globalThis.Worker; }
});

test('every reason is there in every language, with the address and what to put in left as they are', () => {
  registerTranslations(words); const long = '--enable-cors-header https://hashibamiiro.github.io';
  for (const key of Object.keys(words)) { const text = key.replace('{0}', /\{0\}[行件]/.test(key) ? '3' : '127.0.0.1:8188').replace('{1}', long);
    for (const lang of ['en', 'zh-CN', 'zh-TW', 'ko']) { const told = translateString(text, lang); assert.ok(told && told !== text, `${lang} ${text}`); assert.doesNotMatch(told, /[ぁ-んァ-ヶ]|\{\d\}/); if (key.includes('{0}')) assert.ok(told.includes(/\{0\}[行件]/.test(key) ? '3' : '127.0.0.1:8188')); if (key.includes('{1}')) assert.ok(told.includes(long)); } }
  // What the code says is what the dictionary knows.
  const source = readFileSync(new URL('../src/core/reach.ts', import.meta.url), 'utf8').replaceAll('${at}', '{0}').replace(/\$\{(?:how|origin)\}/g, '{1}');
  for (const [, , said] of source.matchAll(/(['`])([^'`\n]*[ぁ-ん][^'`\n]*)\1/g)) assert.ok(words[said] || said === '接続先URLの形式が正しくありません。' /* in another dictionary */, said);
});

test('no picture for WebGL is cut from a bitmap, which Firefox would hand over uncut', () => {
  const source = readFileSync(new URL('../src/core/liveSprite.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /createImageBitmap\([^()]*,[^()]*,[^()]*,/); assert.match(source, /cut = await cutOut\(/);
});

test('the frame of the one who speaks opens as wide as its picture', () => {
  const R = 832 / 1216, share = (w, h, others) => { const k = openTo(w, h, R, others); return (w * k) / (k + others); };
  // Seven over a wide stage, two on a phone: just the picture.
  for (const [w, h, others] of [[1920, 790, 6], [1920, 790, 3], [390, 400, 1], [1400, 900, 2]]) assert.ok(Math.abs(share(w, h, others) - h * R) < 1, `${w}x${h} ${others}`);
  // Seven beside the script: as before, and none is pushed out.
  assert.equal(openTo(1390, 1070, R, 6), 6); assert.equal(openTo(300, 900, R, 3), 6);
  // Room for all: nobody becomes smaller than the others by speaking.
  assert.equal(openTo(1920, 790, R, 1), 1); assert.equal(openTo(1920, 790, R, 0), 6); assert.equal(openTo(0, 0, R, 2), 6);
});

test('whoever gives up is not kept waiting, and nothing more is asked', async () => {
  const home = 'http://127.0.0.1:8092/v1/audio/speech';
  // While the browser is asked for its permission.
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); let say;
  await on(SITE, 'granted', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true, permissions: { query: () => new Promise((r) => { say = r; }) } }, configurable: true });
    const ac = new AbortController(), asked = [], end = assert.rejects(reach(home, { signal: ac.signal }, { fetchImpl: async (url) => { asked.push(url); throw new TypeError('Failed to fetch'); } }), { name: 'AbortError' });
    while (!say) await new Promise((r) => setTimeout(r, 1)); ac.abort(); say({ state: 'granted' }); await end; assert.deepEqual(asked, [home]);
  });
  if (was) Object.defineProperty(globalThis, 'navigator', was);
  // While the server is looked for.
  await on(SITE, 'granted', async () => {
    const ac = new AbortController(), t0 = Date.now();
    await assert.rejects(reach(home, { signal: ac.signal }, { fetchImpl: (url, init) => (init.mode !== 'no-cors' ? Promise.reject(new TypeError('Failed to fetch')) : new Promise((_, no) => { init.signal.addEventListener('abort', () => no(init.signal.reason)); setTimeout(() => ac.abort(), 10); })) }), { name: 'AbortError' });
    assert.ok(Date.now() - t0 < 1000);
  });
});

test('what the browser itself refuses is not laid on the server, and the key is not repeated', async () => {
  await on(SITE, 'granted', async () => {
    for (const said of ["String contains non ISO-8859-1 code point.", "Header 'authorization' has invalid value: 'Bearer ｋｅｙ'", 'Type error']) for (const headers of [{ authorization: 'Bearer ｋｅｙ' }, [['authorization', 'Bearer a\nb']], { authorization: 'Bearer a\x01b' }, { authorization: 'Bearer a\x7f' }]) {
      let n = 0; await assert.rejects(reach('https://api.example/', { headers }, { fetchImpl: async () => { n += 1; throw new TypeError(said); } }), (e) => /^APIキーに使えない文字/.test(e.message) && !e.cause); assert.equal(n, 1);
    }
    // The same words of an older Safari where there is no key, or a good one: the server is looked for. A line break after the key is taken off by the browser.
    for (const headers of [undefined, { 'content-type': 'application/json' }, { authorization: 'Bearer key\n' }]) await assert.rejects(reach('https://api.example/', { headers }, { fetchImpl: async () => { throw new TypeError('Type error'); } }), /に届きませんでした/);
    // Safari says this of a server that does not let the page in.
    await assert.rejects(reach('https://api.example/', {}, { fetchImpl: async (_, init) => { if (init.mode === 'no-cors') return new Response(null); throw new TypeError('Request header field authorization is not allowed by Access-Control-Allow-Headers.'); } }), /CORSに対応/);
    let n = 0; assert.match(await whyUnreached('ftp://127.0.0.1/', { fetchImpl: async () => { n += 1; } }), /形式が正しくありません/); assert.equal(n, 0);
  });
  // A path of this very site: the page would always answer.
  await on('https://editor.example/', 'granted', async () => { let n = 0; assert.match(await whyUnreached('/comfy/prompt', { server: 'comfyui', fetchImpl: async () => { n += 1; } }), /^「editor\.example」との通信が途中で/); assert.equal(n, 0); });
});

test('ComfyUI is asked in the same way from the first request to the last', () => {
  for (const file of ['imageGenClient', 'sfxGenClient']) assert.doesNotMatch(readFileSync(new URL(`../src/core/${file}.ts`, import.meta.url), 'utf8'), /await fetch\(`\$\{baseUrl\}/);
});

test('saving in one tab keeps what another has changed', () => {
  const was = defaultTtsProvidersConfig(), copy = () => structuredClone(was), at = (n) => `http://127.0.0.1:${n}/v1/audio/speech`, over = (shown, now) => mergeTtsProviders(shown, was, { getItem: () => JSON.stringify(now) });
  was.providers.openai.endpointUrl = at(1); const shown = copy(), now = copy(); shown.activeProvider = 'openai'; now.activeProvider = 'elevenlabs';
  now.providers.irodori.endpointUrl = at(2); now.providers.openai.defaultVoice = 'theirs'; let got = over(shown, now);
  assert.equal(got.activeProvider, 'openai'); assert.equal(got.providers.irodori.endpointUrl, at(2)); assert.equal(got.providers.openai.defaultVoice, 'theirs');
  // Another server was stored: the one on screen it is, with all that is shown for it.
  now.providers.openai.endpointUrl = at(3); got = over(shown, now); assert.deepEqual(got.providers.openai, shown.providers.openai); assert.equal(got.providers.irodori.endpointUrl, at(2));
  // Changed here before going on to another provider: kept, with what they changed of the same server.
  shown.providers.irodori.model = 'mine'; now.providers.irodori.endpointUrl = was.providers.irodori.endpointUrl; now.providers.irodori.seed = 7; got = over(shown, now);
  assert.equal(got.providers.irodori.model, 'mine'); assert.equal(got.providers.irodori.seed, 7);
  // Not on screen, and only its model was changed here: the server they have stored stays.
  now.providers.irodori.endpointUrl = at(4); got = over(shown, now); assert.equal(got.providers.irodori.endpointUrl, at(4)); assert.equal(got.providers.irodori.model, 'mine');
  shown.providers.irodori.endpointUrl = at(5); assert.deepEqual(over(shown, now).providers.irodori, shown.providers.irodori); shown.providers.irodori.endpointUrl = was.providers.irodori.endpointUrl;
  // Nothing readable is stored: what is on screen can still be.
  for (const getItem of [() => null, () => '{', () => '[]', () => { throw Error('no'); }]) assert.equal(mergeTtsProviders(shown, was, { getItem }), shown);
});

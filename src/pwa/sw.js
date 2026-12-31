// The app itself, kept in the browser to start without a network. Nothing else passes through here: no work, no chat, no key,
// and no request to a server of any kind, not even one of the same site. `build.mjs` puts the version and the files in.
const VERSION = '__VERSION__', STAMP = '__STAMP__', FILES = '__FILES__';
const SCOPE = self.registration.scope, ROOT = new URL(SCOPE).pathname, OURS = `byobu-app|${SCOPE}|`, MINE = OURS + STAMP;
const at = (name) => new URL(name, SCOPE).href;
/** Other projects of the same site have caches as well. */
const others = async () => (await caches.keys()).filter((k) => k.startsWith(OURS) && k !== MINE);
const windows = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((c) => c.url.startsWith(SCOPE));
const clearOthers = async () => { for (const k of await others()) await caches.delete(k); };
const inOthers = async (name) => { for (const k of await others()) { const hit = await (await caches.open(k)).match(at(name)); if (hit) return hit; } return undefined; };

/** Told by the name, not by the server: one that names them wrongly for a while would leave an app that never starts again. */
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm' };
/** What a server says of how a page may be used goes with it. */
const RULES = ['content-security-policy', 'referrer-policy', 'permissions-policy', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'origin-agent-cluster', 'x-content-type-options', 'x-frame-options'];
const missing = async () => { const out = []; for (const name of Object.keys(FILES)) if (!(await caches.match(at(name), { cacheName: MINE }))) out.push(name); return out; };
/** Every file as it was built, or none: a page of one version must not get parts of another. */
async function fill(signal) {
  const todo = await missing(); if (!todo.length) return;
  const was = await caches.has(MINE), cache = await caches.open(MINE), run = new AbortController(), stop = () => run.abort(); let failed = null;
  signal.addEventListener('abort', stop); if (signal.aborted) stop();
  const good = async (res, name) => {
    if (!res?.ok) return null;
    const data = await res.arrayBuffer(), sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (sum !== FILES[name]) return null;
    const headers = new Headers({ 'Content-Type': TYPES[name.split('.').pop()] ?? res.headers.get('Content-Type') ?? 'application/octet-stream' });
    for (const h of RULES) if (res.headers.has(h)) headers.set(h, res.headers.get(h));
    // Made anew: a page may not be opened with an answer that was redirected.
    return new Response(data, { headers });
  };
  const get = async (name) => {
    const own = new AbortController(), end = () => own.abort(), t = setTimeout(end, 180_000); run.signal.addEventListener('abort', end); if (run.signal.aborted) end();
    try { return await good(await fetch(at(name), { cache: 'no-cache', signal: own.signal }), name); } finally { clearTimeout(t); run.signal.removeEventListener('abort', end); }
  };
  const one = async () => {
    for (let name = todo.shift(); name !== undefined && !failed; name = todo.shift()) {
      const res = (await good(await inOthers(name), name)) ?? (await get(name));
      if (!res) throw Error(`not as it was built: ${name}`);
      if (run.signal.aborted) throw Error('no longer wanted');
      await cache.put(at(name), res);
    }
  };
  // With one of them nothing comes of the others. All have ended before anything is taken away again.
  await Promise.all([1, 2, 3, 4].map(() => one().catch((e) => { failed ??= e; stop(); })));
  signal.removeEventListener('abort', stop);
  if (failed) { if (!was) await caches.delete(MINE); throw failed; }
}
let halt = new AbortController(), line = Promise.resolve();
const whole = () => { const { signal } = halt; const job = line.then(() => fill(signal)); line = job.catch(() => {}); return job; };

// It waits until no window is open any more, or until the reader says so.
self.addEventListener('install', (event) => event.waitUntil(whole()));
// A window that is still open with the version before goes on needing its files.
self.addEventListener('activate', (event) => event.waitUntil((async () => { if (!(await windows()).length) await clearOthers(); })()));
self.addEventListener('message', (event) => {
  const { type, stamp } = event.data ?? {};
  if (type === 'use') void self.skipWaiting();
  if (type === 'stop') halt.abort();
  if (type === 'fill') { if (halt.signal.aborted) halt = new AbortController(); event.waitUntil(whole().then(() => true, () => false).then((ok) => event.ports[0]?.postMessage(ok))); }
  if (type === 'version') event.ports[0]?.postMessage(VERSION);
  if (type === 'opened') event.waitUntil((async () => { if (stamp === VERSION && self.registration.active?.state === 'activated' && !self.registration.waiting && !self.registration.installing && (await windows()).length <= 1) await clearOthers(); })());
});
self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(ROOT)) return;
  const asked = url.pathname.slice(ROOT.length), page = request.mode === 'navigate';
  if (page ? asked !== '' && asked !== 'index.html' : !Object.hasOwn(FILES, asked) && !asked.startsWith('assets/')) return;
  const name = page ? 'index.html' : asked;
  // Where the browser cannot read what it has kept, it is as if there were nothing.
  const held = async () => (await caches.match(at(name), { cacheName: MINE })) ?? (page ? undefined : await inOthers(name));
  event.respondWith(held().catch(() => undefined).then((res) => res ?? fetch(request)));
});

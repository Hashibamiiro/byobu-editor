// Put out instead of `sw.js` when "on" in `switch.json` is false: takes the place of the one a browser has, and then itself away.
// From the next time it is opened the app is an ordinary page again. What the reader made is kept elsewhere and is not touched.
const SCOPE = self.registration.scope, ROOT = new URL(SCOPE).pathname, OURS = `byobu-app|${SCOPE}|`;
self.addEventListener('install', () => { void self.skipWaiting(); });
// The page is asked for anew first: the browser may hold the one before for some minutes yet.
self.addEventListener('activate', (event) => event.waitUntil(Promise.allSettled([SCOPE, `${SCOPE}index.html`].map((u) => fetch(u, { cache: 'reload' }))).then(() => self.registration.unregister())));
// For windows that are still open: parts of theirs may be gone from the server. The page that comes next clears them away.
self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(`${ROOT}assets/`)) return;
  event.respondWith((async () => { for (const k of await caches.keys()) if (k.startsWith(OURS)) { const hit = await (await caches.open(k)).match(url.href); if (hit) return hit; } return fetch(request); })());
});

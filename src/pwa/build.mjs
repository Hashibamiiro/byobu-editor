// What a build gets for the app to start without a network: the worker with the list of files, the manifest and the icons.
// `switch.json`: the version that is shown, and "on". With "on": false a worker is put out that takes itself away again.
// Going back to a build without any `sw.js` would NOT do that: whoever has the app stored would keep the version stored last.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
/** The tests build other versions by way of the environment. */
export function pwaSwitch(env = process.env) {
  const { version, on } = JSON.parse(read('./switch.json'));
  return { version: env.BYOBU_VERSION || version, on: env.BYOBU_PWA ? env.BYOBU_PWA !== 'off' : on };
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
  let crc = 0xffffffff; for (const b of body) crc = CRC[(crc ^ b) & 255] ^ (crc >>> 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4); return out;
};
/** The three panels of the icon in `index.html`. `full`: up to the edge, for systems that cut the shape themselves. */
export function icon(size, full = false) {
  const at = (x, y) => { // on a field of 100 x 100: 0 outside, 1 the ground, 2 a panel
    const [u, v] = full ? [(x - 50) / 0.8 + 50, (y - 50) / 0.8 + 50] : [x, y];
    if (v >= 20 && v <= 80 && [25, 50, 75].some((c) => Math.abs(u - c) <= 4)) return 2;
    if (full) return 1;
    const dx = Math.max(18 - x, x - 82, 0), dy = Math.max(18 - y, y - 82, 0);
    return dx * dx + dy * dy <= 18 * 18 ? 1 : 0;
  };
  const N = 4, COLOURS = [null, [0x16, 0x13, 0x10], [0xba, 0xa2, 0x7b]], rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0, i = 0; y < size; y += 1) {
    i += 1; // no filter for the row
    for (let x = 0; x < size; x += 1, i += 4) {
      const sum = [0, 0, 0]; let hit = 0;
      for (let k = 0; k < N * N; k += 1) { const c = COLOURS[at(((x + ((k % N) + 0.5) / N) * 100) / size, ((y + (Math.floor(k / N) + 0.5) / N) * 100) / size)]; if (c) { hit += 1; for (let j = 0; j < 3; j += 1) sum[j] += c[j]; } }
      if (hit) for (let j = 0; j < 3; j += 1) rows[i + j] = Math.round(sum[j] / hit);
      rows[i + 3] = Math.round((hit / (N * N)) * 255);
    }
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// No `id`: it would be looked up from the root of the site, which on GitHub Pages is shared with other projects.
export const manifest = () => ({
  name: '屏風エディタ (Byobu Editor)', short_name: '屏風', lang: 'ja', start_url: './', scope: './', display: 'standalone', background_color: '#161310', theme_color: '#161310',
  icons: [
    { src: 'icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: 'icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icons/full-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
});

/** `files`: name in the build -> SHA-256. */
export function worker(files, { version, on }) {
  if (!on) return read('./sw-off.js');
  const list = JSON.stringify(Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))));
  const code = read('./sw.js');
  return code.replace("'__VERSION__'", JSON.stringify(version)).replace("'__STAMP__'", JSON.stringify(createHash('sha256').update(code + version + list).digest('hex').slice(0, 16))).replace("'__FILES__'", () => list);
}

const NOT_KEPT = /^(?:sw\.js|manifest\.webmanifest|icons\/)/;
export default function pwa() {
  let outDir = 'dist';
  return {
    name: 'byobu-pwa',
    config() { const { version, on } = pwaSwitch(); return { define: { __BYOBU_VERSION__: JSON.stringify(version), __BYOBU_PWA__: JSON.stringify(on) } }; },
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    transformIndexHtml: { order: 'post', handler: (_, { bundle }) => (bundle && pwaSwitch().on ? [
      { tag: 'link', attrs: { rel: 'manifest', href: './manifest.webmanifest' }, injectTo: 'head' }, { tag: 'link', attrs: { rel: 'apple-touch-icon', href: './icons/180.png' }, injectTo: 'head' }, { tag: 'meta', attrs: { name: 'theme-color', content: '#161310' }, injectTo: 'head' },
    ] : []) },
    // From the files as they were written: whatever else has a hand in them is through by then.
    writeBundle: { order: 'post', sequential: true, handler() {
      const how = pwaSwitch(), files = {};
      for (const e of readdirSync(outDir, { recursive: true, withFileTypes: true })) if (e.isFile()) {
        const file = path.join(e.parentPath ?? e.path, e.name), name = path.relative(outDir, file).split(path.sep).join('/');
        if (!NOT_KEPT.test(name)) files[name] = createHash('sha256').update(readFileSync(file)).digest('hex');
      }
      writeFileSync(path.join(outDir, 'sw.js'), worker(files, how));
      if (!how.on) return;
      writeFileSync(path.join(outDir, 'manifest.webmanifest'), JSON.stringify(manifest(), null, 2));
      mkdirSync(path.join(outDir, 'icons'), { recursive: true });
      for (const [name, size, full] of [['180', 180, true], ['192', 192], ['512', 512], ['full-512', 512, true]]) writeFileSync(path.join(outDir, 'icons', `${name}.png`), icon(size, full));
    } },
  };
}

/** Whether two files hold the same bytes, read piece by piece so that large ones do not fill the memory. */
export async function sameBytes(a: Blob, b: Blob, piece = 4 * 1024 * 1024): Promise<boolean> {
  if (a.size !== b.size) return false;
  for (let at = 0; at < a.size; at += piece) {
    const [x, y] = await Promise.all([a, b].map((blob) => blob.slice(at, at + piece).arrayBuffer()));
    if (x.byteLength !== y.byteLength) return false;
    const words = x.byteLength >> 2, p = new Uint32Array(x, 0, words), q = new Uint32Array(y, 0, words);
    for (let i = 0; i < words; i += 1) if (p[i] !== q[i]) return false;
    const r = new Uint8Array(x, words * 4), s = new Uint8Array(y, words * 4);
    for (let i = 0; i < r.length; i += 1) if (r[i] !== s[i]) return false;
  }
  return true;
}

/** ComfyUI on the reader's own computer. The development server passes `/comfy` on to it; no other place does. */
const DIRECT = 'http://127.0.0.1:8188', PASSED_ON = '/comfy';
export const COMFY_URL: string = import.meta.env?.DEV ? PASSED_ON : DIRECT;
export const COMFY_NO_PROXY = 'この環境では、エンドポイント /comfy を使えません。エンドポイント URL を http://127.0.0.1:8188 に変えてください。';
/** Up to 6.9.4 `/comfy` was put in everywhere, and stored. On GitHub Pages nothing is ever there; elsewhere someone may have set it up. */
export const comfyUrl = (stored: string): string => (stored === PASSED_ON && typeof location !== 'undefined' && location.protocol === 'https:' && location.hostname.endsWith('.github.io') ? DIRECT : stored);
export const comfyName = (stored: string): string => stored.replace(/^(ローカル ComfyUI(?: Audio)?) \(\/comfy プロキシ\)$/, '$1');
/** Where nothing passes it on, the path is just a page that is not there. */
export const comfyMissing = (base: string, res: Response): boolean => base === PASSED_ON && ([404, 405, 501].includes(res.status) || /text\/html/.test(res.headers.get('content-type') ?? ''));

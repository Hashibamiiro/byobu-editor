import { inferTargetAddressSpace, queryLnaPermission } from './lnaPermission.ts';

/** What is known of the server at the other end: how it is told to answer a page of another site. */
export type Server = 'comfyui' | 'sdwebui' | 'ollama' | 'lmstudio';
type Asked = { server?: Server; fetchImpl?: typeof fetch; signal?: AbortSignal | null };

const spaceOf = (host: string): 'public' | 'local' | 'loopback' => inferTargetAddressSpace(`http://${host}/`) ?? 'public';
const DEPTH = { public: 0, local: 1, loopback: 2 };
/** How a page of this site, and only of this one, is let in. */
export function letIn(server: Server, origin: string): string {
  if (server === 'comfyui') return `--enable-cors-header ${origin}`;
  if (server === 'sdwebui') return `--api --cors-allow-origins=${origin}`;
  return server === 'ollama' ? `OLLAMA_ORIGINS=${origin}` : 'Enable CORS';
}
/** Told by the port they come with, when nothing else is known. */
const byPort = (url: URL): Server | undefined => (spaceOf(url.hostname) === 'public' ? undefined : url.port === '11434' ? 'ollama' : url.port === '1234' ? 'lmstudio' : undefined);

const BAD_URL = '接続先URLの形式が正しくありません。';

/** A request that never got an answer the page may read says no more than that. What can be found out about it is told, with what to do. */
export async function whyUnreached(raw: string, { server, fetchImpl = fetch, signal }: Asked = {}): Promise<string> {
  const givenUp = () => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError'); };
  givenUp();
  const page = typeof location === 'undefined' ? null : location;
  let url: URL;
  try { url = new URL(raw, page?.href); } catch { return BAD_URL; }
  if (!/^https?:$/.test(url.protocol)) return BAD_URL;
  const at = url.host, there = spaceOf(url.hostname), space = inferTargetAddressSpace(url.href), away = there === 'public';
  if (away && typeof navigator !== 'undefined' && navigator.onLine === false) return 'インターネットにつながっていないため、接続できませんでした。';
  if (page?.protocol === 'https:' && url.protocol === 'http:' && away) return `接続先「${at}」は http:// のため、https:// で開いたこのページからの通信をブラウザが止めます。https:// のURLを使うか、同じPCで動いているなら 127.0.0.1 を指定してください。`;
  let unsure = false;
  if (page && space && DEPTH[there] > DEPTH[spaceOf(page.hostname)]) {
    const { state } = await queryLnaPermission(space);
    givenUp();
    if (state === 'denied') return there === 'loopback'
      ? 'このPCへの接続が、ブラウザの設定で止められています。アドレスバーの左のアイコンからサイトの権限を開き、「デバイス上のアプリ」（なければ「ローカル ネットワーク」）を許可してから、もう一度お試しください。'
      : '同じネットワークの機器への接続が、ブラウザの設定で止められています。アドレスバーの左のアイコンからサイトの権限を開き、「ローカル ネットワーク」を許可してから、もう一度お試しください。';
    if (state === 'prompt') return 'ブラウザの確認で「許可」を選ぶと接続できます。確認が出ないときは、サーバーが起動しているか、URLとポート番号が合っているかを確認してください。';
    unsure = state === 'unsupported' && page.protocol === 'https:';
  }
  // Of this very site only the page itself would answer, and nothing has to be allowed: what is behind the path is the question.
  if (page && url.origin === page.origin) return `「${at}」との通信が途中で切れました。このアドレスで中継しているサーバーと、その先のサーバーが動いているかを確認してください。`;
  // Does anything answer there at all? What it says cannot be read, and nothing of the request goes with it.
  const ac = new AbortController(), stop = () => ac.abort(), timer = setTimeout(stop, 3000);
  signal?.addEventListener('abort', stop, { once: true });
  let answers = false;
  try {
    await fetchImpl(`${url.origin}/`, { method: 'GET', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: ac.signal, ...(space ? { targetAddressSpace: space } : {}) } as RequestInit);
    answers = true;
  } catch { /* it does not */ } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
  givenUp();
  if (!answers) return away ? `接続先「${at}」に届きませんでした。通信状況と、URLが合っているかを確認してください。`
    : unsure ? `接続先「${at}」につながりませんでした。サーバーが起動しているか、URLとポート番号が合っているかを確認してください。このブラウザが、公開ページから自分のPCへの接続に対応していないこともあります。`
      : `接続先「${at}」が応答しません。サーバーが起動しているか、URLとポート番号が合っているかを確認してください。`;
  if (away) return `接続先「${at}」には届きましたが、ブラウザから直接使うことを許可していないようです。接続先の説明で、CORSに対応しているかを確認してください。`;
  const known = server ?? byPort(url), origin = page?.origin ?? '', how = known && letIn(known, origin);
  if (known === 'comfyui') return `ComfyUI「${at}」には届きましたが、このページからの利用を許可していないか、通信が途中で切れました。ComfyUIの起動オプションに「${how}」がなければ加えて、起動し直してください。`;
  if (known === 'sdwebui') return `WebUI「${at}」には届きましたが、このページからの利用を許可していないか、通信が途中で切れました。WebUIの起動オプションに「${how}」がなければ加えて、起動し直してください。`;
  if (known === 'ollama') return `Ollama「${at}」には届きましたが、このページからの利用を許可していないか、通信が途中で切れました。環境変数「${how}」がなければ設定し、Ollamaを完全に終了してから起動し直してください。`;
  if (known === 'lmstudio') return `LM Studio「${at}」には届きましたが、このページからの利用を許可していないか、通信が途中で切れました。LM Studioのサーバー設定で「${how}」がオンになっているかを確認してください。`;
  return `接続先「${at}」には届きましたが、このページからの利用を許可していないか、エラーを返したか、通信が途中で切れました。接続先のCORS設定で「${origin}」を許可しているかを確認してください。`;
}

/** What a request is refused with when there is no answer to it, in the browsers there are. */
export const unanswered = (e: unknown): boolean => e instanceof Error && e.name !== 'AbortError' && (e instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(e.message));

/** Refused by the browser before anything went out, for what is in a header. Each says so in other words, some with the key in full: looked up in what was to be sent, and not repeated. */
const badHeader = (e: unknown, headers: RequestInit['headers']): boolean => e instanceof TypeError && !!headers && !(headers instanceof Headers)
  && (Array.isArray(headers) ? headers : Object.entries(headers)).some(([, value]) => /[^\x00-\xff]|[\x00-\x08\x0a-\x1f\x7f]/.test(String(value).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '')));

/** `fetch`, which also says where a server at home is, and why there was no answer. */
export async function reach(url: string, init: RequestInit = {}, asked: Asked = {}): Promise<Response> {
  const space = inferTargetAddressSpace(url), { fetchImpl = fetch } = asked;
  try {
    return await fetchImpl(url, space ? { ...init, targetAddressSpace: space } as RequestInit : init);
  } catch (e) {
    if (init.signal?.aborted) throw e;
    if (badHeader(e, init.headers)) throw Error('APIキーに使えない文字が入っています。全角文字や空白、改行が混じっていないかを確認してください。');
    if (!unanswered(e)) throw e;
    const why = await whyUnreached(url, { ...asked, fetchImpl, signal: init.signal });
    throw Error(why, { cause: e });
  }
}

/**
 * Multi-Provider Sound Effect (SE) Generation Client (Phase 4.2).
 *
 * - ElevenLabs Sound Effects API (`POST /v1/sound-generation`, `xi-api-key` header)
 * - Local ComfyUI Audio workflow (`/prompt` -> `/history/{id}` -> `/view`, `/comfy` proxy)
 * - Generic Local HTTP SE server (`POST {baseUrl}` returning audio binary or JSON base64)
 * - Fail-closed binary validation via `audioMimeFromBytes` + `videoContainerFromBytes`
 * - Enforces HTTPS-only API key transport for non-local URLs + `credentials: 'omit'`
 */

import { isValidHttpUrl, isValidImageGenEndpoint } from './imageGenConfig.ts';
import { isLocalOrPrivateUrl } from './lnaPermission.ts';
import { audioMimeFromBytes, videoContainerFromBytes } from './audioMime.ts';
import type { SfxGenPreset } from './sfxGenConfig.ts';
import { comfyMissing, COMFY_NO_PROXY } from './comfy.ts';
import { reach } from './reach.ts';

export type SfxTemplate = {
  id: string;
  labelJa: string;
  prompt: string;
  durationSec: number;
};

export const SFX_QUICK_TEMPLATES: ReadonlyArray<SfxTemplate> = [
  { id: 'footsteps', labelJa: '足音（木床）', prompt: 'gentle footsteps walking on wooden floor indoors, clear foley', durationSec: 3.0 },
  { id: 'door', labelJa: 'ドア開閉', prompt: 'wooden room door opening slowly with soft creak and gentle latch click', durationSec: 2.5 },
  { id: 'bell', labelJa: '鐘の音', prompt: 'distant church bell chiming softly at dusk, warm resonant echo', durationSec: 5.0 },
  { id: 'rain', labelJa: '雨音（環境音）', prompt: 'steady gentle rain falling outside a window, calm ambient loopable sound', durationSec: 8.0 },
  { id: 'paper', labelJa: '紙をめくる', prompt: 'turning a crisp paper page of a hardcover book, close foley sound', durationSec: 1.5 },
  { id: 'cup', labelJa: 'カップを置く', prompt: 'porcelain teacup gently placed onto a saucer on a wooden table', durationSec: 1.5 },
  { id: 'wind', labelJa: '夜風・そよ風', prompt: 'soft evening breeze rustling through tree leaves, quiet natural ambience', durationSec: 6.0 },
  { id: 'impact', labelJa: '衝撃・ドスン', prompt: 'heavy dramatic low thud impact sound, clean cinema sound effect', durationSec: 2.0 },
];

export type SfxGenRequest = {
  prompt: string;
  durationSec?: number; // 0.5..22
  promptInfluence?: number; // 0..1 (ElevenLabs)
  seed?: number;
  comfyTimeoutMs?: number;
  comfyPollMs?: number;
};

export type SfxGenResult = {
  blob: Blob;
  mime: string;
  elapsedMs: number;
};

function escapeJsonStringContent(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

export function buildComfyAudioWorkflow(
  templateJson: string,
  vars: { prompt: string; duration: number; seed: number },
): Record<string, unknown> {
  const raw = templateJson.trim();
  if (!raw) {
    throw Error('ComfyUI Audio API形式ワークフロー(JSON)を「接続先・APIキー」タブで設定してください。');
  }
  const map: Record<string, string> = {
    prompt: escapeJsonStringContent(vars.prompt),
    duration: String(Math.round(Math.max(0.5, Math.min(22, vars.duration)) * 10) / 10),
    seed: String(Math.trunc(vars.seed)),
  };
  const replaced = raw.replace(
    /\{\{(prompt|duration|seed)\}\}/g,
    (_, key: string) => map[key] ?? '',
  );
  let parsed: unknown;
  try {
    parsed = JSON.parse(replaced);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw Error(`ComfyUI Audio ワークフロー JSON の解析に失敗しました: ${msg}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Error('ComfyUI Audio ワークフロー JSON はオブジェクト形式（API形式）である必要があります。');
  }
  return parsed as Record<string, unknown>;
}

function assertSafeSfxApiKeyTransport(endpointUrl: string, apiKey: string): void {
  if (!apiKey.trim()) return;
  let u: URL;
  try {
    u = new URL(endpointUrl);
  } catch {
    throw Error('API キーを送信できる有効なエンドポイント URL（HTTPS またはローカル）を指定してください。');
  }
  if (u.protocol === 'http:' && !isLocalOrPrivateUrl(u.toString())) {
    throw Error('ローカル以外の HTTP 接続先へは API キーを送信できません。HTTPS の URL を指定してください。');
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const clean = b64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToValidatedAudioBlob(bytes: Uint8Array): { blob: Blob; mime: string } {
  if (bytes.byteLength < 12) {
    throw Error('生成された音声データが空または破損しています。');
  }
  const head = bytes.subarray(0, 512);
  if (videoContainerFromBytes(head)) {
    throw Error('動画コンテナが返されました。音声形式（MP3 / WAV / OGG / M4A / FLAC / AAC）のみ利用できます。');
  }
  const detected = audioMimeFromBytes(head);
  if (!detected) {
    throw Error('生成されたデータが有効な音声形式（MP3 / WAV / OGG / M4A / FLAC / AAC）ではありませんでした。');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return { blob: new Blob([copy.buffer], { type: detected }), mime: detected };
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function generateSfx(
  preset: SfxGenPreset,
  apiKey: string,
  req: SfxGenRequest,
  signal?: AbortSignal,
): Promise<SfxGenResult> {
  const started = Date.now();
  const prompt = req.prompt.trim();
  if (!prompt) throw Error('効果音の説明（プロンプト）を入力してください。');
  if (preset.provider === 'external') {
    throw Error('外部生成アシスタントモードではプロンプトをコピーして外部サービスで生成し、音声ファイルをドロップしてください。');
  }

  const baseUrl = preset.baseUrl.trim().replace(/\/+$/, '');
  const validEndpoint =
    preset.provider === 'comfyui_audio' ? isValidImageGenEndpoint(baseUrl) : isValidHttpUrl(baseUrl);
  if (!validEndpoint) {
    throw Error(
      preset.provider === 'comfyui_audio'
        ? 'ComfyUI Audio エンドポイント（例: /comfy または http://127.0.0.1:8188）を設定してください。'
        : '接続先エンドポイント URL（http:// または https://）を設定してください。',
    );
  }

  const durationSec = Math.round(
    Math.max(0.5, Math.min(22, req.durationSec ?? preset.defaultDurationSec ?? 3.0)) * 10,
  ) / 10;

  if (preset.provider === 'elevenlabs') {
    if (!apiKey.trim()) throw Error('ElevenLabs API キーを「接続先・APIキー」タブで設定してください。');
    const url = `${baseUrl}/sound-generation`;
    assertSafeSfxApiKeyTransport(url, apiKey);
    const promptInfluence = Math.max(0, Math.min(1, req.promptInfluence ?? preset.defaultPromptInfluence ?? 0.3));
    const res = await reach(url, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
        'xi-api-key': apiKey.trim(),
      },
      body: JSON.stringify({
        text: prompt,
        duration_seconds: durationSec,
        prompt_influence: promptInfluence,
      }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Error(`ElevenLabs 効果音生成エラー (${res.status}): ${detail.slice(0, 200) || res.statusText}`);
    }
    const arr = new Uint8Array(await res.arrayBuffer());
    const validated = bytesToValidatedAudioBlob(arr);
    return { ...validated, elapsedMs: Date.now() - started };
  }

  if (preset.provider === 'local_http') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey.trim()) {
      assertSafeSfxApiKeyTransport(baseUrl, apiKey);
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const seed =
      typeof req.seed === 'number' && Number.isFinite(req.seed)
        ? Math.trunc(req.seed)
        : Math.floor(Math.random() * 2_147_483_647);
    const res = await reach(baseUrl, {
      method: 'POST',
      credentials: 'omit',
      headers,
      body: JSON.stringify({
        prompt,
        text: prompt,
        duration_seconds: durationSec,
        seed,
      }),
      signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw Error(`ローカル SE 生成エラー (${res.status}): ${detail.slice(0, 200) || res.statusText}`);
    }
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('application/json')) {
      const json = (await res.json()) as any;
      const b64 =
        typeof json?.audio_base64 === 'string'
          ? json.audio_base64
          : typeof json?.audio === 'string'
            ? json.audio
            : typeof json?.data === 'string'
              ? json.data
              : '';
      if (!b64) throw Error('ローカル SE サーバーの JSON 応答に音声データが含まれていませんでした。');
      const validated = bytesToValidatedAudioBlob(base64ToUint8Array(b64));
      return { ...validated, elapsedMs: Date.now() - started };
    }
    const arr = new Uint8Array(await res.arrayBuffer());
    const validated = bytesToValidatedAudioBlob(arr);
    return { ...validated, elapsedMs: Date.now() - started };
  }

  if (preset.provider === 'comfyui_audio') {
    const template = preset.workflowJson ?? '';
    const timeoutMs = Math.max(1000, req.comfyTimeoutMs ?? 180_000);
    const pollMs = Math.max(1, req.comfyPollMs ?? 800);
    const deadline = Date.now() + timeoutMs;

    const ac = new AbortController();
    const onOuterAbort = () => ac.abort();
    if (signal?.aborted) ac.abort();
    else signal?.addEventListener('abort', onOuterAbort, { once: true });
    const timeoutTimer = setTimeout(() => ac.abort(), timeoutMs);

    try {
      const seed =
        typeof req.seed === 'number' && Number.isFinite(req.seed)
          ? Math.trunc(req.seed)
          : Math.floor(Math.random() * 2_147_483_647);
      const workflow = buildComfyAudioWorkflow(template, {
        prompt,
        duration: durationSec,
        seed,
      });
      const clientId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `byobu-sfx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const promptRes = await reach(`${baseUrl}/prompt`, {
        method: 'POST',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: workflow, client_id: clientId }),
        signal: ac.signal,
      }, { server: 'comfyui' });
      if (comfyMissing(baseUrl, promptRes)) throw Error(COMFY_NO_PROXY);
      if (!promptRes.ok) {
        const detail = await promptRes.text().catch(() => '');
        throw Error(`ComfyUI Audio /prompt エラー (${promptRes.status}): ${detail.slice(0, 200) || promptRes.statusText}`);
      }
      const promptJson = (await promptRes.json()) as any;
      const promptId = typeof promptJson?.prompt_id === 'string' ? promptJson.prompt_id : '';
      if (!promptId) {
        throw Error('ComfyUI から prompt_id が返されませんでした。ワークフロー JSON をご確認ください。');
      }

      let foundAudio: { filename: string; subfolder: string; type: string } | null = null;
      while (!foundAudio) {
        if (ac.signal.aborted) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
          throw Error('ComfyUI Audio の生成がタイムアウトしました。');
        }
        if (Date.now() > deadline) {
          throw Error('ComfyUI Audio の生成がタイムアウトしました。');
        }
        const histRes = await reach(`${baseUrl}/history/${encodeURIComponent(promptId)}`, {
          method: 'GET',
          credentials: 'omit',
          signal: ac.signal,
        }, { server: 'comfyui' });
        if (!histRes.ok) {
          const detail = await histRes.text().catch(() => '');
          throw Error(`ComfyUI Audio /history エラー (${histRes.status}): ${detail.slice(0, 200) || histRes.statusText}`);
        }
        const histJson = (await histRes.json()) as Record<string, any>;
        const entry = histJson?.[promptId];
        if (entry && typeof entry === 'object') {
          if (entry.status?.status_str === 'error') {
            throw Error('ComfyUI Audio ワークフロー実行がエラーで終了しました。');
          }
          const outputs = entry.outputs && typeof entry.outputs === 'object' ? Object.values<any>(entry.outputs) : [];
          for (const nodeOut of outputs) {
            const list = [
              ...(Array.isArray(nodeOut?.audio) ? nodeOut.audio : []),
              ...(Array.isArray(nodeOut?.files) ? nodeOut.files : []),
              ...(Array.isArray(nodeOut?.gifs) ? nodeOut.gifs : []),
            ];
            const first = list.find((a: any) => a && typeof a.filename === 'string' && a.filename);
            if (first) {
              foundAudio = {
                filename: String(first.filename),
                subfolder: typeof first.subfolder === 'string' ? first.subfolder : '',
                type: typeof first.type === 'string' && first.type ? first.type : 'output',
              };
              break;
            }
          }
          if (!foundAudio && entry.status?.completed === true) {
            throw Error('ComfyUI Audio の生成は完了しましたが、出力音声が見つかりませんでした（SaveAudio ノードをご確認ください）。');
          }
        }
        if (!foundAudio) {
          await sleepWithAbort(pollMs, ac.signal);
        }
      }

      const viewParams = new URLSearchParams({
        filename: foundAudio.filename,
        subfolder: foundAudio.subfolder,
        type: foundAudio.type,
      });
      const viewRes = await reach(`${baseUrl}/view?${viewParams.toString()}`, {
        method: 'GET',
        credentials: 'omit',
        signal: ac.signal,
      }, { server: 'comfyui' });
      if (!viewRes.ok) {
        const detail = await viewRes.text().catch(() => '');
        throw Error(`ComfyUI Audio /view 取得エラー (${viewRes.status}): ${detail.slice(0, 200) || viewRes.statusText}`);
      }
      const arr = new Uint8Array(await viewRes.arrayBuffer());
      const validated = bytesToValidatedAudioBlob(arr);
      return { ...validated, elapsedMs: Date.now() - started };
    } catch (e) {
      if (ac.signal.aborted && !signal?.aborted) {
        throw Error('ComfyUI Audio の生成がタイムアウトしました。');
      }
      throw e;
    } finally {
      clearTimeout(timeoutTimer);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }

  throw Error(`未対応のプロバイダです: ${String(preset.provider)}`);
}

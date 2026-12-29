import type { RisuChatExport } from '../types/charx';
import { CHAT_LOG_MAX_BYTES, isChatLog, parseChatLog, type ParsedChatLog } from './chatLog.ts';

type RisuLog = {
  title: string;
  fmIndex: number;
  messages: Array<{ role: 'user' | 'char'; data: string; time?: number }>;
  scriptstate: Record<string, string>;
};

async function readJson(file: File): Promise<unknown> {
  if (file.size > CHAT_LOG_MAX_BYTES) throw new Error('ログJSONが大きすぎます（上限 50MB）。');
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error('ログJSONを読み取れませんでした。JSON形式か確認してください。');
  }
}

/** A chat saved by this editor, or a RisuAI log. `partial`: only the messages could be understood. */
export async function parseChatLogFile(file: File): Promise<{ own: ParsedChatLog } | { risu: RisuLog; partial: boolean }> {
  const raw = await readJson(file);
  return isChatLog(raw) ? { own: parseChatLog(raw) }
    : { risu: risuLog(raw, file.name), partial: !!raw && typeof raw === 'object' && 'byobu' in raw };
}

export async function parseRisuChatJson(file: File): Promise<RisuLog> {
  return risuLog(await readJson(file), file.name);
}

function risuLog(raw: unknown, fileName: string): RisuLog {
  const parsed = (raw && typeof raw === 'object' ? raw : {}) as RisuChatExport;
  const root: RisuChatExport =
    parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
  if (!Array.isArray(root.message) && !root.scriptstate) {
    throw new Error('RisuAIチャットログとして認識できませんでした（message / scriptstate がありません）。');
  }
  const messages = Array.isArray(root.message)
    ? root.message
        .filter((m) => m && (m.role === 'user' || m.role === 'char') && typeof m.data === 'string')
        .map((m) => ({ role: m.role, data: m.data, ...(typeof m.time === 'number' ? { time: m.time } : {}) }))
    : [];
  const scriptstate: Record<string, string> = {};
  if (root.scriptstate && typeof root.scriptstate === 'object') {
    for (const [k, v] of Object.entries(root.scriptstate)) {
      if (k !== '__proto__') scriptstate[k] = v === null || v === undefined ? '' : String(v);
    }
  }
  return {
    title: typeof root.name === 'string' && root.name ? root.name : fileName.replace(/\.json$/i, ''),
    fmIndex: typeof root.fmIndex === 'number' ? root.fmIndex : -1,
    messages,
    scriptstate,
  };
}

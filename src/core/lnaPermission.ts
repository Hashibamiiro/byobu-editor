import type { LnaPermissionState, TargetAddressSpace } from '../types/tts';

function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const o = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [number, number, number, number];
  if (o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return o;
}

/**
 * URL から LNA の targetAddressSpace を自動判定する
 * HTTPS 公開ドメイン（Cloudflare Tunnel / Tailscale 等）の場合は undefined を返す
 */
export function inferTargetAddressSpace(rawUrl: string): TargetAddressSpace | undefined {
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'https:') return undefined;
    const host = u.hostname.toLowerCase();
    const ipv4 = parseIpv4Octets(host);
    if (
      host === '0.0.0.0' ||
      host === 'localhost' ||
      host === '[::1]' ||
      host === '::1' ||
      (ipv4 !== null && ipv4[0] === 127) ||
      /^\[?::ffff:(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|7f[0-9a-f]{2}:[0-9a-f]{1,4})\]?$/.test(host)
    ) {
      return 'loopback';
    }
    if (
      host.endsWith('.local') ||
      (ipv4 !== null &&
        (ipv4[0] === 10 ||
          (ipv4[0] === 169 && ipv4[1] === 254) ||
          (ipv4[0] === 192 && ipv4[1] === 168) ||
          (ipv4[0] === 172 && ipv4[1] >= 16 && ipv4[1] <= 31)))
    ) {
      return 'local';
    }
  } catch {
    // URL パース失敗時は指定なし
  }
  return undefined;
}

export function isLocalOrPrivateUrl(rawUrl: string): boolean {
  return inferTargetAddressSpace(rawUrl) !== undefined;
}

/**
 * Chrome 145+ / Firefox 153+ の loopback-network 権限状態を取得する
 * 未対応ブラウザ（Safari 等）では TypeError をキャッチし 'unsupported' を返す
 */
export async function queryLnaPermission(
  space: TargetAddressSpace = 'loopback',
): Promise<{ state: LnaPermissionState; statusObj: PermissionStatus | null }> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return { state: 'unsupported', statusObj: null };
  }

  const primaryName = space === 'local' ? 'local-network' : 'loopback-network';

  try {
    const status = await navigator.permissions.query({
      name: primaryName as PermissionName,
    });
    return { state: status.state as LnaPermissionState, statusObj: status };
  } catch {
    return { state: 'unsupported', statusObj: null };
  }
}

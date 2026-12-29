import type { CartridgeRecord, SessionRecord } from '../../types/storage';

// Keep this module dependency-free so Node-based tests can import it directly.

/**
 * Legacy FUF compatibility is opt-in through FUF-specific data, never through
 * the generic Risu chat-log container (session.kind === 'risu').
 */
export function hasExplicitFufVars(vars: Record<string, unknown> | null | undefined): boolean {
  if (!vars || typeof vars !== 'object') return false;
  return Object.keys(vars).some((rawKey) => {
    const key = rawKey.startsWith('$') ? rawKey.slice(1) : rawKey;
    return key.startsWith('fuf_');
  });
}

export function hasLegacyFufState(session: SessionRecord | null | undefined): boolean {
  if (!session || session.kind === 'chat') return false;
  return hasExplicitFufVars(session.scriptstate);
}

function parseDefaultVars(raw: string | undefined): Record<string, string> {
  const vars: Record<string, string> = {};
  if (!raw) return vars;
  const text = String(raw).trim();
  const entries = text.includes('\n')
    ? text.split(/\r?\n/)
    : text.split(/\s+(?=[A-Za-z0-9_.-]+=)/);
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq > 0) vars[entry.slice(0, eq).trim()] = entry.slice(eq + 1).trim();
  }
  return vars;
}

export function hasLegacyFufWork(card: CartridgeRecord['card'] | null | undefined): boolean {
  const ext = card?.data?.extensions;
  if (!ext || ext.byobu) return false;
  return hasExplicitFufVars(parseDefaultVars(ext.risuai?.defaultVariables));
}

export function isLegacyFufCompat(
  card: CartridgeRecord['card'] | null | undefined,
  session: SessionRecord | null | undefined,
): boolean {
  return hasLegacyFufState(session) || hasLegacyFufWork(card);
}

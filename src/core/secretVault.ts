/**
 * Secure API Key Vault for Byobu Editor (Phase 3.0).
 *
 * Security boundaries:
 * - API keys are NEVER stored in IndexedDB, .byobu, backup ZIPs, or .charx.
 * - Mode 1 ('session', default): keys live strictly in process memory and vanish on tab close.
 * - Mode 2 ('encrypted'): keys are encrypted with Web Crypto API
 *   (PBKDF2-SHA256 210,000 iterations + random 16B salt + random 12B IV + AES-GCM-256)
 *   using a user-provided passphrase, stored solely in dedicated localStorage key
 *   `byobu:llm-vault:v1`.
 */

export const LLM_VAULT_STORAGE_KEY = 'byobu:llm-vault:v1';

export type VaultMode = 'session' | 'encrypted';

type EncryptedVaultBlob = {
  v: 1;
  iter: number;
  salt: string; // base64
  iv: string;   // base64
  ct: string;   // base64
};

const PBKDF2_ITERATIONS = 210_000;

type StoredSecretEntry = {
  key: string;
  origin: string;
};

const memoryEntries = new Map<string, StoredSecretEntry>();
let vaultUnlocked = true; // true when in session mode or after decrypting encrypted vault
let vaultDirty = false; // true when unlocked encrypted vault has unsaved in-memory key changes
const WIPE_KEY = 'byobu:setting-wipe-generation:v1';
let vaultRevision = 0;
let seenWipe = wipeGeneration();
function wipeGeneration(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): string | null | undefined {
  try { return getStorage(storage)?.getItem(WIPE_KEY); } catch { return undefined; }
}
// A remote full wipe invalidates session keys as well as the persisted ciphertext.
// Also check synchronously before key access, not only on delivery of storage events.
function syncWipe(): void {
  const now = wipeGeneration();
  if (now === undefined) return;
  if (seenWipe !== undefined && now !== seenWipe) {
    memoryEntries.clear();
    vaultUnlocked = false;
    vaultDirty = false;
    vaultRevision++;
  }
  seenWipe = now;
}
if (typeof window !== 'undefined') window.addEventListener('storage', (event) => {
  if (event.key === WIPE_KEY || event.key === null) syncWipe();
});
function assertOperation(revision: number, wipe: string | null | undefined, raw: string | null | undefined, st: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): void {
  syncWipe();
  if (vaultRevision !== revision || wipeGeneration(st) !== wipe || st?.getItem(LLM_VAULT_STORAGE_KEY) !== raw) {
    throw Error('保管庫または設定が変更されたため、処理を中止しました。もう一度操作してください。');
  }
}

export function normalizeOrigin(baseUrl: string): string {
  try {
    const origin = new URL(baseUrl.trim()).origin;
    return origin === 'null' ? '' : origin;
  } catch {
    return '';
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function getCrypto(): Crypto {
  const c = globalThis.crypto;
  if (!c?.subtle) {
    throw Error('このブラウザ環境では暗号化API（Web Crypto）が利用できません。セッション限定モードを使用してください。');
  }
  return c;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const c = getCrypto();
  const enc = new TextEncoder();
  const baseKey = await c.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: iter, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export function hasEncryptedVault(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): boolean {
  const st = getStorage(storage);
  if (!st) return false;
  try {
    return !!st.getItem(LLM_VAULT_STORAGE_KEY);
  } catch {
    return false;
  }
}

export function getVaultMode(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): VaultMode {
  return hasEncryptedVault(storage) ? 'encrypted' : 'session';
}

export function isVaultUnlocked(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): boolean {
  syncWipe();
  if (!hasEncryptedVault(storage)) return true;
  return vaultUnlocked;
}

export function isVaultDirty(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): boolean {
  syncWipe();
  return hasEncryptedVault(storage) && vaultUnlocked && vaultDirty;
}

export function getSecret(presetId: string, expectedOrigin?: string): string {
  syncWipe();
  if (!presetId) return '';
  const entry = memoryEntries.get(presetId);
  if (!entry) return '';
  if (expectedOrigin !== undefined) {
    const normExpected = normalizeOrigin(expectedOrigin) || expectedOrigin.trim();
    // Fail-closed: block empty/invalid origin, legacy unbound keys (origin === ''), and mismatched origins
    if (!normExpected || !entry.origin || entry.origin !== normExpected) {
      return '';
    }
  }
  return entry.key;
}

export function getSecretOrigin(presetId: string): string {
  syncWipe();
  if (!presetId) return '';
  return memoryEntries.get(presetId)?.origin ?? '';
}

export function isSecretUnbound(presetId: string): boolean {
  syncWipe();
  if (!presetId) return false;
  const entry = memoryEntries.get(presetId);
  return !!entry && !entry.origin;
}

export function listUnboundSecretIds(): string[] {
  syncWipe();
  const out: string[] = [];
  for (const [id, entry] of memoryEntries.entries()) {
    if (entry.key && !entry.origin) out.push(id);
  }
  return out;
}

export function bindSecretOrigin(presetId: string, origin: string): boolean {
  syncWipe();
  const id = presetId.trim();
  const normOrigin = origin ? normalizeOrigin(origin) || origin.trim() : '';
  if (!id || !normOrigin) return false;
  const entry = memoryEntries.get(id);
  if (!entry || !entry.key) return false;
  if (entry.origin !== normOrigin) {
    memoryEntries.set(id, { key: entry.key, origin: normOrigin });
    vaultDirty = true;
  }
  return true;
}

export function setSessionSecret(presetId: string, apiKey: string, origin = ''): void {
  syncWipe();
  const id = presetId.trim();
  if (!id) return;
  const trimmed = apiKey.trim();
  const normOrigin = origin ? normalizeOrigin(origin) || origin.trim() : '';
  if (!trimmed) {
    if (memoryEntries.delete(id)) vaultDirty = true;
  } else {
    const prev = memoryEntries.get(id);
    const nextOrigin = normOrigin || prev?.origin || '';
    if (!prev || prev.key !== trimmed || prev.origin !== nextOrigin) {
      memoryEntries.set(id, { key: trimmed, origin: nextOrigin });
      vaultDirty = true;
    }
  }
}

export function deleteSecret(presetId: string): void {
  syncWipe();
  if (memoryEntries.delete(presetId)) {
    vaultDirty = true;
  }
}

export function pruneOrphanSecrets(validPresetIds: ReadonlySet<string>): number {
  syncWipe();
  let removed = 0;
  for (const id of [...memoryEntries.keys()]) {
    if (!validPresetIds.has(id)) {
      memoryEntries.delete(id);
      removed++;
    }
  }
  if (removed > 0) vaultDirty = true;
  return removed;
}

export function listSecretPresetIds(): string[] {
  syncWipe();
  return [...memoryEntries.keys()];
}

export function clearMemorySecrets(): void {
  syncWipe();
  vaultRevision++;
  memoryEntries.clear();
}

export function lockVault(): void {
  syncWipe();
  vaultRevision++;
  memoryEntries.clear();
  vaultUnlocked = false;
  vaultDirty = false;
}

export function destroyEncryptedVault(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): void {
  syncWipe();
  vaultRevision++;
  memoryEntries.clear();
  vaultUnlocked = true;
  vaultDirty = false;
  const st = getStorage(storage);
  if (st) {
    try {
      st.removeItem(LLM_VAULT_STORAGE_KEY);
    } catch {
      // ignore storage errors on wipe
    }
  }
}

/**
 * Encrypt all current in-memory API keys with `passphrase` and store in localStorage.
 */
export async function saveEncryptedVault(
  passphrase: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): Promise<void> {
  syncWipe();
  if (hasEncryptedVault(storage) && !vaultUnlocked) {
    throw new Error('保管庫がロックされています。先にロックを解除するか、暗号化データを消去してから保存してください。');
  }
  if (!passphrase || passphrase.length < 4) {
    throw Error('暗号化パスフレーズは4文字以上で入力してください。');
  }
  const st = getStorage(storage);
  if (!st) throw Error('端末ストレージが利用できません。');
  const revision = vaultRevision, wipe = wipeGeneration(st), raw = st.getItem(LLM_VAULT_STORAGE_KEY);
  const c = getCrypto();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  assertOperation(revision, wipe, raw, st);
  const payload: Record<string, { key: string; origin: string }> = {};
  for (const [k, v] of memoryEntries.entries()) {
    if (v.key) payload[k] = { key: v.key, origin: v.origin };
  }
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ctBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext);
  const blob: EncryptedVaultBlob = {
    v: 1,
    iter: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf)),
  };
  assertOperation(revision, wipe, raw, st);
  try {
    st.setItem(LLM_VAULT_STORAGE_KEY, JSON.stringify(blob));
  } catch {
    throw new Error('ブラウザの保存容量が不足しているため、APIキーを暗号化保存できませんでした。');
  }
  vaultUnlocked = true;
  vaultDirty = false;
}

/**
 * Decrypt the encrypted vault from localStorage into memory using `passphrase`.
 * Returns the number of restored API keys.
 */
export async function unlockEncryptedVault(
  passphrase: string,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): Promise<number> {
  syncWipe();
  if (!passphrase) throw Error('パスフレーズを入力してください。');
  const st = getStorage(storage);
  const raw = st?.getItem(LLM_VAULT_STORAGE_KEY);
  const revision = vaultRevision, wipe = wipeGeneration(st);
  if (!raw) {
    vaultUnlocked = true;
    vaultDirty = false;
    return 0;
  }
  let parsed: EncryptedVaultBlob;
  try {
    parsed = JSON.parse(raw) as EncryptedVaultBlob;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.salt !== 'string' ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.ct !== 'string' ||
      !parsed.salt ||
      !parsed.iv ||
      !parsed.ct ||
      !Number.isInteger(parsed.iter) ||
      parsed.iter < 100_000 ||
      parsed.iter > 2_000_000
    ) {
      throw Error('invalid');
    }
  } catch {
    throw new Error('暗号化保管庫のデータが破損しています。');
  }
  let salt: Uint8Array;
  let iv: Uint8Array;
  let ct: Uint8Array;
  try {
    salt = base64ToBytes(parsed.salt);
    iv = base64ToBytes(parsed.iv);
    ct = base64ToBytes(parsed.ct);
  } catch {
    throw new Error('暗号化保管庫のデータが破損しています。');
  }
  if (salt.length !== 16 || iv.length !== 12) {
    throw new Error('暗号化保管庫のデータが破損しています。');
  }
  const key = await deriveAesKey(passphrase, salt, parsed.iter);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await getCrypto().subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ct as BufferSource);
  } catch {
    throw Error('パスフレーズが正しくありません。');
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(new TextDecoder().decode(plainBuf));
  } catch {
    throw new Error('暗号化保管庫のデータが破損しています。');
  }
  assertOperation(revision, wipe, raw, st);
  memoryEntries.clear();
  let count = 0;
  if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
    for (const [k, v] of Object.entries(decoded)) {
      if (typeof k !== 'string' || !k) continue;
      if (typeof v === 'string' && v.trim()) {
        memoryEntries.set(k, { key: v.trim(), origin: '' });
        count++;
      } else if (v && typeof v === 'object' && typeof (v as any).key === 'string' && (v as any).key.trim()) {
        const orig = typeof (v as any).origin === 'string' ? (normalizeOrigin((v as any).origin) || (v as any).origin.trim()) : '';
        memoryEntries.set(k, { key: (v as any).key.trim(), origin: orig });
        count++;
      }
    }
  }
  vaultUnlocked = true;
  vaultDirty = false;
  return count;
}

/**
 * Reset internal vault unlocked state on app bootstrap when an encrypted vault exists.
 */
export function initVaultState(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null): void {
  syncWipe();
  if (hasEncryptedVault(storage) && memoryEntries.size === 0) {
    vaultUnlocked = false;
  }
}

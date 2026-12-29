/**
 * User Persona & Cast-Actor Roleplay Management (Phase 3.1a).
 *
 * Stored globally in localStorage (`byobu:personas:v1`, cleared by `deleteAll`).
 * Also supports an experimental "participate as a registered cast actor" mode
 * (`roleplayActorId`) where the user speaks as one of the work's characters and
 * the prompt pipeline instructs the LLM not to speak or act on that actor's behalf.
 */

import { keeper, readRawSetting } from './browserLocalStorage.ts';

export const PERSONA_STORAGE_KEY = 'byobu:personas:v1';

export type PersonaProfile = {
  id: string;
  name: string;
  description: string;
  note: string;
};

export type PersonaState = {
  activePersonaId: string;
  personas: PersonaProfile[];
};

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function defaultPersonaState(): PersonaState {
  return {
    activePersonaId: 'default-user',
    personas: [
      {
        id: 'default-user',
        name: 'You',
        description: '',
        note: '',
      },
    ],
  };
}

function sanitizePersona(raw: any): PersonaProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
  if (!id) return null;
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'You',
    description: typeof raw.description === 'string' ? raw.description : '',
    note: typeof raw.note === 'string' ? raw.note : '',
  };
}

export function loadPersonaState(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): PersonaState {
  try { return parsePersonas(getStorage(storage)?.getItem(PERSONA_STORAGE_KEY) ?? null); } catch { return parsePersonas(null); }
}
/** The personas as they are stored. */
export function parsePersonas(raw: string | null): PersonaState {
  try {
    if (!raw) return defaultPersonaState();
    const parsed = JSON.parse(raw);
    const personas = Array.isArray(parsed?.personas)
      ? parsed.personas.map(sanitizePersona).filter((p: PersonaProfile | null): p is PersonaProfile => !!p)
      : [];
    if (!personas.length) return defaultPersonaState();
    const activePersonaId =
      typeof parsed?.activePersonaId === 'string' && personas.some((p: PersonaProfile) => p.id === parsed.activePersonaId)
        ? parsed.activePersonaId
        : personas[0].id;
    return { activePersonaId, personas };
  } catch {
    return defaultPersonaState();
  }
}

/** False if the browser would not store it. */
export function savePersonaState(
  state: PersonaState,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
  basis?: string | null,
): boolean {
  const personas = state.personas.map(sanitizePersona).filter((p): p is PersonaProfile => !!p);
  const clean: PersonaState = personas.length
    ? { activePersonaId: personas.some((p) => p.id === state.activePersonaId) ? state.activePersonaId : personas[0].id, personas }
    : defaultPersonaState();
  if (storage === undefined) return kept.put(clean, JSON.stringify(clean), basis);
  if (!storage) return false;
  try { storage.setItem(PERSONA_STORAGE_KEY, JSON.stringify(clean)); return true; } catch { return false; }
}

const kept = keeper<PersonaState>(PERSONA_STORAGE_KEY);
/** In use in this tab while nothing can be read. */
export const holdPersonas = (value: PersonaState): void => kept.hold(value);
/** The stored ones; or those in use here, if they could not be stored and no other tab has stored any since. */
export const currentPersonaState = (): PersonaState => kept.held() ?? loadPersonaState();

// One read for the entire comparison: unknown can never turn into a default/held authorization.
export function scenePersonaState(): PersonaState | null {
  const raw = readRawSetting(PERSONA_STORAGE_KEY);
  return raw === undefined ? null : kept.at(raw) ?? parsePersonas(raw);
}

export function clearPersonaState(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  if (storage === undefined) kept.forget();
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.removeItem(PERSONA_STORAGE_KEY);
  } catch {
    // ignore storage errors on wipe
  }
}

export type ResolvedUserIdentity = {
  userName: string;
  description: string;
  note: string;
  isCastRoleplay: boolean;
  roleplayActorId?: string;
};

/**
 * Resolve the effective user identity for a chat turn.
 * If `roleplayActorId` matches an actor in `script.cast`, the user participates
 * as that actor; otherwise the active global persona is used.
 */
export function resolveUserIdentity(
  personaState: PersonaState,
  script: any,
  roleplayActorId?: string | null,
): ResolvedUserIdentity {
  if (roleplayActorId && roleplayActorId !== 'narrator' && script?.cast && typeof script.cast === 'object') {
    const actor = script.cast[roleplayActorId];
    if (actor && typeof actor === 'object') {
      const name = typeof actor.name === 'string' && actor.name.trim() ? actor.name.trim() : roleplayActorId;
      // Do NOT bleed an unrelated global user persona's description/note into a registered cast actor
      return {
        userName: name,
        description: '',
        note: '',
        isCastRoleplay: true,
        roleplayActorId,
      };
    }
  }
  const persona =
    personaState.personas.find((p) => p.id === personaState.activePersonaId) ?? personaState.personas[0];
  return {
    userName: persona?.name?.trim() || 'You',
    description: persona?.description?.trim() || '',
    note: persona?.note?.trim() || '',
    isCastRoleplay: false,
  };
}

/**
 * Build the system instruction block describing the user persona or cast roleplay.
 */
export function buildPersonaPromptBlock(identity: ResolvedUserIdentity): string {
  const lines: string[] = [];
  if (identity.isCastRoleplay) {
    lines.push(
      `【ユーザー参加設定（登場人物ロールプレイ）】`,
      `ユーザーは登場人物「${identity.userName}」として会話に参加しています。`,
      `LLMは「${identity.userName}」の台詞・内面・行動を代わりに描写せず、他の登場人物と地の文のみを出力してください。`,
    );
  } else if (identity.userName && identity.userName !== 'You') {
    lines.push(`【ユーザー情報】`, `名前: ${identity.userName}`);
  }
  if (identity.description) {
    if (!lines.length) lines.push('【ユーザー情報】');
    lines.push(identity.description);
  }
  if (identity.note) {
    lines.push(`補足: ${identity.note}`);
  }
  return lines.join('\n').trim();
}

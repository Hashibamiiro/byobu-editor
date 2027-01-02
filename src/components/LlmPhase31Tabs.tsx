import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { settingsImportText, workFileGuard } from '../core/settingsImportText';
import { mergeEdits, settingsWipeGeneration, wipedSince } from '../core/browserLocalStorage';
import { forgetUnsaved, hasUnsaved, isSaving, loreOwner, memoryOwner, onUnsavedChange, regexOwner, registerPromptEditor, savePromptEdits, withUnsaved } from '../core/promptEdits';
import { useViewerStore } from '../store/useViewerStore';
import type { PersonaProfile } from '../core/persona';
import {
  exportLorebookJson,
  extractWorkLorebook,
  parseImportedLorebookJson,
  parseKeywordList,
  type LorebookEntry,
  type LorebookPosition,
} from '../core/lorebook';
import {
  applyRegexRules,
  detectUnsafeReplacement,
  exportRegexRulesJson,
  extractWorkRegexRules,
  risuRegexLeftOut,
  parseImportedRegexJson,
  validateRegexPattern,
  type RegexRule,
  type RegexScope,
} from '../core/regexEngine';
import { findMemories, type FoundMemory,
  normalizeSessionMemory,
  type MemoryChunk,
} from '../core/longTermMemory';
import { t, useLanguage } from '../i18n/runtime';
import { LoreTransferPanel } from './LoreTransferPanel';

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Has what is still being typed saved before a message is sent. */
function useBeforeAsking(flush: () => void): void {
  const latest = useRef(flush);
  latest.current = flush;
  useLayoutEffect(() => registerPromptEditor(() => latest.current()), []);
}

/** Whether something of this list could not be saved; once it is, what was said about it goes, too. */
function useUnsaved(owner: string, saved: () => void): boolean {
  const left = useSyncExternalStore(onUnsavedChange, () => hasUnsaved(owner));
  const before = useRef(left);
  useEffect(() => {
    if (before.current && !left) saved();
    before.current = left;
  }, [left]);
  return left;
}
const UnsavedNote: React.FC<{ error: string; left: boolean; owner: string; discard: () => void }> = ({ error, left, owner, discard }) => {
  // While it is being saved it can neither be saved again nor taken back.
  const saving = useSyncExternalStore(onUnsavedChange, () => isSaving(owner));
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [left, owner]);
  const said = error || (left && failed ? '保存し直せませんでした。' : '');
  if (!error && !left) return null;
  return (
    <div className="llm-settings-error" data-prompt-unsaved={left || undefined}>
      {said ? <div>{said}</div> : null}
      {left ? (<>
        <div>保存できていない変更があります。次に編集または送信するときに、保存し直します。</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          <button type="button" className="llm-settings-btn" data-prompt-retry disabled={saving} onClick={() => { setFailed(false); void savePromptEdits([owner]).then((kept) => setFailed(!kept)); }}>今すぐ保存し直す</button>
          <button type="button" className="llm-settings-btn" data-prompt-discard disabled={saving} onClick={() => { if (isSaving(owner)) return; forgetUnsaved(owner); discard(); }}>変更を取り消す</button>
        </div>
      </>) : null}
    </div>
  );
};

/** Those not in the list yet, at its end. */
const addNew = <T extends { id: string }>(list: T[], items: ReadonlyArray<T>): T[] => {
  const more = items.filter((item) => !list.some((x) => x.id === item.id));
  return more.length ? [...list, ...more] : list;
};

/** Items that came or went elsewhere (an import from the script, say) while the list is open; typing is left alone. */
function useOutsideItems<T extends { id: string }>(items: T[], key: string, setDrafts: React.Dispatch<React.SetStateAction<T[]>>): void {
  const before = useRef({ key: '', ids: [] as string[] });
  useEffect(() => {
    const was = before.current, ids = items.map((x) => x.id);
    before.current = { key, ids };
    // Another list: the panel itself reads it.
    if (was.key !== key) return;
    const added = items.filter((x) => !was.ids.includes(x.id)), gone = was.ids.filter((id) => !ids.includes(id));
    if (added.length || gone.length) setDrafts((list) => addNew(gone.length ? list.filter((x) => !gone.includes(x.id)) : list, added));
  }, [items, key]);
}

/** What another tab had stored has been taken in: an open list goes on from there, with what was typed meanwhile, or its next edit would bring the old back. */
function useMergedItems<T>(field: 'globalLorebook' | 'globalRegex', take: (rebase: (items: T) => T) => void): void {
  const latest = useRef(take);
  latest.current = take;
  // Not by an effect on the value: of two at once the first would be missed.
  useEffect(() => useViewerStore.subscribe((s, before) => {
    const m = s.settingsMerged;
    if (m && m !== before.settingsMerged && m.field === field) latest.current((items) => mergeEdits(m.from as T, items, m.to as T));
  }), [field]);
}

export const PersonaTabPanel: React.FC = () => {
  const personaState = useViewerStore((s) => s.personaState);
  const updatePersonaState = useViewerStore((s) => s.updatePersonaState);
  const roleplayActorId = useViewerStore((s) => s.roleplayActorId);
  const setRoleplayActorId = useViewerStore((s) => s.setRoleplayActorId);
  const activeCartridge = useViewerStore((s) => s.activeCartridge);

  const activePersona: PersonaProfile =
    personaState.personas.find((p) => p.id === personaState.activePersonaId) ?? personaState.personas[0];

  const castActors = useMemo(() => {
    const cast = activeCartridge?.card.data.extensions?.byobu?.cast;
    if (!cast || typeof cast !== 'object') return [];
    return Object.entries<any>(cast)
      .filter(([id, a]) => id !== 'narrator' && a && typeof a === 'object')
      .map(([id, a]) => ({
        id,
        name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : id,
      }));
  }, [activeCartridge]);

  function patchActive(patch: Partial<PersonaProfile>) {
    updatePersonaState({
      ...personaState,
      personas: personaState.personas.map((p) => (p.id === activePersona.id ? { ...p, ...patch } : p)),
    });
  }

  function handleAdd() {
    const created: PersonaProfile = {
      id: uid('persona'),
      name: `ペルソナ ${personaState.personas.length + 1}`,
      description: '',
      note: '',
    };
    updatePersonaState({
      activePersonaId: created.id,
      personas: [...personaState.personas, created],
    });
  }

  function handleDelete() {
    if (personaState.personas.length <= 1) return;
    if (!window.confirm(`ペルソナ「${activePersona.name}」を削除しますか？`)) return;
    const remaining = personaState.personas.filter((p) => p.id !== activePersona.id);
    updatePersonaState({
      activePersonaId: remaining[0].id,
      personas: remaining,
    });
  }

  return (
    <div role="tabpanel" id="llm-panel-persona" aria-labelledby="llm-tab-persona" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>ユーザーペルソナ</span>
          <div className="llm-settings-row">
            <button type="button" className="llm-settings-btn" data-persona-add onClick={handleAdd}>
              ＋ 追加
            </button>
            <button
              type="button"
              className="llm-settings-btn llm-settings-btn--danger"
              data-persona-delete
              disabled={personaState.personas.length <= 1}
              onClick={handleDelete}
            >
              削除
            </button>
          </div>
        </div>
        <p className="llm-settings-help">
          チャットで使うあなたの名前やプロフィールを設定します。プロンプト内の <code>{'{{user}}'}</code> や <code>{'{{persona}}'}</code> に自動展開されます。
        </p>

        <label className="llm-settings-field">
          <span>使用するペルソナ</span>
          <select
            className="llm-settings-select"
            data-persona-select
            value={activePersona.id}
            onChange={(e) => updatePersonaState({ ...personaState, activePersonaId: e.target.value })}
          >
            {personaState.personas.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>

        <label className="llm-settings-field">
          <span>表示名（{'{{user}}'}）</span>
          <input
            type="text"
            className="llm-settings-input"
            data-persona-name
            value={activePersona.name}
            onChange={(e) => patchActive({ name: e.target.value })}
          />
        </label>

        <label className="llm-settings-field">
          <span>プロフィール・人物設定（{'{{persona}}'}）</span>
          <textarea
            className="llm-settings-textarea"
            data-persona-description
            placeholder="例：時計塔を訪れた旅人。落ち着いた口調で話す。"
            value={activePersona.description}
            onChange={(e) => patchActive({ description: e.target.value })}
          />
        </label>

        <label className="llm-settings-field">
          <span>補足メモ（任意）</span>
          <input
            type="text"
            className="llm-settings-input"
            placeholder="例：一人称は「私」、登場人物からは旅人さんと呼ばれる"
            value={activePersona.note}
            onChange={(e) => patchActive({ note: e.target.value })}
          />
        </label>
      </div>

      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>登場人物のひとりとして参加（実験的機能）</span>
        </div>
        <p className="llm-settings-help">
          現在の作品に登録されている登場人物を選んでチャットに参加できます。選択中は、システムプロンプトへ「その人物はユーザー操作のため LLM が代わりに喋らないこと」を自動追記します。
        </p>
        {castActors.length > 0 ? (
          <label className="llm-settings-field">
            <span>担当する登場人物</span>
            <select
              className="llm-settings-select"
              data-persona-roleplay-actor
              value={roleplayActorId ?? ''}
              onChange={(e) => setRoleplayActorId(e.target.value || null)}
            >
              <option value="">OFF（通常のペルソナとして参加）</option>
              {castActors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}（{a.id}）
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="llm-settings-help">作品を開いて人物が登録されている場合に選択できます。</p>
        )}
      </div>
    </div>
  );
};

type LoreDraftItem = LorebookEntry & {
  keysText: string;
  secondaryKeysText: string;
};

function toLoreDrafts(list: ReadonlyArray<LorebookEntry>): LoreDraftItem[] {
  return list.map((e) => ({
    ...e,
    keysText: e.keys.join(', '),
    secondaryKeysText: e.secondaryKeys.join(', '),
  }));
}

function fromLoreDraft(item: LoreDraftItem): LorebookEntry {
  const { keysText, secondaryKeysText, ...rest } = item;
  return {
    ...rest,
    keys: parseKeywordList(keysText),
    secondaryKeys: parseKeywordList(secondaryKeysText),
  };
}

function fromLoreDrafts(list: ReadonlyArray<LoreDraftItem>): LorebookEntry[] {
  return list.map(fromLoreDraft);
}

export const LorebookTabPanel: React.FC = () => {
  useLanguage();
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const globalLorebook = useViewerStore((s) => s.globalLorebook);
  const storeLorebook = useViewerStore((s) => s.updateGlobalLorebook), from = useRef(settingsWipeGeneration());
  // Typed before everything was deleted in another tab, and handed over while the window closes.
  const updateGlobalLorebook = (entries: LorebookEntry[]) => { if (!wipedSince(from.current)) storeLorebook(entries); };
  const saveWorkLorebook = useViewerStore((s) => s.saveWorkLorebook);

  const workId = activeCartridge?.id ?? '';
  const [scope, setScope] = useState<'global' | 'work'>(workId ? 'work' : 'global');
  const [saveError, setSaveError] = useState('');
  const unsaved = useUnsaved(loreOwner(scope === 'work' ? workId : ''), () => setSaveError(''));
  const [statusMsg, setStatusMsg] = useState('');
  const importRef = useRef<HTMLInputElement>(null);

  // Local synchronous drafts prevent IME doubling, Backspace snap-back, Ctrl+Z loss, and cursor jumps
  const [drafts, setDrafts] = useState<LoreDraftItem[]>(() => {
    const initial = workId ? withUnsaved(loreOwner(workId), extractWorkLorebook(activeCartridge!.card)) : globalLorebook;
    return toLoreDrafts(initial);
  });

  type LoreStorePatch = Partial<Omit<LorebookEntry, 'id'>>;
  const pendingWorkTimersRef = useRef<Map<string, { timer: ReturnType<typeof setTimeout>; patch: LoreStorePatch; workId: string }>>(new Map());
  const pendingGlobalTimerRef = useRef<{ timer: ReturnType<typeof setTimeout>; items: LoreDraftItem[] } | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const workIdRef = useRef(workId);
  workIdRef.current = workId;

  const flushPendingIfAny = () => {
    for (const [id, pending] of pendingWorkTimersRef.current.entries()) {
      clearTimeout(pending.timer);
      pendingWorkTimersRef.current.delete(id);
      void saveWorkLorebook({ patchItem: { id, patch: pending.patch } }, pending.workId).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'ロアブックの保存に失敗しました。');
      });
    }
    if (pendingGlobalTimerRef.current) {
      const pending = pendingGlobalTimerRef.current;
      clearTimeout(pending.timer);
      pendingGlobalTimerRef.current = null;
      updateGlobalLorebook(fromLoreDrafts(pending.items));
    }
  };

  const dropPending = () => {
    for (const { timer } of pendingWorkTimersRef.current.values()) clearTimeout(timer);
    pendingWorkTimersRef.current.clear();
  };

  const outside = useMemo(
    () => toLoreDrafts(scope === 'work' && activeCartridge ? extractWorkLorebook(activeCartridge.card) : globalLorebook),
    [scope, activeCartridge, globalLorebook],
  );
  // Flush pending edits before switching scope or cartridge so no edit is ever lost
  useEffect(() => {
    flushPendingIfAny();
    const cart = useViewerStore.getState().activeCartridge;
    const source = scope === 'work' && cart ? withUnsaved(loreOwner(cart.id), extractWorkLorebook(cart.card)) : useViewerStore.getState().globalLorebook;
    setDrafts(toLoreDrafts(source));
    setSaveError('');
    setStatusMsg('');
  }, [scope, workId]);

  // Flush any pending save on unmount, and before the AI is asked
  useEffect(() => {
    return () => {
      flushPendingIfAny();
    };
  }, []);
  useBeforeAsking(flushPendingIfAny);
  useOutsideItems(outside, `${scope}:${workId}`, setDrafts);
  useMergedItems<LorebookEntry[]>('globalLorebook', (rebase) => {
    const waits = pendingGlobalTimerRef.current;
    if (waits) waits.items = toLoreDrafts(rebase(fromLoreDrafts(waits.items)));
    // The text of a field stays as it was typed, unless the entry has changed.
    if (scopeRef.current === 'global') setDrafts((list) => toLoreDrafts(rebase(fromLoreDrafts(list))).map((d) => { const own = list.find((x) => x.id === d.id); return own && JSON.stringify(fromLoreDraft(own)) === JSON.stringify(fromLoreDraft(d)) ? own : d; }));
  });

  const workCount = useMemo(
    () => (scope === 'work' ? drafts.length : activeCartridge ? extractWorkLorebook(activeCartridge.card).length : 0),
    [scope, drafts.length, activeCartridge],
  );
  const globalCount = scope === 'global' ? drafts.length : globalLorebook.length;
  const existingLoreEntries = useMemo(() => fromLoreDrafts(drafts), [drafts]);

  function scheduleGlobalPersist(nextDrafts: LoreDraftItem[], immediate = false) {
    setSaveError('');
    if (pendingGlobalTimerRef.current) {
      clearTimeout(pendingGlobalTimerRef.current.timer);
      pendingGlobalTimerRef.current = null;
    }
    if (immediate) {
      updateGlobalLorebook(fromLoreDrafts(nextDrafts));
    } else {
      const waits = { timer: setTimeout(() => {
        pendingGlobalTimerRef.current = null;
        updateGlobalLorebook(fromLoreDrafts(waits.items));
      }, 300), items: nextDrafts };
      pendingGlobalTimerRef.current = waits;
    }
  }

  function scheduleWorkPatch(id: string, patch: LoreStorePatch, immediate = false) {
    setSaveError('');
    const snapWorkId = workIdRef.current;
    if (!snapWorkId) return;
    const prev = pendingWorkTimersRef.current.get(id);
    const mergedPatch: LoreStorePatch = prev ? { ...prev.patch, ...patch } : { ...patch };
    if (prev) {
      clearTimeout(prev.timer);
      pendingWorkTimersRef.current.delete(id);
    }
    if (immediate) {
      void saveWorkLorebook({ patchItem: { id, patch: mergedPatch } }, snapWorkId).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'ロアブックの保存に失敗しました。');
      });
    } else {
      const timer = setTimeout(() => {
        pendingWorkTimersRef.current.delete(id);
        void saveWorkLorebook({ patchItem: { id, patch: mergedPatch } }, snapWorkId).catch((e) => {
          setSaveError(e instanceof Error ? e.message : 'ロアブックの保存に失敗しました。');
        });
      }, 300);
      pendingWorkTimersRef.current.set(id, { timer, patch: mergedPatch, workId: snapWorkId });
    }
  }

  function handleAdd() {
    const created: LoreDraftItem = {
      id: uid('lore'),
      name: `ロア ${drafts.length + 1}`,
      keys: [],
      secondaryKeys: [],
      keysText: '',
      secondaryKeysText: '',
      content: '',
      enabled: true,
      constant: false,
      caseSensitive: false,
      position: 'before_history',
      depth: 2,
      order: (drafts.length + 1) * 10,
    };
    const next = [...drafts, created];
    setDrafts(next);
    if (scopeRef.current === 'work' && workIdRef.current) {
      void saveWorkLorebook({ createItem: fromLoreDraft(created) }, workIdRef.current).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'ロアブックの追加に失敗しました。');
      });
    } else {
      scheduleGlobalPersist(next, true);
    }
  }

  function patchEntry(id: string, patch: Partial<LoreDraftItem>) {
    const next = drafts.map((e) => (e.id === id ? { ...e, ...patch } : e));
    setDrafts(next);
    if (scopeRef.current === 'work' && workIdRef.current) {
      const storePatch: LoreStorePatch = {};
      if (patch.name !== undefined) storePatch.name = patch.name;
      if (patch.keysText !== undefined) storePatch.keys = parseKeywordList(patch.keysText);
      if (patch.secondaryKeysText !== undefined) storePatch.secondaryKeys = parseKeywordList(patch.secondaryKeysText);
      if (patch.content !== undefined) storePatch.content = patch.content;
      if (patch.enabled !== undefined) storePatch.enabled = patch.enabled;
      if (patch.constant !== undefined) storePatch.constant = patch.constant;
      if (patch.caseSensitive !== undefined) storePatch.caseSensitive = patch.caseSensitive;
      if (patch.position !== undefined) storePatch.position = patch.position;
      if (patch.depth !== undefined) storePatch.depth = patch.depth;
      if (patch.order !== undefined) storePatch.order = patch.order;
      scheduleWorkPatch(id, storePatch, false);
    } else {
      scheduleGlobalPersist(next, false);
    }
  }

  function removeEntry(id: string) {
    const prev = pendingWorkTimersRef.current.get(id);
    if (prev) {
      clearTimeout(prev.timer);
      pendingWorkTimersRef.current.delete(id);
    }
    const next = drafts.filter((e) => e.id !== id);
    setDrafts(next);
    if (scopeRef.current === 'work' && workIdRef.current) {
      void saveWorkLorebook({ deleteItemId: id }, workIdRef.current).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'ロアブックの削除に失敗しました。');
      });
    } else {
      scheduleGlobalPersist(next, true);
    }
  }

  function handleExportJson() {
    const json = exportLorebookJson(fromLoreDrafts(drafts));
    const date = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`byobu-lorebook-${scope}-${date}.json`, json);
    setStatusMsg(`ロアブック ${drafts.length} 件をJSON書き出ししました。`);
  }

  async function handleImportJson(file: File | null) {
    if (!file) return;
    const startScope = scopeRef.current;
    const startWorkId = workIdRef.current;
    setSaveError('');
    setStatusMsg('');
    try {
      const guard = startScope === 'work' && startWorkId ? workFileGuard(startWorkId, undefined, activeCartridge ?? undefined) : undefined;
      const text = guard ? await file.text() : await settingsImportText(file);
      guard?.();
      const imported = parseImportedLorebookJson(text);
      if (!imported.length) {
        if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
          setSaveError('取り込めるロアブック項目が見つかりませんでした。');
        }
        return;
      }
      if (startScope === 'work' && startWorkId) {
        await saveWorkLorebook({ appendItems: imported }, startWorkId, guard);
      } else {
        // Flush any pending global debounced edit before appending imported items so neither is lost
        if (pendingGlobalTimerRef.current) {
          const pending = pendingGlobalTimerRef.current;
          clearTimeout(pending.timer);
          pendingGlobalTimerRef.current = null;
          updateGlobalLorebook(fromLoreDrafts(pending.items));
        }
        const curGlobal = useViewerStore.getState().globalLorebook;
        updateGlobalLorebook([...curGlobal, ...imported]);
      }
      if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
        setDrafts((prev) => addNew(prev, toLoreDrafts(imported)));
        setStatusMsg(`ロアブック ${imported.length} 件を取り込みました。`);
      }
    } catch (e) {
      if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
        setSaveError(e instanceof Error ? e.message : 'JSONの読み込みに失敗しました。');
      }
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  }

  async function handleTransferAppend(items: LorebookEntry[]) {
    if (!items.length) return;
    const startScope = scopeRef.current;
    const startWorkId = workIdRef.current;
    flushPendingIfAny();
    if (startScope === 'work' && startWorkId) {
      await saveWorkLorebook({ appendItems: items }, startWorkId);
    } else {
      const curGlobal = useViewerStore.getState().globalLorebook;
      // Names of their own: another tab may be adding a `lore_1` from another work.
      items = items.map((item) => ({ ...item, id: uid('lore') }));
      updateGlobalLorebook([...curGlobal, ...items]);
    }
    if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
      setDrafts((prev) => addNew(prev, toLoreDrafts(items)));
    }
  }

  return (
    <div role="tabpanel" id="llm-panel-lorebook" aria-labelledby="llm-tab-lorebook" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>ロアブック（キーワード連動設定）</span>
          <div className="llm-settings-row">
            <button
              type="button"
              className="llm-settings-btn"
              aria-pressed={scope === 'work'}
              disabled={!activeCartridge}
              data-lore-scope="work"
              onClick={() => setScope('work')}
            >
              この作品専用（{workCount}）
            </button>
            <button
              type="button"
              className="llm-settings-btn"
              aria-pressed={scope === 'global'}
              data-lore-scope="global"
              onClick={() => setScope('global')}
            >
              共通（{globalCount}）
            </button>
            <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-lore-add onClick={handleAdd}>
              ＋ 項目を追加
            </button>
          </div>
        </div>
        <div className="llm-settings-row">
          <button type="button" className="llm-settings-btn" data-lore-import onClick={() => importRef.current?.click()}>
            JSONインポート
          </button>
          <button type="button" className="llm-settings-btn" data-lore-export disabled={drafts.length === 0} onClick={handleExportJson}>
            JSONエクスポート
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => void handleImportJson(e.target.files?.[0] ?? null)}
          />
        </div>
        <p className="llm-settings-help">
          直近の会話にキーワードが出現したとき（または常時発動 ON のとき）自動でプロンプトへ差し込みます。RisuAI の <code>character_book</code> JSON も取り込めます。
        </p>
        <p className="llm-settings-help">
          {t(
            'SillyTavern の V2/V3 カード（data.character_book.entries）、V1、単体の World Info（キー付き entries）の JSON も取り込めます。',
          )}
        </p>
        <UnsavedNote owner={loreOwner(scope === 'work' ? workId : '')} discard={() => { dropPending(); setDrafts(toLoreDrafts(extractWorkLorebook(useViewerStore.getState().activeCartridge?.card))); setSaveError(''); }} error={saveError} left={unsaved} />
        {statusMsg ? <div className="llm-settings-status">{statusMsg}</div> : null}

        {drafts.length === 0 ? (
          <p className="llm-settings-help">まだロアブック項目がありません。「＋ 項目を追加」で作成できます。</p>
        ) : (
          drafts.map((entry) => (
            <div key={entry.id} className="llm-slot-card" data-lore-entry>
              <div className="llm-slot-head">
                <input
                  type="checkbox"
                  aria-label={`${entry.name || 'ロア項目'}を有効化`}
                  checked={entry.enabled}
                  onChange={(e) => patchEntry(entry.id, { enabled: e.target.checked })}
                />
                <input
                  type="text"
                  className="llm-settings-input llm-slot-label-input"
                  value={entry.name}
                  placeholder="項目名"
                  onChange={(e) => patchEntry(entry.id, { name: e.target.value })}
                />
                <button
                  type="button"
                  className="llm-settings-btn llm-settings-btn--danger"
                  onClick={() => removeEntry(entry.id)}
                >
                  削除
                </button>
              </div>

              <div className="llm-settings-grid">
                <label className="llm-settings-field">
                  <span>発動キーワード（カンマ区切り・OR）</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    placeholder="時計塔, 六時の鐘"
                    value={entry.keysText}
                    onChange={(e) => patchEntry(entry.id, { keysText: e.target.value })}
                  />
                </label>
                <label className="llm-settings-field">
                  <span>補助キーワード（任意・AND）</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    placeholder="秘密, 鍵"
                    value={entry.secondaryKeysText}
                    onChange={(e) => patchEntry(entry.id, { secondaryKeysText: e.target.value })}
                  />
                </label>
              </div>

              <div className="llm-slot-controls">
                <select
                  className="llm-settings-select"
                  value={entry.position}
                  onChange={(e) => patchEntry(entry.id, { position: e.target.value as LorebookPosition })}
                >
                  <option value="before_char">システム前</option>
                  <option value="after_char">システム直後</option>
                  <option value="before_history">履歴直前</option>
                  <option value="at_depth">深度指定</option>
                </select>
                {entry.position === 'at_depth' ? (
                  <input
                    type="number"
                    className="llm-settings-input"
                    style={{ width: 84 }}
                    min={0}
                    max={20}
                    title="末尾からの深度"
                    value={entry.depth}
                    onChange={(e) => patchEntry(entry.id, { depth: Math.max(0, Math.min(20, Number(e.target.value) || 0)) })}
                  />
                ) : null}
                <input
                  type="number"
                  className="llm-settings-input"
                  style={{ width: 84 }}
                  title="優先順（小さいほど先）"
                  value={entry.order}
                  onChange={(e) => patchEntry(entry.id, { order: Number(e.target.value) || 0 })}
                />
                <label className="llm-settings-check" style={{ minHeight: 36 }}>
                  <input
                    type="checkbox"
                    checked={entry.constant}
                    onChange={(e) => patchEntry(entry.id, { constant: e.target.checked })}
                  />
                  <span>常時</span>
                </label>
                <label className="llm-settings-check" style={{ minHeight: 36 }}>
                  <input
                    type="checkbox"
                    checked={entry.caseSensitive}
                    onChange={(e) => patchEntry(entry.id, { caseSensitive: e.target.checked })}
                  />
                  <span>大小区別</span>
                </label>
              </div>

              <textarea
                className="llm-settings-textarea"
                placeholder="差し込む設定テキスト（{{char}} / {{user}} マクロ使用可）"
                value={entry.content}
                onChange={(e) => patchEntry(entry.id, { content: e.target.value })}
              />
            </div>
          ))
        )}
      </div>

      <LoreTransferPanel
        existing={existingLoreEntries}
        currentWorkId={workId}
        scope={scope}
        onAppend={handleTransferAppend}
      />
    </div>
  );
};

const SCOPE_LABELS: Array<{ key: RegexScope; label: string }> = [
  { key: 'display', label: '表示' },
  { key: 'tts', label: '読上(TTS)' },
  { key: 'input', label: '送信前' },
  { key: 'import', label: '本編取込' },
];

export const RegexTabPanel: React.FC = () => {
  const activeCartridge = useViewerStore((s) => s.activeCartridge);
  const globalRegex = useViewerStore((s) => s.globalRegex);
  const storeRegex = useViewerStore((s) => s.updateGlobalRegex), from = useRef(settingsWipeGeneration());
  const updateGlobalRegex = (rules: RegexRule[]) => { if (!wipedSince(from.current)) storeRegex(rules); };
  const saveWorkRegex = useViewerStore((s) => s.saveWorkRegex);

  const workId = activeCartridge?.id ?? '';
  const [scope, setScope] = useState<'global' | 'work'>(workId ? 'work' : 'global');
  const [saveError, setSaveError] = useState('');
  const unsaved = useUnsaved(regexOwner(scope === 'work' ? workId : ''), () => setSaveError(''));
  const [statusMsg, setStatusMsg] = useState('');
  const [testInput, setTestInput] = useState('<think>思考</think>ロッビア「……おはよう！」');
  const [testScope, setTestScope] = useState<RegexScope>('display');
  const importRef = useRef<HTMLInputElement>(null);

  const [drafts, setDrafts] = useState<RegexRule[]>(() =>
    workId ? withUnsaved(regexOwner(workId), extractWorkRegexRules(activeCartridge!.card)) : globalRegex,
  );

  type RegexStorePatch = Partial<Omit<RegexRule, 'id'>>;
  const pendingWorkTimersRef = useRef<Map<string, { timer: ReturnType<typeof setTimeout>; patch: RegexStorePatch; workId: string }>>(new Map());
  const pendingGlobalTimerRef = useRef<{ timer: ReturnType<typeof setTimeout>; items: RegexRule[] } | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const workIdRef = useRef(workId);
  workIdRef.current = workId;

  const flushPendingIfAny = () => {
    for (const [id, pending] of pendingWorkTimersRef.current.entries()) {
      clearTimeout(pending.timer);
      pendingWorkTimersRef.current.delete(id);
      void saveWorkRegex({ patchItem: { id, patch: pending.patch } }, pending.workId).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'Regexルールの保存に失敗しました。');
      });
    }
    if (pendingGlobalTimerRef.current) {
      const pending = pendingGlobalTimerRef.current;
      clearTimeout(pending.timer);
      pendingGlobalTimerRef.current = null;
      updateGlobalRegex(pending.items);
    }
  };

  const dropPending = () => {
    for (const { timer } of pendingWorkTimersRef.current.values()) clearTimeout(timer);
    pendingWorkTimersRef.current.clear();
  };

  const outside = useMemo(
    () => (scope === 'work' && activeCartridge ? extractWorkRegexRules(activeCartridge.card) : globalRegex),
    [scope, activeCartridge, globalRegex],
  );
  useEffect(() => {
    flushPendingIfAny();
    const cart = useViewerStore.getState().activeCartridge;
    const source = scope === 'work' && cart ? withUnsaved(regexOwner(cart.id), extractWorkRegexRules(cart.card)) : useViewerStore.getState().globalRegex;
    setDrafts(source);
    setSaveError('');
    setStatusMsg('');
  }, [scope, workId]);

  useEffect(() => {
    return () => {
      flushPendingIfAny();
    };
  }, []);
  useBeforeAsking(flushPendingIfAny);
  useOutsideItems(outside, `${scope}:${workId}`, setDrafts);
  useMergedItems<RegexRule[]>('globalRegex', (rebase) => {
    const waits = pendingGlobalTimerRef.current;
    if (waits) waits.items = rebase(waits.items);
    if (scopeRef.current === 'global') setDrafts(rebase);
  });

  const otherRules = useMemo(() => {
    if (scope === 'work') return globalRegex;
    return activeCartridge ? extractWorkRegexRules(activeCartridge.card) : [];
  }, [scope, globalRegex, activeCartridge]);

  // Match runtime evaluation order: global rules first, then work-local rules
  const allActiveRules = useMemo(
    () => (scope === 'work' ? [...otherRules, ...drafts] : [...drafts, ...otherRules]),
    [scope, drafts, otherRules],
  );
  const workCount = scope === 'work' ? drafts.length : activeCartridge ? extractWorkRegexRules(activeCartridge.card).length : 0;
  const globalCount = scope === 'global' ? drafts.length : globalRegex.length;
  const lang = useLanguage();
  const leftOut = useMemo(() => (scope === 'work' && activeCartridge ? risuRegexLeftOut(activeCartridge.card) : { over: 0, cut: 0 }), [scope, activeCartridge]);

  function scheduleGlobalPersist(nextDrafts: RegexRule[], immediate = false) {
    setSaveError('');
    if (pendingGlobalTimerRef.current) {
      clearTimeout(pendingGlobalTimerRef.current.timer);
      pendingGlobalTimerRef.current = null;
    }
    if (immediate) {
      updateGlobalRegex(nextDrafts);
    } else {
      const waits = { timer: setTimeout(() => {
        pendingGlobalTimerRef.current = null;
        updateGlobalRegex(waits.items);
      }, 300), items: nextDrafts };
      pendingGlobalTimerRef.current = waits;
    }
  }

  function scheduleWorkPatch(id: string, patch: RegexStorePatch, immediate = false) {
    setSaveError('');
    const snapWorkId = workIdRef.current;
    if (!snapWorkId) return;
    const prev = pendingWorkTimersRef.current.get(id);
    const mergedPatch: RegexStorePatch = prev ? { ...prev.patch, ...patch } : { ...patch };
    if (prev) {
      clearTimeout(prev.timer);
      pendingWorkTimersRef.current.delete(id);
    }
    if (immediate) {
      void saveWorkRegex({ patchItem: { id, patch: mergedPatch } }, snapWorkId).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'Regexルールの保存に失敗しました。');
      });
    } else {
      const timer = setTimeout(() => {
        pendingWorkTimersRef.current.delete(id);
        void saveWorkRegex({ patchItem: { id, patch: mergedPatch } }, snapWorkId).catch((e) => {
          setSaveError(e instanceof Error ? e.message : 'Regexルールの保存に失敗しました。');
        });
      }, 300);
      pendingWorkTimersRef.current.set(id, { timer, patch: mergedPatch, workId: snapWorkId });
    }
  }

  function handleAdd() {
    const created: RegexRule = {
      id: uid('rx'),
      name: `ルール ${drafts.length + 1}`,
      enabled: true,
      pattern: '',
      replacement: '',
      flags: 'g',
      scopes: ['display'],
      // Behind the last one, also after some were deleted.
      order: Math.max(0, ...drafts.map((d) => d.order)) + 10,
    };
    const next = [...drafts, created];
    setDrafts(next);
    if (scopeRef.current === 'work' && workIdRef.current) {
      void saveWorkRegex({ createItem: created }, workIdRef.current).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'Regexルールの追加に失敗しました。');
      });
    } else {
      scheduleGlobalPersist(next, true);
    }
  }

  function patchRule(id: string, patch: Partial<RegexRule>) {
    const next = drafts.map((r) => (r.id === id ? { ...r, ...patch } : r));
    setDrafts(next);
    if (scopeRef.current === 'work' && workIdRef.current) {
      const { id: _ignored, ...storePatch } = patch as Partial<RegexRule>;
      scheduleWorkPatch(id, storePatch, false);
    } else {
      scheduleGlobalPersist(next, false);
    }
  }

  function toggleScope(rule: RegexRule, target: RegexScope) {
    const has = rule.scopes.includes(target);
    const nextScopes = has ? rule.scopes.filter((s) => s !== target) : [...rule.scopes, target];
    patchRule(rule.id, { scopes: nextScopes });
  }

  function removeRule(id: string) {
    const prev = pendingWorkTimersRef.current.get(id);
    if (prev) {
      clearTimeout(prev.timer);
      pendingWorkTimersRef.current.delete(id);
    }
    const next = drafts.filter((r) => r.id !== id);
    setDrafts(next);
    if (scopeRef.current === 'work' && workIdRef.current) {
      void saveWorkRegex({ deleteItemId: id }, workIdRef.current).catch((e) => {
        setSaveError(e instanceof Error ? e.message : 'Regexルールの削除に失敗しました。');
      });
    } else {
      scheduleGlobalPersist(next, true);
    }
  }

  function handleExportJson() {
    const json = exportRegexRulesJson(drafts);
    const date = new Date().toISOString().slice(0, 10);
    downloadJsonFile(`byobu-regex-${scope}-${date}.json`, json);
    setStatusMsg(`Regex ${drafts.length} 件をJSON書き出ししました。`);
  }

  async function handleImportJson(file: File | null) {
    if (!file) return;
    const startScope = scopeRef.current;
    const startWorkId = workIdRef.current;
    setSaveError('');
    setStatusMsg('');
    try {
      const guard = startScope === 'work' && startWorkId ? workFileGuard(startWorkId, undefined, activeCartridge ?? undefined) : undefined;
      const text = guard ? await file.text() : await settingsImportText(file);
      guard?.();
      const imported = parseImportedRegexJson(text);
      if (!imported.length) {
        if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
          setSaveError('取り込めるRegexルールが見つかりませんでした。');
        }
        return;
      }
      if (startScope === 'work' && startWorkId) {
        await saveWorkRegex({ appendItems: imported }, startWorkId, guard);
      } else {
        // Flush any pending global debounced edit before appending imported rules so neither is lost
        if (pendingGlobalTimerRef.current) {
          const pending = pendingGlobalTimerRef.current;
          clearTimeout(pending.timer);
          pendingGlobalTimerRef.current = null;
          updateGlobalRegex(pending.items);
        }
        const curGlobal = useViewerStore.getState().globalRegex;
        updateGlobalRegex([...curGlobal, ...imported]);
      }
      if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
        setDrafts((prev) => addNew(prev, imported));
        setStatusMsg(`Regex ${imported.length} 件を取り込みました。`);
      }
    } catch (e) {
      if (scopeRef.current === startScope && workIdRef.current === startWorkId) {
        setSaveError(e instanceof Error ? e.message : 'JSONの読み込みに失敗しました。');
      }
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  }

  const previewOutput = useMemo(
    () => applyRegexRules(testInput, allActiveRules, testScope),
    [testInput, allActiveRules, testScope],
  );

  return (
    <div role="tabpanel" id="llm-panel-regex" aria-labelledby="llm-tab-regex" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>Regex（非破壊テキスト変換）</span>
          <div className="llm-settings-row">
            <button
              type="button"
              className="llm-settings-btn"
              aria-pressed={scope === 'work'}
              disabled={!activeCartridge}
              data-regex-scope="work"
              onClick={() => setScope('work')}
            >
              この作品専用（{workCount}）
            </button>
            <button
              type="button"
              className="llm-settings-btn"
              aria-pressed={scope === 'global'}
              data-regex-scope="global"
              onClick={() => setScope('global')}
            >
              共通（{globalCount}）
            </button>
            <button type="button" className="llm-settings-btn llm-settings-btn--primary" data-regex-add onClick={handleAdd}>
              ＋ ルールを追加
            </button>
          </div>
        </div>
        <div className="llm-settings-row">
          <button type="button" className="llm-settings-btn" data-regex-import onClick={() => importRef.current?.click()}>
            JSONインポート（RisuAI互換）
          </button>
          <button type="button" className="llm-settings-btn" data-regex-export disabled={drafts.length === 0} onClick={handleExportJson}>
            JSONエクスポート
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => void handleImportJson(e.target.files?.[0] ?? null)}
          />
        </div>
        <p className="llm-settings-help">
          生のチャット履歴は変更せず、表示・TTS読上・LLM送信前・本編取込の各段階だけで正規表現を適用します。RisuAI の Regex JSON もそのまま取り込めます。
        </p>
        <UnsavedNote owner={regexOwner(scope === 'work' ? workId : '')} discard={() => { dropPending(); setDrafts(extractWorkRegexRules(useViewerStore.getState().activeCartridge?.card)); setSaveError(''); }} error={saveError} left={unsaved} />
        {statusMsg ? <div className="llm-settings-status">{statusMsg}</div> : null}
        {leftOut.over ? <p className="llm-settings-help" role="note" data-regex-left-out>{t('このRisuカードの正規表現は200件まで読み込みます。残りの{0}件は使われていません。元のカードの内容は残っています。', [leftOut.over], lang)}</p> : null}
        {leftOut.cut ? <p className="llm-settings-help" role="note" data-regex-left-out>{t('長すぎる正規表現が{0}件あり、途中までしか読み込めていません（パターン1000文字、置換後4000文字まで）。正しく動かないことがあります。', [leftOut.cut], lang)}</p> : null}

        {drafts.length === 0 ? (
          <p className="llm-settings-help">まだルールがありません。「＋ ルールを追加」または「JSONインポート」で作成できます。</p>
        ) : (
          drafts.map((rule) => {
            const patternErr =
              (rule.pattern ? validateRegexPattern(rule.pattern, rule.flags) : null) ||
              (rule.replacement ? detectUnsafeReplacement(rule.replacement) : null);
            return (
              <div key={rule.id} className="llm-slot-card" data-regex-rule>
                <div className="llm-slot-head">
                  <input
                    type="checkbox"
                    aria-label={`${rule.name || 'ルール'}を有効化`}
                    checked={rule.enabled}
                    onChange={(e) => patchRule(rule.id, { enabled: e.target.checked })}
                  />
                  <input
                    type="text"
                    className="llm-settings-input llm-slot-label-input"
                    value={rule.name}
                    placeholder="ルール名"
                    onChange={(e) => patchRule(rule.id, { name: e.target.value })}
                  />
                  <input
                    type="text"
                    className="llm-settings-input"
                    style={{ width: 68 }}
                    title="フラグ (g, i, m, s, u)"
                    value={rule.flags}
                    onChange={(e) => patchRule(rule.id, { flags: e.target.value })}
                  />
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--danger"
                    onClick={() => removeRule(rule.id)}
                  >
                    削除
                  </button>
                </div>

                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <span>正規表現パターン</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      placeholder="<think>[\\s\\S]*?</think>"
                      value={rule.pattern}
                      onChange={(e) => patchRule(rule.id, { pattern: e.target.value })}
                    />
                  </label>
                  <label className="llm-settings-field">
                    <span>置換後テキスト（空欄で削除）</span>
                    <input
                      type="text"
                      className="llm-settings-input"
                      placeholder=""
                      value={rule.replacement}
                      onChange={(e) => patchRule(rule.id, { replacement: e.target.value })}
                    />
                  </label>
                </div>

                {patternErr ? <div className="llm-settings-error">{patternErr}</div> : null}

                <div className="llm-settings-row">
                  {SCOPE_LABELS.map((s) => (
                    <label key={s.key} className="llm-settings-check" style={{ minHeight: 34 }}>
                      <input
                        type="checkbox"
                        checked={rule.scopes.includes(s.key)}
                        onChange={() => toggleScope(rule, s.key)}
                      />
                      <span>{s.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>変換プレビュー（共通＋この作品）</span>
          <select
            className="llm-settings-select"
            style={{ width: 'auto' }}
            value={testScope}
            onChange={(e) => setTestScope(e.target.value as RegexScope)}
          >
            {SCOPE_LABELS.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <textarea
          className="llm-settings-textarea"
          style={{ minHeight: 60 }}
          value={testInput}
          onChange={(e) => setTestInput(e.target.value)}
        />
        <div className="llm-typo-preview" data-regex-preview>
          <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{previewOutput || '（空文字）'}</p>
        </div>
      </div>
    </div>
  );
};

/** What would go along if this were said now. Nothing is sent: in a chat with the AI one cannot tell a memory from what was said further up. */
const MemoryProbe: React.FC = () => {
  const lang = useLanguage();
  const session = useViewerStore((s) => s.activeSession), config = useViewerStore((s) => s.memoryConfig);
  const [words, setWords] = useState('');
  const found = useMemo(() => (words.trim() && session ? findMemories({
    memory: session.memory, maxChunks: config.maxInjectChunks, tokenBudget: config.tokenBudget,
    recentTexts: [...session.messages.slice(-3).map((m) => m.data), words],
  }) : []), [words, session, config.maxInjectChunks, config.tokenBudget]);
  const why = (x: FoundMemory) => x.why === 'words' ? t('言葉が一致：{0}', [x.by.join('、')], lang) : t({ pinned: 'ピン留め', important: '重要度★5', latest: 'いちばん新しい記憶' }[x.why], [], lang);
  return (
    <div className="llm-slot-card" data-memory-probe>
      <label className="llm-settings-field">
        <span>思い出せるか試す</span>
        <input type="text" className="llm-settings-input" data-memory-probe-words placeholder="例：前に喫茶店で話したこと、覚えてる？" value={words} onChange={(e) => setWords(e.target.value)} />
      </label>
      <p className="llm-settings-help">いまこう話しかけたとき、AIに添える記憶を表示します。AIには送りません。直近3件の発言も手がかりにします。</p>
      {words.trim() && !config.enabled ? <p className="llm-settings-help" role="note">長期記憶がオフなので、実際の会話ではまだ添えられません。</p> : null}
      {words.trim() ? (
        <ol data-memory-probe-found style={{ margin: 0, paddingLeft: 20, fontSize: 12.5, lineHeight: 1.6 }}>
          {found.map((x) => (
            <li key={x.chunk.id} data-memory-probe-why={x.why}>
              <strong data-i18n-ignore style={{ color: 'var(--fuf-accent)' }}>{why(x)}</strong><br /><span data-i18n-ignore>{x.chunk.summary}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
};

export const MemoryTabPanel: React.FC = () => {
  const memoryConfig = useViewerStore((s) => s.memoryConfig);
  const updateMemoryConfig = useViewerStore((s) => s.updateMemoryConfig);
  const memorySummarizing = useViewerStore((s) => s.memorySummarizing);
  const summarizeSessionMemory = useViewerStore((s) => s.summarizeSessionMemory);
  const updateSessionMemory = useViewerStore((s) => s.updateSessionMemory);
  const llmConfig = useViewerStore((s) => s.llmConfig);
  const activeSession = useViewerStore((s) => s.activeSession);
  const activeCartridge = useViewerStore((s) => s.activeCartridge);

  const sessionId = activeSession?.id ?? '';
  const cartridgeId = activeCartridge?.id ?? '';
  const [errorMsg, setErrorMsg] = useState('');
  const unsaved = useUnsaved(memoryOwner(sessionId), () => setErrorMsg(''));
  const mem = useMemo(() => {
    const stored = normalizeSessionMemory(activeSession?.memory, true);
    return { ...stored, chunks: withUnsaved(memoryOwner(sessionId), stored.chunks) };
  }, [activeSession?.memory, sessionId, unsaved]);
  const [chunksDraft, setChunksDraft] = useState<Array<MemoryChunk & { kwText: string }>>(() =>
    mem.chunks.map((c) => ({ ...c, kwText: c.keywords.join(', ') })),
  );
  const [statusMsg, setStatusMsg] = useState('');
  const updateMemory = (op: Parameters<typeof updateSessionMemory>[0]): Promise<boolean> => {
    setErrorMsg('');
    return updateSessionMemory(op).then(() => true, (e) => {
      setErrorMsg(e instanceof Error ? e.message : '長期記憶の保存に失敗しました。');
      return false;
    });
  };
  type MemoryPatch = Partial<Pick<MemoryChunk, 'summary' | 'keywords' | 'importance' | 'pinned'>>;
  const pendingTimersRef = useRef<
    Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        patch: MemoryPatch;
        sessionId: string;
        cartridgeId: string;
      }
    >
  >(new Map());
  const prevSessionIdRef = useRef(sessionId);

  const flushAllPendingChunks = () => {
    for (const [id, pending] of pendingTimersRef.current.entries()) {
      clearTimeout(pending.timer);
      pendingTimersRef.current.delete(id);
      updateMemory({
        sessionId: pending.sessionId,
        cartridgeId: pending.cartridgeId,
        patchChunk: {
          id,
          patch: pending.patch,
        },
      });
    }
  };

  const cancelAllPendingChunks = () => {
    for (const pending of pendingTimersRef.current.values()) {
      clearTimeout(pending.timer);
    }
    pendingTimersRef.current.clear();
  };

  useEffect(() => {
    if (prevSessionIdRef.current !== sessionId) {
      flushAllPendingChunks();
      prevSessionIdRef.current = sessionId;
      setChunksDraft(mem.chunks.map((c) => ({ ...c, kwText: c.keywords.join(', ') })));
      return;
    }
    // Preserve in-flight local text edits for chunks with pending timers when background summaries arrive
    setChunksDraft((prev) => {
      const prevById = new Map(prev.map((c) => [c.id, c]));
      return mem.chunks.map((c) => {
        const pending = pendingTimersRef.current.get(c.id);
        const existing = prevById.get(c.id);
        if (pending && existing) {
          return {
            ...c,
            kwText: pending.patch.keywords !== undefined ? existing.kwText : c.keywords.join(', '),
            ...(pending.patch.summary !== undefined ? { summary: existing.summary } : {}),
            ...(pending.patch.pinned !== undefined ? { pinned: existing.pinned } : {}),
            ...(pending.patch.importance !== undefined ? { importance: existing.importance } : {}),
          };
        }
        return { ...c, kwText: c.keywords.join(', ') };
      });
    });
  }, [sessionId, mem.revision, mem.chunks.length, mem.summarizedUpTo, mem.clearRevision]);

  useEffect(() => () => {
    flushAllPendingChunks();
  }, []);
  useBeforeAsking(flushAllPendingChunks);

  function patchChunkLocal(
    chunkId: string,
    draftPatch: Partial<MemoryChunk & { kwText: string }>,
    storePatch: MemoryPatch,
    immediate = false,
  ) {
    setChunksDraft((prev) => prev.map((c) => (c.id === chunkId ? { ...c, ...draftPatch } : c)));
    const prevPending = pendingTimersRef.current.get(chunkId);
    const mergedPatch: MemoryPatch = prevPending ? { ...prevPending.patch, ...storePatch } : { ...storePatch };
    if (prevPending) {
      clearTimeout(prevPending.timer);
      pendingTimersRef.current.delete(chunkId);
    }
    if (immediate) {
      updateMemory({
        sessionId,
        cartridgeId,
        patchChunk: { id: chunkId, patch: mergedPatch },
      });
    } else {
      const snapSid = sessionId;
      const snapCid = cartridgeId;
      const timer = setTimeout(() => {
        pendingTimersRef.current.delete(chunkId);
        updateMemory({
          sessionId: snapSid,
          cartridgeId: snapCid,
          patchChunk: { id: chunkId, patch: mergedPatch },
        });
      }, 300);
      pendingTimersRef.current.set(chunkId, {
        timer,
        patch: mergedPatch,
        sessionId: snapSid,
        cartridgeId: snapCid,
      });
    }
  }

  function deleteChunkLocal(chunkId: string) {
    const prevPending = pendingTimersRef.current.get(chunkId);
    if (prevPending) {
      clearTimeout(prevPending.timer);
      pendingTimersRef.current.delete(chunkId);
    }
    setChunksDraft((prev) => prev.filter((c) => c.id !== chunkId));
    updateMemory({ sessionId, cartridgeId, deleteChunkId: chunkId });
  }

  function handleAddManual() {
    if (!activeSession) return;
    const created: MemoryChunk = {
      id: uid('mem'),
      summary: '（新しい記憶メモ）',
      keywords: [],
      importance: 4,
      pinned: true,
      fromIndex: activeSession.messages.length,
      toIndex: activeSession.messages.length,
      createdAt: Date.now(),
    };
    setChunksDraft((prev) => [...prev, { ...created, kwText: '' }]);
    updateMemory({ sessionId, cartridgeId, createChunk: created });
  }

  async function handleRunSummarize() {
    setStatusMsg('');
    setErrorMsg('');
    const res = await summarizeSessionMemory(true);
    if (res.ok) {
      setStatusMsg('会話ログを要約して長期記憶へ追加しました。');
    } else {
      setErrorMsg(res.error || '要約対象となる未要約の会話が不足しているか、実行できませんでした。');
    }
  }

  /** The list as it is stored, with what could not be saved. */
  function showStoredChunks() {
    const { chunks } = normalizeSessionMemory(useViewerStore.getState().activeSession?.memory, true);
    setChunksDraft(withUnsaved(memoryOwner(sessionId), chunks).map((c) => ({ ...c, kwText: c.keywords.join(', ') })));
  }

  function handleClearMemory() {
    if (!activeSession) return;
    if (!window.confirm('このチャット履歴の長期記憶をすべて消去しますか？（チャット本文は残ります）')) return;
    setStatusMsg('');
    // What is on screen goes to the AI, so it stays there until it is really gone.
    flushAllPendingChunks();
    void updateMemory({ sessionId, cartridgeId, clearAll: true }).then((cleared) => {
      if (prevSessionIdRef.current !== sessionId) return;
      if (cleared) setStatusMsg('このチャットの長期記憶を消去しました。');
      else showStoredChunks();
    });
  }

  return (
    <div role="tabpanel" id="llm-panel-memory" aria-labelledby="llm-tab-memory" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>長期記憶</span>
        </div>
        <p className="llm-settings-help">
          長くなった会話を一定ターンごとに自動要約してセッションへ保存し、ピン留め・キーワード一致・重要度・新しさのハイブリッド検索でプロンプトへ自動差し込みします。
        </p>
        <p className="llm-settings-help" data-memory-per-chat>長期記憶はチャットごとに保存します。ほかのチャットや新しいチャットへは引き継がれません。</p>

        <label className="llm-settings-check">
          <input
            type="checkbox"
            data-memory-enabled
            checked={memoryConfig.enabled}
            onChange={(e) => updateMemoryConfig({ ...memoryConfig, enabled: e.target.checked })}
          />
          <span>長期記憶を有効にする</span>
        </label>

        <label className="llm-settings-check">
          <input
            type="checkbox"
            data-memory-auto
            checked={memoryConfig.autoSummarize}
            onChange={(e) => updateMemoryConfig({ ...memoryConfig, autoSummarize: e.target.checked })}
          />
          <span>会話が一定数たまったら自動で要約を作成する</span>
        </label>

        <label className="llm-settings-field">
          <span>要約に使用するプリセット</span>
          <select
            className="llm-settings-select"
            data-memory-preset
            value={memoryConfig.summarizerPresetId}
            onChange={(e) => updateMemoryConfig({ ...memoryConfig, summarizerPresetId: e.target.value })}
          >
            <option value="">チャットと同じプリセットを使う</option>
            {llmConfig.presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}（{p.model || 'モデル未指定'}）
              </option>
            ))}
          </select>
        </label>

        <div className="llm-settings-grid">
          <label className="llm-settings-field">
            <span>要約単位（メッセージ数）</span>
            <input
              type="number"
              className="llm-settings-input"
              min={4}
              max={30}
              value={memoryConfig.chunkSize}
              onChange={(e) => updateMemoryConfig({ ...memoryConfig, chunkSize: Number(e.target.value) || 8 })}
            />
          </label>
          <label className="llm-settings-field">
            <span>直近の原文保持数</span>
            <input
              type="number"
              className="llm-settings-input"
              min={2}
              max={24}
              value={memoryConfig.recentKeep}
              onChange={(e) => updateMemoryConfig({ ...memoryConfig, recentKeep: Number(e.target.value) || 6 })}
            />
          </label>
          <label className="llm-settings-field">
            <span>1ターン最大差し込み数</span>
            <input
              type="number"
              className="llm-settings-input"
              min={1}
              max={12}
              value={memoryConfig.maxInjectChunks}
              onChange={(e) => updateMemoryConfig({ ...memoryConfig, maxInjectChunks: Number(e.target.value) || 4 })}
            />
          </label>
          <label className="llm-settings-field">
            <span>記憶トークン予算</span>
            <input
              type="number"
              className="llm-settings-input"
              min={200}
              max={8192}
              step={100}
              value={memoryConfig.tokenBudget}
              onChange={(e) => updateMemoryConfig({ ...memoryConfig, tokenBudget: Number(e.target.value) || 1200 })}
            />
          </label>
        </div>
      </div>

      <div className="llm-settings-card">
        <div className="llm-settings-section-title">
          <span>現在のチャットの記憶一覧（{chunksDraft.length} 件）</span>
          <div className="llm-settings-row">
            <button
              type="button"
              className="llm-settings-btn llm-settings-btn--primary"
              data-memory-summarize-btn
              disabled={!activeSession || memorySummarizing}
              onClick={() => void handleRunSummarize()}
            >
              {memorySummarizing ? '要約中…' : '今すぐ要約を実行'}
            </button>
            <button type="button" className="llm-settings-btn" disabled={!activeSession} onClick={handleAddManual}>
              ＋ 手動メモ追加
            </button>
            <button
              type="button"
              className="llm-settings-btn llm-settings-btn--danger"
              disabled={!activeSession || chunksDraft.length === 0}
              onClick={handleClearMemory}
            >
              全消去
            </button>
          </div>
        </div>
        {activeSession ? (
          <p className="llm-settings-help">
            対象チャット: <strong>{activeSession.title}</strong>（総メッセージ {activeSession.messages.length} 件 / 要約済み {mem.summarizedUpTo} 件）
          </p>
        ) : (
          <p className="llm-settings-help">チャットを開始すると、このセッションの長期記憶がここに表示されます。</p>
        )}
        <UnsavedNote owner={memoryOwner(sessionId)} discard={() => { cancelAllPendingChunks(); showStoredChunks(); setErrorMsg(''); }} error={errorMsg} left={unsaved} />
        {statusMsg ? <div className="llm-settings-status">{statusMsg}</div> : null}

        {mem.chunks.length > 0 ? <MemoryProbe key={sessionId} /> : null}

        {chunksDraft.map((chunk) => (
          <div key={chunk.id} className="llm-slot-card" data-memory-chunk>
            <div className="llm-slot-head">
              <button
                type="button"
                className="llm-settings-btn"
                aria-pressed={chunk.pinned}
                title="ピン留め（常時プロンプトへ差し込み）"
                onClick={() => patchChunkLocal(chunk.id, { pinned: !chunk.pinned }, { pinned: !chunk.pinned }, true)}
              >
                {chunk.pinned ? '📌 ピン中' : '📌 ピン'}
              </button>
              <select
                className="llm-settings-select"
                style={{ width: 'auto' }}
                title="重要度"
                value={chunk.importance}
                onChange={(e) => {
                  const importance = Number(e.target.value) || 3;
                  patchChunkLocal(chunk.id, { importance }, { importance }, true);
                }}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    重要度 ★{n}
                  </option>
                ))}
              </select>
              <span style={{ fontSize: 11, color: 'var(--fuf-prose)', marginLeft: 'auto' }}>
                #{chunk.fromIndex + 1}〜{chunk.toIndex + 1}
              </span>
              <button
                type="button"
                className="llm-settings-btn llm-settings-btn--danger"
                onClick={() => deleteChunkLocal(chunk.id)}
              >
                削除
              </button>
            </div>
            <textarea
              className="llm-settings-textarea"
              style={{ minHeight: 68 }}
              placeholder="記憶の要約テキスト"
              value={chunk.summary}
              onChange={(e) => patchChunkLocal(chunk.id, { summary: e.target.value }, { summary: e.target.value })}
            />
            <input
              type="text"
              className="llm-settings-input"
              placeholder="検索キーワード（カンマ区切り）"
              value={chunk.kwText}
              onChange={(e) => {
                const kwText = e.target.value;
                patchChunkLocal(chunk.id, { kwText }, { keywords: parseKeywordList(kwText) });
              }}
            />
          </div>
        ))}
      </div>
    </div>
  );
};

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { asrSetting, imageGenSetting, sfxGenSetting } from '../core/studioSettings';
import {
  DEFAULT_TYPOGRAPHY,
  FONT_PRESETS,
  defaultLlmConfig,
  loadLlmConfig,
  ollamaHint,
  makePresetTemplate,
  type LlmConfig,
  type LlmPreset,
  type PromptSlot,
  type PromptSlotPosition,
  type PromptSlotRole,
  type TypographyPrefs,
} from '../core/llmConfig';
import { CHANGED_ELSEWHERE, NOT_STORED, settingsKept, unstored } from '../core/browserLocalStorage';
import { imageGenSecretId, loadImageGenConfig } from '../core/imageGenConfig';
import { loadSfxGenConfig, sfxGenSecretId } from '../core/sfxGenConfig';
import { asrSecretId, loadAsrConfig } from '../core/asrConfig';
import {
  bindSecretOrigin,
  deleteSecret,
  destroyEncryptedVault,
  getSecret,
  getSecretOrigin,
  hasEncryptedVault,
  isSecretUnbound,
  isVaultDirty,
  isVaultUnlocked,
  listUnboundSecretIds,
  lockVault,
  normalizeOrigin,
  pruneOrphanSecrets,
  saveEncryptedVault,
  setSessionSecret,
  unlockEncryptedVault,
} from '../core/secretVault';
import { testLlmConnection } from '../core/llmClient';
import { useViewerStore } from '../store/useViewerStore';
import { FloatingPane } from './FloatingPane';
import { RangeInput } from './RangeInput';
import { LorebookTabPanel, MemoryTabPanel, PersonaTabPanel, RegexTabPanel } from './LlmPhase31Tabs';
import './llmSettings.css';

type TabKey = 'connection' | 'prompts' | 'persona' | 'lorebook' | 'regex' | 'memory' | 'typography';

function makeSlotId(): string {
  return `slot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function makePresetId(): string {
  return `preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function TokenField({value,min,max,commit,...props}: Omit<React.InputHTMLAttributes<HTMLInputElement>,'value'|'min'|'max'> & {value:number;min:number;max:number;commit:(n:number)=>void}) {
  const [draft,setDraft]=useState(String(value));
  useEffect(()=>setDraft(String(value)),[value]);
  return <input {...props} min={min} max={max} value={draft}
    onChange={e=>setDraft(e.currentTarget.value)}
    onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.blur()}}}
    onBlur={e=>{
      const raw=e.currentTarget.valueAsNumber;
      const n=Number.isFinite(raw)?Math.max(min,Math.min(max,Math.round(raw))):value;
      setDraft(String(n));if(n!==value)commit(n);
    }}/>;
}

export const LlmSettingsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const fieldInputId = React.useId();
  const storeLlmConfig = useViewerStore((s) => s.llmConfig);
  // Whether each could be stored is told here, whichever it was.
  useViewerStore((s) => s.settingsWritten);
  const elsewhere = useViewerStore((s) => s.error === CHANGED_ELSEWHERE);
  const updateLlmConfig = useViewerStore((s) => s.updateLlmConfig);
  const storeTypography = useViewerStore((s) => s.typography);
  const updateTypography = useViewerStore((s) => s.updateTypography);

  const llmConfig: LlmConfig = storeLlmConfig?.presets?.length ? storeLlmConfig : defaultLlmConfig();
  const typography: TypographyPrefs = storeTypography ?? DEFAULT_TYPOGRAPHY;

  const activePreset: LlmPreset =
    llmConfig.presets.find((p) => p.id === llmConfig.activePresetId) ?? llmConfig.presets[0];

  const [activeTab, setActiveTab] = useState<TabKey>('connection');
  const [vaultTick, setVaultTick] = useState(0);
  const [apiKeyDraft, setApiKeyDraft] = useState(() =>
    getSecret(activePreset.id, normalizeOrigin(activePreset.baseUrl)),
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultNotice, setVaultNotice] = useState('');
  const [vaultError, setVaultError] = useState('');

  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; models: string[] } | null>(null);

  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const asked = useViewerStore((s) => s.llmSettings);
  const sessionId = useViewerStore((s) => s.activeSession?.id);
  const testConnReqRef = useRef(0);
  const testConnAbortRef = useRef<AbortController | null>(null);
  const activePresetRef = useRef({ id: activePreset.id, baseUrl: activePreset.baseUrl });
  activePresetRef.current = { id: activePreset.id, baseUrl: activePreset.baseUrl };

  const cancelPendingConnTest = () => {
    testConnReqRef.current++;
    if (testConnAbortRef.current) {
      testConnAbortRef.current.abort();
      testConnAbortRef.current = null;
    }
    setTestingConn(false);
    setTestResult(null);
  };

  // A merge may change the connected origin without going through patchActivePreset.
  // Refresh the masked input before users can edit an old key under the new origin.
  const secretOrigin = normalizeOrigin(activePreset.baseUrl);
  useLayoutEffect(() => {
    setApiKeyDraft(getSecret(activePreset.id, secretOrigin));
    cancelPendingConnTest();
  }, [activePreset.id, secretOrigin, vaultTick]);

  useEffect(() => () => {
    if (testConnAbortRef.current) {
      testConnAbortRef.current.abort();
      testConnAbortRef.current = null;
    }
  }, []);

  // An encryption under way is waited for.
  const close = () => { if (!vaultBusy) onClose(); };
  const closeRef = useRef(close);
  closeRef.current = close;
  const [escape] = useState(() => () => closeRef.current());

  const focusedBefore = useRef<HTMLElement | null>(null);
  // The window takes the focus when it opens, and gives it back unless the reader has gone on elsewhere.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body && !panel?.contains(active)) focusedBefore.current = active;
    const enter = () => panel?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    enter();
    // Coming back from its title bar, the window shows its content only after this.
    const opened = panel?.contains(document.activeElement) ? 0 : requestAnimationFrame(enter);
    return () => {
      cancelAnimationFrame(opened);
      if (document.activeElement !== document.body && !panel?.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && focusedBefore.current?.isConnected) focusedBefore.current.focus();
      });
    };
  }, [asked]);

  // Every tab starts at its top.
  useLayoutEffect(() => { bodyRef.current?.scrollTo(0, 0); }, [activeTab]);

  const encrypted = hasEncryptedVault();
  const unlocked = isVaultUnlocked();
  const isLocked = encrypted && !unlocked;
  const vaultDirty = isVaultDirty();
  const activeOrigin = normalizeOrigin(activePreset.baseUrl);
  const unboundLegacy = !isLocked && isSecretUnbound(activePreset.id);

  const vaultStatusLabel = !encrypted
    ? 'セッション限定（タブを閉じると消去）'
    : unlocked
      ? vaultDirty
        ? '暗号化保存済み（未保存の変更あり）'
        : '暗号化保存済み（ロック解除中）'
      : '暗号化保存済み（ロック中）';

  const vaultBadgeClass = !encrypted
    ? 'llm-vault-badge llm-vault-badge--session'
    : unlocked
      ? vaultDirty
        ? 'llm-vault-badge llm-vault-badge--locked'
        : 'llm-vault-badge llm-vault-badge--unlocked'
      : 'llm-vault-badge llm-vault-badge--locked';

  function commitConfig(next: LlmConfig) {
    updateLlmConfig(next);
  }

  function patchActivePreset(patch: Partial<LlmPreset>) {
    if (patch.model !== undefined && patch.model !== activePreset.model) cancelPendingConnTest();
    if (patch.baseUrl !== undefined && patch.baseUrl !== activePreset.baseUrl) {
      cancelPendingConnTest();
      const boundOrigin = getSecretOrigin(activePreset.id) || normalizeOrigin(activePreset.baseUrl);
      const nextOrigin = normalizeOrigin(patch.baseUrl);
      if (boundOrigin && nextOrigin && boundOrigin !== nextOrigin && getSecret(activePreset.id)) {
        deleteSecret(activePreset.id);
        setApiKeyDraft('');
        setVaultNotice('接続先オリジンが変更されたため、誤送信防止のため旧APIキーをクリアしました。必要に応じて再入力してください。');
        setVaultTick((t) => t + 1);
      }
    }
    const nextPresets = llmConfig.presets.map((p) => (p.id === activePreset.id ? { ...p, ...patch } : p));
    commitConfig({ ...llmConfig, presets: nextPresets });
  }

  function handleAddPreset(kind: 'ollama-cloud' | 'ollama-local' | 'lmstudio' | 'openai' | 'openrouter' | 'deepseek') {
    const created = makePresetTemplate(kind);
    commitConfig({
      ...llmConfig,
      activePresetId: created.id,
      presets: [...llmConfig.presets, created],
    });
  }

  async function handleDuplicatePreset() {
    // Not of what another tab has switched off or deleted since.
    updateLlmConfig(useViewerStore.getState().llmConfig);
    await settingsKept();
    const llmConfig = useViewerStore.getState().llmConfig, source = llmConfig.presets.find((p) => p.id === activePreset.id);
    if (!source) return;
    const copy: LlmPreset = {
      ...source,
      id: makePresetId(),
      name: `${source.name} (コピー)`,
      customPrompts: source.customPrompts.map((s) => ({ ...s, id: makeSlotId() })),
    };
    commitConfig({
      ...llmConfig,
      activePresetId: copy.id,
      presets: [...llmConfig.presets, copy],
    });
  }

  /** Whose keys are still needed: with what this tab could not store, and what another has added. */
  const keyOwners = () => ({ llm: [...useViewerStore.getState().llmConfig.presets, ...loadLlmConfig().presets], img: [...imageGenSetting.current().presets, ...loadImageGenConfig().presets], sfx: [...sfxGenSetting.current().presets, ...loadSfxGenConfig().presets], asr: [...asrSetting.current().presets, ...loadAsrConfig().presets] });

  function handleDeletePreset() {
    if (llmConfig.presets.length <= 1) return;
    if (!window.confirm(`プリセット「${activePreset.name}」を削除しますか？`)) return;
    deleteSecret(activePreset.id);
    const remaining = llmConfig.presets.filter((p) => p.id !== activePreset.id);
    const own = keyOwners();
    pruneOrphanSecrets(new Set([...own.llm.map((p) => p.id).filter((id) => id !== activePreset.id), ...own.img.map((p) => imageGenSecretId(p.id)), ...own.sfx.map((p) => sfxGenSecretId(p.id)), ...own.asr.map((p) => asrSecretId(p.id))]));
    commitConfig({
      ...llmConfig,
      activePresetId: remaining[0].id,
      presets: remaining,
    });
    setVaultTick((t) => t + 1);
  }

  async function handleTestConnection() {
    cancelPendingConnTest();
    const reqId = ++testConnReqRef.current;
    const ac = new AbortController();
    testConnAbortRef.current = ac;
    const testedPresetId = activePreset.id;
    const testedBaseUrl = activePreset.baseUrl;
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await testLlmConnection({
        baseUrl: testedBaseUrl,
        model: activePreset.model,
        apiKey: getSecret(testedPresetId, normalizeOrigin(testedBaseUrl)),
        signal: ac.signal,
      });
      if (
        ac.signal.aborted ||
        reqId !== testConnReqRef.current ||
        activePresetRef.current.id !== testedPresetId ||
        activePresetRef.current.baseUrl !== testedBaseUrl
      ) {
        return;
      }
      setTestResult(res);
    } catch (err) {
      if (
        ac.signal.aborted ||
        reqId !== testConnReqRef.current ||
        activePresetRef.current.id !== testedPresetId ||
        activePresetRef.current.baseUrl !== testedBaseUrl
      ) {
        return;
      }
      setTestResult({
        ok: false,
        models: [],
        message: err instanceof Error ? err.message : '接続テストに失敗しました。',
      });
    } finally {
      if (reqId === testConnReqRef.current) {
        if (testConnAbortRef.current === ac) testConnAbortRef.current = null;
        setTestingConn(false);
      }
    }
  }

  function handleApiKeyChange(nextValue: string) {
    if (isLocked) return;
    setApiKeyDraft(nextValue);
    setSessionSecret(activePreset.id, nextValue, normalizeOrigin(activePreset.baseUrl));
    setVaultError('');
  }

  async function handleUnlockVault() {
    setVaultBusy(true);
    setVaultError('');
    setVaultNotice('');
    try {
      const count = await unlockEncryptedVault(passphrase);
      await settingsKept();
      const { llm: llmPresets, img: imgPresets, sfx: sfxPresets, asr: asrPresets } = keyOwners(), shownPresets = useViewerStore.getState().llmConfig.presets;
      const validIds = new Set([
        ...llmPresets.map((p) => p.id),
        ...imgPresets.map((p) => imageGenSecretId(p.id)),
        ...sfxPresets.map((p) => sfxGenSecretId(p.id)),
        ...asrPresets.map((p) => asrSecretId(p.id)),
      ]);
      const pruned = pruneOrphanSecrets(validIds);
      // Drop any restored key whose bound origin no longer matches the preset's current baseUrl
      let mismatchCleared = 0;
      for (const p of shownPresets) {
        const curOrigin = normalizeOrigin(p.baseUrl);
        const bound = getSecretOrigin(p.id);
        if (bound && curOrigin && bound !== curOrigin) {
          deleteSecret(p.id);
          mismatchCleared++;
        }
      }
      for (const p of imageGenSetting.current().presets) {
        const secretKey = imageGenSecretId(p.id);
        const curOrigin = normalizeOrigin(p.baseUrl);
        const bound = getSecretOrigin(secretKey);
        if (bound && curOrigin && bound !== curOrigin) {
          deleteSecret(secretKey);
          mismatchCleared++;
        }
      }
      for (const p of sfxGenSetting.current().presets) {
        const secretKey = sfxGenSecretId(p.id);
        const curOrigin = normalizeOrigin(p.baseUrl);
        const bound = getSecretOrigin(secretKey);
        if (bound && curOrigin && bound !== curOrigin) {
          deleteSecret(secretKey);
          mismatchCleared++;
        }
      }
      for (const p of asrSetting.current().presets) {
        const secretKey = asrSecretId(p.id);
        const curOrigin = normalizeOrigin(p.baseUrl);
        const bound = getSecretOrigin(secretKey);
        if (bound && curOrigin && bound !== curOrigin) {
          deleteSecret(secretKey);
          mismatchCleared++;
        }
      }
      const survivingCount = Math.max(0, count - pruned - mismatchCleared);
      setPassphrase('');
      setVaultTick((t) => t + 1);
      const unboundCount = listUnboundSecretIds().length;
      const notices: string[] = [`ロックを解除しました（APIキー ${survivingCount} 件を復元）。`];
      if (mismatchCleared > 0) {
        notices.push(`接続先オリジン不一致の ${mismatchCleared} 件は安全のため除外しました。`);
      }
      if (unboundCount > 0) {
        notices.push(`旧形式の未紐付けキーが ${unboundCount} 件あります。安全のため現在の接続先へ紐付けるか再入力してください。`);
      }
      setVaultNotice(notices.join(' '));
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'ロック解除に失敗しました。');
    } finally {
      setVaultBusy(false);
    }
  }

  async function handleSaveEncryptedVault() {
    setVaultBusy(true);
    setVaultError('');
    setVaultNotice('');
    try {
      await saveEncryptedVault(passphrase);
      setPassphrase('');
      setVaultTick((t) => t + 1);
      setVaultNotice('現在のAPIキーをパスフレーズで暗号化保存しました。');
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : '暗号化保存に失敗しました。');
    } finally {
      setVaultBusy(false);
    }
  }

  function handleLockVault() {
    lockVault();
    setApiKeyDraft('');
    setPassphrase('');
    setVaultError('');
    setVaultNotice('APIキー保管庫をロックしました。メモリ上のキーは消去されました。');
    setVaultTick((t) => t + 1);
  }

  function handleDestroyVault() {
    const ok = window.confirm('暗号化保存されたAPIキーとメモリ上のAPIキーを完全に消去します。よろしいですか？');
    if (!ok) return;
    destroyEncryptedVault();
    setApiKeyDraft('');
    setPassphrase('');
    setVaultError('');
    setVaultNotice('暗号化データとメモリ上のAPIキーを完全に消去しました。');
    setVaultTick((t) => t + 1);
  }

  function handleAddPromptSlot() {
    const nextSlot: PromptSlot = {
      id: makeSlotId(),
      label: `追加プロンプト ${activePreset.customPrompts.length + 1}`,
      role: 'system',
      content: '',
      enabled: true,
      position: 'after_system',
    };
    patchActivePreset({ customPrompts: [...activePreset.customPrompts, nextSlot] });
  }

  function patchPromptSlot(slotId: string, patch: Partial<PromptSlot>) {
    patchActivePreset({
      customPrompts: activePreset.customPrompts.map((s) => (s.id === slotId ? { ...s, ...patch } : s)),
    });
  }

  function movePromptSlot(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= activePreset.customPrompts.length) return;
    const copy = [...activePreset.customPrompts];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    patchActivePreset({ customPrompts: copy });
  }

  function deletePromptSlot(slotId: string) {
    patchActivePreset({
      customPrompts: activePreset.customPrompts.filter((s) => s.id !== slotId),
    });
  }

  return (
    <FloatingPane
      title="LLM・プロンプト・フォント設定"
      ariaLabel="LLM・プロンプト・フォント設定"
      defaultSide="center"
      className="llm-settings-window"
      anchored
      escapeOnlyOpen
      raise={asked}
      onClose={close}
      onEscape={escape}
    >
      <div ref={panelRef} className="llm-settings-window-body">
        <div
          className="llm-settings-tabs"
          role="tablist"
          aria-label="設定カテゴリ"
          onKeyDown={(e) => {
            const order: TabKey[] = ['connection', 'prompts', 'persona', 'lorebook', 'regex', 'memory', 'typography'];
            const idx = order.indexOf(activeTab);
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const next = order[(idx + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
              setActiveTab(next);
              const nextBtn = panelRef.current?.querySelector<HTMLButtonElement>(`[data-llm-tab="${next}"]`);
              nextBtn?.focus();
            }
          }}
        >
          <button
            type="button"
            role="tab"
            id="llm-tab-connection"
            aria-selected={activeTab === 'connection'}
            aria-controls="llm-panel-connection"
            className="llm-settings-tab"
            data-llm-tab="connection"
            onClick={() => setActiveTab('connection')}
          >
            接続・APIキー
          </button>
          <button
            type="button"
            role="tab"
            id="llm-tab-prompts"
            aria-selected={activeTab === 'prompts'}
            aria-controls="llm-panel-prompts"
            className="llm-settings-tab"
            data-llm-tab="prompts"
            onClick={() => setActiveTab('prompts')}
          >
            プロンプト構成
          </button>
          <button
            type="button"
            role="tab"
            id="llm-tab-persona"
            aria-selected={activeTab === 'persona'}
            aria-controls="llm-panel-persona"
            className="llm-settings-tab"
            data-llm-tab="persona"
            onClick={() => setActiveTab('persona')}
          >
            ペルソナ
          </button>
          <button
            type="button"
            role="tab"
            id="llm-tab-lorebook"
            aria-selected={activeTab === 'lorebook'}
            aria-controls="llm-panel-lorebook"
            className="llm-settings-tab"
            data-llm-tab="lorebook"
            onClick={() => setActiveTab('lorebook')}
          >
            ロアブック
          </button>
          <button
            type="button"
            role="tab"
            id="llm-tab-regex"
            aria-selected={activeTab === 'regex'}
            aria-controls="llm-panel-regex"
            className="llm-settings-tab"
            data-llm-tab="regex"
            onClick={() => setActiveTab('regex')}
          >
            Regex
          </button>
          <button
            type="button"
            role="tab"
            id="llm-tab-memory"
            aria-selected={activeTab === 'memory'}
            aria-controls="llm-panel-memory"
            className="llm-settings-tab"
            data-llm-tab="memory"
            onClick={() => setActiveTab('memory')}
          >
            長期記憶
          </button>
          <button
            type="button"
            role="tab"
            id="llm-tab-typography"
            aria-selected={activeTab === 'typography'}
            aria-controls="llm-panel-typography"
            className="llm-settings-tab"
            data-llm-tab="typography"
            onClick={() => setActiveTab('typography')}
          >
            表示・フォント
          </button>
        </div>

        <div ref={bodyRef} className="llm-settings-body">
          {elsewhere ? <div role="status" className="llm-settings-status" data-settings-elsewhere>{CHANGED_ELSEWHERE}</div> : null}
          {unstored.size > 0 ? <div role="alert" className="llm-settings-error" data-settings-unstored>{NOT_STORED}</div> : null}
          {activeTab === 'connection' && (
            <div role="tabpanel" id="llm-panel-connection" aria-labelledby="llm-tab-connection" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* プリセット選択・追加 */}
              <div className="llm-settings-card">
                <div className="llm-settings-section-title">
                  <span>接続プリセット</span>
                  <div className="llm-settings-row">
                    <button type="button" className="llm-settings-btn" data-llm-preset-duplicate onClick={handleDuplicatePreset}>
                      複製
                    </button>
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--danger"
                      data-llm-preset-delete
                      disabled={llmConfig.presets.length <= 1}
                      onClick={handleDeletePreset}
                    >
                      削除
                    </button>
                  </div>
                </div>

                <label className="llm-settings-field">
                  <span>使用するプリセット</span>
                  <select
                    className="llm-settings-select"
                    data-llm-preset-select
                    value={activePreset.id}
                    onChange={(e) => commitConfig({ ...llmConfig, activePresetId: e.target.value })}
                  >
                    {llmConfig.presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="llm-settings-row" aria-label="テンプレートから追加">
                  <button type="button" className="llm-settings-btn" data-llm-add-preset="openrouter" onClick={() => handleAddPreset('openrouter')}>＋ OpenRouter</button>
                  <button type="button" className="llm-settings-btn" data-llm-add-preset="deepseek" onClick={() => handleAddPreset('deepseek')}>＋ DeepSeek</button>
                  <button type="button" className="llm-settings-btn" data-llm-add-preset="ollama-cloud" onClick={() => handleAddPreset('ollama-cloud')}>
                    ＋ Ollama Cloud
                  </button>
                  <button type="button" className="llm-settings-btn" data-llm-add-preset="ollama-local" onClick={() => handleAddPreset('ollama-local')}>
                    ＋ ローカル Ollama
                  </button>
                  <button type="button" className="llm-settings-btn" data-llm-add-preset="lmstudio" onClick={() => handleAddPreset('lmstudio')}>
                    ＋ LM Studio
                  </button>
                  <button type="button" className="llm-settings-btn" data-llm-add-preset="openai" onClick={() => handleAddPreset('openai')}>
                    ＋ OpenAI互換
                  </button>
                </div>
              </div>

              {/* 接続パラメータ */}
              <div className="llm-settings-card">
                <div className="llm-settings-section-title">接続設定</div>

                <label className="llm-settings-field">
                  <span>プリセット名</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    data-llm-field="name"
                    value={activePreset.name}
                    onChange={(e) => patchActivePreset({ name: e.target.value })}
                  />
                </label>

                <label className="llm-settings-field">
                  <span>エンドポイント URL</span>
                  <input
                    type="url"
                    className="llm-settings-input"
                    data-llm-field="baseUrl"
                    placeholder="http://127.0.0.1:11434/v1"
                    value={activePreset.baseUrl}
                    onChange={(e) => patchActivePreset({ baseUrl: e.target.value })}
                  />
                </label>

                <label className="llm-settings-field">
                  <span>モデル名</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    data-llm-field="model"
                    placeholder="gemma4:cloud"
                    value={activePreset.model}
                    onChange={(e) => patchActivePreset({ model: e.target.value })}
                  />
                </label>
                {ollamaHint(activePreset) ? <p className="llm-settings-help" data-llm-ollama-hint>{ollamaHint(activePreset)}</p> : null}

                <div className="llm-settings-grid">
                  <label className="llm-settings-field">
                    <div className="llm-settings-field-head">
                      <span>Temperature</span>
                      <span className="llm-settings-value">{activePreset.temperature.toFixed(2)}</span>
                    </div>
                    <RangeInput
                      min={0}
                      max={2}
                      step={0.05}
                      data-llm-field="temperature"
                      value={activePreset.temperature}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v)) {
                          patchActivePreset({ temperature: Math.max(0, Math.min(2, v)) });
                        }
                      }}
                    />
                  </label>

                  <label className="llm-settings-field">
                    <span>最大トークン数（64〜32768）</span>
                    <TokenField key={activePreset.id+"maxTokens"}
                      type="number"
                      className="llm-settings-input"
                      data-llm-field="maxTokens"
                      min={64}
                      max={32768}
                      step={64}
                      value={activePreset.maxTokens}
                      commit={n=>patchActivePreset({maxTokens:n})}
                    />
                  </label>

                  <label className="llm-settings-field">
                    <span>最大コンテキスト長（1024〜262144）</span>
                    <TokenField key={activePreset.id+"maxContextTokens"}
                      type="number"
                      className="llm-settings-input"
                      data-llm-field="maxContextTokens"
                      min={1024}
                      max={262144}
                      step={1024}
                      value={activePreset.maxContextTokens ?? 16384}
                      commit={n=>patchActivePreset({maxContextTokens:n})}
                    />
                  </label>
                </div>

                <label className="llm-settings-check">
                  <input
                    type="checkbox"
                    data-llm-field="stream"
                    checked={activePreset.stream}
                    onChange={(e) => patchActivePreset({ stream: e.target.checked })}
                  />
                  <span>ストリーミング応答を使用する</span>
                </label>

                <div className="llm-settings-row">
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--primary"
                    data-llm-test-btn
                    disabled={testingConn}
                    onClick={() => void handleTestConnection()}
                  >
                    {testingConn ? '接続テスト中…' : '接続テスト'}
                  </button>
                  {testResult ? (
                    <span
                      role="status"
                      data-llm-test-result
                      className={testResult.ok ? 'llm-settings-status' : 'llm-settings-error'}
                    >
                      {testResult.message}
                    </span>
                  ) : null}
                </div>

                {testResult && testResult.models.length > 0 ? (
                  <label className="llm-settings-field">
                    <span>取得したモデルから選択</span>
                    <select
                      className="llm-settings-select"
                      data-llm-models-select
                      value={testResult.models.includes(activePreset.model) ? activePreset.model : ''}
                      onChange={(e) => {
                        if (e.target.value) patchActivePreset({ model: e.target.value });
                      }}
                    >
                      <option value="">モデルを選択…</option>
                      {testResult.models.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>

              {/* APIキー安全管理セクション */}
              <div className="llm-settings-card" data-vault-section>
                <div className="llm-settings-section-title">
                  <span>APIキー安全管理</span>
                  <span className={vaultBadgeClass} data-vault-status>
                    {vaultStatusLabel}
                  </span>
                </div>

                <div className="llm-vault-notice">
                  APIキーは端末内の専用領域のみで扱い、.byobu・制作バックアップ・.charx には一切含まれません。
                </div>

                <div className="llm-settings-field">
                  <span><label htmlFor={fieldInputId}>このプリセットのAPIキー（ローカルLLMでは空欄可）</label></span>
                  <div className="llm-settings-row">
                    <input id={fieldInputId}
                      type={showApiKey ? 'text' : 'password'}
                      className="llm-settings-input"
                      style={{ flex: '1 1 220px' }}
                      data-vault-apikey-input
                      autoComplete="off"
                      spellCheck={false}
                      disabled={isLocked}
                      placeholder={isLocked ? '先にロックを解除してください' : 'sk-...'}
                      value={apiKeyDraft}
                      onChange={(e) => handleApiKeyChange(e.target.value)}
                    />
                    <button
                      type="button"
                      className="llm-settings-btn"
                      data-vault-toggle-key
                      aria-pressed={showApiKey}
                      onClick={() => setShowApiKey((v) => !v)}
                    >
                      {showApiKey ? '隠す' : '表示'}
                    </button>
                  </div>
                </div>

                {unboundLegacy ? (
                  <div className="llm-settings-error" role="status" data-vault-unbound-notice style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <span>
                      このプリセットには旧形式（接続先オリジン未紐付け）のAPIキーが保存されています。誤送信防止のため自動送信は停止中です。
                    </span>
                    <div className="llm-settings-row">
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--primary"
                        data-vault-bind-origin
                        disabled={!activeOrigin}
                        onClick={() => {
                          if (!activeOrigin) return;
                          if (bindSecretOrigin(activePreset.id, activeOrigin)) {
                            setApiKeyDraft(getSecret(activePreset.id, activeOrigin));
                            setVaultTick((t) => t + 1);
                            setVaultNotice(`APIキーを ${activeOrigin} へ紐付けました。永続化する場合は下の「パスフレーズで暗号化保存」を押してください。`);
                          }
                        }}
                      >
                        {activeOrigin ? `現在の接続先（${activeOrigin}）へ紐付ける` : '接続先URLを入力してください'}
                      </button>
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--danger"
                        onClick={() => {
                          deleteSecret(activePreset.id);
                          setApiKeyDraft('');
                          setVaultTick((t) => t + 1);
                          setVaultNotice('旧形式のAPIキーを削除しました。');
                        }}
                      >
                        旧キーを削除
                      </button>
                    </div>
                  </div>
                ) : null}

                {vaultDirty ? (
                  <div className="llm-settings-error" role="status" data-vault-dirty-notice>
                    APIキーの変更はまだ暗号化保存されていません。再読み込み後も残すには、下の「パスフレーズで暗号化保存」を押してください。
                  </div>
                ) : null}

                {isLocked ? (
                  <form
                    className="llm-settings-row"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!vaultBusy) void handleUnlockVault();
                    }}
                  >
                    <input
                      type="password"
                      className="llm-settings-input"
                      style={{ flex: '1 1 220px' }}
                      data-vault-unlock-passphrase
                      autoComplete="off"
                      placeholder="暗号化パスフレーズを入力"
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="llm-settings-btn llm-settings-btn--primary"
                      data-vault-unlock-btn
                      disabled={vaultBusy}
                    >
                      ロック解除
                    </button>
                  </form>
                ) : (
                  <>
                    <form
                      className="llm-settings-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!vaultBusy) void handleSaveEncryptedVault();
                      }}
                    >
                      <input
                        type="password"
                        className="llm-settings-input"
                        style={{ flex: '1 1 220px' }}
                        data-vault-save-passphrase
                        autoComplete="off"
                        placeholder="暗号化パスフレーズ（4文字以上）"
                        value={passphrase}
                        onChange={(e) => setPassphrase(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="llm-settings-btn llm-settings-btn--primary"
                        data-vault-save-btn
                        disabled={vaultBusy}
                      >
                        パスフレーズで暗号化保存
                      </button>
                    </form>
                    <div className="llm-settings-row">
                      <button
                        type="button"
                        className="llm-settings-btn"
                        data-vault-lock-btn
                        disabled={!encrypted || vaultBusy}
                        onClick={handleLockVault}
                      >
                        ロック
                      </button>
                      <button
                        type="button"
                        className="llm-settings-btn llm-settings-btn--danger"
                        data-vault-destroy-btn
                        disabled={vaultBusy}
                        onClick={handleDestroyVault}
                      >
                        暗号化データを完全消去
                      </button>
                    </div>
                  </>
                )}

                {vaultNotice ? (
                  <div role="status" className="llm-settings-status" data-vault-notice>
                    {vaultNotice}
                  </div>
                ) : null}
                {vaultError ? (
                  <div role="alert" className="llm-settings-error" data-vault-error>
                    {vaultError}
                  </div>
                ) : null}
              </div>
            </div>
          )}

          {activeTab === 'prompts' && (
            <div role="tabpanel" id="llm-panel-prompts" aria-labelledby="llm-tab-prompts" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="llm-settings-card">
                <label className="llm-settings-check">
                  <input
                    type="checkbox"
                    data-llm-stage-tag-guide
                    checked={llmConfig.stageTagGuide}
                    onChange={(e) => commitConfig({ ...llmConfig, stageTagGuide: e.target.checked })}
                  />
                  <span>舞台の登場人物・表情ガイドを自動付与する</span>
                </label>

                <label className="llm-settings-check">
                  <input
                    type="checkbox"
                    data-llm-script-context
                    checked={llmConfig.scriptContext !== false}
                    onChange={(e) => commitConfig({ ...llmConfig, scriptContext: e.target.checked })}
                  />
                  <span>新しいチャットを始めるとき、その時点の台本の本文を渡す</span>
                </label>

                <label className="llm-settings-check">
                  <input
                    type="checkbox"
                    data-llm-include-card-prompt
                    checked={activePreset.includeCardPrompt !== false}
                    onChange={(e) => patchActivePreset({ includeCardPrompt: e.target.checked })}
                  />
                  <span>カードの説明・PHI をプロンプトに含める（RisuAI互換）</span>
                </label>

                <label className="llm-settings-field">
                  <span>システムプロンプト</span>
                  <textarea
                    className="llm-settings-textarea"
                    data-llm-system-prompt
                    rows={5}
                    value={activePreset.systemPrompt}
                    onChange={(e) => patchActivePreset({ systemPrompt: e.target.value })}
                  />
                </label>
              </div>

              <div className="llm-settings-card">
                <div className="llm-settings-section-title">
                  <span>間に挟めるプロンプト枠</span>
                  <button
                    type="button"
                    className="llm-settings-btn"
                    data-llm-add-slot
                    onClick={handleAddPromptSlot}
                  >
                    ＋ 枠を追加
                  </button>
                </div>
                <p className="llm-settings-help">
                  システムプロンプト直後や会話履歴の直前に、世界観・口調・記憶メモなどの追加枠を自由に差し込めます。
                </p>

                {activePreset.customPrompts.length === 0 ? (
                  <p className="llm-settings-help">まだ追加枠はありません。「＋ 枠を追加」から作成できます。</p>
                ) : (
                  activePreset.customPrompts.map((slot, index) => (
                    <div key={slot.id} className="llm-slot-card" data-llm-prompt-slot={slot.id}>
                      <div className="llm-slot-head">
                        <input
                          type="text"
                          className="llm-settings-input llm-slot-label-input"
                          aria-label="枠ラベル"
                          data-llm-slot-label
                          value={slot.label}
                          onChange={(e) => patchPromptSlot(slot.id, { label: e.target.value })}
                        />
                        <label className="llm-settings-check">
                          <input
                            type="checkbox"
                            data-llm-slot-enabled
                            checked={slot.enabled}
                            onChange={(e) => patchPromptSlot(slot.id, { enabled: e.target.checked })}
                          />
                          <span>有効</span>
                        </label>
                      </div>

                      <div className="llm-slot-controls">
                        <select
                          className="llm-settings-select"
                          aria-label="ロール"
                          data-llm-slot-role
                          value={slot.role}
                          onChange={(e) => patchPromptSlot(slot.id, { role: e.target.value as PromptSlotRole })}
                        >
                          <option value="system">system</option>
                          <option value="user">user</option>
                          <option value="assistant">assistant</option>
                        </select>

                        <select
                          className="llm-settings-select"
                          aria-label="挿入位置"
                          data-llm-slot-position
                          value={slot.position}
                          onChange={(e) => patchPromptSlot(slot.id, { position: e.target.value as PromptSlotPosition })}
                        >
                          <option value="after_system">システム直後</option>
                          <option value="before_history">履歴直前</option>
                        </select>

                        <button
                          type="button"
                          className="llm-settings-btn"
                          aria-label="上へ移動"
                          data-llm-slot-up
                          disabled={index === 0}
                          onClick={() => movePromptSlot(index, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="llm-settings-btn"
                          aria-label="下へ移動"
                          data-llm-slot-down
                          disabled={index === activePreset.customPrompts.length - 1}
                          onClick={() => movePromptSlot(index, 1)}
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          className="llm-settings-btn llm-settings-btn--danger"
                          data-llm-slot-delete
                          onClick={() => deletePromptSlot(slot.id)}
                        >
                          削除
                        </button>
                      </div>

                      <textarea
                        className="llm-settings-textarea"
                        aria-label="プロンプト本文"
                        data-llm-slot-content
                        rows={3}
                        placeholder="ここに挿入する指示や設定を入力…"
                        value={slot.content}
                        onChange={(e) => patchPromptSlot(slot.id, { content: e.target.value })}
                      />
                    </div>
                  ))
                )}
              </div>

              <div className="llm-settings-card">
                <label className="llm-settings-field">
                  <span>PHI（Post-History Instructions）</span>
                  <p className="llm-settings-help">
                    会話履歴の末尾・ユーザー発言の直後に差し込まれる指示枠です。
                  </p>
                  <textarea
                    className="llm-settings-textarea"
                    data-llm-phi-prompt
                    rows={4}
                    placeholder="例：日本語の小説調を維持し、1回の応答は3〜5文程度に収めてください。"
                    value={activePreset.phiPrompt}
                    onChange={(e) => patchActivePreset({ phiPrompt: e.target.value })}
                  />
                </label>
              </div>
            </div>
          )}

          {activeTab === 'persona' && <PersonaTabPanel />}
          {activeTab === 'lorebook' && <LorebookTabPanel />}
          {activeTab === 'regex' && <RegexTabPanel />}
          {activeTab === 'memory' && <MemoryTabPanel key={sessionId} />}

          {activeTab === 'typography' && (
            <div role="tabpanel" id="llm-panel-typography" aria-labelledby="llm-tab-typography" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="llm-settings-card">
                <div className="llm-settings-section-title">
                  <span>本文フォント・文字サイズ・行間</span>
                  <button
                    type="button"
                    className="llm-settings-btn"
                    data-typo-reset
                    onClick={() => updateTypography({ ...DEFAULT_TYPOGRAPHY })}
                  >
                    既定に戻す
                  </button>
                </div>

                <div className="llm-typo-presets" data-typo-font-presets>
                  {FONT_PRESETS.map((fp) => (
                    <button
                      key={fp.label}
                      type="button"
                      className="llm-settings-btn"
                      data-typo-font-preset={fp.label}
                      aria-pressed={typography.fontFamily === fp.value}
                      onClick={() => updateTypography({ ...typography, fontFamily: fp.value })}
                    >
                      {fp.label}
                    </button>
                  ))}
                </div>

                <label className="llm-settings-field">
                  <span>カスタムフォント名（CSS font-family）</span>
                  <input
                    type="text"
                    className="llm-settings-input"
                    data-typo-font-custom
                    placeholder='例: "Noto Serif JP", serif（空欄で既定）'
                    value={typography.fontFamily}
                    onChange={(e) => updateTypography({ ...typography, fontFamily: e.target.value })}
                  />
                </label>

                <label className="llm-settings-field">
                  <div className="llm-settings-field-head">
                    <span>文字サイズ（12px〜24px）</span>
                    <span className="llm-settings-value" data-typo-font-size-readout>
                      {typography.fontSize}px
                    </span>
                  </div>
                  <RangeInput
                    min={12}
                    max={24}
                    step={1}
                    data-typo-font-size
                    value={typography.fontSize}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        updateTypography({ ...typography, fontSize: Math.max(12, Math.min(24, Math.round(v))) });
                      }
                    }}
                  />
                </label>

                <label className="llm-settings-field">
                  <div className="llm-settings-field-head">
                    <span>行間（1.2〜2.4）</span>
                    <span className="llm-settings-value" data-typo-line-height-readout>
                      {typography.lineHeight.toFixed(2)}
                    </span>
                  </div>
                  <RangeInput
                    min={1.2}
                    max={2.4}
                    step={0.05}
                    data-typo-line-height
                    value={typography.lineHeight}
                    onChange={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isFinite(v)) {
                        updateTypography({
                          ...typography,
                          lineHeight: Math.max(1.2, Math.min(2.4, Math.round(v * 100) / 100)),
                        });
                      }
                    }}
                  />
                </label>
              </div>

              <div className="llm-settings-card">
                <div className="llm-settings-section-title">ライブプレビュー</div>
                <div
                  className="llm-typo-preview"
                  data-typo-preview
                  style={{
                    fontFamily: typography.fontFamily || undefined,
                    fontSize: `${typography.fontSize}px`,
                    lineHeight: typography.lineHeight,
                  }}
                >
                  <p>時計塔の針が、六時の一分前で止まっていた。</p>
                  <p>「ほら、耳を澄ませて。まだ歯車の音が聞こえるよ」</p>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </FloatingPane>
  );
};

export default LlmSettingsModal;

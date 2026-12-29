import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useViewerStore } from '../store/useViewerStore';
import {
  MAX_BYOBU_ENGINE_LUA_BYTES,
  type ByobuEngineManifest,
} from '../core/interactiveBoard';
import {
  ENGINE_TEMPLATES,
  extractAssetHintsFromLua,
  matchAssetPattern,
} from '../core/byobuEngineTemplates';
import {
  deterministicRngSeed,
  type EngineCallResult,
  type EngineHookName,
  type FufHookName,
} from '../core/byobuEngineProtocol';
import { ByobuEngineClient } from '../core/byobuEngineClient';
import { motionNowByActor } from '../core/motionNow';
import { axesOnly } from '../core/appearance';

type TestHookChoice =
  | `native:${EngineHookName}`
  | `fuf:${FufHookName}`;

export interface WorldEngineEditorTabProps {
  workId: string;
  engineDraft: ByobuEngineManifest | null;
  setEngineDraft: React.Dispatch<React.SetStateAction<ByobuEngineManifest | null>>;
  allAssets: string[];
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}

export const WorldEngineEditorTab: React.FC<WorldEngineEditorTabProps> = ({
  workId,
  engineDraft,
  setEngineDraft,
  allAssets,
  onStatus,
  onError,
}) => {
  const engineConsentStatus = useViewerStore((s) => s.engineConsentStatus);
  const engineLogs = useViewerStore((s) => s.engineLogs);
  const engineError = useViewerStore((s) => s.engineError);
  const setEngineConsent = useViewerStore((s) => s.setEngineConsent);
  const worldAxesState = useViewerStore((s) => s.worldAxesState);
  const worldAxesPreview = useViewerStore((s) => s.worldAxesPreview);
  const worldLocationId = useViewerStore((s) => s.worldLocationId);
  const worldFlags = useViewerStore((s) => s.worldFlags);
  const worldStatusOverrides = useViewerStore((s) => s.worldStatusOverrides);
  const worldVars = useViewerStore((s) => s.worldVars);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewClientRef = useRef<ByobuEngineClient | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      previewClientRef.current?.dispose();
      previewClientRef.current = null;
    };
  }, []);
  const [assetPick, setAssetPick] = useState('');
  const [assetPattern, setAssetPattern] = useState('');
  const [testHook, setTestHook] = useState<TestHookChoice>('native:init');
  const [testInput, setTestInput] = useState('テスト発話');
  const [testDraft, setTestDraft] = useState('');
  const [testRunning, setTestRunning] = useState(false);
  const [testResult, setTestResult] = useState<EngineCallResult | null>(null);

  const luaText = engineDraft?.lua ?? '';
  const luaBytes = useMemo(() => new TextEncoder().encode(luaText).byteLength, [luaText]);
  const luaOverLimit = luaBytes > MAX_BYOBU_ENGINE_LUA_BYTES;

  const ensureEnabled = (initialLua?: string) => {
    setEngineDraft((prev) => ({
      api: 1,
      lua: initialLua ?? prev?.lua ?? ENGINE_TEMPLATES[0].lua,
      ...(prev?.assets?.length ? { assets: prev.assets } : {}),
    }));
  };

  const handleLoadLuaFile = async (file: File | null) => {
    if (!file) return;
    onError('');
    onStatus('');
    if (file.size > MAX_BYOBU_ENGINE_LUA_BYTES) {
      onError(`Lua ファイルが大きすぎます（上限 ${(MAX_BYOBU_ENGINE_LUA_BYTES / 1024).toFixed(0)} KB）。`);
      return;
    }
    try {
      const text = await file.text();
      if (new TextEncoder().encode(text).byteLength > MAX_BYOBU_ENGINE_LUA_BYTES) {
        onError(`Lua コードが上限（${(MAX_BYOBU_ENGINE_LUA_BYTES / 1024).toFixed(0)} KB）を超えています。`);
        return;
      }
      ensureEnabled(text);
      onStatus(`Lua ファイル「${file.name}」を読み込みました（上部の「保存」で作品へ反映されます）。`);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Lua ファイルの読み込みに失敗しました。');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAutoDetectAssets = () => {
    if (!engineDraft) return;
    const detected = extractAssetHintsFromLua(engineDraft.lua, allAssets);
    if (detected.length === 0) {
      onStatus('Lua コード内から作品素材と一致するファイル名が見つかりませんでした。');
      return;
    }
    const merged = Array.from(new Set([...(engineDraft.assets ?? []), ...detected]));
    setEngineDraft({ ...engineDraft, assets: merged });
    onStatus(`${detected.length} 件の参照素材候補を保護・同梱リストへ追加しました。`);
  };

  const handleAddAsset = () => {
    const clean = assetPick.trim();
    if (!clean || !engineDraft) return;
    const prev = engineDraft.assets ?? [];
    if (prev.includes(clean)) return;
    setEngineDraft({ ...engineDraft, assets: [...prev, clean] });
    setAssetPick('');
  };

  const handleAddAssetPattern = () => {
    if (!engineDraft || !assetPattern.trim()) return;
    const matched = matchAssetPattern(assetPattern, allAssets);
    if (matched.length === 0) {
      onStatus(`パターン「${assetPattern.trim()}」に一致する作品素材はありませんでした。`);
      return;
    }
    const merged = Array.from(new Set([...(engineDraft.assets ?? []), ...matched]));
    setEngineDraft({ ...engineDraft, assets: merged });
    setAssetPattern('');
    onStatus(`パターン一致で ${matched.length} 件の素材を保護・同梱リストへ追加しました。`);
  };

  const handleRemoveAsset = (name: string) => {
    if (!engineDraft) return;
    const next = (engineDraft.assets ?? []).filter((x) => x !== name);
    setEngineDraft({
      api: 1,
      lua: engineDraft.lua,
      ...(next.length > 0 ? { assets: next } : {}),
    });
  };

  const handleTestRun = async () => {
    if (!engineDraft?.lua.trim()) {
      onError('テスト実行する Lua コードを入力してください。');
      return;
    }
    if (luaOverLimit) {
      onError(`Lua コードが上限（${(MAX_BYOBU_ENGINE_LUA_BYTES / 1024).toFixed(0)} KB）を超えています。`);
      return;
    }
    onError('');
    onStatus('');
    setTestRunning(true);
    setTestResult(null);
    try {
      if (!previewClientRef.current) previewClientRef.current = new ByobuEngineClient();
      const client = previewClientRef.current;
      const loaded = await client.ensureLoaded(`${workId}:preview`, engineDraft.lua, allAssets);
      if (!mountedRef.current) return;
      if (!loaded.ok) {
        setTestResult({ ok: false, error: loaded.error, logs: [], elapsedMs: 0 });
        return;
      }

      if (testHook.startsWith('native:')) {
        const hookName = testHook.slice(7) as EngineHookName;
        const ctx = {
          api: 1 as const,
          surface: 'stage',
          state: {
            axes: axesOnly(worldAxesState),
            location: worldLocationId,
            flags: { ...worldFlags },
            stats: { ...worldStatusOverrides },
            vars: { ...worldVars },
            motion: motionNowByActor(useViewerStore.getState().worldMotions),
          },
          pending: { ...worldAxesPreview },
          text: testInput,
          event: hookName,
          seed: deterministicRngSeed(0, 0, 0),
        };
        const res =
          hookName === 'on_button'
            ? await client.callHook(hookName, ctx, testInput || 'test_btn')
            : hookName === 'on_select'
              ? await client.callHook(hookName, ctx, testInput.split(':')[0] || 'axis', testInput.split(':')[1] || 'opt')
              : hookName === 'confirm'
                ? await client.callHook(hookName, ctx, worldAxesPreview)
                : await client.callHook(hookName, ctx);
        if (mountedRef.current) setTestResult(res);
      } else {
        const hookName = testHook.slice(4) as FufHookName;
        const stringVars: Record<string, string> = {};
        for (const [k, v] of Object.entries(worldVars)) {
          if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
            stringVars[k] = String(v);
          }
        }
        const res = await client.callFufHook(hookName, {
          vars: stringVars,
          messages: [{ role: 'char', data: testInput }],
          buttonCode: testInput || 'test_code',
          draft: testDraft,
          seed: deterministicRngSeed(0, 0, 0),
        });
        if (mountedRef.current) setTestResult(res);
      }
    } catch (e) {
      if (mountedRef.current) {
        setTestResult({
          ok: false,
          error: e instanceof Error ? e.message : 'テスト実行に失敗しました。',
          logs: [],
          elapsedMs: 0,
        });
      }
    } finally {
      if (mountedRef.current) setTestRunning(false);
    }
  };

  return (
    <div data-world-engine-tab style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="llm-settings-section-title">
          <span>Lua 5.4 カスタムエンジン（byobuEngine v1）</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {engineDraft ? (
              <button
                type="button"
                className="llm-settings-btn llm-settings-btn--danger"
                data-engine-disable
                onClick={() => {
                  if (window.confirm('この作品から Lua エンジン設定を外しますか？（「保存」で確定します）')) {
                    setEngineDraft(null);
                    setTestResult(null);
                  }
                }}
              >
                エンジンを無効化
              </button>
            ) : (
              <button
                type="button"
                className="llm-settings-btn llm-settings-btn--primary"
                data-engine-enable
                onClick={() => ensureEnabled()}
              >
                ＋ エンジンを有効化
              </button>
            )}
          </div>
        </div>

        <p className="llm-settings-help" style={{ margin: 0 }}>
          隔離された Web Worker（<code>wasmoon</code> Lua 5.4・ネットワーク不可・os/io/debug 除去・50ms/20万命令上限）で動作します。
          この端末での実行許可は作品ごとにローカル保存され、書き出しには含まれません。
        </p>

        <div className="llm-settings-row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--fuf-prose)' }}>
            この端末での実行許可：
            <strong>
              {engineConsentStatus === 'granted'
                ? '許可済み'
                : engineConsentStatus === 'denied'
                  ? '無効化中'
                  : engineConsentStatus === 'prompt'
                    ? '未確認（既定OFF）'
                    : 'エンジン未登録'}
            </strong>
          </span>
          {engineConsentStatus === 'none' ? (
            <span style={{ fontSize: 11.5, color: 'var(--fuf-prose)' }}>
              （上部の「保存」でエンジンを保存した後に許可できます）
            </span>
          ) : engineConsentStatus !== 'granted' ? (
            <button
              type="button"
              className="llm-settings-btn"
              data-engine-tab-grant
              onClick={() => void setEngineConsent(workId, true)}
            >
              ✔ この端末で許可する
            </button>
          ) : (
            <button
              type="button"
              className="llm-settings-btn"
              data-engine-tab-revoke
              onClick={() => void setEngineConsent(workId, false)}
            >
              ✕ 許可を取り消す
            </button>
          )}
        </div>
      </div>

      {engineDraft ? (
        <>
          <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="llm-settings-section-title" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span>Lua スクリプト</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {ENGINE_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    className="llm-settings-btn"
                    data-engine-template={tpl.id}
                    title={tpl.description}
                    onClick={() => {
                      if (
                        engineDraft.lua.trim() &&
                        !window.confirm(`現在の Lua コードをテンプレート「${tpl.label}」で置き換えますか？`)
                      ) {
                        return;
                      }
                      setEngineDraft({ ...engineDraft, lua: tpl.lua });
                      onStatus(`テンプレート「${tpl.label}」を挿入しました。`);
                    }}
                  >
                    📄 {tpl.id === 'scene_composer' ? '行為シーン・コンポーザ' : 'FUF互換スターター'}
                  </button>
                ))}
                <button
                  type="button"
                  className="llm-settings-btn"
                  data-engine-load-lua
                  onClick={() => fileInputRef.current?.click()}
                >
                  📁 .lua 読込
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".lua,.txt,text/plain"
                  hidden
                  onChange={(e) => void handleLoadLuaFile(e.target.files?.[0] ?? null)}
                />
              </div>
            </div>

            <textarea
              className="llm-settings-textarea"
              data-engine-lua-editor
              rows={12}
              spellCheck={false}
              style={{ fontFamily: 'monospace', fontSize: 12, lineHeight: 1.5 }}
              value={engineDraft.lua}
              onChange={(e) => setEngineDraft({ ...engineDraft, lua: e.target.value })}
            />
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 11.5,
                color: luaOverLimit ? '#ff8b8b' : 'var(--fuf-prose)',
              }}
            >
              <span>
                公開 API：<code>host.assetExists</code> / <code>host.log</code> / <code>host.rng</code> ＋ FUF 9関数
              </span>
              <span>
                {(luaBytes / 1024).toFixed(1)} KB / {(MAX_BYOBU_ENGINE_LUA_BYTES / 1024).toFixed(0)} KB
              </span>
            </div>
          </div>

          <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="llm-settings-section-title" style={{ flexWrap: 'wrap', gap: 6 }}>
              <span>参照素材（ゴミ箱保護・鑑賞版同梱：{(engineDraft.assets ?? []).length} 件）</span>
              <button
                type="button"
                className="llm-settings-btn"
                data-engine-scan-assets
                onClick={handleAutoDetectAssets}
              >
                🔍 Lua から自動検出
              </button>
            </div>
            <div className="llm-settings-row">
              <select
                className="llm-settings-select"
                value={assetPick}
                onChange={(e) => setAssetPick(e.target.value)}
                style={{ flex: 1 }}
              >
                <option value="">（作品素材から選んで追加）</option>
                {allAssets.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <button type="button" className="llm-settings-btn" disabled={!assetPick} onClick={handleAddAsset}>
                ＋ 追加
              </button>
            </div>
            <div className="llm-settings-row">
              <input
                type="text"
                className="llm-settings-input"
                data-engine-asset-pattern
                style={{ flex: 1 }}
                placeholder="ワイルドカード一括追加（例：yantar_*_act_*）"
                value={assetPattern}
                onChange={(e) => setAssetPattern(e.target.value)}
              />
              <button
                type="button"
                className="llm-settings-btn"
                data-engine-add-pattern
                disabled={!assetPattern.trim()}
                onClick={handleAddAssetPattern}
              >
                ＋ パターン追加
              </button>
            </div>
            {(engineDraft.assets ?? []).length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(engineDraft.assets ?? []).map((name) => (
                  <span
                    key={name}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '3px 8px',
                      borderRadius: 999,
                      fontSize: 12,
                      background: 'var(--fuf-surface2)',
                      border: '1px solid var(--fuf-border)',
                    }}
                  >
                    <span>{name}</span>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      style={{ padding: '0 4px', fontSize: 11 }}
                      onClick={() => handleRemoveAsset(name)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="llm-settings-section-title">
              <span>サンドボックス・テスト実行</span>
            </div>
            <div className="llm-settings-row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <select
                className="llm-settings-select"
                data-engine-test-hook
                value={testHook}
                onChange={(e) => setTestHook(e.target.value as TestHookChoice)}
              >
                <option value="native:init">init(ctx)</option>
                <option value="native:on_input">on_input(ctx)</option>
                <option value="native:on_reply">on_reply(ctx)</option>
                <option value="native:ui">ui(ctx)</option>
                <option value="native:on_select">on_select(ctx, axis, opt)</option>
                <option value="native:confirm">confirm(ctx, pending)</option>
                <option value="native:on_button">on_button(ctx, id)</option>
                <option value="native:image">image(ctx)</option>
                <option value="fuf:onStart">FUF: onStart(tid)</option>
                <option value="fuf:onInput">FUF: onInput(tid)</option>
                <option value="fuf:onOutput">FUF: onOutput(tid)</option>
                <option value="fuf:onButtonClick">FUF: onButtonClick(tid, code, draft)</option>
              </select>
              <input
                type="text"
                className="llm-settings-input"
                style={{ flex: '1 1 160px' }}
                placeholder={
                  testHook === 'native:on_select'
                    ? '軸ID:選択肢ID（例：weather:sun）'
                    : 'テスト入力テキスト / ボタンID'
                }
                value={testInput}
                onChange={(e) => setTestInput(e.target.value)}
              />
              {testHook === 'fuf:onButtonClick' ? (
                <input
                  type="text"
                  className="llm-settings-input"
                  data-engine-test-draft
                  style={{ flex: '1 1 140px' }}
                  placeholder="第3引数 draft（任意）"
                  value={testDraft}
                  onChange={(e) => setTestDraft(e.target.value)}
                />
              ) : null}
              <button
                type="button"
                className="llm-settings-btn llm-settings-btn--primary"
                data-engine-test-run
                disabled={testRunning || luaOverLimit}
                onClick={() => void handleTestRun()}
              >
                {testRunning ? '実行中…' : '▶ テスト実行'}
              </button>
            </div>

            {testResult ? (
              <div
                data-engine-test-output
                style={{
                  padding: '8px 10px',
                  borderRadius: 8,
                  background: 'var(--fuf-surface2)',
                  border: `1px solid ${testResult.ok ? 'var(--fuf-border)' : '#ff6b6b'}`,
                  fontSize: 12,
                  fontFamily: 'monospace',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-word',
                  maxHeight: 200,
                  overflowY: 'auto',
                }}
              >
                {testResult.ok
                  ? `✔ OK (${testResult.elapsedMs.toFixed(1)}ms, handled=${testResult.handled})\n${JSON.stringify(
                      {
                        text: testResult.text,
                        statePatch: testResult.statePatch,
                        pendingPatch: testResult.pendingPatch,
                        ui: testResult.ui,
                        image: testResult.image,
                        send: testResult.send,
                        clearPending: testResult.clearPending,
                        fufVars: testResult.fufVars,
                        fufEvents: testResult.fufEvents,
                        logs: testResult.logs,
                      },
                      null,
                      2,
                    )}`
                  : `✖ ERROR (${testResult.elapsedMs.toFixed(1)}ms): ${testResult.error}${
                      testResult.logs.length ? `\nlogs:\n${testResult.logs.join('\n')}` : ''
                    }`}
              </div>
            ) : null}

            {engineError || engineLogs.length > 0 ? (
              <div style={{ fontSize: 11.5, color: 'var(--fuf-prose)' }}>
                {engineError ? <div className="llm-settings-error">直近の実行エラー：{engineError}</div> : null}
                {engineLogs.length > 0 ? (
                  <details>
                    <summary>セッション実行ログ（{engineLogs.length} 件）</summary>
                    <pre style={{ margin: '4px 0 0', fontSize: 11, whiteSpace: 'pre-wrap' }}>
                      {engineLogs.slice(-30).join('\n')}
                    </pre>
                  </details>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
};

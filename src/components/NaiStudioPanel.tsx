import React, { useMemo, useRef, useState } from 'react';
import { NaiImagePanel, type NaiReferenceDraft, type NaiSource } from './NaiImagePanel';
import { hasNaiEconomy, NAI_ECONOMY_STEPS } from '../core/naiImages';
import { db } from '../db/database';
import {
  fetchNovelAiSubscription,
  isNovelAiOpusFreeEligible,
  isNovelAiV5Model,
  NAI_SAMPLERS,
  normalizeNovelAiDims,
  type NaiCharacterInput,
  type NovelAiSubscriptionInfo,
} from '../core/imageGenClient';
import { loadImageGenConfig } from '../core/imageGenConfig';
import { t, useLanguage } from '../i18n/runtime';
import {
  buildSpliced,
  parseNaiPng,
  spliceBeforeCursor,
  splitAppearance,
  splitAt,
  tagList,
  type NaiCharPrompt,
  type NaiParseResult,
} from '../core/naiAppearance';

export type NaiCharacterDraft = {
  uid: string;
  caption: string;
  negative: string;
  center: { x: number; y: number };
  activeTab: 'pos' | 'neg';
  cursor: number;
};

export type NaiStudioState = {
  characters: NaiCharacterDraft[];
  useCoords: boolean;
  steps: number;
  scale: number;
  cfgRescale: number;
  sampler: string;
  seedText: string;
  source: NaiSource | null;
  references: NaiReferenceDraft[];
};

export function createInitialNaiStudioState(): NaiStudioState {
  return {
    characters: [
      {
        uid: 'nai_char_1',
        caption: '',
        negative: '',
        center: { x: 0.5, y: 0.5 },
        activeTab: 'pos',
        cursor: 0,
      },
    ],
    useCoords: false,
    steps: 28,
    scale: 5.5,
    cfgRescale: 0,
    sampler: 'k_euler_ancestral',
    seedText: '',
    source: null,
    references: [],
  };
}

export function toNaiCharacterInputs(chars: ReadonlyArray<NaiCharacterDraft>): NaiCharacterInput[] {
  return chars.map((c) => ({
    caption: c.caption,
    negative: c.negative,
    centers: [c.center],
  }));
}

const GRID_COORDS = [0.1, 0.3, 0.5, 0.7, 0.9] as const;
const COL_LABELS = ['A', 'B', 'C', 'D', 'E'] as const;

function targetIndex(characters: NaiCharacterDraft[], target: string) {
  const index = characters.findIndex(c => `char:${c.uid}` === target);
  return index >= 0 && characters.some((c,i) => i !== index && `char:${c.uid}` === target) ? -1 : index;
}

// Not from the start again after a reload: some of them may have been kept.
let naiCharUidSeq = Date.now();

export const NaiStudioPanel: React.FC<{
  cartridgeId: string;
  baseUrl: string;
  apiKey: string;
  /** Current NovelAI model id (optional; falls back to the saved active preset). */
  model?: string;
  /** V5 Full only: the lighter model. */
  economy?: boolean;
  setEconomy?: (on: boolean) => void;
  refreshTick: number;
  workImages: string[];
  prompt: string;
  setPrompt: (v: string) => void;
  negativePrompt: string;
  setNegativePrompt: (v: string) => void;
  size: string;
  setSize: (v: string) => void;
  state: NaiStudioState;
  setState: React.Dispatch<React.SetStateAction<NaiStudioState>>;
  resolveHistoryDrag?: (historyId: string) => { blob: Blob; label: string } | null;
  onError: (msg: string) => void;
  onStatus: (msg: string) => void;
}> = ({
  cartridgeId,
  baseUrl,
  apiKey,
  model,
  economy = false,
  setEconomy,
  refreshTick,
  workImages,
  prompt,
  setPrompt,
  negativePrompt,
  setNegativePrompt,
  size,
  setSize,
  state,
  setState,
  resolveHistoryDrag,
  onError,
  onStatus,
}) => {
  const fieldInputId = React.useId();
  const canSave = hasNaiEconomy(model ?? ''), light = canSave && economy && !state.references.length;
  const [baseTab, setBaseTab] = useState<'pos' | 'neg'>('pos');
  const [baseCursor, setBaseCursor] = useState(0);
  useLanguage();
  const [subInfo, setSubInfo] = useState<NovelAiSubscriptionInfo | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subError, setSubError] = useState('');
  const subAbortRef = useRef<AbortController | null>(null);
  const subSeqRef = useRef(0);
  const subKeyRef = useRef('');

  const refreshSubscription = React.useCallback(async () => {
    const requestKey = `${baseUrl.trim()}\n${apiKey.trim()}`;
    subAbortRef.current?.abort();
    const seq = ++subSeqRef.current;
    if (!apiKey.trim() || !baseUrl.trim()) {
      subKeyRef.current = '';
      setSubInfo(null);
      setSubError('');
      setSubLoading(false);
      return;
    }
    // Switching account/key/endpoint must never show the previous account's
    // balance as current. Same-key refreshes keep the last snapshot visible
    // while loading so the timestamp can mark it as stale.
    if (subKeyRef.current !== requestKey) {
      subKeyRef.current = requestKey;
      setSubInfo(null);
    }
    const ac = new AbortController();
    subAbortRef.current = ac;
    setSubLoading(true);
    setSubError('');
    try {
      const info = await fetchNovelAiSubscription(baseUrl, apiKey, ac.signal);
      if (seq === subSeqRef.current && !ac.signal.aborted && subKeyRef.current === requestKey) {
        setSubInfo(info);
        setSubError('');
      }
    } catch (e) {
      if (seq === subSeqRef.current && !ac.signal.aborted && subKeyRef.current === requestKey) {
        const aborted = e instanceof DOMException && e.name === 'AbortError';
        if (!aborted) {
          // Keep the last successful snapshot (if any) and surface the error;
          // never replace known data with fake zeros.
          setSubError(e instanceof Error ? e.message : String(e));
        }
      }
    } finally {
      if (seq === subSeqRef.current) {
        setSubLoading(false);
        if (subAbortRef.current === ac) subAbortRef.current = null;
      }
    }
  }, [baseUrl, apiKey]);

  React.useEffect(() => {
    void refreshSubscription();
    return () => {
      subSeqRef.current += 1;
      subAbortRef.current?.abort();
    };
  }, [refreshSubscription, refreshTick]);

  // 外見差し込み＆通常メタデータ読込（NAI PNG）state
  const [spliceOpen, setSpliceOpen] = useState(false);
  const [pngCardMode, setPngCardMode] = useState<'splice' | 'import'>('splice');
  const [parsedSourceName, setParsedSourceName] = useState('');
  const [parsedMeta, setParsedMeta] = useState<Extract<NaiParseResult, { ok: true }> | null>(null);
  const [parsedChars, setParsedChars] = useState<NaiCharPrompt[]>([]);
  const [selectedSrcIdx, setSelectedSrcIdx] = useState(0);
  const [manualCutIdx, setManualCutIdx] = useState<number | null>(null);
  const [spliceTarget, setSpliceTarget] = useState<string>(() => state.characters.length ? `char:${state.characters[0].uid}` : 'base');
  const [optQuote, setOptQuote] = useState(false);
  const [optKeepState, setOptKeepState] = useState(true);
  const [optKeepComma, setOptKeepComma] = useState(true);
  // 取捨選択インポート options
  const [impBase, setImpBase] = useState(true);
  const [impNeg, setImpNeg] = useState(true);
  const [impChars, setImpChars] = useState(true);
  const [impCharMode, setImpCharMode] = useState<'replace' | 'append'>('replace');
  const [impSettings, setImpSettings] = useState(true);
  const [impSeed, setImpSeed] = useState(false);
  const [assetPick, setAssetPick] = useState('');
  const pngInputRef = useRef<HTMLInputElement>(null);

  const selectedSrcChar = parsedChars[selectedSrcIdx] ?? null;
  const srcSplit = useMemo(() => {
    if (!selectedSrcChar) return null;
    const auto = splitAppearance(selectedSrcChar.positive);
    if (manualCutIdx !== null) {
      const tags = auto.tags ?? tagList(selectedSrcChar.positive);
      return splitAt(tags, manualCutIdx);
    }
    return auto;
  }, [selectedSrcChar, manualCutIdx]);

  const parseBufferForSplice = async (
    buf: ArrayBuffer,
    label: string,
    preferredTarget?: string,
    preferredMode?: 'splice' | 'import',
  ) => {
    onError('');
    const res = parseNaiPng(buf);
    if (!res.ok) {
      onError(`NAI PNG 読込（${label}）: ${res.error}`);
      return;
    }
    setParsedMeta(res);
    setParsedSourceName(label);
    setSelectedSrcIdx(0);
    setManualCutIdx(null);
    setSpliceOpen(true);
    if (preferredTarget) setSpliceTarget(preferredTarget);
    if (preferredMode) setPngCardMode(preferredMode);

    if (res.chars.length === 0) {
      if (res.base.trim()) {
        setParsedChars([{ i: 0, positive: res.base, negative: res.negativeBase, centers: [] }]);
        onStatus(`「${label}」のメタデータを読み込みました（キャラ個別枠なし）。`);
      } else {
        setParsedChars([]);
        onError(`「${label}」にプロンプトが含まれていませんでした。`);
      }
      return;
    }
    setParsedChars(res.chars);
    onStatus(`「${label}」からメタデータ（キャラ ${res.chars.length} 人）を読み込みました。`);
  };

  const handlePngFile = async (
    file: File | null,
    preferredTarget?: string,
    preferredMode?: 'splice' | 'import',
  ) => {
    if (!file) return;
    if (file.size > 128 * 1024 * 1024) {
      onError('PNG ファイルが大きすぎます（上限 128MB）。');
      return;
    }
    const buf = await file.arrayBuffer();
    await parseBufferForSplice(buf, file.name, preferredTarget, preferredMode);
  };

  const handleDropEvent = (
    e: React.DragEvent,
    preferredTarget?: string,
    preferredMode?: 'splice' | 'import',
  ) => {
    const histId = e.dataTransfer.getData('application/x-byobu-gen-history');
    if (histId && resolveHistoryDrag) {
      const hit = resolveHistoryDrag(histId);
      if (hit) {
        e.preventDefault();
        void hit.blob.arrayBuffer().then((buf) => parseBufferForSplice(buf, hit.label, preferredTarget, preferredMode));
        return;
      }
    }
    const f = e.dataTransfer.files?.[0];
    if (f && /\.png$/i.test(f.name)) {
      e.preventDefault();
      void handlePngFile(f, preferredTarget, preferredMode);
    }
  };

  const applySelectiveImport = () => {
    if (!parsedMeta) return;
    onError('');
    const applied: string[] = [];
    if (impBase && parsedMeta.base) {
      setPrompt(parsedMeta.base);
      applied.push('ベースプロンプト');
    }
    if (impNeg) {
      setNegativePrompt(parsedMeta.negativeBase);
      applied.push('除外要素');
    }
    if (impChars && (parsedMeta.chars.length > 0 || impCharMode === 'replace')) {
      const incoming: NaiCharacterDraft[] = parsedMeta.chars.slice(0, 6).map((c) => ({
        uid: `nai_char_${naiCharUidSeq++}`,
        caption: c.positive,
        negative: c.negative,
        center: c.centers[0] ?? { x: 0.5, y: 0.5 },
        activeTab: 'pos',
        cursor: c.positive.length,
      }));
      setState((prev) => {
        const nextChars =
          impCharMode === 'replace'
            ? incoming
            : [...prev.characters, ...incoming].slice(0, 6);
        return {
          ...prev,
          characters: nextChars,
          ...(typeof parsedMeta.settings.useCoords === 'boolean' ? { useCoords: parsedMeta.settings.useCoords } : {}),
        };
      });
      // If replacement removes the selected character, the identity guard clears
      // the target. Do not implicitly redirect a character edit to the base.
      applied.push(`キャラクター(${impCharMode === 'replace' ? '置換' : '追加'})`);
    }
    if (impSettings) {
      const st = parsedMeta.settings;
      if (st.width && st.height) {
        const snapped = normalizeNovelAiDims(`${st.width}x${st.height}`);
        setSize(`${snapped.width}x${snapped.height}`);
      }
      setState((prev) => ({
        ...prev,
        ...(st.steps !== undefined ? { steps: Math.max(1, Math.min(50, Math.round(st.steps))) } : {}),
        ...(st.scale !== undefined ? { scale: Math.round(Math.max(1, Math.min(20, st.scale)) * 10) / 10 } : {}),
        ...(st.cfgRescale !== undefined ? { cfgRescale: Math.round(Math.max(0, Math.min(1, st.cfgRescale)) * 100) / 100 } : {}),
        ...(st.sampler ? { sampler: st.sampler } : {}),
      }));
      applied.push('生成設定');
    }
    if (impSeed && parsedMeta.settings.seed !== undefined) {
      setState((prev) => ({ ...prev, seedText: String(parsedMeta.settings.seed) }));
      applied.push('シード値');
    }
    if (applied.length === 0) {
      onError('読み込む項目を 1 つ以上チェックしてください。');
      return;
    }
    onStatus(`「${parsedSourceName}」から ${applied.join('・')} を読み込みました。`);
  };

  const handleLoadFromAsset = async (assetName: string) => {
    setAssetPick(assetName);
    if (!assetName) return;
    const rec = await db.assets.get([cartridgeId, assetName]);
    if (!rec?.blob) {
      onError(`素材「${assetName}」を読み込めませんでした。`);
      return;
    }
    const buf = await rec.blob.arrayBuffer();
    await parseBufferForSplice(buf, assetName);
  };

  const applySplice = (mode: 'cursor' | 'auto') => {
    if (!srcSplit) return;
    const sourceApp = srcSplit.appearance;
    if (!sourceApp.trim()) {
      onError('差し込む外見タグが空です。境界を調整してください。');
      return;
    }
    onError('');

    if (spliceTarget === 'base') {
      if (mode === 'cursor') {
        const res = spliceBeforeCursor(prompt, baseCursor, sourceApp, { quote: optQuote });
        if (!res.ok) {
          onError(res.error);
          return;
        }
        setPrompt(res.text);
        setBaseCursor(res.newCursor);
      } else {
        const tgt = splitAppearance(prompt);
        const res = buildSpliced(tgt, sourceApp, {
          quote: optQuote,
          keepState: optKeepState,
          keepTrailingComma: optKeepComma,
        });
        if (!res.ok) {
          onError(res.error);
          return;
        }
        setPrompt(res.text);
      }
      onStatus(`ベースプロンプトへ外見を差し込みました（${mode === 'cursor' ? 'カーソル前置換' : '外見自動置換'}）。`);
      return;
    }

    const idx = targetIndex(state.characters, spliceTarget);
    const targetChar = state.characters[idx];
    if (!targetChar) {
      onError('差し込み先のキャラクターが見つかりません。');
      return;
    }
    let nextText = targetChar.caption;
    let nextCursor = targetChar.cursor;
    if (mode === 'cursor') {
      const res = spliceBeforeCursor(targetChar.caption, targetChar.cursor, sourceApp, { quote: optQuote });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      nextText = res.text;
      nextCursor = res.newCursor;
    } else {
      const tgt = splitAppearance(targetChar.caption);
      const res = buildSpliced(tgt, sourceApp, {
        quote: optQuote,
        keepState: optKeepState,
        keepTrailingComma: optKeepComma,
      });
      if (!res.ok) {
        onError(res.error);
        return;
      }
      nextText = res.text;
      nextCursor = res.text.length;
    }
    setState((prev) => ({
      ...prev,
      characters: prev.characters.map((c, i) =>
        i === targetIndex(prev.characters, spliceTarget) ? { ...c, caption: nextText, cursor: nextCursor, activeTab: 'pos' } : c,
      ),
    }));
    onStatus(`キャラクター${idx + 1}へ外見を差し込みました（${mode === 'cursor' ? 'カーソル前置換' : '外見自動置換'}）。`);
  };

  const appendCharNegative = () => {
    if (!selectedSrcChar?.negative.trim()) return;
    const negToAdd = selectedSrcChar.negative.trim();
    if (spliceTarget === 'base') {
      setNegativePrompt(negativePrompt.trim() ? `${negativePrompt.trim()}, ${negToAdd}` : negToAdd);
      onStatus('ベース除外要素へネガティブを追記しました。');
      return;
    }
    const idx = targetIndex(state.characters, spliceTarget);
    if (!state.characters[idx]) return onError('差し込み先のキャラクターが見つかりません。');
    setState((prev) => ({
      ...prev,
      characters: prev.characters.map((c, i) =>
        i === targetIndex(prev.characters, spliceTarget) ? { ...c, negative: c.negative.trim() ? `${c.negative.trim()}, ${negToAdd}` : negToAdd } : c,
      ),
    }));
    onStatus(`キャラクター${idx + 1}の除外要素へ追記しました。`);
  };

  const addCharacter = () => {
    if (state.characters.length >= 6) return;
    const uid = `nai_char_${naiCharUidSeq++}`;
    setState((prev) => ({
      ...prev,
      characters: [
        ...prev.characters,
        { uid, caption: '', negative: '', center: { x: 0.5, y: 0.5 }, activeTab: 'pos', cursor: 0 },
      ],
    }));
  };

  const moveCharacter = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= state.characters.length) return;
    setState((prev) => {
      const arr = [...prev.characters];
      const [moved] = arr.splice(idx, 1);
      arr.splice(nextIdx, 0, moved);
      return { ...prev, characters: arr };
    });
  };

  React.useEffect(() => {
    if (spliceTarget.startsWith('char:') && targetIndex(state.characters, spliceTarget) < 0) setSpliceTarget('');
  }, [state.characters, spliceTarget]);

  const removeCharacter = (idx: number) => {
    setState((prev) => ({
      ...prev,
      characters: prev.characters.filter((_, i) => i !== idx),
    }));
  };

  const updateCharacter = (idx: number, patch: Partial<NaiCharacterDraft>) => {
    setState((prev) => ({
      ...prev,
      characters: prev.characters.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  };

  return (
    <div data-nai-studio-panel style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
      {/* 1. ベースプロンプト / 除外したい要素 タブ */}
      <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <div className="llm-settings-tabs" role="tablist" style={{ padding: 0, borderBottom: 'none' }}>
            <button
              type="button"
              role="tab"
              className="llm-settings-tab"
              data-nai-base-tab="pos"
              aria-selected={baseTab === 'pos'}
              onClick={() => setBaseTab('pos')}
            >
              ベースプロンプト
            </button>
            <button
              type="button"
              role="tab"
              className="llm-settings-tab"
              data-nai-base-tab="neg"
              aria-selected={baseTab === 'neg'}
              onClick={() => setBaseTab('neg')}
            >
              除外したい要素
            </button>
          </div>
          <select
            className="llm-settings-select"
            aria-label="NovelAI 画像サイズ"
            style={{ width: 'auto', fontSize: 12 }}
            value={size}
            onChange={(e) => setSize(e.target.value)}
          >
            {!['832x1216', '1216x832', '1024x1024', '768x1344', '1344x768'].includes(size) ? (
              <option value={size}>カスタム ({size})</option>
            ) : null}
            <option value="832x1216">縦長 (832×1216)</option>
            <option value="1216x832">横長 (1216×832)</option>
            <option value="1024x1024">正方形 (1024×1024)</option>
            <option value="768x1344">超縦長 (768×1344)</option>
            <option value="1344x768">ワイド (1344×768)</option>
          </select>
        </div>

        {baseTab === 'pos' ? (
          <textarea
            className="llm-settings-textarea"
            data-nai-base-prompt
            rows={5}
            placeholder="例: 1girl, masterpiece, best quality, very aesthetic, absurdres, plain white background"
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              setBaseCursor(e.target.selectionStart ?? e.target.value.length);
            }}
            onSelect={(e) => setBaseCursor(e.currentTarget.selectionStart ?? 0)}
            onKeyUp={(e) => setBaseCursor(e.currentTarget.selectionStart ?? 0)}
            onClick={(e) => setBaseCursor(e.currentTarget.selectionStart ?? 0)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => handleDropEvent(e, 'base', 'import')}
          />
        ) : (
          <textarea
            className="llm-settings-textarea"
            data-nai-base-negative
            rows={4}
            placeholder="除外したい要素（ネガティブプロンプト）"
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
          />
        )}
      </div>

      {/* 2. キャラクタープロンプト（複数キャラ＋おまかせ/カスタム位置） */}
      <div className="llm-settings-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
          <strong style={{ fontSize: 13 }}>キャラクタープロンプト（{state.characters.length} / 6）</strong>
          <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'inline-flex', gap: 2 }} role="group" aria-label="キャラクター位置モード">
              <button
                type="button"
                className={`llm-settings-btn${!state.useCoords ? ' llm-settings-btn--primary' : ''}`}
                data-nai-pos-mode="auto"
                aria-pressed={!state.useCoords}
                style={{ fontSize: 11, padding: '3px 8px' }}
                onClick={() => setState((prev) => ({ ...prev, useCoords: false }))}
              >
                AIにおまかせ
              </button>
              <button
                type="button"
                className={`llm-settings-btn${state.useCoords ? ' llm-settings-btn--primary' : ''}`}
                data-nai-pos-mode="custom"
                aria-pressed={state.useCoords}
                style={{ fontSize: 11, padding: '3px 8px' }}
                onClick={() => setState((prev) => ({ ...prev, useCoords: true }))}
              >
                カスタム
              </button>
            </div>
            <button
              type="button"
              className="llm-settings-btn"
              data-nai-add-char
              disabled={state.characters.length >= 6}
              style={{ fontSize: 12, padding: '3px 10px' }}
              onClick={addCharacter}
            >
              ＋ キャラ追加
            </button>
          </div>
        </div>

        {state.characters.length === 0 ? (
          <p className="llm-settings-help" style={{ margin: 0 }}>
            キャラクター個別プロンプトは未追加です。「＋ キャラ追加」で最大 6 人まで指定できます。
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {state.characters.map((ch, idx) => (
              <div
                key={ch.uid}
                data-nai-char-card={idx}
                style={{
                  border: '1px solid var(--fuf-border)',
                  borderRadius: 8,
                  padding: 8,
                  background: 'var(--fuf-surface2)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 }}>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 12, fontWeight: 700 }}>キャラクター {idx + 1}</span>
                    <button
                      type="button"
                      className={`llm-settings-btn${ch.activeTab === 'pos' ? ' llm-settings-btn--primary' : ''}`}
                      data-nai-char-tab="pos"
                      style={{ fontSize: 11, padding: '2px 8px' }}
                      onClick={() => updateCharacter(idx, { activeTab: 'pos' })}
                    >
                      プロンプト
                    </button>
                    <button
                      type="button"
                      className={`llm-settings-btn${ch.activeTab === 'neg' ? ' llm-settings-btn--primary' : ''}`}
                      data-nai-char-tab="neg"
                      style={{ fontSize: 11, padding: '2px 8px' }}
                      onClick={() => updateCharacter(idx, { activeTab: 'neg' })}
                    >
                      除外したい要素
                    </button>
                  </div>
                  <div style={{ display: 'inline-flex', gap: 4 }}>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      style={{ fontSize: 11, padding: '2px 6px' }}
                      disabled={idx === 0}
                      title="上へ移動"
                      onClick={() => moveCharacter(idx, -1)}
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="llm-settings-btn"
                      style={{ fontSize: 11, padding: '2px 6px' }}
                      disabled={idx === state.characters.length - 1}
                      title="下へ移動"
                      onClick={() => moveCharacter(idx, 1)}
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      className="llm-settings-btn llm-settings-btn--danger"
                      style={{ fontSize: 11, padding: '2px 6px' }}
                      title="キャラクターを削除"
                      onClick={() => removeCharacter(idx)}
                    >
                      削除
                    </button>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {ch.activeTab === 'pos' ? (
                      <textarea
                        className="llm-settings-textarea"
                        data-nai-char-prompt={idx}
                        rows={3}
                        placeholder="例: girl, silver hair, blue eyes, maid headdress, standing（NAI製PNGをここへドロップで外見差し込み可）"
                        value={ch.caption}
                        onChange={(e) =>
                          updateCharacter(idx, {
                            caption: e.target.value,
                            cursor: e.target.selectionStart ?? e.target.value.length,
                          })
                        }
                        onSelect={(e) => updateCharacter(idx, { cursor: e.currentTarget.selectionStart ?? 0 })}
                        onKeyUp={(e) => updateCharacter(idx, { cursor: e.currentTarget.selectionStart ?? 0 })}
                        onClick={(e) => updateCharacter(idx, { cursor: e.currentTarget.selectionStart ?? 0 })}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => handleDropEvent(e, `char:${ch.uid}`, 'splice')}
                      />
                    ) : (
                      <textarea
                        className="llm-settings-textarea"
                        data-nai-char-negative={idx}
                        rows={3}
                        placeholder="このキャラクターの除外したい要素"
                        value={ch.negative}
                        onChange={(e) => updateCharacter(idx, { negative: e.target.value })}
                      />
                    )}
                  </div>

                  {state.useCoords ? (
                    <div
                      data-nai-pos-grid={idx}
                      title={`カスタム位置 (${ch.center.x}, ${ch.center.y})`}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(5, 18px)',
                        gap: 2,
                        padding: 4,
                        border: '1px solid var(--fuf-border)',
                        borderRadius: 6,
                        background: 'var(--fuf-surface)',
                        flexShrink: 0,
                      }}
                    >
                      {GRID_COORDS.map((gy, row) =>
                        GRID_COORDS.map((gx, col) => {
                          const active = Math.abs(ch.center.x - gx) < 0.05 && Math.abs(ch.center.y - gy) < 0.05;
                          const label = `${COL_LABELS[col]}${row + 1}`;
                          return (
                            <button
                              key={label}
                              type="button"
                              aria-label={`キャラクター${idx + 1} 位置 ${label}`}
                              aria-pressed={active}
                              onClick={() => updateCharacter(idx, { center: { x: gx, y: gy } })}
                              style={{
                                width: 18,
                                height: 18,
                                padding: 0,
                                fontSize: 9,
                                borderRadius: 3,
                                border: `1px solid ${active ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                                background: active ? 'var(--fuf-accent)' : 'transparent',
                                color: active ? 'var(--fuf-surface)' : 'var(--fuf-muted)',
                                cursor: 'pointer',
                              }}
                            >
                              {active ? label : ''}
                            </button>
                          );
                        }),
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <NaiImagePanel model={model ?? ''} cartridgeId={cartridgeId} workImages={workImages} setSize={setSize} fromHistory={resolveHistoryDrag} onError={onError}
        source={state.source} setSource={(source) => setState((prev) => ({ ...prev, source }))}
        references={state.references} setReferences={(change) => setState((prev) => ({ ...prev, references: change(prev.references) }))} />

      {/* 3. NAI PNG 読込（通常メタデータ取捨選択 ＆ 外見差し込み） */}
      <div
        className="llm-settings-card"
        data-nai-appearance-splice
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => handleDropEvent(e)}
        style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}
      >
        <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, minWidth: 0 }}>
          <button
            type="button"
            className="llm-settings-btn"
            aria-expanded={spliceOpen}
            title={parsedSourceName || 'NAI PNG 読込・外見差し込み'}
            style={{
              fontSize: 12,
              padding: '4px 10px',
              maxWidth: '100%',
              minWidth: 0,
              flex: '1 1 200px',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textAlign: 'left',
            }}
            onClick={() => setSpliceOpen((v) => !v)}
          >
            🧩 NAI PNG 読込 / 外見差し込み{parsedSourceName ? `：${parsedSourceName}` : ''} {spliceOpen ? '▲' : '＋'}
          </button>
          <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
            <button
              type="button"
              className="llm-settings-btn"
              style={{ fontSize: 12, padding: '4px 8px' }}
              onClick={() => pngInputRef.current?.click()}
            >
              📂 PNG読込 / ドロップ
            </button>
            <input
              ref={pngInputRef}
              type="file"
              accept="image/png,.png"
              hidden
              onChange={(e) => {
                void handlePngFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        {spliceOpen ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
            <div className="llm-settings-tabs" role="tablist" style={{ padding: 0, borderBottom: 'none' }}>
              <button
                type="button"
                role="tab"
                className="llm-settings-tab"
                data-nai-png-mode="splice"
                aria-selected={pngCardMode === 'splice'}
                onClick={() => setPngCardMode('splice')}
              >
                ✂ 外見のみ差し込み
              </button>
              <button
                type="button"
                role="tab"
                className="llm-settings-tab"
                data-nai-png-mode="import"
                aria-selected={pngCardMode === 'import'}
                onClick={() => setPngCardMode('import')}
              >
                📥 通常読込（取捨選択）
              </button>
            </div>

            <div className="llm-settings-grid">
              <label className="llm-settings-field">
                <span>作品素材（PNG）から選ぶ</span>
                <select
                  className="llm-settings-select"
                  value={assetPick}
                  onChange={(e) => void handleLoadFromAsset(e.target.value)}
                >
                  <option value="">（選択してください）</option>
                  {workImages.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              {pngCardMode === 'splice' ? (
                <label className="llm-settings-field">
                  <span>差し込み先</span>
                  <select
                    className="llm-settings-select"
                    value={spliceTarget}
                    onChange={(e) => setSpliceTarget(e.target.value)}
                  >
                    <option value="" disabled>差し込み先</option>
                    {state.characters.map((ch, i) => (
                      <option key={ch.uid} value={`char:${ch.uid}`}>
                        キャラクター {i + 1}（カーソル位置: {state.characters[i].cursor}文字）
                      </option>
                    ))}
                    <option value="base">ベースプロンプト（カーソル位置: {baseCursor}文字）</option>
                  </select>
                </label>
              ) : null}
            </div>

            {pngCardMode === 'import' ? (
              parsedMeta ? (
                <div data-nai-selective-import style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input type="checkbox" checked={impBase} onChange={(e) => setImpBase(e.target.checked)} />
                      ベースプロンプト
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input type="checkbox" checked={impNeg} onChange={(e) => setImpNeg(e.target.checked)} />
                      除外したい要素
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input type="checkbox" checked={impChars} onChange={(e) => setImpChars(e.target.checked)} />
                      キャラクター（{parsedMeta.chars.length}人）
                    </label>
                    {impChars ? (
                      <select
                        className="llm-settings-select"
                        aria-label="キャラクター読込方式"
                        data-nai-import-char-mode
                        style={{ width: 'auto', fontSize: 11, padding: '2px 6px' }}
                        value={impCharMode}
                        onChange={(e) => setImpCharMode(e.target.value as 'replace' | 'append')}
                      >
                        <option value="replace">置き換え</option>
                        <option value="append">末尾へ追加</option>
                      </select>
                    ) : null}
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input type="checkbox" checked={impSettings} onChange={(e) => setImpSettings(e.target.checked)} />
                      生成設定（サイズ・ステップ・正確度等）
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                      <input type="checkbox" checked={impSeed} onChange={(e) => setImpSeed(e.target.checked)} />
                      シード値{parsedMeta.settings.seed !== undefined ? ` (${parsedMeta.settings.seed})` : ''}
                    </label>
                  </div>
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--primary"
                    data-nai-apply-selective-import
                    style={{ alignSelf: 'flex-start' }}
                    onClick={applySelectiveImport}
                  >
                    📥 選択した項目を読み込む
                  </button>
                </div>
              ) : (
                <p className="llm-settings-help" style={{ margin: 0 }}>
                  NovelAI 製 PNG（または右側の生成履歴）をドロップ／選択すると、プロンプト・キャラ・設定・シードを取捨選択して読み込めます。
                </p>
              )
            ) : parsedChars.length > 0 && srcSplit ? (
              <>
                {parsedChars.length > 1 ? (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {parsedChars.map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        className={`llm-settings-btn${selectedSrcIdx === i ? ' llm-settings-btn--primary' : ''}`}
                        style={{ fontSize: 11, padding: '3px 8px' }}
                        onClick={() => {
                          setSelectedSrcIdx(i);
                          setManualCutIdx(null);
                        }}
                      >
                        PNG キャラ {i + 1}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 4, overflowWrap: 'anywhere' }}>
                  <div>
                    <strong>抽出された外見：</strong>
                    <span style={{ color: 'var(--fuf-text)' }}>{srcSplit.appearance || '（なし）'}</span>
                  </div>
                  {srcSplit.state ? (
                    <div style={{ color: 'var(--fuf-muted)' }}>
                      <strong>除外される状態タグ：</strong> {srcSplit.state}
                    </div>
                  ) : null}
                </div>

                {/* 境界調整タグチップ */}
                {(() => {
                  const allTags = srcSplit.tags ?? tagList(selectedSrcChar?.positive ?? '');
                  if (allTags.length <= 1) return null;
                  const cut = srcSplit.cutIndex >= 0 ? srcSplit.cutIndex : allTags.length;
                  return (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, maxHeight: 96, overflowY: 'auto' }}>
                      {allTags.slice(0, 40).map((t, ti) => {
                        const isApp = ti < cut;
                        return (
                          <button
                            key={`${ti}-${t}`}
                            type="button"
                            title="クリックでここから後ろを状態タグに切替"
                            onClick={() => setManualCutIdx(ti === cut ? ti + 1 : ti)}
                            style={{
                              fontSize: 11,
                              padding: '1px 6px',
                              borderRadius: 4,
                              border: `1px solid ${isApp ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
                              background: isApp
                                ? 'color-mix(in srgb, var(--fuf-accent) 18%, var(--fuf-surface))'
                                : 'var(--fuf-surface)',
                              color: isApp ? 'var(--fuf-text)' : 'var(--fuf-muted)',
                              cursor: 'pointer',
                            }}
                          >
                            {t}
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}

                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" checked={optKeepState} onChange={(e) => setOptKeepState(e.target.checked)} />
                    状態タグを維持
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" checked={optKeepComma} onChange={(e) => setOptKeepComma(e.target.checked)} />
                    末尾カンマを維持
                  </label>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                    <input type="checkbox" checked={optQuote} onChange={(e) => setOptQuote(e.target.checked)} />
                    引用符で囲む
                  </label>
                </div>

                <div className="llm-settings-row" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="llm-settings-btn llm-settings-btn--primary"
                    data-nai-splice-cursor
                    onClick={() => applySplice('cursor')}
                  >
                    ✂ カーソルより前を置換
                  </button>
                  <button
                    type="button"
                    className="llm-settings-btn"
                    data-nai-splice-auto
                    onClick={() => applySplice('auto')}
                  >
                    ✨ 外見タグのみ自動置換
                  </button>
                  {selectedSrcChar?.negative.trim() ? (
                    <button type="button" className="llm-settings-btn" onClick={appendCharNegative}>
                      ＋ キャラ別ネガティブ追記
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <p className="llm-settings-help" style={{ margin: 0 }}>
                NovelAI 製の PNG をドロップまたは選択すると、Comment メタデータからキャラ外見を抽出します。
              </p>
            )}
          </div>
        ) : null}
      </div>

      {/* 4. 生成パラメータバー（ステップ / 正確度 / CFGリスケール / シード値 / サンプラー） */}
      <div className="llm-settings-card" data-nai-params-bar>
        {canSave ? (
          <div data-nai-effort style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 8 }}>
            <div role="group" aria-label="生成モード" style={{ display: 'inline-flex', gap: 2 }}>
              {([[false, '通常'], [true, '節約']] as const).map(([on, label]) => (
                <button key={label} type="button" data-nai-economy={on ? 'on' : 'off'} aria-pressed={light === on}
                  className={`llm-settings-btn${light === on ? ' llm-settings-btn--primary' : ''}`} disabled={on && state.references.length > 0} onClick={() => setEconomy?.(on)}>{label}</button>
              ))}
            </div>
            <small style={{ flex: '1 1 160px' }}>{state.references.length ? '精密画像参照を使う間は、通常モードで生成します。' : light ? '軽いモデルで、14ステップに固定して生成します。消費は約4割減ります。除外したい要素とCFGリスケールは使えないため、送りません（設定は残ります）。' : 'V5 Fullをそのまま使います。'}</small>
          </div>
        ) : null}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))',
            gap: 8,
          }}
        >
          <label className="llm-settings-field">
            <span>ステップ</span>
            <input
              type="number"
              min={1}
              max={50}
              className="llm-settings-input"
              data-nai-steps
              value={light ? NAI_ECONOMY_STEPS : state.steps}
              disabled={light}
              onChange={(e) =>
                setState((prev) => ({ ...prev, steps: Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 28))) }))
              }
            />
          </label>
          <label className="llm-settings-field">
            <span>正確度 (CFG)</span>
            <input
              type="number"
              min={1}
              max={20}
              step={0.5}
              className="llm-settings-input"
              data-nai-scale
              value={state.scale}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  scale: Math.round(Math.max(1, Math.min(20, Number(e.target.value) || 5.5)) * 10) / 10,
                }))
              }
            />
          </label>
          <label className="llm-settings-field">
            <span>CFGリスケール</span>
            <input
              type="number"
              min={0}
              max={1}
              step={0.05}
              className="llm-settings-input"
              data-nai-cfg-rescale
              value={light ? 0 : state.cfgRescale}
              disabled={light}
              onChange={(e) => setState((prev) => ({ ...prev, cfgRescale: Math.max(0, Math.min(1, Number(e.target.value) || 0)) }))}
            />
          </label>
          <div className="llm-settings-field">
            <span><label htmlFor={fieldInputId}>シード値（空で乱数）</label></span>
            <div style={{ display: 'flex', gap: 4 }}>
              <input id={fieldInputId}
                type="text"
                inputMode="numeric"
                className="llm-settings-input"
                data-nai-seed
                placeholder="ランダム"
                value={state.seedText}
                onChange={(e) => setState((prev) => ({ ...prev, seedText: e.target.value.replace(/[^0-9]/g, '') }))}
              />
              <button
                type="button"
                className="llm-settings-btn"
                title="ランダムシードを生成"
                style={{ padding: '4px 6px' }}
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    seedText: String(Math.floor(Math.random() * 2_147_483_647)),
                  }))
                }
              >
                🎲
              </button>
            </div>
          </div>
          <label className="llm-settings-field">
            <span>サンプラー</span>
            <select
              className="llm-settings-select"
              data-nai-sampler
              value={light ? 'k_euler_ancestral' : state.sampler}
              disabled={light}
              onChange={(e) => setState((prev) => ({ ...prev, sampler: e.target.value }))}
            >
              {!NAI_SAMPLERS.some((s) => s.id === state.sampler) ? (
                <option value={state.sampler}>{state.sampler}</option>
              ) : null}
              {NAI_SAMPLERS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* 5. Anlas ＆ Opus V5 利用上限バー */}
      {(() => {
        const dims = normalizeNovelAiDims(size);
        const clampedSteps = light ? NAI_ECONOMY_STEPS : Math.max(1, Math.min(50, Math.round(state.steps)));
        const freeEligible = isNovelAiOpusFreeEligible(dims.width, dims.height, clampedSteps) && !state.source && !state.references.length;
        let effectiveModel = model;
        if (effectiveModel === undefined) {
          try {
            const cfg = loadImageGenConfig();
            const active = cfg.presets.find((p) => p.id === cfg.activePresetId) ?? cfg.presets[0];
            effectiveModel = active?.provider === 'novelai' ? (active.model ?? '') : '';
          } catch {
            effectiveModel = '';
          }
        }
        const isV5 = isNovelAiV5Model(effectiveModel ?? '');
        const usage = subInfo?.usage ?? null;
        const unknown = t('不明');
        const fmtTime = (ms: number) => {
          const d = new Date(ms);
          return Number.isFinite(d.getTime())
            ? d.toLocaleTimeString('ja-JP', { hour12: false })
            : unknown;
        };
        const fmtExpiry = (unixSec: number) => {
          const d = new Date(unixSec * 1000);
          return Number.isFinite(d.getTime())
            ? d.toLocaleString('ja-JP', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })
            : unknown;
        };
        const tierName = subInfo
          ? subInfo.tier === 0
            ? 'Paper'
            : subInfo.tier === 1
              ? 'Tablet'
              : subInfo.tier === 2
                ? 'Scroll'
                : subInfo.tier === 3
                  ? 'Opus'
                  : unknown
          : '';
        const activeLabel = subInfo
          ? subInfo.active === true
            ? t('有効')
            : subInfo.active === false
              ? t('無効')
              : unknown
          : unknown;
        const opusActive = subInfo?.opusUnlimited === true;
        const opusKnownInactive =
          subInfo !== null &&
          (subInfo.active === false || (subInfo.tier !== null && subInfo.tier < 3));
        const fmtDuration = (seconds: number) => {
          const s = Math.max(0, Math.round(seconds));
          return s < 60 ? t('{0}秒', [s]) : t('{0}分', [Math.ceil(s / 60)]);
        };
        const anlasText = subInfo
          ? t('{0}（定期 {1} ＋ 購入 {2}）', [
              subInfo.totalAnlas !== null ? subInfo.totalAnlas.toLocaleString() : unknown,
              subInfo.fixedAnlas !== null ? subInfo.fixedAnlas.toLocaleString() : unknown,
              subInfo.purchasedAnlas !== null ? subInfo.purchasedAnlas.toLocaleString() : unknown,
            ])
          : apiKey.trim()
            ? subLoading
              ? t('取得中…')
              : subError
                ? t('取得失敗')
                : t('未取得')
            : t('キー未登録');
        return (
          <div
            className="llm-settings-card"
            data-nai-anlas-bar
            style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 10px' }}
          >
            <div className="llm-settings-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, fontSize: 12 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span data-nai-anlas-total>
                  <strong>Anlas:</strong> {anlasText}
                </span>
                {subInfo ? (
                  <span data-nai-plan-status style={{ fontSize: 11 }}>
                    {subInfo.tier !== null
                      ? t('プラン: Tier {0}（{1}）・{2}', [String(subInfo.tier), tierName, activeLabel])
                      : t('プラン: Tier 不明・{0}', [activeLabel])}
                    {subInfo.isGracePeriod === true ? t('（猶予期間）') : null}
                  </span>
                ) : null}
                {subInfo ? (
                  <span data-nai-plan-expiry style={{ fontSize: 11 }}>
                    {subInfo.expiresAt !== null ? t('期限: {0}', [fmtExpiry(subInfo.expiresAt)]) : t('期限: 不明')}
                  </span>
                ) : null}
                {subInfo ? (
                  <span data-nai-sub-updated style={{ fontSize: 11, color: 'var(--fuf-muted)' }}>
                    {t('最終更新: {0}', [fmtTime(subInfo.fetchedAt)])}
                    {subLoading ? t('（更新中…）') : null}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="llm-settings-btn"
                style={{ fontSize: 11, padding: '2px 8px' }}
                disabled={subLoading || !apiKey.trim()}
                onClick={() => void refreshSubscription()}
              >
                {subLoading ? t('更新中…') : t('↻ 残高更新')}
              </button>
            </div>

            {subError ? (
              <span data-nai-sub-error style={{ fontSize: 11, color: 'var(--fuf-danger, #e5484d)' }}>
                {subInfo
                  ? t('更新に失敗しました（前回取得値 {0}）: {1}', [fmtTime(subInfo.fetchedAt), subError])
                  : t('取得に失敗しました: {0}', [subError])}
              </span>
            ) : null}

            {isV5 ? (
              <div data-nai-v5-usage style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong>{t('V5 Opus 利用上限')}</strong>{' '}
                  {!subInfo ? (
                    <span data-nai-v5-unknown>
                      {subLoading ? t('取得中…') : t('不明（アカウント情報未取得）')}
                    </span>
                  ) : opusActive ? (
                    usage ? (
                      <>
                        <span data-nai-v5-percent>{t('残量: {0}%', [usage.percent])}</span>
                        <span data-nai-v5-boost style={{ fontSize: 11, color: 'var(--fuf-muted)' }}>
                          {usage.purchasedPercent !== null
                            ? t('（購入ブースト +{0}%）', [usage.purchasedPercent])
                            : t('（購入ブースト: 不明）')}
                        </span>
                        {usage.isNegative === true || usage.percent <= 0 ? (
                          <span data-nai-v5-unavailable style={{ color: 'var(--fuf-danger, #e5484d)' }}>
                            {t('利用不可（上限到達・Anlas 消費）')}
                          </span>
                        ) : usage.isNegative === null ? (
                          <span data-nai-v5-availability-unknown>{t('利用可否: 不明')}</span>
                        ) : null}
                      </>
                    ) : (
                      <span data-nai-v5-unknown>{t('不明（API 応答に usage がありません）')}</span>
                    )
                  ) : opusKnownInactive ? (
                    <span data-nai-v5-not-opus>{t('対象外（Opus 有効時のみ）')}</span>
                  ) : (
                    <span data-nai-v5-unknown>{t('不明（プラン状態を確認できません）')}</span>
                  )}
                </div>
                {subInfo && opusActive && usage ? (
                  <>
                    <div
                      style={{
                        height: 6,
                        borderRadius: 999,
                        background: 'var(--fuf-surface)',
                        border: '1px solid var(--fuf-border)',
                        overflow: 'hidden',
                      }}
                    >
                      <div
                        data-nai-v5-usage-fill
                        style={{
                          width: `${Math.max(0, Math.min(100, usage.percent))}%`,
                          height: '100%',
                          background: 'var(--fuf-accent)',
                          transition: 'width 0.25s ease',
                        }}
                      />
                    </div>
                    <span data-nai-v5-refill style={{ fontSize: 11, color: 'var(--fuf-muted)' }}>
                      {usage.timeUntilNextPercent === null
                        ? t('次の +1% まで: 不明')
                        : usage.timeUntilNextPercent <= 0
                          ? t('回復停止中（上限付近）')
                          : t('次の +1% まで約 {0}', [fmtDuration(usage.timeUntilNextPercent)])}
                    </span>
                  </>
                ) : null}
              </div>
            ) : (
              <span data-nai-v5-not-target style={{ fontSize: 11, color: 'var(--fuf-muted)' }}>
                {t('V5 以外のモデルは Opus 利用上限の対象外です（公式）。')}
              </span>
            )}

            <div data-nai-usage-context style={{ fontSize: 11, color: 'var(--fuf-muted)', display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span>{t('送信寸法 {0}×{1}・{2}/28 ステップ', [dims.width, dims.height, clampedSteps])}</span>
              <span data-nai-free-context>
                {freeEligible
                  ? t('公式の Opus 無料条件（目安）内: 1枚・参照なし・通常サイズ（最大 1024×1024 目安）・28ステップ以下。ただし無料保証ではなく、V5 は利用上限を消費し、上限超過時は Anlas を消費します。')
                  : t('公式の Opus 無料条件（目安）外: 通常サイズ（最大 1024×1024 目安）・28ステップ以下・1枚・参照なしを超えると Anlas 消費（V5 は利用上限の対象外）。')}
              </span>
              <span>{t('公式FAQ: 23ステップ・通常解像度で月約7,000枚目安（28ステップでは減少）。通常サイズの厳密な画素数は公式FAQに明記なし。')}</span>
            </div>
          </div>
        );
      })()}
    </div>
  );
};

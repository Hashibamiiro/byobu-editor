import { LanguageSelect, t as paperLabel, useLanguage } from '../i18n/runtime';
import { PwaSettings } from './PwaParts';
import { usePwa } from '../pwa/pwa';
import {readInkMode} from './byobuInkEngine';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ByobuInkLayer, ByobuInkToggle } from './ByobuInk';
import { ShelfTitle } from './ShelfTitle';
import {loadProjectModule, NewWorkFeature} from './lazyFeatures';
import {formatLazyError} from '../core/lazyLoad';
import { canReplaceAll } from '../core/backupModel';
import type {
  BackupExportResult,
  BackupKind,
  ExportMode,
  ExportOptions,
  ExportPart,
  OpenedBackup,
} from '../core/backup';
import { cardAccept, notACard } from '../core/fileAsk';
import { useViewerStore } from '../store/useViewerStore';
import { preflightLineTrashForWorks } from '../core/lineTrashBackup';
import type { CartridgeRecord } from '../types/storage';
import {
  lineTrashBackupHelpText,
  lineTrashExportEnabled,
  lineTrashOptionHint,
  lineTrashPreflightMessage,
  lineTrashPreviewView,
  lineTrashReplaceGuardText,
  takeDraftExportEnabled,
  type LineTrashPreflightSummary,
} from './backupLineTrashModel';

// Backend adds includeLineTrash?: boolean to ExportOptions separately.
type ExportOptionsWithLineTrash = ExportOptions & { includeLineTrash?: boolean };

const boxStyle: React.CSSProperties = {
  borderRadius: 10,
  padding: 12,
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
};
const smallStyle: React.CSSProperties = { fontSize: 11.5, color: 'var(--fuf-prose)', lineHeight: 1.6 };
const sectionTitle: React.CSSProperties = { fontSize: 12.5, fontWeight: 700, color: 'var(--fuf-text)' };
const rowStyle: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' };

function formatBytes(n: number) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function downloadPart(part: ExportPart) {
  const url = URL.createObjectURL(part.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = part.fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const ByobuEmpty: React.FC = () => {
  const canKeep = usePwa((s) => s.can);
  const {
    cartridges, loading, error, notice,
    stOpeningMode, setStOpeningMode,
    stImportPreview, previewImportCharx: importCharx, setStImportIntroduction,
    confirmStImportPreview, cancelStImportPreview,
    selectCartridge, deleteCartridge, deleteAll, clearNotice,
    createBackup, previewBackup, restoreBackup,
  } = useViewerStore();

  const [target, setTarget] = useState('');
  const paperLang=useLanguage();
  const [paper,setPaper]=useState(()=>{
    try{const saved=localStorage.getItem('byobu.shelfPaper');if(saved==='light'||saved==='dark')return saved}catch{}
    return '';
  });
  const lightPaper=(paper||readInkMode())==='light';
  const switchLabel=paperLabel(lightPaper?'夜の紙':'昼の紙',undefined,paperLang);
  const [logs, setLogs] = useState(false);
  const [aliases, setAliases] = useState(true);
  const [memos, setMemos] = useState(false);
  const [projectIncludeTakeDraft, setProjectIncludeTakeDraft] = useState(false);
  const [info, setInfo] = useState('');
  const [saving, setSaving] = useState(false);
  const exportingCard = useRef(false);

  // Export state
  const [includeMeta,setIncludeMeta] = useState(true);
  const [includeTrash,setIncludeTrash] = useState(false);
  const [includeLineTrash,setIncludeLineTrash] = useState(false);
  const [includeTakeDraft,setIncludeTakeDraft] = useState(false);
  const [lineTrashSummary,setLineTrashSummary] = useState<LineTrashPreflightSummary | null>(null);
  const [lineTrashChecking,setLineTrashChecking] = useState(false);
  const [lineTrashError,setLineTrashError] = useState(false);
  const lineTrashEpoch = useRef(0);
  const [exportKind, setExportKind] = useState<BackupKind>('full');
  const [exportMode, setExportMode] = useState<ExportMode>('auto');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<BackupExportResult | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seenRef = useRef<Set<string>>(new Set());

  // Restore preview state
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [restoreSelected, setRestoreSelected] = useState<Set<string>>(new Set());
  const [restoreMode, setRestoreMode] = useState<'new' | 'replace'>('new');
  const [restoreBusy, setRestoreBusy] = useState(false);

  const [dragging, setDragging] = useState(false);
  const [newWorkOpen, setNewWorkOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Keep prior choices; newly seen works start selected.
    // Keep the updater pure so React StrictMode double-invocation is harmless.
    const ids = new Set(cartridges.map((c) => c.id));
    const added = [...ids].filter((id) => !seenRef.current.has(id));
    seenRef.current = ids;
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)));
      for (const id of added) next.add(id);
      return next;
    });
  }, [cartridges]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const previewEpoch=useRef(0);
  const [checking,setChecking]=useState(false);
  const busy = loading || saving || exporting || restoreBusy || checking;
  const locked = busy || !!target || !!opened || newWorkOpen;
  const shelfLocked = locked || !!stImportPreview;
  const effectiveRestoreMode: 'new' | 'replace' =
    restoreMode === 'replace' && opened && canReplaceAll(opened.manifest, [...restoreSelected]).ok
      ? 'replace'
      : 'new';

  const selectedWorkIds = useMemo(
    () => cartridges.filter((c) => selected.has(c.id)).map((c) => c.id),
    [cartridges, selected],
  );

  const previewIntro = stImportPreview
    ? stImportPreview.introductions.find((entry) => entry.index === stImportPreview.selectedIntroduction)
      ?? stImportPreview.introductions[0]
    : undefined;

  useEffect(() => {
    const epoch = ++lineTrashEpoch.current;
    setLineTrashError(false);
    if (!lineTrashExportEnabled(exportKind, includeLineTrash) || selectedWorkIds.length === 0) {
      setLineTrashSummary(null);
      setLineTrashChecking(false);
      return;
    }
    setLineTrashChecking(true);
    void preflightLineTrashForWorks(exportKind, includeLineTrash, selectedWorkIds)
      .then((summary) => {
        if (epoch !== lineTrashEpoch.current) return;
        setLineTrashSummary(summary);
      })
      .catch(() => {
        if (epoch !== lineTrashEpoch.current) return;
        setLineTrashSummary(null);
        setLineTrashError(true);
      })
      .finally(() => {
        if (epoch === lineTrashEpoch.current) setLineTrashChecking(false);
      });
  }, [exportKind, includeLineTrash, selectedWorkIds]);

  async function save(name: string) {
    setSaving(true);
    setInfo('制作ファイルを準備中…');
    try {
      const {saveProject} = await loadProjectModule.load();
      const blob = projectIncludeTakeDraft
        ? await saveProject(target, logs, {aliases, memos}, {includeTakeDraft: true})
        : await saveProject(target, logs, {aliases, memos});
      const link = document.createElement('a');
      link.download = name.replace(/[\\/:*?"<>|]/g, '_') + '.byobu';
      link.href = URL.createObjectURL(blob);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      setInfo('ダウンロードを開始しました。保存先を確認してください。');
      setTarget('');
    } catch (e) {
      setInfo(formatLazyError(e, '制作保存機能'));
    } finally {
      setSaving(false);
    }
  }

  const handleFiles = async (files: FileList | readonly File[] | null) => {
    if (!files || files.length === 0) return;
    if (stImportPreview) return;
    const file = files[0];
    if (notACard(file)) {
      useViewerStore.setState({ error: 'この形式のファイルは読み込めません。.charx、.byobu、キャラクターカード（PNG / JSON）を選んでください。' });
      return;
    }
    // `importCharx` is the shelf's preview-first import action.
    await importCharx(file, { openingMode: stOpeningMode });
  };

  async function exportCardJson(c: CartridgeRecord) {
    if (busy || exportingCard.current) return;
    exportingCard.current = true;
    setSaving(true);
    try {
      const { buildStCardJson, stCardJsonFilename } = await import('../core/stCards');
      const json = JSON.stringify(buildStCardJson(c), null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = stCardJsonFilename(c.card?.data?.name || c.name);
      link.href = url;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setInfo('キャラクターカードJSONを書き出しました。ダウンロードを確認してください。');
    } catch (e) {
      setInfo(e instanceof Error && e.message ? e.message : 'キャラクターカードJSONを書き出せませんでした。');
    } finally {
      exportingCard.current = false;
      setSaving(false);
    }
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function runExport() {
    if (busy) return;
    if (!selectedWorkIds.length) {
      setInfo('書き出す作品を選択してください。');
      return;
    }
    setInfo('');
    setExportResult(null);
    setExporting(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const all = selectedWorkIds.length === cartridges.length;
      const options: ExportOptionsWithLineTrash = {
        mode: exportMode,
        workIds: all ? undefined : selectedWorkIds,
        includeMeta: exportKind === 'full' && includeMeta,
        includeTrash: exportKind === 'full' && includeTrash,
        includeLineTrash: lineTrashExportEnabled(exportKind, includeLineTrash),
        includeTakeDraft: takeDraftExportEnabled(exportKind, includeTakeDraft),
        signal: controller.signal,
      };
      const result = await createBackup(exportKind, options);
      if (result) {
        setExportResult(result);
        if (result.parts.length === 1) downloadPart(result.parts[0]);
      }
    } finally {
      abortRef.current = null;
      setExporting(false);
    }
  }

  function cancelExport() {
    abortRef.current?.abort();
  }

  async function chooseBackup(file: File) {
    setOpened(null);
    setInfo('バックアップを確認中…');
    const epoch=++previewEpoch.current;
    setChecking(true);
    const result = await previewBackup(file).finally(()=>{if(epoch===previewEpoch.current)setChecking(false)});
    if(epoch!==previewEpoch.current)return;
    setInfo('');
    if (!result) return;
    setOpened(result);
    const available = result.info.works.filter(
      (w) => result.info.kind !== 'light' || w.localMatch !== false,
    );
    setRestoreSelected(new Set(available.map((w) => w.id)));
    setRestoreMode('new');
  }

  async function runRestore() {
    if (!opened || !restoreSelected.size || busy) return;
    setRestoreBusy(true);
    setInfo('');
    try {
      const result = await restoreBackup(opened, {
        mode: effectiveRestoreMode,
        workIds: opened.info.works.filter((w) => restoreSelected.has(w.id)).map((w) => w.id),
      });
      if (result) {
        setOpened(null);
        setRestoreSelected(new Set());
        setRestoreMode('new');
      }
    } finally {
      setRestoreBusy(false);
    }
  }

  const replaceCheck = opened ? canReplaceAll(opened.manifest, [...restoreSelected]) : { ok: false };
  const lineTrashPreview = lineTrashPreviewView(opened?.info);
  const restorable = (w: { id: string; localMatch?: boolean }) =>
    !opened || opened.info.kind !== 'light' || w.localMatch !== false;
  const selectAllRestore = () =>
    setRestoreSelected(new Set(opened!.info.works.filter(restorable).map((w) => w.id)));
  const toggleRestore = (id: string) =>
    setRestoreSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div
      data-shelf-paper={paper}
      style={{
        width: '100%',
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        padding: '28px 16px 48px',
        boxSizing: 'border-box',
        background: 'var(--fuf-bg)',
        color: 'var(--fuf-text)',
      }}
    >
      <ByobuInkLayer />
      <div style={{ width: '100%', maxWidth: 640, display: 'flex', flexDirection: 'column', gap: 16, position: 'relative', zIndex: 2 }}>
        <div style={{ textAlign: 'center' }}>
          <div data-byobu-shelf-actions className="byobu-shelf-actions">
            <ByobuInkToggle />
            <button type="button" className="byobu-ink-toggle" data-paper-switch={lightPaper?'light':'dark'} aria-label={switchLabel} title={switchLabel} onClick={()=>{
              const next=lightPaper?'dark':'light';setPaper(next);
              try{localStorage.setItem('byobu.shelfPaper',next)}catch{}
            }}><span aria-hidden="true" style={{fontSize:18}}>{lightPaper?'☾':'☀'}</span></button>
            <LanguageSelect testId="shelf" />
          </div>
          <ShelfTitle dark={!lightPaper}>屏風エディタ (Byobu Editor)</ShelfTitle>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fuf-prose)', lineHeight: 1.6, textWrap: 'balance' }}>
            インストール不要。画像・文章・音声の作品を、ブラウザで読んで、演じて、作れるエディタです。
            <br />
            .charxカートリッジを読み込めば、作者が同梱した本文・画像・音声だけでも鑑賞でき、LLMやTTSを繋げば会話や読み上げも広がります。作品とログはこのブラウザの中に保存されます。
          </p>
        </div>

        <div
          className="byobu-shelf-glass"
          data-shelf-card="new"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '12px 14px',
            borderRadius: 12,
          }}
        >
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--fuf-text)' }}>
              ゼロから作品をつくる
            </div>
            <div style={{ fontSize: 12, color: 'var(--fuf-prose)', marginTop: 2 }}>
              タイトル・背景・最初の人物と1行目からすぐ編集を始められます
            </div>
          </div>
          <button
            type="button"
            data-new-work-btn
            disabled={locked}
            onMouseEnter={() => NewWorkFeature.preload()}
            onFocus={() => NewWorkFeature.preload()}
            onClick={() => {
              if (!locked) setNewWorkOpen(true);
            }}
            style={{
              minHeight: 44,
              padding: '10px 18px',
              borderRadius: 10,
              border: '1px solid var(--fuf-accent)',
              background: 'var(--fuf-accent)',
              color: 'var(--fuf-on-accent, var(--fuf-bg))',
              fontSize: 14,
              fontWeight: 700,
              cursor: locked ? 'not-allowed' : 'pointer',
              opacity: locked ? 0.6 : 1,
              flexShrink: 0,
            }}
          >
            ＋ 新しい作品
          </button>
        </div>

        <div
          className="byobu-shelf-glass byobu-shelf-drop"
          data-shelf-card="drop"
          data-dragging={dragging ? 'true' : 'false'}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!locked) void handleFiles(e.dataTransfer.files);
          }}
          role="button" tabIndex={shelfLocked ? -1 : 0} aria-disabled={shelfLocked} aria-label="作品ファイルを選択"
          onKeyDown={e => {
            if (shelfLocked || e.repeat || e.nativeEvent.isComposing || !['Enter',' '].includes(e.key)) return;
            e.preventDefault(); inputRef.current?.click();
          }}
          onClick={e => { if (!shelfLocked && e.target !== inputRef.current) inputRef.current?.click(); }}
          style={{
            border: `2px dashed ${dragging ? 'var(--fuf-accent)' : 'var(--fuf-border)'}`,
            borderRadius: 12,
            padding: '28px 20px',
            textAlign: 'center',
            cursor: shelfLocked ? 'default' : 'pointer',
            transition: 'all 150ms ease',
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept={cardAccept('.charx,.zip,.byobu,.json,.png,application/json,image/png')}
            disabled={shelfLocked}
            style={{ display: 'none' }}
            onChange={(e) => {
              const files = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = '';
              if (files.length > 0 && !locked) void handleFiles(files);
            }}
          />
          <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 6 }}>
            {loading ? '処理中...' : '.charx / .byobu をドロップ、または選択'}
          </div>
          <div style={{ fontSize: 12, color: 'var(--fuf-prose)' }}>
            画像・本文・状態変数・ロアブックをブラウザ内だけで処理します
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--fuf-prose)', marginTop: 6 }}>
            SillyTavern のキャラクターカード（.json / .png、V1/V2/V3）も新しい作品として取り込めます（外部通信なし）。
          </div>
        </div>

        <fieldset
          className="byobu-shelf-glass"
          data-shelf-card="opening"
          data-st-opening-mode={stOpeningMode}
          disabled={locked}
          style={{
            margin: 0,
            borderRadius: 10,
            padding: '10px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <legend style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--fuf-text)' }}>
            SillyTavern カードの導入文
          </legend>
          <div
            role="radiogroup"
            aria-label="SillyTavern カードの導入文の話者"
            style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}
          >
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5 }}>
              <input
                type="radio"
                name="st-opening-mode"
                value="scenario"
                data-st-opening-mode-option="scenario"
                checked={stOpeningMode === 'scenario'}
                disabled={locked}
                onChange={() => setStOpeningMode('scenario')}
              />
              <span>シナリオ（地の文・カード名なし）</span>
            </label>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12.5 }}>
              <input
                type="radio"
                name="st-opening-mode"
                value="character"
                data-st-opening-mode-option="character"
                checked={stOpeningMode === 'character'}
                disabled={locked}
                onChange={() => setStOpeningMode('character')}
              />
              <span>キャラクター（カード名で発言）</span>
            </label>
          </div>
          <small style={smallStyle}>
            長い導入文は段落ごとに分割します。既定はシナリオ（地の文）です。first_mes は書き出し時もそのまま保持します。
          </small>
        </fieldset>

        {stImportPreview ? (
          <section
            role="region"
            aria-label="取り込み前の導入文プレビュー"
            data-st-import-preview
            data-st-import-kind={stImportPreview.kind}
            data-st-import-source={stImportPreview.source}
            data-st-import-file={stImportPreview.fileName}
            data-st-import-selected={stImportPreview.selectedIntroduction}
            data-st-import-count={stImportPreview.introductions.length}
            style={{
              ...boxStyle,
              border: '1px solid var(--fuf-accent)',
              background: 'var(--fuf-surface2)',
            }}
          >
            <div style={sectionTitle}>
              取り込み前の確認：<span data-i18n-ignore>{stImportPreview.cardName}</span>
            </div>
            <div style={smallStyle}>
              <span data-i18n-ignore>{stImportPreview.fileName}</span>
              {stImportPreview.version ? `・V${stImportPreview.version}` : ''}
              {' '}・導入文 {stImportPreview.introductions.length} 件・
              {stImportPreview.openingMode === 'character'
                ? 'キャラクター（カード名で発言）'
                : 'シナリオ（地の文・カード名なし）'}
            </div>
            <div
              role="radiogroup"
              aria-label="取り込む導入文を選ぶ"
              data-st-intro-options
              style={{ display: 'flex', flexDirection: 'column', gap: 4 }}
            >
              {stImportPreview.introductions.map((intro) => (
                <label
                  key={intro.index}
                  data-st-intro-option={intro.index}
                  data-st-intro-source={intro.source}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 6,
                    fontSize: 12.5,
                    padding: '4px 6px',
                    borderRadius: 6,
                    border: intro.index === stImportPreview.selectedIntroduction
                      ? '1px solid var(--fuf-accent)'
                      : '1px solid transparent',
                    background: intro.index === stImportPreview.selectedIntroduction
                      ? 'var(--fuf-surface)'
                      : 'transparent',
                  }}
                >
                  <input
                    type="radio"
                    name="st-import-introduction"
                    value={intro.index}
                    data-st-introduction-option={intro.index}
                    data-st-intro-radio={intro.index}
                    checked={intro.index === stImportPreview.selectedIntroduction}
                    disabled={loading}
                    onChange={() => setStImportIntroduction(intro.index)}
                    style={{ marginTop: 2 }}
                  />
                  <span>
                    {intro.index === 0
                      ? 'first_mes（最初の導入文）'
                      : `代替導入 ${(intro.alternateIndex ?? intro.index - 1) + 1}（alternate_greetings）`}
                  </span>
                </label>
              ))}
            </div>
            <pre
              data-st-intro-preview
              data-st-intro-preview-text
              data-st-intro-preview-index={previewIntro?.index ?? ''}
              style={{
                margin: 0,
                padding: '10px 12px',
                borderRadius: 8,
                border: '1px solid var(--fuf-border)',
                background: 'var(--fuf-surface)',
                color: 'var(--fuf-text)',
                fontSize: 12.5,
                lineHeight: 1.7,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                maxHeight: 220,
                overflow: 'auto',
                fontFamily: 'inherit',
              }}
            >
              {previewIntro?.text ?? '（導入文なし）'}
            </pre>
            {stImportPreview.warnings.length ? (
              <small data-st-import-warnings style={smallStyle}>
                {stImportPreview.warnings.join(' ')}
              </small>
            ) : null}
            <div style={rowStyle}>
              <button
                type="button"
                data-st-import-confirm
                data-st-intro-confirm
                disabled={loading}
                onClick={() => void confirmStImportPreview()}
              >
                この導入文で取り込む
              </button>
              <button
                type="button"
                data-st-import-cancel
                data-st-intro-cancel
                disabled={loading}
                onClick={() => cancelStImportPreview()}
              >
                キャンセル
              </button>
              {loading ? <small role="status">取り込み中…</small> : null}
            </div>
            <small style={smallStyle}>
              選んだ導入文を段落ごとに分けて台本にします。元の first_mes と alternate_greetings は変更せず、JSON書き出しもそのままです。キャンセルすると何も保存しません。
            </small>
          </section>
        ) : null}

        {notice ? (
          <div role="status" style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--fuf-surface2)', border: '1px solid var(--fuf-border)', color: 'var(--fuf-text)', fontSize: 12.5, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <span style={{ flex: 1 }}>{notice}</span>
            <button type="button" onClick={() => clearNotice()} style={{ flexShrink: 0 }}>✕</button>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            style={{
              padding: '10px 14px',
              borderRadius: 8,
              background: 'rgba(220, 60, 60, 0.15)',
              border: '1px solid rgba(220, 60, 60, 0.5)',
              color: 'color-mix(in srgb, var(--fuf-text) 70%, red)',
              fontSize: 12.5,
              display: 'flex',
              gap: 8,
              alignItems: 'flex-start',
            }}
          >
            <span style={{ flex: 1 }}>{error}</span>
            <button type="button" onClick={() => clearNotice()} style={{ flexShrink: 0 }}>✕</button>
          </div>
        ) : null}

        {info ? <small role="status">{info}</small> : null}

        {cartridges.length > 0 ? (
          <div className="byobu-shelf-glass" data-shelf-card="modules" style={boxStyle}>
            <div style={smallStyle}>ブラウザに保存済みのモジュール ({cartridges.length})</div>
            {target && (
              <fieldset style={{ minWidth: 0, fontSize: 13 }}>
                <legend>制作ファイルに保存：{cartridges.find((c) => c.id === target)?.name}</legend>
                <p>作品素材と端末保存済みのテイク・採用・テイクメモを含みます。一時編集・標準生成キャッシュ・接続設定・ごみ箱・削除した台詞の保管分は除外します。読み上げ下書きは既定では除外され、「読み上げ下書きを含める」を選んだときだけ収録します（.charx・軽量版には入らず、端末保存の同意状態は引き継がれません）。</p>
                <label style={{display:'block',paddingBlock:6}}><input type="checkbox" checked={aliases} disabled={busy} onChange={e=>setAliases(e.target.checked)} /> 素材の表示名を含める</label>
                <label style={{display:'block',paddingBlock:6}}><input type="checkbox" checked={memos} disabled={busy} onChange={e=>setMemos(e.target.checked)} /> 素材のメモを含める（受け取った人にも読めます）</label>
                <label style={{display:'block',paddingBlock:6}}><input type="checkbox" data-project-take-draft-export checked={projectIncludeTakeDraft} disabled={busy} onChange={e=>setProjectIncludeTakeDraft(e.target.checked)} /> 読み上げ下書きを含める</label>
                <label>
                  <input type="checkbox" checked={logs} disabled={busy} onChange={(e) => setLogs(e.target.checked)} />
                  この作品の会話ログと自分の思い出をすべて含める
                </label>
                <p>
                  <button type="button" disabled={busy} onClick={() => void save(cartridges.find((c) => c.id === target)!.name)}>.byobu を保存</button>{' '}
                  <button type="button" disabled={busy} onClick={() => setTarget('')}>キャンセル</button>
                </p>
              </fieldset>
            )}
            {cartridges.map((c) => (
              <div key={c.id} className="byobu-shelf-item" data-shelf-item>
                <div onClick={() => !locked && selectCartridge(c.id)} className="byobu-shelf-item-name" style={{ cursor: busy ? 'wait' : locked ? 'default' : 'pointer' }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: 13.5,
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    <span data-i18n-ignore>{c.name}</span>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--fuf-prose)' }}>
                    <span data-i18n-ignore>{c.fileName}</span> ・ アセット {c.assetCount} 件
                  </div>
                </div>
                <div className="byobu-shelf-item-actions">
                  <button
                    type="button"
                    disabled={busy}
                    data-st-card-export
                    title="SillyTavern 形式のキャラクターカードJSONを書き出す"
                    onClick={() => void exportCardJson(c)}
                  >
                    カードJSON
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => {
                      setLogs(false);
                      setAliases(true);
                      setMemos(false);
                      setProjectIncludeTakeDraft(false);
                      setInfo('');
                      setTarget(c.id);
                    }}
                  >
                    制作保存
                  </button>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => !locked && selectCartridge(c.id)}
                    className="byobu-shelf-open"
                  >
                    開く
                  </button>
                  <button
                    type="button"
                    disabled={!!target || locked}
                    onClick={() => deleteCartridge(c.id)}
                    title="IndexedDBから削除"
                    className="byobu-shelf-delete"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <div className="byobu-shelf-glass" data-shelf-card="backup-export" style={boxStyle}>
          <div style={sectionTitle}>バックアップ書き出し</div>
          <div style={rowStyle}>
            <label>
              <input
                type="radio"
                name="backup-kind"
                checked={exportKind === 'full'}
                disabled={busy}
                onChange={() => setExportKind('full')}
              />{' '}
              制作バックアップ（ZIP）
            </label>
            <label>
              <input
                type="radio"
                name="backup-kind"
                checked={exportKind === 'light'}
                disabled={busy}
                onChange={() => {setExportKind('light');setIncludeTrash(false);setIncludeLineTrash(false);setIncludeTakeDraft(false)}}
              />{' '}
              軽量バックアップ（JSON）
            </label>
          </div>
          {exportKind === 'full' && <div style={{display:'grid',gap:6,marginBlock:8}}>
            <label><input type="checkbox" disabled={busy} checked={includeMeta} onChange={e=>setIncludeMeta(e.target.checked)} /> 素材の表示名・メモを含める</label>
            <label><input type="checkbox" disabled={busy} checked={includeTrash} onChange={e=>setIncludeTrash(e.target.checked)} /> 素材のごみ箱を含める</label>
            <label><input type="checkbox" data-line-trash-export disabled={busy} checked={includeLineTrash} onChange={e=>setIncludeLineTrash(e.target.checked)} /> 削除した台詞を含める</label>
            <label><input type="checkbox" data-take-draft-export disabled={busy} checked={includeTakeDraft} onChange={e=>setIncludeTakeDraft(e.target.checked)} /> 読み上げ下書きを含める</label>
            <small style={smallStyle}>{lineTrashOptionHint()}</small>
            {includeTrash && <small role="status">削除・差し替え前の素材も保存します。容量が増えるため、空き容量をご確認ください。</small>}
            {lineTrashExportEnabled(exportKind, includeLineTrash) && <small
              role="status"
              data-line-trash-preflight
              data-loading={lineTrashChecking ? 'true' : 'false'}
              data-records={lineTrashSummary?.recordCount ?? 0}
              data-audio={lineTrashSummary?.audioCount ?? 0}
              data-metadata-bytes={lineTrashSummary?.metadataBytes ?? 0}
              data-audio-bytes={lineTrashSummary?.audioBytes ?? 0}
              data-extra-bytes={lineTrashSummary?.extraBytes ?? 0}
            >
              {lineTrashChecking
                ? '削除した台詞の保管分を確認中…'
                : lineTrashError
                  ? '削除した台詞の保管分を確認できませんでした。'
                  : lineTrashSummary
                    ? lineTrashPreflightMessage(lineTrashSummary)
                    : '削除した台詞の保管分を確認中…'}
            </small>}
          </div>}
          <div style={rowStyle}>
            <label>
              書き出し方法{' '}
              <select
                value={exportMode}
                disabled={busy}
                onChange={(e) => setExportMode(e.target.value as ExportMode)}
              >
                <option value="auto">自動（収まれば単一、超えれば分割）</option>
                <option value="single">単一ファイルのみ</option>
                <option value="split">分割（上限ごとに独立ファイル）</option>
              </select>
            </label>
          </div>
          {cartridges.length ? (
            <>
              <div style={rowStyle}>
                <span style={smallStyle}>書き出す作品（{selectedWorkIds.length}/{cartridges.length}）</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSelected(new Set(cartridges.map((c) => c.id)))}
                >
                  全選択
                </button>
                <button type="button" disabled={busy} onClick={() => setSelected(new Set())}>
                  全解除
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {cartridges.map((c) => (
                  <label key={c.id} style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="checkbox"
                      checked={selected.has(c.id)}
                      disabled={busy}
                      onChange={() => toggleSelected(c.id)}
                    />
                    <span className="byobu-shelf-pick">
                      <span className="byobu-shelf-pick-name">
                        <span data-i18n-ignore>{c.name}</span>
                      </span>
                      <small style={{ color: 'var(--fuf-prose)' }}>
                        <span data-i18n-ignore>{c.fileName}</span>・アセット {c.assetCount} 件
                      </small>
                    </span>
                  </label>
                ))}
              </div>
            </>
          ) : (
            <small style={smallStyle}>書き出せる作品がまだありません。</small>
          )}
          <div style={rowStyle}>
            <button type="button" disabled={locked || !selectedWorkIds.length} onClick={() => void runExport()}>
              選択した作品を書き出す
            </button>
            {exporting ? (
              <button type="button" onClick={cancelExport}>
                書き出しをキャンセル
              </button>
            ) : null}
          </div>
          <small style={smallStyle}>
            制作バックアップには選択した作品の素材・ログ・端末保存済みの音声（テイク・採用・メモ）が入ります。軽量版には素材・制作音声が含まれません。
            全作品を選んだ単一バックアップだけが設定を含み、あとから「すべて置き換える」復元ができます。
            分割時は上限（作品1000件・素材10000件・音声30000件・素材と音声の合計30000件・ログ10000件・容量1GBなど）を超えないよう、作品単位で独立したZIPに分けます。各ファイルは単独で追加復元できます。
            {lineTrashBackupHelpText()} 読み上げ下書きは既定では除外され、制作バックアップ（ZIP）で「読み上げ下書きを含める」を選んだときだけ収録されます（削除した台詞の下書きは「削除した台詞を含める」との両方を選んだときだけ収録。軽量版・.charx・設定画面バックアップには入らず、端末保存の同意状態も引き継がれません）。バックアップは暗号化されていません。一時テイク、端末固有のレイアウトは含まれません。軽量版には素材の注記とごみ箱も入りません。全作品バックアップにはTTS接続先などの設定、制作音声には接続先や読み上げ文を含む生成キャッシュが含まれる場合があります。共有先に注意してください。
          </small>

          {exportResult ? (
            <div role="region" aria-label="書き出したバックアップ" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={sectionTitle}>
                書き出し結果：{exportResult.mode === 'single' ? '単一ファイル' : `${exportResult.parts.length}ファイルに分割`}
                （{exportResult.complete ? '全作品・設定あり' : exportResult.kind === 'light' ? '選択作品・軽量' : '選択作品'})
              </div>
              {exportResult.parts.map((part) => (
                <div
                  key={`${part.index}-${part.fileName}`}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: 'var(--fuf-surface2)',
                    border: '1px solid var(--fuf-border)',
                    fontSize: 12,
                  }}
                >
                  <span style={{ flex: 1, minWidth: 180, wordBreak: 'break-all' }}>
                    {part.fileName}（{formatBytes(part.size)}）<br />
                    <small style={{ color: 'var(--fuf-prose)' }}>
                      {part.workNames.length}作品{part.total > 1 ? `・パート ${part.index}/${part.total}` : ''}：
                      {part.workNames.slice(0, 3).join('、')}
                      {part.workNames.length > 3 ? ` ほか${part.workNames.length - 3}件` : ''}
                    </small>
                  </span>
                  <button type="button" onClick={() => downloadPart(part)}>
                    このファイルを保存
                  </button>
                </div>
              ))}
              {exportResult.mode === 'split' ? (
                <small style={smallStyle}>
                  分割ファイルはそれぞれ独立しています。一覧から必要なファイルを個別に保存してください。すべて置き換える復元はできません。
                </small>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="byobu-shelf-glass" data-shelf-card="backup-restore" style={boxStyle}>
          <div style={sectionTitle}>バックアップ復元</div>
          <div style={rowStyle}>
            <button
              type="button"
              disabled={busy || !!target}
              onClick={() => backupInputRef.current?.click()}
            >
              バックアップを選んで確認
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,.zip,application/json,application/zip"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void chooseBackup(f);
              }}
            />
            <small style={smallStyle}>
              選んだファイルは内容を確認してから復元します。確認画面を閉じれば何も変更されません。
            </small>
          </div>
          <small style={smallStyle}>
            復元の既定は、選択した作品を<b>新しいIDの別作品として追加</b>する方法です。既存の作品・素材・ログ・設定・制作音声は変更しません。
            「すべて置き換える」は、完全な単一バックアップ（分割・選択バックアップではない）で全作品を選択したときだけ選べます。{lineTrashReplaceGuardText()}
            削除した台詞の保管分は、含まれているバックアップでのみ選択した作品と一緒に復元されます。
            軽量版を追加するには、端末に一致する作品と素材が必要です。
          </small>

          {opened ? (
            <div
              role="region"
              aria-label="バックアップ復元の確認"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                padding: 10,
                borderRadius: 8,
                border: '1px solid var(--fuf-accent)',
                background: 'var(--fuf-surface2)',
              }}
            >
              <div style={sectionTitle}>復元内容の確認：{opened.info.fileName}</div>
              <div style={smallStyle}>
                形式：{opened.info.kind === 'full' ? '制作ZIP' : '軽量JSON'}・v{opened.info.version}・
                {opened.info.scope === 'complete'
                  ? '完全な単一バックアップ'
                  : opened.info.scope === 'split'
                    ? `分割バックアップ ${opened.info.part?.index}/${opened.info.part?.total}`
                    : '選択作品バックアップ'}
                {opened.info.exportedAt ? `・書き出し ${opened.info.exportedAt.slice(0, 10)}` : ''}
                <br />
                作品 {opened.info.works.length}件・素材 {opened.info.assetCount}件・ログ {opened.info.sessionCount}件・{opened.info.memoryCount ? <span data-backup-memories>{paperLabel('自分の思い出 {0}件・', [opened.info.memoryCount])}</span> : null}
                音声/制作記録 {opened.info.audioCount}件・設定 {opened.info.prefsCount}件
                <br />素材の表示名・メモ：{opened.info.includeMeta ? '収録' : 'なし'} ／ 素材のごみ箱：{opened.info.includeTrash ? '収録' : 'なし'} ／ <span data-take-draft-preview data-included={opened.info.includeTakeDraft ? 'true' : 'false'} data-count={opened.info.takeDraftCount ?? 0}>読み上げ下書き：{opened.info.includeTakeDraft ? `収録（${opened.info.takeDraftCount ?? 0}件）` : 'なし'}</span>
                <br /><span
                  data-line-trash-preview
                  data-included={lineTrashPreview.included ? 'true' : 'false'}
                  data-count={lineTrashPreview.count}
                >{lineTrashPreview.label}</span>
              </div>
              <div data-line-trash-restore-note style={smallStyle}>{lineTrashPreview.restoreNote}</div>
              {opened.info.warnings.map((w) => (
                <div key={w} style={{ fontSize: 12, color: 'color-mix(in srgb, var(--fuf-text) 70%, orange)', lineHeight: 1.6 }}>
                  ⚠ {w}
                </div>
              ))}
              <div style={rowStyle}>
                <span style={smallStyle}>復元する作品（{restoreSelected.size}/{opened.info.works.length}）</span>
                <button type="button" disabled={busy} onClick={selectAllRestore}>
                  全選択
                </button>
                <button type="button" disabled={busy} onClick={() => setRestoreSelected(new Set())}>
                  全解除
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {opened.info.works.map((w) => (
                  <label
                    key={w.id}
                    style={{
                      fontSize: 12.5,
                      display: 'flex',
                      gap: 6,
                      alignItems: 'center',
                      opacity: opened.info.kind === 'light' && w.localMatch === false ? 0.65 : 1,
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={restoreSelected.has(w.id)}
                      disabled={busy || !restorable(w)}
                      onChange={() => toggleRestore(w.id)}
                    />
                    <span className="byobu-shelf-pick">
                      <span className="byobu-shelf-pick-name">
                        <span data-i18n-ignore>{w.name}</span>
                      </span>
                      <small style={{ color: 'var(--fuf-prose)' }}>
                        素材{w.assetCount}・ログ{w.sessions}・音声{w.audio}（制作{w.projectAudio}）
                        {opened.info.kind === 'light' ? (w.localMatch ? '・端末に一致' : '・端末に一致なし') : ''}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
              <fieldset style={{ minWidth: 0, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <legend>復元方法</legend>
                <label>
                  <input
                    type="radio"
                    name="restore-mode"
                    checked={effectiveRestoreMode === 'new'}
                    disabled={busy}
                    onChange={() => setRestoreMode('new')}
                  />{' '}
                  別作品として追加（新しいID・既定）
                  <div style={smallStyle}>
                    選択した作品だけを新しいIDで追加します。素材・テイク・採用・メモのリンクは保たれ、既存のデータと設定は変更しません。
                  </div>
                </label>
                <label style={{ opacity: replaceCheck.ok ? 1 : 0.55 }}>
                  <input
                    type="radio"
                    name="restore-mode"
                    checked={effectiveRestoreMode === 'replace'}
                    disabled={busy || !replaceCheck.ok}
                    onChange={() => setRestoreMode('replace')}
                  />{' '}
                  すべて置き換える（現在の作品・素材・ログ・音声・設定・削除した台詞の保管分を削除）
                  <div style={smallStyle}>
                    {replaceCheck.ok
                      ? `確認ダイアログのあとで現在の環境をバックアップ時点に置き換えます。置換前のデータは失われるため、必要なら先にバックアップを保存してください。${lineTrashReplaceGuardText()}`
                      : replaceCheck.reason ?? '完全な単一バックアップの全作品を選択したときだけ選べます。'}
                  </div>
                  {effectiveRestoreMode === 'replace' && (
                    <div style={{ ...smallStyle, marginTop: 6, padding: '6px 8px', borderLeft: '3px solid var(--fuf-accent)', borderRadius: 4, background: 'var(--fuf-surface2)', color: 'var(--fuf-text)' }} data-restore-close-tabs>
                      <b>ほかのタブやウィンドウで屏風を開いている場合は、先にすべて閉じてください。古い版の画面が残っていると、復元した作品がそこから変わったり、消えたりすることがあります。</b>
                    </div>
                  )}
                </label>
              </fieldset>
              <div style={rowStyle}>
                <button
                  type="button"
                  disabled={busy || !restoreSelected.size}
                  onClick={() => void runRestore()}
                >
                  {effectiveRestoreMode === 'replace' ? 'すべて置き換えて復元' : '新しいIDで追加して復元'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setOpened(null);
                    setRestoreSelected(new Set());
                    setRestoreMode('new');
                    setInfo('');
                  }}
                >
                  取り消す
                </button>
                {restoreBusy ? <small role="status">復元中…</small> : null}
              </div>
            </div>
          ) : null}
        </div>

        {canKeep ? <div className="byobu-shelf-glass" data-shelf-card="app" style={boxStyle}><PwaSettings shelf /></div> : null}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
          <button
            type="button"
            disabled={locked}
            onClick={() => {
              if (window.confirm('カートリッジ、アセット、ログ、設定、生成音声・テイク・素材のごみ箱・削除した台詞の保管分をすべて削除します。よろしいですか？')) {
                void deleteAll();
              }
            }}
          >
            全データ削除
          </button>
        </div>
      </div>
      {newWorkOpen ? (
        <NewWorkFeature.Component
          onClose={() => setNewWorkOpen(false)}
          featureName="new-work"
          fallback={
            <div
              role="dialog"
              aria-modal="true"
              aria-label="新しい作品をつくる"
              data-lazy-loading="new-work"
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1000,
                background: 'rgba(0, 0, 0, 0.55)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
              }}
            >
              <div
                style={{
                  background: 'var(--fuf-surface)',
                  border: '1px solid var(--fuf-border)',
                  borderRadius: 12,
                  padding: '20px 24px',
                  color: 'var(--fuf-text)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  fontSize: 13.5,
                }}
              >
                <span>新規作成画面を読み込み中…</span>
                <button
                  type="button"
                  onClick={() => setNewWorkOpen(false)}
                  style={{ minHeight: 44, padding: '8px 14px', borderRadius: 8 }}
                >
                  キャンセル
                </button>
              </div>
            </div>
          }
          errorTitle="新規作成画面を読み込めませんでした。"
          dismissLabel="閉じる"
          onDismiss={() => setNewWorkOpen(false)}
        />
      ) : null}
    </div>
  );
};
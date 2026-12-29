import {useMemo, useState} from 'react';
import {
  buildDeleteOp,
  collectDeleteAnchors,
  defaultDeleteChoices,
  defaultInsertSpeaker,
  deleteChoicesComplete,
  previewStructure,
  probeNextAvailability,
  safeAvailableSpeakers,
  safeInsertSpeakerGroups,
} from './structureModel';
import type {DeleteOp, ImpactChoice, InsertOp} from './structureModel';
import {offstageSpeakerWarnings} from '../../core/structurePlan';
import type {SpeakerGroups} from '../../core/speakerEdit';
import {OffstageWarning} from './OffstageWarning';
import {t, useLanguage} from '../../i18n/runtime';
import {
  OFFSTAGE_TOGGLE_LABEL,
  offstageVoiceOnlyNote,
  speakerGroupLabel,
  type SpeakerGroupKey,
} from './speakerModel';

export type StructureMode = 'insert' | 'delete' | 'undo' | 'redo';

interface Props {
  mode: StructureMode;
  script: any;
  index: number;
  cast: Record<string, any>;
  dirty: boolean;
  busy: boolean;
  onCancel: () => void;
  onSaveFirst: () => Promise<void>;
  onInsert: (index: number, op: InsertOp, target: number) => Promise<void>;
  onDelete: (index: number, op: DeleteOp, target: number) => Promise<void>;
  onHistory: (action: 'undo' | 'redo') => Promise<void>;
}

const errorMessage = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

export function StructureDialog({
  mode, script, index, cast, dirty, busy, onCancel, onSaveFirst, onInsert, onDelete, onHistory,
}: Props) {
  const lang = useLanguage();
  const [stage, setStage] = useState<'save-needed' | 'form'>(dirty ? 'save-needed' : 'form');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [offstageOptIn, setOffstageOptIn] = useState(false);

  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  const targetLine = lines[index] ?? {};
  const currentSpeaker: string = typeof targetLine.speaker === 'string' ? targetLine.speaker : '';
  const actorName = cast?.[currentSpeaker]?.name ?? currentSpeaker;
  const lineText = typeof targetLine.text === 'string' ? targetLine.text : '';
  const snippet = lineText.length > 26 ? `${lineText.slice(0, 26)}…` : lineText;

  /* ---------- insert state ---------- */
  const [before, setBefore] = useState(false);
  const [includeOffstage, setIncludeOffstage] = useState(false);
  const [speaker, setSpeaker] = useState(() =>
    defaultInsertSpeaker(safeAvailableSpeakers(script, index, false), currentSpeaker));
  const [text, setText] = useState('');
  const insertGroups = useMemo<SpeakerGroups>(() => {
    if (mode !== 'insert') return {narrator: [], onstage: [], offstage: []};
    const all = safeInsertSpeakerGroups(script, index, before);
    return includeOffstage ? all : {narrator: all.narrator, onstage: all.onstage, offstage: []};
  }, [mode, script, index, before, includeOffstage]);
  const available = useMemo(
    () => (mode === 'insert'
      ? [...insertGroups.narrator, ...insertGroups.onstage, ...insertGroups.offstage]
      : []),
    [mode, insertGroups],
  );
  const speakerValue = available.includes(speaker) ? speaker : defaultInsertSpeaker(available, currentSpeaker);
  const selectedOffstage = !!speakerValue && insertGroups.offstage.includes(speakerValue);

  function toggleOffstage(next: boolean) {
    setIncludeOffstage(next);
    setError('');
    if (!next) {
      const list = safeAvailableSpeakers(script, index, before, false);
      setSpeaker(prev => (list.includes(prev) ? prev : defaultInsertSpeaker(list, currentSpeaker)));
    }
  }

  /* ---------- delete state ---------- */
  const anchors = useMemo(
    () => (mode === 'delete' ? collectDeleteAnchors(script, index) : []),
    [mode, script, index],
  );
  const nextAvailable = useMemo(
    () => (mode === 'delete' ? probeNextAvailability(script, index, anchors) : {}),
    [mode, script, index, anchors],
  );
  const [choices, setChoices] = useState<Record<string, ImpactChoice | undefined>>(() =>
    mode === 'delete' ? defaultDeleteChoices(anchors, nextAvailable) : {});

  /* ---------- previews (always validated by planStructure) ---------- */
  const insertOp: InsertOp = {kind: 'insert', before, speaker: speakerValue, text, includeOffstage};
  const insertPreview = mode === 'insert' && stage === 'form'
    ? (speakerValue
      ? previewStructure(script, index, insertOp)
      : {next: null, error: '追加できる話者がいません。'})
    : null;
  const deleteReady = mode === 'delete' && deleteChoicesComplete(anchors, choices);
  const deleteOp = deleteReady ? buildDeleteOp(anchors, choices) : null;
  const deletePreview = mode === 'delete' && stage === 'form' && deleteOp
    ? previewStructure(script, index, deleteOp)
    : null;
  const offstageWarnings = useMemo(
    () => (mode === 'delete' && deletePreview?.next ? offstageSpeakerWarnings(script, deletePreview.next) : []),
    [mode, script, deletePreview?.next],
  );
  const needsOffstageOptIn = offstageWarnings.length > 0 && !offstageOptIn;

  function chooseImpact(key: string, value: ImpactChoice) {
    setChoices(prev => ({...prev, [key]: value}));
    setOffstageOptIn(false);
    setError('');
  }

  async function saveFirst() {
    if (working || busy) return;
    setWorking(true);
    setError('');
    try {
      await onSaveFirst();
      if (mode === 'undo' || mode === 'redo') {
        await onHistory(mode);
      } else {
        setStage('form');
      }
    } catch (e) {
      setError(errorMessage(e, '本文を保存できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  async function confirmInsert() {
    if (working || busy || !insertPreview?.next) return;
    setWorking(true);
    setError('');
    try {
      await onInsert(index, insertOp, before ? index : index + 1);
    } catch (e) {
      setError(errorMessage(e, '行を追加できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  async function confirmDelete() {
    if (working || busy || !deleteOp || !deletePreview?.next || needsOffstageOptIn) return;
    setWorking(true);
    setError('');
    try {
      const remaining = lines.length - 1;
      const target = remaining <= 0 ? 0 : Math.max(0, Math.min(index, remaining - 1));
      await onDelete(index, deleteOp, target);
    } catch (e) {
      setError(errorMessage(e, '行を削除できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  const disabled = working || busy;

  const cancelButton = (
    <button type="button" data-structure-cancel disabled={disabled} autoFocus onClick={onCancel}>
      キャンセル
    </button>
  );

  if (mode === 'undo' || mode === 'redo') {
    const actionLabel = mode === 'undo' ? '元に戻す' : 'やり直す';
    return (
      <div
        className="script-confirm script-structure"
        role="alertdialog"
        aria-modal="true"
        aria-label={`構造を${actionLabel}`}
        data-structure-dialog
        data-kind={mode}
        data-stage="save-needed"
      >
        <div>
          <strong>未保存の変更があります</strong>
          <p>行の追加・削除を{actionLabel}前に、本文の変更を保存してください。保存せずに構造だけを{actionLabel}ことはできません。</p>
          {error && <div role="alert" className="script-error" data-structure-error>{error}</div>}
          <div className="script-confirm-actions">
            <button type="button" className="primary" data-structure-save disabled={disabled} onClick={() => void saveFirst()}>
              {disabled ? '保存中…' : `保存して${actionLabel}`}
            </button>
            {cancelButton}
          </div>
        </div>
      </div>
    );
  }

  if (stage === 'save-needed') {
    const actionLabel = mode === 'insert' ? '行を追加' : '行を削除';
    return (
      <div
        className="script-confirm script-structure"
        role="alertdialog"
        aria-modal="true"
        aria-label={actionLabel}
        data-structure-dialog
        data-kind={mode}
        data-stage="save-needed"
      >
        <div>
          <strong>未保存の変更があります</strong>
          <p>{actionLabel}するには、先に本文の変更を保存してください。保存せずに{actionLabel}することはできません。</p>
          {error && <div role="alert" className="script-error" data-structure-error>{error}</div>}
          <div className="script-confirm-actions">
            <button type="button" className="primary" data-structure-save disabled={disabled} onClick={() => void saveFirst()}>
              {disabled ? '保存中…' : `保存して${mode === 'insert' ? '追加へ' : '削除へ'}`}
            </button>
            {cancelButton}
          </div>
        </div>
      </div>
    );
  }

  if (mode === 'insert') {
    return (
      <div
        className="script-confirm script-structure"
        role="alertdialog"
        aria-modal="true"
        aria-label="行を追加"
        data-structure-dialog
        data-kind="insert"
        data-stage="form"
      >
        <div>
          <strong>行を追加</strong>
          <p>{index + 1}行目（{actorName}）の{before ? '前（上）' : '後（下）'}に新しい行を追加します。</p>

          <fieldset className="script-structure-choices">
            <legend>追加する位置</legend>
            <label>
              <input
                type="radio"
                name="structure-position"
                data-insert-before
                checked={before}
                disabled={disabled}
                onChange={() => {
                  setBefore(true);
                  const list = safeAvailableSpeakers(script, index, true, includeOffstage);
                  if (!list.includes(speakerValue)) setSpeaker(defaultInsertSpeaker(list, currentSpeaker));
                  setError('');
                }}
              />
              <span>この行の前（上）</span>
            </label>
            <label>
              <input
                type="radio"
                name="structure-position"
                data-insert-after
                checked={!before}
                disabled={disabled}
                onChange={() => {
                  setBefore(false);
                  const list = safeAvailableSpeakers(script, index, false, includeOffstage);
                  if (!list.includes(speakerValue)) setSpeaker(defaultInsertSpeaker(list, currentSpeaker));
                  setError('');
                }}
              />
              <span>この行の後（下）</span>
            </label>
          </fieldset>

          <label className="script-structure-field">
            <span>話者</span>
            <select
              data-insert-speaker
              aria-label="追加する行の話者"
              value={speakerValue}
              disabled={disabled || available.length === 0}
              onChange={e => { setSpeaker(e.target.value); setError(''); }}
            >
              {available.length === 0 && <option value="">追加できる話者がいません</option>}
              {(['narrator', 'onstage', 'offstage'] as SpeakerGroupKey[]).map(key => (
                insertGroups[key].length > 0 ? (
                  <optgroup key={key} label={speakerGroupLabel(key)} data-speaker-group={key}>
                    {insertGroups[key].map(id => (
                      <option key={id} value={id}>{cast?.[id]?.name ?? id}</option>
                    ))}
                  </optgroup>
                ) : null
              ))}
            </select>
          </label>

          <label className="script-structure-check script-structure-offstage">
            <input
              type="checkbox"
              data-insert-offstage
              data-offstage-toggle
              checked={includeOffstage}
              disabled={disabled}
              onChange={e => toggleOffstage(e.target.checked)}
            />
            <span>{OFFSTAGE_TOGGLE_LABEL}</span>
          </label>
          <small
            className="script-structure-voice-note"
            data-offstage-note
            data-voice-only="true"
            data-selected-offstage={selectedOffstage ? 'true' : 'false'}
          >
            {offstageVoiceOnlyNote()}
            {selectedOffstage && speakerValue ? ` 選択中：${cast?.[speakerValue]?.name ?? speakerValue}は声のみで、舞台上には表示されません。` : ''}
          </small>

          <label className="script-structure-field">
            <span>本文</span>
            <textarea
              data-insert-text
              aria-label="追加する行の本文"
              rows={3}
              spellCheck={false}
              value={text}
              disabled={disabled}
              onChange={e => { setText(e.target.value); setError(''); }}
            />
          </label>

          <section
            className="script-structure-preview"
            data-structure-preview
            data-valid={insertPreview?.next ? 'true' : 'false'}
            aria-label="追加プレビュー"
          >
            <strong>プレビュー</strong>
            {insertPreview?.error ? (
              <p role="alert" className="script-error" data-structure-error>{insertPreview.error}</p>
            ) : (
              <p data-structure-preview-text>
                {index + 1}行目の{before ? '前' : '後'}に「{cast?.[speakerValue]?.name ?? speakerValue}」の行を追加します（{lines.length}行 → {insertPreview?.next?.lines?.length ?? '—'}行）。
              </p>
            )}
            <small>プレビューは実際の台本データで検証しています。話者は追加可能な配役だけを表示します。</small>
          </section>

          {error && <div role="alert" className="script-error" data-structure-error>{error}</div>}
          <div className="script-confirm-actions">
            <button
              type="button"
              className="primary"
              data-structure-confirm
              disabled={disabled || !insertPreview?.next}
              onClick={() => void confirmInsert()}
            >
              {disabled ? '追加中…' : 'この行を追加'}
            </button>
            {cancelButton}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="script-confirm script-structure"
      role="alertdialog"
      aria-modal="true"
      aria-label="行を削除"
      data-structure-dialog
      data-kind="delete"
      data-stage="form"
    >
      <div>
        <strong>行を削除</strong>
        <p>{index + 1}行目（{actorName}）「{snippet}」を削除します。</p>

        <section className="script-structure-impacts" aria-label="削除の影響">
          <strong>引き継ぎ・削除の選択</strong>
          {anchors.length === 0 ? (
            <p data-no-impacts>この行に引き継ぎ対象の登場・退場・入れ替え（開始時・終了時）、CG、背景、場面、演出、音響はありません。</p>
          ) : anchors.map(anchor => (
            <div
              key={anchor.key}
              className="script-impact-item"
              data-impact={anchor.key}
              data-impact-kind={anchor.kind}
            >
              <div className="script-impact-head">
                <span>{anchor.label}</span>
                {anchor.texts
                  ? <small data-i18n-ignore>{anchor.texts.map(([key, values]) => t(key, values, lang)).join(' / ')}</small>
                  : <small>{anchor.detail}</small>}
              </div>
              <div className="script-impact-choices" role="radiogroup" aria-label={t('{0}の扱い', [t(anchor.label, undefined, lang)], lang)}>
                <label>
                  <input
                    type="radio"
                    name={`impact-${anchor.key}`}
                    value="next"
                    data-impact-next
                    checked={choices[anchor.key] === 'next'}
                    disabled={disabled || !nextAvailable[anchor.key]}
                    onChange={() => chooseImpact(anchor.key, 'next')}
                  />
                  <span>次の行へ引き継ぐ</span>
                </label>
                <label>
                  <input
                    type="radio"
                    name={`impact-${anchor.key}`}
                    value="drop"
                    data-impact-drop
                    checked={choices[anchor.key] === 'drop'}
                    disabled={disabled}
                    onChange={() => chooseImpact(anchor.key, 'drop')}
                  />
                  <span>削除する</span>
                </label>
              </div>
              {!nextAvailable[anchor.key] && (
                <small data-impact-conflict>
                  次の行へは引き継げません（最終行、または次の行と競合）。削除する場合は「削除する」を明示的に選んでください。
                </small>
              )}
              {choices[anchor.key] === undefined && (
                <small data-impact-unselected>扱いを選んでください。</small>
              )}
            </div>
          ))}
        </section>

        <div className="script-dup-notes script-structure-notes">
          <small data-structure-delete-note>
            削除した行と、その行に保存されているテイク・メモは端末のごみ箱（「削除した行」）へ移動します。このセッション中は「構造を元に戻す」でも取り消せますが、その履歴は画面を閉じると消えます。他の行へ引き継いだ登場・退場・入れ替え（行の開始時と終了時）、CG、場面、演出、音響は行と一緒には戻りません。行のごみ箱は .byobu・鑑賞版にはまだ含まれません。制作バックアップ（ZIP）で「削除した台詞を含める」を選んだときだけ収録され、選ばない場合は含まれません（既定は除外）。
          </small>
          {anchors.some(anchor => anchor.kind === 'backdrop') && (
            <small>次の行へ引き継いだ背景は、その後に変更していなければ、どの位置へ復元しても元の行へ戻ります。</small>
          )}
        </div>

        <section
          className="script-structure-preview"
          data-structure-preview
          data-valid={deletePreview?.next ? 'true' : 'false'}
          aria-label="削除プレビュー"
        >
          <strong>プレビュー</strong>
          {!deleteReady ? (
            <p data-impact-missing>すべての項目の扱いを選ぶと削除できます。</p>
          ) : deletePreview?.error ? (
            <p role="alert" className="script-error" data-structure-error>{deletePreview.error}</p>
          ) : (
            <p data-structure-preview-text>
              {index + 1}行目を削除します（{lines.length}行 → {deletePreview?.next?.lines?.length ?? '—'}行）。残る行に合わせて演出・音響の参照を調整します。
            </p>
          )}
          <small>プレビューは実際の台本データで検証しています。</small>
        </section>

        <OffstageWarning
          warnings={offstageWarnings}
          checked={offstageOptIn}
          onCheckedChange={setOffstageOptIn}
          actionLabel="削除後"
        />

        {error && <div role="alert" className="script-error" data-structure-error>{error}</div>}
        <div className="script-confirm-actions">
          <button
            type="button"
            className="primary"
            data-structure-confirm
            disabled={disabled || !deleteReady || !deletePreview?.next || needsOffstageOptIn}
            onClick={() => void confirmDelete()}
          >
            {disabled ? '削除中…' : 'この行を削除'}
          </button>
          {cancelButton}
        </div>
      </div>
    </div>
  );
}

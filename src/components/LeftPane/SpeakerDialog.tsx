import { useEffect, useMemo, useRef, useState } from 'react';
import { speakerChoices, type SpeakerDecision } from '../../core/speakerEdit.ts';
import {
  OFFSTAGE_TOGGLE_LABEL,
  defaultSpeakerTarget,
  offstageVoiceOnlyNote,
  speakerDecisionSummary,
  speakerGroupLabel,
  speakerGroupsSafe,
  speakerName,
  type SpeakerGroupKey,
} from './speakerModel';

interface Props {
  script: any;
  index: number;
  cast: Record<string, any>;
  dirty: boolean;
  busy: boolean;
  onCancel: () => void;
  onSaveFirst: () => Promise<void>;
  onConfirm: (index: number, speaker: string, decision: SpeakerDecision, includeOffstage: boolean) => Promise<void>;
}

const errorMessage = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

export function SpeakerDialog({
  script, index, cast, dirty, busy, onCancel, onSaveFirst, onConfirm,
}: Props) {
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  const line = lines[index] ?? {};
  const currentSpeaker: string = typeof line.speaker === 'string' ? line.speaker : '';
  const oldName = speakerName(cast, currentSpeaker);
  const lineText = typeof line.text === 'string' ? line.text : '';
  const snippet = lineText.length > 26 ? `${lineText.slice(0, 26)}…` : lineText;
  const embedded = Array.isArray(line.audioParts) && line.audioParts.length > 0;

  const allGroups = useMemo(
    () => speakerGroupsSafe(script, index),
    [script, index],
  );
  const [includeOffstage, setIncludeOffstage] = useState(false);
  const groups = useMemo(
    () => (includeOffstage
      ? allGroups
      : {narrator: allGroups.narrator, onstage: allGroups.onstage, offstage: []}),
    [allGroups, includeOffstage],
  );
  const choices = useMemo(
    () => [...groups.narrator, ...groups.onstage, ...groups.offstage],
    [groups],
  );

  const [stage, setStage] = useState<'save-needed' | 'form'>(dirty ? 'save-needed' : 'form');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(() =>
    defaultSpeakerTarget(speakerChoices(script, index), currentSpeaker));
  const [decision, setDecision] = useState<SpeakerDecision>('detach');
  const selectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (stage !== 'form') return;
    try { selectRef.current?.focus({ preventScroll: true }); } catch { selectRef.current?.focus(); }
  }, [stage]);

  const speakerValue = choices.includes(selected)
    ? selected
    : defaultSpeakerTarget(choices, currentSpeaker);
  const newName = speakerValue ? speakerName(cast, speakerValue) : '—';
  const sameSpeaker = !!speakerValue && speakerValue === currentSpeaker;
  const validTarget = !!speakerValue && !sameSpeaker && choices.includes(speakerValue);
  const isOffstageSelected = !!speakerValue && allGroups.offstage.includes(speakerValue);
  const summary = speakerValue
    ? speakerDecisionSummary(decision, oldName, newName, embedded)
    : '変更後の話者を選ぶと、音声の扱いを確認できます。';
  const disabled = working || busy;

  async function saveFirst() {
    if (disabled) return;
    setWorking(true);
    setError('');
    try {
      await onSaveFirst();
      setStage('form');
    } catch (e) {
      setError(errorMessage(e, '本文を保存できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  function toggleOffstage(next: boolean) {
    setIncludeOffstage(next);
    setError('');
    if (!next) {
      const list = [...allGroups.narrator, ...allGroups.onstage];
      setSelected(prev => (list.includes(prev) ? prev : defaultSpeakerTarget(list, currentSpeaker)));
    }
  }

  async function confirm() {
    if (disabled || !validTarget) return;
    setWorking(true);
    setError('');
    try {
      await onConfirm(index, speakerValue, decision, includeOffstage);
    } catch (e) {
      setError(errorMessage(e, '話者を変更できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  const cancelButton = (autoFocus = false) => (
    <button
      type="button"
      data-speaker-cancel
      disabled={disabled}
      autoFocus={autoFocus}
      onClick={onCancel}
    >
      キャンセル
    </button>
  );

  if (stage === 'save-needed') {
    return (
      <div
        className="script-confirm script-speaker"
        role="alertdialog"
        aria-modal="true"
        aria-label="話者を変更"
        data-speaker-dialog
        data-stage="save-needed"
      >
        <div>
          <strong>未保存の変更があります</strong>
          <p>話者を変更するには、先に本文の変更を保存してください。保存せずに話者を変更することはできません。</p>
          {error && <div role="alert" className="script-error" data-speaker-error>{error}</div>}
          <div className="script-confirm-actions">
            <button
              type="button"
              className="primary"
              data-speaker-save
              disabled={disabled}
              onClick={() => void saveFirst()}
            >
              {disabled ? '保存中…' : '保存して話者変更へ'}
            </button>
            {cancelButton(true)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="script-confirm script-speaker"
      role="alertdialog"
      aria-modal="true"
      aria-label="話者を変更"
      data-speaker-dialog
      data-stage="form"
    >
      <div>
        <strong>話者を変更</strong>
        <p>
          {index + 1}行目{snippet ? `「${snippet}」` : ''}の話者を変更します。
        </p>

        <div className="script-speaker-compare" aria-label="話者の変更前後">
          <div>
            <span>変更前の話者</span>
            <strong data-speaker-old>{oldName}</strong>
            {oldName !== currentSpeaker && <small>{currentSpeaker}</small>}
          </div>
          <div>
            <span>変更後の話者</span>
            <strong data-speaker-new>{newName}</strong>
            {speakerValue && newName !== speakerValue && <small>{speakerValue}</small>}
          </div>
        </div>

        <label className="script-structure-field script-speaker-field">
          <span>新しい話者（この行で選べる話者：{choices.length}人）</span>
          <select
            ref={selectRef}
            data-speaker-select
            aria-label="新しい話者"
            value={speakerValue}
            disabled={disabled || choices.length === 0}
            onChange={e => { setSelected(e.target.value); setError(''); }}
          >
            {choices.length === 0 && <option value="">変更できる話者がいません</option>}
            {(['narrator', 'onstage', 'offstage'] as SpeakerGroupKey[]).map(key => (
              groups[key].length > 0 ? (
                <optgroup key={key} label={speakerGroupLabel(key)} data-speaker-group={key}>
                  {groups[key].map(id => (
                    <option key={id} value={id}>{speakerName(cast, id)}</option>
                  ))}
                </optgroup>
              ) : null
            ))}
          </select>
        </label>
        <label className="script-speaker-offstage script-structure-check">
          <input
            type="checkbox"
            data-speaker-offstage
            data-offstage-toggle
            checked={includeOffstage}
            disabled={disabled}
            onChange={e => toggleOffstage(e.target.checked)}
          />
          <span>{OFFSTAGE_TOGGLE_LABEL}</span>
        </label>
        <small
          className="script-speaker-voice-note"
          data-offstage-note
          data-voice-only="true"
          data-selected-offstage={isOffstageSelected ? 'true' : 'false'}
        >
          {offstageVoiceOnlyNote()}
          {isOffstageSelected && speakerValue ? ` 選択中：${newName}は声のみで、舞台上には表示されません。` : ''}
        </small>
        {sameSpeaker && (
          <small className="script-speaker-invalid" data-speaker-invalid role="alert">
            同じ話者です。別の話者を選んでください。
          </small>
        )}
        {!sameSpeaker && !speakerValue && (
          <small className="script-speaker-invalid" data-speaker-invalid role="alert">
            変更できる話者がいません。
          </small>
        )}

        <fieldset className="script-speaker-decisions" aria-label="音声の扱い">
          <legend>音声の扱い</legend>
          <label>
            <input
              type="radio"
              name="speaker-decision"
              value="detach"
              data-speaker-decision="detach"
              checked={decision === 'detach'}
              disabled={disabled}
              onChange={() => { setDecision('detach'); setError(''); }}
            />
            <span>
              音声を解除（既定）
              <small>変更前の音声をこの行から解除します。テイクとメモは残ります。</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="speaker-decision"
              value="keep"
              data-speaker-decision="keep"
              checked={decision === 'keep'}
              disabled={disabled}
              onChange={() => { setDecision('keep'); setError(''); }}
            />
            <span>
              変更前の音声を残す
              <small>古い話者の声をそのまま使います。新しい話者の声には切り替わりません。</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="speaker-decision"
              value="pending"
              data-speaker-decision="pending"
              checked={decision === 'pending'}
              disabled={disabled}
              onChange={() => { setDecision('pending'); setError(''); }}
            />
            <span>
              確認待ち（保留）にする
              <small>音声は残しますが、確認が済むまで再生できません。</small>
            </span>
          </label>
        </fieldset>

        <section
          className="script-speaker-warning"
          data-speaker-warning
          data-decision={decision}
          role="status"
          aria-label="選んだ扱いの説明"
        >
          <small>{summary}</small>
        </section>

        <div className="script-dup-notes">
          <small>保存済みのテイクとメモは削除されません。音声を解除すると、この行に採用中の音声だけが切り離されます。</small>
        </div>

        {error && <div role="alert" className="script-error" data-speaker-error>{error}</div>}
        <div className="script-confirm-actions">
          <button
            type="button"
            className="primary"
            data-speaker-confirm
            disabled={disabled || !validTarget}
            onClick={() => void confirm()}
          >
            {disabled ? '変更中…' : '話者を変更'}
          </button>
          {cancelButton()}
        </div>
      </div>
    </div>
  );
}

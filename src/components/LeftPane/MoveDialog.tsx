import {useMemo, useState} from 'react';
import {
  defaultMoveSelection,
  movePreview,
  moveSelectionForFinal,
  moveTargetOptions,
} from './moveModel';
import type {MoveOp, MovePosition, MoveSelection} from './moveModel';
import {offstageSpeakerWarnings} from '../../core/structurePlan';
import {OffstageWarning} from './OffstageWarning';
import './moveDialog.css';

interface Props {
  script: any;
  index: number;
  cast: Record<string, any>;
  dirty: boolean;
  busy: boolean;
  onCancel: () => void;
  onSaveFirst: () => Promise<void>;
  onMove: (index: number, op: MoveOp, target: number) => Promise<void>;
}

const errorMessage = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

function snippet(text: string, max = 26): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Move the selected line up/down or before/after another line, with planner-backed impact preview. */
export function MoveDialog({script, index, cast, dirty, busy, onCancel, onSaveFirst, onMove}: Props) {
  const lines: any[] = Array.isArray(script?.lines) ? script.lines : [];
  const count = lines.length;
  const line = lines[index] ?? {};
  const speakerId = typeof line.speaker === 'string' ? line.speaker : '';
  const actorName = cast?.[speakerId]?.name ?? speakerId;
  const lineText = typeof line.text === 'string' ? line.text : '';

  const [stage, setStage] = useState<'save-needed' | 'form'>(dirty ? 'save-needed' : 'form');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<MoveSelection>(() => defaultMoveSelection(index, count));
  const [positionFocus, setPositionFocus] = useState<MovePosition>(() => defaultMoveSelection(index, count).position);
  const [offstageOptIn, setOffstageOptIn] = useState(false);

  const targetOptions = useMemo(() => moveTargetOptions(script, index), [script, index]);
  const preview = useMemo(
    () => movePreview(script, index, selection),
    [script, index, selection],
  );
  const offstageWarnings = useMemo(
    () => (preview.valid && preview.next ? offstageSpeakerWarnings(script, preview.next) : []),
    [script, preview.valid, preview.next],
  );
  const needsOffstageOptIn = offstageWarnings.length > 0 && !offstageOptIn;
  const disabled = working || busy;
  const canMove = count > 1;

  function choose(next: MoveSelection) {
    setSelection(next);
    setPositionFocus(next.position);
    setOffstageOptIn(false);
    setError('');
  }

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

  async function confirm() {
    if (disabled || !preview.valid || needsOffstageOptIn) return;
    setWorking(true);
    setError('');
    try {
      await onMove(index, {kind: 'move', to: preview.to}, preview.to);
    } catch (e) {
      setError(errorMessage(e, '行を移動できませんでした。'));
    } finally {
      setWorking(false);
    }
  }

  const cancelButton = (
    <button
      type="button"
      data-move-cancel
      data-structure-cancel
      disabled={disabled}
      autoFocus
      onClick={onCancel}
    >
      キャンセル
    </button>
  );

  if (stage === 'save-needed') {
    return (
      <div
        className="script-confirm script-structure script-move"
        role="alertdialog"
        aria-modal="true"
        aria-label="行を移動"
        data-move-dialog
        data-structure-dialog
        data-kind="move"
        data-stage="save-needed"
      >
        <div>
          <strong>未保存の変更があります</strong>
          <p>行を移動するには、先に本文の変更を保存してください。保存せずに行を移動することはできません。</p>
          {error && <div role="alert" className="script-error" data-move-error>{error}</div>}
          <div className="script-confirm-actions">
            <button type="button" className="primary" data-move-save data-structure-save disabled={disabled} onClick={() => void saveFirst()}>
              {disabled ? '保存中…' : '保存して移動へ'}
            </button>
            {cancelButton}
          </div>
        </div>
      </div>
    );
  }

  const quickUp = () => {
    if (index <= 0) return;
    choose(moveSelectionForFinal(index, index - 1));
  };
  const quickDown = () => {
    if (index >= count - 1) return;
    choose(moveSelectionForFinal(index, index + 1));
  };
  const targetFor = (target: number, position: MovePosition) => ({target, position});

  return (
    <div
      className="script-confirm script-structure script-move"
      role="alertdialog"
      aria-modal="true"
      aria-label="行を移動"
      data-move-dialog
      data-structure-dialog
      data-kind="move"
      data-stage="form"
    >
      <div>
        <strong>行を移動</strong>
        <p>{index + 1}行目（{actorName}）「{snippet(lineText)}」を別の位置へ移動します。</p>

        <fieldset className="script-move-quick" disabled={disabled}>
          <legend>1つずつ移動</legend>
          <button
            type="button"
            data-move-up
            disabled={disabled || index <= 0}
            title={index <= 0 ? '先頭の行は上へ移動できません。' : '1つ上へ移動'}
            onClick={quickUp}
          >↑ 1つ上へ</button>
          <button
            type="button"
            data-move-down
            disabled={disabled || index >= count - 1}
            title={index >= count - 1 ? '最後の行は下へ移動できません。' : '1つ下へ移動'}
            onClick={quickDown}
          >↓ 1つ下へ</button>
          <small data-move-boundary>
            {count <= 1
              ? '移動できる行がありません。'
              : index <= 0
                ? '先頭の行は上へ移動できません。'
                : index >= count - 1
                  ? '最後の行は下へ移動できません。'
                  : '上下のボタン、または下の移動先を選んでください。'}
          </small>
        </fieldset>

        <label className="script-structure-field">
          <span>移動先の行</span>
          <select
            data-move-target
            aria-label="移動先の行"
            value={selection.target}
            disabled={disabled || !canMove}
            onChange={e => {
              const target = Number(e.target.value);
              choose(targetFor(target, positionFocus));
            }}
          >
            {targetOptions.map(option => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>

        <fieldset className="script-structure-choices script-move-positions" disabled={disabled || !canMove}>
          <legend>移動先の行のどこへ入れるか</legend>
          <label>
            <input
              type="radio"
              name="move-position"
              data-move-before
              checked={positionFocus === 'before'}
              disabled={disabled || !canMove}
              onChange={() => choose(targetFor(selection.target, 'before'))}
            />
            <span>この行の前（上）</span>
          </label>
          <label>
            <input
              type="radio"
              name="move-position"
              data-move-after
              checked={positionFocus === 'after'}
              disabled={disabled || !canMove}
              onChange={() => choose(targetFor(selection.target, 'after'))}
            />
            <span>この行の後（下）</span>
          </label>
        </fieldset>

        <section
          className="script-structure-preview"
          data-move-preview
          data-valid={preview.valid ? 'true' : 'false'}
          data-to={Number.isInteger(preview.to) ? String(preview.to) : ''}
          aria-label="移動プレビュー"
        >
          <strong>移動プレビュー</strong>
          {preview.error ? (
            <p role="alert" className="script-error" data-move-error>{preview.error}</p>
          ) : (
            <p data-move-preview-text>
              {index + 1}行目を{preview.to + 1}行目へ移動します（{count}行のまま）。行番号を参照する演出・音響は、移動後の行に合わせて調整します。
            </p>
          )}
          <div className="script-move-impacts" data-move-impacts>
            <small>影響される項目</small>
            {preview.impacts.length > 0 ? (
              <ul>
                {preview.impacts.map((impact, i) => (
                  <li key={`${i}:${impact}`} data-move-impact-item>{impact}</li>
                ))}
              </ul>
            ) : (
              <small data-move-no-impact>
                {preview.error ? '移動先が決まると影響を表示します。' : '移動に伴って調整される演出・音響の参照はありません。'}
              </small>
            )}
          </div>
          <small>プレビューは実際の台本データで検証しています。移動できない位置では確定できません。</small>
        </section>

        <OffstageWarning
          warnings={offstageWarnings}
          checked={offstageOptIn}
          onCheckedChange={setOffstageOptIn}
          actionLabel="移動後"
        />

        {error && <div role="alert" className="script-error" data-move-error>{error}</div>}
        <div className="script-confirm-actions">
          <button
            type="button"
            className="primary"
            data-move-confirm
            data-structure-confirm
            disabled={disabled || !preview.valid || needsOffstageOptIn}
            onClick={() => void confirm()}
          >
            {disabled ? '移動中…' : 'この位置へ移動'}
          </button>
          {cancelButton}
        </div>
      </div>
    </div>
  );
}

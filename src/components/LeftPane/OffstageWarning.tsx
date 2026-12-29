import type {OffstageSpeakerWarning} from '../../core/structurePlan';
import {
  offstageOptInLabel,
  offstageWarningHeading,
  offstageWarningItemLabel,
  offstageWarningSummary,
} from './offstageWarningModel';

interface Props {
  warnings: OffstageSpeakerWarning[];
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  actionLabel: string;
}

/** Explicit opt-in warning for lines whose speaker becomes offstage after a structural edit. */
export function OffstageWarning({warnings, checked, onCheckedChange, actionLabel}: Props) {
  if (!warnings.length) return null;
  return (
    <section
      className="script-offstage"
      data-offstage-warning
      data-count={warnings.length}
      data-lines={warnings.map(w => w.afterLine).join(',')}
      role="group"
      aria-label="舞台にいない話者の確認"
    >
      <strong data-offstage-heading>{offstageWarningHeading(warnings.length)}</strong>
      <p data-offstage-lead>
        {actionLabel}、次の行は話者が舞台にいない状態になります。台詞と音声（埋込音声・保存テイク・メモ）は削除されません。舞台裏からの発話として意図している場合だけ、確認に同意してください。
      </p>
      <ul className="script-offstage-list">
        {warnings.map(warning => (
          <li
            key={warning.lineId || `${warning.speaker}:${warning.afterLine}`}
            data-offstage-item
            data-line={warning.afterLine}
            data-before-line={warning.beforeLine ?? ''}
            data-line-id={warning.lineId}
            data-speaker={warning.speaker}
            data-voice={warning.hasVoice ? 'true' : 'false'}
          >
            <span data-offstage-item-label>{offstageWarningItemLabel(warning)}</span>
            {warning.hasVoice && (
              <small data-offstage-voice>この行の音声は残ります（再生・書き出しの参照は維持）。</small>
            )}
          </li>
        ))}
      </ul>
      <small data-offstage-summary>{offstageWarningSummary(warnings)}</small>
      <label className="script-offstage-optin">
        <input
          type="checkbox"
          data-offstage-optin
          checked={checked}
          onChange={e => onCheckedChange(e.target.checked)}
        />
        <span>{offstageOptInLabel(warnings.length)}</span>
      </label>
    </section>
  );
}

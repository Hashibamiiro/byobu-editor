import type {OffstageSpeakerWarning} from '../../core/structurePlan';

function snippet(text: string, max = 28): string {
  const flat = (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function offstageWarningHeading(count: number): string {
  return `舞台にいない話者の行があります（${Math.max(0, count | 0)}件）`;
}

export function offstageOptInLabel(count: number): string {
  return `意図した舞台外発話として、このまま確定する（${Math.max(0, count | 0)}件）`;
}

export function offstageWarningItemLabel(warning: OffstageSpeakerWarning): string {
  const position = warning.beforeLine !== null && warning.beforeLine !== undefined
    ? `新${warning.afterLine}行目（元${warning.beforeLine}行目）`
    : `新${warning.afterLine}行目（復元する行）`;
  const voice = warning.hasVoice ? '（音声あり）' : '';
  const body = snippet(warning.text);
  return `${position}：${warning.speakerName}${body ? `「${body}」` : ''}${voice}`;
}

export function offstageWarningSummary(warnings: OffstageSpeakerWarning[]): string {
  return warnings
    .map(warning => `${warning.afterLine}行目：${warning.speakerName}${warning.hasVoice ? '（音声あり）' : ''}`)
    .join('、');
}

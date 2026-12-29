import { speakerChoiceGroups, type SpeakerDecision, type SpeakerGroups } from '../../core/speakerEdit.ts';

export const OFFSTAGE_TOGGLE_LABEL = '舞台外の人物も表示する';

export type SpeakerGroupKey = keyof SpeakerGroups;

export function speakerGroupLabel(group: SpeakerGroupKey): string {
  if (group === 'narrator') return '地の文';
  if (group === 'onstage') return '舞台上';
  return '舞台外（声のみ）';
}

/** Explicit note shown wherever offstage (voice-only) speakers can be chosen. */
export function offstageVoiceOnlyNote(): string {
  return '舞台外の人物は声のみで発話し、舞台には表示されません。登場・交代や枠の配置は変更されません。';
}

export function emptySpeakerGroups(): SpeakerGroups {
  return {narrator: [], onstage: [], offstage: []};
}

export function speakerGroupsSafe(script: any, index: number): SpeakerGroups {
  try {
    return speakerChoiceGroups(script, index);
  } catch {
    return emptySpeakerGroups();
  }
}

export function speakerName(cast: Record<string, any> | null | undefined, id: string): string {
  const name = cast?.[id]?.name;
  return typeof name === 'string' && name.trim() ? name : id;
}

export function defaultSpeakerTarget(choices: string[], current: string): string {
  if (!Array.isArray(choices)) return '';
  return choices.find((id) => id !== current) ?? '';
}

/** Plain-Japanese summary of what the chosen audio decision will do. */
export function speakerDecisionSummary(
  decision: SpeakerDecision,
  oldName: string,
  newName: string,
  embedded: boolean,
): string {
  const embeddedNote = embedded ? '同梱音声も対象です。' : '';
  if (decision === 'detach') {
    return `変更前の話者「${oldName}」の音声を解除し、新しい話者「${newName}」の行にします。${embeddedNote}保存済みのテイクとメモは残ります。`;
  }
  if (decision === 'keep') {
    return `変更前の話者「${oldName}」の音声を残します。新しい話者「${newName}」の声には切り替わりません。${embeddedNote}`;
  }
  return `新しい話者「${newName}」の行として、音声は変更前の話者「${oldName}」のまま残り、この行は確認待ちになります。確認待ちの間は再生できません。本文が変わっていなくても、音声を残すか解除するかを選んで保存する必要があります。${embeddedNote}`;
}

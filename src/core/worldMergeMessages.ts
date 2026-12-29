/**
 * Localized rendering for world-merge conflict lines.
 *
 * The merge core stays language-neutral and emits Japanese `message` strings.
 * The editor shows one line per conflict; this helper localizes both the
 * message frame and the item/field names inside it (boards, pins, fields...)
 * in the five supported UI languages.
 */
import { dictionary, t, type Dictionary, type Language } from '../i18n/runtime.ts';
import {
  COLLECTION_LABELS,
  FIELD_LABELS,
  listWorldMergeConflictMessages,
  type WorldMergeConflict,
  type WorldMergeConflictReason,
} from './worldManifestMerge.ts';

const LIMIT_SUFFIX_PATTERN = /が件数の上限を超えるため保存できません。$/;

export function describeMergePathLocalized(
  path: string,
  lang: Language = 'ja',
  dict: Dictionary = dictionary,
): string {
  if (!path) return t('世界設定', undefined, lang, dict);
  if (path === 'engine') return t('エンジン（Lua）', undefined, lang, dict);
  if (lang === 'ja') {
    // Keep the exact Japanese wording (used by raw conflict messages/tests).
    const segs = path.split('/');
    if (segs[0] === 'hotkeys') return `ショートカット ${segs[1] ?? ''}`.trim();
    let raw = '';
    let i = 0;
    while (i < segs.length) {
      const key = segs[i];
      if (COLLECTION_LABELS[key] && i + 1 < segs.length) {
        const item = `${COLLECTION_LABELS[key]}「${segs[i + 1]}」`;
        raw = raw ? `${raw}の${item}` : item;
        i += 2;
        continue;
      }
      const field = Object.hasOwn(FIELD_LABELS, key) ? FIELD_LABELS[key] : key;
      raw = raw ? `${raw}の${field}` : field;
      i += 1;
    }
    return raw || '世界設定';
  }

  const segs = path.split('/');
  if (segs[0] === 'hotkeys') {
    return t('ショートカット {0}', [segs[1] ?? ''], lang, dict);
  }
  let desc = '';
  let i = 0;
  while (i < segs.length) {
    const key = segs[i];
    if (Object.hasOwn(COLLECTION_LABELS, key) && i + 1 < segs.length) {
      const item = t(`${COLLECTION_LABELS[key]}「{0}」`, [segs[i + 1]], lang, dict);
      desc = desc ? t('{0}の{1}', [desc, item], lang, dict) : item;
      i += 2;
      continue;
    }
    const field = Object.hasOwn(FIELD_LABELS, key)
      ? t(FIELD_LABELS[key], undefined, lang, dict)
      : key;
    desc = desc ? t('{0}の{1}', [desc, field], lang, dict) : field;
    i += 1;
  }
  return desc || t('世界設定', undefined, lang, dict);
}

function conflictReason(conflict: WorldMergeConflict): WorldMergeConflictReason {
  if (conflict.reason) return conflict.reason;
  if (conflict.kind === 'engine' || conflict.path === 'engine') return 'engine';
  if (conflict.kind === 'hotkey') return 'hotkey';
  if (conflict.kind === 'item' && LIMIT_SUFFIX_PATTERN.test(conflict.message)) return 'limit';
  return conflict.kind;
}

export function localizeWorldMergeConflictMessage(
  conflict: WorldMergeConflict,
  lang: Language = 'ja',
  dict: Dictionary = dictionary,
): string {
  if (lang === 'ja') return conflict.message;
  const reason = conflictReason(conflict);
  if (reason === 'engine') {
    return t('エンジン（Lua）が他のタブで別の内容に変更されています。', undefined, lang, dict);
  }
  if (reason === 'hotkey') {
    const key = conflict.hotkey ?? conflict.path.split('/')[1] ?? '';
    const labels = conflict.boardLabels ?? conflict.boardIds ?? [];
    const names = labels
      .map((label) => t('「{0}」', [label], lang, dict))
      .join(', ');
    return t(
      'ショートカット {0} が複数のボード（{1}）に割り当てられています。',
      [key, names],
      lang,
      dict,
    );
  }
  if (reason === 'limit') {
    if (!conflict.path) {
      return t(
        '統合すると世界設定の上限や整合性条件を満たせないため保存を停止しました。',
        undefined,
        lang,
        dict,
      );
    }
    const desc = describeMergePathLocalized(conflict.path, lang, dict);
    return t('{0}が件数の上限を超えるため保存できません。', [desc], lang, dict);
  }
  const desc = describeMergePathLocalized(conflict.path, lang, dict);
  if (reason === 'field') {
    return t('{0}が他のタブで別の内容に変更されています。', [desc], lang, dict);
  }
  return t('{0}が他のタブで変更または削除されています。', [desc], lang, dict);
}

export function listLocalizedWorldMergeConflictMessages(
  conflicts: ReadonlyArray<WorldMergeConflict>,
  lang: Language = 'ja',
  dict: Dictionary = dictionary,
): string[] {
  const messages = listWorldMergeConflictMessages(conflicts);
  if (lang === 'ja') return messages;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const conflict of conflicts) {
    if (seen.has(conflict.message)) continue;
    seen.add(conflict.message);
    lines.push(localizeWorldMergeConflictMessage(conflict, lang, dict));
  }
  return lines;
}

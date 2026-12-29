/**
 * Pure native Byobu work builder for "新しい作品をつくる" (Phase 2.9.7b).
 *
 * Creates a clean, valid V2 character-card / Byobu native script that is
 * immediately playable, editable, and exportable (.byobu / .charx).
 */

import { generateActorId } from './castManager';
import { validateChronology } from './castCue';
import { mergeFaces } from './faceParts';
import { scriptEditIssue } from './scriptEdit';
import type { CharxCardJson } from '../types/charx';

export type NewWorkCharacterInput = {
  id?: string;
  name: string;
  voice?: string;
  expressions?: Record<string, string>; // expressionKey -> assetName
  /** Pictures of the eyes, and the pictures below faces. */
  faces?: string[];
};

export type NewWorkInput = {
  title: string;
  firstLineText: string;
  bgAsset?: string;
  character?: NewWorkCharacterInput | null;
};

export type NewWorkResult = {
  card: CharxCardJson;
  actorId: string | null;
};

/**
 * Build a validated native Byobu CharxCard for a brand-new work.
 */
export function buildNewWorkCard(input: NewWorkInput): NewWorkResult {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title) throw Error('作品タイトルを入力してください。');
  const firstLineText = typeof input.firstLineText === 'string' ? input.firstLineText.trim() : '';
  if (!firstLineText) throw Error('最初の1行の本文を入力してください。');

  const cast: Record<string, any> = {
    narrator: { name: '地の文', slot: 0, voice: '' },
  };
  const initialCast: string[] = [];
  let actorId: string | null = null;
  let speaker = 'narrator';

  if (input.character && input.character.name.trim()) {
    const ch = input.character;
    const rawId = typeof ch.id === 'string' ? ch.id.trim() : '';
    actorId = rawId && rawId !== 'narrator' ? rawId : generateActorId(cast, ch.name);
    const expressions: Record<string, string> = {};
    if (ch.expressions) {
      for (const [k, v] of Object.entries(ch.expressions)) {
        const key = k.trim();
        const val = typeof v === 'string' ? v.trim() : '';
        if (key && val) expressions[key] = val;
      }
    }
    if (!expressions.normal) {
      const firstAsset = Object.values(expressions)[0];
      if (firstAsset) expressions.normal = firstAsset;
    }
    const actorObj: Record<string, any> = {
      name: ch.name.trim(),
      slot: 1,
      voice: typeof ch.voice === 'string' ? ch.voice.trim() : '',
      expressions,
    };
    if (Object.keys(expressions).length > 0) {
      actorObj.sprites = { ...expressions };
    }
    const faces = mergeFaces([], ch.faces ?? [], expressions);
    if (faces.length) actorObj.faces = faces;
    cast[actorId] = actorObj;
    initialCast.push(actorId);
    speaker = actorId;
  }

  const byobu: NonNullable<NonNullable<CharxCardJson['data']['extensions']>['byobu']> = {
    cast,
    initialCast,
    lines: [
      {
        lineId: 'line_1',
        speaker,
        text: firstLineText,
      },
    ],
  };

  if (typeof input.bgAsset === 'string' && input.bgAsset.trim()) {
    byobu.background = input.bgAsset.trim();
  }

  const issue = scriptEditIssue(byobu);
  if (issue) throw Error(issue);
  validateChronology(byobu);

  const card: CharxCardJson = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: title,
      description: '',
      extensions: {
        byobu,
      },
    },
  };

  return { card, actorId };
}

import type {
  MarkerTiming,
  ParsedDialogueLine,
  ParsedMarker,
  ParsedProseResult,
  SyncAction,
} from '../types/scenes';
import { LEGACY_FUF_MAX_ACTORS } from '../types/cast.ts';

const MARKER_RE = /\[\[(FUF|byobu:([^\]\n]+))\]\]/g;
const QUOTE_RE = /「([^」]{1,2000})」/g;

function parseByobuDirective(body: string): { timing: MarkerTiming; action: SyncAction | null } {
  const parts = body.split(',').map((p) => p.trim()).filter(Boolean);
  let timing: MarkerTiming = 'end';
  let action: SyncAction | null = null;

  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    const val = part.slice(eq + 1).trim();

    if (key === 'at') {
      if (val === 'start' || val === 'end') timing = val;
      continue;
    }

    if (key === 'image' && val) {
      action = { type: 'image', asset: val };
    } else if (key === 'portrait' && val.includes(':')) {
      const [charId, stageOrAsset] = val.split(':');
      if (charId && stageOrAsset) {
        action = { type: 'portrait', charId, stageOrAsset };
      }
    } else if (key === 'act' && val.includes(':')) {
      const [charId, stageOrAsset] = val.split(':');
      if (charId && stageOrAsset) {
        action = { type: 'act', charId, stageOrAsset };
      }
    } else if (key === 'focus') {
      const slot = parseInt(val, 10);
      // Legacy FUF prose sync keeps its original 1..5 slot limit.
      if (!Number.isNaN(slot) && slot >= 0 && slot <= LEGACY_FUF_MAX_ACTORS) {
        action = { type: 'focus', slot };
      }
    } else if (key === 'tab') {
      if (val === 'map' || val === 'look' || val === 'app' || val === 'inv' || val === 'none' || val === '') {
        action = { type: 'tab', tab: val === 'none' ? '' : val };
      }
    } else if (key === 'outfit' && val) {
      action = { type: 'outfit', outfit: val };
    }
  }

  return { timing, action };
}

function detectSimpleSpeaker(before: string): { speaker: string | null; label: string } {
  const s = before.replace(/[\s\u3000\*_`~]+$/, '');
  const m = /([^\s\u3000「」『』（）\*\|>:：\-–—]{1,24})(?:（([^）]{1,14})）)?$/.exec(s);
  if (!m) return { speaker: null, label: '' };
  return {
    speaker: m[1].replace(/^[\*\-–—]+/, '') || null,
    label: m[2] || '',
  };
}

/**
 * 本文中の [[FUF]] と [[byobu:...]] を除去しつつ、
 * 各台詞（「...」）とそこに紐づくマーカータイムラインを抽出する
 */
export function parseProseWithMarkers(rawText: string): ParsedProseResult {
  const src = String(rawText || '');

  // 1. まず元テキスト上の台詞位置をスキャン（マーカー位置と対応付けるため）
  const quoteSpans: Array<{
    quoteIndex: number;
    start: number;
    end: number;
    speaker: string | null;
    label: string;
    text: string;
  }> = [];

  let qm: RegExpExecArray | null;
  let lastSpeaker: string | null = null;
  let lastLabel = '';
  QUOTE_RE.lastIndex = 0;

  while ((qm = QUOTE_RE.exec(src)) !== null) {
    const before = src.slice(Math.max(0, qm.index - 48), qm.index);
    const sp = detectSimpleSpeaker(before);
    if (sp.speaker) {
      lastSpeaker = sp.speaker;
      lastLabel = sp.label;
    }
    quoteSpans.push({
      quoteIndex: quoteSpans.length,
      start: qm.index,
      end: qm.index + qm[0].length,
      speaker: sp.speaker ?? lastSpeaker,
      label: sp.speaker ? sp.label : lastLabel,
      text: qm[1],
    });
  }

  // 2. マーカーを抽出し、直前の台詞インデックスに紐づける
  const markers: ParsedMarker[] = [];
  let mm: RegExpExecArray | null;
  MARKER_RE.lastIndex = 0;

  while ((mm = MARKER_RE.exec(src)) !== null) {
    if (mm[1] === 'FUF') continue; // [[FUF]] は除去のみ
    const directive = mm[2];
    if (!directive) continue;

    const { timing, action } = parseByobuDirective(directive);
    if (!action) continue;

    // このマーカーより前にある直近の台詞を探す
    let boundQuote = -1;
    for (let i = quoteSpans.length - 1; i >= 0; i--) {
      if (quoteSpans[i].start <= mm.index) {
        boundQuote = quoteSpans[i].quoteIndex;
        break;
      }
    }

    markers.push({
      raw: mm[0],
      timing,
      action,
      quoteIndex: boundQuote,
      order: markers.length,
    });
  }

  // 3. 表示・TTS用テキストから全マーカーを除去
  const cleanText = src
    .replace(MARKER_RE, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 4. 台詞ごとの start/end マーカーを組み立てる
  const lines: ParsedDialogueLine[] = quoteSpans.map((q) => {
    const bound = markers.filter((m) => m.quoteIndex === q.quoteIndex);
    return {
      quoteIndex: q.quoteIndex,
      speaker: q.speaker,
      outfitLabel: q.label,
      text: q.text.replace(MARKER_RE, ''),
      startMarkers: bound.filter((m) => m.timing === 'start').map((m) => m.action),
      endMarkers: bound.filter((m) => m.timing === 'end').map((m) => m.action),
    };
  });

  const globalMarkers = markers.filter((m) => m.quoteIndex === -1);

  return {
    cleanText,
    lines,
    markers,
    globalMarkers,
  };
}

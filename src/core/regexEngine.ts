/**
 * Non-Destructive Regex Pipeline Engine (Phase 3.1a).
 *
 * - Raw LLM output (`msg.data` / `msg.swipes`) is NEVER mutated in storage.
 * - Rules are applied purely at each stage scope:
 *   - 'display': before rendering & stage-parsing chat replies
 *   - 'tts': before sending dialogue text to TTS
 *   - 'input': before sending user/history text to the LLM API
 *   - 'import': before importing chat lines into `extensions.byobu.lines`
 * - Supports both global rules (`byobu:regex:v1` in localStorage) and work-local
 *   rules (`extensions.byobu.regexRules` + imported RisuAI `extensions.risuai.customScripts`).
 */

import { storeSetting } from './browserLocalStorage.ts';
export const REGEX_STORAGE_KEY = 'byobu:regex:v1';

export type RegexScope = 'display' | 'tts' | 'input' | 'import';

export type RegexRule = {
  id: string;
  name: string;
  enabled: boolean;
  pattern: string;
  replacement: string;
  flags: string;
  scopes: RegexScope[];
  order: number;
};

const VALID_SCOPES: ReadonlySet<RegexScope> = new Set(['display', 'tts', 'input', 'import']);
const ALLOWED_FLAGS = new Set(['g', 'i', 'm', 's', 'u']);
const MAX_INPUT_LEN = 80_000;
const MAX_DISPLAY_INPUT_LEN = 40_000;
const MAX_PATTERN_LEN = 1000;
const MAX_REPLACEMENT_LEN = 4000;
const MAX_IMPORT_BYTES = 512_000;
const MAX_IMPORT_RULES = 200;

export { MAX_INPUT_LEN, MAX_DISPLAY_INPUT_LEN };

function findCharClassEnd(str: string, startIdx: number): number {
  let i = startIdx + 1;
  if (i < str.length && str[i] === '^') i++;
  if (i < str.length && str[i] === ']') i++;
  while (i < str.length && str[i] !== ']') {
    if (str[i] === '\\' && i + 1 < str.length) i += 2;
    else i++;
  }
  return i < str.length && str[i] === ']' ? i : -1;
}

function isSafeLiteralEscapeChar(ch: string): boolean {
  return !/[0-9a-zA-Z]/.test(ch);
}

/**
 * Check whether alternation branches inside a quantified group can overlap
 * (e.g. `(a|aa)+`, `(.|a)+`, `(a+|b)+`, `(?:a|A)+` with `i` flag) while allowing
 * benign disjoint patterns like `(a|b)+`, `(?:foo|bar)+`, or `(?:[^"\\]|\\.)*`.
 */
function canAlternationBranchesOverlap(branches: string[], ignoreCase = false): boolean {
  if (branches.length < 2) return false;
  type BranchHead =
    | { kind: 'any' }
    | { kind: 'literal'; ch: string }
    | { kind: 'negClass'; excluded: Set<string> }
    | { kind: 'posClass' };

  const normCh = (ch: string) => (ignoreCase ? ch.toLowerCase() : ch);
  const heads: BranchHead[] = [];
  for (const raw of branches) {
    if (!raw) return true;
    if (/[+*?{]/.test(raw.replace(/\\./g, 'x').replace(/\[(?:\\.|[^\]\\])*\]/g, 'C'))) {
      return true;
    }
    if (raw.startsWith('.')) {
      heads.push({ kind: 'any' });
    } else if (raw.startsWith('[^')) {
      const end = findCharClassEnd(raw, 0);
      if (end < 0) return true;
      const body = raw.slice(2, end);
      const excluded = new Set<string>();
      let hasUnsafeRangeOrClass = false;
      for (let i = 0; i < body.length; i++) {
        if (body[i] === '\\' && i + 1 < body.length) {
          const esc = body[i + 1];
          if (isSafeLiteralEscapeChar(esc)) {
            excluded.add(normCh(esc));
          } else {
            hasUnsafeRangeOrClass = true;
          }
          i++;
        } else if (i > 0 && body[i] === '-' && i + 1 < body.length) {
          hasUnsafeRangeOrClass = true;
          i++;
        } else if (i + 2 < body.length && body[i + 1] === '-') {
          hasUnsafeRangeOrClass = true;
          i += 2;
        } else {
          excluded.add(normCh(body[i]));
        }
      }
      if (hasUnsafeRangeOrClass) {
        heads.push({ kind: 'any' });
      } else {
        heads.push({ kind: 'negClass', excluded });
      }
    } else if (raw.startsWith('[')) {
      heads.push({ kind: 'posClass' });
    } else if (raw.startsWith('\\') && raw.length >= 2) {
      const esc = raw[1];
      if (!isSafeLiteralEscapeChar(esc)) {
        heads.push({ kind: 'any' });
      } else {
        heads.push({ kind: 'literal', ch: normCh(esc) });
      }
    } else if (raw.startsWith('(')) {
      heads.push({ kind: 'any' });
    } else {
      heads.push({ kind: 'literal', ch: normCh(raw[0]) });
    }
  }

  for (let i = 0; i < heads.length; i++) {
    for (let j = i + 1; j < heads.length; j++) {
      const a = heads[i];
      const b = heads[j];
      if (a.kind === 'any' || b.kind === 'any') return true;
      if (a.kind === 'literal' && b.kind === 'literal') {
        if (a.ch === b.ch) return true;
      } else if (a.kind === 'literal' && b.kind === 'negClass') {
        if (!b.excluded.has(a.ch)) return true;
      } else if (a.kind === 'negClass' && b.kind === 'literal') {
        if (!a.excluded.has(b.ch)) return true;
      } else {
        return true;
      }
    }
  }
  return false;
}

function atomCanMatchChar(atom: string, ch: string, ignoreCase: boolean): boolean {
  const norm = (c: string) => (ignoreCase ? c.toLowerCase() : c);
  if (atom === '.') return ch !== '\n' && ch !== '\r';
  if (atom === '\\d') return ch >= '0' && ch <= '9';
  if (atom === '\\D') return !(ch >= '0' && ch <= '9');
  if (atom === '\\w') return /[A-Za-z0-9_]/.test(ch);
  if (atom === '\\W') return !/[A-Za-z0-9_]/.test(ch);
  if (atom === '\\s') return /\s/.test(ch);
  if (atom === '\\S') return !/\s/.test(ch);
  if (atom.startsWith('\\') && atom.length === 2) {
    const esc = atom[1];
    if (esc === 'n') return ch === '\n';
    if (esc === 'r') return ch === '\r';
    if (esc === 't') return ch === '\t';
    return norm(esc) === norm(ch);
  }
  if (atom.length === 1) return norm(atom) === norm(ch);
  return true;
}

function pairAtomsCanOverlap(a: string, b: string, ignoreCase: boolean): boolean {
  const norm = (s: string) => (ignoreCase ? s.toLowerCase() : s);
  const literalOf = (tok: string): string | null => {
    if (tok.length === 1 && tok !== '.') return tok;
    if (tok.startsWith('\\') && tok.length === 2) {
      const c = tok[1];
      if (c === 'n') return '\n';
      if (c === 'r') return '\r';
      if (c === 't') return '\t';
      if (isSafeLiteralEscapeChar(c)) return c;
    }
    return null;
  };
  const la = literalOf(a);
  const lb = literalOf(b);
  if (la !== null && lb !== null) return norm(la) === norm(lb);
  if (la !== null && !b.startsWith('[') && !b.startsWith('(')) return atomCanMatchChar(b, la, ignoreCase);
  if (lb !== null && !a.startsWith('[') && !a.startsWith('(')) return atomCanMatchChar(a, lb, ignoreCase);
  if (a === b) return true;
  if (a.startsWith('\\') && b.startsWith('\\')) {
    if ((a === '\\d' && b === '\\D') || (a === '\\D' && b === '\\d')) return false;
    if ((a === '\\w' && b === '\\W') || (a === '\\W' && b === '\\w')) return false;
    if ((a === '\\s' && b === '\\S') || (a === '\\S' && b === '\\s')) return false;
    if ((a === '\\d' && b === '\\s') || (a === '\\s' && b === '\\d')) return false;
    if ((a === '\\w' && b === '\\s') || (a === '\\s' && b === '\\w')) return false;
  }
  return true;
}

/**
 * Detect Fibonacci-type overlapping optional sequences inside a repeated group branch,
 * e.g. `(?:aa?)+`, `(?:a?a)+`, `(?:\d?\d)+`, `(?:[a-z][a-z]?)+`, `(?:a\w?)+`, `(?:a(?:a)?)+`.
 */
function hasOverlappingOptionalSequence(branch: string, ignoreCase: boolean): boolean {
  const tokens: Array<{ atom: string; optional: boolean }> = [];
  for (let i = 0; i < branch.length; ) {
    let atom = '';
    const ch = branch[i];
    if (ch === '\\' && i + 1 < branch.length) {
      atom = branch.slice(i, i + 2);
      i += 2;
    } else if (ch === '[') {
      const end = findCharClassEnd(branch, i);
      const nextIdx = end >= 0 ? end + 1 : branch.length;
      atom = branch.slice(i, nextIdx);
      i = nextIdx;
    } else if (ch === '(') {
      let depth = 1;
      let j = i + 1;
      while (j < branch.length && depth > 0) {
        if (branch[j] === '\\') { j += 2; continue; }
        if (branch[j] === '[') {
          const ce = findCharClassEnd(branch, j);
          j = ce >= 0 ? ce + 1 : branch.length;
          continue;
        }
        if (branch[j] === '(') depth++;
        else if (branch[j] === ')') depth--;
        j++;
      }
      atom = branch.slice(i, j);
      i = j;
    } else if (ch === '^' || ch === '$') {
      i++;
      continue;
    } else {
      atom = ch;
      i++;
    }
    let optional = false;
    if (branch[i] === '?' || branch[i] === '*') {
      optional = true;
      i++;
      if (branch[i] === '?') i++;
    } else if (branch[i] === '+') {
      i++;
      if (branch[i] === '?') i++;
    } else if (branch[i] === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}\??/.exec(branch.slice(i));
      if (m) {
        if (Number(m[1]) === 0) optional = true;
        i += m[0].length;
      }
    }
    tokens.push({ atom, optional });
  }
  for (let k = 0; k + 1 < tokens.length; k++) {
    const a = tokens[k];
    const b = tokens[k + 1];
    if (a.optional === b.optional && !a.optional) continue;
    if (pairAtomsCanOverlap(a.atom, b.atom, ignoreCase)) {
      return true;
    }
  }
  return false;
}

/**
 * Recognize strictly linear delimiter-separated quantified groups such as
 * `(?:,[^,]+)*` or `(?::[^:]+)+`, where a literal leading delimiter is genuinely
 * excluded from the following negated character class so backtracking cannot explode.
 */
function isDelimiterSeparatedSafeGroup(branch: string, ignoreCase = false): boolean {
  const m = /^(?:\\([^\d\s\w])|([^\\.[(*+?{|^$]))\[\^((?:\\.|[^\]\\])+)\][+*?]?$/.exec(branch);
  if (!m) return false;
  const delim = m[1] ?? m[2];
  const negBody = m[3];
  if (!delim || !negBody) return false;
  if (delim === '-') return false;
  if (ignoreCase && /[a-zA-Z]/.test(delim)) return false;
  for (let i = 0; i < negBody.length; i++) {
    if (negBody[i] === '\\' && i + 1 < negBody.length) {
      const esc = negBody[i + 1];
      if (isSafeLiteralEscapeChar(esc) && esc === delim) return true;
      i++;
    } else if (i > 0 && negBody[i] === '-' && i + 1 < negBody.length) {
      i++;
    } else if (i + 2 < negBody.length && negBody[i + 1] === '-') {
      i += 2;
    } else if (negBody[i] === delim) {
      return true;
    }
  }
  return false;
}

/**
 * Detect common catastrophic backtracking (ReDoS) constructs using a 1-pass
 * parenthesis-stack scanner:
 * - Arbitrarily nested variable quantifiers: `(a+)+`, `((a+))+`, `(?:(a+))+`, `(a+){2,5}`
 * - Empty-matchable optional groups under repeat: `(a?)*`, `(a?)+`, `((a?))+`
 *   (while allowing strictly linear groups like `(?:\r?\n)*`, `(?:-?\d)+`, `(?:ab?)+`, `(?:a{2})+`)
 * - Quantified overlapping alternations: `(a|aa)+`, `((a|aa))+`, `(.|a)+`, `(?:a|A)+` (with `i`)
 *   (while allowing benign disjoint alternations like `(a|b)+`, `(?:foo|bar)+`, `(?:[^"\\]|\\.)*`)
 * - Backreferences under quantifiers: `(.+)\1+`, `((.+)\1)+`, `(?<a>.+)\k<a>+`
 * - Consecutive unbounded wildcards: `.*.*`, `.+.+`
 */
export function detectUnsafeRegexPattern(pattern: string, flags = ''): string | null {
  if (!pattern) return null;
  const ignoreCase = String(flags).includes('i');

  type GroupFrame = {
    hasVariableQuantifier: boolean;
    hasOptional: boolean;
    hasOverlappingOptional: boolean;
    hasMandatoryToken: boolean;
    branchAllEmptyable: boolean;
    hasBackref: boolean;
    branches: string[];
    currentBranch: string;
  };

  const stack: GroupFrame[] = [];
  const readQuantifierEnd = (
    idx: number,
  ): { end: number; isRepeat: boolean; isVariable: boolean; isOptional: boolean; isUnbounded: boolean } | null => {
    const ch = pattern[idx];
    if (ch === '+') {
      let end = idx + 1;
      if (pattern[end] === '?') end++;
      return { end, isRepeat: true, isVariable: true, isOptional: false, isUnbounded: true };
    }
    if (ch === '*') {
      let end = idx + 1;
      if (pattern[end] === '?') end++;
      return { end, isRepeat: true, isVariable: true, isOptional: true, isUnbounded: true };
    }
    if (ch === '?') {
      let end = idx + 1;
      if (pattern[end] === '?') end++;
      return { end, isRepeat: false, isVariable: false, isOptional: true, isUnbounded: false };
    }
    if (ch === '{') {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(pattern.slice(idx));
      if (m) {
        const min = Number(m[1]);
        const maxStr = m[2];
        const isUnbounded = maxStr === '';
        const hasComma = maxStr !== undefined;
        const max = hasComma && maxStr !== '' ? Number(maxStr) : min;
        let end = idx + m[0].length;
        if (pattern[end] === '?') end++;
        const isRepeat = isUnbounded || max >= 2;
        const isVariable = isUnbounded || (hasComma && max !== min);
        const isOptional = min === 0;
        return { end, isRepeat, isVariable, isOptional, isUnbounded };
      }
    }
    return null;
  };

  let consecutiveWildcards = 0;

  const consumeAtomTail = (atomStartsMandatory: boolean) => {
    const q = readQuantifierEnd(i);
    if (q) {
      if (stack.length) {
        const top = stack[stack.length - 1];
        if (q.isVariable) top.hasVariableQuantifier = true;
        if (q.isOptional) top.hasOptional = true;
        if (atomStartsMandatory && !q.isOptional) top.hasMandatoryToken = true;
        top.currentBranch += pattern.slice(i, q.end);
      }
      i = q.end;
      return q;
    }
    if (atomStartsMandatory && stack.length) {
      stack[stack.length - 1].hasMandatoryToken = true;
    }
    return null;
  };

  let i = 0;
  for (; i < pattern.length; ) {
    const ch = pattern[i];

    // Escape sequence (preserve \1-\9 and \k<name> backreferences!)
    if (ch === '\\' && i + 1 < pattern.length) {
      const next = pattern[i + 1];
      if (next === 'k' && pattern[i + 2] === '<') {
        const close = pattern.indexOf('>', i + 3);
        if (close > i + 3) {
          const tok = pattern.slice(i, close + 1);
          if (stack.length) {
            stack[stack.length - 1].currentBranch += tok;
            stack[stack.length - 1].hasBackref = true;
          }
          i = close + 1;
          consecutiveWildcards = 0;
          const q = readQuantifierEnd(i);
          if (q && q.isRepeat) {
            return '後方参照への繰り返し指定（例: \\k<name>+）は処理停止（ReDoS）の恐れがあるため使用できません。';
          }
          consumeAtomTail(false);
          continue;
        }
      }

      const tok = pattern.slice(i, i + 2);
      if (stack.length) stack[stack.length - 1].currentBranch += tok;
      i += 2;
      consecutiveWildcards = 0;

      const isDigit = (c: string) => c >= '0' && c <= '9';
      if (isDigit(next) && next !== '0') {
        // Consume multi-digit backreference like \10 so trailing digits don't mask a following quantifier
        while (i < pattern.length && isDigit(pattern[i])) {
          if (stack.length) stack[stack.length - 1].currentBranch += pattern[i];
          i++;
        }
        if (stack.length) stack[stack.length - 1].hasBackref = true;
        const q = readQuantifierEnd(i);
        if (q && q.isRepeat) {
          return '後方参照への繰り返し指定（例: \\1+）は処理停止（ReDoS）の恐れがあるため使用できません。';
        }
        consumeAtomTail(false);
      } else {
        const isZeroWidth = next === 'b' || next === 'B';
        consumeAtomTail(!isZeroWidth);
      }
      continue;
    }

    // Character class [...]
    if (ch === '[') {
      const end = findCharClassEnd(pattern, i);
      const nextIdx = end >= 0 ? end + 1 : pattern.length;
      if (stack.length) stack[stack.length - 1].currentBranch += pattern.slice(i, nextIdx);
      i = nextIdx;
      consecutiveWildcards = 0;
      consumeAtomTail(true);
      continue;
    }

    // Group open
    if (ch === '(') {
      if (stack.length) stack[stack.length - 1].currentBranch += '(';
      i++;
      if (pattern[i] === '?') {
        if (pattern[i + 1] === ':' || pattern[i + 1] === '=' || pattern[i + 1] === '!') {
          i += 2;
        } else if (pattern[i + 1] === '<') {
          if (pattern[i + 2] === '=' || pattern[i + 2] === '!') {
            i += 3;
          } else {
            const close = pattern.indexOf('>', i + 2);
            if (close > i + 2) i = close + 1;
            else i += 2;
          }
        }
      }
      stack.push({
        hasVariableQuantifier: false,
        hasOptional: false,
        hasOverlappingOptional: false,
        hasMandatoryToken: false,
        branchAllEmptyable: false,
        hasBackref: false,
        branches: [],
        currentBranch: '',
      });
      consecutiveWildcards = 0;
      continue;
    }

    // Alternation inside current group
    if (ch === '|' && stack.length) {
      const top = stack[stack.length - 1];
      if (!top.hasMandatoryToken) top.branchAllEmptyable = true;
      top.branches.push(top.currentBranch);
      top.currentBranch = '';
      top.hasMandatoryToken = false;
      i++;
      consecutiveWildcards = 0;
      continue;
    }

    // Group close
    if (ch === ')') {
      const frame = stack.pop();
      i++;
      consecutiveWildcards = 0;
      const q = readQuantifierEnd(i);
      if (frame) {
        const currentBranchEmptyable = !frame.hasMandatoryToken;
        const groupCanMatchEmpty = frame.branchAllEmptyable || currentBranchEmptyable;
        frame.branches.push(frame.currentBranch);
        if (q && q.isRepeat) {
          if (
            frame.hasVariableQuantifier &&
            !(frame.branches.length === 1 && isDelimiterSeparatedSafeGroup(frame.branches[0], ignoreCase))
          ) {
            return '入れ子の量指定子（例: (a+)+ / ((a+))+ / (a+){2,5}）は処理停止（ReDoS）の恐れがあるため使用できません。';
          }
          if (frame.hasOptional && groupCanMatchEmpty) {
            return '空一致し得る任意グループへの繰り返し指定（例: (a?)*）は処理停止（ReDoS）の恐れがあるため使用できません。';
          }
          const frameHasOverlap =
            frame.hasOverlappingOptional ||
            (frame.hasOptional && frame.branches.some((br) => hasOverlappingOptionalSequence(br, ignoreCase)));
          // Catch Fibonacci-type optional overlap (including 1-level wrapped groups like `((?:aa?))+`)
          if (q.isUnbounded && frameHasOverlap) {
            return '重複する任意文字を含むグループへの繰り返し指定（例: (?:aa?)+）は処理停止（ReDoS）の恐れがあるため使用できません。';
          }
          if (frame.hasBackref) {
            return '後方参照を含むグループへの繰り返し指定は処理停止（ReDoS）の恐れがあるため使用できません。';
          }
          if (frame.branches.length > 1 && canAlternationBranchesOverlap(frame.branches, ignoreCase)) {
            return '重複し得る選択（|）を含むグループへの繰り返し指定は処理停止（ReDoS）の恐れがあるため使用できません。';
          }
        }
        if (stack.length) {
          const parent = stack[stack.length - 1];
          parent.currentBranch += ')';
          if (q) {
            if (groupCanMatchEmpty && !q.isRepeat) {
              // Preserve optionality when an empty-matchable group has a non-repeating quantifier like `(?:a(?:a?){1})+`
              parent.currentBranch += '?';
              parent.hasOptional = true;
            } else {
              parent.currentBranch += pattern.slice(i, q.end);
            }
          } else if (groupCanMatchEmpty) {
            // Preserve optionality for empty-matchable inner groups like `(?:a?)` inside `(?:a(?:a?))+`
            parent.currentBranch += '?';
            parent.hasOptional = true;
          }
          if (frame.hasVariableQuantifier || (q && q.isVariable)) {
            parent.hasVariableQuantifier = true;
          }
          if (frame.hasOptional || (q && q.isOptional)) {
            parent.hasOptional = true;
          }
          if (
            frame.hasOverlappingOptional ||
            (frame.hasOptional && frame.branches.some((br) => hasOverlappingOptionalSequence(br, ignoreCase)))
          ) {
            parent.hasOverlappingOptional = true;
          }
          if (!groupCanMatchEmpty && !(q && q.isOptional)) {
            parent.hasMandatoryToken = true;
          }
          if (frame.hasBackref) {
            parent.hasBackref = true;
          }
          if (frame.branches.length > 1 && canAlternationBranchesOverlap(frame.branches, ignoreCase)) {
            parent.hasVariableQuantifier = true;
          }
        }
      }
      if (q) {
        i = q.end;
      }
      continue;
    }

    // Dot wildcard check for consecutive .*.* or .+.+
    if (ch === '.') {
      if (stack.length) stack[stack.length - 1].currentBranch += '.';
      i++;
      const q = consumeAtomTail(true);
      if (q && q.isVariable && q.isRepeat) {
        consecutiveWildcards++;
        if (consecutiveWildcards >= 2) {
          return '連続する無制限ワイルドカード（.*.*等）は処理停止（ReDoS）の恐れがあるため使用できません。';
        }
      } else {
        consecutiveWildcards = 0;
      }
      continue;
    }

    // Anchors (^ / $) are zero-width
    if (ch === '^' || ch === '$') {
      if (stack.length) stack[stack.length - 1].currentBranch += ch;
      i++;
      consecutiveWildcards = 0;
      continue;
    }

    // Standalone quantifier on unexpected position
    const standaloneQ = readQuantifierEnd(i);
    if (standaloneQ) {
      if (stack.length) {
        if (standaloneQ.isVariable) stack[stack.length - 1].hasVariableQuantifier = true;
        if (standaloneQ.isOptional) stack[stack.length - 1].hasOptional = true;
        stack[stack.length - 1].currentBranch += pattern.slice(i, standaloneQ.end);
      }
      i = standaloneQ.end;
      consecutiveWildcards = 0;
      continue;
    }

    if (stack.length) stack[stack.length - 1].currentBranch += ch;
    i++;
    consecutiveWildcards = 0;
    consumeAtomTail(true);
  }

  return null;
}

/**
 * Guard against replacement expansion bombs:
 * - Unconditionally blocks `$'` and `` $` `` (single occurrence causes O(N^2) blowup with `g`)
 * - Blocks repeated `$&` (>=2) or repeated identical capture references (`$1$1$1`)
 * - Allows benign group reordering such as `$1-$2-$3` or `$<a>$<b>$<c>`
 */
export function detectUnsafeReplacement(replacement: string): string | null {
  if (!replacement) return null;
  if (replacement.length > MAX_REPLACEMENT_LEN) {
    return `置換後テキストが長すぎます（最大 ${MAX_REPLACEMENT_LEN} 文字）。`;
  }
  const stripped = replacement.replace(/\$\$/g, '');
  if (/\$['`]/.test(stripped)) {
    return '置換後テキストに $\' や $` は出力が二乗膨張する恐れがあるため使用できません。';
  }
  const rawBackrefs = stripped.match(/\$(?:&|[0-9]{1,2}|<[^>]+>)/g);
  const backrefs = (rawBackrefs ?? [])
    .map((ref) => {
      if (ref === '$&' || ref.startsWith('$<')) return ref;
      const num = Number(ref.slice(1));
      return num >= 1 ? `$${num}` : '';
    })
    .filter(Boolean);
  if (backrefs.length === 0) return null;
  if (replacement.length > 200) {
    return '長い置換後テキストに後方参照（$1・$& 等）を含めることはできません。';
  }
  const counts = new Map<string, number>();
  for (const ref of backrefs) {
    counts.set(ref, (counts.get(ref) ?? 0) + 1);
  }
  if ((counts.get('$&') ?? 0) >= 2) {
    return '置換後テキストに $& を複数回含めることは出力膨張防止のためできません。';
  }
  for (const [ref, cnt] of counts.entries()) {
    if (ref !== '$&' && cnt >= 3) {
      return `置換後テキストに同一の後方参照（${ref}）が3回以上含まれているため、出力膨張防止のため使用できません。`;
    }
  }
  return null;
}

function getStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeRegexFlags(raw: string | undefined): string {
  const seen = new Set<string>();
  let out = '';
  for (const ch of String(raw ?? 'g')) {
    if (ALLOWED_FLAGS.has(ch) && !seen.has(ch)) {
      seen.add(ch);
      out += ch;
    }
  }
  return out;
}

export function sanitizeRegexRule(raw: any, fallbackIndex = 0): RegexRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `rx_${fallbackIndex + 1}`;
  const pattern = typeof raw.pattern === 'string' ? raw.pattern : '';
  const scopesRaw: unknown[] = Array.isArray(raw.scopes) ? raw.scopes : ['display'];
  const scopes: RegexScope[] = [...new Set(scopesRaw.filter((s): s is RegexScope => VALID_SCOPES.has(s as RegexScope)))];
  return {
    id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `ルール ${fallbackIndex + 1}`,
    enabled: raw.enabled !== false,
    pattern,
    replacement: typeof raw.replacement === 'string' ? raw.replacement : '',
    flags: sanitizeRegexFlags(raw.flags),
    scopes: scopes.length || scopesRaw.length === 0 ? scopes : ['display'],
    order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? Math.round(raw.order) : fallbackIndex * 10,
  };
}

export function loadGlobalRegexRules(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): RegexRule[] {
  const st = getStorage(storage);
  if (!st) return [];
  try {
    const raw = st.getItem(REGEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((r, i) => sanitizeRegexRule(r, i))
      .filter((r): r is RegexRule => !!r);
  } catch {
    return [];
  }
}

/** False if the browser would not store it. */
export function saveGlobalRegexRules(
  rules: ReadonlyArray<RegexRule>,
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): boolean {
  const clean = rules.map((r, i) => sanitizeRegexRule(r, i)).filter((r): r is RegexRule => !!r);
  if (storage === undefined) return storeSetting(REGEX_STORAGE_KEY, JSON.stringify(clean));
  try { storage?.setItem(REGEX_STORAGE_KEY, JSON.stringify(clean)); return !!storage; } catch { return false; }
}

export function clearGlobalRegexRules(
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null,
): void {
  const st = getStorage(storage);
  if (!st) return;
  try {
    st.removeItem(REGEX_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Extract work-local Regex rules from a cartridge card:
 * - Native `card.data.extensions.byobu.regexRules` (if defined, authoritative for edits)
 * - Fallback: RisuAI `card.data.extensions.risuai.customScripts`
 */
export function extractWorkRegexRules(card: any): RegexRule[] {
  // Primary isolated storage (safe for both Byobu and non-Byobu RisuAI cards)
  const isolatedRules = card?.data?.extensions?.byobuRegex;
  if (Array.isArray(isolatedRules)) {
    return isolatedRules.map((r: any, i: number) => sanitizeRegexRule(r, i)).filter((r: RegexRule | null): r is RegexRule => !!r);
  }
  // Legacy Phase 3.1.0 storage inside extensions.byobu.regexRules
  const byobuRules = card?.data?.extensions?.byobu?.regexRules;
  if (Array.isArray(byobuRules)) {
    return byobuRules.map((r: any, i: number) => sanitizeRegexRule(r, i)).filter((r: RegexRule | null): r is RegexRule => !!r);
  }
  const risuScripts = card?.data?.extensions?.risuai?.customScripts;
  if (!Array.isArray(risuScripts)) return [];
  const out: RegexRule[] = [];
  for (let i = 0; i < Math.min(risuScripts.length, MAX_IMPORT_RULES); i++) {
    const s = risuScripts[i];
    if (!s || typeof s !== 'object' || typeof s.in !== 'string' || !s.in) continue;
    const t = String(s.type ?? '').toLowerCase();
    const scopes: RegexScope[] = [];
    if (t === 'editdisplay' || t === 'editoutput') scopes.push('display');
    else if (t === 'editinput' || t === 'editprocess') scopes.push('input');
    else continue; // skip unknown RisuAI script types instead of guessing display
    out.push({
      id: `risu_rx_${i + 1}`,
      name: typeof s.comment === 'string' && s.comment.trim() ? s.comment.trim() : `Risu Regex ${i + 1}`,
      enabled: true,
      pattern: s.in.slice(0, MAX_PATTERN_LEN),
      replacement: typeof s.out === 'string' ? s.out.slice(0, MAX_REPLACEMENT_LEN) : '',
      flags: sanitizeRegexFlags(s.ableFlag ? s.flag : 'g'),
      scopes,
      order: i * 10,
    });
  }
  return out;
}

/** What of the rules a Risu card brings along is not read: how many beyond the limit, and how many that are cut. The card itself keeps them all. */
export function risuRegexLeftOut(card: any): { over: number; cut: number } {
  const ext = card?.data?.extensions, scripts = ext?.risuai?.customScripts;
  if (!Array.isArray(scripts) || Array.isArray(ext?.byobuRegex) || Array.isArray(ext?.byobu?.regexRules)) return { over: 0, cut: 0 };
  // Those that would be read at all.
  const rules = (from: number, to?: number): any[] => scripts.slice(from, to).filter((s: any) => /^edit(?:display|output|input|process)$/i.test(String(s?.type ?? '')) && typeof s.in === 'string' && s.in);
  return { over: rules(MAX_IMPORT_RULES).length, cut: rules(0, MAX_IMPORT_RULES).filter((s) => s.in.length > MAX_PATTERN_LEN || (typeof s.out === 'string' && s.out.length > MAX_REPLACEMENT_LEN)).length };
}

export function validateRegexPattern(pattern: string, flags = 'g'): string | null {
  if (!pattern) return '正規表現パターンを入力してください。';
  if (pattern.length > MAX_PATTERN_LEN) return `パターンが長すぎます（最大 ${MAX_PATTERN_LEN} 文字）。`;
  const cleanFlags = sanitizeRegexFlags(flags);
  const unsafe = detectUnsafeRegexPattern(pattern, cleanFlags);
  if (unsafe) return unsafe;
  try {
    new RegExp(pattern, cleanFlags);
    return null;
  } catch (e) {
    return e instanceof Error ? `正規表現エラー: ${e.message}` : '正規表現の構文が不正です。';
  }
}

/**
 * Return an actionable error when active 'input' Regex rules exist but one or more
 * outbound texts exceed MAX_INPUT_LEN (80,000 chars), so raw untransformed text is
 * never silently sent to external APIs.
 */
export function findInputRegexLengthError(
  texts: ReadonlyArray<string>,
  rules: ReadonlyArray<RegexRule>,
): string | null {
  const hasInputRule = rules.some(
    (r) =>
      r.enabled &&
      r.pattern &&
      r.pattern.length <= MAX_PATTERN_LEN &&
      r.replacement.length <= MAX_REPLACEMENT_LEN &&
      r.scopes.includes('input') &&
      !detectUnsafeRegexPattern(r.pattern, sanitizeRegexFlags(r.flags)) &&
      !detectUnsafeReplacement(r.replacement),
  );
  if (!hasInputRule) return null;
  const maxFound = texts.reduce((m, t) => Math.max(m, t ? t.length : 0), 0);
  if (maxFound > MAX_INPUT_LEN) {
    return `送信前Regex（input）が有効ですが、${maxFound.toLocaleString()}文字のメッセージが上限（${MAX_INPUT_LEN.toLocaleString()}文字）を超えているため安全に変換できません。メッセージを分割するか短くしてから送信してください。`;
  }
  return null;
}

function replaceWithLengthCap(
  input: string,
  pattern: string,
  flags: string,
  replacement: string,
  maxLen: number,
): string {
  const isGlobal = flags.includes('g');
  const isUnicode = flags.includes('u');
  const execFlags = isGlobal ? flags : `${flags}g`;
  const re = new RegExp(pattern, execFlags);
  const parts: string[] = [];
  let totalLen = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const advanceZeroWidth = (pos: number): number => {
    if (!isUnicode || pos + 1 >= input.length) return pos + 1;
    const hi = input.charCodeAt(pos);
    const lo = input.charCodeAt(pos + 1);
    // Advance full UTF-16 surrogate pair under /u so exec never snaps back to the same code point
    return hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff ? pos + 2 : pos + 1;
  };

  while ((match = re.exec(input)) !== null) {
    const start = match.index;
    const prefix = input.slice(lastIndex, start);
    if (totalLen + prefix.length >= maxLen) {
      parts.push(prefix.slice(0, maxLen - totalLen));
      return parts.join('');
    }
    parts.push(prefix);
    totalLen += prefix.length;

    const fullMatch = match[0];
    const groups = match.groups;
    const replaced = replacement.replace(/\$(?:\$|&|[0-9]{1,2}|<([^>]*)>)/g, (tok, named?: string) => {
      if (tok === '$$') return '$';
      if (tok === '$&') return fullMatch;
      if (named !== undefined) {
        // Match JS native spec: if pattern has no named capturing groups, $<name> stays literal
        if (!groups) return tok;
        return typeof groups[named] === 'string' ? groups[named] : '';
      }
      const digits = tok.slice(1);
      const num = Number(digits);
      if (num >= 1 && num < match!.length) return match![num] ?? '';
      // Match JS native spec: 2-digit $nm falls back to $n + 'm' when group nm does not exist
      if (digits.length === 2) {
        const first = Number(digits[0]);
        if (first >= 1 && first < match!.length) {
          return (match![first] ?? '') + digits[1];
        }
      }
      return tok;
    });
    if (totalLen + replaced.length >= maxLen) {
      parts.push(replaced.slice(0, maxLen - totalLen));
      return parts.join('');
    }
    parts.push(replaced);
    totalLen += replaced.length;

    lastIndex = start + fullMatch.length;
    if (!isGlobal) break;
    if (fullMatch.length === 0) {
      const nextPos = advanceZeroWidth(lastIndex);
      re.lastIndex = nextPos;
      if (nextPos > input.length) break;
    }
  }

  const tail = input.slice(lastIndex);
  if (totalLen + tail.length > maxLen) {
    parts.push(tail.slice(0, maxLen - totalLen));
  } else {
    parts.push(tail);
  }
  return parts.join('');
}

/**
 * Apply enabled rules matching `scope` in ascending `order`.
 * Invalid, unsafe (ReDoS), or oversized patterns are skipped safely without throwing.
 */
export function applyRegexRules(
  text: string,
  rules: ReadonlyArray<RegexRule>,
  scope: RegexScope,
): string {
  if (!text || !rules.length) return text;
  const maxLen = scope === 'input' ? MAX_INPUT_LEN : MAX_DISPLAY_INPUT_LEN;
  if (text.length > maxLen) return text;

  const active = rules
    .filter((r) => {
      const cleanFlags = sanitizeRegexFlags(r.flags);
      return (
        r.enabled &&
        r.pattern &&
        r.pattern.length <= MAX_PATTERN_LEN &&
        r.replacement.length <= MAX_REPLACEMENT_LEN &&
        r.scopes.includes(scope) &&
        !detectUnsafeRegexPattern(r.pattern, cleanFlags) &&
        !detectUnsafeReplacement(r.replacement)
      );
    })
    .sort((a, b) => a.order - b.order);

  let current = text;
  for (const rule of active) {
    try {
      const cleanFlags = sanitizeRegexFlags(rule.flags);
      current = replaceWithLengthCap(current, rule.pattern, cleanFlags, rule.replacement, maxLen);
    } catch {
      // Skip malformed rule safely
    }
  }
  return current;
}

/**
 * Export RegexRule[] to a clean Byobu JSON string.
 */
export function exportRegexRulesJson(rules: ReadonlyArray<RegexRule>): string {
  return JSON.stringify(
    {
      format: 'byobu-regex',
      version: 1,
      rules: rules.map((r, i) => sanitizeRegexRule(r, i)).filter((r): r is RegexRule => !!r),
    },
    null,
    2,
  );
}

/**
 * Parse imported JSON supporting:
 * 1. Byobu format (`{ format: 'byobu-regex', rules: [...] }` or `RegexRule[]`)
 * 2. RisuAI format (`Array<{ comment, in, out, type, flag, ableFlag }>` or `{ data: [...] }` / `{ customScripts: [...] }`)
 */
export function parseImportedRegexJson(rawJson: string): RegexRule[] {
  if (rawJson.length > MAX_IMPORT_BYTES) {
    throw new Error(`JSONファイルが大きすぎます（最大 ${Math.round(MAX_IMPORT_BYTES / 1024)}KB）。`);
  }
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('JSONの構文が正しくありません。');
  }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.rules)
      ? parsed.rules
      : Array.isArray(parsed?.customScripts)
        ? parsed.customScripts
        : Array.isArray(parsed?.data)
          ? parsed.data
          : null;
  if (!list) {
    throw new Error('Regex配列を含むJSONではありません。');
  }
  if (list.length > MAX_IMPORT_RULES) {
    throw new Error(`インポートできるルール数の上限（${MAX_IMPORT_RULES}件）を超えています。`);
  }
  const out: RegexRule[] = [];
  const randSuffix = Math.random().toString(36).slice(2, 7);
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const id = `imp_rx_${Date.now().toString(36)}_${randSuffix}_${i + 1}`;
    // RisuAI customScript shape (`in` / `out` / `type`)
    if (typeof item.in === 'string' && typeof item.pattern !== 'string') {
      const t = String(item.type ?? '').toLowerCase();
      const scopes: RegexScope[] = [];
      if (t === 'editdisplay' || t === 'editoutput') scopes.push('display');
      else if (t === 'editinput' || t === 'editprocess') scopes.push('input');
      else continue; // skip unknown RisuAI script types consistently with extractWorkRegexRules
      const pattern = item.in.slice(0, MAX_PATTERN_LEN);
      const replacement = typeof item.out === 'string' ? item.out.slice(0, MAX_REPLACEMENT_LEN) : '';
      const flags = sanitizeRegexFlags(item.ableFlag ? item.flag : 'g');
      const isUnsafe = !!detectUnsafeRegexPattern(pattern, flags) || !!detectUnsafeReplacement(replacement);
      out.push({
        id,
        name: typeof item.comment === 'string' && item.comment.trim() ? item.comment.trim() : `インポート ${i + 1}`,
        enabled: !isUnsafe,
        pattern,
        replacement,
        flags,
        scopes,
        order: (i + 1) * 10,
      });
    } else {
      const clean = sanitizeRegexRule(
        {
          ...item,
          id,
          pattern: typeof item.pattern === 'string' ? item.pattern.slice(0, MAX_PATTERN_LEN) : '',
          replacement: typeof item.replacement === 'string' ? item.replacement.slice(0, MAX_REPLACEMENT_LEN) : '',
        },
        i,
      );
      if (clean && clean.pattern) {
        if (detectUnsafeRegexPattern(clean.pattern, clean.flags) || detectUnsafeReplacement(clean.replacement)) {
          clean.enabled = false;
        }
        out.push(clean);
      }
    }
  }
  return out;
}

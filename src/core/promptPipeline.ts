/**
 * Unified Prompt Pipeline for Byobu Editor (Phase 3.1a).
 *
 * Composes OpenAI-compatible `messages[]` in a deterministic, budget-aware pipeline:
 * 1. Macro expansion (`{{char}}`, `{{user}}`, `{{persona}}`, `{{cast}}`)
 * 2. System prompt + Persona / Cast-Roleplay block + Stage Tag Guide
 * 3. Lorebook (`before_char`, `after_char`, `before_history`, `at_depth`)
 * 4. Custom Prompt Slots (`after_system`, `before_history`)
 * 5. Context-budget history trimming (preserves most recent turns within `maxContextTokens`)
 * 6. Non-destructive `'input'` Regex applied to history & user input
 * 7. PHI (Post-History Instructions) at the very end
 * The card's sample dialogue, the script the chat started from and the present place / axes come before the history.
 */

import { isGameHand, type WorldScene } from './worldScene.ts';
import {
  buildCastStageGuide,
  type ChatApiMessage,
  type LlmPreset,
} from './llmConfig.ts';
import {
  buildPersonaPromptBlock,
  type ResolvedUserIdentity,
} from './persona.ts';
import {
  estimateTokens,
  selectActiveLorebookEntries,
  type LorebookEntry,
} from './lorebook.ts';
import { buildScriptContextBlock, type ScriptSent } from './scriptContext.ts';
import { CONTINUE_PROMPT } from './chatEdit.ts';
import {
  applyRegexRules,
  type RegexRule,
} from './regexEngine.ts';

export type MacroContext = {
  charName: string;
  userName: string;
  personaDescription?: string;
  castNames?: string[];
  vars?: Record<string, string>;
};

export function expandPromptMacros(text: string, ctx: MacroContext): string {
  if (!text || !text.includes('{{')) return text;
  // Single-pass callback replacement prevents `$100`/`$&` special replacement bugs and double expansion
  return text.replace(
    /\{\{\s*(?:(char|user|persona|cast)|(?:getvar|getglobalvar)\s*::\s*([^}\s]+))\s*\}\}/gi,
    (_match, rawKey: string | undefined, varKey: string | undefined) => {
      if (varKey !== undefined) {
        const val = ctx.vars && Object.prototype.hasOwnProperty.call(ctx.vars, varKey) ? ctx.vars[varKey] : '';
        return typeof val === 'string' ? val : val == null ? '' : String(val);
      }
      switch ((rawKey || '').toLowerCase()) {
        case 'char':
          return ctx.charName || '';
        case 'user':
          return ctx.userName || 'You';
        case 'persona':
          return ctx.personaDescription || '';
        case 'cast':
          return (ctx.castNames ?? []).join('、');
        default:
          return '';
      }
    },
  );
}

export type CardPromptData = {
  description?: string;
  personality?: string;
  scenario?: string;
  /** Sample dialogue, blocks separated by `<START>`. */
  examples?: string;
  phi?: string;
};

const CARD_PHI_MAX_CHARS = 30000;

/** What a card says to the model, whatever of it is really text. */
export function cardPromptOf(data: any): CardPromptData | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return {
    description: text(data.description), personality: text(data.personality), scenario: text(data.scenario),
    examples: text(data.mes_example), phi: text(data.post_history_instructions),
  };
}

/** The beginning of a text that fits a number of tokens. */
function headWithin(text: string, tokens: number): string {
  if (estimateTokens(text) <= tokens) return text;
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(text.slice(0, mid)) <= tokens) lo = mid; else hi = mid - 1;
  }
  return text.slice(0, /[\ud800-\udbff]/.test(text[lo - 1] ?? '') ? lo - 1 : lo);
}

/** How the characters speak, as far as whole lines fit. */
function buildExamplesBlock(text: string, tokens: number): string {
  const head = '【会話例】\n話し方の見本です。実際にあった出来事ではありません。\n';
  const rows = text.split(/<START>/i).map((s) => s.trim()).filter(Boolean).join('\n---\n').split('\n');
  let block = '';
  for (const row of rows) {
    const next = `${block}\n${row}`;
    if (estimateTokens(head + next) + 4 > tokens) break;
    block = next;
  }
  block = block.replace(/\n---$/, '');
  return block.trim() ? head + block : '';
}

export type PromptPipelineInput = {
  preset: LlmPreset;
  workName?: string;
  script: any;
  stageTagGuide: boolean;
  history: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  userInput?: string;
  identity?: ResolvedUserIdentity;
  lorebookEntries?: ReadonlyArray<LorebookEntry>;
  regexRules?: ReadonlyArray<RegexRule>;
  memoryBlock?: string;
  cardPrompt?: CardPromptData;
  vars?: Record<string, string>;
  /** Scenes of the work: the hands of their games are not offered as expressions. */
  scenes?: ReadonlyArray<WorldScene>;
  /** Script copy of this chat; see scriptContext.ts. */
  scriptText?: string;
  /** Present place and axis selections, one per line. */
  worldState?: string;
  /** The history ends with a reply that is to go on. */
  continueReply?: boolean;
};

export type PromptPipelineResult = {
  messages: ChatApiMessage[];
  activeLoreCount: number;
  trimmedHistoryCount: number;
  /** Position in `history` of the first message sent; its length when none is. */
  historyStart: number;
  /** The card was too long for this context, and only its beginning is sent. */
  cardCut: boolean;
  estimatedPromptTokens: number;
  fixedTokensExceededBy: number;
  /** Script lines sent, out of those the chat has. */
  scriptLines: number;
  scriptTotal: number;
  /** The same as it is kept with the reply; none when all of it was sent, or there is no script. */
  scriptSent?: ScriptSent;
};

function collectCastNames(script: any): string[] {
  if (!script?.cast || typeof script.cast !== 'object') return [];
  const names: string[] = [];
  for (const [id, actor] of Object.entries<any>(script.cast)) {
    if (id === 'narrator' || !actor || typeof actor !== 'object') continue;
    const name = typeof actor.name === 'string' && actor.name.trim() ? actor.name.trim() : id;
    names.push(name);
  }
  return names;
}

export function buildPromptPipeline(input: PromptPipelineInput): PromptPipelineResult {
  const {
    preset,
    workName = '',
    script,
    stageTagGuide,
    history,
    userInput,
    identity,
    lorebookEntries = [],
    regexRules = [],
    memoryBlock = '',
    cardPrompt,
    vars,
    scriptText = '',
    worldState = '',
  } = input;

  const castNames = collectCastNames(script);
  const macroCtx: MacroContext = {
    charName: workName || castNames[0] || '',
    userName: identity?.userName || 'You',
    personaDescription: identity?.description || '',
    castNames,
    vars,
  };
  const expand = (s: string) => expandPromptMacros(s, macroCtx);
  const includeCard = preset.includeCardPrompt !== false;

  const maxContextTokens = Math.max(
    1024,
    typeof preset.maxContextTokens === 'number' && Number.isFinite(preset.maxContextTokens)
      ? Math.round(preset.maxContextTokens)
      : 16384,
  );
  const reservedOutput = Math.min(Math.floor(maxContextTokens * 0.4), Math.max(256, preset.maxTokens || 1024));
  const inputBudget = Math.max(512, maxContextTokens - reservedOutput);

  // 1. Lorebook matching against recent history + current user input
  const scanTexts: string[] = history.map((m) => m.content);
  // At the start of a chat, the end of the script is what was said last.
  if (scriptText) scanTexts.unshift(scriptText.split('\n').slice(-12).join('\n'));
  if (userInput?.trim()) scanTexts.push(userInput.trim());
  const loreBudget = Math.max(512, Math.floor(inputBudget * 0.25));
  const activeLore = selectActiveLorebookEntries({
    entries: lorebookEntries,
    recentTexts: scanTexts,
    scanDepth: 6,
    tokenBudget: loreBudget,
  });

  const loreBeforeChar = activeLore.filter((e) => e.position === 'before_char');
  const loreAfterChar = activeLore.filter((e) => e.position === 'after_char');
  const loreBeforeHistory = activeLore.filter((e) => e.position === 'before_history');
  const loreAtDepth = activeLore.filter((e) => e.position === 'at_depth');

  // 2. Fixed prefix messages (system + persona + stage guide + lore + after_system + before_history)
  const prefixMessages: ChatApiMessage[] = [];

  for (const e of loreBeforeChar) {
    prefixMessages.push({ role: 'system', content: expand(e.content.trim()) });
  }

  let cardCut = false;
  const sysParts: string[] = [];
  if (preset.systemPrompt.trim()) {
    sysParts.push(expand(preset.systemPrompt.trim()));
  }
  if (includeCard && cardPrompt) {
    let [description, personality, scenario] = [cardPrompt.description, cardPrompt.personality, cardPrompt.scenario].map((s) => expand(s?.trim() ?? ''));
    // A card is sent whole, as long as that leaves some room for the conversation.
    const room = Math.floor(inputBudget * 0.8);
    if (estimateTokens(description) + estimateTokens(personality) + estimateTokens(scenario) > room) {
      cardCut = true;
      personality = headWithin(personality, Math.floor(room / 4));
      scenario = headWithin(scenario, Math.floor(room / 4));
      description = headWithin(description, room - estimateTokens(personality) - estimateTokens(scenario));
    }
    sysParts.push(...[description, personality, scenario].filter(Boolean));
  }
  if (identity) {
    const personaBlock = buildPersonaPromptBlock(identity);
    if (personaBlock) sysParts.push(expand(personaBlock));
  }
  if (stageTagGuide) {
    const guide = buildCastStageGuide(script, (actor, name) => isGameHand(input.scenes, script, actor, name));
    if (guide) sysParts.push(guide);
  }
  if (sysParts.length) {
    prefixMessages.push({ role: 'system', content: sysParts.join('\n\n') });
  }

  for (const e of loreAfterChar) {
    prefixMessages.push({ role: 'system', content: expand(e.content.trim()) });
  }

  for (const slot of preset.customPrompts) {
    if (slot.enabled && slot.position === 'after_system' && slot.content.trim()) {
      prefixMessages.push({ role: slot.role, content: expand(slot.content.trim()) });
    }
  }

  // Filled in below, once it is known how much room there is.
  const scriptAt = prefixMessages.length;

  if (memoryBlock.trim()) {
    prefixMessages.push({ role: 'system', content: expand(memoryBlock.trim()) });
  }

  for (const e of loreBeforeHistory) {
    prefixMessages.push({ role: 'system', content: expand(e.content.trim()) });
  }

  for (const slot of preset.customPrompts) {
    if (slot.enabled && slot.position === 'before_history' && slot.content.trim()) {
      prefixMessages.push({ role: slot.role, content: expand(slot.content.trim()) });
    }
  }

  if (worldState.trim()) {
    prefixMessages.push({ role: 'system', content: `【現在の状態】\n${worldState.trim()}` });
  }

  // 3. Suffix (PHI) and current user input
  const suffixMessages: ChatApiMessage[] = [];
  if (preset.phiPrompt.trim()) {
    suffixMessages.push({ role: 'system', content: expand(preset.phiPrompt.trim()) });
  }
  if (includeCard && cardPrompt) {
    const cardPhi = typeof cardPrompt.phi === 'string' ? cardPrompt.phi.trim() : '';
    if (cardPhi) {
      suffixMessages.push({ role: 'system', content: expand(cardPhi.slice(0, CARD_PHI_MAX_CHARS)) });
    }
  }

  // The last word, so that nothing comes between the reply and its continuation.
  if (input.continueReply) suffixMessages.push({ role: 'user', content: CONTINUE_PROMPT });

  const transformedInput = userInput?.trim()
    ? applyRegexRules(userInput.trim(), regexRules, 'input').trim()
    : '';
  const currentUserMsg: ChatApiMessage | null = transformedInput
    ? { role: 'user', content: transformedInput }
    : null;

  const expandedLoreAtDepth = loreAtDepth.map((e) => ({
    depth: Math.max(0, e.depth),
    content: expand(e.content.trim()),
  }));

  const fixedTokens =
    prefixMessages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0) +
    suffixMessages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0) +
    expandedLoreAtDepth.reduce((sum, e) => sum + estimateTokens(e.content) + 4, 0) +
    (currentUserMsg ? estimateTokens(currentUserMsg.content) + 4 : 0);

  // 4. Trim history from oldest to fit remaining token budget
  let historyBudget = Math.max(0, inputBudget - fixedTokens);
  const preparedHistory: ChatApiMessage[] = [];
  const positions: number[] = [];
  for (const [i, m] of history.entries()) {
    const content = applyRegexRules(m.content, regexRules, 'input').trim();
    if (!content) continue;
    preparedHistory.push({ role: m.role, content });
    positions.push(i);
  }

  // A steady share, so that the way of speaking does not fade as the chat grows.
  const samples = includeCard && cardPrompt?.examples?.trim() ? buildExamplesBlock(expand(cardPrompt.examples), Math.floor(historyBudget / 5)) : '';
  if (samples) {
    prefixMessages.splice(scriptAt, 0, { role: 'system', content: samples });
    historyBudget = Math.max(0, historyBudget - estimateTokens(samples) - 4);
  }

  // The script takes what the conversation leaves, and never less than a third,
  // except from the last message, which is sent whatever its length.
  let scriptLines = 0;
  let scriptTotal = 0;
  let scriptSent: ScriptSent | undefined;
  if (scriptText.trim()) {
    const wanted = preparedHistory.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
    const newest = preparedHistory.length ? estimateTokens(preparedHistory[preparedHistory.length - 1].content) + 4 : 0;
    const room = Math.min(historyBudget - newest, Math.max(Math.floor(historyBudget / 3), historyBudget - wanted));
    // Row by row: a value of several lines does not shift the count of what is sent.
    const rows = scriptText.split('\n').filter((row) => row.trim()).map((row) => expand(row).replace(/\s*\r?\n\s*/g, ' '));
    const script = buildScriptContextBlock(rows.join('\n'), room);
    // Counted in the lines on screen, of which some may come to nothing here.
    const filled = rows.flatMap((row, i) => (row.trim() ? [i] : []));
    const all = script.lines === script.total && !script.part;
    scriptTotal = script.total ? rows.length : 0;
    scriptLines = all ? scriptTotal : script.lines ? rows.length - filled[filled.length - script.lines] : 0;
    if (!all) scriptSent = { lines: scriptLines, ...(script.part ? { part: true as const } : {}) };
    if (script.block) {
      prefixMessages.splice(scriptAt + (samples ? 1 : 0), 0, { role: 'system', content: script.block });
      historyBudget = Math.max(0, historyBudget - estimateTokens(script.block) - 4);
    }
  }

  const keptHistory: ChatApiMessage[] = [];
  let usedHistoryTokens = 0;
  for (let i = preparedHistory.length - 1; i >= 0; i--) {
    const cost = estimateTokens(preparedHistory[i].content) + 4;
    if (usedHistoryTokens + cost > historyBudget && keptHistory.length > 0) {
      break;
    }
    keptHistory.unshift(preparedHistory[i]);
    usedHistoryTokens += cost;
  }
  // Avoid starting trimmed history with an orphan assistant turn (some gateways reject leading assistant)
  if (keptHistory.length < preparedHistory.length) {
    const minKeep = currentUserMsg ? 0 : 1;
    while (keptHistory.length > minKeep && keptHistory[0].role === 'assistant') {
      keptHistory.shift();
    }
  }
  const trimmedHistoryCount = preparedHistory.length - keptHistory.length;

  // 5. Assemble conversation block (kept history + current user input) and splice `at_depth` lore
  // Compute target indices against the original conversation length so multiple entries at the same depth don't drift
  const convMessages: ChatApiMessage[] = [...keptHistory];
  if (currentUserMsg) convMessages.push(currentUserMsg);

  const origConvLen = convMessages.length;
  const indexedInserts = expandedLoreAtDepth.map((e, orderIdx) => ({
    targetPos: Math.max(0, origConvLen - e.depth),
    orderIdx,
    content: e.content,
  }));
  // Splice from highest index to lowest so earlier splices never shift later target positions
  indexedInserts.sort((a, b) => b.targetPos - a.targetPos || b.orderIdx - a.orderIdx);
  for (const ins of indexedInserts) {
    convMessages.splice(ins.targetPos, 0, { role: 'system', content: ins.content });
  }

  const messages = [...prefixMessages, ...convMessages, ...suffixMessages];
  const estimatedPromptTokens = messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
  const fixedTokensExceededBy = Math.max(0, estimatedPromptTokens - inputBudget);

  return {
    messages,
    activeLoreCount: activeLore.length,
    trimmedHistoryCount,
    historyStart: trimmedHistoryCount ? positions[trimmedHistoryCount] ?? history.length : 0,
    cardCut,
    estimatedPromptTokens,
    fixedTokensExceededBy,
    scriptLines,
    scriptTotal,
    scriptSent,
  };
}

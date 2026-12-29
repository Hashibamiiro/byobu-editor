import * as React from 'react';

export type Language = 'ja' | 'en' | 'zh-CN' | 'zh-TW' | 'ko';
export type DictionaryTuple = readonly [string, string, string, string];
export type Dictionary = Map<string, DictionaryTuple>;

export const DEFAULT_LANGUAGE: Language = 'ja';
export const LANGUAGES: readonly Language[] = ['ja', 'en', 'zh-CN', 'zh-TW', 'ko'];
export const LANGUAGE_LABELS: Record<Language, string> = {
  ja: '日本語',
  en: 'English',
  'zh-CN': '简体中文',
  'zh-TW': '繁體中文',
  ko: '한국어',
};
export const LANG_STORAGE_KEY = 'byobu.lang';
export const LANGUAGE_STORAGE_KEY = LANG_STORAGE_KEY;

const LANG_INDEX: Record<Exclude<Language, 'ja'>, number> = {
  en: 0,
  'zh-CN': 1,
  'zh-TW': 2,
  ko: 3,
};

/**
 * Normalizes a BCP-47-ish tag to one of the five supported UI languages.
 * An explicit Chinese script subtag always wins over the region, so
 * zh-Hans-HK and zh-Hans-TW map to zh-CN while zh-Hant-CN maps to zh-TW.
 * Region is only consulted when no script subtag is present.
 */
export function normalizeLanguage(input: unknown): Language | null {
  if (typeof input !== 'string') return null;
  const tag = input.trim().replace(/_/g, '-').toLowerCase();
  if (!tag) return null;
  const [base, ...subtags] = tag.split('-');
  if (base === 'ja') return 'ja';
  if (base === 'ko') return 'ko';
  if (base === 'en') return 'en';
  if (base === 'zh') {
    if (subtags.some((part) => part === 'hans')) return 'zh-CN';
    if (subtags.some((part) => part === 'hant')) return 'zh-TW';
    if (subtags.some((part) => part === 'tw' || part === 'hk' || part === 'mo')) {
      return 'zh-TW';
    }
    return 'zh-CN';
  }
  return null;
}

export function resolveLanguage(
  stored: unknown,
  preferred: readonly (string | null | undefined)[] = [],
): Language {
  const saved = normalizeLanguage(stored);
  if (saved) return saved;
  for (const tag of preferred) {
    const lang = normalizeLanguage(tag);
    if (lang) return lang;
  }
  return DEFAULT_LANGUAGE;
}

function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* storage can throw in restricted contexts */
  }
  return null;
}

export function readStoredLanguage(): Language | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    return normalizeLanguage(storage.getItem(LANG_STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredLanguage(lang: Language): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(LANG_STORAGE_KEY, lang);
  } catch {
    /* ignore quota / privacy-mode failures */
  }
}

export function detectLanguage(): Language {
  const preferred: (string | null | undefined)[] = [];
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) preferred.push(...navigator.languages);
    if (navigator.language) preferred.push(navigator.language);
  }
  return resolveLanguage(readStoredLanguage(), preferred);
}

function normalizeTuple(value: unknown): DictionaryTuple | null {
  if (!Array.isArray(value) || value.length < 4) return null;
  const [en, zhCn, zhTw, ko] = value;
  if (typeof en !== 'string' || typeof zhCn !== 'string' || typeof zhTw !== 'string' || typeof ko !== 'string') {
    return null;
  }
  return [en, zhCn, zhTw, ko];
}

/**
 * Merges dict/*.json modules into a Japanese-key -> [en, zh-CN, zh-TW, ko] map.
 * Values that do not match the tuple shape are ignored rather than breaking
 * the whole runtime.
 */
export function buildDictionary(modules: Record<string, unknown>): Dictionary {
  const result: Dictionary = new Map();
  if (!modules || typeof modules !== 'object') return result;
  for (const moduleValue of Object.values(modules)) {
    let data: unknown = moduleValue;
    if (data && typeof data === 'object' && 'default' in (data as Record<string, unknown>)) {
      data = (data as Record<string, unknown>).default;
    }
    if (!data || typeof data !== 'object') continue;
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (typeof key !== 'string' || !key) continue;
      const tuple = normalizeTuple(value);
      if (tuple) result.set(key, tuple);
    }
  }
  return result;
}

function loadDictionaryModules(): Record<string, unknown> {
  try {
    // In Vite this call is replaced statically at build time. Under plain Node
    // (node --test) import.meta.glob is undefined and the catch keeps unit
    // tests working without Vite's module graph.
    return import.meta.glob('./dict/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export const dictionary: Dictionary = buildDictionary(loadDictionaryModules());
export const DICTIONARY = dictionary;
export const dictionaryRevision = { value: 0 };

export function getDictionary(): Dictionary {
  return dictionary;
}

export function registerTranslations(
  entries: Record<string, unknown> | Iterable<[string, unknown]>,
): void {
  if (!entries) return;
  const iterable: Iterable<[string, unknown]> =
    entries && typeof (entries as { [Symbol.iterator]?: unknown })[Symbol.iterator] === 'function'
      ? (entries as Iterable<[string, unknown]>)
      : Object.entries(entries as Record<string, unknown>);
  for (const [key, value] of iterable) {
    if (typeof key !== 'string' || !key) continue;
    const tuple = normalizeTuple(value);
    if (tuple) dictionary.set(key, tuple);
  }
  dictionaryRevision.value += 1;
  templateCache = null;
}

interface CompiledTemplate {
  readonly key: string;
  readonly tuple: DictionaryTuple;
  readonly regex: RegExp;
  readonly captures: readonly { readonly index: number; readonly group: string }[];
  readonly literalLength: number;
}

let templateCache: { readonly dict: Dictionary; readonly size: number; readonly revision: number; readonly templates: readonly CompiledTemplate[] } | null = null;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A template needs enough fixed text to prove it is a real UI sentence rather
 * than a word puzzle that can rewrite arbitrary prose ("扉を開ける" matching
 * "{0}を{1}", "その人" matching "{0}人", ...). Short labels such as
 * "{0}人" / "使用{0}" / "メモ：{0}" are therefore not used for DOM matching;
 * explicit t('key', params) calls still work because they look up the key
 * directly. Templates with a repeated placeholder are safe at length 3
 * because the backreference pins the capture to identical text.
 */
const MIN_TEMPLATE_LITERAL_LENGTH = 4;
const MIN_BACKREF_LITERAL_LENGTH = 3;
/** Longest text a single placeholder may capture during DOM matching. */
const MAX_CAPTURE_LENGTH = 40;
/** In a message with this much fixed text, what stands between 「 and 」 is the name of something, however long and with whatever marks in it. */
const NAMING_LITERAL_LENGTH = 30, MAX_NAME_LENGTH = 300;

const NUMERIC_UNITS = [
  '件', '人', '秒', '行', '枠', '文字', '回', '番', '階', '種', '枚', '本', '個', '位',
  'ページ', 'バイト', '倍', '割', '%', '％', 'ms', 'px', '×',
];
const NUMERIC_PREFIXES = ['第', '全', '#', '★', 'No.'];

function isNumericPlaceholder(before: string, after: string): boolean {
  const next = after.replace(/^[\s\u3000]+/, '');
  if (next && NUMERIC_UNITS.some((unit) => next.startsWith(unit))) return true;
  const prev = before.replace(/[\s\u3000]+$/, '');
  return !!prev && NUMERIC_PREFIXES.some((marker) => prev.endsWith(marker));
}

function compileTemplate(key: string, tuple: DictionaryTuple): CompiledTemplate | null {
  if (!/\{\d+\}/.test(key)) return null;
  const tokens = [...key.matchAll(/\{(\d+)\}/g)];
  const literals: string[] = [];
  let lastIndex = 0;
  for (const token of tokens) {
    literals.push(key.slice(lastIndex, token.index));
    lastIndex = (token.index ?? 0) + token[0].length;
  }
  literals.push(key.slice(lastIndex));
  const literalLength = literals.reduce((total, literal) => total + literal.length, 0);
  const hasBackreference = new Set(tokens.map((token) => token[1])).size < tokens.length;
  const numericPlaceholders = tokens.map((_, position) =>
    isNumericPlaceholder(literals[position], literals[position + 1] ?? ''),
  );
  if (
    literalLength < MIN_TEMPLATE_LITERAL_LENGTH &&
    !(hasBackreference && literalLength >= MIN_BACKREF_LITERAL_LENGTH) &&
    !numericPlaceholders.every(Boolean)
  ) {
    return null;
  }

  const captures: { index: number; group: string }[] = [];
  const groupsByIndex = new Map<number, string>();
  let pattern = '^';
  let groupId = 0;
  tokens.forEach((token, position) => {
    const literal = literals[position];
    pattern += escapeRegExp(literal);
    const index = Number(token[1]);
    const existing = groupsByIndex.get(index);
    if (existing) {
      // Repeated {0} in one template must capture the same text.
      pattern += `\\k<${existing}>`;
      return;
    }
    const group = `g${groupId++}`;
    groupsByIndex.set(index, group);
    captures.push({ index, group });
    if (numericPlaceholders[position]) {
      // Numeric placeholders are bounded to numbers instead of arbitrary text.
      pattern += `(?<${group}>[0-9]+(?:\\.[0-9]+)?)`;
    } else if (literalLength >= NAMING_LITERAL_LENGTH && literal.endsWith('「') && literals[position + 1]?.startsWith('」')) {
      pattern += `(?<${group}>[^\\n]{1,${MAX_NAME_LENGTH}}?)`;
    } else {
      // Bounded capture: never crosses a sentence break and never captures a
      // long paragraph, so unrelated prose cannot satisfy a template.
      pattern += `(?<${group}>[^\\n。！？!?]{1,${MAX_CAPTURE_LENGTH}}?)`;
    }
  });
  pattern += `${escapeRegExp(literals[literals.length - 1] ?? '')}$`;
  try {
    return { key, tuple, regex: new RegExp(pattern), captures, literalLength };
  } catch {
    return null;
  }
}

function getTemplates(dict: Dictionary): readonly CompiledTemplate[] {
  if (
    templateCache &&
    templateCache.dict === dict &&
    templateCache.size === dict.size &&
    templateCache.revision === dictionaryRevision.value
  ) {
    return templateCache.templates;
  }
  const templates: CompiledTemplate[] = [];
  for (const [key, tuple] of dict) {
    const compiled = compileTemplate(key, tuple);
    if (compiled) templates.push(compiled);
  }
  templates.sort(
    (a, b) => b.literalLength - a.literalLength || b.key.length - a.key.length,
  );
  templateCache = { dict, size: dict.size, revision: dictionaryRevision.value, templates };
  return templates;
}

function pickTranslation(tuple: DictionaryTuple, lang: Language): string | null {
  if (lang === 'ja') return null;
  const value = tuple[LANG_INDEX[lang]];
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof tuple[0] === 'string' && tuple[0].length > 0) return tuple[0];
  return null;
}

function formatTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\d+)\}/g, (match, index: string) =>
    Object.prototype.hasOwnProperty.call(values, index) ? String(values[index]) : match,
  );
}

/**
 * Translates a complete static string or an anchored dynamic template.
 * Returns null when the text is not in the dictionary (a miss).
 */
export function translateString(
  text: string,
  lang: Language = currentLanguage,
  dict: Dictionary = dictionary,
): string | null {
  if (typeof text !== 'string' || !text || lang === 'ja') return null;
  const exact = dict.get(text);
  if (exact) {
    const value = pickTranslation(exact, lang);
    if (value != null) return value;
  }
  if (text.length > 600) return null;
  for (const template of getTemplates(dict)) {
    const match = template.regex.exec(text);
    if (!match) continue;
    const value = pickTranslation(template.tuple, lang);
    if (value == null) continue;
    const values: Record<string, string> = {};
    let valid = true;
    for (const capture of template.captures) {
      const captured = match.groups?.[capture.group];
      if (captured === undefined) continue;
      if (!captured.trim()) {
        valid = false;
        break;
      }
      values[String(capture.index)] = captured;
    }
    if (!valid) continue;
    return formatTemplate(value, values);
  }
  return null;
}

export function translateText(
  text: string,
  lang: Language = currentLanguage,
  dict: Dictionary = dictionary,
): string {
  return translateString(text, lang, dict) ?? text;
}

/** Key lookup helper for new UI code, supporting {0} array and {name} object params. */
export function t(
  key: string,
  params?: readonly (string | number)[] | Record<string, string | number>,
  lang: Language = currentLanguage,
  dict: Dictionary = dictionary,
): string {
  let base = key;
  if (lang !== 'ja') {
    const tuple = dict.get(key);
    if (tuple) base = pickTranslation(tuple, lang) ?? key;
  }
  if (!params) return base;
  if (Array.isArray(params)) {
    return base.replace(/\{(\d+)\}/g, (match, index: string) => {
      const i = Number(index);
      return i < params.length ? String(params[i]) : match;
    });
  }
  return base.replace(/\{([A-Za-z0-9_]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name)
      ? String((params as Record<string, string | number>)[name])
      : match,
  );
}

let currentLanguage: Language = DEFAULT_LANGUAGE;
let initialized = false;
const subscribers = new Set<(lang: Language) => void>();

export function getLanguage(): Language {
  return currentLanguage;
}

export const getCurrentLanguage = getLanguage;

export function subscribeLanguage(listener: (lang: Language) => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

function notifyLanguage(lang: Language): void {
  for (const listener of [...subscribers]) {
    try {
      listener(lang);
    } catch {
      /* a broken listener must not stop the language switch */
    }
  }
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.dispatchEvent === 'function' &&
      typeof CustomEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent('byobu:languagechange', { detail: { language: lang } }));
    }
  } catch {
    /* custom events may be unavailable in tests */
  }
}

/* --------------------------------------------------------------------------
 * Reversible DOM translation
 * ------------------------------------------------------------------------ */

const ATTRIBUTE_NAMES = ['title', 'aria-label', 'placeholder', 'alt'] as const;
type TranslatableAttribute = (typeof ATTRIBUTE_NAMES)[number];

/**
 * Static selectors for things that must never be translated. Besides form
 * controls, scripts and notranslate markers, this includes the app's known
 * user-authored regions (work/character names, chat bubbles, roster names,
 * profiles and tags, story text, editable rows). Only those user-authored
 * roster fields are ignored: role labels and the summary/help line stay
 * translatable so static text such as "舞台 枠1" and "／ 表情 0 種" is not
 * left in Japanese on non-Japanese UIs. The original Japanese source stays
 * available in WeakMaps so switching languages or returning to ja restores it
 * exactly.
 */
export const I18N_IGNORE_SELECTOR = [
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'canvas',
  'svg',
  'code',
  'pre',
  'kbd',
  'samp',
  '[contenteditable]',
  '[translate="no"]',
  '.notranslate',
  '.no-translate',
  '[data-i18n-ignore]',
  '[data-i18n-skip]',
  '[data-no-i18n]',
  '[data-user-content]',
  '.user-content',
  '.user-authored',
  '.editable',
  '[data-editable]',
  '.work-name>span',
  '[data-name]',
  '.character-name',
  '.char-name',
  '.speaker-name',
  '.st',
  '.audio-track>b',
  '.audio-dock-minimal-pos',
  '.byobu-chat-line-text',
  '.byobu-chat-line-speaker',
  '.byobu-chat-role',
  '.byobu-roster-chip-name',
  '.byobu-roster-detail-name',
  '.byobu-roster-detail-body',
  '.byobu-roster-tag',
].join(',');

const TEXT_BLOCK_TAGS = new Set(['INPUT', 'TEXTAREA']);

interface TextState {
  readonly source: string;
  readonly translated: string;
}

interface AttributeState {
  readonly source: string;
  readonly translated: string;
}

const textState = new WeakMap<Text, TextState>();
const attributeState = new WeakMap<Element, Map<string, AttributeState>>();

function closestMatch(element: Element, selector: string): Element | null {
  try {
    return typeof element.closest === 'function' ? element.closest(selector) : null;
  } catch {
    return null;
  }
}

export function isIgnoredElement(element: Element): boolean {
  return closestMatch(element, I18N_IGNORE_SELECTOR) !== null;
}

function translatePreservingWhitespace(value: string, lang: Language): string | null {
  if (!value || !value.trim()) return null;
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
  if (!match) return null;
  const lead = match[1];
  const core = match[2];
  const trail = match[3];
  if (!core) return null;
  const translated = translateString(core, lang);
  if (translated == null) return null;
  return `${lead}${translated}${trail}`;
}

function translateTextNode(node: Text, lang: Language): void {
  if (node.parentElement?.classList?.contains('audio-line')) return;
  const current = node.nodeValue ?? '';
  const state = textState.get(node);
  const source = state && current === state.translated ? state.source : current;

  if (lang === 'ja') {
    if (state && current === state.translated && current !== source) node.nodeValue = source;
    textState.delete(node);
    return;
  }

  if (!source.trim()) {
    if (state) {
      if (current === state.translated && current !== source) node.nodeValue = source;
      textState.delete(node);
    }
    return;
  }

  const output = translatePreservingWhitespace(source, lang);
  if (output == null || output === source) {
    if (state) {
      if (current === state.translated && current !== source) node.nodeValue = source;
      textState.delete(node);
    }
    return;
  }

  if (current === output) {
    textState.set(node, { source, translated: output });
    return;
  }
  textState.set(node, { source, translated: output });
  node.nodeValue = output;
}

function restoreTextNode(node: Text): void {
  const state = textState.get(node);
  if (!state) return;
  if (node.nodeValue === state.translated) node.nodeValue = state.source;
  textState.delete(node);
}

function translateAttribute(element: Element, name: string, lang: Language): void {
  const current = element.getAttribute(name);
  const attributes = attributeState.get(element);
  const state = attributes?.get(name);
  if (current == null) {
    if (state && attributes) attributes.delete(name);
    return;
  }
  const source = state && current === state.translated ? state.source : current;

  if (lang === 'ja') {
    if (state && current === state.translated && current !== source) element.setAttribute(name, source);
    if (attributes) {
      attributes.delete(name);
      if (!attributes.size) attributeState.delete(element);
    }
    return;
  }

  const output = translatePreservingWhitespace(source, lang);
  if (output == null || output === source) {
    if (state && attributes) {
      if (current === state.translated && current !== source) element.setAttribute(name, source);
      attributes.delete(name);
      if (!attributes.size) attributeState.delete(element);
    }
    return;
  }

  if (current === output) {
    let map = attributes;
    if (!map) {
      map = new Map();
      attributeState.set(element, map);
    }
    map.set(name, { source, translated: output });
    return;
  }

  let map = attributes;
  if (!map) {
    map = new Map();
    attributeState.set(element, map);
  }
  map.set(name, { source, translated: output });
  element.setAttribute(name, output);
}

function restoreElementAttributes(element: Element): void {
  const attributes = attributeState.get(element);
  if (!attributes) return;
  for (const [name, state] of attributes) {
    if (element.getAttribute(name) === state.translated) element.setAttribute(name, state.source);
  }
  attributeState.delete(element);
}

function translateTextChild(node: Text, parent: Element | null, lang: Language): void {
  if (parent) {
    const tag = (parent.tagName ?? '').toUpperCase();
    if (TEXT_BLOCK_TAGS.has(tag) || isIgnoredElement(parent)) return;
  }
  translateTextNode(node, lang);
}

function syncNode(node: Node, lang: Language): void {
  if (node.nodeType === 3) {
    const text = node as Text;
    translateTextChild(text, text.parentElement ?? null, lang);
    return;
  }
  if (node.nodeType === 9 || node.nodeType === 11) {
    for (let child = node.firstChild; child; child = child.nextSibling) syncNode(child, lang);
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node as Element;
  if (isIgnoredElement(element)) return;

  for (const name of ATTRIBUTE_NAMES) {
    if (element.getAttribute(name) != null) translateAttribute(element, name, lang);
  }

  const tag = (element.tagName ?? '').toUpperCase();
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3) {
      if (!TEXT_BLOCK_TAGS.has(tag)) translateTextNode(child as Text, lang);
    } else if (child.nodeType === 1) {
      syncNode(child, lang);
    }
  }
}

function restoreNode(node: Node): void {
  if (node.nodeType === 3) {
    restoreTextNode(node as Text);
    return;
  }
  if (node.nodeType === 9 || node.nodeType === 11) {
    for (let child = node.firstChild; child; child = child.nextSibling) restoreNode(child);
    return;
  }
  if (node.nodeType !== 1) return;
  const element = node as Element;
  restoreElementAttributes(element);
  for (let child = element.firstChild; child; child = child.nextSibling) restoreNode(child);
}

function handleMutations(records: MutationRecord[]): void {
  if (currentLanguage === 'ja') return;
  for (const record of records) {
    if (record.type === 'characterData' && record.target && record.target.nodeType === 3) {
      const node = record.target as Text;
      const state = textState.get(node);
      if (state && state.translated === node.nodeValue) continue;
      translateTextChild(node, node.parentElement ?? null, currentLanguage);
    } else if (record.type === 'attributes' && record.target && record.target.nodeType === 1) {
      const element = record.target as Element;
      const name = record.attributeName;
      if (!name || !(ATTRIBUTE_NAMES as readonly string[]).includes(name)) continue;
      const state = attributeState.get(element)?.get(name);
      if (state && state.translated === element.getAttribute(name)) continue;
      if (isIgnoredElement(element)) continue;
      translateAttribute(element, name, currentLanguage);
    } else if (record.type === 'childList') {
      for (let i = 0; i < record.addedNodes.length; i += 1) {
        syncNode(record.addedNodes[i], currentLanguage);
      }
    }
  }
}

let observer: MutationObserver | null = null;
let observing = false;

function startObserver(): void {
  if (
    typeof document === 'undefined' ||
    !document.documentElement ||
    typeof MutationObserver === 'undefined'
  ) {
    return;
  }
  if (!observer) observer = new MutationObserver(handleMutations);
  if (observing) return;
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...ATTRIBUTE_NAMES],
  });
  observing = true;
}

function stopObserver(): void {
  if (observer && observing) observer.disconnect();
  observing = false;
}

/**
 * Changes the UI language in place (no reload): persists the choice, updates
 * <html lang>, rewrites/restores the DOM, and notifies subscribers.
 */
export function setLanguage(
  input: string | Language,
  options: { persist?: boolean } = {},
): Language {
  const lang = normalizeLanguage(input) ?? DEFAULT_LANGUAGE;
  const persist = options.persist !== false;
  const changed = !initialized || lang !== currentLanguage;
  currentLanguage = lang;
  initialized = true;

  if (persist) writeStoredLanguage(lang);

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = lang;
    stopObserver();
    if (lang === 'ja') {
      restoreNode(document.documentElement);
    } else {
      syncNode(document.documentElement, lang);
      startObserver();
    }
  }

  if (changed) notifyLanguage(lang);
  return lang;
}

export function initI18n(options: { persist?: boolean; language?: string | Language } = {}): Language {
  const explicit = options.language ? normalizeLanguage(options.language) : null;
  const lang = explicit ?? detectLanguage();
  return setLanguage(lang, { persist: options.persist !== false });
}

export function useLanguage(): Language {
  return React.useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
}

export interface LanguageSelectProps {
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  title?: string;
  testId?: string;
  disabled?: boolean;
}

/**
 * Shared language selector used by the settings modal and the work header.
 * Option labels intentionally stay in their native language and are marked so
 * the DOM translator never rewrites them.
 */
export const LanguageSelect: React.FC<LanguageSelectProps> = ({
  className = 'byobu-language-select',
  style,
  ariaLabel = '表示言語',
  title = '表示言語',
  testId = 'language-select',
  disabled = false,
}) => {
  const lang = useLanguage();
  const onChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setLanguage(normalizeLanguage(event.target.value) ?? DEFAULT_LANGUAGE);
  };
  return React.createElement(
    'select',
    {
      className,
      style: {
        minHeight: 32,
        padding: '2px 6px',
        borderRadius: 6,
        border: '1px solid var(--fuf-border)',
        background: 'var(--fuf-surface2)',
        color: 'var(--fuf-text)',
        fontSize: 12,
        cursor: disabled ? 'default' : 'pointer',
        ...style,
      },
      value: lang,
      'aria-label': ariaLabel,
      title,
      disabled,
      'data-language-select': testId,
      onChange,
    },
    LANGUAGES.map((value) =>
      React.createElement(
        'option',
        { key: value, value, lang: value, 'data-i18n-ignore': '' },
        LANGUAGE_LABELS[value],
      ),
    ),
  );
};

// Avoid unused-type complaint when consumers only import the attribute union.
export type { TranslatableAttribute };

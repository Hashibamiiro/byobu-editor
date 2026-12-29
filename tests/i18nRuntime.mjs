import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  I18N_IGNORE_SELECTOR,
  LANG_STORAGE_KEY,
  LanguageSelect,
  buildDictionary,
  detectLanguage,
  dictionary,
  getLanguage,
  initI18n,
  normalizeLanguage,
  registerTranslations,
  resolveLanguage,
  setLanguage,
  subscribeLanguage,
  t,
  translateString,
} from '../src/i18n/runtime.ts';

/* ----------------------------- minimal fake DOM --------------------------- */

function matchesSimple(el, selector) {
  let rest = selector.trim();
  const tag = /^([a-zA-Z][\w-]*)/.exec(rest);
  if (tag) {
    if (el.tagName.toLowerCase() !== tag[1].toLowerCase()) return false;
    rest = rest.slice(tag[0].length);
  }
  while (rest) {
    if (rest[0] === '.') {
      const m = /^\.([\w-]+)/.exec(rest);
      if (!m) return false;
      const classes = (el.getAttribute('class') || '').split(/\s+/);
      if (!classes.includes(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '[') {
      const m = /^\[([\w-]+)(?:="([^"]*)")?\]/.exec(rest);
      if (!m) return false;
      if (!el.hasAttribute(m[1])) return false;
      if (m[2] !== undefined && el.getAttribute(m[1]) !== m[2]) return false;
      rest = rest.slice(m[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function matchesComplex(el, selector) {
  if (selector.includes('>')) {
    const [left, right] = selector.split('>').map((s) => s.trim());
    return matchesSimple(el, right) && !!el.parentElement && matchesComplex(el.parentElement, left);
  }
  return matchesSimple(el, selector);
}

function matchesSelector(el, selectorList) {
  return selectorList.split(',').some((part) => matchesComplex(el, part.trim()));
}

class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    const index = siblings.indexOf(this);
    return siblings[index + 1] ?? null;
  }
}

class FakeText extends FakeNode {
  constructor(value) {
    super(3);
    this.nodeValue = value;
  }
}

class FakeElement extends FakeNode {
  constructor(tagName, attributes = {}) {
    super(1);
    this.tagName = tagName.toUpperCase();
    this._attributes = new Map();
    for (const [name, value] of Object.entries(attributes)) this._attributes.set(name, value);
  }
  getAttribute(name) {
    return this._attributes.has(name) ? this._attributes.get(name) : null;
  }
  setAttribute(name, value) {
    this._attributes.set(name, String(value));
  }
  hasAttribute(name) {
    return this._attributes.has(name);
  }
  appendChild(child) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  matches(selector) {
    return matchesSelector(this, selector);
  }
  closest(selector) {
    let current = this;
    while (current && current.nodeType === 1) {
      if (current.matches(selector)) return current;
      current = current.parentElement;
    }
    return null;
  }
}

class FakeMutationObserver {
  static instances = new Set();
  constructor(callback) {
    this.callback = callback;
    this.active = false;
    FakeMutationObserver.instances.add(this);
  }
  observe(target, options) {
    this.target = target;
    this.options = options;
    this.active = true;
  }
  disconnect() {
    this.active = false;
  }
  static emit(record) {
    for (const instance of [...FakeMutationObserver.instances]) {
      if (instance.active) instance.callback([record]);
    }
  }
  static reset() {
    FakeMutationObserver.instances.clear();
  }
}

function el(tag, attributes, ...children) {
  const node = new FakeElement(tag, attributes || {});
  for (const child of children) {
    node.appendChild(typeof child === 'string' ? new FakeText(child) : child);
  }
  return node;
}

function installGlobals({ root } = {}) {
  const storage = new Map();
  const localStorageStub = {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
    clear: () => storage.clear(),
    key: (index) => [...storage.keys()][index] ?? null,
    get length() {
      return storage.size;
    },
  };
  const previous = {
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    MutationObserver: Object.getOwnPropertyDescriptor(globalThis, 'MutationObserver'),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: localStorageStub,
    configurable: true,
    writable: true,
  });
  const documentStub = { documentElement: root ?? { lang: 'ja' } };
  Object.defineProperty(globalThis, 'document', {
    value: documentStub,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'MutationObserver', {
    value: FakeMutationObserver,
    configurable: true,
    writable: true,
  });
  const restore = () => {
    for (const key of ['localStorage', 'document', 'MutationObserver']) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key]);
      else delete globalThis[key];
    }
  };
  return { storage, localStorageStub, documentStub, restore };
}

/* --------------------------------- tests ---------------------------------- */

test('i18n: language tags normalize and resolve for ja/en/zh-CN/zh-TW/ko', () => {
  assert.equal(normalizeLanguage('ja'), 'ja');
  assert.equal(normalizeLanguage('ja-JP'), 'ja');
  assert.equal(normalizeLanguage('en-US'), 'en');
  assert.equal(normalizeLanguage('en_GB'), 'en');
  assert.equal(normalizeLanguage('ko-KR'), 'ko');
  assert.equal(normalizeLanguage('zh'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-CN'), 'zh-CN');
  assert.equal(normalizeLanguage('zh_CN'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-Hans'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-Hans-SG'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-SG'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-TW'), 'zh-TW');
  assert.equal(normalizeLanguage('zh_HK'), 'zh-TW');
  assert.equal(normalizeLanguage('zh-Hant'), 'zh-TW');
  assert.equal(normalizeLanguage('zh-Hant-HK'), 'zh-TW');
  assert.equal(normalizeLanguage('zh-MO'), 'zh-TW');
  // An explicit script subtag wins over the region (zh-Hans-HK is Simplified).
  assert.equal(normalizeLanguage('zh-Hans-HK'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-Hans-TW'), 'zh-CN');
  assert.equal(normalizeLanguage('zh-Hant-CN'), 'zh-TW');
  assert.equal(resolveLanguage(null, ['zh-Hans-HK']), 'zh-CN');
  assert.equal(resolveLanguage(null, ['zh-Hans-TW']), 'zh-CN');
  assert.equal(resolveLanguage(null, ['zh-Hant-CN']), 'zh-TW');
  assert.equal(normalizeLanguage('fr-FR'), null);
  assert.equal(normalizeLanguage(''), null);
  assert.equal(normalizeLanguage(null), null);

  assert.equal(resolveLanguage('ko', ['en-US']), 'ko');
  assert.equal(resolveLanguage('bogus', ['fr-FR', 'zh-HK']), 'zh-TW');
  assert.equal(resolveLanguage(null, ['ja-JP']), 'ja');
  assert.equal(resolveLanguage(undefined, []), 'ja');
});

test('i18n: dictionary tuples, exact strings, anchored templates and t()', () => {
  const dict = buildDictionary({
    'a.json': {
      default: {
        設定: ['Settings', '设置', '設定', '설정'],
        削除: ['Delete', '删除', '刪除', '삭제'],
      },
    },
    'b.json': {
      ログ: { 0: 'Log', 1: '日志', 2: '日誌', 3: '로그' },
    },
    'c.json': {
      'ログ {0}：{1}': ['Log {0}: {1}', '日志 {0}：{1}', '日誌 {0}：{1}', '로그 {0}: {1}'],
      '{0} と {0}': ['{0} and {0}', '{0} 和 {0}', '{0} 和 {0}', '{0} 와 {0}'],
      '「{0}」を削除': ['Delete “{0}”', '删除“{0}”', '刪除「{0}」', '“{0}” 삭제'],
      'bad': ['only one'],
    },
  });
  assert.equal(dict.has('設定'), true);
  assert.equal(dict.has('bad'), false);

  assert.equal(translateString('設定', 'en', dict), 'Settings');
  assert.equal(translateString('設定', 'zh-CN', dict), '设置');
  assert.equal(translateString('設定', 'zh-TW', dict), '設定');
  assert.equal(translateString('設定', 'ko', dict), '설정');
  assert.equal(translateString('設定', 'ja', dict), null);
  assert.equal(translateString('未登録', 'en', dict), null);

  assert.equal(translateString('ログ 1：テスト', 'en', dict), 'Log 1: テスト');
  assert.equal(
    translateString('ログ 1：テスト', 'zh-CN', dict),
    '日志 1：テスト',
  );
  // Anchoring: a substring match must not rewrite surrounding user text.
  assert.equal(translateString('前ログ 1：テスト後', 'en', dict), null);
  assert.equal(translateString('ログ 1：テスト（追記）', 'en', dict), 'Log 1: テスト（追記）');

  // Repeated placeholder uses a backreference and only matches identical values.
  assert.equal(translateString('A と A', 'en', dict), 'A and A');
  assert.equal(translateString('A と B', 'en', dict), null);

  // Placeholders in the translation can be reordered/reused.
  assert.equal(translateString('「題名」を削除', 'en', dict), 'Delete “題名”');
  assert.equal(translateString('「題名」を削除', 'zh-TW', dict), '刪除「題名」');

  assert.equal(t('設定', undefined, 'en', dict), 'Settings');
  assert.equal(t('ログ {0}：{1}', ['2', '章'], 'ko', dict), '로그 2: 章');
  assert.equal(t('設定', undefined, 'ja', dict), '設定');
});

test('i18n: persistence, html lang, subscription and non-reload language switch', () => {
  const { storage, documentStub, restore } = installGlobals();
  const seen = [];
  const unsubscribe = subscribeLanguage((lang) => seen.push(lang));
  try {
    storage.set(LANG_STORAGE_KEY, 'zh-TW');
    assert.equal(detectLanguage(), 'zh-TW');

    assert.equal(initI18n(), 'zh-TW');
    assert.equal(getLanguage(), 'zh-TW');
    assert.equal(documentStub.documentElement.lang, 'zh-TW');
    assert.equal(storage.get(LANG_STORAGE_KEY), 'zh-TW');
    assert.deepEqual(seen, ['zh-TW']);

    assert.equal(setLanguage('en'), 'en');
    assert.equal(storage.get(LANG_STORAGE_KEY), 'en');
    assert.equal(documentStub.documentElement.lang, 'en');

    assert.equal(setLanguage('ko'), 'ko');
    assert.equal(storage.get(LANG_STORAGE_KEY), 'ko');
    assert.equal(documentStub.documentElement.lang, 'ko');

    assert.equal(setLanguage('ja'), 'ja');
    assert.equal(storage.get(LANG_STORAGE_KEY), 'ja');
    assert.equal(documentStub.documentElement.lang, 'ja');
    assert.deepEqual(seen, ['zh-TW', 'en', 'ko', 'ja']);

    // Unknown values fall back to ja instead of corrupting state.
    assert.equal(setLanguage('xx'), 'ja');
  } finally {
    unsubscribe();
    restore();
  }
});

test('i18n: reversible DOM translation, user-content preservation and MutationObserver', () => {
  registerTranslations({
    設定: ['Settings', '设置', '設定', '설정'],
    削除: ['Delete', '删除', '刪除', '삭제'],
    'ログ {0}：{1}': ['Log {0}: {1}', '日志 {0}：{1}', '日誌 {0}：{1}', '로그 {0}: {1}'],
    '{0}行目を選択': ['Select line {0}', '选择第 {0} 行', '選擇第 {0} 行', '{0}번째 줄 선택'],
  });

  const titleText = new FakeText('設定');
  const title = el('title', {}, titleText);
  const head = el('head', {}, title);
  const settingDiv = el('div', {}, '設定');
  const settingText = settingDiv.firstChild;
  const button = el('button', { title: '設定', 'aria-label': '設定' }, '設定');
  const input = el('input', { placeholder: '設定', value: '設定' });
  const editable = el('p', { contenteditable: 'true' }, '設定');
  const workName = el('div', { class: 'work-name' }, el('span', {}, '設定'));
  const userContent = el('div', { 'data-user-content': '' }, '設定');
  const script = el('script', {}, '設定');
  const textarea = el('textarea', {}, '設定');
  const dynamic = el('div', {}, 'ログ 1：テスト');
  const anchoredFail = el('div', {}, '前ログ 1：テスト後');
  const dynamicAttr = el('div', { title: '1行目を選択' }, '再生');
  const notranslate = el('div', { class: 'notranslate' }, '設定');
  const body = el(
    'body',
    {},
    settingDiv,
    button,
    input,
    editable,
    workName,
    userContent,
    script,
    textarea,
    dynamic,
    anchoredFail,
    dynamicAttr,
    notranslate,
  );
  const root = el('html', { lang: 'ja' }, head, body);

  const { storage, restore } = installGlobals({ root });
  try {
    setLanguage('en');
    assert.equal(getLanguage(), 'en');
    assert.equal(storage.get(LANG_STORAGE_KEY), 'en');
    assert.equal(root.lang, 'en');

    assert.equal(titleText.nodeValue, 'Settings');
    assert.equal(settingText.nodeValue, 'Settings');
    assert.equal(button.firstChild.nodeValue, 'Settings');
    assert.equal(button.getAttribute('title'), 'Settings');
    assert.equal(button.getAttribute('aria-label'), 'Settings');
    assert.equal(input.getAttribute('placeholder'), 'Settings');
    assert.equal(input.getAttribute('value'), '設定'); // input values stay untouched
    assert.equal(textarea.firstChild.nodeValue, '設定');
    assert.equal(editable.firstChild.nodeValue, '設定');
    assert.equal(workName.firstChild.firstChild.nodeValue, '設定');
    assert.equal(userContent.firstChild.nodeValue, '設定');
    assert.equal(script.firstChild.nodeValue, '設定');
    assert.equal(notranslate.firstChild.nodeValue, '設定');
    assert.equal(dynamic.firstChild.nodeValue, 'Log 1: テスト');
    assert.equal(anchoredFail.firstChild.nodeValue, '前ログ 1：テスト後');
    assert.equal(dynamicAttr.getAttribute('title'), 'Select line 1');
    assert.equal(dynamicAttr.firstChild.nodeValue, '再生');

    // Observer: React re-renders a text node back to Japanese -> re-translate.
    settingText.nodeValue = '設定';
    FakeMutationObserver.emit({ type: 'characterData', target: settingText });
    assert.equal(settingText.nodeValue, 'Settings');

    // Observer: a new element/text node appended while translated.
    const added = el('div', { title: '設定' }, '削除');
    body.appendChild(added);
    FakeMutationObserver.emit({ type: 'childList', target: body, addedNodes: [added] });
    assert.equal(added.firstChild.nodeValue, 'Delete');
    assert.equal(added.getAttribute('title'), 'Settings');

    // Observer: attribute changed externally -> translate again.
    button.setAttribute('aria-label', '削除');
    FakeMutationObserver.emit({ type: 'attributes', target: button, attributeName: 'aria-label' });
    assert.equal(button.getAttribute('aria-label'), 'Delete');
    assert.equal(button.getAttribute('title'), 'Settings');

    // Switch language in place: all previously translated nodes come from their
    // saved Japanese source, while user content remains untouched.
    setLanguage('zh-CN');
    assert.equal(root.lang, 'zh-CN');
    assert.equal(settingText.nodeValue, '设置');
    assert.equal(button.getAttribute('title'), '设置');
    assert.equal(button.getAttribute('aria-label'), '删除');
    assert.equal(input.getAttribute('placeholder'), '设置');
    assert.equal(dynamic.firstChild.nodeValue, '日志 1：テスト');
    assert.equal(dynamicAttr.getAttribute('title'), '选择第 1 行');
    assert.equal(userContent.firstChild.nodeValue, '設定');
    assert.equal(workName.firstChild.firstChild.nodeValue, '設定');
    assert.equal(editable.firstChild.nodeValue, '設定');

    setLanguage('zh-TW');
    assert.equal(settingText.nodeValue, '設定');
    assert.equal(dynamicAttr.getAttribute('title'), '選擇第 1 行');

    setLanguage('ko');
    assert.equal(settingText.nodeValue, '설정');
    assert.equal(button.getAttribute('title'), '설정');
    assert.equal(dynamicAttr.getAttribute('title'), '1번째 줄 선택');
    assert.equal(dynamic.firstChild.nodeValue, '로그 1: テスト');

    setLanguage('en');
    assert.equal(settingText.nodeValue, 'Settings');

    // Returning to ja restores every original string/attribute verbatim.
    setLanguage('ja');
    assert.equal(root.lang, 'ja');
    assert.equal(titleText.nodeValue, '設定');
    assert.equal(settingText.nodeValue, '設定');
    assert.equal(button.firstChild.nodeValue, '設定');
    assert.equal(button.getAttribute('title'), '設定');
    // aria-label was externally changed to 削除 while translated; that new
    // source is the one restored.
    assert.equal(button.getAttribute('aria-label'), '削除');
    assert.equal(input.getAttribute('placeholder'), '設定');
    assert.equal(dynamic.firstChild.nodeValue, 'ログ 1：テスト');
    assert.equal(dynamicAttr.getAttribute('title'), '1行目を選択');
    assert.equal(added.firstChild.nodeValue, '削除');

    // With ja active the observer is detached: new Japanese UI text is not
    // translated until the user picks a non-ja language again.
    const afterJa = el('div', {}, '設定');
    body.appendChild(afterJa);
    FakeMutationObserver.emit({ type: 'childList', target: body, addedNodes: [afterJa] });
    assert.equal(afterJa.firstChild.nodeValue, '設定');
  } finally {
    setLanguage('ja', { persist: false });
    restore();
  }
});

/* ------------------------- real dictionary regression -------------------- */

const DICT_DIR = fileURLToPath(new URL('../src/i18n/dict/', import.meta.url));

function loadRealDictionary() {
  const modules = {};
  for (const name of fs.readdirSync(DICT_DIR).filter((file) => file.endsWith('.json')).sort()) {
    modules[name] = JSON.parse(fs.readFileSync(path.join(DICT_DIR, name), 'utf8'));
  }
  return { modules, dict: buildDictionary(modules) };
}

test('i18n: dictionaries have no duplicate keys across files and keep intended winners', () => {
  const { modules, dict } = loadRealDictionary();
  const owner = new Map();
  const duplicates = [];
  for (const [name, data] of Object.entries(modules)) {
    for (const key of Object.keys(data)) {
      if (owner.has(key)) duplicates.push([key, owner.get(key), name]);
      owner.set(key, name);
    }
  }
  assert.deepEqual(duplicates, []);
  assert.ok(dict.size > 3000);

  // nz.json used to silently overwrite the main dictionaries for these keys.
  assert.equal(translateString('人物管理', 'en', dict), 'Character manager');
  assert.equal(translateString('文字', 'en', dict), ' chars');
  // Deliberate direction/shelf overrides still win.
  assert.equal(translateString('同梱音声', 'en', dict), 'Embedded audio');
  assert.equal(translateString('アイテム', 'en', dict), 'Items');
});

test('i18n: layout presets translate in every language', () => {
  const { dict } = loadRealDictionary();
  const presets = {
    屏風: 'Byobu',
    読書: 'Reading',
    画集: 'Gallery',
    朗読: 'Read aloud',
  };
  for (const [key, english] of Object.entries(presets)) {
    assert.equal(translateString(key, 'en', dict), english);
    for (const lang of ['zh-CN', 'zh-TW', 'ko']) {
      const translated = translateString(key, lang, dict);
      assert.ok(translated, `${key} (${lang})`);
    }
  }
});

test('i18n: real dictionary no longer overmatches user text', () => {
  const { dict } = loadRealDictionary();
  const untouched = [
    '扉を開ける',
    'その人',
    '台詞は翻訳しない',
    '使用中のため…',
    'メモ：これはメモです',
    '彼は剣を鞘に収めた',
    '第1話・始まり',
    '空を見上げた。',
    '森を歩く夜.png',
    '使用中 1件（台本 1行）・削除した行 0件',
  ];
  for (const text of untouched) {
    assert.equal(translateString(text, 'en', dict), null, text);
  }

  // Fixed UI text with dynamic values still translates, preserving inserted names.
  assert.equal(translateString('舞台 枠1', 'en', dict), 'Stage slot 1');
  assert.equal(translateString('／ 表情 0 種', 'en', dict), ' / 0 expressions');
  assert.equal(translateString('本文（保存）', 'en', dict), 'Text (保存)');
});

test('i18n: template captures are bounded and need enough fixed text', () => {
  const dict = buildDictionary({
    't.json': {
      '{0}を{1}': ['{1}: {0}', '{1}：{0}', '{1}：{0}', '{1}: {0}'],
      '{0}人': ['{0} characters', '{0} 人', '{0} 人', '{0}명'],
      '使用{0}': ['Use {0}', '使用{0}', '使用{0}', '사용 {0}'],
      'メモ：{0}': ['Note: {0}', '备注：{0}', '備註：{0}', '메모: {0}'],
      '{0}件': ['{0} items', '{0} 件', '{0} 件', '{0}건'],
      '本文（{0}）': ['Text ({0})', '正文（{0}）', '正文（{0}）', '본문 ({0})'],
      '{0}行目を選択': ['Select line {0}', '选择第 {0} 行', '選擇第 {0} 行', '{0}번째 줄 선택'],
      'ログ {0}：{1}': ['Log {0}: {1}', '日志 {0}：{1}', '日誌 {0}：{1}', '로그 {0}: {1}'],
      '{0} と {0}': ['{0} and {0}', '{0} 和 {0}', '{0} 和 {0}', '{0} 와 {0}'],
    },
  });
  assert.equal(translateString('扉を開ける', 'en', dict), null);
  assert.equal(translateString('その人', 'en', dict), null);
  assert.equal(translateString('台詞は翻訳しない', 'en', dict), null);
  assert.equal(translateString('使用中のため…', 'en', dict), null);
  assert.equal(translateString('メモ：これはメモです', 'en', dict), null);
  assert.equal(translateString('使用中 1件（台本 1行）・削除した行 0件', 'en', dict), null);

  assert.equal(translateString('本文（保存）', 'en', dict), 'Text (保存)');
  assert.equal(translateString('3人', 'en', dict), '3 characters');
  assert.equal(translateString('12行目を選択', 'en', dict), 'Select line 12');
  assert.equal(translateString('abc行目を選択', 'en', dict), null);
  assert.equal(translateString('A と A', 'en', dict), 'A and A');
  assert.equal(translateString(`ログ 1：${'あ'.repeat(50)}`, 'en', dict), null);
});

test('i18n: static roster labels and alt text translate while author names stay', () => {
  registerTranslations({
    '舞台 枠{0}': ['Stage slot {0}', '舞台 槽位{0}', '舞台 欄位{0}', '무대 슬롯{0}'],
    '／ 表情 {0} 種': [' / {0} expressions', '／ 表情 {0} 种', '／ 表情 {0} 種', ' / 표정 {0}종'],
    '右ペイン下部のバーから表情・衣装・作品軸をプレビューできます。プロフィールは「世界編集」から追記できます。': [
      'Preview expressions, outfits and work axes from the bar at the bottom of the right pane. Add a profile in World Editor.',
      '可以从右侧面板底部的栏预览表情、服装和作品轴。可在“世界编辑”中添加简介。',
      '可從右側面板底部的列預覽表情、服裝與作品軸。可在「世界編輯」中新增簡介。',
      '오른쪽 창 아래 막대에서 표정·의상·작품 축을 미리 볼 수 있습니다. 프로필은 "세계 편집"에서 추가할 수 있습니다.',
    ],
    背景プレビュー: ['Background preview', '背景预览', '背景預覽', '배경 미리보기'],
  });

  assert.ok(I18N_IGNORE_SELECTOR.includes('.byobu-roster-chip-name'));
  assert.equal(I18N_IGNORE_SELECTOR.includes('.byobu-roster-chip-role'), false);
  assert.equal(I18N_IGNORE_SELECTOR.includes('.byobu-roster-detail-sub'), false);

  const role = el('span', { class: 'byobu-roster-chip-role' }, '舞台 枠1');
  const name = el('span', { class: 'byobu-roster-chip-name' }, '保存');
  const sub = el('div', { class: 'byobu-roster-detail-sub' }, '／ 表情 0 種');
  const help = el('p', { class: 'byobu-roster-detail-sub' }, '右ペイン下部のバーから表情・衣装・作品軸をプレビューできます。プロフィールは「世界編集」から追記できます。');
  const preview = el('img', { alt: '背景プレビュー' });
  const userImage = el('img', { alt: '森を歩く夜.png' });
  const body = el('body', {}, role, name, sub, help, preview, userImage);
  const root = el('html', { lang: 'ja' }, el('head'), body);
  const { restore } = installGlobals({ root });
  try {
    setLanguage('en');
    assert.equal(role.firstChild.nodeValue, 'Stage slot 1');
    assert.equal(name.firstChild.nodeValue, '保存');
    assert.equal(sub.firstChild.nodeValue, ' / 0 expressions');
    assert.ok(help.firstChild.nodeValue.startsWith('Preview expressions'));
    assert.equal(preview.getAttribute('alt'), 'Background preview');
    assert.equal(userImage.getAttribute('alt'), '森を歩く夜.png');

    setLanguage('ko');
    assert.equal(role.firstChild.nodeValue, '무대 슬롯1');
    assert.equal(sub.firstChild.nodeValue, ' / 표정 0종');
    assert.equal(preview.getAttribute('alt'), '배경 미리보기');
    assert.equal(userImage.getAttribute('alt'), '森を歩く夜.png');

    setLanguage('ja');
    assert.equal(role.firstChild.nodeValue, '舞台 枠1');
    assert.equal(sub.firstChild.nodeValue, '／ 表情 0 種');
    assert.equal(preview.getAttribute('alt'), '背景プレビュー');
  } finally {
    setLanguage('ja', { persist: false });
    restore();
  }
});

test('i18n: selector component and wiring are present', () => {
  assert.equal(typeof LanguageSelect, 'function');
  assert.equal(typeof dictionary, 'object');
  assert.ok(dictionary instanceof Map);
});

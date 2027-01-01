/**
 * Pure multilingual prompt builders for the External Assistant lane
 * (Muse / Web ChatGPT / Web Gemini copy + drag-and-drop workflow).
 *
 * Everything in this module is side-effect free: no DOM, storage, network,
 * clipboard, or external service calls. Author-provided text and model tags
 * are always carried through verbatim; only the surrounding instructions are
 * localized.
 *
 * The prompt wording mirrors the existing `buildImagePrompt` /
 * `buildExpressionPrompt` behavior (standing clauses, style ordering, three
 * part prefix/suffix joining, expression preset labels/hints, fallback
 * character name, sanitizeSlug naming) and extends it with external-assistant
 * specific guidance for backgrounds, cropping/padding, source dimensions,
 * alpha preservation, reference attachment, and output file names.
 */

export type ExternalArtLanguage = 'ja' | 'en' | 'zh-CN' | 'zh-TW' | 'ko';

export const EXTERNAL_ART_LANGUAGES: readonly ExternalArtLanguage[] = [
  'ja',
  'en',
  'zh-CN',
  'zh-TW',
  'ko',
];

export type ExternalArtPurpose = 'standing' | 'expression' | 'background' | 'cg' | 'board';

/** Single-image background targets offered by the external assistant lane. */
export type ExternalArtBackground = 'original' | 'white' | 'transparent' | 'cutout';

/** What the source reference image's background actually is. */
export type ExternalArtSourceBackground =
  | 'alpha'
  | 'transparent'
  | 'white'
  | 'opaque'
  | 'solid'
  | 'original'
  | 'unknown';

/** How expression variants should treat the background. */
export type ExternalArtBackgroundTarget = 'inherit' | 'transparent' | 'white';

export type ExternalArtKeepPart = 'head' | 'hair' | 'accessories' | 'sides' | 'arms';

export type ExternalArtPadding = 'none' | 'small' | 'medium' | 'large' | number;

export type ExternalArtFormat = 'png' | 'webp' | 'jpg' | 'jpeg' | 'avif';

export type ExternalArtDimensions = { width: number; height: number };

/** UI copy for the external-assistant lane and the new single/variant options. */
export type ExternalArtUiText = {
  laneTitle: string;
  laneHelp: string;
  copySinglePrompt: string;
  copyVariantPrompts: string;
  downloadReference: string;
  importSingleImage: string;
  importVariantImages: string;
  backgroundLabel: string;
  backgroundOriginal: string;
  backgroundWhite: string;
  backgroundTransparent: string;
  backgroundOriginalHelp: string;
  backgroundWhiteHelp: string;
  backgroundTransparentHelp: string;
  noCropLabel: string;
  keepPartsLabel: string;
  keepHead: string;
  keepHair: string;
  keepAccessories: string;
  keepSides: string;
  keepArms: string;
  paddingLabel: string;
  paddingNone: string;
  paddingSmall: string;
  paddingMedium: string;
  paddingLarge: string;
  preserveAlphaLabel: string;
  preserveAlphaHelp: string;
  distinguishWhiteAlphaNote: string;
  noCheckerboardNote: string;
  sourceDimensionsLabel: string;
  sourceDimensionsDynamicNote: string;
  attachReferenceLabel: string;
  attachReferenceHelp: string;
  outputNameLabel: string;
  outputNameHelp: string;
  authorTextLabel: string;
  modelTagsLabel: string;
  expressionLabels: Record<string, string>;
};

const EXPRESSION_KEYS = [
  'happy',
  'smile',
  'angry',
  'sad',
  'surprised',
  'blush',
  'serious',
  'troubled',
] as const;

export type ExternalExpressionKey = (typeof EXPRESSION_KEYS)[number];

export const EXTERNAL_ART_UI: Record<ExternalArtLanguage, ExternalArtUiText> = {
  ja: {
    laneTitle: '外部生成アシスタント（Muse / Web版 ChatGPT・Gemini 向け）',
    laneHelp:
      'プロンプトをコピーして Muse 等の Web 画面で生成し、保存した画像を下から読み込むとそのまま背景透過＆作品登録できます。',
    copySinglePrompt: '📋 プロンプトをコピー',
    copyVariantPrompts: '📋 選択した表情プロンプトを一括コピー',
    downloadReference: '📥 参照画像を保存',
    importSingleImage: '📂 生成した画像を取り込む',
    importVariantImages: '📂 外部生成画像を一括取り込み',
    backgroundLabel: '背景',
    backgroundOriginal: '元の背景のまま',
    backgroundWhite: '単色の白背景（不透明）',
    backgroundTransparent: '透過（PNG アルファ）',
    backgroundOriginalHelp: '指定なし。作者テキストの背景指示を優先します。',
    backgroundWhiteHelp: '不透明な純白 #FFFFFF。透過や市松模様にはしません。',
    backgroundTransparentHelp: '実際のアルファチャンネル。白背景や市松模様にはしません。',
    noCropLabel: '構図を切らない（頭・髪・アクセサリー・左右・腕）',
    keepPartsLabel: '切らずに残す要素',
    keepHead: '頭・頭頂',
    keepHair: '髪',
    keepAccessories: '髪飾り・アクセサリー',
    keepSides: '左右の体の端',
    keepArms: '両腕',
    paddingLabel: '余白（パディング）',
    paddingNone: 'なし',
    paddingSmall: '小さめ（4%）',
    paddingMedium: '標準（8%）',
    paddingLarge: '広め（12%）',
    preserveAlphaLabel: '透過（アルファ）を保持する',
    preserveAlphaHelp: '元画像が透過ならアルファを維持し、白背景なら不透明な白のままにします。',
    distinguishWhiteAlphaNote: '白背景と透過（アルファ）は別物として扱います。',
    noCheckerboardNote: '市松模様（チェッカー柄）は描きません。',
    sourceDimensionsLabel: '参照画像の寸法をそのまま維持',
    sourceDimensionsDynamicNote: '出力サイズは参照画像の縦横ピクセルに合わせ、切り抜きや拡縮をしません。',
    attachReferenceLabel: '参照画像を添付',
    attachReferenceHelp: '生成前に元画像をチャットへ参照画像として添付します。',
    outputNameLabel: '出力ファイル名',
    outputNameHelp: '人物ID_standing_表情キー.拡張子 の形式で保存します。',
    authorTextLabel: '作者テキスト（原文保持）',
    modelTagsLabel: 'モデルタグ（原文保持）',
    expressionLabels: {
      happy: '笑顔',
      smile: '微笑み',
      angry: '怒り',
      sad: '悲しみ',
      surprised: '驚き',
      blush: '照れ',
      serious: '真剣',
      troubled: '困り顔',
    },
  },
  en: {
    laneTitle: 'External image assistant (Muse / Web ChatGPT / Gemini)',
    laneHelp:
      'Copy the prompt, generate in Muse or another web assistant, then import the saved image below to remove the background and register it as an asset.',
    copySinglePrompt: '📋 Copy prompt',
    copyVariantPrompts: '📋 Copy selected expression prompts',
    downloadReference: '📥 Save reference image',
    importSingleImage: '📂 Import generated image',
    importVariantImages: '📂 Import generated variant images',
    backgroundLabel: 'Background',
    backgroundOriginal: 'Keep original background',
    backgroundWhite: 'Plain white background (opaque)',
    backgroundTransparent: 'Transparent (PNG alpha)',
    backgroundOriginalHelp: 'No forced background; follow the author text.',
    backgroundWhiteHelp: 'Opaque pure white #FFFFFF, never transparency or a checkerboard.',
    backgroundTransparentHelp: 'Real alpha channel; never white fill or a checkerboard.',
    noCropLabel: 'Do not crop (head, hair, accessories, sides, arms)',
    keepPartsLabel: 'Keep these inside the frame',
    keepHead: 'Head / top of head',
    keepHair: 'Hair',
    keepAccessories: 'Hair ornaments / accessories',
    keepSides: 'Left and right sides of the body',
    keepArms: 'Both arms',
    paddingLabel: 'Padding / margin',
    paddingNone: 'None',
    paddingSmall: 'Small (4%)',
    paddingMedium: 'Medium (8%)',
    paddingLarge: 'Large (12%)',
    preserveAlphaLabel: 'Preserve transparency (alpha)',
    preserveAlphaHelp: 'Keep alpha for transparent sources and keep white sources opaque white.',
    distinguishWhiteAlphaNote: 'White background and alpha transparency are different things.',
    noCheckerboardNote: 'Never draw a checkerboard / checker pattern.',
    sourceDimensionsLabel: 'Match source dimensions dynamically',
    sourceDimensionsDynamicNote:
      'Use the source image pixel width and height; do not crop, resize, or change aspect ratio.',
    attachReferenceLabel: 'Attach source reference',
    attachReferenceHelp: 'Attach the source image to the chat as a reference before generating.',
    outputNameLabel: 'Output file name',
    outputNameHelp: 'Saved as actor_standing_expression.ext.',
    authorTextLabel: 'Author text (verbatim)',
    modelTagsLabel: 'Model tags (verbatim)',
    expressionLabels: {
      happy: 'Happy',
      smile: 'Smile',
      angry: 'Angry',
      sad: 'Sad',
      surprised: 'Surprised',
      blush: 'Blush',
      serious: 'Serious',
      troubled: 'Troubled',
    },
  },
  'zh-CN': {
    laneTitle: '外部生成助手（Muse / 网页版 ChatGPT、Gemini）',
    laneHelp:
      '复制提示词到 Muse 等网页生成，再把保存的图片从下方导入，即可透明背景并登记为作品素材。',
    copySinglePrompt: '📋 复制提示词',
    copyVariantPrompts: '📋 批量复制所选表情提示词',
    downloadReference: '📥 保存参考图片',
    importSingleImage: '📂 导入生成的图片',
    importVariantImages: '📂 批量导入外部生成图片',
    backgroundLabel: '背景',
    backgroundOriginal: '保持原背景',
    backgroundWhite: '纯白单色背景（不透明）',
    backgroundTransparent: '透明（PNG 阿尔法）',
    backgroundOriginalHelp: '不强制背景，优先遵循作者文本。',
    backgroundWhiteHelp: '不透明纯白 #FFFFFF，不做透明也不画棋盘格。',
    backgroundTransparentHelp: '真实阿尔法通道，不填白也不画棋盘格。',
    noCropLabel: '不裁切（头、头发、配饰、两侧、双臂）',
    keepPartsLabel: '保留在画面内的部分',
    keepHead: '头部与头顶',
    keepHair: '头发',
    keepAccessories: '发饰与配饰',
    keepSides: '身体左右两侧',
    keepArms: '双臂',
    paddingLabel: '留白（内边距）',
    paddingNone: '无',
    paddingSmall: '较小（4%）',
    paddingMedium: '标准（8%）',
    paddingLarge: '较大（12%）',
    preserveAlphaLabel: '保留透明（阿尔法）',
    preserveAlphaHelp: '原图为透明则保留阿尔法，原图为白底则保持不透明白底。',
    distinguishWhiteAlphaNote: '白色背景与阿尔法透明是两回事。',
    noCheckerboardNote: '不要绘制棋盘格（方格透明纹）。',
    sourceDimensionsLabel: '动态匹配参考图尺寸',
    sourceDimensionsDynamicNote: '按参考图的像素宽高输出，不裁切、不缩放、不变更宽高比。',
    attachReferenceLabel: '附加参考图片',
    attachReferenceHelp: '生成前先把原图作为参考图片附加到对话。',
    outputNameLabel: '输出文件名',
    outputNameHelp: '按 人物ID_standing_表情键.扩展名 保存。',
    authorTextLabel: '作者文本（保持原文）',
    modelTagsLabel: '模型标签（保持原文）',
    expressionLabels: {
      happy: '笑容',
      smile: '微笑',
      angry: '生气',
      sad: '悲伤',
      surprised: '惊讶',
      blush: '害羞',
      serious: '认真',
      troubled: '困扰',
    },
  },
  'zh-TW': {
    laneTitle: '外部生成助手（Muse / 網頁版 ChatGPT、Gemini）',
    laneHelp:
      '複製提示詞到 Muse 等網頁生成，再把儲存的圖片從下方匯入，即可透明背景並登記為作品素材。',
    copySinglePrompt: '📋 複製提示詞',
    copyVariantPrompts: '📋 批次複製所選表情提示詞',
    downloadReference: '📥 儲存參考圖片',
    importSingleImage: '📂 匯入生成的圖片',
    importVariantImages: '📂 批次匯入外部生成圖片',
    backgroundLabel: '背景',
    backgroundOriginal: '保持原背景',
    backgroundWhite: '純白單色背景（不透明）',
    backgroundTransparent: '透明（PNG Alpha）',
    backgroundOriginalHelp: '不強制背景，優先遵循作者文字。',
    backgroundWhiteHelp: '不透明純白 #FFFFFF，不做透明也不畫棋盤格。',
    backgroundTransparentHelp: '真實 Alpha 通道，不填白也不畫棋盤格。',
    noCropLabel: '不裁切（頭、頭髮、飾品、兩側、雙臂）',
    keepPartsLabel: '保留在畫面內的部分',
    keepHead: '頭部與頭頂',
    keepHair: '頭髮',
    keepAccessories: '髮飾與配件',
    keepSides: '身體左右兩側',
    keepArms: '雙臂',
    paddingLabel: '留白（內距）',
    paddingNone: '無',
    paddingSmall: '較小（4%）',
    paddingMedium: '標準（8%）',
    paddingLarge: '較大（12%）',
    preserveAlphaLabel: '保留透明（Alpha）',
    preserveAlphaHelp: '原圖透明則保留 Alpha，原圖白底則維持不透明白底。',
    distinguishWhiteAlphaNote: '白色背景與 Alpha 透明是兩回事。',
    noCheckerboardNote: '不要繪製棋盤格（方格透明紋）。',
    sourceDimensionsLabel: '動態符合參考圖尺寸',
    sourceDimensionsDynamicNote: '依參考圖的像素寬高輸出，不裁切、不縮放、不變更比例。',
    attachReferenceLabel: '附加參考圖片',
    attachReferenceHelp: '生成前先把原圖作為參考圖片附加到對話。',
    outputNameLabel: '輸出檔名',
    outputNameHelp: '依 人物ID_standing_表情鍵.副檔名 儲存。',
    authorTextLabel: '作者文字（保持原文）',
    modelTagsLabel: '模型標籤（保持原文）',
    expressionLabels: {
      happy: '笑容',
      smile: '微笑',
      angry: '生氣',
      sad: '悲傷',
      surprised: '驚訝',
      blush: '害羞',
      serious: '認真',
      troubled: '困擾',
    },
  },
  ko: {
    laneTitle: '외부 생성 어시스턴트 (Muse / 웹 ChatGPT·Gemini)',
    laneHelp:
      '프롬프트를 복사해 Muse 등 웹 화면에서 생성한 뒤, 저장한 이미지를 아래에서 불러오면 배경 투명 처리와 작품 등록이 바로 됩니다.',
    copySinglePrompt: '📋 프롬프트 복사',
    copyVariantPrompts: '📋 선택한 표정 프롬프트 일괄 복사',
    downloadReference: '📥 참조 이미지 저장',
    importSingleImage: '📂 생성한 이미지 가져오기',
    importVariantImages: '📂 외부 생성 이미지 일괄 가져오기',
    backgroundLabel: '배경',
    backgroundOriginal: '원래 배경 유지',
    backgroundWhite: '단색 흰 배경(불투명)',
    backgroundTransparent: '투명(PNG 알파)',
    backgroundOriginalHelp: '배경을 강제하지 않고 작성자 텍스트를 따릅니다.',
    backgroundWhiteHelp: '불투명 순백 #FFFFFF, 투명 처리나 체커보드 없음.',
    backgroundTransparentHelp: '실제 알파 채널, 흰색 채우기나 체커보드 없음.',
    noCropLabel: '자르지 않기(머리, 머리카락, 액세서리, 양옆, 양팔)',
    keepPartsLabel: '화면 안에 남길 요소',
    keepHead: '머리와 정수리',
    keepHair: '머리카락',
    keepAccessories: '머리 장식과 액세서리',
    keepSides: '몸의 좌우 측면',
    keepArms: '양팔',
    paddingLabel: '여백(패딩)',
    paddingNone: '없음',
    paddingSmall: '작게(4%)',
    paddingMedium: '표준(8%)',
    paddingLarge: '넓게(12%)',
    preserveAlphaLabel: '투명(알파) 유지',
    preserveAlphaHelp: '원본이 투명하면 알파를 유지하고, 흰 배경이면 불투명 흰색을 유지합니다.',
    distinguishWhiteAlphaNote: '흰 배경과 알파 투명은 서로 다른 것입니다.',
    noCheckerboardNote: '체커보드(바둑판 투명 무늬)를 그리지 않습니다.',
    sourceDimensionsLabel: '참조 이미지 크기 동적 유지',
    sourceDimensionsDynamicNote: '참조 이미지의 픽셀 가로·세로 크기에 맞추며 자르기·확대 축소·비율 변경을 하지 않습니다.',
    attachReferenceLabel: '참조 이미지 첨부',
    attachReferenceHelp: '생성 전에 원본 이미지를 채팅에 참조 이미지로 첨부합니다.',
    outputNameLabel: '출력 파일 이름',
    outputNameHelp: '캐릭터ID_standing_표정키.확장자 형식으로 저장합니다.',
    authorTextLabel: '작성자 텍스트(원문 유지)',
    modelTagsLabel: '모델 태그(원문 유지)',
    expressionLabels: {
      happy: '웃는 얼굴',
      smile: '미소',
      angry: '화남',
      sad: '슬픔',
      surprised: '놀람',
      blush: '부끄러움',
      serious: '진지함',
      troubled: '곤란한 표정',
    },
  },
};

export function normalizeExternalArtLanguage(input: unknown): ExternalArtLanguage {
  if (typeof input !== 'string') return 'ja';
  const tag = input.trim().replace(/_/g, '-').toLowerCase();
  if (!tag) return 'ja';
  const [base, ...subtags] = tag.split('-');
  if (base === 'ja') return 'ja';
  if (base === 'en') return 'en';
  if (base === 'ko') return 'ko';
  if (base === 'zh') {
    if (subtags.includes('hans')) return 'zh-CN';
    if (subtags.includes('hant')) return 'zh-TW';
    if (subtags.includes('tw') || subtags.includes('hk') || subtags.includes('mo')) return 'zh-TW';
    return 'zh-CN';
  }
  return 'ja';
}

export function getExternalArtUi(lang?: ExternalArtLanguage | string | null): ExternalArtUiText {
  return EXTERNAL_ART_UI[normalizeExternalArtLanguage(lang)];
}

function pick(
  lang: ExternalArtLanguage,
  ja: string,
  en: string,
  zhCN: string,
  zhTW: string,
  ko: string,
): string {
  switch (lang) {
    case 'en':
      return en;
    case 'zh-CN':
      return zhCN;
    case 'zh-TW':
      return zhTW;
    case 'ko':
      return ko;
    default:
      return ja;
  }
}

/** Same slug behavior as ImageGenModal.sanitizeSlug. */
export function sanitizeExternalArtSlug(raw: string): string {
  return (
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'asset'
  );
}

export const sanitizeSlug = sanitizeExternalArtSlug;

export function normalizeExternalArtFormat(format?: ExternalArtFormat | string): 'png' | 'webp' | 'jpg' | 'avif' {
  const m = (format ?? '').toLowerCase().trim();
  if (m === 'webp') return 'webp';
  if (m === 'jpg' || m === 'jpeg') return 'jpg';
  if (m === 'avif') return 'avif';
  return 'png';
}

function alphaCapableFormat(format: ExternalArtFormat | string | undefined): 'png' | 'webp' | 'jpg' | 'avif' {
  const f = normalizeExternalArtFormat(format);
  // JPEG has no alpha channel; when alpha is required fall back to lossless PNG.
  return f === 'jpg' ? 'png' : f;
}

function parsePositiveInt(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  if (r < 1 || r > 16384) return null;
  return r;
}

/** Existing parsePixelDimensions compatible parser, without the 2048 clamp for explicit pixels. */
export function parseExternalArtDimensions(size?: string): ExternalArtDimensions | null {
  const s = (size ?? '').trim();
  if (!s) return null;
  const wh = /^(\d{1,5})\s*[xX×]\s*(\d{1,5})$/.exec(s);
  if (wh) {
    const width = parsePositiveInt(wh[1]);
    const height = parsePositiveInt(wh[2]);
    if (width && height) return { width, height };
  }
  if (s === '16:9') return { width: 1280, height: 720 };
  if (s === '4:3') return { width: 1024, height: 768 };
  if (s === '1:1') return { width: 1024, height: 1024 };
  if (s === '9:16') return { width: 720, height: 1280 };
  if (s === '3:4') return { width: 832, height: 1216 };
  return null;
}

export type ExternalArtDimensionInput = {
  sourceWidth?: number;
  sourceHeight?: number;
  sourceSize?: string;
  sourceDimensions?: { width?: number; height?: number } | string;
};

/**
 * Resolve the variant source dimensions dynamically from explicit width/height,
 * `sourceDimensions`, or a size string (`832x1216`, `3:4`, ...). Never falls
 * back to a hard-coded default: returns null when unknown.
 */
export function resolveExternalSourceDimensions(
  input: ExternalArtDimensionInput,
): ExternalArtDimensions | null {
  const directW = parsePositiveInt(input.sourceWidth);
  const directH = parsePositiveInt(input.sourceHeight);
  if (directW && directH) return { width: directW, height: directH };

  const dim = input.sourceDimensions;
  if (dim && typeof dim === 'object') {
    const w = parsePositiveInt(dim.width);
    const h = parsePositiveInt(dim.height);
    if (w && h) return { width: w, height: h };
  } else if (typeof dim === 'string') {
    const parsed = parseExternalArtDimensions(dim);
    if (parsed) return parsed;
  }

  if (typeof input.sourceSize === 'string') {
    const parsed = parseExternalArtDimensions(input.sourceSize);
    if (parsed) return parsed;
  }
  return null;
}

export type ExternalArtOutputNameOptions = {
  actorId?: string;
  expressionKey?: string;
  fileName?: string;
  format?: ExternalArtFormat;
  /** When true (and alpha-capable output is required), JPEG is upgraded to PNG. */
  preserveAlpha?: boolean;
  targetBackground?: ExternalArtBackgroundTarget;
};

/**
 * Matches the modal's naming:
 * - actor target: `${sanitizeSlug(actorId)}_standing_${sanitizeSlug(expressionKey||'normal')}.${ext}`
 * - asset target: `${sanitizeSlug(fileName || 'generated')}.${ext}`
 */
export function buildExternalArtOutputName(options: ExternalArtOutputNameOptions): string {
  const wantsAlpha =
    options.targetBackground === 'transparent' || options.preserveAlpha === true;
  const ext = wantsAlpha
    ? alphaCapableFormat(options.format)
    : normalizeExternalArtFormat(options.format);
  if (options.actorId || options.expressionKey) {
    const actor = sanitizeExternalArtSlug(options.actorId || 'actor');
    const expr = sanitizeExternalArtSlug(options.expressionKey || 'normal');
    return `${actor}_standing_${expr}.${ext}`;
  }
  return `${sanitizeExternalArtSlug(options.fileName || 'generated')}.${ext}`;
}

export type ExternalArtAuthorOptions = {
  /** Existing UI `prompt` field: when non-empty it replaces the generated base prompt. */
  prompt?: string;
  subject?: string;
  stylePrompt?: string;
  promptPrefix?: string;
  promptSuffix?: string;
  negativePrompt?: string;
  /** Author/model quality tags, preserved verbatim. */
  modelTags?: string | ReadonlyArray<string>;
  /** Optional model label, preserved verbatim. */
  model?: string;
  authorText?: string;
  extraNotes?: string;
};

function cleanPromptPart(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^[,\s]+/, '')
    .replace(/[,\s]+$/, '');
}

/** Same join semantics as scenePrompt.joinThreePartPrompt. */
export function joinExternalArtPromptParts(
  prefix: string | undefined | null,
  middle: string | undefined | null,
  suffix: string | undefined | null,
): string {
  return [cleanPromptPart(prefix), cleanPromptPart(middle), cleanPromptPart(suffix)]
    .filter(Boolean)
    .join(', ');
}

function purposeClause(lang: ExternalArtLanguage, purpose: ExternalArtPurpose): string {
  switch (purpose) {
    case 'standing':
      return pick(
        lang,
        '1人のキャラクターの立ち絵、上半身から太ももまで、正面を向き、ビジュアルノベルのスプライト',
        'single character standing portrait, upper body to thighs, facing viewer, visual novel sprite',
        '单个角色站姿立绘，上半身到大腿，面向观众，视觉小说立绘',
        '單一角色站姿立繪，上半身到大腿，面向觀眾，視覺小說立繪',
        '한 명의 캐릭터 스탠딩 일러스트, 상반신부터 허벅지까지, 정면, 비주얼 노벨 스프라이트',
      );
    case 'background':
      return pick(
        lang,
        'ビジュアルノベルの背景美術、雰囲気のある照明、人物なし、広い風景構図',
        'visual novel background art, atmospheric lighting, no characters, wide scenic composition',
        '视觉小说背景美术，有氛围的光照，无人物，宽广的风景构图',
        '視覺小說背景美術，具氛圍的光照，無人物，寬廣的風景構圖',
        '비주얼 노벨 배경 미술, 분위기 있는 조명, 인물 없음, 넓은 풍경 구도',
      );
    case 'cg':
      return pick(
        lang,
        'ビジュアルノベルのイベントCGイラスト、映画的な照明、表現力のある構図',
        'visual novel event CG illustration, cinematic lighting, expressive composition',
        '视觉小说事件CG插画，电影感光照，富有表现力的构图',
        '視覺小說事件CG插畫，電影感光照，富表現力的構圖',
        '비주얼 노벨 이벤트 CG 일러스트, 영화 같은 조명, 표현력 있는 구도',
      );
    case 'board':
      return pick(
        lang,
        '清潔感のあるイラスト調のマップまたはゲームUIカードアート、読みやすい詳細',
        'clean illustrated map or game UI card art, clear readable details',
        '干净的插画风地图或游戏UI卡牌美术，细节清晰易读',
        '乾淨的插畫風地圖或遊戲UI卡牌美術，細節清晰易讀',
        '깔끔한 일러스트풍 맵 또는 게임 UI 카드 아트, 읽기 쉬운 디테일',
      );
    default:
      return '';
  }
}

function legacyWhiteBackgroundClause(lang: ExternalArtLanguage): string {
  return pick(
    lang,
    '単色で均一な不透明の白背景、風景なし、背景に影を落とさない',
    'plain solid uniform white background, no scenery, no shadows on background',
    '单色均匀的不透明白背景，无风景，背景上不投射阴影',
    '單色均勻的不透明白背景，無風景，背景不投射陰影',
    '단색으로 균일한 불투명 흰 배경, 풍경 없음, 배경에 그림자 없음',
  );
}

function resolveSingleBackground(options: ExternalSingleImagePromptOptions): ExternalArtBackground {
  if (
    options.background === 'cutout' ||
    options.background === 'original' ||
    options.background === 'white' ||
    options.background === 'transparent'
  ) {
    return options.background;
  }
  const purpose = options.purpose ?? 'standing';
  if (purpose === 'standing' && options.transparentBgHint) return 'white';
  return 'original';
}

function resolveSinglePurpose(options: ExternalSingleImagePromptOptions): ExternalArtPurpose {
  const p = options.purpose ?? 'standing';
  return p === 'expression' || p === 'background' || p === 'cg' || p === 'board' || p === 'standing'
    ? p
    : 'standing';
}

function keepPartsList(
  lang: ExternalArtLanguage,
  parts: ReadonlyArray<ExternalArtKeepPart> | undefined,
): string {
  const all: ExternalArtKeepPart[] = ['head', 'hair', 'accessories', 'sides', 'arms'];
  const selected = parts && parts.length > 0 ? parts : all;
  const labels = selected.map((p) =>
    p === 'head'
      ? pick(lang, '頭・頭頂', 'the head and top of the head', '头部与头顶', '頭部與頭頂', '머리와 정수리')
      : p === 'hair'
        ? pick(lang, '髪', 'hair', '头发', '頭髮', '머리카락')
        : p === 'accessories'
          ? pick(
              lang,
              '髪飾り・アクセサリー',
              'hair ornaments and accessories',
              '发饰与配饰',
              '髮飾與配件',
              '머리 장식과 액세서리',
            )
          : p === 'sides'
            ? pick(
                lang,
                '左右の体の端',
                'both left and right sides of the body',
                '身体左右两侧',
                '身體左右兩側',
                '몸의 좌우 측면',
              )
            : pick(lang, '両腕', 'both arms', '双臂', '雙臂', '양팔'),
  );
  return labels.join(pick(lang, '・', ', ', '、', '、', ', '));
}

function normalizePaddingPercent(
  padding: ExternalArtPadding | undefined,
  paddingPercent: number | undefined,
  noCrop: boolean,
): number {
  if (typeof paddingPercent === 'number' && Number.isFinite(paddingPercent)) {
    return Math.max(0, Math.min(30, Math.round(paddingPercent)));
  }
  if (typeof padding === 'number' && Number.isFinite(padding)) {
    return Math.max(0, Math.min(30, Math.round(padding)));
  }
  if (padding === 'none') return 0;
  if (padding === 'small') return 4;
  if (padding === 'medium') return 8;
  if (padding === 'large') return 12;
  return noCrop ? 8 : 0;
}

function noCropInstruction(
  lang: ExternalArtLanguage,
  parts: ReadonlyArray<ExternalArtKeepPart> | undefined,
  paddingPct: number,
): string {
  const keep = keepPartsList(lang, parts);
  const gap=paddingPct?` ${paddingPct}%`:'';
  return pick(lang,
    `ノベルゲーム用の立ち絵。顔と表情がよく見えるよう人物を大きく描き、画面下端は太ももの途中で自然に切る。足元は描かない。${keep}が上端・左右からはみ出さないよう、この3辺だけに${gap||'少し'}の余白を残す。`,
    `Visual novel sprite, framed large from the top of the head to mid-thigh. Crop at mid-thigh along the bottom; omit feet. Keep ${keep} clear of the top and sides only, with${gap} breathing room on those three edges.`,
    `视觉小说立绘，突出面部表情，画面下缘自然截在大腿中部，不画脚。${keep}不要从上方或左右两侧出框，仅在这三边留出${gap}空白。`,
    `視覺小說立繪，突出臉部表情，畫面下緣自然截在大腿中段，不畫腳。${keep}不要從上方或左右兩側出框，僅在這三邊留出${gap}空白。`,
    `비주얼 노벨용 캐릭터를 크게 그려 표정을 강조하세요. 아래쪽은 허벅지 중간에서 자르고 발은 그리지 마세요. ${keep}이 위와 좌우에서 잘리지 않도록 세 방향에만${gap} 여백을 두세요.`);
}

function backgroundInstruction(lang: ExternalArtLanguage, bg: ExternalArtBackground): string {
  if (bg === 'cutout') return pick(lang,
    '背景は2段階で処理する。まず純白（#FFFFFF）一色で生成し、次に外周からつながる白背景だけを除去して、アルファ付きの透過PNGで納品する。白い髪や服、細い毛先を残し、市松模様を描かない。背景除去ができない場合は白背景のまま渡し、その旨を伝える。',
    'First generate on solid white (#FFFFFF). Then remove only the white background connected to the outer edges and deliver a transparent PNG with real alpha. Preserve white hair, clothing and fine strands. Never draw a checkerboard. If removal is unavailable, return the white-background image and say so.',
    '先在纯白（#FFFFFF）背景上生成，再只移除与画布边缘相连的白色背景，交付带真实透明通道的 PNG。保留白发、白衣和细发丝，不要画棋盘格。如无法去背，请提供白底图并说明。',
    '先在純白（#FFFFFF）背景上生成，再只移除與畫布邊緣相連的白色背景，提供帶透明通道的 PNG。保留白髮、白衣和細髮絲，不畫棋盤格。若無法去背，請提供白底圖並說明。',
    '먼저 흰색 단색(#FFFFFF) 배경으로 생성한 뒤 가장자리와 연결된 흰 배경만 지우고 알파 채널이 있는 투명 PNG로 제공하세요. 흰 머리카락과 흰 옷, 가는 머리카락을 보존하고 체크무늬를 그리지 마세요. 제거할 수 없으면 흰 배경 그대로 제공하고 알려 주세요.');
  if (bg === 'white') {
    return pick(
      lang,
      '背景：完全に不透明な単色の純白（#FFFFFF）。風景・グラデーション・影・テクスチャ・枠を入れない。これは不透明な白であり透過ではない。透過処理や市松模様（チェッカー柄）を描かないこと（市松模様は編集画面の表示用であり画像内容ではない）。',
      'Background: plain solid uniform pure white (#FFFFFF), fully opaque. No scenery, gradients, shadows, texture, or border. This is opaque white, NOT transparency; do not add alpha and never draw a checkerboard/checker pattern (a checkerboard is only an editor display artifact, not image content).',
      '背景：完全不透明的纯白单色（#FFFFFF）。不要风景、渐变、阴影、纹理或边框。这是不透明白色，不是透明；不要做透明处理，也不要绘制棋盘格（方格透明纹，它只是编辑器的显示效果，不是图像内容）。',
      '背景：完全不透明的純白單色（#FFFFFF）。不要風景、漸層、陰影、紋理或邊框。這是不透明白色，不是透明；不要做透明處理，也不要繪製棋盤格（方格透明紋，它只是編輯器的顯示效果，不是圖像內容）。',
      '배경: 완전히 불투명한 단색 순백(#FFFFFF). 풍경, 그라데이션, 그림자, 질감, 테두리를 넣지 마세요. 이것은 불투명한 흰색이며 투명이 아닙니다. 알파를 넣지 말고 체커보드(바둑판 무늬)를 그리지 마세요(체커보드는 편집 화면 표시용일 뿐 이미지 내용이 아닙니다).',
    );
  }
  if (bg === 'transparent') {
    return pick(
      lang,
      '背景：完全に透過（実際のアルファチャンネルを持つPNG、背景ピクセルなし）。白・黒・風景などを描かない。透過を表すために市松模様（チェッカー柄）を描かないこと（市松模様は編集画面の表示用であり画像内容ではない）。アルファを出力できない場合は、偽装せずその旨を伝える。',
      'Background: truly transparent (PNG with a real alpha channel, no background pixels). Do not paint white, black, or scenery. Never draw a checkerboard/checker pattern to represent transparency (a checkerboard is only an editor display artifact, not image content). If the tool cannot output alpha, say so instead of faking it.',
      '背景：完全透明（带真实阿尔法通道的 PNG，没有背景像素）。不要画白色、黑色或风景。不要用棋盘格（方格透明纹）来表现透明，棋盘格只是编辑器显示效果，不是图像内容。如果工具无法输出阿尔法，请直接说明，不要伪造。',
      '背景：完全透明（帶真實 Alpha 通道的 PNG，沒有背景像素）。不要畫白色、黑色或風景。不要用棋盤格（方格透明紋）來表現透明，棋盤格只是編輯器顯示效果，不是圖像內容。如果工具無法輸出 Alpha，請直接說明，不要偽造。',
      '배경: 완전 투명(실제 알파 채널이 있는 PNG, 배경 픽셀 없음). 흰색, 검은색, 풍경을 그리지 마세요. 투명을 표현하려고 체커보드(바둑판 무늬)를 그리지 마세요(체커보드는 편집 화면 표시용일 뿐 이미지 내용이 아닙니다). 도구가 알파를 출력할 수 없으면 가짜로 만들지 말고 그대로 알려 주세요.',
    );
  }
  return pick(
    lang,
    '背景：指定どおり（作者テキストに背景指定がなければ自然な既定背景）とし、単色背景への置き換えや透過処理は行わない。',
    'Background: keep the background as specified in the author text; if none is specified, use a natural default background. Do not force a solid background or make it transparent.',
    '背景：按作者文本中的指定保留（未指定时使用自然的默认背景）。不要强制替换成单色背景，也不要改成透明。',
    '背景：依作者文字中的指定保留（未指定時使用自然的預設背景）。不要強制替換成單色背景，也不要改成透明。',
    '배경: 작성자 텍스트에 지정된 대로 유지하고, 지정이 없으면 자연스러운 기본 배경을 사용하세요. 단색 배경으로 강제 변경하거나 투명으로 만들지 마세요.',
  );
}

function formatModelTags(tags: string | ReadonlyArray<string> | undefined): string {
  if (Array.isArray(tags)) return tags.map((x) => String(x).trim()).filter(Boolean).join(', ');
  return typeof tags === 'string' ? tags.trim() : '';
}

function authorInstructionLines(
  lang: ExternalArtLanguage,
  options: ExternalArtAuthorOptions,
  mainPositive: string,
  includeStyleLine: boolean,
): string[] {
  const lines: string[] = [];
  const labelPrompt = pick(lang, 'プロンプト（原文保持）', 'Prompt (verbatim)', '提示词（保持原文）', '提示詞（保持原文）', '프롬프트(원문 유지)');
  lines.push(`${labelPrompt}: ${mainPositive}`);

  const style = (options.stylePrompt ?? '').trim();
  if (includeStyleLine && style) {
    lines.push(
      `${pick(lang, '絵柄・スタイル（原文保持）', 'Style (verbatim)', '画风（保持原文）', '畫風（保持原文）', '화풍(원문 유지)')}: ${style}`,
    );
  }

  const modelTags = formatModelTags(options.modelTags);
  if (modelTags) {
    lines.push(
      `${pick(lang, 'モデルタグ（原文保持）', 'Model tags (verbatim)', '模型标签（保持原文）', '模型標籤（保持原文）', '모델 태그(원문 유지)')}: ${modelTags}`,
    );
  }
  const model = (options.model ?? '').trim();
  if (model) {
    lines.push(
      `${pick(lang, 'モデル（原文保持）', 'Model (verbatim)', '模型（保持原文）', '模型（保持原文）', '모델(원문 유지)')}: ${model}`,
    );
  }
  const negative = (options.negativePrompt ?? '').trim();
  if (negative) {
    lines.push(
      `${pick(lang, '除外・ネガティブ（原文保持）', 'Avoid / negative (verbatim)', '排除・负面（保持原文）', '排除・負面（保持原文）', '제외·네거티브(원문 유지)')}: ${negative}`,
    );
  }
  const authorText = (options.authorText ?? '').trim();
  if (authorText) {
    lines.push(
      `${pick(lang, '作者テキスト（原文保持）', 'Author text (verbatim)', '作者文本（保持原文）', '作者文字（保持原文）', '작성자 텍스트(원문 유지)')}: ${authorText}`,
    );
  }
  const extra = (options.extraNotes ?? '').trim();
  if (extra) {
    lines.push(
      `${pick(lang, '追加指示（原文保持）', 'Additional notes (verbatim)', '追加说明（保持原文）', '追加說明（保持原文）', '추가 지시(원문 유지)')}: ${extra}`,
    );
  }
  return lines;
}

function referenceLines(
  lang: ExternalArtLanguage,
  options: { referenceAttached?: boolean; referenceName?: string },
): string[] {
  const name = (options.referenceName ?? '').trim();
  const attached = options.referenceAttached === true;
  if (!attached && !name) return [];
  const nameSuffix = name ? ` (${name})` : '';
  if (attached) {
    return [
      pick(
        lang,
        `参照画像：添付された参照画像${nameSuffix}を使用する。キャラクター・絵柄・指定された背景/透過を参照画像に合わせ、不要な要素を追加しない。`,
        `Reference image: use the attached reference image${nameSuffix} as the visual reference. Match the character, style, and requested background/alpha treatment; do not add unrelated elements.`,
        `参考图片：使用已附加的参考图片${nameSuffix}作为视觉参考。角色、画风以及指定的背景/透明处理要与参考图一致，不要添加无关元素。`,
        `參考圖片：使用已附加的參考圖片${nameSuffix}作為視覺參考。角色、畫風以及指定的背景/透明處理要與參考圖一致，不要加入無關元素。`,
        `참조 이미지: 첨부된 참조 이미지${nameSuffix}를 시각적 기준으로 사용하세요. 캐릭터, 화풍, 지정된 배경/알파 처리를 참조 이미지에 맞추고 불필요한 요소를 추가하지 마세요.`,
      ),
    ];
  }
  return [
    pick(
      lang,
      `参照画像：生成前に${name ? `「${name}」を` : '元画像を'}このチャットへ参照画像として添付してください。テキストだけから生成しないこと。`,
      `Source reference: before generating, attach${name ? ` the source image (${name})` : ' the source image'} to this chat as a reference image. Do not generate from text alone.`,
      `参考图片：生成前请先把${name ? `原图「${name}」` : '原图'}作为参考图片附加到本对话。不要只凭文字生成。`,
      `參考圖片：生成前請先把${name ? `原圖「${name}」` : '原圖'}作為參考圖片附加到本對話。不要只憑文字生成。`,
      `참조 이미지: 생성 전에 ${name ? `원본 이미지(${name})를` : '원본 이미지를'} 이 채팅에 참조 이미지로 첨부하세요. 텍스트만으로 생성하지 마세요.`,
    ),
  ];
}

export type ExternalSingleImagePromptOptions = ExternalArtAuthorOptions & {
  language?: ExternalArtLanguage;
  purpose?: ExternalArtPurpose;
  /** 'original' | 'white' | 'transparent'; defaults to original (or white via legacy hint). */
  background?: ExternalArtBackground;
  /** Existing helper behavior: standing + true => plain solid white background hint. */
  transparentBgHint?: boolean;
  size?: string;
  /** Keep head, hair, accessories, sides, and arms inside the frame. Defaults to true for standing. */
  noCrop?: boolean;
  /** Alias for noCrop. */
  avoidCropping?: boolean;
  /** Subset of elements to keep in frame; defaults to all five. */
  keepParts?: ReadonlyArray<ExternalArtKeepPart>;
  /** Padding around silhouette: token or percent (0-30). Defaults to 8% when noCrop is on. */
  padding?: ExternalArtPadding;
  paddingPercent?: number;
  referenceAttached?: boolean;
  referenceName?: string;
  /** Explicit output filename override (used verbatim). */
  outputName?: string;
  /** Asset filename base (sanitized) when not using actor/expression naming. */
  fileName?: string;
  actorId?: string;
  expressionKey?: string;
  format?: ExternalArtFormat;
};

/**
 * Build the complete external-assistant prompt for a single image.
 * Localizes instructions, preserves author text/model tags verbatim, and
 * supports original/plain-white/transparent backgrounds plus no-crop/padding.
 */
export function buildExternalSingleImagePrompt(
  options: ExternalSingleImagePromptOptions,
): string {
  const lang = normalizeExternalArtLanguage(options.language);
  const purpose = resolveSinglePurpose(options);
  const bg = resolveSingleBackground(options);
  const style = (options.stylePrompt ?? '').trim();
  const custom = (options.prompt ?? '').trim();
  const subject = (options.subject ?? '').trim();

  let middle: string;
  if (custom) {
    middle = subject && !custom.includes(subject) ? `${custom}${custom.endsWith(',')?' ':', '}${subject}` : custom;
  } else {
    const parts: string[] = [];
    if (style) parts.push(style);
    const clause = purposeClause(lang, purpose);
    if (clause) parts.push(clause);
    if (purpose === 'standing' && bg === 'white') parts.push(legacyWhiteBackgroundClause(lang));
    if (subject) parts.push(subject);
    middle = parts.join(', ');
  }
  const mainPositive = joinExternalArtPromptParts(
    options.promptPrefix,
    middle,
    options.promptSuffix,
  );

  const noCrop =
    typeof options.noCrop === 'boolean'
      ? options.noCrop
      : typeof options.avoidCropping === 'boolean'
        ? options.avoidCropping
        : purpose === 'standing';
  const paddingPct = normalizePaddingPercent(options.padding, options.paddingPercent, noCrop);

  const requestedFormat = normalizeExternalArtFormat(options.format);
  const singleFormat =
    bg === 'cutout' ? 'png' : bg === 'transparent' ? alphaCapableFormat(requestedFormat) : requestedFormat;
  const outputName =
    (options.outputName ?? '').trim() ||
    buildExternalArtOutputName({
      actorId: options.actorId,
      expressionKey: options.expressionKey,
      fileName: options.fileName,
      format: singleFormat,
      preserveAlpha: bg === 'transparent' ? true : undefined,
    });

  const lines: string[] = [];
  lines.push(
    pick(
      lang,
      '画像生成アシスタントとして、以下の指示に従って画像を1枚生成し、指定のファイル名で保存してください。',
      'As an image generation assistant, generate ONE image following the instructions below and save it with the specified file name.',
      '作为图像生成助手，请按以下指示生成一张图片，并使用指定文件名保存。',
      '作為圖像生成助手，請依以下指示生成一張圖片，並使用指定檔名儲存。',
      '이미지 생성 어시스턴트로서 아래 지시에 따라 이미지 1장을 생성하고 지정된 파일 이름으로 저장하세요.',
    ),
  );

  lines.push(
    pick(
      lang,
      '【作者テキスト・モデルタグ（原文をそのまま保持。翻訳・改変・削除しない）】',
      '[Author text and model tags — preserve verbatim; do not translate, rewrite, or drop]',
      '【作者文本・模型标签（保持原文，不要翻译、改写或删除）】',
      '【作者文字・模型標籤（保持原文，不要翻譯、改寫或刪除）】',
      '【작성자 텍스트·모델 태그(원문 그대로 유지, 번역·변형·삭제 금지)】',
    ),
  );
  lines.push(...authorInstructionLines(lang, options, mainPositive, Boolean(custom && style)));

  lines.push(
    backgroundInstruction(lang, bg),
  );

  if (noCrop) {
    lines.push(noCropInstruction(lang, options.keepParts, paddingPct));
  }

  const raw = options.size?.trim();
  if (raw) {
    const ratio = /^\d+\s*:\s*\d+$/.test(raw);
    const label = ratio ? pick(lang,'縦横比','Aspect ratio','宽高比','寬高比','가로세로 비율') : pick(lang,'出力サイズ','Output size','输出尺寸','輸出尺寸','출력 크기');
    lines.push(`${label}: ${raw}${/^\d+\s*[x×]\s*\d+$/i.test(raw)?'px':''}`);
  }

  lines.push(...referenceLines(lang, options));

  lines.push(
    pick(
      lang,
      `出力ファイル名：${outputName}（この名前で保存し、画像内に文字・署名・透かし・枠を追加しない）`,
      `Output file name: ${outputName} (save with this name; do not add text, signatures, watermarks, or frames inside the image)`,
      `输出文件名：${outputName}（用此名称保存，不要在图片内添加文字、签名、水印或边框）`,
      `輸出檔名：${outputName}（用此名稱儲存，不要在圖片內加入文字、簽名、浮水印或邊框）`,
      `출력 파일 이름: ${outputName} (이 이름으로 저장하고 이미지 안에 글자, 서명, 워터마크, 테두리를 넣지 마세요)`,
    ),
  );

  return lines.join('\n');
}

export const buildSingleImageExternalPrompt = buildExternalSingleImagePrompt;

const expressions:Record<string,Record<ExternalArtLanguage,string>>={
  happy:{ja:'笑顔',en:'Joyful smile','zh-CN':'开心的笑容','zh-TW':'開心的笑容',ko:'활짝 웃는 얼굴'},
  smile:{ja:'微笑み',en:'Gentle smile','zh-CN':'微笑','zh-TW':'微笑',ko:'옅은 미소'},
  angry:{ja:'怒り',en:'Anger','zh-CN':'愤怒','zh-TW':'憤怒',ko:'분노'},
  sad:{ja:'悲しみ',en:'Sadness','zh-CN':'悲伤','zh-TW':'悲傷',ko:'슬픔'},
  surprised:{ja:'驚き',en:'Surprise','zh-CN':'惊讶','zh-TW':'驚訝',ko:'놀람'},
  blush:{ja:'照れ',en:'Shy blush','zh-CN':'害羞脸红','zh-TW':'害羞臉紅',ko:'수줍은 홍조'},
  serious:{ja:'真剣',en:'Serious expression','zh-CN':'认真','zh-TW':'認真',ko:'진지한 표정'},
  troubled:{ja:'困り顔',en:'Uneasy expression','zh-CN':'为难','zh-TW':'為難',ko:'난처한 표정'},
};
export function artExpressionLabel(key:string,lang:ExternalArtLanguage){return expressions[key]?.[lang]??key}
export function expressionBrief(lang:ExternalArtLanguage,keys:string[],alpha:boolean,size:boolean,notes:string,part=false){
 const list=[...new Set(keys)]; const n=list.length;if(!n)return '';
 const labels=list.map(k=>k==='annoyed'?pick(lang,'呆れ','Exasperation','无语','無言','어이없음'):k==='smile'&&lang==='ja'?'微笑':artExpressionLabel(k,lang));
 if(part)return [pick(lang,
  `画像サイズと透明背景と顔の明るさと顔にかかる影は維持したままで、顔の色を明るくせずに、${n}種類の表情差分（${labels.join('・')}）を、顔にかかる髪は透過させずに顔周辺の髪まで含め、睫毛だけが飛び出さないような差分パッチ形式で、サムネイル形式にはせずに、${n>1?'それぞれ1枚ずつ':'1枚'}出力してください。`,
  `Keep the image size, the transparent background, the brightness of the face and the shadows on the face. Do not make the colour of the face any lighter. Create ${n} expression variant${n>1?'s':''} (${labels.join(', ')}) as ${n>1?'difference patches that include':'a difference patch that includes'} the hair around the face, without making the hair over the face transparent and without eyelashes sticking out on their own. Output ${n>1?'each one as a separate full-size image, not as thumbnails':'one full-size image, not a thumbnail'}.`,
  `保持图像尺寸、透明背景、脸部亮度以及落在脸上的阴影不变，不要让脸部颜色变亮，制作${n}种表情差分（${labels.join('、')}）。请采用包含脸部周围头发的差分补丁形式，不要让盖在脸上的头发变透明，不要只有睫毛突出在外，也不要做成缩略图形式，${n>1?'请每种各输出一张':'请输出一张'}。`,
  `維持圖片尺寸、透明背景、臉部亮度以及落在臉上的陰影不變，不要讓臉部顏色變亮，製作${n}種表情差分（${labels.join('、')}）。請採用包含臉部周圍頭髮的差分補丁形式，不要讓蓋在臉上的頭髮變透明，不要只有睫毛突出在外，也不要做成縮圖形式，${n>1?'請每種各輸出一張':'請輸出一張'}。`,
  `이미지 크기, 투명 배경, 얼굴의 밝기, 얼굴에 드리운 그림자를 유지한 채, 얼굴색을 밝게 하지 말고, 표정 차분 ${n}종류(${labels.join(', ')})를 만들어 주세요. 얼굴을 덮는 머리카락은 투명하게 하지 말고 얼굴 주변 머리카락까지 포함하며, 속눈썹만 튀어나오지 않는 차분 패치 형식으로, 섬네일 형식이 아니라 ${n>1?'한 장씩 따로':'한 장'} 출력해 주세요.`),notes.trim()].filter(Boolean).join('\n');
 const keep=[alpha?pick(lang,'透明背景','the transparent background','透明背景','透明背景','투명 배경'):'',size?pick(lang,'画像サイズ','the original pixel dimensions','图像尺寸','圖片尺寸','이미지 크기'):''].filter(Boolean);
 const prompt=pick(lang,
  `${keep.length?keep.join('と')+'を維持したまま、':''}表情以外の部分には変更を加えずに、${n}種類の表情差分（${labels.join('・')}）を作ってください。${alpha?'各画像は透過PNGで出力してください。':''}`,
  `${keep.length?'Keep '+keep.join(' and ')+'. ':''}Change only the facial expression. Create ${n} variants (${labels.join(', ')}).${alpha?' Output each as a transparent PNG.':''}`,
  `${keep.length?'保持'+keep.join('和')+'不变，':''}只改变表情，制作${n}种表情差分（${labels.join('、')}）。${alpha?'每张请输出为透明 PNG。':''}`,
  `${keep.length?'維持'+keep.join('和')+'不變，':''}只改變表情，製作${n}種表情差分（${labels.join('、')}）。${alpha?'每張請輸出為透明 PNG。':''}`,
  `${keep.length?keep.join(' 및 ')+' 유지. ':''}표정 외에는 바꾸지 말고 ${n}가지 표정(${labels.join(', ')})을 만들어 주세요.${alpha?' 각각 투명 PNG로 출력해 주세요.':''}`);
 return [prompt,notes.trim()].filter(Boolean).join('\n');
}
/** For every picture given along: the eyes closed, and half closed. */
export function blinkBrief(lang:ExternalArtLanguage,pictures:number,notes:string){
 const n=pictures*2;if(!n)return '';
 return [pick(lang,
  `画像サイズと透明背景と明るさと顔にかかる髪の影は維持したままで、顔の色を明るくせずに、2種類のまばたき用の目元差分（目を閉じた状態・半分目を閉じた状態）を、顔にかかる髪は透過させずに顔周辺の髪まで含めた差分パッチ形式で、サムネイル形式にはせずに、計${n}枚出力してください。`,
  `Keep the image size, the transparent background, the brightness and the shadows the hair casts on the face. Do not make the colour of the face any lighter. Create 2 eye variants for blinking (eyes closed, eyes half closed) as difference patches that include the hair around the face, without making the hair over the face transparent. Output ${n} separate full-size images in total, not thumbnails.`,
  `保持图像尺寸、透明背景、亮度以及头发落在脸上的阴影不变，不要让脸部颜色变亮，制作2种眨眼用的眼部差分（闭眼状态、半闭眼状态）。请采用包含脸部周围头发的差分补丁形式，不要让盖在脸上的头发变透明，也不要做成缩略图形式，共输出${n}张。`,
  `維持圖片尺寸、透明背景、亮度以及頭髮落在臉上的陰影不變，不要讓臉部顏色變亮，製作2種眨眼用的眼部差分（閉眼狀態、半閉眼狀態）。請採用包含臉部周圍頭髮的差分補丁形式，不要讓蓋在臉上的頭髮變透明，也不要做成縮圖形式，共輸出${n}張。`,
  `이미지 크기, 투명 배경, 밝기, 얼굴에 드리운 머리카락 그림자를 유지한 채, 얼굴색을 밝게 하지 말고, 눈 깜빡임용 눈가 차분 2종류(눈을 감은 상태, 반쯤 감은 상태)를 만들어 주세요. 얼굴을 덮는 머리카락은 투명하게 하지 말고 얼굴 주변 머리카락까지 포함한 차분 패치 형식으로, 섬네일 형식이 아니라 모두 ${n}장을 출력해 주세요.`),
  pictures>1?pick(lang,`添付した${pictures}枚それぞれについて、2枚ずつ作ってください。`,`Make two for each of the ${pictures} attached images.`,`请为附上的${pictures}张图片各制作2张。`,`請為附上的${pictures}張圖片各製作2張。`,`첨부한 ${pictures}장 각각에 대해 2장씩 만들어 주세요.`):'',
  notes.trim()].filter(Boolean).join('\n');
}
/** For every picture given along: the mouth a little open, open, and rounded. */
export function lipBrief(lang:ExternalArtLanguage,pictures:number,notes:string){
 const n=pictures*3;if(!n)return '';
 return [pick(lang,
  `画像サイズと透明背景と明るさと顔にかかる髪の影は維持したままで、顔の色味を全く変えずに(口元付近の肌のRGB値を元の画像とできる限り同一に)、鼻の位置や影を変えずに、
3種類の口パク用の口元差分
(微開 — 唇が少しだけ開いた形。小声で「あ」を言いかけたくらい
開 — 口を大きめに開いた形。はっきり「あ」を言う感じ（母音 a / 大きい声）
円唇 — 唇を丸めた形。「お」「う」の感じ)
を顔にかかる髪は透過させずに顔周辺の髪まで含めた差分パッチ形式で、サムネイル形式にはせずに、計${n}枚出力してください。`,
  `Keep the image size, the transparent background, the brightness and the shadows the hair casts on the face. Do not change the colour of the face at all (keep the RGB values of the skin around the mouth as close to the original image as possible). Do not change the position or the shadow of the nose.
Create 3 mouth variants for lip sync
(Slightly open: the lips only just parted, as if about to say a quiet "ah"
Open: the mouth opened fairly wide, clearly saying "ah" (the vowel a, a loud voice)
Rounded: the lips rounded, as in "oh" or "oo")
as difference patches that include the hair around the face, without making the hair over the face transparent. Output ${n} separate full-size images in total, not thumbnails.`,
  `保持图像尺寸、透明背景、亮度以及头发落在脸上的阴影不变，完全不要改变脸部的色调（嘴部附近皮肤的RGB值尽可能与原图一致），也不要改变鼻子的位置和阴影。
制作3种用于口型同步的嘴部差分
（微张：嘴唇只稍微张开，像是小声要说“啊”的样子
张开：嘴巴张得较大，清楚地说“啊”的感觉（元音 a／大声）
圆唇：嘴唇收圆，像说“哦”“呜”的感觉）
请采用包含脸部周围头发的差分补丁形式，不要让盖在脸上的头发变透明，也不要做成缩略图形式，共输出${n}张。`,
  `維持圖片尺寸、透明背景、亮度以及頭髮落在臉上的陰影不變，完全不要改變臉部的色調（嘴部附近皮膚的RGB值盡可能與原圖一致），也不要改變鼻子的位置和陰影。
製作3種用於口型同步的嘴部差分
（微張：嘴唇只稍微張開，像是小聲要說「啊」的樣子
張開：嘴巴張得較大，清楚地說「啊」的感覺（母音 a／大聲）
圓唇：嘴唇收圓，像說「喔」「嗚」的感覺）
請採用包含臉部周圍頭髮的差分補丁形式，不要讓蓋在臉上的頭髮變透明，也不要做成縮圖形式，共輸出${n}張。`,
  `이미지 크기, 투명 배경, 밝기, 얼굴에 드리운 머리카락 그림자를 유지한 채, 얼굴 색감을 전혀 바꾸지 말고(입 주변 피부의 RGB 값을 원본 이미지와 최대한 같게), 코의 위치와 그림자도 바꾸지 말고
립싱크용 입가 차분 3종류
(살짝 벌림: 입술만 조금 벌어진 모양. 작은 소리로 "아"를 말하려는 정도
벌림: 입을 크게 벌린 모양. 또렷하게 "아"라고 말하는 느낌(모음 a / 큰 목소리)
오므림: 입술을 둥글게 만 모양. "오", "우"의 느낌)
를 만들어 주세요. 얼굴을 덮는 머리카락은 투명하게 하지 말고 얼굴 주변 머리카락까지 포함한 차분 패치 형식으로, 섬네일 형식이 아니라 모두 ${n}장을 출력해 주세요.`),
  pictures>1?pick(lang,`添付した${pictures}枚それぞれについて、3枚ずつ作ってください。`,`Make three for each of the ${pictures} attached images.`,`请为附上的${pictures}张图片各制作3张。`,`請為附上的${pictures}張圖片各製作3張。`,`첨부한 ${pictures}장 각각에 대해 3장씩 만들어 주세요.`):'',
  notes.trim()].filter(Boolean).join('\n');
}
export type ExternalExpressionSpec = {
  key: string;
  labelJa?: string;
  promptHint?: string;
  /** Optional localized/author display label; kept verbatim when present. */
  label?: string;
};

export const EXTERNAL_EXPRESSION_PRESETS: ReadonlyArray<Required<Pick<ExternalExpressionSpec, 'key' | 'labelJa' | 'promptHint'>>> = [
  { key: 'happy', labelJa: '笑顔', promptHint: 'bright cheerful smile, happy eyes, joyful expression' },
  { key: 'smile', labelJa: '微笑み', promptHint: 'gentle warm smile, soft relaxed eyes' },
  { key: 'angry', labelJa: '怒り', promptHint: 'angry furrowed brows, sharp glare, upset expression' },
  { key: 'sad', labelJa: '悲しみ', promptHint: 'sad downcast eyes, slight frown, melancholic expression' },
  { key: 'surprised', labelJa: '驚き', promptHint: 'wide surprised eyes, slightly open mouth, startled expression' },
  { key: 'blush', labelJa: '照れ', promptHint: 'blushing cheeks, shy embarrassed expression, slightly averted gaze' },
  { key: 'serious', labelJa: '真剣', promptHint: 'serious determined expression, focused gaze' },
  { key: 'troubled', labelJa: '困り顔', promptHint: 'troubled worried eyebrows, awkward uneasy smile' },
];

export type ExternalExpressionVariantPromptOptions = ExternalArtAuthorOptions &
  ExternalArtDimensionInput & {
    language?: ExternalArtLanguage;
    keepDimensions?: boolean;
    includeAlphaInstruction?: boolean;
    characterName?: string;
    expression?: ExternalExpressionSpec;
    expressionKey?: string;
    expressionLabelJa?: string;
    expressionLabel?: string;
    expressionHint?: string;
    sourceBackground?: ExternalArtSourceBackground;
    /** Preserve source alpha (default true); false flattens transparent sources onto white. */
    preserveAlpha?: boolean;
    /** 'inherit' (default) follows source; or force transparent/white output. */
    outputBackground?: ExternalArtBackgroundTarget;
    sourceWidth?: number;
    sourceHeight?: number;
    sourceSize?: string;
    sourceDimensions?: { width?: number; height?: number } | string;
    referenceAttached?: boolean;
    referenceName?: string;
    sourceName?: string;
    sourceFileName?: string;
    outputName?: string;
    actorId?: string;
    format?: ExternalArtFormat;
    outputFormat?: ExternalArtFormat;
    noCheckerboard?: boolean;
  };

function resolveExpressionSpec(
  options: ExternalExpressionVariantPromptOptions,
): { key: string; label: string; hint: string } {
  const preset = EXTERNAL_EXPRESSION_PRESETS.find(
    (p) => p.key === (options.expression?.key ?? options.expressionKey),
  );
  const key = options.expression?.key ?? options.expressionKey ?? 'normal';
  const label =
    options.expression?.label ??
    options.expressionLabel ??
    options.expression?.labelJa ??
    options.expressionLabelJa ??
    preset?.labelJa ??
    key;
  const hint =
    options.expression?.promptHint ?? options.expressionHint ?? preset?.promptHint ?? '';
  return { key, label, hint };
}

type VariantBackgroundMode =
  | 'alpha-preserve'
  | 'alpha-from-white'
  | 'white-preserve'
  | 'white-explicit'
  | 'white-from-alpha'
  | 'preserve-unknown';

function normalizeSourceBackground(raw: ExternalArtSourceBackground | undefined): 'alpha' | 'white' | 'unknown' {
  if (raw === 'alpha' || raw === 'transparent') return 'alpha';
  if (raw === 'white' || raw === 'opaque' || raw === 'solid') return 'white';
  return 'unknown';
}

function resolveVariantBackgroundMode(
  options: ExternalExpressionVariantPromptOptions,
): VariantBackgroundMode {
  const source = normalizeSourceBackground(options.sourceBackground);
  const preserve = options.preserveAlpha !== false;
  const target = options.outputBackground ?? 'inherit';
  if (target === 'transparent') {
    return source === 'white' ? 'alpha-from-white' : 'alpha-preserve';
  }
  if (target === 'white') {
    if (source === 'alpha') return 'white-from-alpha';
    if (source === 'white') return 'white-preserve';
    return 'white-explicit';
  }
  // inherit
  if (source === 'alpha') return preserve ? 'alpha-preserve' : 'white-from-alpha';
  if (source === 'white') return 'white-preserve';
  return preserve ? 'preserve-unknown' : 'white-explicit';
}

function variantBackgroundInstruction(
  lang: ExternalArtLanguage,
  mode: VariantBackgroundMode,
  outputFormat: string,
): string {
  const noChecker = pick(
    lang,
    '市松模様（チェッカー柄）は絶対に描かないこと（市松模様は編集画面の表示用であり画像内容ではない）。',
    'Never draw a checkerboard/checker pattern (a checkerboard is only an editor display artifact, not image pixels).',
    '绝对不要绘制棋盘格（方格透明纹，它只是编辑器的显示效果，不是图像内容）。',
    '絕對不要繪製棋盤格（方格透明紋，它只是編輯器的顯示效果，不是圖像內容）。',
    '체커보드(바둑판 무늬)를 절대 그리지 마세요(체커보드는 편집 화면 표시용일 뿐 이미지 픽셀이 아닙니다).',
  );
  switch (mode) {
    case 'alpha-preserve':
      return (
        pick(
          lang,
          `背景・アルファ：参照画像は透過（アルファチャンネルあり）の画像。出力${outputFormat.toUpperCase()}でも透過と綺麗な切り抜きエッジをそのまま保持し、透過部分を白・黒・風景で埋めないこと。`,
          `Background / alpha: the source reference is a transparent image with an alpha channel. Preserve the exact alpha channel and clean cutout edges in the output ${outputFormat.toUpperCase()}; do not replace transparency with white, black, or scenery.`,
          `背景・阿尔法：参考图是带阿尔法通道的透明图片。输出 ${outputFormat.toUpperCase()} 时保持原有阿尔法与干净的镂空边缘，不要把透明部分填成白色、黑色或风景。`,
          `背景・Alpha：參考圖是帶 Alpha 通道的透明圖片。輸出 ${outputFormat.toUpperCase()} 時保持原有 Alpha 與乾淨的鏤空邊緣，不要把透明部分填成白色、黑色或風景。`,
          `배경·알파: 참조 이미지는 알파 채널이 있는 투명 이미지입니다. 출력 ${outputFormat.toUpperCase()}에서도 알파와 깔끔한 누끼 가장자리를 그대로 유지하고 투명 부분을 흰색, 검은색, 풍경으로 채우지 마세요.`,
        ) +
        ' ' +
        noChecker
      );
    case 'alpha-from-white':
      return (
        pick(
          lang,
          `背景・アルファ：参照画像の不透明な白背景を、実際のアルファチャンネルを持つ完全な透過に変換する。外周の白だけを除去し、目・服・ハイライトなど内側の白は残す。白い矩形や市松模様を残さず、${outputFormat.toUpperCase()}で出力する。`,
          `Background / alpha: convert the source reference's opaque white background into true transparency (a real alpha channel). Remove only the outer white background; keep interior whites such as eyes, clothing, and highlights. Do not leave a white rectangle; output ${outputFormat.toUpperCase()}.`,
          `背景・阿尔法：把参考图的不透明白背景转换为真正带阿尔法通道的完全透明。只去掉外圈白底，保留眼睛、衣服、高光等内部白色。不要残留白色矩形；以 ${outputFormat.toUpperCase()} 输出。`,
          `背景・Alpha：把參考圖的不透明白背景轉換為真正帶 Alpha 通道的完全透明。只去掉外圈白底，保留眼睛、衣服、高光等內部白色。不要殘留白色矩形；以 ${outputFormat.toUpperCase()} 輸出。`,
          `배경·알파: 참조 이미지의 불투명 흰 배경을 실제 알파 채널이 있는 완전 투명으로 변환하세요. 바깥쪽 흰 배경만 제거하고 눈, 옷, 하이라이트 등 내부의 흰색은 유지하세요. 흰 사각형을 남기지 말고 ${outputFormat.toUpperCase()}로 출력하세요.`,
        ) +
        ' ' +
        noChecker
      );
    case 'white-preserve':
      return (
        pick(
          lang,
          '背景：参照画像の不透明な単色白背景（#FFFFFF）をそのまま維持する。これは不透明な白であり透過ではない。切り抜かず、アルファを追加せず、白を別の色や風景に変えないこと。',
          'Background: keep the source reference image opaque plain white (#FFFFFF) background unchanged. This is solid opaque white, NOT transparency: do not cut it out, do not add alpha, and do not turn it into scenery or another colour.',
          '背景：保持参考图原有的不透明纯白（#FFFFFF）背景不变。这是不透明白色，不是透明：不要抠图、不要添加阿尔法，也不要改成风景或其他颜色。',
          '背景：保持參考圖原有的不透明純白（#FFFFFF）背景不變。這是不透明白色，不是透明：不要去背、不要加入 Alpha，也不要改成風景或其他顏色。',
          '배경: 참조 이미지의 불투명한 단색 흰 배경(#FFFFFF)을 그대로 유지하세요. 이것은 불투명한 흰색이며 투명이 아닙니다. 누끼를 따지 말고 알파를 넣지 말며 풍경이나 다른 색으로 바꾸지 마세요.',
        ) +
        ' ' +
        noChecker
      );
    case 'white-explicit':
      return (
        pick(
          lang,
          '背景：完全に不透明な単色の純白（#FFFFFF）に統一する。風景・グラデーション・影・テクスチャ・枠を入れない。これは不透明な白であり透過ではない。アルファや透過処理を入れないこと。',
          'Background: use a flat opaque pure white (#FFFFFF) fill. No scenery, gradients, shadows, texture, or border. This is opaque white, NOT transparency; do not add alpha or cut anything out.',
          '背景：统一为完全不透明的纯白单色（#FFFFFF）。不要风景、渐变、阴影、纹理或边框。这是不透明白色，不是透明；不要加入阿尔法或做透明处理。',
          '背景：統一為完全不透明的純白單色（#FFFFFF）。不要風景、漸層、陰影、紋理或邊框。這是不透明白色，不是透明；不要加入 Alpha 或做透明處理。',
          '배경: 완전히 불투명한 단색 순백(#FFFFFF)으로 통일하세요. 풍경, 그라데이션, 그림자, 질감, 테두리를 넣지 마세요. 이것은 불투명한 흰색이며 투명이 아닙니다. 알파나 투명 처리를 넣지 마세요.',
        ) +
        ' ' +
        noChecker
      );
    case 'white-from-alpha':
      return (
        pick(
          lang,
          '背景：参照画像の透過を、不透明な単色の純白（#FFFFFF）で塗りつぶす。透過（アルファ）は残さない。風景・グラデーション・影・テクスチャ・枠を入れず、不透明なRGB画像として出力する。',
          'Background: replace the source reference transparency with a flat opaque pure white (#FFFFFF) fill. Do not keep alpha/transparency. No scenery, gradients, shadows, texture, or border; output an opaque RGB image.',
          '背景：用不透明纯白单色（#FFFFFF）填满参考图的透明部分，不保留阿尔法／透明。不要风景、渐变、阴影、纹理或边框；输出不透明 RGB 图像。',
          '背景：用不透明純白單色（#FFFFFF）填滿參考圖的透明部分，不保留 Alpha／透明。不要風景、漸層、陰影、紋理或邊框；輸出不透明 RGB 圖像。',
          '배경: 참조 이미지의 투명 부분을 불투명한 단색 순백(#FFFFFF)으로 채우세요. 알파/투명을 남기지 마세요. 풍경, 그라데이션, 그림자, 질감, 테두리 없이 불투명 RGB 이미지로 출력하세요.',
        ) +
        ' ' +
        noChecker
      );
    case 'preserve-unknown':
    default:
      return (
        pick(
          lang,
          '背景：参照画像の既存の背景処理をそのまま維持する。参照画像が透過なら綺麗なアルファチャンネルを保持し、不透明な白背景なら不透明な白のままにする。白背景と透過を入れ替えず、白を別の色に変えないこと。',
          'Background: preserve the source reference image existing background treatment exactly. If the source has transparency, keep a clean alpha channel; if it is opaque white, keep opaque white. Do not swap white for alpha (or alpha for white), and do not recolour the background.',
          '背景：完整保持参考图原有的背景处理方式。参考图透明则保留干净的阿尔法通道；参考图是不透明白底则保持不透明白底。不要把白底和透明互换，也不要改变背景颜色。',
          '背景：完整保持參考圖原有的背景處理方式。參考圖透明則保留乾淨的 Alpha 通道；參考圖是不透明白底則保持不透明白底。不要把白底和透明互換，也不要改變背景顏色。',
          '배경: 참조 이미지의 기존 배경 처리를 그대로 유지하세요. 참조 이미지가 투명하면 깨끗한 알파 채널을 유지하고, 불투명 흰 배경이면 불투명 흰색 그대로 두세요. 흰 배경과 알파를 서로 바꾸지 말고 배경 색을 바꾸지 마세요.',
        ) +
        ' ' +
        noChecker
      );
  }
}

function variantDimensionsInstruction(
  lang: ExternalArtLanguage,
  dims: ExternalArtDimensions | null,
): string {
  if (dims) {
    return pick(
      lang,
      `参照画像のサイズ：${dims.width}x${dims.height}px（幅 ${dims.width}、高さ ${dims.height}）をそのまま維持する。参照画像と同じピクセル寸法・縦横比で出力し、拡縮・トリミング・レターボックス・構図変更をしない。`,
      `Source dimensions: keep exactly ${dims.width}x${dims.height}px (width ${dims.width}, height ${dims.height}) — the same pixel dimensions and aspect ratio as the source reference image. Do not resize, crop, letterbox, or change the framing.`,
      `参考图尺寸：严格保持 ${dims.width}x${dims.height}px（宽 ${dims.width}、高 ${dims.height}），与参考图相同的像素尺寸和宽高比输出；不要缩放、裁切、加黑边或改变构图。`,
      `參考圖尺寸：嚴格保持 ${dims.width}x${dims.height}px（寬 ${dims.width}、高 ${dims.height}），與參考圖相同的像素尺寸和長寬比輸出；不要縮放、裁切、加黑邊或改變構圖。`,
      `참조 이미지 크기: ${dims.width}x${dims.height}px(가로 ${dims.width}, 세로 ${dims.height})를 그대로 유지하세요. 참조 이미지와 같은 픽셀 크기와 가로세로 비율로 출력하고 확대 축소, 자르기, 레터박스, 구도 변경을 하지 마세요.`,
    );
  }
  return pick(
    lang,
    '参照画像のサイズ：参照画像の実際のピクセル寸法と縦横比をそのまま維持し、拡縮・トリミング・レターボックスをしない。',
    "Source dimensions: match the source reference image's exact pixel dimensions and aspect ratio; do not resize, crop, or letterbox.",
    '参考图尺寸：与参考图的实际像素尺寸和宽高比保持一致；不要缩放、裁切或加黑边。',
    '參考圖尺寸：與參考圖的實際像素尺寸和長寬比保持一致；不要縮放、裁切或加黑邊。',
    '참조 이미지 크기: 참조 이미지의 실제 픽셀 크기와 가로세로 비율을 그대로 유지하고 확대 축소, 자르기, 레터박스를 하지 마세요.',
  );
}

function variantReferenceLine(
  lang: ExternalArtLanguage,
  options: ExternalExpressionVariantPromptOptions,
): string {
  const name = (
    options.referenceName ??
    options.sourceName ??
    options.sourceFileName ??
    ''
  ).trim();
  const nameSuffix = name ? ` (${name})` : '';
  if (options.referenceAttached === true) {
    return pick(
      lang,
      `参照画像：添付された参照画像${nameSuffix}を唯一の元画像として使用する。キャラクター・髪型・服装・ポーズ・カメラ構図・照明・絵柄・背景処理を参照画像から維持する。`,
      `Source reference: use the attached reference image${nameSuffix} as the single source image. Keep the character, hairstyle, outfit, pose, camera framing, lighting, art style, and background treatment from that reference.`,
      `参考图片：以已附加的参考图片${nameSuffix}作为唯一原图。角色、发型、服装、姿势、镜头构图、光照、画风和背景处理都从该参考图保持。`,
      `參考圖片：以已附加的參考圖片${nameSuffix}作為唯一原圖。角色、髮型、服裝、姿勢、鏡頭構圖、光照、畫風和背景處理都從該參考圖保持。`,
      `참조 이미지: 첨부된 참조 이미지${nameSuffix}를 유일한 원본으로 사용하세요. 캐릭터, 머리 스타일, 의상, 포즈, 카메라 구도, 조명, 화풍, 배경 처리를 참조 이미지에서 유지하세요.`,
    );
  }
  return pick(
    lang,
    `参照画像の添付：生成前に${name ? `「${name}」を` : 'ベース元画像を'}このチャットへ参照画像として添付し、その画像から生成してください。テキストだけから生成しないこと。`,
    `Source reference attachment: before generating, attach${name ? ` the source image (${name})` : ' the source image'} to this chat as a reference image and generate from it. Do not generate from text alone.`,
    `参考图片附加：生成前请先把${name ? `原图「${name}」` : '基础原图'}作为参考图片附加到本对话，并以该图生成。不要只凭文字生成。`,
    `參考圖片附加：生成前請先把${name ? `原圖「${name}」` : '基礎原圖'}作為參考圖片附加到本對話，並以該圖生成。不要只憑文字生成。`,
    `참조 이미지 첨부: 생성 전에 ${name ? `원본 이미지(${name})를` : '기본 원본 이미지를'} 이 채팅에 참조 이미지로 첨부하고 그 이미지에서 생성하세요. 텍스트만으로 생성하지 마세요.`,
  );
}

function outputLine(lang: ExternalArtLanguage, outputName: string): string {
  return pick(
    lang,
    `出力ファイル名：${outputName}（この名前で保存し、画像内に文字・署名・透かし・枠を追加しない）`,
    `Output file name: ${outputName} (save with this name; do not add text, signatures, watermarks, or frames inside the image)`,
    `输出文件名：${outputName}（用此名称保存，不要在图片内添加文字、签名、水印或边框）`,
    `輸出檔名：${outputName}（用此名稱儲存，不要在圖片內加入文字、簽名、浮水印或邊框）`,
    `출력 파일 이름: ${outputName} (이 이름으로 저장하고 이미지 안에 글자, 서명, 워터마크, 테두리를 넣지 마세요)`,
  );
}

function buildVariantPromptBody(
  options: ExternalExpressionVariantPromptOptions,
  outputNameOverride?: string,
): string {
  const lang = normalizeExternalArtLanguage(options.language);
  const characterName = (options.characterName ?? '').trim() ||
    pick(lang, 'キャラクター', 'Character', '角色', '角色', '캐릭터');
  const expr = resolveExpressionSpec(options);
  const style = (options.stylePrompt ?? '').trim();

  const exprLine = expr.hint
    ? pick(
        lang,
        `表情だけを次のように変更する：${expr.label}（${expr.hint}）。`,
        `Change ONLY the facial expression to: ${expr.label} (${expr.hint}).`,
        `只把表情改为：${expr.label}（${expr.hint}）。`,
        `只把表情改為：${expr.label}（${expr.hint}）。`,
        `표정만 다음과 같이 바꾸세요: ${expr.label} (${expr.hint}).`,
      )
    : pick(
        lang,
        `表情だけを次のように変更する：${expr.label}。`,
        `Change ONLY the facial expression to: ${expr.label}.`,
        `只把表情改为：${expr.label}。`,
        `只把表情改為：${expr.label}。`,
        `표정만 다음과 같이 바꾸세요: ${expr.label}.`,
      );

  const lines: string[] = [
    pick(
      lang,
      `参照画像の同じキャラクター（${characterName}）、髪型、服装、ポーズ、カメラ構図、照明、絵柄、背景をそのまま維持する。`,
      `Keep the exact same character (${characterName}), hairstyle, outfit, pose, camera framing, lighting, art style, and plain background from the reference image.`,
      `保持参考图中完全相同的角色（${characterName}）、发型、服装、姿势、镜头构图、光照、画风和背景。`,
      `保持參考圖中完全相同的角色（${characterName}）、髮型、服裝、姿勢、鏡頭構圖、光照、畫風和背景。`,
      `참조 이미지의 같은 캐릭터(${characterName}), 머리 스타일, 의상, 포즈, 카메라 구도, 조명, 화풍, 배경을 그대로 유지하세요.`,
    ),
    exprLine,
    pick(
      lang,
      '服装・体型・背景を変更しないこと。',
      'Do not alter clothing, body proportions, or background.',
      '不要改动服装、身体比例或背景。',
      '不要改動服裝、身體比例或背景。',
      '의상, 신체 비율, 배경을 바꾸지 마세요.',
    ),
  ];

  const extra = (options.extraNotes ?? '').trim();
  if (extra) lines.push(extra);
  if (style) {
    lines.push(
      `${pick(lang, '絵柄', 'Style', '画风', '畫風', '화풍')}: ${style}`,
    );
  }
  const prefix = (options.promptPrefix ?? '').trim();
  const suffix = (options.promptSuffix ?? '').trim();
  if (prefix) {
    lines.push(
      `${pick(lang, '先頭固定プロンプト（原文保持）', 'Prompt prefix (verbatim)', '前置固定提示词（保持原文）', '前置固定提示詞（保持原文）', '앞 고정 프롬프트(원문 유지)')}: ${prefix}`,
    );
  }
  if (suffix) {
    lines.push(
      `${pick(lang, '末尾固定プロンプト（原文保持）', 'Prompt suffix (verbatim)', '后置固定提示词（保持原文）', '後置固定提示詞（保持原文）', '뒤 고정 프롬프트(원문 유지)')}: ${suffix}`,
    );
  }
  const modelTags = formatModelTags(options.modelTags);
  if (modelTags) {
    lines.push(
      `${pick(lang, 'モデルタグ（原文保持）', 'Model tags (verbatim)', '模型标签（保持原文）', '模型標籤（保持原文）', '모델 태그(원문 유지)')}: ${modelTags}`,
    );
  }
  const model = (options.model ?? '').trim();
  if (model) {
    lines.push(
      `${pick(lang, 'モデル（原文保持）', 'Model (verbatim)', '模型（保持原文）', '模型（保持原文）', '모델(원문 유지)')}: ${model}`,
    );
  }
  const negative = (options.negativePrompt ?? '').trim();
  if (negative) {
    lines.push(
      `${pick(lang, '除外・ネガティブ（原文保持）', 'Avoid / negative (verbatim)', '排除・负面（保持原文）', '排除・負面（保持原文）', '제외·네거티브(원문 유지)')}: ${negative}`,
    );
  }
  const authorText = (options.authorText ?? '').trim();
  if (authorText) {
    lines.push(
      `${pick(lang, '作者テキスト（原文保持）', 'Author text (verbatim)', '作者文本（保持原文）', '作者文字（保持原文）', '작성자 텍스트(원문 유지)')}: ${authorText}`,
    );
  }

  const dims = resolveExternalSourceDimensions(options);
  if(options.keepDimensions!==false) lines.push(variantDimensionsInstruction(lang, dims));

  const mode = resolveVariantBackgroundMode(options);
  const requestedFormat = normalizeExternalArtFormat(options.outputFormat ?? options.format);
  const outputFormat = mode.startsWith('alpha') ? alphaCapableFormat(requestedFormat) : requestedFormat;
  if(options.includeAlphaInstruction!==false) lines.push(variantBackgroundInstruction(lang, mode, outputFormat));

  lines.push(variantReferenceLine(lang, options));

  const outputName =
    (outputNameOverride ?? options.outputName ?? '').trim() ||
    buildExternalArtOutputName({
      actorId: options.actorId,
      expressionKey: expr.key,
      format: outputFormat,
      preserveAlpha: mode.startsWith('alpha') ? true : undefined,
      targetBackground: options.outputBackground,
    });
  lines.push(outputLine(lang, outputName));

  return lines.join('\n');
}

/**
 * Build the external-assistant prompt for ONE expression variant.
 * Source dimensions are resolved dynamically from sourceWidth/sourceHeight,
 * sourceDimensions, or sourceSize; source background/alpha treatment is
 * explicit (white vs alpha) and never uses a checkerboard.
 */
export function buildExternalExpressionVariantPrompt(
  options: ExternalExpressionVariantPromptOptions,
): string {
  return buildVariantPromptBody(options);
}

export const buildExpressionVariantExternalPrompt = buildExternalExpressionVariantPrompt;

export type ExternalExpressionVariantsPromptOptions = Omit<
  ExternalExpressionVariantPromptOptions,
  'expression' | 'expressionKey' | 'expressionLabelJa' | 'expressionLabel' | 'expressionHint'
> & {
  /** Explicit variant list; when omitted, `expressionKeys` or all presets are used. */
  expressions?: ReadonlyArray<ExternalExpressionSpec>;
  expressionKeys?: ReadonlyArray<string>;
  selectedExpressionKeys?: ReadonlyArray<string>;
};

function resolveBatchExpressions(
  options: ExternalExpressionVariantsPromptOptions,
): ExternalExpressionSpec[] {
  if (options.expressions && options.expressions.length > 0) {
    return options.expressions.map((e) => ({ ...e }));
  }
  const keys = options.expressionKeys ?? options.selectedExpressionKeys;
  if (keys && keys.length > 0) {
    return keys.map((key) => {
      const preset = EXTERNAL_EXPRESSION_PRESETS.find((p) => p.key === key);
      return {
        key,
        labelJa: preset?.labelJa ?? key,
        promptHint: preset?.promptHint ?? '',
      };
    });
  }
  return EXTERNAL_EXPRESSION_PRESETS.map((p) => ({ ...p }));
}

/**
 * Build a batch of expression variant prompts in the legacy copy format:
 * `=== labelJa (key) ===\n<prompt>` sections joined by a blank line, with a
 * distinct deterministic output file name per variant.
 */
export function buildExternalExpressionVariantsPrompt(
  options: ExternalExpressionVariantsPromptOptions,
): string {
  const specs = resolveBatchExpressions(options);
  return specs
    .map((spec) => {
      const label = spec.label ?? spec.labelJa ?? spec.key;
      const single: ExternalExpressionVariantPromptOptions = {
        ...options,
        expression: spec,
      };
      const prompt = buildVariantPromptBody(single);
      return `=== ${label} (${spec.key}) ===\n${prompt}`;
    })
    .join('\n\n');
}

export const buildExpressionVariantsExternalPrompt = buildExternalExpressionVariantsPrompt;
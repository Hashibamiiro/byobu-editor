import { facePartName, facesAmong, overlayName, type OverlayState } from '../core/faceParts';
import React, { useEffect, useRef, useState } from 'react';
import { useViewerStore } from '../store/useViewerStore';
import { ttsClient } from '../core/ttsClient';
import { generateActorId, guessExpressionFromFileName, guessOverlay } from '../core/castManager';
import { t } from '../i18n/runtime';
import type { NewWorkInput } from '../core/newWork';

export type PendingImageAsset = {
  name: string;
  blob: Blob;
  mime?: string;
};

type BgItem = {
  file: File;
  previewUrl: string;
};

const OVERLAY: Record<OverlayState, string> = { half: 'まばたき（半分閉じた目）', closed: 'まばたき（閉じた目）', slight: '口（少し開く）', open: '口（開く）', round: '口（すぼめる）' };
type SpriteItem = {
  id: string;
  file: File;
  previewUrl: string;
  expression: string;
  /** Eyes for the expression of this name. */
  /** Eyes or a mouth to be laid over its expression. */
  blink?: OverlayState;
  /** Whether it is laid over the usual picture; undefined: told from what is painted. */
  lay?: boolean;
};

const MAX_IMAGE_BYTES = 128 * 1024 * 1024; // 128MB
const ACCEPTED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif']);
const ACCEPTED_EXT = /\.(png|jpe?g|webp|avif)$/i;
const GENERIC_EXPRESSION_NAMES = new Set([
  'image', 'img', 'pic', 'picture', 'photo', 'untitled',
  'download', 'screenshot', 'file', 'icon', 'avatar',
]);

function validateImageFile(file: File): string | null {
  const mimeOk = file.type ? ACCEPTED_MIME.has(file.type.toLowerCase()) : false;
  const extOk = ACCEPTED_EXT.test(file.name);
  if (!mimeOk && !(file.type === '' && extOk)) {
    return `${file.name}: PNG / JPEG / WebP / AVIF 形式の画像のみ登録できます。`;
  }
  if (file.size <= 0) {
    return `${file.name}: 空のファイルは登録できません。`;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return `${file.name}: ファイルサイズが上限（128MB）を超えています。`;
  }
  return null;
}

function inferImageMime(file: File): string {
  if (file.type && ACCEPTED_MIME.has(file.type.toLowerCase())) return file.type.toLowerCase();
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'image/png';
}

function imageExtFromFile(file: File): string {
  const m = file.name.match(/\.(png|jpe?g|webp|avif)$/i);
  if (m) return m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
  if (file.type === 'image/jpeg') return 'jpg';
  if (file.type === 'image/webp') return 'webp';
  if (file.type === 'image/avif') return 'avif';
  return 'png';
}

function sanitizeAsciiSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24);
}

function sanitizeAssetName(rawName: string, fallbackBase: string): string {
  const base = rawName.replace(/^.*[\\/]/, '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').trim();
  if (base) return base;
  return `${fallbackBase}.png`;
}

function allocateAssetName(used: Set<string>, rawName: string, fallbackBase: string): string {
  const clean = sanitizeAssetName(rawName, fallbackBase);
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';
  let n = 2;
  while (used.has(`${stem}_${n}${ext}`)) n++;
  const candidate = `${stem}_${n}${ext}`;
  used.add(candidate);
  return candidate;
}

function inferSpriteExpression(
  fileName: string,
  actorHint: string,
  isSingleFirst: boolean,
  usedExpressions: Set<string>,
): string {
  let guessed = guessExpressionFromFileName(fileName, actorHint).trim();
  if (
    !guessed ||
    (isSingleFirst && GENERIC_EXPRESSION_NAMES.has(guessed.toLowerCase()))
  ) {
    guessed = 'normal';
  }
  if (!usedExpressions.has(guessed)) {
    usedExpressions.add(guessed);
    return guessed;
  }
  let n = 2;
  while (usedExpressions.has(`${guessed}_${n}`)) n++;
  const unique = `${guessed}_${n}`;
  usedExpressions.add(unique);
  return unique;
}

const fieldLabelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: 13,
  fontWeight: 700,
  color: 'var(--fuf-text)',
  marginBottom: 6,
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  minHeight: 44,
  padding: '10px 12px',
  borderRadius: 8,
  border: '1px solid var(--fuf-border)',
  background: 'var(--fuf-bg)',
  color: 'var(--fuf-text)',
  fontSize: 14,
  boxSizing: 'border-box',
};

const sectionCardStyle: React.CSSProperties = {
  background: 'var(--fuf-surface2)',
  border: '1px solid var(--fuf-border)',
  borderRadius: 10,
  padding: 12,
  display: 'flex',
  flexDirection: 'column',
  gap: 10,
};

const dropZoneBaseStyle: React.CSSProperties = {
  border: '2px dashed var(--fuf-border)',
  borderRadius: 10,
  padding: '14px 12px',
  minHeight: 44,
  textAlign: 'center',
  cursor: 'pointer',
  background: 'var(--fuf-bg)',
  color: 'var(--fuf-prose)',
  fontSize: 12.5,
  transition: 'border-color 120ms ease, background 120ms ease',
};

export const NewWorkModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const createNewWork = useViewerStore((s) => s.createNewWork);

  const [title, setTitle] = useState('');
  const [firstLineText, setFirstLineText] = useState('');
  const [bgItem, setBgItem] = useState<BgItem | null>(null);
  const [bgDragging, setBgDragging] = useState(false);

  const [hasCharacter, setHasCharacter] = useState(true);
  const [charName, setCharName] = useState('');
  const [charSlug, setCharSlug] = useState('');
  const [charVoice, setCharVoice] = useState('');
  const [voices, setVoices] = useState<string[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesLoaded, setVoicesLoaded] = useState(false);

  const [sprites, setSprites] = useState<SpriteItem[]>([]);
  const [spriteDragging, setSpriteDragging] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const bgInputRef = useRef<HTMLInputElement>(null);
  const spriteInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const spriteIdSeq = useRef(0);
  const urlsRef = useRef<Set<string>>(new Set());
  const voiceReqGenRef = useRef(0);
  const voiceCancelRef = useRef<(() => void) | null>(null);

  const createTrackedUrl = (blob: Blob): string => {
    const url = URL.createObjectURL(blob);
    urlsRef.current.add(url);
    return url;
  };

  const revokeTrackedUrl = (url: string | undefined) => {
    if (!url) return;
    urlsRef.current.delete(url);
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    titleInputRef.current?.focus();
    return () => {
      voiceCancelRef.current?.();
      voiceReqGenRef.current += 1;
      for (const url of urlsRef.current) URL.revokeObjectURL(url);
      urlsRef.current.clear();
    };
  }, []);

  // Fetch TTS voices ONLY on explicit user gesture (respects LNA policy)
  const reloadVoices = () => {
    voiceCancelRef.current?.();
    const reqGen = ++voiceReqGenRef.current;
    let alive = true;
    voiceCancelRef.current = () => {
      alive = false;
    };
    setVoicesLoading(true);
    Promise.resolve()
      .then(() => (typeof ttsClient.listVoices === 'function' ? ttsClient.listVoices() : []))
      .then((list) => {
        if (!alive || voiceReqGenRef.current !== reqGen) return;
        setVoices(
          Array.isArray(list)
            ? list.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            : [],
        );
        setVoicesLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setVoices([]);
      })
      .finally(() => {
        if (alive && voiceReqGenRef.current === reqGen) {
          setVoicesLoading(false);
          setVoicesLoaded(true);
        }
      });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, onClose]);

  const handleBgFiles = (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    const err = validateImageFile(file);
    if (err) {
      setError(err);
      return;
    }
    setError('');
    setBgItem((prev) => {
      revokeTrackedUrl(prev?.previewUrl);
      return { file, previewUrl: createTrackedUrl(file) };
    });
  };

  const removeBg = () => {
    setBgItem((prev) => {
      revokeTrackedUrl(prev?.previewUrl);
      return null;
    });
  };

  const handleSpriteFiles = (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const incoming = Array.from(files);
    const valid: File[] = [];
    const errors: string[] = [];
    for (const file of incoming) {
      const err = validateImageFile(file);
      if (err) {
        errors.push(err);
      } else {
        valid.push(file);
      }
    }
    if (valid.length === 0) {
      setError(errors[0] || '立ち絵画像は PNG / JPEG / WebP / AVIF 形式に対応しています。');
      return;
    }
    if (errors.length > 0) {
      setError(errors.join(' '));
    } else {
      setError('');
    }
    setSprites((prev) => {
      const usedExprs = new Set(prev.map((s) => s.expression.trim()).filter(Boolean));
      const isSingleFirst = prev.length === 0 && valid.length === 1;
      const actorHint = sanitizeAsciiSlug(charSlug) || charName;
      const added: SpriteItem[] = valid.map((file, idx) => {
        const eyes = guessOverlay(file.name, actorHint);
        return {
          id: `sp_${++spriteIdSeq.current}`,
          file,
          previewUrl: createTrackedUrl(file),
          expression: eyes?.expression ?? inferSpriteExpression(file.name, actorHint, isSingleFirst && idx === 0, usedExprs),
          blink: eyes?.state,
        };
      });
      const hasNormal =
        prev.some((s) => !s.blink && s.expression.trim() === 'normal') ||
        added.some((s) => !s.blink && s.expression.trim() === 'normal');
      const first = added.findIndex((s) => !s.blink);
      if (!hasNormal && first >= 0) {
        added[first] = { ...added[first], expression: 'normal' };
      }
      return [...prev, ...added];
    });
  };

  const updateSpriteExpression = (id: string, nextExpr: string) => {
    setSprites((prev) =>
      prev.map((item) => (item.id === id ? { ...item, expression: nextExpr } : item)),
    );
  };

  const removeSprite = (id: string) => {
    setSprites((prev) => {
      const target = prev.find((item) => item.id === id);
      revokeTrackedUrl(target?.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const canSubmit = !busy && title.trim().length > 0 && firstLineText.trim().length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;

    const trimmedTitle = title.trim();
    const trimmedLine = firstLineText.trim();
    const trimmedCharName = charName.trim();
    const trimmedVoice = charVoice.trim();

    if (hasCharacter && !trimmedCharName && (sprites.length > 0 || trimmedVoice)) {
      setError('最初の人物を登録する場合は、人物名を入力してください（地の文のみにする場合はチェックを外してください）。');
      return;
    }

    if (bgItem) {
      const bgErr = validateImageFile(bgItem.file);
      if (bgErr) {
        setError(bgErr);
        return;
      }
    }

    if (hasCharacter && trimmedCharName) {
      const seenExprs = new Set<string>();
      for (const sp of sprites) {
        const spErr = validateImageFile(sp.file);
        if (spErr) {
          setError(spErr);
          return;
        }
        const exprKey = sp.expression.trim() || 'normal';
        const place = sp.blink ? `${exprKey}\n${sp.blink}` : exprKey;
        if (sp.blink && !sprites.some((x) => !x.blink && (x.expression.trim() || 'normal') === exprKey)) {
          setError(t(OVERLAY[sp.blink].startsWith('口') ? '口の差分「{0}」を重ねる表情「{1}」がありません。表情名を合わせるか、差分を取り消してください。' : 'まばたき差分「{0}」を重ねる表情「{1}」がありません。表情名を合わせるか、差分を取り消してください。', [sp.file.name, exprKey]));
          return;
        }
        if (seenExprs.has(place)) {
          setError(`表情名「${exprKey}」が重複しています。別の名前にしてください。`);
          return;
        }
        seenExprs.add(place);
      }
    }

    setBusy(true);
    setError('');

    try {
      const usedAssetNames = new Set<string>();
      const assets: PendingImageAsset[] = [];

      let bgAssetName: string | undefined;
      if (bgItem) {
        bgAssetName = allocateAssetName(usedAssetNames, bgItem.file.name, 'bg');
        assets.push({
          name: bgAssetName,
          blob: bgItem.file,
          mime: inferImageMime(bgItem.file),
        });
      }

      let character: NewWorkInput['character'] = null;
      if (hasCharacter && trimmedCharName) {
        const cleanSlug = sanitizeAsciiSlug(charSlug);
        const actorSlugPrefix = cleanSlug || generateActorId(undefined, trimmedCharName);
        const expressions: Record<string, string> = {};
        const pictures = sprites.filter((sp) => !sp.blink), eyes: string[] = [];
        const normal = pictures.find((sp) => (sp.expression.trim() || 'normal') === 'normal') ?? pictures[0];
        const { faces: faceOnly, broken } = await facesAmong(normal?.file, pictures.filter((sp) => sp !== normal));
        if (broken.length) throw Error(t('画像として読み込めませんでした：{0}', [broken.join('、')]));
        for (const sp of pictures) {
          const exprKey = sp.expression.trim() || 'normal';
          const ext = imageExtFromFile(sp.file);
          const cleanExpr = sp === normal && faceOnly.size ? 'normal' : exprKey.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'normal';
          const preferredName = faceOnly.has(sp) ? facePartName(`${actorSlugPrefix}_standing_normal`, exprKey, ext) : `${actorSlugPrefix}_standing_${cleanExpr}.${ext}`;
          const assetName = allocateAssetName(usedAssetNames, preferredName, `${actorSlugPrefix}_standing_${cleanExpr}`);
          assets.push({
            name: assetName,
            blob: sp.file,
            mime: inferImageMime(sp.file),
          });
          expressions[exprKey] = assetName;
        }
        for (const sp of sprites) {
          if (!sp.blink) continue;
          const eyeName = allocateAssetName(usedAssetNames, overlayName(expressions[sp.expression.trim() || 'normal'], sp.blink, imageExtFromFile(sp.file)), 'blink');
          assets.push({ name: eyeName, blob: sp.file, mime: inferImageMime(sp.file) });
          eyes.push(eyeName);
        }
        character = {
          id: cleanSlug || undefined,
          name: trimmedCharName,
          voice: trimmedVoice || undefined,
          expressions: Object.keys(expressions).length > 0 ? expressions : undefined,
          ...(eyes.length ? { faces: eyes } : {}),
        };
      }

      const input: NewWorkInput = {
        title: trimmedTitle,
        firstLineText: trimmedLine,
        bgAsset: bgAssetName,
        character,
      };

      await createNewWork(input, assets);
      onClose();
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : '作品の作成に失敗しました。');
    } finally {
      setBusy(false);
    }
  };

  const selectedVoiceValue = voices.includes(charVoice) ? charVoice : '';

  return (
    <div
      data-new-work-backdrop
      onClick={() => {
        if (!busy) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0, 0, 0, 0.58)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 14,
        boxSizing: 'border-box',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-work-modal-title"
        data-new-work-modal
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 560,
          maxHeight: '90dvh',
          display: 'flex',
          flexDirection: 'column',
          background: 'var(--fuf-surface)',
          color: 'var(--fuf-text)',
          border: '1px solid var(--fuf-border)',
          borderRadius: 14,
          boxShadow: '0 16px 48px rgba(0, 0, 0, 0.4)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            padding: '12px 16px',
            borderBottom: '1px solid var(--fuf-border)',
            flexShrink: 0,
          }}
        >
          <h2
            id="new-work-modal-title"
            style={{ margin: 0, fontSize: 17, fontWeight: 700, color: 'var(--fuf-accent)' }}
          >
            新しい作品をつくる
          </h2>
          <button
            type="button"
            disabled={busy}
            aria-label="閉じる"
            onClick={onClose}
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 8,
              border: '1px solid var(--fuf-border)',
              background: 'transparent',
              color: 'var(--fuf-text)',
              fontSize: 16,
              cursor: busy ? 'not-allowed' : 'pointer',
            }}
          >
            ✕
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}
        >
          <div
            style={{
              flex: 1,
              overflowY: 'auto',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 16,
            }}
          >
            {/* Work Title */}
            <div>
              <label htmlFor="new-work-title" style={fieldLabelStyle}>
                作品タイトル <span style={{ color: 'var(--fuf-accent)', fontSize: 11.5 }}>*必須</span>
              </label>
              <input
                ref={titleInputRef}
                id="new-work-title"
                data-new-work-title
                type="text"
                required
                disabled={busy}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例：朝の時計塔"
                style={inputStyle}
              />
            </div>

            {/* Background Image (Optional) */}
            <div style={sectionCardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ fontSize: 13, fontWeight: 700 }}>背景画像（任意）</span>
                {bgItem ? (
                  <button
                    type="button"
                    disabled={busy}
                    data-new-work-bg-remove
                    onClick={removeBg}
                    style={{
                      minHeight: 44,
                      padding: '6px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--fuf-border)',
                      background: 'transparent',
                      color: 'var(--fuf-prose)',
                      fontSize: 12.5,
                      cursor: busy ? 'not-allowed' : 'pointer',
                    }}
                  >
                    削除
                  </button>
                ) : null}
              </div>

              <input
                ref={bgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/avif"
                disabled={busy}
                style={{ display: 'none' }}
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : null;
                  e.target.value = '';
                  if (files && !busy) handleBgFiles(files);
                }}
              />

              {bgItem ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <img
                    src={bgItem.previewUrl}
                    alt="背景プレビュー"
                    style={{
                      width: 96,
                      height: 60,
                      objectFit: 'cover',
                      borderRadius: 8,
                      border: '1px solid var(--fuf-border)',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      <span data-i18n-ignore>{bgItem.file.name}</span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => bgInputRef.current?.click()}
                      style={{
                        marginTop: 6,
                        minHeight: 44,
                        padding: '6px 12px',
                        borderRadius: 8,
                        border: '1px solid var(--fuf-border)',
                        background: 'var(--fuf-bg)',
                        color: 'var(--fuf-text)',
                        fontSize: 12,
                        cursor: busy ? 'not-allowed' : 'pointer',
                      }}
                    >
                      画像を変更
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={busy ? -1 : 0}
                  aria-label="背景画像を選択またはドロップ"
                  data-new-work-bg-drop
                  onDragOver={(e) => {
                    e.preventDefault();
                    setBgDragging(true);
                  }}
                  onDragLeave={() => setBgDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setBgDragging(false);
                    if (!busy) handleBgFiles(e.dataTransfer.files);
                  }}
                  onKeyDown={(e) => {
                    if (busy || e.repeat || e.nativeEvent.isComposing || !['Enter', ' '].includes(e.key)) return;
                    e.preventDefault();
                    bgInputRef.current?.click();
                  }}
                  onClick={() => {
                    if (!busy) bgInputRef.current?.click();
                  }}
                  style={{
                    ...dropZoneBaseStyle,
                    borderColor: bgDragging ? 'var(--fuf-accent)' : 'var(--fuf-border)',
                    background: bgDragging ? 'var(--fuf-surface)' : 'var(--fuf-bg)',
                  }}
                >
                  PNG / JPEG / WebP / AVIF をドロップ、またはタップして選択
                </div>
              )}
            </div>

            {/* First Character (Optional) */}
            <div style={sectionCardStyle}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  minHeight: 44,
                  cursor: busy ? 'not-allowed' : 'pointer',
                  fontSize: 13.5,
                  fontWeight: 700,
                }}
              >
                <input
                  type="checkbox"
                  data-new-work-has-character
                  checked={hasCharacter}
                  disabled={busy}
                  onChange={(e) => setHasCharacter(e.target.checked)}
                  style={{ width: 20, height: 20, accentColor: 'var(--fuf-accent)' }}
                />
                <span>最初の人物を登録する</span>
              </label>

              {!hasCharacter ? (
                <div style={{ fontSize: 12, color: 'var(--fuf-prose)', lineHeight: 1.5 }}>
                  OFF にすると、地の文のみ（または背景画像のみ）の作品として作成します。人物はあとから追加できます。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {/* Character Name */}
                  <div>
                    <label htmlFor="new-work-char-name" style={fieldLabelStyle}>
                      人物名
                    </label>
                    <input
                      id="new-work-char-name"
                      data-new-work-char-name
                      type="text"
                      disabled={busy}
                      value={charName}
                      onChange={(e) => setCharName(e.target.value)}
                      placeholder="例：ヤンタリ"
                      style={inputStyle}
                    />
                  </div>

                  {/* Optional ASCII Slug */}
                  <div>
                    <label htmlFor="new-work-char-slug" style={fieldLabelStyle}>
                      ファイル名用の英字名（任意）
                    </label>
                    <input
                      id="new-work-char-slug"
                      data-actor-slug
                      type="text"
                      disabled={busy}
                      value={charSlug}
                      onChange={(e) => setCharSlug(e.target.value)}
                      placeholder={`例：yantar, robbia（未入力時: ${generateActorId(undefined, charName.trim() || 'actor')}）`}
                      style={inputStyle}
                    />
                    <div style={{ marginTop: 4, fontSize: 12, color: 'var(--fuf-prose)', lineHeight: 1.5 }}>
                      立ち絵画像の保存名（例: yantar_standing_normal.png）に使われます。空欄でも自動生成されます。
                    </div>
                  </div>

                  {/* Voice (Dropdown + Free Input) */}
                  <div>
                    <label htmlFor="new-work-voice-input" style={fieldLabelStyle}>
                      声（TTS voice ID）
                    </label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <select
                          aria-label="利用可能な声から選択"
                          data-new-work-voice-select
                          disabled={busy}
                          value={selectedVoiceValue}
                          onChange={(e) => {
                            if (e.target.value) setCharVoice(e.target.value);
                          }}
                          style={{ ...inputStyle, flex: '1 1 200px', width: 'auto' }}
                        >
                          <option value="">
                            {voicesLoading
                              ? '声の一覧を取得中…'
                              : voices.length > 0
                                ? '一覧から選ぶ（または下で直接入力）'
                                : voicesLoaded
                                  ? 'サーバーの声一覧を取得できません（下で直接入力可）'
                                  : '「声一覧を取得」で候補を読み込み（直接入力可）'}
                          </option>
                          {voices.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busy || voicesLoading}
                          data-new-work-voice-refresh
                          onClick={reloadVoices}
                          style={{
                            minHeight: 44,
                            padding: '8px 12px',
                            borderRadius: 8,
                            border: '1px solid var(--fuf-border)',
                            background: 'var(--fuf-bg)',
                            color: 'var(--fuf-text)',
                            fontSize: 13,
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            cursor: busy || voicesLoading ? 'not-allowed' : 'pointer',
                          }}
                        >
                          {voicesLoading ? '取得中…' : voicesLoaded ? '再取得' : '声一覧を取得'}
                        </button>
                      </div>
                      <input
                        id="new-work-voice-input"
                        data-new-work-voice-input
                        type="text"
                        disabled={busy}
                        value={charVoice}
                        onChange={(e) => setCharVoice(e.target.value)}
                        placeholder="例：yantar（未設定のままでも作成可）"
                        style={inputStyle}
                      />
                    </div>
                  </div>

                  {/* Character Sprites (Optional, Multiple) */}
                  <div>
                    <span style={fieldLabelStyle}>立ち絵（任意・複数可）</span>
                    <input
                      ref={spriteInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/avif"
                      multiple
                      disabled={busy}
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const files = e.target.files ? Array.from(e.target.files) : null;
                        e.target.value = '';
                        if (files && !busy) handleSpriteFiles(files);
                      }}
                    />
                    <div
                      role="button"
                      tabIndex={busy ? -1 : 0}
                      aria-label="立ち絵画像を選択またはドロップ"
                      data-new-work-sprite-drop
                      onDragOver={(e) => {
                        e.preventDefault();
                        setSpriteDragging(true);
                      }}
                      onDragLeave={() => setSpriteDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setSpriteDragging(false);
                        if (!busy) handleSpriteFiles(e.dataTransfer.files);
                      }}
                      onKeyDown={(e) => {
                        if (busy || e.repeat || e.nativeEvent.isComposing || !['Enter', ' '].includes(e.key)) return;
                        e.preventDefault();
                        spriteInputRef.current?.click();
                      }}
                      onClick={() => {
                        if (!busy) spriteInputRef.current?.click();
                      }}
                      style={{
                        ...dropZoneBaseStyle,
                        borderColor: spriteDragging ? 'var(--fuf-accent)' : 'var(--fuf-border)',
                        background: spriteDragging ? 'var(--fuf-surface)' : 'var(--fuf-bg)',
                      }}
                    >
                      立ち絵（PNG / JPEG / WebP / AVIF）を1枚以上ドロップ、またはタップして追加
                    </div>
                    <p
                      data-new-work-normal-hint
                      style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fuf-prose)', lineHeight: 1.5 }}
                    >
                      「normal」が基本立ち絵になります。画像名に normal がなくても、最初の1枚が自動で normal になります。
                    </p>

                    {sprites.length > 0 ? (
                      <div
                        data-new-work-sprite-list
                        style={{
                          marginTop: 10,
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                          gap: 8,
                        }}
                      >
                        {sprites.map((sp) => (
                          <div
                            key={sp.id}
                            style={{
                              background: 'var(--fuf-bg)',
                              border: '1px solid var(--fuf-border)',
                              borderRadius: 8,
                              padding: 8,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 6,
                            }}
                          >
                            <div style={{ position: 'relative', height: 84, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
                              <img
                                src={sp.previewUrl}
                                data-i18n-ignore alt={sp.expression || sp.file.name}
                                style={{
                                  maxWidth: '100%',
                                  maxHeight: '100%',
                                  objectFit: 'contain',
                                  borderRadius: 4,
                                }}
                              />
                              <button
                                type="button"
                                disabled={busy}
                                aria-label={`${sp.expression || sp.file.name} を削除`}
                                onClick={() => removeSprite(sp.id)}
                                style={{
                                  position: 'absolute',
                                  top: -4,
                                  right: -4,
                                  minWidth: 32,
                                  minHeight: 32,
                                  borderRadius: '50%',
                                  border: '1px solid var(--fuf-border)',
                                  background: 'var(--fuf-surface)',
                                  color: 'var(--fuf-text)',
                                  fontSize: 12,
                                  cursor: busy ? 'not-allowed' : 'pointer',
                                }}
                              >
                                ✕
                              </button>
                            </div>
                            <input
                              type="text"
                              aria-label="表情名"
                              data-new-work-expr-input
                              disabled={busy}
                              value={sp.expression}
                              onChange={(e) => updateSpriteExpression(sp.id, e.target.value)}
                              placeholder="normal"
                              style={{
                                ...inputStyle,
                                minHeight: 40,
                                padding: '6px 8px',
                                fontSize: 12.5,
                              }}
                            />
                            {sp.blink ? <small data-new-work-blink={sp.blink}>{OVERLAY[sp.blink]}</small>
                              : (sp.expression.trim() || 'normal') === 'normal' ? null : (
                                <select data-new-work-lay aria-label="画像の種類" disabled={busy} style={{ width: '100%', fontSize: 12 }} value={sp.lay === undefined ? '' : sp.lay ? 'face' : 'whole'}
                                  onChange={(e) => { const lay = e.target.value ? e.target.value === 'face' : undefined; setSprites((prev) => prev.map((x) => (x.id === sp.id ? { ...x, lay } : x))); }}>
                                  <option value="">自動で見分ける</option>
                                  <option value="face">顔だけの差分（立ち絵に重ねる）</option>
                                  <option value="whole">1枚の立ち絵</option>
                                </select>
                              )}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </div>

            {/* First Line Text */}
            <div>
              <label htmlFor="new-work-first-line" style={fieldLabelStyle}>
                最初の1行（本文） <span style={{ color: 'var(--fuf-accent)', fontSize: 11.5 }}>*必須</span>
              </label>
              <textarea
                id="new-work-first-line"
                data-new-work-first-line
                required
                disabled={busy}
                rows={3}
                value={firstLineText}
                onChange={(e) => setFirstLineText(e.target.value)}
                placeholder="例：時計塔の針が、六時の一分前で止まっていた。"
                style={{
                  ...inputStyle,
                  minHeight: 88,
                  resize: 'vertical',
                  lineHeight: 1.6,
                  fontFamily: 'inherit',
                }}
              />
            </div>

            {error ? (
              <div
                role="alert"
                data-new-work-error
                style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: 'rgba(220, 60, 60, 0.15)',
                  border: '1px solid rgba(220, 60, 60, 0.5)',
                  color: 'color-mix(in srgb, var(--fuf-text) 70%, red)',
                  fontSize: 12.5,
                  lineHeight: 1.5,
                }}
              >
                {error}
              </div>
            ) : null}
          </div>

          {/* Footer */}
          <div
            style={{
              display: 'flex',
              justifyContent: 'flex-end',
              gap: 10,
              padding: '12px 16px',
              borderTop: '1px solid var(--fuf-border)',
              background: 'var(--fuf-surface)',
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              style={{
                minHeight: 44,
                padding: '10px 16px',
                borderRadius: 8,
                border: '1px solid var(--fuf-border)',
                background: 'transparent',
                color: 'var(--fuf-text)',
                fontSize: 13.5,
                fontWeight: 600,
                cursor: busy ? 'not-allowed' : 'pointer',
              }}
            >
              キャンセル
            </button>
            <button
              type="submit"
              data-new-work-submit
              disabled={!canSubmit}
              style={{
                minHeight: 44,
                padding: '10px 18px',
                borderRadius: 8,
                border: '1px solid var(--fuf-accent)',
                background: canSubmit ? 'var(--fuf-accent)' : 'var(--fuf-surface2)',
                color: canSubmit ? 'var(--fuf-bg)' : 'var(--fuf-prose)',
                fontSize: 13.5,
                fontWeight: 700,
                cursor: canSubmit ? 'pointer' : 'not-allowed',
                opacity: canSubmit ? 1 : 0.65,
              }}
            >
              {busy ? '作成中…' : '作品を作成して開く'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
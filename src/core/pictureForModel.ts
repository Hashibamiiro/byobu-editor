/** A picture small enough to be sent to a model, and without what the file says about where it comes from. */
export async function pictureForModel(blob: Blob, longest = 1280): Promise<string> {
  let picture: ImageBitmap;
  try { picture = await createImageBitmap(blob); } catch { throw Error('画像を読み込めませんでした。PNG / JPEG / WebP / AVIF の画像を選んでください。'); }
  try {
    const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const g = canvas.getContext('2d');
    if (!g) throw Error('画像を縮小できませんでした。');
    // JPEG has no transparency; black would swallow dark hair.
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.imageSmoothingQuality = 'high';
    g.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally { picture.close(); }
}

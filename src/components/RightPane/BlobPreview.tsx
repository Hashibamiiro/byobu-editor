import {useEffect, useState} from 'react';
import { ttsClient } from '../../core/ttsClient';

type Props = {name: string; mime: string; blob: Blob; close: () => void};

/** Minimal image/audio preview used for live assets and trash entries. */
export function BlobPreview({name, mime, blob, close}: Props) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    setUrl('');
    const src = URL.createObjectURL(blob);
    if (mime.startsWith('image/')) {
      setUrl(src);
      return () => URL.revokeObjectURL(src);
    }
    let live = true;
    const audio = new Audio(src);
    audio.volume = 0.5;
    // Join the same foreground turn as chat, scene and take voices, but never
    // take that turn for an image. Cleanup must not cancel its successor.
    let owned = true;
    ttsClient.cancelTurn(true);
    const release = ttsClient.bindTurn({ onRelease: () => {
      if (live && owned) { owned = false; audio.pause(); close(); }
    } });
    const giveBack = () => { if (owned) { owned = false; release(); } };
    const fail = () => { if (live) { giveBack(); setFailed(true); } };
    const stop = () => { if (!live) return; giveBack(); audio.pause(); close(); };
    window.addEventListener('byobu-preview-request', stop);
    window.addEventListener('byobu-preview-stop', stop);
    audio.onended = stop;
    audio.onerror = fail;
    audio.play().catch(fail);
    return () => {
      live = false;
      giveBack();
      window.removeEventListener('byobu-preview-request', stop);
      window.removeEventListener('byobu-preview-stop', stop);
      audio.onended = audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(src);
    };
  }, [blob, mime, close]);
  if (failed) return <small role="alert">この素材をプレビューできません。</small>;
  return url
    ? <img alt={name} src={url} onError={() => setFailed(true)} style={{display: 'block', maxWidth: '100%', maxHeight: '24dvh', margin: 'auto'}} />
    : null;
}

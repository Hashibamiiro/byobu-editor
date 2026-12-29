import { ttsClient } from '../core/ttsClient';

// Players with the controls of the browser share the one voice of the app as well:
// started, they end what is speaking; whatever speaks next pauses them.
document.addEventListener('play', (e) => {
  const player = e.target;
  if (!(player instanceof HTMLAudioElement) || !player.controls) return;
  ttsClient.cancelTurn(true);
  const release = ttsClient.bindTurn({ onRelease: () => player.pause() });
  player.addEventListener('pause', release, { once: true });
}, true);

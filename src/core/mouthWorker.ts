import { listen } from './mouth.ts';

type Asked = { id: number; channels: Float32Array[]; sampleRate: number; seconds: number };
const here = self as unknown as { onmessage: ((e: MessageEvent<Asked>) => void) | null; postMessage: (message: unknown, transfer: Transferable[]) => void };
here.onmessage = ({ data: { id, channels, sampleRate, seconds } }) => {
  const speech = listen({ numberOfChannels: channels.length, sampleRate, duration: seconds, getChannelData: (c) => channels[c] }, 0, seconds);
  here.postMessage({ id, speech }, [speech.open.buffer, speech.dark.buffer, speech.hiss.buffer]);
};

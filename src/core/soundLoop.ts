import type { SoundTrack } from './sound.ts';

/**
 * Generated ambience usually starts and stops abruptly, so a plain loop clicks
 * or drops in level at every turn. The tail is blended into the head instead.
 */
const MAX_OVERLAP_SECONDS = 1.5;

/** Music is cut to bars; shortening it by the overlap would break the beat. */
export function smoothsLoop(track: SoundTrack): boolean {
  return track.loop && (track.smoothLoop ?? track.kind !== 'bgm');
}

export function loopOverlap(seconds: number): number {
  return Math.min(MAX_OVERLAP_SECONDS, seconds / 4);
}

type BufferConstructor = new (options: { numberOfChannels: number; length: number; sampleRate: number }) => AudioBuffer;

/** How alike the head and the tail are: 0 for noise, 1 for a steady tone. */
function likeness(input: Float32Array, first: number, tail: number, count: number): number {
  let both = 0, head = 0, end = 0;
  for (let i = 0; i < count; i += 1) {
    const a = input[first + i], b = input[tail + i];
    both += a * b; head += a * a; end += b * b;
  }
  return head > 0 && end > 0 ? Math.max(0, Math.min(1, both / Math.sqrt(head * end))) : 0;
}

/**
 * Copy of the [from, to] range (seconds) of `source` that repeats without a
 * seam: start at the returned `from`, then repeat [loopStart, loopEnd]. The last
 * samples fade into the head, so the jump lands where the blend has just arrived.
 * Equal-power curves keep noise steady; the gain takes back what alike sounds
 * would add on top of each other.
 */
export function smoothLoopBuffer(source: AudioBuffer, from: number, to: number, Buffer: BufferConstructor) {
  const rate = source.sampleRate;
  const first = Math.max(0, Math.round(from * rate));
  const last = Math.min(source.length, Math.round(to * rate));
  const length = last - first;
  const overlap = Math.floor(loopOverlap(length / rate) * rate);
  if (overlap < 2) return { buffer: source, from, loopStart: from, loopEnd: to };
  const buffer = new Buffer({ numberOfChannels: source.numberOfChannels, length, sampleRate: rate });
  for (let c = 0; c < source.numberOfChannels; c += 1) {
    const input = source.getChannelData(c);
    // An inverted channel must not cancel the positive overlap correlation of another.
    const alike = likeness(input, first, last - overlap, overlap);
    const output = buffer.getChannelData(c);
    output.set(input.subarray(first, last));
    for (let i = 0; i < overlap; i += 1) {
      const angle = ((i + 1) / overlap) * (Math.PI / 2);
      const out = Math.cos(angle), into = Math.sin(angle);
      const gain = 1 / Math.sqrt(1 + 2 * alike * out * into);
      output[length - overlap + i] = gain * (input[last - overlap + i] * out + input[first + i] * into);
    }
  }
  return { buffer, from: 0, loopStart: overlap / rate, loopEnd: length / rate };
}

import { readFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const RATE = 16000;

/** Reads a 16 kHz, 16-bit, mono WAV file as Float32 samples. */
export async function readWav(path) {
  const file = await readFile(path);
  if (file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  for (let at = 12; at + 8 <= file.length; ) {
    const name = file.toString('latin1', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    const body = at + 8;
    if (name === 'fmt ') {
      const [format, channels] = [file.readUInt16LE(body), file.readUInt16LE(body + 2)];
      const [rate, bits] = [file.readUInt32LE(body + 4), file.readUInt16LE(body + 14)];
      if (format !== 1 || channels !== 1 || rate !== RATE || bits !== 16) {
        throw new Error('The WAV file must be 16 kHz, 16-bit, mono');
      }
    } else if (name === 'data') {
      const samples = new Float32Array(Math.min(size, file.length - body) >> 1);
      for (let i = 0; i < samples.length; i++) samples[i] = file.readInt16LE(body + i * 2) / 32768;
      return samples;
    }
    at = body + size + (size % 2); // chunks are padded to an even length
  }
  throw new Error('The WAV file has no audio in it');
}

/** Yields audio at the speed somebody would speak it, like a microphone does. */
export async function* chunksInRealTime(samples, { signal, chunkSeconds = 0.1 } = {}) {
  const size = Math.round(RATE * chunkSeconds);
  const started = performance.now();
  for (let at = 0; at < samples.length; at += size) {
    if (signal?.aborted) return;
    yield samples.slice(at, at + size);
    const due = started + ((at + size) / RATE) * 1000;
    const wait = due - performance.now();
    if (wait > 0) await sleep(wait);
  }
}

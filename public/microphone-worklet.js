import { Resampler } from './resample.js';

const CHUNK = 1600; // a tenth of a second at 16 kHz

class MicrophoneTap extends AudioWorkletProcessor {
  resampler = new Resampler(sampleRate, 16000);
  chunk = new Int16Array(CHUNK);
  filled = 0;

  process([input]) {
    if (!input.length) return true;
    for (const sample of this.resampler.push(input[0])) {
      this.chunk[this.filled++] = sample;
      if (this.filled === CHUNK) {
        this.port.postMessage(this.chunk.buffer, [this.chunk.buffer]);
        this.chunk = new Int16Array(CHUNK);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('microphone-tap', MicrophoneTap);

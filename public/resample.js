// Microphones deliver 44,100 or 48,000 samples a second. The speech model wants
// 16,000. Each output sample is the average of the input it covers, which also
// softens the high frequencies that would otherwise fold back as noise.

export class Resampler {
  constructor(from, to) {
    this.step = from / to;
    this.left = this.step; // input still needed for the current output sample
    this.sum = 0;
  }

  /** Takes any amount of audio, returns 16-bit samples, keeps the remainder. */
  push(input) {
    const out = [];
    for (const sample of input) {
      let available = 1;
      while (available >= this.left) {
        this.sum += sample * this.left;
        available -= this.left;
        const value = Math.max(-1, Math.min(1, this.sum / this.step));
        out.push(Math.round(value * 32767));
        this.sum = 0;
        this.left = this.step;
      }
      this.sum += sample * available;
      this.left -= available;
    }
    return Int16Array.from(out);
  }
}

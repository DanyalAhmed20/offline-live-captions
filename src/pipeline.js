// One talk: audio in, captions in every language out.

import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';

export class Pipeline extends EventEmitter {
  #speech;
  #translator;
  #board;
  #targets;
  #language = null;
  // Starts at the clock, so ids keep growing after a restart. A phone that
  // reconnects asks for lines after the last id it saw.
  #lineId = Date.now();
  #talk = 0;
  #running = false;
  #queues = new Map(); // one per language, so lines never overtake each other

  constructor({ translator, board, targets, model, threads }) {
    super();
    this.#translator = translator;
    this.#board = board;
    this.#targets = targets;
    this.#speech = new Worker(new URL('./speech-worker.js', import.meta.url), {
      workerData: { model, threads },
    });
    this.#speech.setMaxListeners(20);
    this.#speech.on('error', (error) => this.emit('failed', error));
    this.#speech.on('message', (message) => this.#onSpeech(message));
  }

  async start(language) {
    if (this.#running) throw new Error('A talk is already running');
    this.#running = true;
    this.#talk++;
    this.#language = language;
    this.#board.clear();
    const heard = this.#reply('ready');
    this.#speech.postMessage({ type: 'start', language });
    try {
      await Promise.all([heard, this.#translator.prepare(language, this.#targets)]);
    } catch (error) {
      this.#running = false;
      throw error;
    }
  }

  /** `samples`: Float32Array, 16 kHz mono. */
  write(samples) {
    if (this.#running) this.#speech.postMessage({ type: 'audio', samples, at: Date.now() });
  }

  /** Finishes the last sentence, waits for its translations, then stops. */
  async stop() {
    if (!this.#running) return;
    const stopped = this.#reply('stopped');
    this.#speech.postMessage({ type: 'stop' });
    await stopped;
    await Promise.all(this.#queues.values());
    this.#running = false;
  }

  async close() {
    await this.#speech.terminate();
  }

  #reply(type) {
    return new Promise((resolve, reject) => {
      const listen = (message) => {
        if (message.type !== type) return;
        this.#speech.off('message', listen);
        this.#speech.off('error', reject);
        resolve();
      };
      this.#speech.on('message', listen);
      this.#speech.once('error', reject);
    });
  }

  #onSpeech(message) {
    if (message.type === 'partial') {
      this.#board.publishPartial(this.#language, message.text);
    } else if (message.type === 'final') {
      const id = ++this.#lineId;
      for (const lang of this.#targets) this.#caption(lang, id, message);
    }
  }

  #caption(lang, id, { text, endedAt }) {
    const talk = this.#talk;
    const from = this.#language;
    const translated =
      lang === from ? Promise.resolve(text) : this.#translator.translate(text, from, lang);

    const queued = (this.#queues.get(lang) ?? Promise.resolve()).then(async () => {
      try {
        const line = { id, text: await translated };
        if (talk !== this.#talk) return;
        this.#board.publish(lang, line);
        this.emit('shown', { lang, id, delayMs: Date.now() - endedAt });
      } catch (error) {
        // One language failing must not take the others with it.
        this.emit('problem', { lang, error });
      }
    });
    translated.catch(() => {});
    this.#queues.set(lang, queued);
  }
}

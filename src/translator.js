// Runs translation models as worker threads and chains them when a language
// needs two hops. Models load the first time somebody needs them.

import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { route } from './languages.js';

export class Translator {
  #root;
  #pairs;
  #models = new Map();

  constructor({ root, pairs }) {
    this.#root = root;
    this.#pairs = pairs;
  }

  #model(pair) {
    let model = this.#models.get(pair);
    if (model) return model;

    const worker = new Worker(new URL('./translate-worker.js', import.meta.url), {
      workerData: { modelDir: join(this.#root, `mt-${pair}`) },
    });
    const waiting = new Map();
    let nextId = 0;

    const ready = new Promise((resolve, reject) => {
      worker.on('message', (message) => {
        if (message.ready) return resolve();
        const job = waiting.get(message.id);
        waiting.delete(message.id);
        if (message.error) job.reject(new Error(message.error));
        else job.resolve(message.text);
      });
      worker.on('error', (error) => {
        this.#models.delete(pair); // the next request starts a fresh one
        for (const job of waiting.values()) job.reject(error);
        waiting.clear();
        reject(error);
      });
    });
    ready.catch(() => {});

    model = {
      worker,
      ready,
      run: async (text) => {
        await ready;
        return new Promise((resolve, reject) => {
          const id = nextId++;
          waiting.set(id, { resolve, reject });
          worker.postMessage({ id, text });
        });
      },
    };
    this.#models.set(pair, model);
    return model;
  }

  /** Loads the models for a talk up front, so the first sentence is not late. */
  async prepare(from, targets) {
    const pairs = new Set(targets.flatMap((to) => route(from, to, this.#pairs) ?? []));
    await Promise.all([...pairs].map((pair) => this.#model(pair).ready));
  }

  async translate(text, from, to) {
    const hops = route(from, to, this.#pairs);
    if (!hops) throw new Error(`No model for ${from} to ${to}`);
    let result = text;
    for (const pair of hops) result = await this.#model(pair).run(result);
    return result;
  }

  async close() {
    await Promise.all([...this.#models.values()].map(({ worker }) => worker.terminate()));
    this.#models.clear();
  }
}

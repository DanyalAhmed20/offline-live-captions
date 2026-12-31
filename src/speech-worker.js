// Turns audio into text, on its own thread, because recognition blocks.
//
//   in:  { type: 'start', language } | { type: 'audio', samples } | { type: 'stop' }
//   out: { type: 'partial', text } | { type: 'final', text, endedAt, audioSeconds, decodeMs }

import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';
import { cleanTranscript } from './text.js';

const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');

const RATE = 16000;
const WINDOW = 512; // samples per voice-detector step
const PAUSE = 0.45; // seconds of silence that end a sentence
const LEAD_IN = 0.6; // seconds kept from before speech was noticed
const PARTIAL_EVERY = 0.9; // seconds of new speech between live updates

const { model, threads } = workerData;

const vad = new sherpa.Vad(
  {
    sileroVad: {
      model: model.voiceDetector,
      threshold: 0.5,
      minSilenceDuration: PAUSE,
      minSpeechDuration: 0.25,
      maxSpeechDuration: 14,
      windowSize: WINDOW,
    },
    sampleRate: RATE,
    numThreads: 1,
  },
  60,
);

let recognizer = null;
let language = null;

let pending = new Float32Array(0); // audio not yet a full detector window
let leadIn = []; // the last windows of silence
let speech = []; // windows of the sentence being spoken
let sincePartial = 0; // seconds
let partialCost = 0; // seconds the last partial took
let newestAudioAt = 0;

function loadRecognizer(next) {
  if (recognizer && next === language) return;
  language = next;
  recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: {
        encoder: model.encoder,
        decoder: model.decoder,
        language,
        task: 'transcribe',
        tailPaddings: -1,
      },
      tokens: model.tokens,
      numThreads: threads,
      provider: 'cpu',
    },
  });
}

function transcribe(samples) {
  const started = performance.now();
  const stream = recognizer.createStream();
  // The default allows for English. Arabic takes far more tokens per second,
  // and a sentence that runs out of them is cut short.
  stream.setOption('max_tokens_per_second', '15');
  stream.acceptWaveform({ sampleRate: RATE, samples });
  recognizer.decode(stream);
  const text = cleanTranscript(recognizer.getResult(stream).text);
  return { text, decodeMs: performance.now() - started };
}

function concat(chunks) {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

function finishSegments() {
  while (!vad.isEmpty()) {
    vad.pop();
    // Our own copy, not the detector's: that one starts where it became sure
    // somebody was speaking, which cuts off a soft first word.
    const samples = concat(speech);
    speech = [];
    leadIn = [];
    sincePartial = 0;
    if (!samples.length) continue;
    // The detector needs the pause to notice the end, so the last word was earlier.
    const endedAt = newestAudioAt - PAUSE * 1000;
    const { text, decodeMs } = transcribe(samples);
    parentPort.postMessage(
      text
        ? { type: 'final', text, endedAt, audioSeconds: samples.length / RATE, decodeMs }
        : { type: 'partial', text: '' },
    );
  }
}

function feed(samples) {
  pending = concat([pending, samples]);
  let at = 0;
  for (; at + WINDOW <= pending.length; at += WINDOW) {
    const window = pending.slice(at, at + WINDOW);
    vad.acceptWaveform(window);
    if (vad.isDetected()) {
      if (!speech.length) speech = leadIn;
      speech.push(window);
      sincePartial += WINDOW / RATE;
    } else if (!speech.length) {
      leadIn.push(window);
      if (leadIn.length > (LEAD_IN * RATE) / WINDOW) leadIn.shift();
    }
    finishSegments();
    if (!vad.isDetected()) {
      speech = [];
      sincePartial = 0;
    }
  }
  pending = pending.slice(at);
}

function maybePartial() {
  // On a slow machine partials back off, so finished sentences are never late
  // because of a preview.
  if (sincePartial < Math.max(PARTIAL_EVERY, partialCost * 2)) return;
  sincePartial = 0;
  const { text, decodeMs } = transcribe(concat(speech));
  partialCost = decodeMs / 1000;
  if (text) parentPort.postMessage({ type: 'partial', text });
}

function reset() {
  vad.reset();
  pending = new Float32Array(0);
  leadIn = [];
  speech = [];
  sincePartial = 0;
}

// Audio keeps arriving while a sentence is being decoded. Collect whatever is
// waiting first, and only preview once there is nothing left to catch up on.
const inbox = [];
let scheduled = false;

function drain() {
  scheduled = false;
  while (inbox.length) {
    const message = inbox.shift();
    if (message.type === 'audio') {
      newestAudioAt = message.at;
      feed(message.samples);
    } else if (message.type === 'start') {
      reset();
      loadRecognizer(message.language);
      parentPort.postMessage({ type: 'ready' });
    } else if (message.type === 'stop') {
      vad.flush();
      finishSegments();
      reset();
      parentPort.postMessage({ type: 'stopped' });
    }
  }
  maybePartial();
}

parentPort.on('message', (message) => {
  inbox.push(message);
  if (!scheduled) {
    scheduled = true;
    setImmediate(drain);
  }
});

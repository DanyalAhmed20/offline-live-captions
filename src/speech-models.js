// The open models that turn speech into text: Whisper for the words, and
// Silero for noticing when somebody is speaking.

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';
const DIR = fileURLToPath(new URL('../models/whisper-base', import.meta.url));

export const SPEECH_MODEL = {
  dir: DIR,
  encoder: join(DIR, 'base-encoder.int8.onnx'),
  decoder: join(DIR, 'base-decoder.int8.onnx'),
  tokens: join(DIR, 'base-tokens.txt'),
  voiceDetector: join(DIR, 'silero_vad.onnx'),
};

export const DOWNLOADS = {
  whisper: {
    url: `${RELEASE}/sherpa-onnx-whisper-base.tar.bz2`,
    sha256: '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de',
  },
  voiceDetector: {
    url: `${RELEASE}/silero_vad.onnx`,
    sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
  },
};

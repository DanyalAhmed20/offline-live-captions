// One translation model on its own thread.
//
// The engine is Bergamot, the one behind Firefox's offline translation,
// compiled to WebAssembly. Each WebAssembly instance can only address a limited
// amount of memory, which a handful of models would fill. One instance per
// model avoids that, and lets languages translate side by side.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const engineDir = join(dirname(require.resolve('@browsermt/bergamot-translator')), 'worker');

// Firefox can supply faster versions of these functions. Outside Firefox we
// point them at the ones built into the engine.
const MATRIX_FUNCTIONS = {
  int8_prepare_a: 'int8PrepareAFallback',
  int8_prepare_b: 'int8PrepareBFallback',
  int8_prepare_b_from_transposed: 'int8PrepareBFromTransposedFallback',
  int8_prepare_b_from_quantized_transposed: 'int8PrepareBFromQuantizedTransposedFallback',
  int8_prepare_bias: 'int8PrepareBiasFallback',
  int8_multiply_and_add_bias: 'int8MultiplyAndAddBiasFallback',
  int8_select_columns_of_b: 'int8SelectColumnsOfBFallback',
};

function loadEngine() {
  return new Promise((resolve, reject) => {
    const engine = {
      instantiateWasm(imports, accept) {
        const wasm_gemm = {};
        for (const [name, builtIn] of Object.entries(MATRIX_FUNCTIONS)) {
          wasm_gemm[name] = (...args) => engine.asm[builtIn](...args);
        }
        WebAssembly.instantiate(readFileSync(join(engineDir, 'bergamot-translator-worker.wasm')), {
          ...imports,
          wasm_gemm,
        }).then(({ instance }) => accept(instance), reject);
        return {};
      },
      onRuntimeInitialized: () => resolve(engine),
    };
    // The engine's loader script looks for a global called `Module`.
    globalThis.Module = engine;
    (0, eval)(readFileSync(join(engineDir, 'bergamot-translator-worker.js'), 'utf8'));
  });
}

/** Joins a model file from its parts and checks it is exactly what was published. */
function readModelFile(dir, file) {
  const bytes = Buffer.concat(file.parts.map((part) => readFileSync(join(dir, part.path))));
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new Error(`Model file in ${dir} is damaged. Run "npm ci" to download it again.`);
  }
  return bytes;
}

function toEngineMemory(engine, bytes, alignment) {
  const memory = new engine.AlignedMemory(bytes.length, alignment);
  memory.getByteArrayView().set(bytes);
  return memory;
}

const engine = await loadEngine();
const service = new engine.BlockingService({ cacheSize: 0 });
const { files, gemmPrecision } = JSON.parse(
  readFileSync(join(workerData.modelDir, 'manifest.json'), 'utf8'),
);

const vocabularies = new engine.AlignedMemoryList();
for (const key of files.vocab ? ['vocab'] : ['srcvocab', 'trgvocab']) {
  vocabularies.push_back(toEngineMemory(engine, readModelFile(workerData.modelDir, files[key]), 64));
}

const settings = {
  'beam-size': 1,
  normalize: '1.0',
  'word-penalty': 0,
  'cpu-threads': 0,
  'gemm-precision': gemmPrecision,
  'skip-cost': true,
  alignment: 'soft',
  quiet: true,
  'quiet-translation': true,
  'max-length-break': 128,
  'mini-batch-words': 1024,
  workspace: 128,
  'max-length-factor': '2.0',
};

const model = new engine.TranslationModel(
  Object.entries(settings).map(([key, value]) => `${key}: ${value}\n`).join(''),
  toEngineMemory(engine, readModelFile(workerData.modelDir, files.model), 256),
  toEngineMemory(engine, readModelFile(workerData.modelDir, files.lex), 64),
  vocabularies,
  null,
);

function translate(text) {
  const input = new engine.VectorString();
  const options = new engine.VectorResponseOptions();
  input.push_back(text);
  options.push_back({ alignment: false, html: false, qualityScores: false });
  const responses = service.translate(model, input, options);
  try {
    return responses.get(0).getTranslatedText();
  } finally {
    responses.delete();
    options.delete();
    input.delete();
  }
}

translate('Hello.'); // The first translation is slow. Do it before anyone waits for it.

parentPort.on('message', ({ id, text }) => {
  try {
    parentPort.postMessage({ id, text: translate(text) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.message ?? error) });
  }
});
parentPort.postMessage({ ready: true });

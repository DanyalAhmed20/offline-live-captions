// Runs the whole sample talk through the real models, at speaking speed.
// Skipped until `npm run setup` has downloaded the speech model.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CaptionBoard } from '../src/captions.js';
import { captionLanguages, installedPairs } from '../src/languages.js';
import { Pipeline } from '../src/pipeline.js';
import { SPEECH_MODEL } from '../src/speech-models.js';
import { Translator } from '../src/translator.js';
import { chunksInRealTime, readWav } from '../src/wav.js';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));
const skip = existsSync(SPEECH_MODEL.dir) ? false : 'run "npm run setup" first';

test('the sample talk is captioned in every language', { skip, timeout: 120000 }, async (t) => {
  const root = local('../node_modules/@langle');
  const pairs = installedPairs(root);
  const targets = captionLanguages(pairs).map((l) => l.code);
  const board = new CaptionBoard();
  const translator = new Translator({ root, pairs });
  const pipeline = new Pipeline({ translator, board, targets, model: SPEECH_MODEL, threads: 2 });
  t.after(() => Promise.all([pipeline.close(), translator.close()]));

  const delays = [];
  pipeline.on('shown', ({ delayMs }) => delays.push(delayMs));
  pipeline.on('problem', ({ lang, error }) => assert.fail(`${lang}: ${error.message}`));

  await pipeline.start('en');
  for await (const chunk of chunksInRealTime(await readWav(local('../sample/talk.wav')))) {
    pipeline.write(chunk);
  }
  await pipeline.stop();

  const read = (lang) => {
    const lines = [];
    board.subscribe(lang, (_event, line) => lines.push(line));
    return lines;
  };
  const english = read('en');
  assert.match(english[0].text, /^Good evening/); // the soft first word is not cut off
  assert.match(english.at(-1).text, /let us begin/);
  for (const lang of targets) {
    assert.deepEqual(read(lang).map((l) => l.id), english.map((l) => l.id), `${lang} is complete and in order`);
  }
  assert.match(read('ar')[0].text, /\p{Script=Arabic}/u);
  assert.match(read('hi')[0].text, /\p{Script=Devanagari}/u);

  delays.sort((a, b) => a - b);
  const at = (share) => (delays[Math.floor((delays.length - 1) * share)] / 1000).toFixed(1);
  t.diagnostic(`last word to caption: ${at(0.5)} s typical, ${at(1)} s slowest, ${delays.length} captions`);
});

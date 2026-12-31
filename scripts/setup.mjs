// Downloads the speech model. This is the only step that needs the internet;
// the translation models already came with `npm install`.

import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { access, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import tar from 'tar-stream';
import unbzip2 from 'unbzip2-stream';
import { DOWNLOADS, SPEECH_MODEL } from '../src/speech-models.js';

const WORK = `${SPEECH_MODEL.dir}.partial`;

async function open(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response;
}

function check(name, actual, expected) {
  if (actual !== expected) throw new Error(`${name} is not the file we expected. Try again.`);
}

async function downloadVoiceDetector() {
  const bytes = Buffer.from(await (await open(DOWNLOADS.voiceDetector.url)).arrayBuffer());
  check('The voice detector', createHash('sha256').update(bytes).digest('hex'), DOWNLOADS.voiceDetector.sha256);
  await writeFile(join(WORK, 'silero_vad.onnx'), bytes);
}

async function downloadWhisper() {
  const { encoder, decoder, tokens } = SPEECH_MODEL;
  const keep = [encoder, decoder, tokens].map((path) => basename(path));
  const response = await open(DOWNLOADS.whisper.url);
  const total = Number(response.headers.get('content-length'));
  const hash = createHash('sha256');
  let received = 0;
  let shown = -1;

  const watch = new Transform({
    transform(chunk, _encoding, done) {
      hash.update(chunk);
      received += chunk.length;
      const percent = Math.floor((received / total) * 20) * 5;
      if (percent !== shown) console.log(`  ${(shown = percent)}%`);
      done(null, chunk);
    },
  });

  const files = tar.extract();
  files.on('entry', (header, stream, next) => {
    const name = basename(header.name);
    const out = keep.includes(name) ? createWriteStream(join(WORK, name)) : null;
    if (!out) {
      stream.on('end', next);
      stream.resume();
    } else {
      pipeline(stream, out).then(() => next(), next);
    }
  });

  await pipeline(Readable.fromWeb(response.body), watch, unbzip2(), files);
  check('The speech model', hash.digest('hex'), DOWNLOADS.whisper.sha256);
}

try {
  await access(SPEECH_MODEL.dir);
  console.log('The speech model is already here. Start with: npm start');
} catch {
  await rm(WORK, { recursive: true, force: true });
  await mkdir(WORK, { recursive: true });
  console.log('Downloading the speech model (208 MB, once)');
  await downloadVoiceDetector();
  await downloadWhisper();
  await rename(WORK, SPEECH_MODEL.dir); // only a complete, checked download gets the real name
  console.log('Done. You can go offline now. Start with: npm start');
}

import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { WebSocketServer } from 'ws';
import { CaptionBoard } from './captions.js';
import { captionLanguages, installedPairs, spokenLanguages } from './languages.js';
import { isFromThisMachine } from './local-only.js';
import { Pipeline } from './pipeline.js';
import { SPEECH_MODEL } from './speech-models.js';
import { Translator } from './translator.js';
import { chunksInRealTime, readWav } from './wav.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TRANSLATION_DIR = join(ROOT, 'node_modules', '@langle');
const SAMPLE = process.env.SAMPLE ?? join(ROOT, 'sample', 'talk.wav');
const PORT = Number(process.env.PORT ?? 4173);
const THREADS = Number(process.env.THREADS ?? 2);

if (!existsSync(SPEECH_MODEL.dir)) {
  console.error('The speech model is missing. Run this once, with internet:\n\n  npm run setup\n');
  process.exit(1);
}

const pairs = installedPairs(TRANSLATION_DIR);
const captions = captionLanguages(pairs);
const spoken = spokenLanguages(pairs);
const board = new CaptionBoard();
const translator = new Translator({ root: TRANSLATION_DIR, pairs });
const pipeline = new Pipeline({
  translator,
  board,
  targets: captions.map((l) => l.code),
  model: SPEECH_MODEL,
  threads: THREADS,
});
pipeline.on('failed', (error) => {
  console.error('Speech recognition stopped:', error);
  process.exit(1);
});
pipeline.on('problem', ({ lang, error }) => console.error(`${lang}: ${error.message}`));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.wav': 'audio/wav',
  '.svg': 'image/svg+xml',
};

const HEADERS = {
  // The pages may only talk to this server. A stray CDN link would fail here,
  // instead of failing at an event with no internet.
  'Content-Security-Policy':
    "default-src 'self'; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res, value, status = 200) {
  res.writeHead(status, { ...HEADERS, 'Content-Type': TYPES['.json'] });
  res.end(JSON.stringify(value));
}

function sendFile(res, path) {
  const file = createReadStream(path);
  file.on('open', () => {
    res.writeHead(200, {
      ...HEADERS,
      'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': extname(path) === '.woff2' ? 'max-age=86400' : 'no-cache',
    });
    file.pipe(res);
  });
  file.on('error', () => sendJson(res, { error: 'Not found' }, 404));
}

function sendPublic(res, pathname) {
  const root = join(ROOT, 'public') + sep;
  const path = normalize(join(root, pathname));
  if (!path.startsWith(root)) return sendJson(res, { error: 'Not found' }, 404);
  sendFile(res, path);
}

/** The address phones on the same Wi-Fi can open. */
function listenerUrl() {
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address);
  // Prefer home and office networks over virtual adapters such as Docker's.
  const best =
    addresses.find((a) => a.startsWith('192.168.')) ??
    addresses.find((a) => a.startsWith('10.')) ??
    addresses[0] ??
    'localhost';
  return `http://${best}:${PORT}/listen`;
}

/** Captions for one listener, as server-sent events. */
function streamCaptions(req, res, lang) {
  if (!captions.some((l) => l.code === lang)) return sendJson(res, { error: 'No such language' }, 404);
  res.writeHead(200, {
    ...HEADERS,
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
  });
  const send = (event, data) => {
    if (event === 'line') res.write(`id: ${data.id}\n`);
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  res.write('retry: 1000\n\n');
  const leave = board.subscribe(lang, send, Number(req.headers['last-event-id']) || 0);
  const keepAlive = setInterval(() => res.write(': still here\n\n'), 15000);
  res.on('close', () => {
    clearInterval(keepAlive);
    leave();
  });
}

const server = createServer(async (req, res) => {
  const { pathname, searchParams } = new URL(req.url, 'http://local');
  if (req.method !== 'GET') return sendJson(res, { error: 'Not found' }, 404);

  // Open to everyone in the room.
  if (pathname === '/api/languages') return sendJson(res, { captions, spoken });
  if (pathname === '/captions') return streamCaptions(req, res, searchParams.get('lang'));
  if (pathname === '/listen') return sendPublic(res, 'listen.html');

  // Only for the machine running the talk.
  if (pathname === '/') {
    if (isFromThisMachine(req)) return sendPublic(res, 'host.html');
    res.writeHead(302, { Location: '/listen' });
    return res.end();
  }
  if (pathname === '/api/invite') {
    if (!isFromThisMachine(req)) return sendJson(res, { error: 'Not found' }, 404);
    const url = listenerUrl();
    const qr = await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
    return sendJson(res, { url, qr });
  }
  if (pathname === '/sample.wav') return sendFile(res, SAMPLE);

  sendPublic(res, pathname);
});

// The speaker's side: one WebSocket that carries commands and microphone audio.
const hosts = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://local').pathname !== '/host' || !isFromThisMachine(req)) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  hosts.handleUpgrade(req, socket, head, (ws) => hosts.emit('connection', ws));
});

let owner = null; // the page that started the current talk

function tellHosts(message) {
  const json = JSON.stringify(message);
  for (const ws of hosts.clients) if (ws.readyState === ws.OPEN) ws.send(json);
}

hosts.on('connection', (ws) => {
  let sample = null;

  const finish = async () => {
    sample?.abort();
    sample = null;
    if (owner !== ws) return;
    tellHosts({ type: 'state', state: 'finishing' });
    await pipeline.stop();
    owner = null;
    tellHosts({ type: 'state', state: 'idle' });
  };

  const begin = async ({ language, source }) => {
    if (owner) throw new Error('Another tab on this machine is already running a talk.');
    if (!spoken.some((l) => l.code === language)) throw new Error('That language is not installed.');
    owner = ws;
    tellHosts({ type: 'state', state: 'loading' });
    try {
      await pipeline.start(language);
    } catch (error) {
      owner = null;
      tellHosts({ type: 'state', state: 'idle' });
      throw error;
    }
    if (ws.readyState !== ws.OPEN) return finish();
    tellHosts({ type: 'state', state: 'live', source });
    if (source !== 'sample') return;
    sample = new AbortController();
    const { signal } = sample;
    try {
      const audio = await readWav(SAMPLE);
      for await (const chunk of chunksInRealTime(audio, { signal })) pipeline.write(chunk);
    } finally {
      if (!signal.aborted) await finish();
    }
  };

  ws.on('message', async (data, isBinary) => {
    try {
      if (isBinary) {
        // 16-bit little-endian samples, 16 kHz, mono.
        if (owner !== ws || sample) return;
        const samples = new Float32Array(data.length >> 1);
        for (let i = 0; i < samples.length; i++) samples[i] = data.readInt16LE(i * 2) / 32768;
        pipeline.write(samples);
        return;
      }
      const message = JSON.parse(data.toString());
      if (message.type === 'start') await begin(message);
      else if (message.type === 'stop') await finish();
    } catch (error) {
      ws.send(JSON.stringify({ type: 'problem', text: error.message }));
    }
  });
  ws.on('close', () => finish().catch((error) => console.error(error)));

  // The speaker's page shows every language, so it gets them all on this socket.
  const leaves = captions.map(({ code: lang }) =>
    board.subscribe(lang, (event, data) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: event, lang, ...data }));
    }),
  );
  ws.on('close', () => leaves.forEach((leave) => leave()));
  ws.send(JSON.stringify({ type: 'state', state: owner ? 'busy' : 'idle' }));
});

pipeline.on('shown', ({ lang, delayMs }) => tellHosts({ type: 'shown', lang, delayMs }));
setInterval(() => {
  const readers = board.readers();
  for (const lang of Object.keys(readers)) readers[lang] -= hosts.clients.size;
  tellHosts({ type: 'readers', readers });
}, 1000).unref();

server.listen(PORT, () => {
  console.log(`Speaker's page:  http://localhost:${PORT}`);
  console.log(`Listeners' page: ${listenerUrl()}`);
  console.log(`Captions in:     ${captions.map((l) => l.name).join(', ')}`);
});

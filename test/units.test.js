import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { Resampler } from '../public/resample.js';
import { CaptionBoard } from '../src/captions.js';
import { captionLanguages, route, spokenLanguages } from '../src/languages.js';
import { isFromThisMachine } from '../src/local-only.js';
import { cleanTranscript } from '../src/text.js';
import { readWav } from '../src/wav.js';

const PAIRS = ['de-en', 'en-ar', 'en-de', 'en-ur'];

describe('languages', () => {
  test('goes through English when there is no direct model', () => {
    assert.deepEqual(route('en', 'ar', PAIRS), ['en-ar']);
    assert.deepEqual(route('de', 'ar', PAIRS), ['de-en', 'en-ar']);
    assert.deepEqual(route('de', 'de', PAIRS), []);
    assert.equal(route('fr', 'ar', PAIRS), null);
  });

  test('offers what is installed', () => {
    assert.deepEqual(captionLanguages(PAIRS).map((l) => l.code), ['en', 'ar', 'de', 'ur']);
    assert.deepEqual(spokenLanguages(PAIRS).map((l) => l.code), ['en', 'de']);
    assert.deepEqual(spokenLanguages(['en-ar']).map((l) => l.code), ['en']);
  });

  test('does not offer spoken Arabic, even with a model for it', () => {
    assert.ok(!spokenLanguages([...PAIRS, 'ar-en']).some((l) => l.code === 'ar'));
  });
});

describe('caption board', () => {
  const reader = () => {
    const got = [];
    return { got, send: (event, data) => got.push([event, data.id ?? data.text]) };
  };

  test('sends each language only to its own readers', () => {
    const board = new CaptionBoard();
    const arabic = reader();
    board.subscribe('ar', arabic.send);
    board.publish('de', { id: 1, text: 'Hallo' });
    board.publish('ar', { id: 1, text: 'مرحبا' });
    assert.deepEqual(arabic.got, [['line', 1]]);
  });

  test('a phone that reconnects gets only the lines it missed', () => {
    const board = new CaptionBoard();
    for (const id of [1, 2, 3]) board.publish('en', { id, text: `line ${id}` });
    const back = reader();
    board.subscribe('en', back.send, 1);
    assert.deepEqual(back.got, [['line', 2], ['line', 3]]);
  });

  test('a finished line replaces the words still being spoken', () => {
    const board = new CaptionBoard();
    board.publishPartial('en', 'Good eve');
    board.publish('en', { id: 1, text: 'Good evening.' });
    const late = reader();
    board.subscribe('en', late.send);
    assert.deepEqual(late.got, [['line', 1]]);
  });

  test('forgets old lines and readers who left', () => {
    const board = new CaptionBoard({ keep: 2 });
    const leave = board.subscribe('en', () => assert.fail('should have left'));
    leave();
    for (const id of [1, 2, 3]) board.publish('en', { id, text: '' });
    const late = reader();
    board.subscribe('en', late.send);
    assert.deepEqual(late.got.map(([, id]) => id), [2, 3]);
    assert.equal(board.readers().en, 1);
  });
});

test('sound notes are not captions', () => {
  assert.equal(cleanTranscript(' [Music] '), '');
  assert.equal(cleanTranscript('(applause) Thank you.'), 'Thank you.');
  assert.equal(cleanTranscript(' ... '), '');
  assert.equal(cleanTranscript('Room 12'), 'Room 12');
});

describe('microphone resampling', () => {
  for (const rate of [44100, 48000, 16000]) {
    test(`${rate} Hz becomes 16,000 Hz at the same level`, () => {
      const resampler = new Resampler(rate, 16000);
      let count = 0;
      for (let sent = 0; sent < rate; sent += 128) {
        const out = resampler.push(new Float32Array(Math.min(128, rate - sent)).fill(0.5));
        count += out.length;
        for (const sample of out) assert.ok(Math.abs(sample - 16384) <= 2);
      }
      assert.ok(Math.abs(count - 16000) <= 1, `${count} samples`);
    });
  }
});

describe('the speaker page is only for this machine', () => {
  const from = (remoteAddress, headers) => isFromThisMachine({ socket: { remoteAddress }, headers });

  test('allows it', () => {
    assert.ok(from('127.0.0.1', { host: 'localhost:4173' }));
    assert.ok(from('::1', { host: '[::1]:4173', origin: 'http://[::1]:4173' }));
  });
  test('refuses a phone on the same Wi-Fi', () => {
    assert.ok(!from('192.168.1.7', { host: 'localhost:4173' }));
  });
  test('refuses other websites open on this machine', () => {
    assert.ok(!from('127.0.0.1', { host: 'evil.example:4173' }));
    assert.ok(!from('127.0.0.1', { host: 'localhost:4173', origin: 'https://evil.example' }));
    assert.ok(!from('127.0.0.1', {}));
  });
});

test('refuses audio it would misread', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'wav-')), 'stereo.wav');
  const wav = Buffer.alloc(48);
  wav.write('RIFF', 0);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt16LE(16, 34);
  await writeFile(path, wav);
  await assert.rejects(readWav(path), /16 kHz, 16-bit, mono/);
});

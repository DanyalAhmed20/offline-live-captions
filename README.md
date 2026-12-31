# Offline live captions

Someone gives a talk. Everyone in the room reads it on their own phone, in their own language, about a second behind the speaker. One laptop does all the work, and it doesn't need the internet.

![A talk being captioned in five languages on a laptop, with a phone reading the Arabic](docs/demo.gif)

*Recorded on a machine with no internet connection.*

- **Speak** English or German. **Read** English, Arabic, German, Hindi or Urdu.
- Speech recognition and translation run locally on open models. There are no API keys and no accounts.
- Listeners scan a QR code. There is nothing to install.
- Audio and captions are never written to disk.

## Try it

You need [Node.js](https://nodejs.org) 20 or newer, and about 400 MB of disk space.

```bash
npm install      # includes the translation models
npm run setup    # downloads the speech model, 208 MB, once
npm start
```

Open <http://localhost:4173> and press **Play the sample talk**, or use your microphone. You can turn the internet off before `npm start`.

Phones need to be on the same Wi-Fi as the laptop. The Wi-Fi doesn't need internet access.

## How it works

```mermaid
flowchart LR
  mic([Microphone]) --> vad[Find where each<br/>sentence ends]
  subgraph laptop [One laptop, no internet]
    vad --> asr[Speech to text<br/>Whisper base]
    asr --> t1[to Arabic]
    asr --> t2[to German]
    asr --> t3[to Hindi]
    asr --> t4[to Urdu]
    t1 & t2 & t3 & t4 --> board[Caption board]
    asr --> board
  end
  board -->|Wi-Fi| p1([Phones])
```

| Part | What does it | Where |
| --- | --- | --- |
| Noticing speech and pauses | Silero VAD | [`src/speech-worker.js`](src/speech-worker.js) |
| Speech to text | Whisper base, 8-bit, through sherpa-onnx | [`src/speech-worker.js`](src/speech-worker.js) |
| Translation | Mozilla's Firefox Translations models on the Bergamot engine | [`src/translate-worker.js`](src/translate-worker.js) |
| Sending captions to phones | Server-sent events | [`src/captions.js`](src/captions.js), [`src/server.js`](src/server.js) |

### Problems worth solving

**Previews must not delay the real captions.** The speaker's page shows words while they are still being said, which means recognising the same sentence several times. On a slow laptop that work would hold up finished sentences. So previews only run when no audio is waiting, and they become rarer the longer they take.

**Soft first words went missing.** The speech detector takes a moment to be sure someone is talking, so "Good evening everyone" became "Evening everyone". The app now keeps the last 0.6 seconds of silence and puts it in front of each sentence.

**Five models don't fit in one WebAssembly instance.** They ran out of memory together. Each translation model now has its own thread, so the languages also translate side by side, and one failing doesn't stop the others.

**Phones lose Wi-Fi.** Each caption has a number that only goes up. A phone that reconnects says which one it saw last and gets the ones it missed.

**The room can read, only the laptop can control.** Phones can open the captions, but the speaker's page and microphone channel only answer to the machine running the server.

## Measured

On a two-core cloud machine with 8 GB of memory and no GPU, playing the sample talk at normal speed:

| | |
| --- | --- |
| Last word spoken to caption sent | 1.1 s typical, 1.3 s slowest (40 captions, five languages) |
| Memory | about 1.9 GB |

Run `npm test` to repeat it on your machine. The speaker's page also shows the delay live for each language.

## Limits

- **Spoken Arabic is not offered.** I tested it with a synthetic voice, and Whisper base and small both turned it into nonsense. Arabic *captions* work. A larger speech model on a GPU is the next thing to try.
- The translation models are small, and they work one sentence at a time. Expect some clumsy sentences, and don't rely on them for medical or legal talks.
- The sample talk is a clean synthetic voice. A real room with echo will be harder.
- I have only run it on Linux so far. The parts it uses also support macOS and Windows.

## Adding a language

Most languages that Firefox can translate offline are one install away:

```bash
npm install @langle/mt-en-tr   # Turkish
```

Restart, and it appears as the next channel.

## Background

This demo grew out of a cloud-hosted live translation service that we run for a community centre, where up to about 35 people have read along at once. That code is private. Everything here was written fresh for this demo, to find out how much of the idea survives without a cloud.

## Licences

The code is [MIT](LICENSE). The models and fonts have their own licences: Whisper (MIT), Silero VAD (MIT), sherpa-onnx (Apache 2.0), Bergamot and the Mozilla translation models (MPL 2.0), IBM Plex and Noto Nastaliq Urdu (OFL). The sample talk was written for this project and is spoken by a synthetic voice trained on the public-domain LJ Speech recordings.

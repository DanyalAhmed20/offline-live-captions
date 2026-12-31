// The caption board: keeps the recent lines of every language in memory and
// pushes each new one to the people reading that language.
//
// Nothing is written to disk. When the process stops, the talk is gone.

export class CaptionBoard {
  #channels = new Map();
  #keep;

  constructor({ keep = 200 } = {}) {
    this.#keep = keep;
  }

  #channel(lang) {
    let channel = this.#channels.get(lang);
    if (!channel) {
      channel = { lines: [], partial: '', readers: new Set() };
      this.#channels.set(lang, channel);
    }
    return channel;
  }

  /** A finished line. `id` grows with every line spoken, across languages. */
  publish(lang, line) {
    const channel = this.#channel(lang);
    channel.partial = '';
    channel.lines.push(line);
    if (channel.lines.length > this.#keep) channel.lines.shift();
    for (const send of channel.readers) send('line', line);
  }

  /** Words still being spoken. Replaces the previous partial. */
  publishPartial(lang, text) {
    const channel = this.#channel(lang);
    if (channel.partial === text) return;
    channel.partial = text;
    for (const send of channel.readers) send('partial', { text });
  }

  /**
   * Starts reading a language. The reader first gets every line after
   * `afterId`, so a phone that lost the Wi-Fi picks up where it stopped.
   */
  subscribe(lang, send, afterId = 0) {
    const channel = this.#channel(lang);
    for (const line of channel.lines) if (line.id > afterId) send('line', line);
    if (channel.partial) send('partial', { text: channel.partial });
    channel.readers.add(send);
    return () => channel.readers.delete(send);
  }

  clear() {
    for (const channel of this.#channels.values()) {
      channel.lines = [];
      channel.partial = '';
      for (const send of channel.readers) send('clear', {});
    }
  }

  readers() {
    const counts = {};
    for (const [lang, channel] of this.#channels) counts[lang] = channel.readers.size;
    return counts;
  }
}

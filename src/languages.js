// Which languages can we show, and how do we get from the spoken one to each?
//
// Every translation model here goes to or from English, so a talk held in
// German reaches Arabic readers in two hops: German -> English -> Arabic.

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Display details for the languages people are most likely to add. */
const KNOWN = {
  en: { name: 'English', native: 'English' },
  ar: { name: 'Arabic', native: 'العربية', rtl: true },
  de: { name: 'German', native: 'Deutsch' },
  hi: { name: 'Hindi', native: 'हिन्दी' },
  ur: { name: 'Urdu', native: 'اردو', rtl: true },
  tr: { name: 'Turkish', native: 'Türkçe' },
  fr: { name: 'French', native: 'Français' },
  es: { name: 'Spanish', native: 'Español' },
  ru: { name: 'Russian', native: 'Русский' },
  uk: { name: 'Ukrainian', native: 'Українська' },
};

export function describe(code) {
  return { code, name: code, native: code, rtl: false, ...KNOWN[code] };
}

/** Finds the translation models on disk, e.g. ["de-en", "en-ar", "en-de"]. */
export function installedPairs(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((name) => /^mt-[a-z]{2,3}-[a-z]{2,3}$/.test(name))
    .filter((name) => existsSync(join(root, name, 'manifest.json')))
    .map((name) => name.slice(3))
    .sort();
}

/** The models to run, in order, to get from one language to another. */
export function route(from, to, pairs) {
  if (from === to) return [];
  const direct = `${from}-${to}`;
  if (pairs.includes(direct)) return [direct];
  const hops = [`${from}-en`, `en-${to}`];
  return hops.every((hop) => pairs.includes(hop)) ? hops : null;
}

/** Everything a listener can pick, English first. */
export function captionLanguages(pairs) {
  const targets = pairs.filter((p) => p.startsWith('en-')).map((p) => p.slice(3));
  return ['en', ...targets].map(describe);
}

// Translation is only as good as what was heard. The speech model used here
// follows English and German well. Spoken Arabic came out as nonsense when
// tested, so it is not offered, even though Arabic captions work.
const HEARD_WELL = ['en', 'de'];

/** Everything the speaker can speak. */
export function spokenLanguages(pairs) {
  return HEARD_WELL.filter((code) => code === 'en' || pairs.includes(`${code}-en`)).map(describe);
}

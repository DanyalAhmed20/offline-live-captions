// Whisper describes sounds it cannot transcribe ("[Music]", "(applause)").
// Those are notes about the audio, not words anybody said.
const SOUND_NOTE = /\[[^\]]*\]|\([^)]*\)|[♪♫]/g;

export function cleanTranscript(text) {
  const words = text.replace(SOUND_NOTE, ' ').replace(/\s+/g, ' ').trim();
  // Only punctuation left? Then nothing was said.
  return /[\p{L}\p{N}]/u.test(words) ? words : '';
}

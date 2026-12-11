import type { PhonemeItem } from '../engine/types';

let cachedVoices: SpeechSynthesisVoice[] = [];
let sequenceToken = 0;
const activeSequenceTimers = new Set<number>();
let speechWarningHandler: ((msg: string) => void) | null = null;
let warnedNoSpeech = false;

export function registerSpeechWarningHandler(cb: ((msg: string) => void) | null): void {
  speechWarningHandler = cb;
}

function clearSequenceTimers(): void {
  for (const tid of activeSequenceTimers) {
    window.clearTimeout(tid);
  }
  activeSequenceTimers.clear();
}

function scheduleTimer(fn: () => void, ms: number): number {
  const tid = window.setTimeout(() => {
    activeSequenceTimers.delete(tid);
    fn();
  }, ms);
  activeSequenceTimers.add(tid);
  return tid;
}

function notifySpeechUnavailableOnce(reason: string): void {
  if (warnedNoSpeech || !speechWarningHandler) return;
  warnedNoSpeech = true;
  speechWarningHandler(reason);
}

/**
 * Compute dynamic speech fallback timeout based on utterance length and rate
 * so slow (0.7x) or long words/sentences are never prematurely cut off.
 */
export function computeSpeechTimeoutMs(text: string, rate = 0.9): number {
  const safeRate = Math.max(0.5, Math.min(2.0, rate || 0.9));
  return Math.max(2600, Math.round((text.length * 155) / safeRate) + 1500);
}

function loadVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const list = window.speechSynthesis.getVoices();
  if (list.length > 0) cachedVoices = list;
  return cachedVoices;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  loadVoices();
  try {
    window.speechSynthesis.addEventListener?.('voiceschanged', () => {
      loadVoices();
    });
  } catch {
    // ignore
  }
}

function pickVoice(accent: 'en-US' | 'en-GB'): SpeechSynthesisVoice | undefined {
  const voices = loadVoices();
  return (
    voices.find((v) => v.lang.toLowerCase() === accent.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en'))
  );
}

/**
 * TTS-safe phonetic cues that English system voices pronounce as real sounds
 * (never spelling out letter names like "tee-aitch" or "en-gee").
 */
const SAFE_PHONEME_CUES: Record<string, string> = {
  'ipa:i_long': 'eee',
  'ipa:i_short': 'it',
  'ipa:e': 'eh',
  'ipa:ae': 'at',
  'ipa:a_long': 'ahh',
  'ipa:o_short': 'hot',
  'ipa:o_long': 'aww',
  'ipa:u_short': 'put',
  'ipa:u_long': 'ooo',
  'ipa:wedge': 'up',
  'ipa:er_long': 'err',
  'ipa:schwa': 'uh',
  'ipa:ei': 'ayy',
  'ipa:ai': 'eye',
  'ipa:oi': 'oy',
  'ipa:au': 'oww',
  'ipa:ou': 'oh',
  'ipa:ie': 'ear',
  'ipa:ea': 'air',
  'ipa:ue': 'tour',
  'ipa:p': 'puh',
  'ipa:b': 'buh',
  'ipa:t': 'tuh',
  'ipa:d': 'duh',
  'ipa:k': 'kuh',
  'ipa:g': 'guh',
  'ipa:f': 'fuh',
  'ipa:v': 'vuh',
  'ipa:th_vless': 'thin',
  'ipa:th_voiced': 'the',
  'ipa:s': 'suh',
  'ipa:z': 'zuh',
  'ipa:sh': 'shh',
  'ipa:zh': 'vision',
  'ipa:ch': 'chuh',
  'ipa:j': 'juh',
  'ipa:h': 'huh',
  'ipa:m': 'mmm',
  'ipa:n': 'nnn',
  'ipa:ng': 'sing',
  'ipa:l': 'la',
  'ipa:r': 'ruh',
  'ipa:w': 'wuh',
  'ipa:y': 'yuh',
};

export function cleanWordForSpeech(word: string, accent: 'en-US' | 'en-GB' = 'en-US'): string {
  return word
    .replace(/\/-ise\b/i, '')
    .replace(/\/-ize\b/i, '')
    .replace(/\(l\)/gi, 'l')
    .replace(/\(ue\)/gi, 'ue')
    .replace(/\(u\)/gi, accent === 'en-GB' ? 'u' : '')
    .replace(/\([^)]*\)/g, '')
    .split('/')[0]
    .trim();
}

export function cancelSpeechSequence(): void {
  sequenceToken += 1;
  if (typeof window !== 'undefined') {
    clearSequenceTimers();
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }
}

export function speakWord(word: string, accent: 'en-US' | 'en-GB' = 'en-US', rate = 0.95): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifySpeechUnavailableOnce('当前浏览器暂不支持内置语音朗读');
    return;
  }
  try {
    sequenceToken += 1;
    clearSequenceTimers();
    window.speechSynthesis.cancel();
    const clean = cleanWordForSpeech(word, accent);
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = accent;
    utter.rate = rate;
    const preferred = pickVoice(accent);
    if (preferred) utter.voice = preferred;
    utter.onerror = () => {
      if (loadVoices().length === 0) {
        notifySpeechUnavailableOnce('未检测到系统英文语音包，可检查浏览器音量或系统语音设置');
      }
    };
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech errors
  }
}

export function speakSentence(text: string, accent: 'en-US' | 'en-GB' = 'en-US', rate = 0.92): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifySpeechUnavailableOnce('当前浏览器暂不支持内置语音朗读');
    return;
  }
  try {
    sequenceToken += 1;
    clearSequenceTimers();
    window.speechSynthesis.cancel();
    const clean = text.replace(/\[\[([^\]]+)\]\]/g, '$1').trim();
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = accent;
    utter.rate = rate;
    const preferred = pickVoice(accent);
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore speech errors
  }
}

export function speakPhoneme(
  phoneme: PhonemeItem,
  accent: 'en-US' | 'en-GB' = 'en-US',
  mode: 'sound' | 'example' = 'sound'
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifySpeechUnavailableOnce('当前浏览器暂不支持内置语音朗读');
    return;
  }
  try {
    sequenceToken += 1;
    clearSequenceTimers();
    window.speechSynthesis.cancel();
    const text =
      mode === 'example'
        ? phoneme.carrierWord
        : SAFE_PHONEME_CUES[phoneme.id] || phoneme.speakCue || phoneme.carrierWord;
    if (!text) return;
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = accent;
    utter.rate = mode === 'sound' ? 0.78 : 0.88;
    const preferred = pickVoice(accent);
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  } catch {
    // ignore
  }
}

export interface SpeechStep {
  text: string;
  rate?: number;
  pauseMs?: number;
  onStart?: () => void;
}

/**
 * Play a sequential chain of phoneme cues / words with per-step callbacks (for step-by-step blending & minimal pairs).
 */
export function speakSequence(
  steps: SpeechStep[],
  accent: 'en-US' | 'en-GB' = 'en-US',
  onComplete?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || steps.length === 0) {
    if (steps.length > 0) notifySpeechUnavailableOnce('当前浏览器暂不支持内置语音朗读');
    onComplete?.();
    return;
  }

  const myToken = ++sequenceToken;
  clearSequenceTimers();
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }

  const preferred = pickVoice(accent);

  const runStep = (index: number) => {
    if (myToken !== sequenceToken) return;
    if (index >= steps.length) {
      onComplete?.();
      return;
    }
    const step = steps[index];
    step.onStart?.();
    try {
      const rate = step.rate ?? 0.82;
      const utter = new SpeechSynthesisUtterance(step.text);
      utter.lang = accent;
      utter.rate = rate;
      if (preferred) utter.voice = preferred;
      let finished = false;
      const advance = () => {
        if (finished || myToken !== sequenceToken) return;
        finished = true;
        scheduleTimer(() => runStep(index + 1), step.pauseMs ?? 120);
      };
      utter.onend = advance;
      utter.onerror = () => {
        if (loadVoices().length === 0) {
          notifySpeechUnavailableOnce('未检测到系统英文语音包，可检查浏览器音量或系统语音设置');
        }
        advance();
      };
      window.speechSynthesis.speak(utter);
      // Dynamic safety fallback in case a mobile browser drops onend
      scheduleTimer(advance, computeSpeechTimeoutMs(step.text, rate));
    } catch {
      runStep(index + 1);
    }
  };

  runStep(0);
}

export function getSafePhonemeCue(phoneme: PhonemeItem): string {
  return SAFE_PHONEME_CUES[phoneme.id] || phoneme.speakCue || phoneme.carrierWord;
}

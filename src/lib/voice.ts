export type VoicePriority = "sos" | "maneuver" | "convoy";
export type VoiceLangMode = "auto" | "en-IN" | "hi-IN" | "en-US";
export type ResolvedVoiceLang = "hi-IN" | "en-IN" | "en-US";

export const VOICE_LANG_OPTIONS: ReadonlyArray<{
  value: VoiceLangMode;
  label: string;
  shortLabel: string;
}> = [
  { value: "auto", label: "Auto (Hindi + English)", shortLabel: "HI+EN" },
  { value: "en-IN", label: "Indian English", shortLabel: "EN-IN" },
  { value: "hi-IN", label: "Hindi (हिन्दी)", shortLabel: "HI" },
  { value: "en-US", label: "English (US)", shortLabel: "EN-US" },
];

const PRIORITY_RANK: Record<VoicePriority, number> = {
  sos: 3,
  maneuver: 2,
  convoy: 1,
};

const MUTE_KEY = "tripmode.voiceMuted";
const AUTO_SPEAK_KEY = "tripmode.autoSpeakMessages";
const LANG_KEY = "tripmode.voiceLang";

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const HINGLISH_HINT_RE =
  /\b(bhai|yaar|ruko|chalo|aao|kaha|kahan|kidhar|pahunch|pohoch|nikal|niklo|aage|peeche|piche|daaye|baaye|gaadi|khana|chai|pani|jaldi|theek|thik|haan|nahi|achha|abhi|baad|rasta|batao|bhejo|madad|bachao|dheere|tez|kya|kaise|idhar|udhar|samne|saamne|ruk)\b/i;

let unlocked = false;
let currentPriority: VoicePriority | null = null;
let speakTimeout: ReturnType<typeof setTimeout> | null = null;
let voicesHooked = false;
const queue: Array<{ text: string; priority: VoicePriority; lang?: VoiceLangMode | undefined }> =
  [];

function canSpeak(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
      return null;
    }
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, val: string): void {
  try {
    if (typeof localStorage !== "undefined" && typeof localStorage.setItem === "function") {
      localStorage.setItem(key, val);
    }
  } catch {
    // ignore storage errors
  }
}

function ensureVoicesLoaded(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  if (!voicesHooked && typeof window.speechSynthesis.addEventListener === "function") {
    voicesHooked = true;
    try {
      window.speechSynthesis.addEventListener("voiceschanged", () => {
        window.speechSynthesis.getVoices();
      });
    } catch {
      // ignore listener errors
    }
  }
  return window.speechSynthesis.getVoices();
}

export function getVoiceLang(): VoiceLangMode {
  const raw = readStorage(LANG_KEY);
  if (raw === "auto" || raw === "en-IN" || raw === "hi-IN" || raw === "en-US") {
    return raw;
  }
  return "auto";
}

export function setVoiceLang(lang: VoiceLangMode): void {
  writeStorage(LANG_KEY, lang);
}

export function cycleVoiceLang(): VoiceLangMode {
  const cur = getVoiceLang();
  const idx = VOICE_LANG_OPTIONS.findIndex((o) => o.value === cur);
  const next = VOICE_LANG_OPTIONS[(idx + 1) % VOICE_LANG_OPTIONS.length]?.value ?? "auto";
  setVoiceLang(next);
  return next;
}

export function hasHindiVoice(): boolean {
  const voices = ensureVoicesLoaded();
  return voices.some((v) => v.lang.toLowerCase().startsWith("hi"));
}

export function detectUtteranceLang(
  text: string,
  mode: VoiceLangMode = getVoiceLang(),
): ResolvedVoiceLang {
  if (mode === "hi-IN" || mode === "en-IN" || mode === "en-US") return mode;
  if (DEVANAGARI_RE.test(text) || HINGLISH_HINT_RE.test(text)) {
    return "hi-IN";
  }
  return "en-IN";
}

export function formatIncomingSpeech(
  kind: "sos" | "quick" | "chat",
  senderName: string,
  body?: string,
  mode: VoiceLangMode = getVoiceLang(),
): string {
  const cleanSender = senderName.trim() || "Convoy";
  const cleanBody = (body ?? "").trim();
  const preferHindi =
    mode === "hi-IN" ||
    (mode === "auto" && cleanBody.length > 0 && detectUtteranceLang(cleanBody, "auto") === "hi-IN");

  if (kind === "sos") {
    if (mode === "hi-IN" && hasHindiVoice()) {
      return `सावधान! ${cleanSender} की तरफ से इमरजेंसी एस ओ एस अलर्ट आया है। तुरंत कन्वॉय मैप देखें।`;
    }
    return `Emergency S O S alert from ${cleanSender}. Check convoy map.`;
  }

  if (kind === "quick") {
    if (mode === "hi-IN" && hasHindiVoice() && cleanBody) {
      return `${cleanSender} का अलर्ट: ${cleanBody}`;
    }
    return cleanBody ? `${cleanSender}: ${cleanBody}` : cleanSender;
  }

  if (!cleanBody) return cleanSender;
  if (preferHindi) {
    return `${cleanSender}: ${cleanBody}`;
  }
  return `${cleanSender} says, ${cleanBody}`;
}

export function isAutoSpeakMessages(): boolean {
  return readStorage(AUTO_SPEAK_KEY) !== "0";
}

export function setAutoSpeakMessages(enabled: boolean): void {
  writeStorage(AUTO_SPEAK_KEY, enabled ? "1" : "0");
}

export function isVoiceMuted(): boolean {
  return readStorage(MUTE_KEY) === "1";
}

export function setVoiceMuted(muted: boolean): void {
  writeStorage(MUTE_KEY, muted ? "1" : "0");
  if (muted && canSpeak()) {
    queue.length = 0;
    currentPriority = null;
    window.speechSynthesis.cancel();
  }
}

export function toggleVoiceMuted(): boolean {
  const next = !isVoiceMuted();
  setVoiceMuted(next);
  if (!next) unlockVoice();
  return next;
}

/**
 * Call from any user gesture (Tap Start Trip, Unmute, etc.) so iOS Safari / Chrome
 * permit subsequent asynchronous turn-by-turn speechSynthesis calls.
 */
export function unlockVoice(): void {
  if (!canSpeak()) return;
  ensureVoicesLoaded();
  if (unlocked) return;
  unlocked = true;
  try {
    const warm = new SpeechSynthesisUtterance(" ");
    warm.volume = 0;
    warm.rate = 1.0;
    window.speechSynthesis.speak(warm);
  } catch {
    // ignore browser autoplay errors
  }
}

function pickVoice(targetLang: ResolvedVoiceLang): SpeechSynthesisVoice | null {
  const voices = ensureVoicesLoaded();
  if (!voices.length) return null;

  const findLang = (prefix: string) =>
    voices.find((v) => v.lang.toLowerCase().replace("_", "-") === prefix.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().replace("_", "-").startsWith(prefix.toLowerCase()));

  if (targetLang === "hi-IN") {
    return (
      findLang("hi-in") ||
      findLang("hi") ||
      findLang("en-in") ||
      findLang("en-") ||
      voices[0] ||
      null
    );
  }
  if (targetLang === "en-US") {
    return findLang("en-us") || findLang("en-gb") || findLang("en-") || voices[0] || null;
  }
  return (
    findLang("en-in") ||
    findLang("en-gb") ||
    findLang("en-") ||
    findLang("hi-in") ||
    voices[0] ||
    null
  );
}

function pumpQueue(): void {
  if (!canSpeak() || isVoiceMuted()) {
    queue.length = 0;
    currentPriority = null;
    return;
  }
  if (window.speechSynthesis.speaking || queue.length === 0) return;

  // Highest priority first
  queue.sort((a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]);
  const next = queue.shift();
  if (!next) return;

  currentPriority = next.priority;
  const targetLang = detectUtteranceLang(next.text, next.lang ?? getVoiceLang());
  const utter = new SpeechSynthesisUtterance(next.text);
  const voice = pickVoice(targetLang);
  if (voice) utter.voice = voice;
  utter.lang = voice?.lang || targetLang;
  utter.rate = next.priority === "sos" ? 1.02 : 0.98;
  utter.volume = 1.0;

  let finished = false;
  const done = () => {
    if (finished) return;
    finished = true;
    if (speakTimeout) {
      clearTimeout(speakTimeout);
      speakTimeout = null;
    }
    currentPriority = null;
    pumpQueue();
  };
  utter.onend = done;
  utter.onerror = done;

  // Guard against Chrome's speechSynthesis occasionally hanging without firing onend
  speakTimeout = setTimeout(done, 12_000);

  try {
    if (window.speechSynthesis.paused) window.speechSynthesis.resume();
    window.speechSynthesis.speak(utter);
  } catch {
    done();
  }
}

export function speak(
  text: string,
  priority: VoicePriority = "maneuver",
  options?: { lang?: VoiceLangMode | undefined },
): void {
  const clean = text.trim();
  if (!clean || !canSpeak() || isVoiceMuted()) return;

  // SOS interrupts everything immediately; maneuver drops queued convoy chatter
  if (priority === "sos") {
    queue.length = 0;
    currentPriority = null;
    window.speechSynthesis.cancel();
    queue.push({ text: clean, priority, lang: options?.lang });
    pumpQueue();
    return;
  }

  if (priority === "maneuver") {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i]!.priority === "convoy") queue.splice(i, 1);
    }
    if (window.speechSynthesis.speaking && currentPriority === "convoy") {
      window.speechSynthesis.cancel();
      currentPriority = null;
    }
  }

  // Avoid duplicate consecutive messages in queue
  if (queue.some((q) => q.text === clean)) return;
  if (queue.length >= 4) queue.pop();
  queue.push({ text: clean, priority, lang: options?.lang });
  pumpQueue();
}

export function clearVoiceQueue(): void {
  queue.length = 0;
  currentPriority = null;
  if (speakTimeout) {
    clearTimeout(speakTimeout);
    speakTimeout = null;
  }
  if (canSpeak()) window.speechSynthesis.cancel();
}

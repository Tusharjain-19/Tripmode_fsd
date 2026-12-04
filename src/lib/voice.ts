export type VoicePriority = "sos" | "maneuver" | "convoy";

const PRIORITY_RANK: Record<VoicePriority, number> = {
  sos: 3,
  maneuver: 2,
  convoy: 1,
};

const MUTE_KEY = "tripmode.voiceMuted";
const AUTO_SPEAK_KEY = "tripmode.autoSpeakMessages";

let unlocked = false;
let currentPriority: VoicePriority | null = null;
let speakTimeout: ReturnType<typeof setTimeout> | null = null;
const queue: Array<{ text: string; priority: VoicePriority }> = [];

function canSpeak(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

export function isAutoSpeakMessages(): boolean {
  if (typeof localStorage === "undefined") return true;
  return localStorage.getItem(AUTO_SPEAK_KEY) !== "0";
}

export function setAutoSpeakMessages(enabled: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(AUTO_SPEAK_KEY, enabled ? "1" : "0");
    }
  } catch {
    // ignore storage errors
  }
}

export function isVoiceMuted(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(MUTE_KEY) === "1";
}

export function setVoiceMuted(muted: boolean): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
    }
  } catch {
    // ignore storage errors
  }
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
  if (unlocked || !canSpeak()) return;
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

function pickVoice(): SpeechSynthesisVoice | null {
  if (!canSpeak()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  return (
    voices.find((v) => v.lang.toLowerCase() === "en-in") ||
    voices.find((v) => v.lang.toLowerCase().startsWith("en-in")) ||
    voices.find((v) => v.lang.toLowerCase().startsWith("en-")) ||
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
  const utter = new SpeechSynthesisUtterance(next.text);
  const voice = pickVoice();
  if (voice) utter.voice = voice;
  utter.lang = voice?.lang || "en-IN";
  utter.rate = 1.0;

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

export function speak(text: string, priority: VoicePriority = "maneuver"): void {
  const clean = text.trim();
  if (!clean || !canSpeak() || isVoiceMuted()) return;

  // SOS interrupts everything immediately; maneuver drops queued convoy chatter
  if (priority === "sos") {
    queue.length = 0;
    currentPriority = null;
    window.speechSynthesis.cancel();
    queue.push({ text: clean, priority });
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
  queue.push({ text: clean, priority });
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

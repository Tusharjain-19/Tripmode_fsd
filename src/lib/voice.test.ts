import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cycleVoiceLang,
  detectUtteranceLang,
  formatIncomingSpeech,
  getVoiceLang,
  setVoiceLang,
} from "./voice";

describe("voice multi-language support", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => store.clear(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("defaults to auto (Hindi + English) and cycles cleanly across modes", () => {
    expect(getVoiceLang()).toBe("auto");
    expect(cycleVoiceLang()).toBe("en-IN");
    expect(getVoiceLang()).toBe("en-IN");
    expect(cycleVoiceLang()).toBe("hi-IN");
    expect(cycleVoiceLang()).toBe("en-US");
    expect(cycleVoiceLang()).toBe("auto");
    setVoiceLang("hi-IN");
    expect(getVoiceLang()).toBe("hi-IN");
  });

  it("detects Devanagari and Hinglish phrases in auto mode", () => {
    expect(detectUtteranceLang("भाई आगे रुकना", "auto")).toBe("hi-IN");
    expect(detectUtteranceLang("Arjun: bhai aage ruko", "auto")).toBe("hi-IN");
    expect(detectUtteranceLang("Stopping at the fuel pump ahead", "auto")).toBe("en-IN");
    expect(detectUtteranceLang("Stopping ahead", "en-US")).toBe("en-US");
  });

  it("formats SOS and chat alerts cleanly for voice synthesis", () => {
    expect(formatIncomingSpeech("sos", "Rohan", "SOS", "en-IN")).toContain(
      "Emergency S O S alert from Rohan",
    );
    expect(formatIncomingSpeech("chat", "Asha", "bhai chai pe ruke?", "auto")).toBe(
      "Asha: bhai chai pe ruke?",
    );
    expect(formatIncomingSpeech("chat", "Asha", "On my way", "en-IN")).toBe("Asha says, On my way");
  });
});

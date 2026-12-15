import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  initPwaInstall,
  isMobileWeb,
  isStandalonePwa,
  promptPwaInstall,
  type BeforeInstallPromptEvent,
} from "./pwa";

describe("PWA install helpers", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects standalone mode via display-mode media query", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q === "(display-mode: standalone)",
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    expect(isStandalonePwa()).toBe(true);
  });

  it("captures beforeinstallprompt and resolves user choice", async () => {
    initPwaInstall();
    const promptSpy = vi.fn().mockResolvedValue(undefined);
    const evt = new Event("beforeinstallprompt") as BeforeInstallPromptEvent;
    evt.prompt = promptSpy;
    evt.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });

    window.dispatchEvent(evt);
    const outcome = await promptPwaInstall();
    expect(promptSpy).toHaveBeenCalledTimes(1);
    expect(outcome).toBe("accepted");
  });

  it("identifies mobile web browsers cleanly", () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126.0 Mobile Safari/537.36",
    });
    expect(isMobileWeb()).toBe(true);
  });
});

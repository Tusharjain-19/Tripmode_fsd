import { describe, expect, it } from "vitest";
import { extractDeepLinkRoute } from "./native";

describe("extractDeepLinkRoute", () => {
  it("parses HTTPS convoy join links", () => {
    expect(extractDeepLinkRoute("https://tripmode.app/join/ab12cd")).toBe("/join/AB12CD");
    expect(extractDeepLinkRoute("https://convoy.example.com/join/XK9M4P/")).toBe("/join/XK9M4P");
  });

  it("parses custom tripmode:// convoy links", () => {
    expect(extractDeepLinkRoute("tripmode://join/q7w8e9")).toBe("/join/Q7W8E9");
    expect(extractDeepLinkRoute("tripmode://lobby/trip_123")).toBe("/lobby/trip_123");
    expect(extractDeepLinkRoute("tripmode://trip/trip_123")).toBe("/trip/trip_123");
  });

  it("parses query parameter ?code= links", () => {
    expect(extractDeepLinkRoute("https://tripmode.app/?code=z9x8c7")).toBe("/join/Z9X8C7");
  });

  it("rejects unsupported protocols and unknown paths", () => {
    expect(extractDeepLinkRoute("javascript:alert(1)")).toBeNull();
    expect(extractDeepLinkRoute("https://tripmode.app/unknown/page")).toBeNull();
    expect(extractDeepLinkRoute("")).toBeNull();
  });
});

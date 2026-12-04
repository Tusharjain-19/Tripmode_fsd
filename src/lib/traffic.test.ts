import { describe, expect, it } from "vitest";
import { buildTrafficFeatures, evaluateAlternatives, extractCoords } from "./traffic";

describe("traffic helpers", () => {
  const sampleCoords: [number, number][] = [
    [75.78, 26.91],
    [75.79, 26.915],
    [75.8, 26.92],
    [75.81, 26.925],
    [75.82, 26.93],
    [75.83, 26.935],
    [75.84, 26.94],
  ];

  it("extracts coordinates cleanly from both GeoJSON LineString and raw arrays", () => {
    expect(extractCoords({ type: "LineString", coordinates: sampleCoords })).toEqual(sampleCoords);
    expect(extractCoords(sampleCoords)).toEqual(sampleCoords);
    expect(extractCoords(null)).toEqual([]);
  });

  it("colors heavy congestion from spans, slow convoy probes, or simulated jams", () => {
    const feats = buildTrafficFeatures(
      sampleCoords,
      [
        [0, 3, "fast"],
        [3, 5, "moderate"],
        [5, 6, "heavy"],
      ],
      [],
      "full",
    );
    expect(
      feats.some((f) => f.properties.level === "fast" && f.properties.color === "#1E8E3E"),
    ).toBe(true);
    expect(
      feats.some((f) => f.properties.level === "moderate" && f.properties.color === "#F9AB00"),
    ).toBe(true);
    expect(
      feats.some((f) => f.properties.level === "heavy" && f.properties.color === "#D93025"),
    ).toBe(true);

    const jamFeats = buildTrafficFeatures(sampleCoords, undefined, [], "incidents", true);
    expect(jamFeats.some((f) => f.properties.level === "heavy")).toBe(true);
    expect(jamFeats.some((f) => f.properties.level === "fast")).toBe(false);
  });

  it("identifies faster vs similar ETA alternate paths cleanly", () => {
    const { callouts, recommendedSwitch } = evaluateAlternatives(
      [
        { durationMin: 120, hasTolls: true, coords: sampleCoords },
        { durationMin: 122, hasTolls: false, coords: sampleCoords },
        { durationMin: 112, hasTolls: true, coords: sampleCoords },
      ],
      0,
      0,
    );
    expect(callouts.find((c) => c.index === 1)?.tone).toBe("similar");
    expect(callouts.find((c) => c.index === 1)?.label).toContain("Similar ETA");
    expect(callouts.find((c) => c.index === 1)?.label).toContain("No tolls");
    expect(callouts.find((c) => c.index === 2)?.tone).toBe("faster");
    expect(recommendedSwitch?.index).toBe(2);
  });
});

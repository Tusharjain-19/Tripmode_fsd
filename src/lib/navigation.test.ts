import { describe, expect, it } from "vitest";
import { NavigationEngine, snapFixToRoute } from "./navigation";

const STRAIGHT_ROUTE = {
  distanceKm: 1.1,
  durationMin: 2,
  destinationName: "Hawa Mahal",
  geometry: [
    [75.7873, 26.9124],
    [75.7873, 26.917],
    [75.792, 26.917],
  ] as [number, number][],
  legs: [
    {
      distance: 1100,
      duration: 120,
      summary: "MI Road",
      steps: [
        {
          distance: 510,
          duration: 55,
          name: "Mirza Ismail Road",
          maneuver: {
            type: "depart",
            modifier: "straight",
            bearing_after: 0,
            location: [75.7873, 26.9124],
          },
        },
        {
          distance: 480,
          duration: 50,
          name: "Johari Bazar Road",
          maneuver: {
            type: "turn",
            modifier: "right",
            bearing_after: 90,
            location: [75.7873, 26.917],
          },
        },
        {
          distance: 0,
          duration: 0,
          name: "Hawa Mahal",
          maneuver: {
            type: "arrive",
            location: [75.792, 26.917],
          },
        },
      ],
    },
  ],
};

describe("snapFixToRoute", () => {
  it("snaps noisy lateral GPS drift within 35 m back to route centerline", () => {
    const snapped = snapFixToRoute(
      { lng: 75.78742, lat: 26.9145, heading: 5 }, // ~12m east of centerline
      STRAIGHT_ROUTE.geometry,
    );
    expect(snapped.snapped).toBe(true);
    expect(Math.abs(snapped.lng - 75.7873)).toBeLessThan(0.00001);
    expect(snapped.heading).toBe(0);
  });

  it("does not snap when far off-route (> 35 m)", () => {
    const snapped = snapFixToRoute(
      { lng: 75.789, lat: 26.9145, heading: 0 }, // ~170m east
      STRAIGHT_ROUTE.geometry,
    );
    expect(snapped.snapped).toBe(false);
    expect(snapped.lng).toBe(75.789);
    expect(snapped.offsetM).toBeGreaterThan(100);
  });
});

describe("NavigationEngine", () => {
  it("compiles OSRM step instructions, tracks maneuver distance, and detects arrival", () => {
    const engine = new NavigationEngine(STRAIGHT_ROUTE);

    const early = engine.update({ lng: 75.7873, lat: 26.914, speedMs: 10, heading: 0 });
    expect(early.stepIndex).toBe(1);
    expect(early.instruction.toLowerCase()).toContain("turn right");
    expect(early.instruction).toContain("Johari Bazar Road");
    expect(early.icon).toBe("turn_right");
    expect(early.offRoute).toBe(false);
    expect(early.arrived).toBe(false);
    expect(early.voicePrompt?.key).toBe("step-1-500");

    // Near destination (< 50m)
    const end = engine.update({ lng: 75.79185, lat: 26.917, speedMs: 4, heading: 90 });
    expect(end.arrived).toBe(true);
    expect(end.stepIndex).toBe(2);
    expect(end.icon).toBe("flag");
  });

  it("triggers offRoute only after 3 consecutive off-route fixes while moving > 5 km/h", () => {
    const engine = new NavigationEngine(STRAIGHT_ROUTE);
    const f1 = engine.update({ lng: 75.789, lat: 26.914, speedMs: 8, heading: 90 });
    const f2 = engine.update({ lng: 75.7892, lat: 26.914, speedMs: 8, heading: 90 });
    expect(f1.offRoute).toBe(false);
    expect(f2.offRoute).toBe(false);

    const f3 = engine.update({ lng: 75.7894, lat: 26.914, speedMs: 8, heading: 90 });
    expect(f3.offRoute).toBe(true);
  });
});

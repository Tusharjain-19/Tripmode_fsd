import { describe, expect, it } from "vitest";
import {
  adjacentGaps,
  calculateDisciplineScore,
  calculateRegroupSpeed,
  classify,
  findConvoyMergePlan,
  gapsToLeader,
  leaderId,
  pointAt,
  routeProgress,
  stackRows,
} from "./convoy";

const line = [
  { x: 0, y: 0 },
  { x: 1000, y: 0 },
  { x: 1000, y: 1000 },
];

describe("route geometry", () => {
  it("projects a point onto the route", () => {
    const r = routeProgress(line, { x: 1000, y: 400 });
    expect(r.progress).toBeCloseTo(1400);
    expect(r.offset).toBeCloseTo(0);
  });
  it("reports perpendicular offset", () => {
    expect(routeProgress(line, { x: 500, y: 200 }).offset).toBeCloseTo(200);
  });
  it("finds a point along the route", () => {
    expect(pointAt(line, 1500).p).toEqual({ x: 1000, y: 500 });
  });
});

describe("leader and gaps", () => {
  const two = [
    { id: "A", progressM: 5000 },
    { id: "B", progressM: 2000 },
  ];
  it("2 vehicles", () => {
    expect(leaderId(two)).toBe("A");
    expect(gapsToLeader(two)).toEqual({ A: 0, B: 3000 });
  });
  it("5 vehicles in reversed input order", () => {
    const five = [1, 2, 3, 4, 5].map((n) => ({ id: `V${n}`, progressM: n * 1000 }));
    expect(leaderId(five)).toBe("V5");
    expect(adjacentGaps(five).map((g) => g.behind)).toEqual(["V4", "V3", "V2", "V1"]);
    expect(adjacentGaps(five).every((g) => g.gapM === 1000)).toBe(true);
  });
  it("10 vehicles with equal progress keep a stable leader", () => {
    const ten = Array.from({ length: 10 }, (_, i) => ({ id: `V${i}`, progressM: 7000 }));
    expect(leaderId(ten)).toBe("V0");
    expect(Object.values(gapsToLeader(ten)).every((g) => g === 0)).toBe(true);
  });
});

describe("status classification", () => {
  const base = { gapM: 0, thresholdM: 3000, stoppedForS: 0, offRouteForS: 0, sinceUpdateS: 0 };
  it("behind when gap exceeds the host threshold", () => {
    expect(classify({ ...base, gapM: 3001 })).toBe("behind");
    expect(classify({ ...base, gapM: 3000 })).toBe("following");
  });
  it("stopped after 3 minutes", () =>
    expect(classify({ ...base, stoppedForS: 180 })).toBe("stopped"));
  it("off route after 30 seconds", () =>
    expect(classify({ ...base, offRouteForS: 30 })).toBe("offroute"));
  it("stale after 15 s, offline after 60 s", () => {
    expect(classify({ ...base, sinceUpdateS: 15 })).toBe("stale");
    expect(classify({ ...base, sinceUpdateS: 60 })).toBe("offline");
  });
});

describe("rail collision stacking", () => {
  it("stacks overlapping chips into separate rows", () => {
    const rows = stackRows(
      [
        { id: "A", x: 100 },
        { id: "B", x: 110 },
        { id: "C", x: 300 },
      ],
      32,
    );
    expect(rows).toEqual({ A: 0, B: 1, C: 0 });
  });
});

describe("convoy anti-separation accordion advisor", () => {
  it("recommends cruising pace when tail vehicle is separated", () => {
    const pace = calculateRegroupSpeed(90, 50, 4000, 1500);
    expect(pace.shouldSlowDown).toBe(true);
    expect(pace.paceSpeedKmh).toBeLessThan(90);
    expect(pace.paceSpeedKmh).toBeGreaterThanOrEqual(35);
    expect(pace.catchupMinutes).toBeGreaterThan(0);
  });

  it("indicates convoy in formation when within threshold", () => {
    const pace = calculateRegroupSpeed(80, 78, 1200, 2000);
    expect(pace.shouldSlowDown).toBe(false);
    expect(pace.excessGapM).toBe(0);
  });

  it("advises leader to pull over when tail vehicle is stopped", () => {
    const pace = calculateRegroupSpeed(70, 0, 3000, 1500);
    expect(pace.shouldSlowDown).toBe(true);
    expect(pace.paceSpeedKmh).toBe(0);
    expect(pace.message).toContain("stopped");
    expect(pace.message).toContain("pull over");
  });
});

describe("convoy discipline score", () => {
  it("awards high grade when vehicles remain grouped without strays", () => {
    const result = calculateDisciplineScore(100, 95, 0);
    expect(result.score).toBeGreaterThanOrEqual(90);
    expect(result.grade).toBe("A+");
  });

  it("penalizes stray events appropriately", () => {
    const result = calculateDisciplineScore(100, 80, 2);
    expect(result.score).toBeLessThan(75);
    expect(result.strayCount).toBe(2);
  });
});

describe("convoy road merge planner", () => {
  it("picks a forward merge point along the shared convoy corridor", () => {
    const corridor: [number, number][] = [
      [75.78, 26.91],
      [75.79, 26.91],
      [75.8, 26.91],
      [75.81, 26.91],
      [75.82, 26.91],
    ];
    // Phone starting ~1.1km south of the 2nd point on the corridor
    const plan = findConvoyMergePlan(corridor, [75.79, 26.9], 350);
    expect(plan).not.toBeNull();
    expect(plan!.distToCorridorM).toBeGreaterThan(800);
    expect(plan!.mergeIndex).toBeGreaterThanOrEqual(2);
    expect(plan!.tailCoords[0]).toEqual(plan!.mergeCoord);
    expect(plan!.tailCoords[plan!.tailCoords.length - 1]).toEqual(corridor[4]);
    expect(plan!.nearDestination).toBe(false);
  });
});

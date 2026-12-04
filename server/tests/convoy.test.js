import { describe, expect, it } from "vitest";
import { computeConvoyStatuses } from "../lib/convoy.js";

describe("server convoy status thresholds", () => {
  it("classifies Leading, In formation, Drifting, Separated, Arrived, and Offline", () => {
    const now = Date.now();
    const list = computeConvoyStatuses(
      [
        { userId: "a", alongKm: 50, online: true, arrived: false, lastSeenAt: now },
        { userId: "b", alongKm: 49, online: true, arrived: false, lastSeenAt: now }, // gap 1 <= 1.5
        { userId: "c", alongKm: 47.5, online: true, arrived: false, lastSeenAt: now }, // gap 2.5 <= 3
        { userId: "d", alongKm: 45, online: true, arrived: false, lastSeenAt: now }, // gap 5 > 3
        { userId: "e", alongKm: 60, online: true, arrived: true, lastSeenAt: now },
        { userId: "f", alongKm: 40, online: false, arrived: false, lastSeenAt: now },
      ],
      3,
      now,
    );

    const byId = Object.fromEntries(list.map((m) => [m.userId, m]));
    expect(byId.a.status).toBe("Leading");
    expect(byId.b.status).toBe("In formation");
    expect(byId.c.status).toBe("Drifting");
    expect(byId.d.status).toBe("Separated");
    expect(byId.e.status).toBe("Arrived");
    expect(byId.f.status).toBe("Offline");
  });
});

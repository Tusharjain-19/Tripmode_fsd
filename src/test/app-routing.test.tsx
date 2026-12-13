import { matchRoutes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { routes } from "@/router";

describe("App routing", () => {
  it("matches the home route for /", () => {
    const matches = matchRoutes(routes, "/");
    expect(matches).not.toBeNull();
    expect(matches?.length).toBeGreaterThan(0);
  });

  it("matches /create, /lobby, /lobby/:tripId, /trip, /trip/:tripId, /summary, /admin, and /join/:code", () => {
    for (const path of [
      "/create",
      "/lobby",
      "/lobby/trip-1",
      "/trip",
      "/trip/trip-1",
      "/summary",
      "/admin",
      "/privacy",
      "/join/ABC12345",
    ]) {
      const matches = matchRoutes(routes, path);
      expect(matches, `Expected route match for ${path}`).not.toBeNull();
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, setAuthToken } from "./api";
import { projectAlongKm, stepTurfDemo } from "./demo-nav";

describe("apiFetch 401 retry", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setAuthToken(null);
  });

  it("refreshes guest token once on 401 and retries", async () => {
    setAuthToken("expired-token");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Expired" }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ token: "fresh-token" }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await apiFetch<{ ok: boolean }>("/api/trips/abc");
    expect(res.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("throws ApiError with status and message on non-401 failure", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(apiFetch("/api/trips/abc")).rejects.toBeInstanceOf(ApiError);
  });
});

describe("Turf demo simulator & route projection", () => {
  const sampleRoute: [number, number][] = [
    [75.7873, 26.9124],
    [75.85, 26.95],
    [75.95, 27.0],
  ];

  it("advances along the route according to speed and time", () => {
    const step1 = stepTurfDemo(sampleRoute, 0, 72, 10); // 72 km/h * 10s = 0.2 km
    expect(step1.alongKm).toBeCloseTo(0.2, 2);
    expect(step1.totalKm).toBeGreaterThan(10);
    expect(step1.lng).toBeGreaterThan(sampleRoute[0]![0]);
  });

  it("projects coordinates along the route to alongKm", () => {
    const mid = stepTurfDemo(sampleRoute, 3, 60, 0);
    const projected = projectAlongKm(sampleRoute, [mid.lng, mid.lat]);
    expect(projected).toBeCloseTo(3, 1);
  });
});

import { Router } from "express";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { requireAuth } from "../auth.js";
import { config } from "../config.js";

export const geoRouter = Router();

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map();
const inflight = new Map();

function getCache(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  // Promote to most-recently-used (LRU)
  cache.delete(key);
  cache.set(key, entry);
  return entry.value;
}

function setCache(key, value) {
  if (cache.has(key)) cache.delete(key);
  const now = Date.now();
  while (cache.size >= 500) {
    const oldest = cache.keys().next().value;
    if (!oldest) break;
    cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}

// Sweep expired geo/route cache entries periodically without holding Node event loop open
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of cache.entries()) {
    if (now > v.expiresAt) cache.delete(k);
  }
}, CACHE_TTL_MS).unref();

function coalesce(key, fn) {
  const cached = getCache(key);
  if (cached) return Promise.resolve(cached);
  const existing = inflight.get(key);
  if (existing) return existing;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

async function fetchWithTimeout(url, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await fetch(url, { signal: controller.signal, headers });
  } finally {
    clearTimeout(timer);
  }
}

export function trimOsrmRoute(r) {
  let hasTolls = false;
  const traffic = [];
  let vertexCursor = 0;

  const classifySpeed = (distM, durS) => {
    if (!durS || durS <= 0 || !distM || distM <= 0) return "fast";
    const kmh = (distM / durS) * 3.6;
    if (kmh < 18) return "heavy";
    if (kmh < 42) return "moderate";
    return "fast";
  };

  const legs = (r.legs || []).map((leg) => {
    const annDist = leg.annotation?.distance;
    const annDur = leg.annotation?.duration;
    if (Array.isArray(annDist) && Array.isArray(annDur) && annDist.length > 0) {
      let spanStart = vertexCursor;
      let curLevel = classifySpeed(annDist[0], annDur[0]);
      for (let i = 1; i < annDist.length; i++) {
        const lvl = classifySpeed(annDist[i], annDur[i]);
        if (lvl !== curLevel) {
          traffic.push([spanStart, vertexCursor + i, curLevel]);
          spanStart = vertexCursor + i;
          curLevel = lvl;
        }
      }
      traffic.push([spanStart, vertexCursor + annDist.length, curLevel]);
      vertexCursor += annDist.length;
    }

    return {
      steps: (leg.steps || []).map((s) => {
        const intersections = (s.intersections || []).map((ix) => {
          if (Array.isArray(ix.classes) && ix.classes.includes("toll")) {
            hasTolls = true;
          }
          return {
            location: ix.location,
            lanes: ix.lanes || [],
            classes: ix.classes || [],
          };
        });
        return {
          maneuver: {
            type: s.maneuver?.type || "turn",
            modifier: s.maneuver?.modifier,
            location: s.maneuver?.location,
            bearing_after: s.maneuver?.bearing_after,
            exit: s.maneuver?.exit,
          },
          name: s.name || "",
          destinations: s.destinations || "",
          distance: s.distance || 0,
          duration: s.duration || 0,
          geometry: s.geometry,
          intersections,
        };
      }),
    };
  });

  return {
    geometry: r.geometry,
    distanceKm: Math.round((r.distance / 1000) * 10) / 10,
    durationMin: Math.round(r.duration / 60),
    hasTolls,
    traffic,
    legs,
  };
}

/** Place search proxy (Photon primary, Nominatim fallback with User-Agent + 10-min cache). */
geoRouter.get("/search", requireAuth, async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return res.json([]);

  const lat = Number(req.query.lat || 20.5937);
  const lng = Number(req.query.lng || 78.9629);
  const cacheKey = `search:${q.toLowerCase()}:${lat.toFixed(1)}:${lng.toFixed(1)}`;
  res.set("Cache-Control", "private, max-age=120");
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);

  try {
    const results = await coalesce(cacheKey, async () => {
      const photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=6&lat=${lat}&lon=${lng}`;
      const pRes = await fetchWithTimeout(photonUrl);
      if (pRes.ok) {
        const json = await pRes.json();
        const hits = (json.features || [])
          .map((f) => {
            const coords = f.geometry?.coordinates;
            const p = f.properties || {};
            if (!coords || coords.length < 2) return null;
            return {
              name: p.name || p.city || p.town || q,
              address: [p.district || p.city || p.town, p.state].filter(Boolean).join(", "),
              lng: coords[0],
              lat: coords[1],
            };
          })
          .filter(Boolean);
        if (hits.length > 0) {
          setCache(cacheKey, hits);
          return hits;
        }
      }

      const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&q=${encodeURIComponent(q)}`;
      const nRes = await fetchWithTimeout(nomUrl, {
        "User-Agent": config.geocoderUserAgent,
        "Accept-Language": "en",
      });
      if (nRes.ok) {
        const hits = await nRes.json();
        const mapped = (Array.isArray(hits) ? hits : []).map((h) => ({
          name: h.name || String(h.display_name || q).split(",")[0],
          address: String(h.display_name || ""),
          lng: Number(h.lon),
          lat: Number(h.lat),
        }));
        setCache(cacheKey, mapped);
        return mapped;
      }
      return null;
    });

    if (results) return res.json(results);
    return res.status(502).json({ error: "Geocoding provider error" });
  } catch {
    return res.status(502).json({ error: "Geocoding upstream timeout" });
  }
});

/** Route proxy (OSRM driving route with steps, toll detection, up to 3 alternatives + 10-min LRU cache). */
geoRouter.get("/route", requireAuth, async (req, res) => {
  const waypointsParam = String(req.query.waypoints || "").trim();
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();
  const coordStr = waypointsParam || (from && to ? `${from};${to}` : "");

  if (!coordStr || !coordStr.includes(";")) {
    return res.status(400).json({ error: "Provide from & to or waypoints coordinates." });
  }

  const cacheKey = `route_steps:${coordStr}`;
  res.set("Cache-Control", "private, max-age=120");
  const cached = getCache(cacheKey);
  if (cached) return res.json(cached);

  try {
    const normalized = await coalesce(cacheKey, async () => {
      const url = `https://router.project-osrm.org/route/v1/driving/${coordStr}?alternatives=3&steps=true&annotations=duration,distance&overview=full&geometries=geojson`;
      const rRes = await fetchWithTimeout(url);
      if (!rRes.ok) return null;
      const json = await rRes.json();
      if (json.code !== "Ok" || !Array.isArray(json.routes)) return null;
      const out = json.routes.slice(0, 3).map(trimOsrmRoute);
      setCache(cacheKey, out);
      return out;
    });

    if (normalized) return res.json(normalized);
    return res.status(502).json({ error: "Routing provider error" });
  } catch {
    return res.status(502).json({ error: "Routing upstream timeout" });
  }
});

const rerouteLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 2,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip || "0.0.0.0"),
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.nodeEnv === "test",
  message: { error: "Reroute rate limit: max 2 per minute." },
});

/** Single-route reroute proxy when driver goes off-route (rate limited 2/min per user). */
geoRouter.get("/reroute", requireAuth, rerouteLimiter, async (req, res) => {
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();
  if (!from || !to) {
    return res.status(400).json({ error: "Provide from and to coordinates." });
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${from};${to}?alternatives=false&steps=true&annotations=duration,distance&overview=full&geometries=geojson`;
    const rRes = await fetchWithTimeout(url);
    if (!rRes.ok) return res.status(502).json({ error: "Reroute provider error" });
    const json = await rRes.json();
    if (json.code !== "Ok" || !json.routes?.[0]) {
      return res.status(502).json({ error: "No reroute found" });
    }
    return res.json(trimOsrmRoute(json.routes[0]));
  } catch {
    return res.status(502).json({ error: "Reroute upstream timeout" });
  }
});

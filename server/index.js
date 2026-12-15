import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { Server as SocketIOServer } from "socket.io";
import { config } from "./config.js";
import { createPushService } from "./lib/push.js";
import { createAdminRouter } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { geoRouter } from "./routes/geo.js";
import { createNotificationsRouter } from "./routes/notifications.js";
import { createTripsRouter, flushPendingPositions } from "./routes/trips.js";
import { registerSocketHandlers } from "./socket.js";
import { closeStore, getStoreKind, initStore, store } from "./store.js";

/** Build Express + HTTP + Socket.IO app (exported for integration tests). */
export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  const httpServer = http.createServer(app);

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.clientOrigins,
      credentials: true,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
    },
    maxHttpBufferSize: 512 * 1024, // 512 KB cap for 10s Opus voice clips
  });

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", "blob:"],
          workerSrc: ["'self'", "blob:"],
          styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          fontSrc: ["'self'", "data:", "https://fonts.gstatic.com"],
          imgSrc: [
            "'self'",
            "data:",
            "blob:",
            "https://tiles.openfreemap.org",
            "https://*.openfreemap.org",
          ],
          connectSrc: [
            "'self'",
            "https://tripmode-fsd.onrender.com",
            "wss://tripmode-fsd.onrender.com",
            "https://tiles.openfreemap.org",
            "https://*.openfreemap.org",
            "https://router.project-osrm.org",
            "https://photon.komoot.io",
            "https://nominatim.openstreetmap.org",
            "ws:",
            "wss:",
          ],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(
    cors({
      origin: config.clientOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "2mb" }));

  const globalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => config.nodeEnv === "test",
    message: { error: "Too many requests, please slow down." },
  });
  app.use("/api", globalLimiter);

  app.get("/api/health", (_req, res) => {
    const db = getStoreKind();
    res.json({
      ok: true,
      db,
      database: db === "mongo" ? "mongodb" : "in-memory",
    });
  });

  // Android App Links (Digital Asset Links) verification endpoint
  app.get("/.well-known/assetlinks.json", (_req, res) => {
    const publicAssetLinks = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../public/.well-known/assetlinks.json",
    );
    if (config.androidAppSha256) {
      const fingerprints = config.androidAppSha256
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      return res.type("application/json").json([
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: config.androidPackageName || "com.tripmode.app",
            sha256_cert_fingerprints: fingerprints,
          },
        },
      ]);
    }
    if (fs.existsSync(publicAssetLinks)) {
      return res.type("application/json").sendFile(publicAssetLinks, { dotfiles: "allow" });
    }
    return res.status(404).json({ error: "assetlinks.json not configured" });
  });

  const pushService = createPushService(io);

  app.use("/api/auth", authRouter);
  app.use("/api/geo", geoRouter);
  app.use("/api", createNotificationsRouter(pushService));
  app.use("/api", createTripsRouter(io, pushService));
  app.use("/api", createAdminRouter(io));

  registerSocketHandlers(io);

  // Return structured JSON for unmatched API paths and Express middleware errors (never HTML)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found" });
  });

  // Serve built React SPA when running all-in-one production server (e.g. Render / Railway)
  const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist");
  const distIndex = path.join(distDir, "index.html");
  if ((config.isProd || process.env.SERVE_STATIC === "true") && fs.existsSync(distIndex)) {
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html") || filePath.endsWith("sw.js")) {
            res.setHeader("Cache-Control", "no-cache");
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else {
            res.setHeader("Cache-Control", "public, max-age=86400");
          }
        },
      }),
    );

    app.use((req, res, next) => {
      if (
        req.method === "GET" &&
        !req.path.startsWith("/api") &&
        !req.path.startsWith("/socket.io")
      ) {
        return res.sendFile(distIndex);
      }
      return next();
    });
  }

  // Express requires 4 parameters on error-handling middleware so Function.length === 4.
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "Request payload too large. Try fewer waypoints." });
    }
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
      return res.status(400).json({ error: "Invalid JSON request body." });
    }
    const status = typeof err?.status === "number" ? err.status : 500;
    return res.status(status).json({ error: err?.message || "Internal server error" });
  });

  return { app, httpServer, io };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  await initStore();
  const { httpServer } = createApp();

  const server = httpServer.listen(config.port, () => {
    console.log(`[TripMode Server] Running on http://localhost:${config.port}`);
  });

  // Periodic memory cleanup for ended trips (> 24h) in in-memory mode
  setInterval(
    () => {
      void store.pruneExpiredTrips?.();
    },
    30 * 60 * 1000,
  ).unref();

  const shutdown = async () => {
    console.log("[TripMode Server] Shutting down gracefully...");
    server.close(async () => {
      await flushPendingPositions();
      await closeStore();
      process.exit(0);
    });
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

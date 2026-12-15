import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: z.string().optional().default(""),
  JWT_SECRET: z.string().optional().default(""),
  CLIENT_ORIGIN: z.string().default("http://localhost:5173"),
  RENDER_EXTERNAL_URL: z.string().optional().default(""),
  ADMIN_EMAIL: z.string().email().default("admin@tripmode.app"),
  ADMIN_PASSWORD: z.string().optional().default("admin123"),
  ADMIN_PASSWORD_HASH: z.string().optional().default(""),
  GEOCODER_USER_AGENT: z.string().default("TripMode/1.0 (contact@tripmode.app)"),
  VAPID_PUBLIC_KEY: z.string().optional().default(""),
  VAPID_PRIVATE_KEY: z.string().optional().default(""),
  VAPID_SUBJECT: z.string().default("mailto:admin@tripmode.app"),
  ANDROID_PACKAGE_NAME: z.string().default("com.tripmode.app"),
  ANDROID_APP_SHA256: z.string().optional().default(""),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("[Config] Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = parsed.data;
const isProd = env.NODE_ENV === "production";

const cleanMongoUri =
  env.MONGODB_URI &&
  !env.MONGODB_URI.includes("<username>") &&
  !env.MONGODB_URI.includes("<user>") &&
  !env.MONGODB_URI.includes("<cluster>")
    ? env.MONGODB_URI.trim()
    : "";

if (isProd) {
  if (!cleanMongoUri) {
    throw new Error("MONGODB_URI is required in NODE_ENV=production");
  }
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32 || env.JWT_SECRET.includes("replace-with")) {
    throw new Error("A strong JWT_SECRET (>= 32 chars) is required in NODE_ENV=production");
  }
}

const renderOrigin = env.RENDER_EXTERNAL_URL.trim().replace(/\/$/, "");
const clientOrigins = env.CLIENT_ORIGIN.split(",")
  .map((s) => s.trim().replace(/\/$/, ""))
  .filter(Boolean);

export const config = {
  port: env.PORT,
  nodeEnv: env.NODE_ENV,
  isProd,
  mongoUri: cleanMongoUri,
  jwtSecret: env.JWT_SECRET || "tripmode-dev-secret-change-in-production",
  clientOrigins: Array.from(
    new Set([
      ...clientOrigins,
      ...(renderOrigin ? [renderOrigin] : []),
      "https://localhost",
      "capacitor://localhost",
      ...(isProd ? [] : ["http://localhost", "http://localhost:5173", "http://127.0.0.1:5173"]),
    ]),
  ),
  adminEmail: env.ADMIN_EMAIL,
  adminPassword: env.ADMIN_PASSWORD,
  hasExplicitAdminPassword: Boolean(process.env.ADMIN_PASSWORD?.trim()),
  adminPasswordHash: env.ADMIN_PASSWORD_HASH,
  geocoderUserAgent: env.GEOCODER_USER_AGENT,
  vapidPublicKey: env.VAPID_PUBLIC_KEY.trim(),
  vapidPrivateKey: env.VAPID_PRIVATE_KEY.trim(),
  vapidSubject: env.VAPID_SUBJECT.trim(),
  androidPackageName: env.ANDROID_PACKAGE_NAME.trim(),
  androidAppSha256: env.ANDROID_APP_SHA256.trim(),
};

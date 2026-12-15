import bcrypt from "bcryptjs";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { requireAuth, signToken } from "../auth.js";
import { config } from "../config.js";
import { generateGuestId } from "../lib/inviteCode.js";

export const authRouter = Router();

const authLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.nodeEnv === "test",
  message: { error: "Too many auth attempts, please try again in a minute." },
});

authRouter.use(authLimiter);

/** Issue an anonymous guest device JWT so drivers don't face a login wall. */
authRouter.post("/guest", (_req, res) => {
  const userId = `g_${generateGuestId()}`;
  const user = { id: userId, email: null, isAnonymous: true, isAdmin: false };
  const token = signToken({ sub: userId, role: "guest", isAnonymous: true, isAdmin: false }, "24h");
  res.json({ token, userId, user });
});

const loginSchema = z
  .object({
    email: z.string().email(),
    password: z.string().min(1).max(200),
  })
  .strict();

/** Admin email + password login for the Admin Console (supports bcrypt hash or dev password). */
authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Valid email and password are required." });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const password = parsed.data.password;

  if (email !== config.adminEmail.toLowerCase()) {
    return res.status(401).json({ error: "Wrong email or password." });
  }

  let ok = false;
  if (config.adminPasswordHash) {
    ok = await bcrypt.compare(password, config.adminPasswordHash);
  } else if (!config.isProd || config.hasExplicitAdminPassword) {
    ok = password === config.adminPassword;
  }

  if (!ok) {
    return res.status(401).json({ error: "Wrong email or password." });
  }

  const user = { id: "admin_1", email: config.adminEmail, isAnonymous: false, isAdmin: true };
  const token = signToken(
    { sub: user.id, email: user.email, role: "admin", isAnonymous: false, isAdmin: true },
    "12h",
  );
  return res.json({ token, user });
});

/** Verify current token and return current user profile. */
authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.user });
});

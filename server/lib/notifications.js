import crypto from "node:crypto";
import { config } from "../config.js";
import { getStoreKind, store } from "../store.js";

const COORD_RE = /(?:^|[^\d])-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}(?:[^\d]|$)/;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_RE = /(?:\+?\d[\s-]?){10,14}/;

/** Reject accidental GPS coordinates, emails, or phone numbers in broadcast notices. */
export function containsPii(text) {
  if (!text) return false;
  return COORD_RE.test(text) || EMAIL_RE.test(text) || PHONE_RE.test(text);
}

export function createAutomationEngine(io) {
  const rules = [
    {
      id: "safety_advisory",
      name: "Convoy Safety Advisory",
      description:
        "Automatically broadcasts a hands-free safety reminder when convoys go live (counts only, zero location tracking).",
      enabled: true,
      cooldownMin: 120,
      lastRunAt: null,
      tone: "info",
    },
    {
      id: "privacy_purge_audit",
      name: "Auto Privacy Purge",
      description:
        "Automatically sweeps ended trips (>24h) and verifies zero GPS positions remain stored.",
      enabled: true,
      cooldownMin: 30,
      retentionHours: 24,
      lastRunAt: null,
      tone: "info",
    },
    {
      id: "system_health_guard",
      name: "Database Health Guard",
      description:
        "Broadcasts a temporary caution notice if the server falls back from MongoDB to in-memory storage.",
      enabled: true,
      cooldownMin: 60,
      lastRunAt: null,
      tone: "caution",
    },
  ];

  const auditLog = [];
  let hydrated = false;
  const ensureHydrated = async () => {
    if (hydrated) return;
    hydrated = true;
    try {
      const [savedRules, savedAudit] = await Promise.all([
        store.getAdminRules?.() || [],
        store.listAdminAudit?.(50) || [],
      ]);
      for (const sr of savedRules) {
        const target = rules.find((r) => r.id === sr.id);
        if (target) {
          if (typeof sr.enabled === "boolean") target.enabled = sr.enabled;
          if (typeof sr.cooldownMin === "number") target.cooldownMin = sr.cooldownMin;
          if (typeof sr.retentionHours === "number") target.retentionHours = sr.retentionHours;
          if (sr.lastRunAt) target.lastRunAt = sr.lastRunAt;
        }
      }
      if (savedAudit.length > 0 && auditLog.length === 0) {
        auditLog.push(...savedAudit);
      }
    } catch {
      // ignore hydration errors
    }
  };
  void ensureHydrated();

  const pushAudit = (ruleId, label, outcome) => {
    const entry = {
      id: crypto.randomUUID(),
      ruleId,
      label,
      outcome,
      at: new Date().toISOString(),
    };
    auditLog.unshift(entry);
    if (auditLog.length > 50) auditLog.length = 50;
    void store.appendAdminAudit?.(entry)?.catch?.(() => undefined);
  };

  async function publishAutoNotice({ ruleId, title, body, tone, ttlHours }) {
    // Avoid stacking duplicate active auto notices from the same rule
    const existing = await store.listAnnouncements(true);
    if (existing.some((a) => a.rule_id === ruleId && a.active)) {
      return null;
    }
    const expires_at = ttlHours ? new Date(Date.now() + ttlHours * 3600 * 1000) : null;
    const created = await store.createAnnouncement({
      title,
      body,
      tone,
      active: true,
      source: "auto",
      rule_id: ruleId,
      expires_at,
    });
    io.emit("announcements:changed");
    return created;
  }

  async function runRule(ruleId, force = false) {
    const rule = rules.find((r) => r.id === ruleId);
    if (!rule) return { ok: false, reason: "Rule not found" };
    if (!force && !rule.enabled) return { ok: false, reason: "Rule disabled" };

    const nowMs = Date.now();
    if (!force && rule.lastRunAt) {
      const elapsedMin = (nowMs - Date.parse(rule.lastRunAt)) / 60_000;
      if (elapsedMin < rule.cooldownMin) {
        return { ok: false, reason: "Cooldown active" };
      }
    }

    rule.lastRunAt = new Date(nowMs).toISOString();
    void store.saveAdminRule?.(rule.id, { lastRunAt: rule.lastRunAt })?.catch?.(() => undefined);

    if (ruleId === "safety_advisory") {
      const ov = await store.getAdminOverview();
      if (!force && (ov.live_trips || 0) < 1) {
        pushAudit(ruleId, rule.name, "Skipped (0 live convoys)");
        return { ok: true, triggered: false, message: "No live convoys active" };
      }
      const created = await publishAutoNotice({
        ruleId,
        title: "Drive Safe — Hands-Free Mode",
        body: "Use Quick Alerts or Convoy Chat instead of typing while driving. Live GPS stays private to your convoy.",
        tone: "info",
        ttlHours: 2,
      });
      const msg = created ? "Broadcasted 2h safety advisory" : "Active advisory already shown";
      pushAudit(ruleId, rule.name, msg);
      return { ok: true, triggered: Boolean(created), message: msg };
    }

    if (ruleId === "privacy_purge_audit") {
      const hours = rule.retentionHours ?? 24;
      const { purgedTrips, purgedPositions } = await store.purgePrivacyData(hours, nowMs);
      const outcome =
        purgedTrips > 0 || purgedPositions > 0
          ? `Purged ${purgedTrips} ended trip(s) & ${purgedPositions} stale GPS record(s)`
          : "Verified 0 stale GPS records on ended trips";
      if (purgedPositions > 0 || force) {
        await publishAutoNotice({
          ruleId,
          title: "Privacy Sweep Completed",
          body: outcome,
          tone: "info",
          ttlHours: 1,
        });
      }
      pushAudit(ruleId, rule.name, outcome);
      return { ok: true, triggered: true, message: outcome, purgedTrips, purgedPositions };
    }

    if (ruleId === "system_health_guard") {
      const dbKind = getStoreKind();
      if (dbKind === "mongo" && !force) {
        pushAudit(ruleId, rule.name, "Healthy (MongoDB connected)");
        return { ok: true, triggered: false, message: "MongoDB healthy" };
      }
      if (dbKind !== "mongo") {
        const created = await publishAutoNotice({
          ruleId,
          title: "Temporary In-Memory Storage Active",
          body: "Database fallback mode is active; trip history may reset if the server restarts.",
          tone: "caution",
          ttlHours: 1,
        });
        const msg = created ? "Broadcasted DB fallback notice" : "Fallback notice already active";
        pushAudit(ruleId, rule.name, msg);
        return { ok: true, triggered: Boolean(created), message: msg };
      }
      const created = await publishAutoNotice({
        ruleId,
        title: "System Health Check: All Services Operational",
        body: "MongoDB database and real-time convoy sync are healthy.",
        tone: "info",
        ttlHours: 1,
      });
      const msg = created ? "Broadcasted health confirmation" : "Notice already active";
      pushAudit(ruleId, rule.name, msg);
      return { ok: true, triggered: Boolean(created), message: msg };
    }

    return { ok: false, reason: "Unknown rule" };
  }

  async function tick() {
    try {
      const expiredCount = (await store.expireAnnouncements?.()) || 0;
      if (expiredCount > 0) {
        io.emit("announcements:changed");
      }
      for (const r of rules) {
        if (r.enabled) {
          await runRule(r.id, false);
        }
      }
    } catch {
      // Keep periodic automation resilient
    }
  }

  if (config.nodeEnv !== "test") {
    setInterval(() => {
      void tick();
    }, 60_000).unref();
  }

  return {
    getRules: () => rules.map((r) => ({ ...r })),
    async getAuditLog() {
      await ensureHydrated();
      const persistent = await store.listAdminAudit?.(50);
      return persistent && persistent.length > 0 ? persistent : [...auditLog];
    },
    updateRule(id, patch) {
      const r = rules.find((x) => x.id === id);
      if (!r) return null;
      if (typeof patch.enabled === "boolean") r.enabled = patch.enabled;
      if (typeof patch.cooldownMin === "number") r.cooldownMin = patch.cooldownMin;
      if (typeof patch.retentionHours === "number") r.retentionHours = patch.retentionHours;
      void store
        .saveAdminRule?.(r.id, {
          enabled: r.enabled,
          cooldownMin: r.cooldownMin,
          retentionHours: r.retentionHours ?? null,
        })
        ?.catch?.(() => undefined);
      pushAudit(r.id, r.name, `Rule ${r.enabled ? "enabled" : "paused"}`);
      return { ...r };
    },
    runRule,
    recordManualAudit(ruleId, label, outcome) {
      pushAudit(ruleId, label, outcome);
    },
  };
}

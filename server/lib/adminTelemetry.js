import crypto from "node:crypto";
import { toConvoyRef } from "./adminAnalytics.js";

let pulseTimer = null;

/**
 * Notify subscribed authenticated admin sockets of live convoy/fleet telemetry changes
 * without leaking PII (no driver names, raw GPS coordinates, or chat text).
 */
export function emitAdminTelemetry(io, event = null) {
  if (!io) return;

  if (event) {
    io.to("admin:telemetry").emit("admin:event", {
      id: crypto.randomUUID(),
      kind: event.kind || "system",
      ref: event.tripId ? toConvoyRef(event.tripId) : event.ref || null,
      message: event.message,
      at: new Date().toISOString(),
    });
  }

  if (pulseTimer) return;
  pulseTimer = setTimeout(() => {
    pulseTimer = null;
    io.to("admin:telemetry").emit("admin:pulse", {
      connected_sockets: io.engine?.clientsCount ?? 0,
      at: new Date().toISOString(),
    });
  }, 600);
  if (typeof pulseTimer.unref === "function") {
    pulseTimer.unref();
  }
}

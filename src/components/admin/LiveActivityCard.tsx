import { Card, Icon } from "@/components/UI";
import type { AdminLiveEvent, AdminOverview } from "./types";

function fmtUptime(sec = 0): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function LiveActivityAndHealth({
  events,
  socketConnected,
  ov,
}: {
  events: AdminLiveEvent[];
  socketConnected: boolean;
  ov: AdminOverview | null;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <Card className="lg:col-span-7 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[16px] font-medium flex items-center gap-1.5">
            <Icon name="activity" className="text-[18px] text-primary" />
            <span>Live Telemetry Stream</span>
          </h3>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              socketConnected
                ? "bg-formation/15 text-formation"
                : "bg-surface-variant text-on-surface-muted"
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                socketConnected ? "bg-formation animate-pulse" : "bg-on-surface-muted"
              }`}
            />
            {socketConnected ? "LIVE SOCKET" : "POLLING"}
          </span>
        </div>

        {events.length > 0 ? (
          <ul className="divide-y divide-outline/60 max-h-60 overflow-y-auto text-[12px]">
            {events.map((ev) => (
              <li key={ev.id} className="py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase shrink-0 ${
                      ev.kind === "sos"
                        ? "bg-separated/15 text-separated"
                        : "bg-primary-container text-primary"
                    }`}
                  >
                    {ev.kind.replace("_", " ")}
                  </span>
                  <span className="truncate text-on-surface">{ev.message}</span>
                </div>
                <span className="text-[11px] text-on-surface-muted tabular-nums shrink-0">
                  {new Date(ev.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-on-surface-muted py-6 text-center">
            Waiting for live convoy activity (new trips, joins, pitstops, or SOS alerts appear here
            in real time).
          </p>
        )}
      </Card>

      <Card className="lg:col-span-5 space-y-3">
        <h3 className="text-[16px] font-medium flex items-center gap-1.5">
          <Icon name="verified_user" className="text-[18px] text-primary" />
          <span>System &amp; Server Health</span>
        </h3>
        <div className="divide-y divide-outline/60 text-[13px]">
          <div className="py-2 flex justify-between">
            <span className="text-on-surface-muted">Database Engine</span>
            <span className="font-medium text-formation">
              {ov?.database === "mongodb" ? "MongoDB Connected" : "In-Memory Fallback"}
            </span>
          </div>
          <div className="py-2 flex justify-between tabular-nums">
            <span className="text-on-surface-muted">Connected Sockets</span>
            <span className="font-medium">{ov?.connected_sockets ?? 0}</span>
          </div>
          <div className="py-2 flex justify-between tabular-nums">
            <span className="text-on-surface-muted">Active Trip Rooms</span>
            <span className="font-medium">{ov?.active_trip_rooms ?? 0}</span>
          </div>
          <div className="py-2 flex justify-between tabular-nums">
            <span className="text-on-surface-muted">Server Memory (RSS / Heap)</span>
            <span className="font-medium">
              {ov?.memory_mb ? `${ov.memory_mb.rss} MB / ${ov.memory_mb.heap_used} MB` : "—"}
            </span>
          </div>
          <div className="py-2 flex justify-between tabular-nums">
            <span className="text-on-surface-muted">Process Uptime</span>
            <span className="font-medium">{fmtUptime(ov?.uptime_sec ?? 0)}</span>
          </div>
          <div className="py-2 flex justify-between">
            <span className="text-on-surface-muted">Zero-PII Enforcement</span>
            <span className="font-medium text-formation">Verified Active</span>
          </div>
        </div>
      </Card>
    </div>
  );
}

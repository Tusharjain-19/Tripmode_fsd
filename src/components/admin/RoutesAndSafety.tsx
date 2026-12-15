import { Card, Icon } from "@/components/UI";
import type { AdminOverview } from "./types";

export function RoutesAndSafety({ ov }: { ov: AdminOverview | null }) {
  const routes = ov?.popular_routes ?? [];
  const maxRouteTrips = Math.max(1, ...routes.map((r) => r.trip_count));
  const pitstops = ov?.popular_pitstops ?? [];
  const quickAlerts = ov?.safety?.quick_breakdown ?? [];
  const origins = ov?.top_origins ?? [];
  const destinations = ov?.top_destinations ?? [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      <Card className="lg:col-span-7 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[16px] font-medium flex items-center gap-1.5">
              <Icon name="route" className="text-[19px] text-primary" />
              <span>Most Popular Corridors</span>
            </h3>
            <p className="text-[12px] text-on-surface-muted">
              Coarse city-pair aggregates only — zero driver names or individual convoy links.
            </p>
          </div>
          <span className="text-[11px] font-medium text-formation">Zero-PII Normalized</span>
        </div>

        {routes.length > 0 ? (
          <div className="space-y-3">
            {routes.map((r) => {
              const barPct = Math.round((r.trip_count / maxRouteTrips) * 100);
              return (
                <div
                  key={r.corridor}
                  className="rounded-[10px] border border-outline/70 bg-surface-dim p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="font-medium text-on-surface truncate">{r.corridor}</span>
                    <span className="font-semibold text-primary tabular-nums shrink-0">
                      {r.trip_count} {r.trip_count === 1 ? "trip" : "trips"}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-surface-variant overflow-hidden">
                    <div
                      className="h-full bg-primary rounded-full"
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-on-surface-muted tabular-nums">
                    <span>Avg fleet: {r.avg_vehicles} vehicles</span>
                    <span>Completion: {r.completion_rate}%</span>
                    {r.avg_distance_km != null && <span>Avg dist: {r.avg_distance_km} km</span>}
                    {r.avg_duration_min != null && <span>Avg time: {r.avg_duration_min} min</span>}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[13px] text-on-surface-muted py-4">No route corridors recorded yet.</p>
        )}

        {(origins.length > 0 || destinations.length > 0) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-outline/70">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-muted mb-1.5">
                Top Departure Hubs
              </div>
              <ul className="space-y-1 text-[12px]">
                {origins.map((o) => (
                  <li key={o.label} className="flex justify-between gap-2">
                    <span className="truncate">{o.label}</span>
                    <span className="tabular-nums font-medium text-on-surface-muted">
                      {o.count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-muted mb-1.5">
                Top Arrival Hubs
              </div>
              <ul className="space-y-1 text-[12px]">
                {destinations.map((d) => (
                  <li key={d.label} className="flex justify-between gap-2">
                    <span className="truncate">{d.label}</span>
                    <span className="tabular-nums font-medium text-on-surface-muted">
                      {d.count}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </Card>

      <div className="lg:col-span-5 space-y-5">
        <Card className="space-y-3">
          <h3 className="text-[16px] font-medium flex items-center gap-1.5">
            <Icon name="local_gas_station" className="text-[19px] text-primary" />
            <span>Popular Pitstop Categories</span>
          </h3>
          {pitstops.length > 0 ? (
            <div className="space-y-2">
              {pitstops.map((p) => (
                <div
                  key={p.label}
                  className="flex items-center justify-between text-[13px] py-1.5 border-b border-outline/50 last:border-0"
                >
                  <span>{p.label}</span>
                  <span className="rounded-full bg-primary-container text-primary px-2.5 py-0.5 text-[11px] font-semibold tabular-nums">
                    {p.count}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-[13px] text-on-surface-muted">No pitstops logged yet.</p>
          )}
        </Card>

        <Card className="space-y-3">
          <h3 className="text-[16px] font-medium flex items-center gap-1.5">
            <Icon name="warning" className="text-[19px] text-separated" />
            <span>Safety &amp; Hazard Signals</span>
          </h3>
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-[10px] bg-surface-dim p-2.5 border border-outline/60">
              <div className="text-[20px] font-semibold tabular-nums text-separated">
                {ov?.safety?.sos_24h ?? 0}
              </div>
              <div className="text-[11px] text-on-surface-muted">SOS (24h)</div>
            </div>
            <div className="rounded-[10px] bg-surface-dim p-2.5 border border-outline/60">
              <div className="text-[20px] font-semibold tabular-nums">
                {ov?.safety?.off_route_now ?? 0}
              </div>
              <div className="text-[11px] text-on-surface-muted">Off-Route Now</div>
            </div>
            <div className="rounded-[10px] bg-surface-dim p-2.5 border border-outline/60">
              <div className="text-[20px] font-semibold tabular-nums">
                {ov?.safety?.quick_alerts_total ?? 0}
              </div>
              <div className="text-[11px] text-on-surface-muted">Quick Alerts</div>
            </div>
          </div>

          {quickAlerts.length > 0 && (
            <div className="pt-1 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-muted">
                Quick Alert Breakdown
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickAlerts.map((q) => (
                  <span
                    key={q.label}
                    className="rounded-full border border-outline bg-surface-dim px-2.5 py-1 text-[11px] font-medium tabular-nums"
                  >
                    {q.label}: {q.count}
                  </span>
                ))}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

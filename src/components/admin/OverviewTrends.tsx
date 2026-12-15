import { Card, Icon } from "@/components/UI";
import type { AdminOverview } from "./types";

export function OverviewKpiGrid({ ov }: { ov: AdminOverview | null }) {
  const uniqueUsers = ov?.unique_users_total ?? 0;
  const activeNow = ov?.active_users_now ?? 0;
  const repeatPct = ov?.repeat_users_pct ?? 0;
  const sos24h = ov?.safety?.sos_24h ?? 0;
  const offRoute = ov?.safety?.off_route_now ?? 0;

  const cards = [
    {
      label: "Total unique users",
      value: uniqueUsers,
      sub: `${activeNow} active now · ${repeatPct}% repeat`,
      icon: "groups",
    },
    {
      label: "Live convoys",
      value: ov?.live_trips ?? 0,
      sub: `${ov?.lobby_trips ?? 0} in lobby · ${ov?.active_trip_rooms ?? 0} rooms`,
      icon: "sensors",
    },
    {
      label: "Total convoys",
      value: ov?.trips ?? 0,
      sub: `${ov?.trips_7d ?? 0} created in last 7d`,
      icon: "route",
    },
    {
      label: "SOS alerts (24h)",
      value: sos24h,
      sub: `${ov?.safety?.sos_total ?? 0} total · ${offRoute} off-route`,
      icon: "sos",
      warn: sos24h > 0 || offRoute > 0,
    },
    {
      label: "Push subscribers",
      value: ov?.push_subscribers ?? 0,
      sub: `${ov?.new_users_24h ?? 0} new users in 24h`,
      icon: "smartphone",
    },
    {
      label: "Stale GPS pending purge",
      value: ov?.ended_trips_stale_gps ?? 0,
      sub: `${ov?.active_gps_records ?? 0} live GPS rows`,
      icon: "verified_user",
    },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      {cards.map((kpi) => (
        <Card key={kpi.label} className="p-3.5 flex flex-col justify-between">
          <div className="flex items-center justify-between gap-1 text-[11px] text-on-surface-muted font-medium">
            <span className="truncate">{kpi.label}</span>
            <Icon
              name={kpi.icon}
              className={`text-[16px] shrink-0 ${kpi.warn ? "text-separated" : "text-primary"}`}
            />
          </div>
          <div className="text-[28px] leading-9 font-semibold tabular-nums mt-1 text-on-surface">
            {kpi.value}
          </div>
          <div className="text-[11px] text-on-surface-muted truncate mt-0.5 tabular-nums">
            {kpi.sub}
          </div>
        </Card>
      ))}
    </div>
  );
}

export function TrendCharts({ ov }: { ov: AdminOverview | null }) {
  const daily = ov?.daily ?? [];
  const hasDailyActivity = daily.some((d) => d.trips > 0 || d.unique_users > 0);
  const maxDaily = Math.max(1, ...daily.map((d) => Math.max(d.trips, d.unique_users)));
  const hours = ov?.by_hour ?? [];
  const hasHourActivity = hours.some((h) => h.trips > 0);
  const maxHour = Math.max(1, ...hours.map((h) => h.trips));

  const fleet = ov?.fleet;
  const totalVehicles = (fleet?.cars ?? 0) + (fleet?.bikes ?? 0);
  const carPct = totalVehicles > 0 ? Math.round(((fleet?.cars ?? 0) / totalVehicles) * 100) : 0;
  const bikePct = totalVehicles > 0 ? 100 - carPct : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <Card className="lg:col-span-7 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[15px] font-medium flex items-center gap-1.5">
              <Icon name="analytics" className="text-[18px] text-primary" />
              <span>Daily Convoys &amp; Active Drivers</span>
            </h3>
            <p className="text-[12px] text-on-surface-muted">
              Real bucketed activity over the selected {ov?.range_days ?? 7}-day window.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-on-surface-muted">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-primary" /> Convoys
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-formation" /> Drivers
            </span>
          </div>
        </div>

        {hasDailyActivity ? (
          <div className="h-40 flex items-end gap-1.5 pt-2">
            {daily.map((d) => {
              const tripH = d.trips > 0 ? Math.max(6, Math.round((d.trips / maxDaily) * 100)) : 0;
              const userH =
                d.unique_users > 0 ? Math.max(6, Math.round((d.unique_users / maxDaily) * 100)) : 0;
              return (
                <div
                  key={d.day}
                  title={`${d.day}: ${d.trips} convoys, ${d.unique_users} users, ${d.messages} messages, ${d.sos} SOS`}
                  className="flex-1 flex flex-col items-center gap-1 min-w-0"
                >
                  <div className="w-full h-32 flex items-end justify-center gap-0.5">
                    <div
                      className="w-1/2 max-w-[14px] rounded-t-[4px] bg-primary transition-all"
                      style={{ height: `${tripH}%` }}
                    />
                    <div
                      className="w-1/2 max-w-[14px] rounded-t-[4px] bg-formation transition-all"
                      style={{ height: `${userH}%` }}
                    />
                  </div>
                  <span className="text-[10px] text-on-surface-muted tabular-nums truncate max-w-full">
                    {d.day.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-[13px] text-on-surface-muted py-10 text-center">
            No convoy activity recorded in this window yet.
          </p>
        )}
      </Card>

      <Card className="lg:col-span-5 space-y-4">
        <div>
          <h3 className="text-[15px] font-medium flex items-center gap-1.5">
            <Icon name="directions_car" className="text-[18px] text-primary" />
            <span>Fleet Mix &amp; Peak Hours</span>
          </h3>
          <p className="text-[12px] text-on-surface-muted">
            Vehicle distribution ({fleet?.drivers ?? 0} drivers · {fleet?.passengers ?? 0}{" "}
            passengers).
          </p>
        </div>

        {totalVehicles > 0 ? (
          <div className="space-y-1.5">
            <div className="flex justify-between text-[12px] font-medium tabular-nums">
              <span>
                Cars ({fleet?.cars ?? 0}) · {carPct}%
              </span>
              <span>
                Bikes ({fleet?.bikes ?? 0}) · {bikePct}%
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full overflow-hidden bg-surface-variant flex">
              <div className="bg-primary transition-all" style={{ width: `${carPct}%` }} />
              <div className="bg-formation transition-all" style={{ width: `${bikePct}%` }} />
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-on-surface-muted">No fleet vehicles recorded yet.</p>
        )}

        {fleet && fleet.avatars.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {fleet.avatars.slice(0, 5).map((av) => (
              <span
                key={av.label}
                className="rounded-full bg-surface-dim border border-outline px-2.5 py-0.5 text-[11px] font-medium text-on-surface tabular-nums capitalize"
              >
                {av.label}: {av.count}
              </span>
            ))}
          </div>
        )}

        <div className="space-y-1">
          <div className="text-[11px] text-on-surface-muted font-medium">
            24h Convoy Start Distribution (UTC)
          </div>
          {hasHourActivity ? (
            <div className="h-14 flex items-end gap-[2px]">
              {hours.map((h) => {
                const pct = h.trips > 0 ? Math.max(12, Math.round((h.trips / maxHour) * 100)) : 0;
                return (
                  <div
                    key={h.hour}
                    title={`${String(h.hour).padStart(2, "0")}:00 UTC — ${h.trips} trips`}
                    className="flex-1 rounded-t-[2px] bg-primary/80"
                    style={{ height: `${pct}%` }}
                  />
                );
              })}
            </div>
          ) : (
            <p className="text-[12px] text-on-surface-muted py-2">No convoy starts logged yet.</p>
          )}
        </div>
      </Card>
    </div>
  );
}

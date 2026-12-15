import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ConvoyMap } from "@/components/ConvoyMap";
import { Layout } from "@/components/Layout";
import { Button, Card, Icon, Modal, VehicleChip } from "@/components/UI";
import { useRoutes } from "@/lib/geo";
import { tripStore, useTrip } from "@/lib/trip-store";
import { useTripStore } from "@/store/tripStore";

export function SummaryPage() {
  const storeSummary = useTripStore((s) => s.summary);
  const storeTrip = useTrip((s) => s.trip);
  const localSummary = useTrip((s) => s.summary);
  const saveTripToHistory = useTripStore((s) => s.saveTripToHistory);
  const clearActive = useTripStore((s) => s.clearActive);
  const navigate = useNavigate();

  const summary = storeSummary ?? localSummary;
  const routes = useRoutes();
  const [saved, setSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!summary && !storeTrip) {
    return (
      <Layout title="Trip Summary" back="/">
        <Card className="p-6 text-center space-y-4">
          <Icon
            name="history_toggle_off"
            className="text-[48px] text-on-surface-muted mx-auto block"
          />
          <h2 className="text-[22px] font-medium">No finished trip</h2>
          <p className="text-[14px] text-on-surface-muted">
            Complete a convoy navigation to view distance, duration, and gap statistics.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Link to="/">
              <Button>Go home</Button>
            </Link>
            <Link to="/create">
              <Button variant="tonal">Start a convoy</Button>
            </Link>
          </div>
        </Card>
      </Layout>
    );
  }

  const durationMin = Math.max(0, summary?.durationMin ?? 0);
  const h = Math.floor(durationMin / 60);
  const m = durationMin % 60;
  const route = routes[storeTrip?.routeIndex ?? 0] ?? routes[0];

  const handleSave = () => {
    saveTripToHistory({
      id: storeTrip?.id || Math.random().toString(36).slice(2),
      name: storeTrip?.name || "Convoy Trip",
      origin: storeTrip?.origin || "Origin",
      destination: storeTrip?.destination || "Destination",
      distanceKm: summary?.distanceKm ?? 0,
      durationMin,
      longestGapKm: summary?.longestGapKm ?? 0,
      stops: summary?.stops ?? 0,
      arrivals: summary?.arrivals ?? [],
      date: new Date().toLocaleDateString(),
    });
    setSaved(true);
  };

  const handleDelete = () => {
    tripStore.deleteData();
    clearActive();
    setConfirmDelete(false);
    navigate("/");
  };

  return (
    <Layout title="Trip Summary" back="/" maxWidth="max-w-[960px]">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Header, 2x2 KPI Grid & Route Map */}
        <div className="lg:col-span-7 space-y-4">
          <Card className="space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-formation/15 px-3 py-1 text-[12px] font-medium text-formation">
              <Icon name="check_circle" filled className="text-[15px]" />
              <span>Trip complete</span>
            </div>
            <h2 className="text-[22px] leading-7 font-medium text-on-surface">
              {storeTrip?.destination || storeTrip?.name || "Destination"}
            </h2>
            <div className="text-[12px] text-on-surface-muted flex flex-wrap items-center gap-1.5">
              {storeTrip?.origin && storeTrip?.destination && (
                <>
                  <span>
                    {storeTrip.origin} → {storeTrip.destination}
                  </span>
                  <span>·</span>
                </>
              )}
              <span>
                {new Date().toLocaleDateString(undefined, {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}
              </span>
            </div>
          </Card>

          {/* 2x2 Stat Grid (display 32px tabular-nums) */}
          <div className="grid grid-cols-2 gap-3">
            {[
              { label: "Distance", value: `${summary?.distanceKm ?? 0} km`, icon: "route" },
              { label: "Duration", value: h > 0 ? `${h}h ${m}m` : `${m}m`, icon: "schedule" },
              {
                label: "Longest gap",
                value: `${summary?.longestGapKm ?? 0} km`,
                icon: "straighten",
              },
              { label: "Pitstops", value: `${summary?.stops ?? 0}`, icon: "local_gas_station" },
            ].map((stat) => (
              <Card key={stat.label} className="p-4 space-y-2">
                <div className="flex items-center gap-2 text-[12px] font-medium text-on-surface-muted">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-container text-primary shrink-0">
                    <Icon name={stat.icon} className="text-[16px]" />
                  </span>
                  <span>{stat.label}</span>
                </div>
                <div className="text-[28px] sm:text-[32px] leading-9 sm:leading-10 font-medium tabular-nums text-on-surface">
                  {stat.value}
                </div>
              </Card>
            ))}
          </div>

          {/* Static Route Thumbnail */}
          {route && (
            <Card className="p-0 overflow-hidden h-44 sm:h-52">
              <ConvoyMap
                mode="preview"
                route={route.coords}
                interactive={false}
                camera="overview"
              />
            </Card>
          )}
        </div>

        {/* Right Column: Arrival Order & Actions */}
        <div className="lg:col-span-5 space-y-4">
          {summary && summary.arrivals.length > 0 && (
            <Card className="space-y-3">
              <h3 className="text-[16px] font-medium">Arrival order</h3>
              <ul className="divide-y divide-outline">
                {summary.arrivals.map((a, idx) => (
                  <li key={`${a.name}-${idx}`} className="py-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="h-6 w-6 rounded-full bg-surface-dim text-[12px] font-medium flex items-center justify-center tabular-nums">
                        {idx + 1}
                      </span>
                      <VehicleChip color={a.color} name={a.name} size="sm" />
                    </div>
                    <span className="text-[13px] text-on-surface-muted tabular-nums">
                      {a.minutes === 0 ? "Lead" : `+${a.minutes ?? 0} min`}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="space-y-2">
            <Button onClick={handleSave} disabled={saved} className="w-full">
              <Icon name={saved ? "check" : "bookmark"} />
              {saved ? "Trip saved" : "Save trip"}
            </Button>
            <Button
              variant="outlined"
              onClick={() => setConfirmDelete(true)}
              className="w-full border-separated text-separated hover:bg-separated/10"
            >
              Delete trip data
            </Button>
            <Link to="/" className="block">
              <Button variant="text" className="w-full">
                Home
              </Button>
            </Link>
          </Card>
        </div>
      </div>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete trip data?"
        actions={
          <>
            <Button variant="text" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={handleDelete}>
              Delete
            </Button>
          </>
        }
      >
        This clears the current trip summary and session data from this device.
      </Modal>
    </Layout>
  );
}

import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { Button, Card, Icon, VehicleChip } from "@/components/UI";
import { ensureGuest, useSession } from "@/lib/auth";
import { useTrip } from "@/lib/trip-store";
import { useMembers, useRestoreTrip } from "@/lib/trip-sync";
import { cn } from "@/lib/utils";
import { prefetchRoute } from "@/router";
import { useTripStore } from "@/store/tripStore";

const ALLOWED_CHAR = /^[A-HJ-NP-Z2-9]$/;

export function HomePage() {
  const session = useSession();
  const navigate = useNavigate();
  const trip = useTrip((s) => s.trip);
  const activeMeta = useTripStore((s) => s.activeMeta);
  const savedTrips = useTripStore((s) => s.savedTrips);

  const [showJoin, setShowJoin] = useState(false);
  const [primerDismissed, setPrimerDismissed] = useState(() => {
    try {
      return localStorage.getItem("tripmode.privacyPrimerDismissed") === "1";
    } catch {
      return false;
    }
  });
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", "", "", ""]);
  const boxRefs = useRef<(HTMLInputElement | null)[]>([]);

  useRestoreTrip(Boolean(session));

  useEffect(() => {
    if (session === null) void ensureGuest().catch(() => undefined);
  }, [session]);

  const code = digits.join("");

  const handleDigitChange = (idx: number, raw: string) => {
    const clean = raw
      .toUpperCase()
      .replace(/0/g, "")
      .replace(/O/g, "")
      .replace(/1/g, "")
      .replace(/I/g, "")
      .replace(/[^A-Z2-9]/g, "");

    if (!clean) {
      const next = [...digits];
      next[idx] = "";
      setDigits(next);
      return;
    }

    // Handle paste of multi-character code
    if (clean.length > 1) {
      const next = ["", "", "", "", "", "", "", ""];
      clean
        .slice(0, 8)
        .split("")
        .forEach((ch, i) => {
          next[i] = ch;
        });
      setDigits(next);
      const focusIdx = Math.min(7, clean.length);
      boxRefs.current[focusIdx]?.focus();
      return;
    }

    if (!ALLOWED_CHAR.test(clean)) return;
    const next = [...digits];
    next[idx] = clean;
    setDigits(next);
    if (idx < 7) boxRefs.current[idx + 1]?.focus();
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[idx] && idx > 0) {
      boxRefs.current[idx - 1]?.focus();
    }
  };

  const submitJoin = (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length >= 4) navigate(`/join/${encodeURIComponent(code)}`);
  };

  const activeName = trip?.name ?? activeMeta?.tripName;
  const activeTripId = trip?.id ?? activeMeta?.tripId;
  const activeMembers = useMembers(session ? activeTripId : undefined);
  const approvedCount = activeMembers.filter((m) => m.approved).length;
  const pendingCount = activeMembers.filter((m) => !m.approved).length;
  const isHost = Boolean(trip?.hostId && session?.user?.id && trip.hostId === session.user.id);
  const activeTarget = activeTripId
    ? activeMeta?.status === "live"
      ? `/trip/${activeTripId}`
      : `/lobby/${activeTripId}`
    : activeMeta?.status === "live"
      ? "/trip"
      : "/lobby";

  return (
    <Layout maxWidth="max-w-[960px]">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Active Rejoin, Hero CTA & How It Works */}
        <div className="lg:col-span-7 space-y-5">
          {/* Rejoin Banner */}
          {activeName && (
            <Card className="bg-primary-container border border-primary/25 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[12px] font-medium text-primary">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-primary animate-pulse" />
                    <span>Active convoy · {activeMeta?.status === "live" ? "Live" : "Lobby"}</span>
                  </span>
                  {approvedCount > 0 && (
                    <span className="rounded-full bg-surface/80 px-2 py-0.5 text-[11px] text-on-surface tabular-nums">
                      {approvedCount} {approvedCount === 1 ? "vehicle" : "vehicles"}
                    </span>
                  )}
                  {isHost && pendingCount > 0 && (
                    <span className="rounded-full bg-[#E37400] text-white dark:bg-[#FDD663] dark:text-[#171717] px-2 py-0.5 text-[11px] font-semibold tabular-nums">
                      {pendingCount} waiting
                    </span>
                  )}
                </div>
                <div className="text-[16px] font-medium text-on-surface truncate mt-0.5">
                  {activeName}
                </div>
              </div>
              <Link
                to={activeTarget}
                onPointerDown={() => prefetchRoute(activeTarget)}
                className="shrink-0"
              >
                <Button>
                  <span>Rejoin</span>
                  <Icon name="arrow_forward" className="text-[18px]" />
                </Button>
              </Link>
            </Card>
          )}

          {/* Hero Card */}
          <Card className="p-5 sm:p-6 space-y-5 relative overflow-hidden">
            <div className="space-y-2.5">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-primary-container px-3 py-1 text-[12px] font-medium text-primary">
                <Icon name="route" className="text-[15px]" />
                <span>Real-time convoy navigation</span>
              </div>
              <h1 className="text-[28px] sm:text-[34px] leading-9 sm:leading-[42px] font-medium tracking-tight text-on-surface">
                Drive together, stay together
              </h1>
              <p className="text-[14px] leading-5 text-on-surface-muted max-w-[46ch]">
                One shared live map for separate vehicles. Watch convoy gaps in real time,
                coordinate pitstops, and send instant hands-free alerts.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Link to="/create" onPointerDown={() => prefetchRoute("/create")} className="w-full">
                <Button className="w-full">
                  <Icon name="add_road" />
                  Start a Convoy
                </Button>
              </Link>
              <Button
                variant="tonal"
                className="w-full"
                onClick={() => {
                  setShowJoin((s) => !s);
                  setTimeout(() => boxRefs.current[0]?.focus(), 50);
                }}
              >
                <Icon name="pin" />
                Join with Code
              </Button>
            </div>

            {showJoin && (
              <form onSubmit={submitJoin} className="pt-4 border-t border-outline space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-on-surface">
                    Enter 8-character invite code
                  </span>
                  <span className="text-[12px] text-on-surface-muted">Paste supported</span>
                </div>

                <div className="grid grid-cols-8 gap-1.5 sm:gap-2">
                  {digits.map((d, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        boxRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="text"
                      maxLength={8}
                      value={d}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleKeyDown(idx, e)}
                      aria-label={`Invite code character ${idx + 1}`}
                      className={cn(
                        "h-12 sm:h-14 w-full rounded-[8px] border bg-surface-dim text-center font-mono text-[18px] sm:text-[22px] font-medium uppercase text-on-surface outline-none transition-colors",
                        d
                          ? "border-primary bg-primary-container/30"
                          : "border-outline focus:border-primary",
                      )}
                    />
                  ))}
                </div>

                <div className="flex gap-2">
                  <Button type="submit" disabled={code.length < 4} className="flex-1">
                    Join Convoy
                  </Button>
                </div>
              </form>
            )}
          </Card>

          {/* How it works: 3 steps */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              { num: "1", icon: "map", title: "Create", text: "Pick route & convoy gap rule" },
              {
                num: "2",
                icon: "share",
                title: "Share code",
                text: "Friends join with invite code",
              },
              {
                num: "3",
                icon: "directions_car",
                title: "Drive",
                text: "See live map, gaps & alerts",
              },
            ].map((item) => (
              <Card
                key={item.num}
                className="p-4 flex sm:flex-col items-center sm:items-start gap-3 hover:border-primary/40 transition-colors"
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-container text-primary shrink-0">
                  <Icon name={item.icon} />
                </div>
                <div>
                  <div className="text-[14px] font-medium text-on-surface">
                    {item.num}. {item.title}
                  </div>
                  <div className="text-[12px] text-on-surface-muted">{item.text}</div>
                </div>
              </Card>
            ))}
          </div>
        </div>

        {/* Right Column: Saved Trips & Privacy-by-Design */}
        <div className="lg:col-span-5 space-y-5">
          {/* Saved Trips */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[16px] font-medium text-on-surface">Saved trips</h2>
              <span className="rounded-full bg-surface-dim px-2.5 py-0.5 text-[12px] font-medium text-on-surface-muted tabular-nums">
                {savedTrips.length}
              </span>
            </div>

            {savedTrips.length > 0 ? (
              <ul className="divide-y divide-outline">
                {savedTrips.map((st) => (
                  <li key={st.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[15px] font-medium text-on-surface truncate">
                        {st.name}
                      </div>
                      <div className="text-[12px] text-on-surface-muted truncate">
                        {st.origin} → {st.destination}
                      </div>
                      <div className="text-[11px] text-on-surface-muted tabular-nums mt-0.5">
                        {st.date} · {st.distanceKm} km · {st.durationMin}m
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="flex -space-x-1.5">
                        {st.arrivals.slice(0, 3).map((a, i) => (
                          <VehicleChip key={i} color={a.color} size="sm" />
                        ))}
                      </div>
                      <Link
                        to={`/create?dest=${encodeURIComponent(st.destination)}&origin=${encodeURIComponent(st.origin)}`}
                        className="inline-flex items-center gap-1 rounded-full bg-primary-container px-3 py-1.5 text-[12px] font-medium text-primary hover:brightness-95 dark:hover:brightness-110 transition-all ml-1"
                      >
                        <Icon name="replay" className="text-[14px]" />
                        <span>Repeat</span>
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="py-8 text-center space-y-3">
                <Icon
                  name="explore"
                  className="text-[48px] text-on-surface-muted/60 mx-auto block"
                />
                <p className="text-[13px] text-on-surface-muted">
                  No saved trips yet. Complete a convoy to save it here.
                </p>
                <Link to="/create" className="inline-block">
                  <Button variant="tonal">Start your first convoy</Button>
                </Link>
              </div>
            )}
          </Card>

          {!primerDismissed && (
            <Card className="p-4 flex items-start justify-between gap-3 bg-surface">
              <div className="flex items-start gap-2.5 min-w-0">
                <Icon name="shield_lock" className="text-[20px] text-primary shrink-0 mt-0.5" />
                <div className="text-[12px] leading-4 text-on-surface-muted">
                  <span className="font-medium text-on-surface">Private by design:</span> GPS is
                  shared only with approved convoy members while live and purged when the trip ends.{" "}
                  <Link to="/privacy" className="text-primary font-medium hover:underline">
                    Privacy &amp; Data Safety
                  </Link>
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss privacy notice"
                onClick={() => {
                  setPrimerDismissed(true);
                  try {
                    localStorage.setItem("tripmode.privacyPrimerDismissed", "1");
                  } catch {
                    // ignore
                  }
                }}
                className="h-8 w-8 shrink-0 rounded-full flex items-center justify-center text-on-surface-muted hover:bg-surface-variant cursor-pointer"
              >
                <Icon name="close" className="text-[16px]" />
              </button>
            </Card>
          )}

          <div className="text-center lg:text-left text-[12px] text-on-surface-muted pb-1">
            <Link to="/privacy" className="hover:text-primary hover:underline">
              Privacy Policy &amp; Data Safety
            </Link>
          </div>
        </div>
      </div>
    </Layout>
  );
}

import { useLocation, useNavigate } from "react-router-dom";
import { hapticTap } from "@/lib/native";
import { useTrip } from "@/lib/trip-store";
import { cn } from "@/lib/utils";
import { prefetchRoute } from "@/router";
import { useTripStore } from "@/store/tripStore";
import { Icon } from "./UI";

export function MobileNav({ onOpenScan }: { onOpenScan?: () => void }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const trip = useTrip((s) => s.trip);
  const activeMeta = useTripStore((s) => s.activeMeta);

  const activeTripId = trip?.id ?? activeMeta?.tripId;
  const activeStatus = activeMeta?.status;
  const activeTarget = activeTripId
    ? activeStatus === "live"
      ? `/trip/${activeTripId}`
      : `/lobby/${activeTripId}`
    : activeStatus === "live"
      ? "/trip"
      : activeStatus === "lobby"
        ? "/lobby"
        : null;

  const go = (to: string) => {
    void hapticTap("light");
    navigate(to);
  };

  const items = [
    {
      key: "home",
      label: "Home",
      icon: "home",
      active: pathname === "/",
      onClick: () => go("/"),
    },
    {
      key: "create",
      label: "Create",
      icon: "add_road",
      active: pathname.startsWith("/create"),
      prefetch: "/create",
      onClick: () => go("/create"),
    },
    {
      key: "scan",
      label: "Join",
      icon: "qr_code_scanner",
      active: pathname.startsWith("/join"),
      onClick: () => {
        void hapticTap("light");
        if (onOpenScan) {
          onOpenScan();
        } else {
          go("/");
        }
      },
    },
    ...(activeTarget
      ? [
          {
            key: "convoy",
            label: activeStatus === "live" ? "Live Map" : "Lobby",
            icon: activeStatus === "live" ? "navigation" : "groups",
            active: pathname.startsWith("/lobby") || pathname.startsWith("/trip"),
            liveDot: activeStatus === "live",
            prefetch: activeTarget,
            onClick: () => go(activeTarget),
          },
        ]
      : []),
  ];

  return (
    <nav
      aria-label="Mobile navigation"
      className="sm:hidden fixed inset-x-0 bottom-0 z-[38] border-t border-outline/70 bg-surface pb-[env(safe-area-inset-bottom)] shadow-2"
    >
      <div className="mx-auto flex h-16 max-w-[560px] items-center justify-around px-2">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onPointerDown={() => {
              if ("prefetch" in item && item.prefetch) prefetchRoute(item.prefetch);
            }}
            onClick={item.onClick}
            className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-[11px] font-medium transition-colors cursor-pointer select-none"
          >
            <span
              className={cn(
                "relative flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150",
                item.active
                  ? "bg-primary-container text-primary"
                  : "text-on-surface-muted hover:bg-surface-variant/60",
              )}
            >
              <Icon name={item.icon} filled={item.active} className="text-[22px]" />
              {"liveDot" in item && item.liveDot && (
                <span className="absolute right-2.5 top-1.5 h-2 w-2 rounded-full bg-formation ring-2 ring-surface" />
              )}
            </span>
            <span
              className={cn(item.active ? "text-primary font-semibold" : "text-on-surface-muted")}
            >
              {item.label}
            </span>
          </button>
        ))}
      </div>
    </nav>
  );
}

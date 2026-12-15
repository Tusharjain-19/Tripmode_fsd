import { useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type SheetSnap = "peek" | "half" | "full";

const SNAP_HEIGHT: Record<SheetSnap, string> = {
  peek: "h-[88px]",
  half: "h-[48dvh]",
  full: "h-[88dvh]",
};

/**
 * Responsive Google Maps-style sheet for mobile, tablet, car displays, and desktop:
 * - Portrait mobile / tablet: bottom sheet with 3 snap points (peek / half / full).
 * - Compact landscape / car display (landscape & short height): docked 320px left panel so map stays clear.
 * - Desktop (>=1024px): 408px left side panel, full height, shadow-3.
 */
export function BottomSheet({
  snap,
  onSnapChange,
  header,
  footer,
  children,
  className,
}: {
  snap: SheetSnap;
  onSnapChange?: (next: SheetSnap) => void;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const startY = useRef<number | null>(null);

  const cycleSnap = () => {
    if (!onSnapChange) return;
    onSnapChange(snap === "peek" ? "half" : snap === "half" ? "full" : "peek");
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    startY.current = e.touches[0]?.clientY ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (startY.current === null || !onSnapChange) return;
    const endY = e.changedTouches[0]?.clientY ?? startY.current;
    const delta = endY - startY.current;
    startY.current = null;
    if (delta < -40) {
      onSnapChange(snap === "peek" ? "half" : "full");
    } else if (delta > 40) {
      onSnapChange(snap === "full" ? "half" : "peek");
    }
  };

  return (
    <aside
      aria-label="Convoy panel"
      className={cn(
        // Portrait mobile & tablet bottom sheet
        "fixed inset-x-0 bottom-0 z-[30] mx-auto max-w-[560px] flex flex-col bg-surface shadow-3 rounded-t-[16px] pb-[env(safe-area-inset-bottom)] transition-[height] duration-150 ease-[cubic-bezier(0.2,0,0,1)] will-change-[height]",
        SNAP_HEIGHT[snap],
        // Car display / compact landscape (wide >= 640px & landscape & short height)
        "sm:[@media(orientation:landscape)_and_(max-height:560px)]:inset-y-0 sm:[@media(orientation:landscape)_and_(max-height:560px)]:right-auto sm:[@media(orientation:landscape)_and_(max-height:560px)]:left-0 sm:[@media(orientation:landscape)_and_(max-height:560px)]:mx-0 sm:[@media(orientation:landscape)_and_(max-height:560px)]:w-[320px] sm:[@media(orientation:landscape)_and_(max-height:560px)]:h-[100dvh] sm:[@media(orientation:landscape)_and_(max-height:560px)]:rounded-none",
        // Desktop >=1024px: 408px left side panel
        "lg:inset-y-0 lg:right-auto lg:left-0 lg:mx-0 lg:w-[408px] lg:max-w-none lg:h-[100dvh] lg:rounded-none",
        className,
      )}
    >
      {/* Drag Handle (hidden when docked as side panel) */}
      <button
        type="button"
        aria-label="Resize panel"
        onClick={cycleSnap}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="lg:hidden sm:[@media(orientation:landscape)_and_(max-height:560px)]:hidden flex w-full items-center justify-center py-2.5 cursor-pointer shrink-0"
      >
        <span className="h-1 w-8 rounded-full bg-outline" />
      </button>

      {header && (
        <div className="sticky top-0 z-10 border-b border-outline/60 bg-surface px-4 pb-3 lg:pt-4 sm:[@media(orientation:landscape)_and_(max-height:560px)]:pt-3 shrink-0">
          {header}
        </div>
      )}

      <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-3">{children}</div>

      {footer && (
        <div className="border-t border-outline/60 bg-surface px-4 py-3 shrink-0">{footer}</div>
      )}
    </aside>
  );
}

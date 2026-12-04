import { cn } from "@/lib/utils";
import { Icon } from "./UI";

/** 56px Push-to-Talk FAB (design.md §4.13). */
export function PttButton({
  isRecording,
  seconds,
  onStart,
  onStop,
}: {
  isRecording: boolean;
  seconds: number;
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={isRecording ? `Recording voice clip ${seconds}s` : "Hold to talk"}
      onMouseDown={onStart}
      onMouseUp={onStop}
      onMouseLeave={() => isRecording && onStop()}
      onTouchStart={onStart}
      onTouchEnd={onStop}
      className={cn(
        "relative flex h-14 w-14 items-center justify-center rounded-full shadow-2 transition-transform cursor-pointer select-none",
        isRecording
          ? "bg-[#D93025] text-white scale-110"
          : "bg-primary text-on-primary hover:bg-primary-hover",
      )}
    >
      <Icon name={isRecording ? "graphic_eq" : "mic"} filled className="text-[24px]" />
      {isRecording && (
        <span className="absolute -top-6 rounded-full bg-[#202124] px-2 py-0.5 font-mono text-[11px] text-white tabular-nums">
          {Math.max(0, 10 - seconds)}s
        </span>
      )}
    </button>
  );
}

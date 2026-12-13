import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { getApiBase, isNativeApp, setApiBaseOverride } from "@/lib/api";
import { ensureGuest, useSession, type Session } from "@/lib/auth";
import { reconnectSocket } from "@/lib/socket";
import type { VehicleColor } from "@/lib/trip-store";
import { cn } from "@/lib/utils";

export const VEHICLE_HEX: Record<VehicleColor, string> = {
  v1: "#E8710A", // orange (host default)
  v2: "#00897B", // teal
  v3: "#0277BD", // ocean
  v4: "#6D4C41", // earth brown
  v5: "#188038", // green
  v6: "#B06000", // amber brown
  v7: "#3C4043", // graphite
  v8: "#546E7A", // slate
};

export const vehicleBg: Record<VehicleColor, string> = {
  v1: "bg-v1",
  v2: "bg-v2",
  v3: "bg-v3",
  v4: "bg-v4",
  v5: "bg-v5",
  v6: "bg-v6",
  v7: "bg-v7",
  v8: "bg-v8",
};

export function Icon({
  name,
  filled = false,
  className,
}: {
  name: string;
  filled?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(filled ? "ms-filled" : "ms", "text-[20px] select-none shrink-0", className)}
      aria-hidden="true"
    >
      {name}
    </span>
  );
}

export function Logo({ size = 32 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <img src="/favicon.svg" alt="Trip Mode" width={size} height={size} className="rounded-lg" />
      <span className="text-[18px] font-medium tracking-tight text-on-surface">Trip Mode</span>
    </span>
  );
}

export type ButtonVariant = "filled" | "tonal" | "outlined" | "text" | "danger";

export function Button({
  variant = "filled",
  loading = false,
  disabled,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  loading?: boolean;
}) {
  const styles: Record<ButtonVariant, string> = {
    filled: "bg-primary text-on-primary hover:bg-primary-hover shadow-1 hover:shadow-2",
    tonal: "bg-primary-container text-primary hover:brightness-95 dark:hover:brightness-110",
    outlined: "border border-outline bg-transparent text-primary hover:bg-primary/5",
    text: "bg-transparent text-primary hover:bg-primary/8 px-3",
    danger: "bg-[#D93025] text-white hover:bg-[#B3261E] shadow-1 hover:shadow-2",
  };

  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={cn(
        "relative inline-flex items-center justify-center gap-2 h-12 min-w-[48px] px-6 rounded-full text-[14px] font-medium transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-38 disabled:pointer-events-none active:scale-[0.98] cursor-pointer",
        styles[variant],
        className,
      )}
    >
      <span className={cn("inline-flex items-center gap-2", loading && "opacity-0")}>
        {children}
      </span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              strokeOpacity="0.25"
              strokeWidth="3"
            />
            <path
              d="M21 12a9 9 0 0 0-9-9"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
        </span>
      )}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-[12px] bg-surface border border-outline/60 p-4 sm:p-5 shadow-1",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Input({
  label,
  error,
  className,
  id,
  value,
  placeholder,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string | null;
}) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [focused, setFocused] = useState(false);
  const hasValue = value !== undefined ? String(value).length > 0 : false;
  const floated = focused || hasValue || Boolean(placeholder);

  return (
    <div className={cn("space-y-1", className)}>
      <div
        className={cn(
          "relative h-14 rounded-t-[8px] bg-surface-dim border-b transition-colors",
          error
            ? "border-[#D93025]"
            : focused
              ? "border-b-2 border-primary"
              : "border-outline hover:border-on-surface-muted",
        )}
      >
        <label
          htmlFor={inputId}
          className={cn(
            "pointer-events-none absolute left-3.5 transition-all duration-150",
            floated ? "top-1.5 text-[11px] font-medium" : "top-1/2 -translate-y-1/2 text-[14px]",
            error ? "text-[#D93025]" : focused ? "text-primary" : "text-on-surface-muted",
          )}
        >
          {label}
        </label>
        <input
          {...props}
          id={inputId}
          value={value}
          placeholder={focused || !label ? placeholder : placeholder}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          aria-invalid={error ? true : undefined}
          className="h-full w-full bg-transparent px-3.5 pt-5 pb-1.5 text-[14px] text-on-surface outline-none placeholder:text-on-surface-muted/70"
        />
      </div>
      {error && (
        <p role="alert" className="flex items-center gap-1 text-[12px] text-[#D93025]">
          <Icon name="error" className="text-[15px]" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export type ConvoyStatus =
  | "Leading"
  | "In formation"
  | "Drifting"
  | "Separated"
  | "Arrived"
  | "Offline"
  | "Waiting"
  | "Live";

const STATUS_STYLES: Record<ConvoyStatus, { icon: string; cls: string }> = {
  Leading: { icon: "flag", cls: "bg-primary-container text-primary" },
  "In formation": {
    icon: "check_circle",
    cls: "bg-formation/15 text-formation",
  },
  Drifting: { icon: "warning", cls: "bg-drifting/15 text-drifting" },
  Separated: { icon: "error", cls: "bg-separated/15 text-separated" },
  Arrived: { icon: "sports_score", cls: "bg-surface-variant text-on-surface-muted" },
  Offline: { icon: "signal_disconnected", cls: "bg-surface-variant text-offline" },
  Waiting: { icon: "schedule", cls: "bg-surface-variant text-on-surface-muted" },
  Live: { icon: "sensors", cls: "bg-formation/15 text-formation" },
};

export function Badge({ status, className }: { status: ConvoyStatus; className?: string }) {
  const cfg = STATUS_STYLES[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[12px] font-medium whitespace-nowrap",
        cfg.cls,
        className,
      )}
    >
      <Icon name={cfg.icon} filled className="text-[14px]" />
      <span>{status}</span>
    </span>
  );
}

export function Chip({
  selected = false,
  icon,
  children,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  selected?: boolean;
  icon?: string;
}) {
  return (
    <button
      {...props}
      type={props.type ?? "button"}
      className={cn(
        "inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        selected
          ? "bg-primary-container text-primary border border-transparent"
          : "bg-surface text-on-surface border border-outline hover:bg-surface-variant",
        className,
      )}
    >
      {selected ? (
        <Icon name="check" className="text-[16px]" />
      ) : (
        icon && <Icon name={icon} className="text-[16px]" />
      )}
      <span>{children}</span>
    </button>
  );
}

export function VehicleChip({
  letter,
  color,
  type = "car",
  name,
  vehicleLabel,
  size = "md",
}: {
  letter?: string;
  color: VehicleColor;
  type?: "car" | "bike";
  name?: string;
  vehicleLabel?: string;
  size?: "sm" | "md";
}) {
  const circle = (
    <span
      className={cn(
        "inline-flex items-center justify-center rounded-full text-white font-mono font-medium shrink-0 shadow-xs",
        vehicleBg[color],
        size === "sm" ? "h-7 w-7 text-[12px]" : "h-8 w-8 text-[13px]",
      )}
      title={type === "bike" ? "Two-wheeler" : "Car"}
    >
      {letter ? (
        letter
      ) : (
        <Icon name={type === "bike" ? "two_wheeler" : "directions_car"} className="text-[16px]" />
      )}
    </span>
  );

  if (!name) return circle;

  return (
    <div className="flex items-center gap-3 min-w-0">
      {circle}
      <div className="min-w-0">
        <div className="text-[16px] leading-6 font-medium text-on-surface truncate">{name}</div>
        {vehicleLabel && (
          <div className="text-[12px] leading-4 text-on-surface-muted truncate">{vehicleLabel}</div>
        )}
      </div>
    </div>
  );
}

export function Segmented<T extends string | number>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (val: T) => void;
  options: { value: T; label: string }[];
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex w-full h-10 rounded-full border border-outline overflow-hidden bg-surface",
        className,
      )}
    >
      {options.map((opt, idx) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            className={cn(
              "flex-1 inline-flex items-center justify-center gap-1.5 px-3 text-[13px] font-medium transition-colors cursor-pointer",
              idx > 0 && "border-l border-outline",
              active
                ? "bg-primary-container text-primary"
                : "text-on-surface hover:bg-surface-variant/60",
            )}
          >
            {active && <Icon name="check" className="text-[16px]" />}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prevFocus?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-scrim backdrop-blur-[2px] p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] rounded-[16px] bg-surface border border-outline/60 p-6 shadow-3 outline-none space-y-4 animate-in zoom-in-95 fade-in duration-150"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-[20px] sm:text-[22px] leading-7 font-medium text-on-surface">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="-mr-2 -mt-1 flex h-9 w-9 items-center justify-center rounded-full text-on-surface-muted hover:bg-surface-variant transition-colors cursor-pointer shrink-0"
          >
            <Icon name="close" className="text-[20px]" />
          </button>
        </div>
        <div className="text-[14px] leading-5 text-on-surface-muted">{children}</div>
        {actions && <div className="flex items-center justify-end gap-2 pt-2">{actions}</div>}
      </div>
    </div>
  );
}

export function Toast({
  message,
  onClose,
  className,
}: {
  message: string | null;
  onClose?: () => void;
  className?: string;
}) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => {
      onCloseRef.current?.();
    }, 4000);
    return () => clearTimeout(t);
  }, [message]);

  if (!message) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "fixed bottom-[calc(env(safe-area-inset-bottom)+84px)] sm:bottom-6 left-1/2 -translate-x-1/2 z-[75] max-w-[calc(100vw-24px)] rounded-full bg-[#202124] dark:bg-[#303134] border border-white/10 pl-4 pr-2.5 py-2 text-[13px] font-medium text-white shadow-3 flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 duration-150",
        className,
      )}
    >
      <Icon name="info" className="text-[17px] text-[#8AB4F8]" />
      <span className="truncate">{message}</span>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Dismiss toast"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <Icon name="close" className="text-[15px]" />
        </button>
      )}
    </div>
  );
}

export function LoadingScreen({ message = "Connecting to convoy..." }: { message?: string }) {
  return (
    <div className="min-h-screen bg-surface-dim flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-xs rounded-[16px] bg-surface p-6 shadow-1 text-center space-y-4">
        <img
          src="/favicon.svg"
          alt="Trip Mode"
          width={48}
          height={48}
          className="mx-auto rounded-[12px]"
        />
        <div className="flex items-center justify-center gap-2.5 text-[14px] font-medium text-on-surface">
          <svg
            className="h-5 w-5 animate-spin text-primary shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
          >
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              strokeOpacity="0.25"
              strokeWidth="3"
            />
            <path
              d="M21 12a9 9 0 0 0-9-9"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          <span>{message}</span>
        </div>
        <div className="space-y-2 pt-1">
          <div className="h-2.5 w-3/4 mx-auto rounded-full bg-surface-variant animate-pulse" />
          <div className="h-2.5 w-1/2 mx-auto rounded-full bg-surface-variant animate-pulse" />
        </div>
      </div>
    </div>
  );
}

export function RequireAuth({ children }: { children: (session: Session) => ReactNode }) {
  const session = useSession();
  const [err, setErr] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [serverUrl, setServerUrl] = useState(() => getApiBase());
  const native = isNativeApp();

  useEffect(() => {
    if (session) return;
    let active = true;
    setErr(null);
    ensureGuest().catch((e: unknown) => {
      if (!active) return;
      setErr(e instanceof Error ? e.message : "Could not connect to convoy server.");
    });
    return () => {
      active = false;
    };
  }, [session, attempt]);

  if (session) return <>{children(session)}</>;

  if (err) {
    return (
      <div className="min-h-screen bg-surface-dim flex items-center justify-center p-4">
        <Card className="max-w-sm w-full text-center space-y-4 p-6">
          <Icon name="cloud_off" className="text-[48px] text-separated" />
          <h2 className="text-[22px] font-medium">Connection Required</h2>
          <p className="text-[14px] text-on-surface-muted">{err}</p>
          {native && (
            <div className="space-y-2 text-left">
              <Input
                label="Backend Server URL"
                type="url"
                placeholder="https://your-api.onrender.com or http://192.168.0.3:5000"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
              />
              <p className="text-[11px] text-on-surface-muted leading-4">
                Enter your deployed Render/Railway API URL, or your PC&apos;s Wi-Fi IP while{" "}
                <code className="font-mono">npm run dev:server</code> is running.
              </p>
            </div>
          )}
          <Button
            className="w-full"
            onClick={() => {
              if (native) {
                setApiBaseOverride(serverUrl);
                reconnectSocket(true);
              }
              setAttempt((a) => a + 1);
            }}
          >
            {native ? "Save & Connect" : "Try again"}
          </Button>
          <Link to="/" className="block text-[14px] font-medium text-primary hover:underline">
            Back to Home
          </Link>
        </Card>
      </div>
    );
  }

  return <LoadingScreen message="Connecting to convoy..." />;
}

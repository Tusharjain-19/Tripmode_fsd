import { Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { lazyRetry } from "@/lib/lazy-retry";
import { hapticTap, syncNativeStatusBar } from "@/lib/native";
import { useNetworkStatus } from "@/lib/network";
import { cn } from "@/lib/utils";
import { InstallAppBanner, InstallAppButton } from "./InstallAppBanner";
import { MobileNav } from "./MobileNav";
import { NotificationBell } from "./NotificationCenter";
import { Icon, Logo } from "./UI";

const QrScannerModal = lazyRetry(
  () => import("./QrScannerModal").then((m) => ({ default: m.QrScannerModal })),
  "qr-scanner-layout",
);

export function Layout({
  title,
  back,
  maxWidth = "max-w-[560px]",
  headerRight,
  reconnecting = false,
  showScanQr = true,
  children,
}: {
  title?: string;
  back?: string;
  maxWidth?: string;
  headerRight?: ReactNode;
  reconnecting?: boolean;
  showScanQr?: boolean;
  children: ReactNode;
}) {
  const { isOnline } = useNetworkStatus();
  const navigate = useNavigate();
  const [scanOpen, setScanOpen] = useState(false);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const [dark, setDark] = useState(() =>
    typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : false,
  );

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    void syncNativeStatusBar(dark);
  }, [dark]);

  const toggleTheme = () => {
    void hapticTap("light");
    const next = !dark;
    setDark(next);
    localStorage.setItem("tripmode-theme", next ? "dark" : "light");
  };

  return (
    <div className="min-h-screen bg-surface-dim text-on-surface transition-colors overflow-x-hidden">
      {(!isOnline || reconnecting) && (
        <div
          role="status"
          aria-live="polite"
          className="sticky top-0 z-[50] bg-[#E37400] text-white dark:bg-[#FDD663] dark:text-[#171717] text-center py-2 px-4 text-[13px] font-medium flex items-center justify-center gap-2"
        >
          <Icon name="sync" className="animate-spin text-[16px]" />
          <span>Reconnecting…</span>
        </div>
      )}

      <header className="sticky top-0 z-[40] bg-surface/90 backdrop-blur-md border-b border-outline/70 pt-[env(safe-area-inset-top)]">
        <div
          className={cn(
            "mx-auto flex h-14 sm:h-16 items-center justify-between gap-2 px-3 sm:px-4",
            maxWidth,
          )}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {back ? (
              <Link
                to={back}
                aria-label="Back"
                className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-full hover:bg-surface-variant text-on-surface transition-colors shrink-0"
              >
                <Icon name="arrow_back" className="text-[22px] sm:text-[24px]" />
              </Link>
            ) : (
              <Link to="/" aria-label="Trip Mode Home" className="shrink-0">
                <Logo size={30} />
              </Link>
            )}
            {title && (
              <h1 className="text-[18px] sm:text-[22px] leading-7 font-medium text-on-surface truncate">
                {title}
              </h1>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {headerRight}
            <InstallAppButton onNeedGuide={() => setInstallGuideOpen(true)} />
            {showScanQr && (
              <button
                type="button"
                onClick={() => setScanOpen(true)}
                aria-label="Scan QR code to join trip"
                className="inline-flex h-11 sm:h-10 items-center justify-center gap-1.5 rounded-full border border-outline bg-surface px-3 text-[13px] font-medium text-on-surface hover:bg-surface-variant transition-colors cursor-pointer"
              >
                <Icon name="qr_code_scanner" className="text-[20px] text-primary" />
                <span className="hidden sm:inline">Scan QR</span>
              </button>
            )}
            <NotificationBell />
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
              className="flex h-11 w-11 sm:h-12 sm:w-12 items-center justify-center rounded-full hover:bg-surface-variant text-on-surface-muted transition-colors cursor-pointer"
            >
              <Icon
                name={dark ? "light_mode" : "dark_mode"}
                className="text-[22px] sm:text-[24px]"
              />
            </button>
          </div>
        </div>
      </header>

      <main
        className={cn(
          "screen-in mx-auto px-3 sm:px-4 py-4 sm:py-6 pb-[calc(env(safe-area-inset-bottom)+88px)] sm:pb-10",
          maxWidth,
        )}
      >
        {children}
      </main>

      <MobileNav onOpenScan={() => setScanOpen(true)} />

      <InstallAppBanner
        guideOpen={installGuideOpen}
        onOpenGuide={() => setInstallGuideOpen(true)}
        onCloseGuide={() => setInstallGuideOpen(false)}
      />

      {scanOpen && (
        <Suspense fallback={null}>
          <QrScannerModal
            open={scanOpen}
            onClose={() => setScanOpen(false)}
            onScan={(code) => {
              setScanOpen(false);
              navigate(`/join/${encodeURIComponent(code)}`);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

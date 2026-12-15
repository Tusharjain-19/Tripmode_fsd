import { useState } from "react";
import { dismissInstallBanner, usePwaInstall } from "@/lib/pwa";
import { Button, Card, Icon, Logo } from "./UI";

export function InstallAppButton({ onNeedGuide }: { onNeedGuide: () => void }) {
  const { canShowInstallButton, install } = usePwaInstall();
  if (!canShowInstallButton) return null;

  const handleClick = async () => {
    const res = await install();
    if (res === "manual") onNeedGuide();
  };

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      aria-label="Install Trip Mode web app"
      title="Install Trip Mode app"
      className="inline-flex h-11 sm:h-10 items-center justify-center gap-1.5 rounded-full border border-primary/40 bg-primary-container/70 px-3 text-[13px] font-medium text-primary hover:bg-primary-container transition-colors cursor-pointer"
    >
      <Icon name="install_app" className="text-[19px]" />
      <span className="hidden sm:inline">Install</span>
    </button>
  );
}

export function InstallAppBanner({
  guideOpen,
  onOpenGuide,
  onCloseGuide,
}: {
  guideOpen: boolean;
  onOpenGuide: () => void;
  onCloseGuide: () => void;
}) {
  const { showMobileBanner, isIos, install } = usePwaInstall();
  const [busy, setBusy] = useState(false);

  const handleInstall = async () => {
    setBusy(true);
    try {
      const res = await install();
      if (res === "manual") onOpenGuide();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {showMobileBanner && !guideOpen && (
        <div
          role="region"
          aria-label="Install Trip Mode web app"
          className="fixed bottom-[calc(4.5rem+env(safe-area-inset-bottom))] left-3 right-3 sm:hidden z-[38]"
        >
          <Card className="p-3 bg-surface/98 backdrop-blur-md border border-primary/30 shadow-3 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <Logo size={34} />
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-on-surface truncate">
                  Install Trip Mode app
                </div>
                <div className="text-[11px] text-on-surface-muted truncate">
                  Full-screen map, faster start &amp; alerts
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button
                type="button"
                loading={busy}
                onClick={() => void handleInstall()}
                className="h-9 px-3.5 text-[12px]"
              >
                <Icon name="install_app" className="text-[16px]" />
                <span>Install</span>
              </Button>
              <button
                type="button"
                aria-label="Dismiss install banner"
                onClick={dismissInstallBanner}
                className="h-8 w-8 rounded-full flex items-center justify-center text-on-surface-muted hover:bg-surface-variant cursor-pointer"
              >
                <Icon name="close" className="text-[17px]" />
              </button>
            </div>
          </Card>
        </div>
      )}

      {guideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install Trip Mode app instructions"
          className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-3 sm:p-4"
          onClick={onCloseGuide}
        >
          <div className="w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <Card className="space-y-3 border border-outline shadow-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Logo size={28} />
                  <h2 className="text-[16px] font-semibold text-on-surface">
                    Install Trip Mode App
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="Close install instructions"
                  onClick={onCloseGuide}
                  className="h-8 w-8 rounded-full flex items-center justify-center text-on-surface-muted hover:bg-surface-variant cursor-pointer"
                >
                  <Icon name="close" className="text-[18px]" />
                </button>
              </div>

              {isIos ? (
                <ol className="space-y-2 text-[13px] text-on-surface-muted list-decimal pl-5">
                  <li>
                    Tap the <strong className="text-on-surface">Share</strong> icon in Safari&apos;s
                    bottom/top toolbar.
                  </li>
                  <li>
                    Scroll down and tap{" "}
                    <strong className="text-on-surface">Add to Home Screen</strong>.
                  </li>
                  <li>
                    Tap <strong className="text-on-surface">Add</strong> to launch Trip Mode like a
                    native app.
                  </li>
                </ol>
              ) : (
                <ol className="space-y-2 text-[13px] text-on-surface-muted list-decimal pl-5">
                  <li>
                    Open your mobile browser menu (<strong className="text-on-surface">⋮</strong> in
                    Chrome / Edge).
                  </li>
                  <li>
                    Tap <strong className="text-on-surface">Install app</strong> or{" "}
                    <strong className="text-on-surface">Add to Home screen</strong>.
                  </li>
                  <li>Confirm to add Trip Mode right to your home screen.</li>
                </ol>
              )}

              <div className="pt-1 flex justify-end">
                <Button type="button" onClick={onCloseGuide} className="h-9 px-4 text-[13px]">
                  Got it
                </Button>
              </div>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

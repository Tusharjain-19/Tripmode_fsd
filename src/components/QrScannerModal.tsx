import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";
import { ensureNativeCameraPermission } from "@/lib/native";
import { Button, Icon, Input, Modal } from "./UI";

/** Extract invite code from either a full /join/<CODE> URL or a plain room code. */
function extractInviteCode(raw: string): string | null {
  const clean = raw.trim();
  if (!clean) return null;
  const match = clean.match(/\/join\/([A-Za-z0-9_-]{4,32})/i);
  if (match?.[1]) return match[1].toUpperCase();
  if (/^[A-Za-z0-9_-]{4,32}$/.test(clean)) return clean.toUpperCase();
  return null;
}

export function QrScannerModal({
  open,
  onClose,
  onScan,
}: {
  open: boolean;
  onClose: () => void;
  onScan: (code: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [camError, setCamError] = useState<string | null>(null);
  const [manualCode, setManualCode] = useState("");

  useEffect(() => {
    if (!open) return;
    setCamError(null);
    let stream: MediaStream | null = null;
    let rafId = 0;
    let stopped = false;

    const scanFrame = () => {
      if (stopped) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const qr = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
          if (qr?.data) {
            const parsed = extractInviteCode(qr.data);
            if (parsed) {
              stopped = true;
              onScan(parsed);
              return;
            }
          }
        }
      }
      rafId = requestAnimationFrame(scanFrame);
    };

    if (!navigator.mediaDevices?.getUserMedia) {
      setCamError("Camera scanning requires HTTPS or localhost. Enter the room code below.");
    } else {
      void ensureNativeCameraPermission().then((granted) => {
        if (stopped) return;
        if (!granted) {
          setCamError("Camera permission denied. Enter the room code manually below.");
          return;
        }
        navigator.mediaDevices
          .getUserMedia({ video: { facingMode: "environment" } })
          .then((s) => {
            if (stopped) {
              s.getTracks().forEach((t) => t.stop());
              return;
            }
            stream = s;
            if (videoRef.current) {
              videoRef.current.srcObject = s;
              void videoRef.current.play().catch(() => {
                setCamError("Camera preview could not start. Enter code manually below.");
              });
              rafId = requestAnimationFrame(scanFrame);
            }
          })
          .catch(() => {
            setCamError("Camera permission denied or unavailable. Enter code manually below.");
          });
      });
    }

    return () => {
      stopped = true;
      cancelAnimationFrame(rafId);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, onScan]);

  const handleManual = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = extractInviteCode(manualCode);
    if (parsed) {
      setManualCode("");
      onScan(parsed);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Scan Convoy QR Code"
      actions={
        <Button variant="text" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4">
        {camError ? (
          <div className="rounded-[12px] bg-surface-dim p-4 text-center space-y-2">
            <Icon
              name="no_photography"
              className="text-[36px] text-on-surface-muted mx-auto block"
            />
            <p className="text-[13px] text-on-surface-muted">{camError}</p>
          </div>
        ) : (
          <div className="relative aspect-square w-full overflow-hidden rounded-[12px] bg-black">
            <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
            <canvas ref={canvasRef} className="hidden" />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-44 w-44 rounded-[16px] border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
            </div>
          </div>
        )}

        <form onSubmit={handleManual} className="flex items-center gap-2 pt-1">
          <Input
            label="Or enter room code"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value.toUpperCase())}
            className="flex-1"
          />
          <Button type="submit" disabled={!extractInviteCode(manualCode)} className="px-4">
            Join
          </Button>
        </form>
      </div>
    </Modal>
  );
}

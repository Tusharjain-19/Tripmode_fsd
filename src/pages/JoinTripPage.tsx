import { Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Layout } from "@/components/Layout";
import { Badge, Button, Card, Icon, Input, RequireAuth } from "@/components/UI";
import { DEFAULT_AVATAR, getAvatar, getColourName, type AvatarId } from "@/lib/avatars";
import { lazyRetry } from "@/lib/lazy-retry";
import { tripStore } from "@/lib/trip-store";
import { invitePreview, joinTripRemote } from "@/lib/trip-sync";
import { useTripStore } from "@/store/tripStore";

const AvatarPicker = lazyRetry(
  () => import("@/components/AvatarPicker").then((m) => ({ default: m.AvatarPicker })),
  "avatar-picker-join",
);

type Preview = {
  name: string;
  destination: string;
  status?: "lobby" | "live" | "ended";
  members: number;
  revoked: boolean;
};

export function JoinTripPage() {
  return <RequireAuth>{() => <JoinInner />}</RequireAuth>;
}

function JoinInner() {
  const { code = "" } = useParams();
  const navigate = useNavigate();
  const setStoreTrip = useTripStore((s) => s.setTrip);

  const [preview, setPreview] = useState<Preview | null | undefined>(undefined);
  const [name, setName] = useState(() => tripStore.get().me.displayName || "");
  const [vehicleLabel, setVehicleLabel] = useState(() => tripStore.get().me.vehicleLabel || "");
  const [avatar, setAvatar] = useState<{ avatarId: AvatarId; colour: string }>(() => ({
    avatarId: tripStore.get().me.avatar?.id ?? DEFAULT_AVATAR.avatarId,
    colour: tripStore.get().me.avatar?.colour ?? DEFAULT_AVATAR.colour,
  }));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invitePreview(code)
      .then((p) => setPreview(p))
      .catch(() => setPreview(null));
  }, [code]);

  if (preview === undefined) {
    return (
      <Layout title="Convoy Invite" back="/">
        <div className="space-y-4">
          <div className="h-32 rounded-[12px] bg-surface-variant animate-pulse" />
          <div className="h-64 rounded-[12px] bg-surface-variant animate-pulse" />
        </div>
      </Layout>
    );
  }

  if (!preview || preview.revoked) {
    return (
      <Layout title="Convoy Invite" back="/">
        <Card className="p-6 text-center space-y-4">
          <Icon name="link_off" className="text-[48px] text-on-surface-muted mx-auto block" />
          <h2 className="text-[22px] font-medium">This invite is no longer valid</h2>
          <p className="text-[14px] text-on-surface-muted">
            Ask the convoy host to send a fresh invite link or room code.
          </p>
          <Link to="/" className="inline-block">
            <Button variant="tonal">Go home</Button>
          </Link>
        </Card>
      </Layout>
    );
  }

  const canJoin = name.trim().length > 0 && vehicleLabel.trim().length > 0 && consent;
  const avDef = getAvatar(avatar.avatarId);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canJoin) return;
    setBusy(true);
    setError(null);
    try {
      tripStore.updateMe({
        displayName: name.trim(),
        vehicleLabel: vehicleLabel.trim(),
        vehicleType: avDef.vehicleType,
        color: "v2",
        avatar: { id: avatar.avatarId, colour: avatar.colour },
        role: "driver",
        consentAt: Date.now(),
        ready: false,
      });
      const joinedId = await joinTripRemote(code, tripStore.get().me);
      const t = tripStore.get().trip;
      if (t) setStoreTrip(t, preview.status === "live" ? "live" : "lobby");
      navigate(`/lobby/${joinedId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join convoy.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title="Convoy Invite" back="/">
      <form onSubmit={handleJoin} className="space-y-4">
        <Card className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[12px] text-on-surface-muted">
                {preview.status === "live" ? "Convoy is currently live" : "Invited to"}
              </div>
              <h2 className="text-[22px] leading-7 font-medium">{preview.name}</h2>
            </div>
            <Badge status={preview.status === "live" ? "Live" : "Waiting"} />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[13px] text-on-surface-muted">
            <span className="inline-flex items-center gap-1">
              <Icon name="flag" className="text-[16px]" />
              {preview.destination}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Icon name="directions_car" className="text-[16px]" />
              {preview.members} {preview.members === 1 ? "vehicle" : "vehicles"}
            </span>
          </div>
        </Card>

        <Card className="space-y-4">
          <h3 className="text-[16px] font-medium">Your vehicle & driving avatar</h3>
          <Input
            label="Your name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            label="Vehicle label (e.g. White Swift)"
            required
            value={vehicleLabel}
            onChange={(e) => setVehicleLabel(e.target.value)}
          />

          <div className="rounded-[12px] border border-outline bg-surface-dim p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={avDef.thumbUrl}
                alt={avDef.label}
                className="h-12 w-12 rounded-[10px] bg-surface p-1 object-contain border border-outline"
              />
              <div className="min-w-0">
                <div className="text-[14px] font-medium truncate">{avDef.label}</div>
                <div className="flex items-center gap-1.5 text-[12px] text-on-surface-muted">
                  <span
                    className="h-3 w-3 rounded-full border border-outline"
                    style={{ backgroundColor: avatar.colour }}
                  />
                  <span>{getColourName(avatar.colour)}</span>
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="tonal"
              onClick={() => setPickerOpen(true)}
              className="h-10 px-4 text-[13px]"
            >
              Choose avatar
            </Button>
          </div>

          <label className="flex items-start gap-3 rounded-[12px] border border-outline p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-1 h-4 w-4 accent-primary"
            />
            <span className="text-[13px] leading-5 text-on-surface-muted">
              Share my live location with this convoy only while the trip is live. It&apos;s deleted
              when the trip ends.
            </span>
          </label>
        </Card>

        {error && (
          <div
            role="alert"
            className="rounded-[8px] bg-separated/15 px-4 py-3 text-[13px] text-separated font-medium"
          >
            {error}
          </div>
        )}

        <Button type="submit" disabled={!canJoin} loading={busy} className="w-full">
          Join Convoy
        </Button>
      </form>

      {pickerOpen && (
        <Suspense fallback={null}>
          <AvatarPicker
            open={pickerOpen}
            value={avatar}
            onDone={setAvatar}
            onClose={() => setPickerOpen(false)}
          />
        </Suspense>
      )}
    </Layout>
  );
}

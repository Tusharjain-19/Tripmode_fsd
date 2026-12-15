import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ConvoyMap } from "@/components/ConvoyMap";
import { Layout } from "@/components/Layout";
import { Badge, Button, Card, Icon, Modal, RequireAuth, Toast, VehicleChip } from "@/components/UI";
import type { Session } from "@/lib/auth";
import { getPublicWebBase } from "@/lib/api";
import { useRoutes } from "@/lib/geo";
import { hapticTap, nativeShare } from "@/lib/native";
import { soundFx } from "@/lib/sound";
import { tripStore, useTrip } from "@/lib/trip-store";
import {
  joinTripRemote,
  leaveTripRemote,
  removeMemberRemote,
  setMemberApproval,
  updateMemberRemote,
  updateTripRemote,
  useMembers,
  useRestoreTrip,
  useTripStatus,
} from "@/lib/trip-sync";
import { useNotificationStore } from "@/store/notificationStore";
import { useTripStore } from "@/store/tripStore";

export function LobbyPage() {
  return <RequireAuth>{(session) => <LobbyInner session={session} />}</RequireAuth>;
}

function LobbyInner({ session }: { session: Session }) {
  const uid = session.user.id;
  const { tripId: paramTripId } = useParams();
  useRestoreTrip(true, paramTripId);

  const trip = useTrip((s) => s.trip);
  const me = useTrip((s) => s.me);
  const setActiveStatus = useTripStore((s) => s.setActiveStatus);
  const clearActive = useTripStore((s) => s.clearActive);
  const navigate = useNavigate();

  const routes = useRoutes(trip?.id);
  const members = useMembers(trip?.id);
  const [qrOpen, setQrOpen] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const tripStatus = useTripStatus(trip?.id, (newHostId, hostName) => {
    setToast(
      newHostId === uid
        ? "You are now the convoy host"
        : `${hostName || "Next member"} is now the host`,
    );
  });

  // Pre-warm LiveTripPage chunk in background while drivers wait in Lobby
  useEffect(() => {
    const t = setTimeout(() => void import("./LiveTripPage").catch(() => undefined), 350);
    return () => clearTimeout(t);
  }, []);
  const isHost = trip?.hostId === uid;
  const mine = members.find((m) => m.userId === uid);
  const wasApprovedRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (!mine) return;
    if (wasApprovedRef.current === false && mine.approved && !isHost && trip) {
      useNotificationStore.getState().notify({
        category: "convoy",
        priority: "high",
        title: `Approved for ${trip.name}`,
        body: "The host approved your vehicle. You are in the convoy lobby.",
        dedupId: `approved:${trip.id}`,
        actionUrl: trip?.id ? `/lobby/${trip.id}` : "/lobby",
        speakText: `Approved to join ${trip.name}`,
      });
    }
    wasApprovedRef.current = mine.approved;
  }, [mine, isHost, trip]);

  useEffect(() => {
    if (trip && isHost && !mine) {
      void joinTripRemote(trip.inviteCode, me).catch(() => undefined);
    }
  }, [trip, isHost, mine, me]);

  useEffect(() => {
    if (tripStatus === "live" && (mine?.approved || isHost)) {
      setActiveStatus("live");
      useNotificationStore.getState().notify({
        category: "convoy",
        priority: "high",
        title: trip ? `Convoy started: ${trip.name}` : "Convoy started",
        body: "Head out together — live convoy map is active.",
        ...(trip?.id ? { dedupId: `trip-live:${trip.id}` } : {}),
        actionUrl: trip?.id ? `/trip/${trip.id}` : "/trip",
        skipToast: true,
        speakText: "Convoy started",
      });
      navigate(trip?.id ? `/trip/${trip.id}` : "/trip");
    }
  }, [tripStatus, mine?.approved, isHost, navigate, setActiveStatus, trip]);

  if (!trip) {
    return (
      <Layout title="Convoy Lobby" back="/">
        <Card className="p-6 text-center space-y-4">
          <Icon name="directions_car" className="text-[48px] text-on-surface-muted mx-auto block" />
          <h2 className="text-[22px] font-medium">No active convoy</h2>
          <p className="text-[14px] text-on-surface-muted">
            Start a new convoy or join one using an invite code.
          </p>
          <div className="flex justify-center gap-3">
            <Link to="/create">
              <Button>Start a Convoy</Button>
            </Link>
            <Link to="/">
              <Button variant="tonal">Home</Button>
            </Link>
          </div>
        </Card>
      </Layout>
    );
  }

  if (mine && !mine.approved && !isHost) {
    return (
      <Layout title={trip.name} back="/">
        <Card className="p-6 text-center space-y-4">
          <Icon name="hourglass_top" className="text-[48px] text-drifting mx-auto block" />
          <h2 className="text-[22px] font-medium">Waiting for host approval</h2>
          <p className="text-[14px] text-on-surface-muted">
            The convoy host will approve your vehicle shortly. This page updates automatically.
          </p>
          <Button
            variant="text"
            onClick={async () => {
              if (trip.id) await leaveTripRemote(trip.id, uid);
              tripStore.leave();
              tripStore.setTrip(null);
              clearActive();
              navigate("/");
            }}
          >
            Cancel request
          </Button>
        </Card>
      </Layout>
    );
  }

  const approved = members.filter((m) => m.approved);
  const pending = members.filter((m) => !m.approved);
  const readyCount = approved.filter((m) => m.ready).length;
  const inviteUrl = `${getPublicWebBase()}/join/${trip.inviteCode}`;
  const route = routes[trip.routeIndex] ?? routes[0];

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      void hapticTap("success");
      setCopied(true);
      setToast("Invite link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setToast("Copy failed");
    }
  };

  const shareInvite = async () => {
    void hapticTap("light");
    const shared = await nativeShare({
      title: `Join ${trip.name} on Trip Mode`,
      text: `Use code ${trip.inviteCode} to join our convoy`,
      url: inviteUrl,
    });
    if (shared) return;
    await copyCode();
  };

  const startConvoy = async () => {
    setStarting(true);
    try {
      tripStore.updateMe({ ready: true });
      if (trip.id) {
        await updateMemberRemote(trip.id, uid, { ready: true });
        await updateTripRemote(trip.id, { status: "live" });
      }
      setActiveStatus("live");
      navigate(trip.id ? `/trip/${trip.id}` : "/trip");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not start convoy. Please retry.");
    } finally {
      setStarting(false);
    }
  };

  return (
    <Layout
      title={trip.name}
      back="/"
      maxWidth="max-w-[960px]"
      headerRight={<Badge status="Waiting" />}
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Invite Code & Route Preview */}
        <div className="lg:col-span-5 space-y-4">
          {/* Invite Card */}
          <Card className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-[12px] bg-surface-dim border border-outline/60 px-4 py-3">
              <div className="min-w-0">
                <div className="text-[11px] font-medium uppercase tracking-wider text-on-surface-muted">
                  Invite code
                </div>
                <div className="font-mono text-[24px] sm:text-[28px] leading-9 font-medium tracking-[0.18em] text-primary truncate">
                  {trip.inviteCode}
                </div>
              </div>
              <Button variant="tonal" onClick={() => setQrOpen(true)} className="px-4 shrink-0">
                <Icon name="qr_code_2" />
                QR
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Button variant="outlined" onClick={copyCode} className="w-full">
                <Icon name={copied ? "check" : "content_copy"} />
                {copied ? "Copied!" : "Copy link"}
              </Button>
              <Button variant="tonal" onClick={shareInvite} className="w-full">
                <Icon name="share" />
                Share
              </Button>
            </div>
          </Card>

          {/* Non-interactive Route Preview Map */}
          <Card className="p-0 overflow-hidden">
            <div className="h-[200px] lg:h-[236px] w-full">
              <ConvoyMap
                mode="preview"
                route={route?.coords ?? []}
                interactive={false}
                camera="overview"
              />
            </div>
            <div className="px-4 py-3 flex items-center justify-between gap-2 text-[13px]">
              <span className="font-medium truncate">
                {trip.origin} → {trip.destination}
              </span>
              <span className="text-on-surface-muted tabular-nums shrink-0">
                {route?.km ?? 0} km · {trip.thresholdKm} km gap
              </span>
            </div>
          </Card>
        </div>

        {/* Right Column: Approvals, Members & Start Actions */}
        <div className="lg:col-span-7 space-y-4">
          {/* Pending Approvals (Host Only) */}
          {isHost && pending.length > 0 && (
            <Card className="space-y-3 border border-drifting/40">
              <h2 className="text-[16px] font-medium text-drifting">
                Waiting for approval ({pending.length})
              </h2>
              <ul className="divide-y divide-outline">
                {pending.map((m) => (
                  <li key={m.userId} className="py-2.5 flex items-center justify-between gap-2">
                    <VehicleChip
                      letter={m.letter}
                      color={m.color}
                      type={m.vehicleType}
                      name={m.displayName}
                      vehicleLabel={m.vehicleLabel}
                    />
                    <div className="flex gap-1.5 shrink-0">
                      <Button
                        className="h-9 px-3 text-[12px]"
                        onClick={() => trip.id && void setMemberApproval(trip.id, m.userId, true)}
                      >
                        Approve
                      </Button>
                      <Button
                        variant="text"
                        className="h-9 px-2.5 text-[12px] text-separated"
                        onClick={() => trip.id && void removeMemberRemote(trip.id, m.userId)}
                      >
                        Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {/* Members List */}
          <Card className="space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-medium">Convoy members ({approved.length})</h2>
                <span className="text-[12px] text-on-surface-muted tabular-nums">
                  {readyCount}/{approved.length} ready
                </span>
              </div>
              {approved.length > 0 && (
                <div className="h-1.5 w-full rounded-full bg-surface-variant overflow-hidden">
                  <div
                    className="h-full rounded-full bg-formation transition-all duration-300"
                    style={{ width: `${Math.round((readyCount / approved.length) * 100)}%` }}
                  />
                </div>
              )}
            </div>
            <ul className="divide-y divide-outline">
              {approved.map((m) => (
                <li key={m.userId} className="py-2.5 flex items-center justify-between gap-2">
                  <VehicleChip
                    letter={m.letter}
                    color={m.color}
                    type={m.vehicleType}
                    name={m.displayName}
                    vehicleLabel={m.vehicleLabel}
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    {m.userId === trip.hostId && (
                      <span className="inline-flex items-center h-6 px-2 rounded-full text-[11px] font-medium bg-primary-container text-primary">
                        Host
                      </span>
                    )}
                    <span
                      className={
                        m.ready
                          ? "inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[12px] font-medium bg-formation/15 text-formation"
                          : "inline-flex items-center h-6 px-2.5 rounded-full text-[12px] font-medium bg-surface-variant text-on-surface-muted"
                      }
                    >
                      {m.ready ? "Ready" : "Not ready"}
                    </span>
                    {isHost && m.userId !== uid && (
                      <button
                        type="button"
                        aria-label={`Remove ${m.displayName}`}
                        onClick={() => trip.id && void removeMemberRemote(trip.id, m.userId)}
                        className="h-8 w-8 rounded-full flex items-center justify-center text-on-surface-muted hover:bg-surface-variant cursor-pointer"
                      >
                        <Icon name="close" className="text-[18px]" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          {/* Footer Actions */}
          <div className="space-y-2 pt-1">
            {isHost ? (
              <Button onClick={startConvoy} loading={starting} className="w-full">
                <Icon name="navigation" />
                Start Convoy Navigation ({readyCount}/{approved.length} ready)
              </Button>
            ) : (
              <Button
                variant={mine?.ready ? "tonal" : "filled"}
                onClick={() => {
                  const next = !mine?.ready;
                  tripStore.updateMe({ ready: next });
                  if (trip.id) void updateMemberRemote(trip.id, uid, { ready: next });
                  if (next) soundFx.navChime();
                }}
                className="w-full"
              >
                <Icon name={mine?.ready ? "check_circle" : "check"} />
                {mine?.ready ? "Ready! Waiting for host" : "I'm Ready"}
              </Button>
            )}

            <Button
              variant="text"
              className="w-full text-separated"
              onClick={() => setLeaveConfirmOpen(true)}
            >
              Leave convoy
            </Button>
          </div>
        </div>
      </div>

      {/* QR Code Modal */}
      <Modal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        title="Scan to join convoy"
        actions={
          <Button variant="filled" onClick={() => setQrOpen(false)}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col items-center gap-3 py-2">
          <div className="rounded-[12px] bg-white p-4 shadow-1">
            <QRCodeSVG value={inviteUrl} size={184} />
          </div>
          <div className="font-mono text-[18px] font-medium tracking-[0.2em] text-on-surface">
            {trip.inviteCode}
          </div>
        </div>
      </Modal>

      {/* Leave Convoy Confirmation Modal */}
      <Modal
        open={leaveConfirmOpen}
        onClose={() => setLeaveConfirmOpen(false)}
        title="Leave convoy?"
        actions={
          <>
            <Button variant="text" onClick={() => setLeaveConfirmOpen(false)}>
              Stay
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                setLeaveConfirmOpen(false);
                if (trip.id) await leaveTripRemote(trip.id, uid);
                tripStore.leave();
                tripStore.setTrip(null);
                clearActive();
                navigate("/");
              }}
            >
              Leave convoy
            </Button>
          </>
        }
      >
        {isHost && approved.filter((m) => m.userId !== uid).length > 0
          ? "Do you want to leave this convoy? Host control will pass to the next member."
          : "Do you want to leave this convoy?"}
      </Modal>

      <Toast message={toast} onClose={() => setToast(null)} />
    </Layout>
  );
}

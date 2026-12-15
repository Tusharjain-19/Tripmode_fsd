import { useCallback, useEffect, useState } from "react";
import { Layout } from "@/components/Layout";
import { Button, Card, Icon, Input, Segmented, Toast } from "@/components/UI";
import { ConvoyExplorer } from "@/components/admin/ConvoyExplorer";
import { LiveActivityAndHealth } from "@/components/admin/LiveActivityCard";
import { OverviewKpiGrid, TrendCharts } from "@/components/admin/OverviewTrends";
import { RoutesAndSafety } from "@/components/admin/RoutesAndSafety";
import type {
  AdminAuditEntry,
  AdminAutomationRule,
  AdminConvoyRow,
  AdminLiveEvent,
  AdminNotice,
  AdminOverview,
} from "@/components/admin/types";
import { apiFetch, getApiBase, getAuthToken } from "@/lib/api";
import { isAdmin, signInAdmin, signOut, useSession } from "@/lib/auth";
import { getSocket } from "@/lib/socket";
import { cn } from "@/lib/utils";

type AdminTab = "overview" | "routes" | "convoys" | "controls";

function fmtUptime(sec = 0): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function AdminPage() {
  const session = useSession();
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    if (session?.user && !session.user.is_anonymous) {
      void isAdmin(session.user.id).then(setAdmin);
    } else {
      setAdmin(false);
    }
  }, [session]);

  if (!session || session.user.is_anonymous || !admin) {
    return <AdminLogin />;
  }

  return <AdminDashboard email={session.user.email || "admin"} />;
}

function AdminLogin() {
  const [email, setEmail] = useState("admin@tripmode.app");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await signInAdmin(email, password);
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Wrong email or password");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title="Admin Sign In" back="/">
      <Card>
        <form onSubmit={submit} className="space-y-4">
          <Input
            label="Admin email"
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            label="Password"
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={err}
          />
          <Button type="submit" loading={busy} className="w-full">
            Sign in
          </Button>
        </form>
      </Card>
    </Layout>
  );
}

function AdminDashboard({ email }: { email: string }) {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [rangeDays, setRangeDays] = useState<number>(7);
  const [ov, setOv] = useState<AdminOverview | null>(null);
  const [notices, setNotices] = useState<AdminNotice[]>([]);
  const [rules, setRules] = useState<AdminAutomationRule[]>([]);
  const [auditLog, setAuditLog] = useState<AdminAuditEntry[]>([]);
  const [convoys, setConvoys] = useState<AdminConvoyRow[]>([]);
  const [convoyStatus, setConvoyStatus] = useState("all");
  const [convoyQuery, setConvoyQuery] = useState("");
  const [liveEvents, setLiveEvents] = useState<AdminLiveEvent[]>([]);
  const [socketLive, setSocketLive] = useState(false);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tone, setTone] = useState<"info" | "caution" | "alert">("info");
  const [ttlHours, setTtlHours] = useState<number>(6);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const [purgeHours, setPurgeHours] = useState<number>(24);
  const [purging, setPurging] = useState(false);
  const [runningRuleId, setRunningRuleId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{
        overview: AdminOverview;
        announcements: AdminNotice[];
        rules: AdminAutomationRule[];
        auditLog: AdminAuditEntry[];
      }>(`/api/admin/overview?days=${rangeDays}`);
      setOv(data.overview);
      setNotices(data.announcements);
      setRules(data.rules ?? []);
      setAuditLog(data.auditLog ?? []);
    } catch {
      // ignore transient error
    }
  }, [rangeDays]);

  const loadConvoys = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        status: convoyStatus,
        q: convoyQuery.trim(),
        limit: "40",
      });
      const data = await apiFetch<{ convoys: AdminConvoyRow[] }>(
        `/api/admin/convoys?${params.toString()}`,
      );
      setConvoys(data.convoys ?? []);
    } catch {
      // ignore transient error
    }
  }, [convoyStatus, convoyQuery]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    void loadConvoys();
  }, [loadConvoys]);

  // Real-time Socket.IO live admin telemetry subscription
  useEffect(() => {
    const s = getSocket();
    const subscribe = () => {
      setSocketLive(s.connected);
      if (s.connected) s.emit("admin:subscribe");
    };
    const onConnect = () => subscribe();
    const onDisconnect = () => setSocketLive(false);
    const onPulse = (payload: { connected_sockets?: number }) => {
      setOv((prev) =>
        prev && typeof payload.connected_sockets === "number"
          ? { ...prev, connected_sockets: payload.connected_sockets }
          : prev,
      );
      void load();
      void loadConvoys();
    };
    const onEvent = (ev: AdminLiveEvent) => {
      setLiveEvents((prev) => [ev, ...prev].slice(0, 40));
    };

    subscribe();
    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("admin:pulse", onPulse);
    s.on("admin:event", onEvent);
    return () => {
      s.emit("admin:unsubscribe");
      s.off("connect", onConnect);
      s.off("disconnect", onDisconnect);
      s.off("admin:pulse", onPulse);
      s.off("admin:event", onEvent);
    };
  }, [load, loadConvoys]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const token = getAuthToken();
      const base = getApiBase();
      const res = await fetch(`${base}/api/admin/export?format=csv&days=${rangeDays}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error("Export failed");
      const text = await res.text();
      const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `tripmode-analytics-${rangeDays}d.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setToast("Exported anonymized CSV report");
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setFormErr(null);
    setPublishing(true);
    try {
      await apiFetch("/api/admin/announcements", {
        method: "POST",
        body: JSON.stringify({ title: title.trim(), body: body.trim(), tone, ttlHours }),
      });
      setTitle("");
      setBody("");
      setToast("Privacy-checked announcement published");
      await load();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Could not publish announcement");
    } finally {
      setPublishing(false);
    }
  };

  const toggleNotice = async (n: AdminNotice) => {
    await apiFetch(`/api/admin/announcements/${encodeURIComponent(n.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ active: !n.active }),
    });
    await load();
  };

  const deleteNotice = async (id: string) => {
    await apiFetch(`/api/admin/announcements/${encodeURIComponent(id)}`, { method: "DELETE" });
    await load();
  };

  const toggleRule = async (r: AdminAutomationRule) => {
    try {
      const res = await apiFetch<{ rules: AdminAutomationRule[]; auditLog: AdminAuditEntry[] }>(
        `/api/admin/rules/${encodeURIComponent(r.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ enabled: !r.enabled }),
        },
      );
      setRules(res.rules);
      setAuditLog(res.auditLog);
      setToast(`${r.name} ${!r.enabled ? "enabled" : "paused"}`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Failed to update rule");
    }
  };

  const runRuleNow = async (r: AdminAutomationRule) => {
    setRunningRuleId(r.id);
    try {
      const res = await apiFetch<{
        result: { message?: string };
        announcements: AdminNotice[];
        rules: AdminAutomationRule[];
        auditLog: AdminAuditEntry[];
      }>(`/api/admin/rules/${encodeURIComponent(r.id)}/run`, { method: "POST" });
      setNotices(res.announcements);
      setRules(res.rules);
      setAuditLog(res.auditLog);
      setToast(res.result?.message || `${r.name} executed`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Rule execution failed");
    } finally {
      setRunningRuleId(null);
    }
  };

  const runPrivacyPurge = async () => {
    setPurging(true);
    try {
      const res = await apiFetch<{
        purgedTrips: number;
        purgedPositions: number;
        overview: AdminOverview;
        auditLog: AdminAuditEntry[];
      }>("/api/admin/privacy/purge", {
        method: "POST",
        body: JSON.stringify({ olderThanHours: purgeHours }),
      });
      setOv(res.overview);
      setAuditLog(res.auditLog);
      setToast(
        `Purged ${res.purgedTrips} ended trip(s) & ${res.purgedPositions} stale GPS record(s)`,
      );
      await loadConvoys();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Privacy purge failed");
    } finally {
      setPurging(false);
    }
  };

  const forceEndConvoy = async (ref: string) => {
    try {
      const res = await apiFetch<{
        ref: string;
        overview: AdminOverview;
        auditLog: AdminAuditEntry[];
      }>(`/api/admin/convoys/${encodeURIComponent(ref)}/end`, { method: "POST" });
      setOv(res.overview);
      setAuditLog(res.auditLog);
      setToast(`Ended ${res.ref} & purged live GPS`);
      await loadConvoys();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not end convoy");
    }
  };

  const revokeConvoyInvite = async (ref: string) => {
    try {
      const res = await apiFetch<{ ref: string; auditLog: AdminAuditEntry[] }>(
        `/api/admin/convoys/${encodeURIComponent(ref)}/revoke`,
        { method: "POST" },
      );
      setAuditLog(res.auditLog);
      setToast(`Locked invite link for ${res.ref}`);
      await loadConvoys();
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not lock invite");
    }
  };

  return (
    <Layout
      title="Admin Console"
      back="/"
      maxWidth="max-w-[1200px]"
      headerRight={
        <div className="flex items-center gap-2">
          <span className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-surface-dim border border-outline px-2.5 py-1 text-[11px] font-medium text-on-surface-muted tabular-nums">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                socketLive ? "bg-formation animate-pulse" : "bg-on-surface-muted"
              }`}
            />
            <span>{ov?.database === "mongodb" ? "MongoDB" : "In-Memory"}</span>
            <span>·</span>
            <span>{ov?.connected_sockets ?? 0} sockets</span>
            <span>·</span>
            <span>{fmtUptime(ov?.uptime_sec ?? 0)}</span>
          </span>
          <span className="hidden lg:inline text-[12px] text-on-surface-muted">{email}</span>
          <Button
            variant="outlined"
            onClick={() => void signOut()}
            className="h-9 px-3.5 text-[12px]"
          >
            Sign out
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Toolbar: Navigation Tabs + Range Selector + CSV Export */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 rounded-full bg-surface border border-outline p-1 overflow-x-auto no-scrollbar max-w-full">
            {[
              { id: "overview", label: "Overview" },
              { id: "routes", label: "Routes & Safety" },
              { id: "convoys", label: "Convoys" },
              { id: "controls", label: "Broadcasts & Rules" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as AdminTab)}
                className={cn(
                  "px-3.5 py-1.5 rounded-full text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors",
                  tab === item.id
                    ? "bg-primary text-on-primary shadow-1"
                    : "text-on-surface-muted hover:text-on-surface",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-full bg-surface border border-outline p-0.5 text-[11px]">
              {[
                { val: 1, label: "24h" },
                { val: 7, label: "7d" },
                { val: 14, label: "14d" },
                { val: 30, label: "30d" },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  onClick={() => setRangeDays(opt.val)}
                  className={cn(
                    "px-2.5 py-1 rounded-full font-medium cursor-pointer transition-colors",
                    rangeDays === opt.val
                      ? "bg-primary-container text-primary"
                      : "text-on-surface-muted hover:text-on-surface",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <Button
              variant="outlined"
              loading={exporting}
              onClick={() => void exportCsv()}
              className="h-8 px-3 text-[12px]"
            >
              <Icon name="download" className="text-[15px]" />
              <span className="hidden sm:inline">Export CSV</span>
            </Button>
          </div>
        </div>

        {/* 6 Real Aggregate KPI Cards */}
        <OverviewKpiGrid ov={ov} />

        {tab === "overview" && (
          <div className="space-y-5">
            <TrendCharts ov={ov} />
            <LiveActivityAndHealth events={liveEvents} socketConnected={socketLive} ov={ov} />
          </div>
        )}

        {tab === "routes" && <RoutesAndSafety ov={ov} />}

        {tab === "convoys" && (
          <ConvoyExplorer
            convoys={convoys}
            statusFilter={convoyStatus}
            query={convoyQuery}
            onStatusChange={setConvoyStatus}
            onQueryChange={setConvoyQuery}
            onForceEnd={forceEndConvoy}
            onRevokeInvite={revokeConvoyInvite}
          />
        )}

        {tab === "controls" && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 space-y-6">
              {/* Automated Notification Rules */}
              <Card className="space-y-4">
                <div>
                  <h2 className="text-[16px] font-medium flex items-center gap-1.5">
                    <Icon name="notifications_active" className="text-[19px] text-primary" />
                    <span>Automated Notification Rules</span>
                  </h2>
                  <p className="text-[12px] text-on-surface-muted">
                    Privacy-safe automated broadcasts based on aggregate state (never user GPS).
                  </p>
                </div>

                <div className="space-y-2.5">
                  {rules.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-[12px] border border-outline bg-surface-dim p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-[14px] font-medium text-on-surface">
                              {r.name}
                            </span>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                                r.enabled
                                  ? "bg-formation/15 text-formation"
                                  : "bg-surface-variant text-on-surface-muted",
                              )}
                            >
                              {r.enabled ? "Auto ON" : "Paused"}
                            </span>
                          </div>
                          <p className="text-[12px] text-on-surface-muted mt-0.5">
                            {r.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <span className="text-[11px] text-on-surface-muted tabular-nums">
                          {r.lastRunAt
                            ? `Last run: ${new Date(r.lastRunAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}`
                            : "Not run yet"}
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            variant="outlined"
                            onClick={() => void toggleRule(r)}
                            className="h-8 px-3 text-[12px]"
                          >
                            {r.enabled ? "Pause" : "Enable"}
                          </Button>
                          <Button
                            variant="tonal"
                            loading={runningRuleId === r.id}
                            onClick={() => void runRuleNow(r)}
                            className="h-8 px-3 text-[12px]"
                          >
                            <Icon name="play_arrow" className="text-[16px]" />
                            Run now
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {auditLog.length > 0 && (
                  <div className="pt-2 border-t border-outline space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-on-surface-muted">
                      Persistent Audit Log (Anonymized)
                    </div>
                    <ul className="max-h-40 overflow-y-auto divide-y divide-outline/60 text-[12px]">
                      {auditLog.slice(0, 12).map((entry) => (
                        <li
                          key={entry.id}
                          className="py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">
                            <span className="font-medium">{entry.label}:</span>{" "}
                            <span className="text-on-surface-muted">{entry.outcome}</span>
                          </span>
                          <span className="text-[11px] text-on-surface-muted tabular-nums shrink-0">
                            {new Date(entry.at).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </Card>

              {/* Privacy Data Hygiene & Purge */}
              <Card className="space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-[16px] font-medium flex items-center gap-1.5">
                    <Icon name="cleaning_services" className="text-[19px] text-primary" />
                    <span>Privacy &amp; Data Hygiene</span>
                  </h2>
                  <span className="text-[12px] text-on-surface-muted tabular-nums">
                    Active GPS rows: {ov?.active_gps_records ?? 0}
                  </span>
                </div>
                <p className="text-[12px] text-on-surface-muted">
                  Ended trips automatically delete GPS coordinates. Run a manual sweep anytime to
                  clean expired trips from storage.
                </p>
                <Segmented
                  label="Retention window"
                  value={purgeHours}
                  onChange={setPurgeHours}
                  options={[
                    { value: 24, label: "Older than 24h" },
                    { value: 0, label: "All ended trips" },
                  ]}
                />
                <Button
                  variant="tonal"
                  loading={purging}
                  onClick={() => void runPrivacyPurge()}
                  className="w-full"
                >
                  <Icon name="delete_sweep" />
                  Run Privacy Purge
                </Button>
              </Card>
            </div>

            <div className="lg:col-span-6 space-y-6">
              {/* Announcement Composer */}
              <Card className="space-y-4">
                <div>
                  <h2 className="text-[16px] font-medium">Publish System Notification</h2>
                  <p className="text-[12px] text-on-surface-muted">
                    Protected by PII guard (blocks coordinates, emails, or phone numbers).
                  </p>
                </div>
                <form onSubmit={publish} className="space-y-3">
                  <Input
                    label="Headline"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                  <textarea
                    rows={3}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    placeholder="Broadcast details (e.g. Highway weather advisory)…"
                    className="w-full rounded-[8px] border border-outline bg-surface-dim p-3 text-[14px] text-on-surface outline-none focus:border-primary"
                  />
                  <div className="space-y-1.5">
                    <span className="block text-[12px] font-medium text-on-surface-muted">
                      Severity
                    </span>
                    <Segmented
                      label="Severity"
                      value={tone}
                      onChange={setTone}
                      options={[
                        { value: "info", label: "Info" },
                        { value: "caution", label: "Warning" },
                        { value: "alert", label: "Alert" },
                      ]}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <span className="block text-[12px] font-medium text-on-surface-muted">
                      Auto-expire after
                    </span>
                    <Segmented
                      label="Auto-expire"
                      value={ttlHours}
                      onChange={setTtlHours}
                      options={[
                        { value: 1, label: "1 hr" },
                        { value: 6, label: "6 hr" },
                        { value: 24, label: "24 hr" },
                        { value: 0, label: "Never" },
                      ]}
                    />
                  </div>
                  {formErr && (
                    <div
                      role="alert"
                      className="rounded-[8px] bg-separated/15 px-3 py-2 text-[12px] font-medium text-separated"
                    >
                      {formErr}
                    </div>
                  )}
                  <Button type="submit" loading={publishing} className="w-full">
                    <Icon name="campaign" />
                    Publish Notification
                  </Button>
                </form>

                {notices.length > 0 && (
                  <ul className="divide-y divide-outline pt-2">
                    {notices.map((n) => (
                      <li
                        key={n.id}
                        className="py-2.5 flex items-center justify-between gap-2 text-[13px]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium truncate">{n.title}</span>
                            {n.source === "auto" && (
                              <span className="rounded-full bg-primary-container text-primary px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                                Auto
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-on-surface-muted">
                            {n.tone} · {n.active ? "Active" : "Paused"}
                            {n.expires_at
                              ? ` · Expires ${new Date(n.expires_at).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}`
                              : ""}
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <Button
                            variant="text"
                            className="h-8 px-2 text-[12px]"
                            onClick={() => void toggleNotice(n)}
                          >
                            {n.active ? "Pause" : "Resume"}
                          </Button>
                          <Button
                            variant="text"
                            className="h-8 px-2 text-[12px] text-separated"
                            onClick={() => void deleteNotice(n.id)}
                          >
                            Delete
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        )}
      </div>

      <Toast message={toast} onClose={() => setToast(null)} />
    </Layout>
  );
}

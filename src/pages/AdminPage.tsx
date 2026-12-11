import { useCallback, useEffect, useState } from "react";
import { Layout } from "@/components/Layout";
import { Badge, Button, Card, Icon, Input, Segmented, Toast } from "@/components/UI";
import { apiFetch } from "@/lib/api";
import { isAdmin, signInAdmin, signOut, useSession } from "@/lib/auth";
import { cn } from "@/lib/utils";

type Overview = {
  trips: number;
  live_trips: number;
  members: number;
  messages: number;
  active_gps_records?: number;
  ended_trips_stale_gps?: number;
  database?: string;
  connected_sockets?: number;
  uptime_sec?: number;
  privacy?: {
    coordinates_exposed: boolean;
    driver_names_exposed: boolean;
    chat_content_exposed: boolean;
    routes_exposed: boolean;
  };
  list: {
    ref: string;
    status: string;
    created_at: string;
    members: number;
  }[];
};

type Notice = {
  id: string;
  title: string;
  body: string;
  tone: "info" | "caution" | "alert";
  active: boolean;
  source?: "manual" | "auto";
  expires_at?: string | null;
};

type AutomationRule = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  cooldownMin: number;
  retentionHours?: number;
  lastRunAt: string | null;
  tone: "info" | "caution" | "alert";
};

type AuditEntry = {
  id: string;
  ruleId: string;
  label: string;
  outcome: string;
  at: string;
};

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
  const [ov, setOv] = useState<Overview | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tone, setTone] = useState<"info" | "caution" | "alert">("info");
  const [ttlHours, setTtlHours] = useState<number>(6);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);

  const [purgeHours, setPurgeHours] = useState<number>(24);
  const [purging, setPurging] = useState(false);
  const [runningRuleId, setRunningRuleId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{
        overview: Overview;
        announcements: Notice[];
        rules: AutomationRule[];
        auditLog: AuditEntry[];
      }>("/api/admin/overview");
      setOv(data.overview);
      setNotices(data.announcements);
      setRules(data.rules ?? []);
      setAuditLog(data.auditLog ?? []);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 15_000);
    return () => clearInterval(t);
  }, [load]);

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

  const toggleNotice = async (n: Notice) => {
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

  const toggleRule = async (r: AutomationRule) => {
    try {
      const res = await apiFetch<{ rules: AutomationRule[]; auditLog: AuditEntry[] }>(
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

  const runRuleNow = async (r: AutomationRule) => {
    setRunningRuleId(r.id);
    try {
      const res = await apiFetch<{
        result: { message?: string };
        announcements: Notice[];
        rules: AutomationRule[];
        auditLog: AuditEntry[];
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
        overview: Overview;
        auditLog: AuditEntry[];
      }>("/api/admin/privacy/purge", {
        method: "POST",
        body: JSON.stringify({ olderThanHours: purgeHours }),
      });
      setOv(res.overview);
      setAuditLog(res.auditLog);
      setToast(
        `Purged ${res.purgedTrips} ended trip(s) & ${res.purgedPositions} stale GPS record(s)`,
      );
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Privacy purge failed");
    } finally {
      setPurging(false);
    }
  };

  return (
    <Layout
      title="Admin Console"
      back="/"
      maxWidth="max-w-[1160px]"
      headerRight={
        <div className="flex items-center gap-2">
          <span className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-surface-dim border border-outline px-2.5 py-1 text-[11px] font-medium text-on-surface-muted tabular-nums">
            <span>{ov?.database === "mongodb" ? "MongoDB" : "In-Memory"}</span>
            <span>·</span>
            <span>{ov?.connected_sockets ?? 0} sockets</span>
            <span>·</span>
            <span>{fmtUptime(ov?.uptime_sec ?? 0)}</span>
          </span>
          <span className="hidden sm:inline text-[12px] text-on-surface-muted">{email}</span>
          <Button
            variant="outlined"
            onClick={() => void signOut()}
            className="h-9 px-4 text-[13px]"
          >
            Sign out
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {/* 4 Aggregate KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: "Live convoys", value: ov?.live_trips ?? 0, icon: "sensors" },
            { label: "Total convoys", value: ov?.trips ?? 0, icon: "route" },
            { label: "Active vehicles", value: ov?.members ?? 0, icon: "directions_car" },
            {
              label: "Ended-trip stale GPS",
              value: ov?.ended_trips_stale_gps ?? 0,
              icon: "verified_user",
            },
          ].map((kpi) => (
            <Card key={kpi.label} className="p-4">
              <div className="flex items-center justify-between text-[12px] text-on-surface-muted">
                <span>{kpi.label}</span>
                <Icon name={kpi.icon} className="text-[17px] text-primary" />
              </div>
              <div className="text-[30px] sm:text-[32px] leading-10 font-medium tabular-nums mt-1">
                {kpi.value}
              </div>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Automated Notifications + Privacy Hygiene */}
          <div className="lg:col-span-6 space-y-6">
            {/* Automated Notification Rules */}
            <Card className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[16px] font-medium flex items-center gap-1.5">
                    <Icon name="notifications_active" className="text-[19px] text-primary" />
                    <span>Automated Notification Rules</span>
                  </h2>
                  <p className="text-[12px] text-on-surface-muted">
                    Privacy-safe automated broadcasts based on aggregate state (never user GPS).
                  </p>
                </div>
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
                          <span className="text-[14px] font-medium text-on-surface">{r.name}</span>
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
                        <p className="text-[12px] text-on-surface-muted mt-0.5">{r.description}</p>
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
                    Recent Automation Log (Anonymized)
                  </div>
                  <ul className="max-h-36 overflow-y-auto divide-y divide-outline/60 text-[12px]">
                    {auditLog.slice(0, 8).map((entry) => (
                      <li key={entry.id} className="py-1.5 flex items-center justify-between gap-2">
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

          {/* Right Column: Broadcast Composer + Anonymized Convoys */}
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

            {/* Anonymized Convoy Health Table (Zero PII) */}
            <Card className="space-y-3 overflow-x-auto">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-medium">Anonymized Convoy Health</h2>
                <span className="text-[11px] text-formation font-medium">
                  Names &amp; routes hidden
                </span>
              </div>
              {ov && ov.list.length > 0 ? (
                <table className="w-full text-left text-[13px]">
                  <thead>
                    <tr className="border-b border-outline text-on-surface-muted">
                      <th className="py-2 font-medium">Convoy Ref</th>
                      <th className="py-2 font-medium">Status</th>
                      <th className="py-2 font-medium">Privacy</th>
                      <th className="py-2 font-medium text-right">Vehicles</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline">
                    {ov.list.map((t) => (
                      <tr key={t.ref}>
                        <td className="py-2.5 font-mono text-[12px] font-medium">{t.ref}</td>
                        <td className="py-2.5">
                          <Badge
                            status={
                              t.status === "live"
                                ? "Live"
                                : t.status === "ended"
                                  ? "Arrived"
                                  : "Waiting"
                            }
                          />
                        </td>
                        <td className="py-2.5 text-[12px] text-formation">Protected</td>
                        <td className="py-2.5 text-right tabular-nums">{t.members}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-[13px] text-on-surface-muted py-4">No convoys recorded yet.</p>
              )}
            </Card>
          </div>
        </div>
      </div>

      <Toast message={toast} onClose={() => setToast(null)} />
    </Layout>
  );
}

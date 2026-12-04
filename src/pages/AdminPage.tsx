import { useCallback, useEffect, useState } from "react";
import { Layout } from "@/components/Layout";
import { Badge, Button, Card, Icon, Input, Segmented } from "@/components/UI";
import { apiFetch } from "@/lib/api";
import { isAdmin, signInAdmin, signOut, useSession } from "@/lib/auth";

type Overview = {
  trips: number;
  live_trips: number;
  members: number;
  messages: number;
  list: {
    id: string;
    name: string;
    origin: string;
    destination: string;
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
};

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
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tone, setTone] = useState<"info" | "caution" | "alert">("info");

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ overview: Overview; announcements: Notice[] }>(
        "/api/admin/overview",
      );
      setOv(data.overview);
      setNotices(data.announcements);
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await apiFetch("/api/admin/announcements", {
      method: "POST",
      body: JSON.stringify({ title: title.trim(), body: body.trim(), tone }),
    });
    setTitle("");
    setBody("");
    await load();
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

  return (
    <Layout
      title="Admin Console"
      back="/"
      maxWidth="max-w-[1120px]"
      headerRight={
        <div className="flex items-center gap-2">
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
        {/* 4 KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: "Trips", value: ov?.trips ?? 0 },
            { label: "Live trips", value: ov?.live_trips ?? 0 },
            { label: "Members", value: ov?.members ?? 0 },
            { label: "Messages", value: ov?.messages ?? 0 },
          ].map((kpi) => (
            <Card key={kpi.label} className="p-4">
              <div className="text-[12px] text-on-surface-muted">{kpi.label}</div>
              <div className="text-[32px] leading-10 font-medium tabular-nums mt-1">
                {kpi.value}
              </div>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Announcement Composer */}
          <Card className="lg:col-span-5 space-y-4">
            <h2 className="text-[16px] font-medium">Publish announcement</h2>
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
                placeholder="Announcement details…"
                className="w-full rounded-[8px] border border-outline bg-surface-dim p-3 text-[14px] text-on-surface outline-none focus:border-primary"
              />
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
              <Button type="submit" className="w-full">
                <Icon name="campaign" />
                Publish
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
                      <div className="font-medium truncate">{n.title}</div>
                      <div className="text-[11px] text-on-surface-muted">
                        {n.tone} · {n.active ? "Active" : "Paused"}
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

          {/* Recent Trips Table */}
          <Card className="lg:col-span-7 space-y-3 overflow-x-auto">
            <h2 className="text-[16px] font-medium">Recent trips</h2>
            {ov && ov.list.length > 0 ? (
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-outline text-on-surface-muted">
                    <th className="py-2 font-medium">Name</th>
                    <th className="py-2 font-medium">Route</th>
                    <th className="py-2 font-medium">Status</th>
                    <th className="py-2 font-medium text-right">Members</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline">
                  {ov.list.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 font-medium">{t.name}</td>
                      <td className="py-2.5 text-on-surface-muted">
                        {t.origin} → {t.destination}
                      </td>
                      <td className="py-2.5">
                        <Badge status={t.status === "live" ? "Live" : "Waiting"} />
                      </td>
                      <td className="py-2.5 text-right tabular-nums">{t.members}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="text-[13px] text-on-surface-muted py-4">No trips recorded yet.</p>
            )}
          </Card>
        </div>
      </div>
    </Layout>
  );
}

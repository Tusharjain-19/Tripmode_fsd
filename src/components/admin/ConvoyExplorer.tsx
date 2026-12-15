import { useState } from "react";
import { Badge, Button, Card, Icon } from "@/components/UI";
import type { AdminConvoyRow } from "./types";

export function ConvoyExplorer({
  convoys,
  statusFilter,
  query,
  onStatusChange,
  onQueryChange,
  onForceEnd,
  onRevokeInvite,
}: {
  convoys: AdminConvoyRow[];
  statusFilter: string;
  query: string;
  onStatusChange: (status: string) => void;
  onQueryChange: (q: string) => void;
  onForceEnd: (ref: string) => Promise<void>;
  onRevokeInvite: (ref: string) => Promise<void>;
}) {
  const [busyRef, setBusyRef] = useState<string | null>(null);

  const runAction = async (ref: string, fn: (r: string) => Promise<void>) => {
    setBusyRef(ref);
    try {
      await fn(ref);
    } finally {
      setBusyRef(null);
    }
  };

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[16px] font-medium">Anonymized Convoy Explorer</h3>
          <p className="text-[12px] text-on-surface-muted">
            Monitor health and intervene on stuck or expired convoys without accessing driver PII.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Icon
              name="search"
              className="text-[16px] text-on-surface-muted absolute left-2.5 top-1/2 -translate-y-1/2"
            />
            <input
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder="Search CNV-..."
              className="h-9 pl-8 pr-3 rounded-full border border-outline bg-surface-dim text-[12px] outline-none focus:border-primary w-36"
            />
          </div>
          <div className="inline-flex rounded-full border border-outline bg-surface-dim p-0.5 text-[11px]">
            {[
              { id: "all", label: "All" },
              { id: "live", label: "Live" },
              { id: "lobby", label: "Lobby" },
              { id: "ended", label: "Ended" },
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onStatusChange(s.id)}
                className={`px-2.5 py-1 rounded-full font-medium cursor-pointer transition-colors ${
                  statusFilter === s.id
                    ? "bg-primary text-on-primary"
                    : "text-on-surface-muted hover:text-on-surface"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {convoys.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-outline text-on-surface-muted text-[12px]">
                <th className="py-2 font-medium">Convoy Ref</th>
                <th className="py-2 font-medium">Status</th>
                <th className="py-2 font-medium">Fleet</th>
                <th className="py-2 font-medium">Created</th>
                <th className="py-2 font-medium text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline">
              {convoys.map((t) => {
                const actionKey = t.lookup || t.ref;
                return (
                  <tr key={actionKey}>
                    <td className="py-2.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[12px] font-semibold">{t.ref}</span>
                        {t.active_now && (
                          <span
                            title="GPS heartbeat in last 2m"
                            className="h-2 w-2 rounded-full bg-formation"
                          />
                        )}
                        {t.has_sos && (
                          <span className="rounded-full bg-separated/15 text-separated px-1.5 py-0.5 text-[10px] font-semibold">
                            SOS
                          </span>
                        )}
                        {t.invite_revoked && (
                          <span className="rounded-full bg-surface-variant text-on-surface-muted px-1.5 py-0.5 text-[10px]">
                            Invite locked
                          </span>
                        )}
                      </div>
                    </td>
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
                    <td className="py-2.5 text-[12px] tabular-nums text-on-surface-muted">
                      {t.members} ({t.cars ?? 0}C · {t.bikes ?? 0}B)
                    </td>
                    <td className="py-2.5 text-[12px] tabular-nums text-on-surface-muted">
                      {new Date(t.created_at).toLocaleDateString([], {
                        month: "short",
                        day: "numeric",
                      })}{" "}
                      {new Date(t.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="py-2.5 text-right">
                      {t.status !== "ended" ? (
                        <div className="inline-flex items-center gap-1.5">
                          {!t.invite_revoked && (
                            <Button
                              variant="text"
                              disabled={busyRef === actionKey}
                              onClick={() => void runAction(actionKey, onRevokeInvite)}
                              className="h-7 px-2 text-[11px]"
                            >
                              Lock Invite
                            </Button>
                          )}
                          <Button
                            variant="text"
                            loading={busyRef === actionKey}
                            onClick={() => void runAction(actionKey, onForceEnd)}
                            className="h-7 px-2 text-[11px] text-separated"
                          >
                            Force End
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-formation">Purged</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-[13px] text-on-surface-muted py-4">No convoys match this filter.</p>
      )}
    </Card>
  );
}

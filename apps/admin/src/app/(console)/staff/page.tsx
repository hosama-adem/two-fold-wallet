"use client";

import { useQuery } from "@tanstack/react-query";
import { ShieldAlert, ShieldCheck } from "lucide-react";

import { useStaff } from "@/components/shell/use-staff";
import { listStaff } from "@/lib/api";
import { ROLE_LABEL } from "@/lib/roles";

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function StaffPage() {
  const { data: me } = useStaff();
  const allowed = me?.permissions.includes("staff.manage") ?? false;
  const { data, isPending, error } = useQuery({
    queryKey: ["staff", "list"],
    queryFn: listStaff,
    enabled: allowed,
  });

  if (!me) return null;

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="font-mono text-caption uppercase tracking-[0.2em] text-ink-muted">Staff</p>
        <h1 className="font-display text-display text-ink">Who can open the console</h1>
        <p className="max-w-2xl text-body text-ink-muted">
          Every staff account, its role, and whether its authenticator is set up.
        </p>
      </header>

      {!allowed ? (
        <p role="alert" className="rounded-lg border border-line bg-surface p-6 text-body text-ink">
          Your role cannot manage staff. Ask an admin.
        </p>
      ) : error ? (
        <p role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-6 text-body text-danger">
          The staff list did not load. Refresh to try again.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-[40rem] text-left text-caption">
            <caption className="sr-only">Staff accounts</caption>
            <thead className="border-b border-line text-ink-muted">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Name</th>
                <th scope="col" className="px-5 py-3 font-semibold">Role</th>
                <th scope="col" className="px-5 py-3 font-semibold">Authenticator</th>
                <th scope="col" className="px-5 py-3 font-semibold">Status</th>
                <th scope="col" className="px-5 py-3 font-semibold">Added</th>
              </tr>
            </thead>
            <tbody>
              {isPending ? (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-ink-muted">
                    Loading staff…
                  </td>
                </tr>
              ) : (
                data?.map((s) => (
                  <tr key={s.id} className="border-b border-line/70 last:border-b-0">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-ink">{s.display_name}</p>
                      <p className="text-ink-muted">{s.email}</p>
                    </td>
                    <td className="px-5 py-3">
                      <span className="rounded-sm bg-highland/10 px-2 py-1 font-semibold text-highland">
                        {ROLE_LABEL[s.role]}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      {s.totp_enrolled ? (
                        <span className="inline-flex items-center gap-1.5 text-success">
                          <ShieldCheck aria-hidden className="h-4 w-4" /> Set up
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-warning">
                          <ShieldAlert aria-hidden className="h-4 w-4" /> Not yet
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-ink">{s.status === "active" ? "Active" : "Disabled"}</td>
                    <td className="px-5 py-3 text-ink-muted">{DATE.format(new Date(s.created_at))}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

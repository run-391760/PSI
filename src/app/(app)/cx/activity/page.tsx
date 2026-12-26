import { Download, ShieldAlert } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { BrandSwitcher } from "@/components/cx/brand-switcher";
import { NoBrand } from "@/components/cx/inbox/ui";
import { Page, PageHeader } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Callout, EmptyState } from "@/components/ui/feedback";
import { ACTIVITY_CATEGORIES, activityUsers, listActivity } from "@/lib/cx/admin/activity";
import { activityPage, activityRange } from "@/lib/cx/admin/activity-access";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Tool activity" };
type SP = Record<string, string | string[] | undefined>;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const TONE: Record<string, "info" | "good" | "warning" | "neutral" | "critical"> = { ticket: "info", access: "neutral", profile: "warning", listening: "good", team: "critical", status: "neutral", publishing: "info", settings: "neutral" };
const PAGE = 200;

/** Tool activity: who did what and when — the whole brand for the Super Admin and Admins, their own team for a group lead. */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const { brand, switcher, allowed, whole, people, oversight } = await activityPage(sp);
  const crumbs = [{ label: "CX" }, { label: "Tool activity" }];
  if (!brand) return <NoBrand title="Tool activity" breadcrumbs={crumbs} redirect="/cx/activity" />;
  if (!allowed)
    return (
      <Page>
        <PageHeader title="Tool activity" breadcrumbs={crumbs} />
        <Card><EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="Tool activity is for administrators" description="Only the Super Admin, an Admin, or the lead of a user group — who sees that group's own activity — can see what people did in the tool." /></Card>
      </Page>
    );
  const r = activityRange(sp);
  const category = ACTIVITY_CATEGORIES.some((c) => c.id === str(sp.category)) ? str(sp.category) : "";
  const offset = Math.max(0, Number(sp.offset) || 0);
  const users = await activityUsers(brand.id, people);
  const names = whole ? null : users.map((u) => u.name);
  const led = oversight.groups.map((g) => g.name).join(", ");
  const userId = users.some((u) => u.id === str(sp.user)) ? str(sp.user) : "";
  const q = str(sp.q).slice(0, 100);
  const { rows, more } = await listActivity(brand.id, { from: r.from, to: r.to, category: category || null, user: userId || null, userName: users.find((u) => u.id === userId)?.name ?? null, q: q || null, limit: PAGE, offset, people, peopleNames: names });
  const params = (patch: Record<string, string | number | null>) => {
    const p = new URLSearchParams({ brand: brand.id, ...(r.days ? { days: String(r.days) } : { from: r.from, to: r.to }), ...(category ? { category } : {}), ...(userId ? { user: userId } : {}), ...(q ? { q } : {}) });
    for (const [k, v] of Object.entries(patch)) { if (v == null || v === "") p.delete(k); else p.set(k, String(v)); }
    if (!("offset" in patch)) p.delete("offset");
    return p;
  };
  const csv = `/api/cx/activity/export?${params({ offset: null })}`;
  return (
    <Page wide>
      <PageHeader title="Tool activity" subject={brand.name} breadcrumbs={crumbs} className="mb-4"
        description={whole
          ? "Everything everyone did in the tool, with the time it happened (IST): sign-ins, tickets, replies and closes, statuses, profiles and access tokens, topics, users, settings and posts."
          : `What ${led || "your team"} did in the tool, with the time it happened (IST): sign-ins, tickets, replies and closes, statuses and posts. You lead ${oversight.groups.length === 1 ? "this group" : "these groups"}, so the rest of the brand is not shown.`}
        actions={<BrandSwitcher brands={switcher} current={brand.id} />} />

      {!whole && (
        <Callout tone="info" className="mb-3">
          <span className="font-medium">{led}</span> — {users.length} {users.length === 1 ? "person" : "people"}, including you. An Admin can widen or change this in Settings → Users → User groups.
        </Callout>
      )}

      <form className="mb-3 flex flex-wrap items-center gap-2" action="/cx/activity">
        <input type="hidden" name="brand" value={brand.id} />
        {category && <input type="hidden" name="category" value={category} />}
        <nav className="flex items-center gap-1" aria-label="Period">
          {[1, 7, 30, 90].map((n) => (
            <Link key={n} href={`/cx/activity?${params({ days: n, from: null, to: null })}`} className={cn("rounded-md border px-2.5 py-1 text-[12.5px]", r.days === n ? "border-link bg-brand-soft font-medium text-link" : "border-border text-text-2 hover:bg-surface-3")}>{n === 1 ? "Today" : `${n}D`}</Link>
          ))}
        </nav>
        <input type="date" name="from" defaultValue={r.from} aria-label="From" className="h-8 rounded-md border border-border-strong bg-surface px-1.5 text-[12.5px]" />
        <input type="date" name="to" defaultValue={r.to} aria-label="To" className="h-8 rounded-md border border-border-strong bg-surface px-1.5 text-[12.5px]" />
        <select name="user" defaultValue={userId} aria-label="User" className="h-8 rounded-md border border-border-strong bg-surface px-2 text-[12.5px]">
          <option value="">{whole ? "Everyone" : "Everyone in my groups"}</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <input name="q" defaultValue={q} placeholder="Search actions, tickets, names…" className="h-8 w-60 rounded-md border border-border-strong bg-surface px-2 text-[12.5px]" />
        <button className="h-8 rounded-md border border-border-strong px-3 text-[12.5px] hover:bg-surface-3">Apply</button>
        <a href={csv} className="ml-auto inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text hover:bg-surface-3"><Download className="h-3.5 w-3.5" /> CSV</a>
      </form>
      <div className="mb-4 flex flex-wrap gap-1.5">
        <Link href={`/cx/activity?${params({ category: null })}`} className={cn("rounded-full border px-3 py-1 text-[12.5px]", !category ? "border-link bg-brand-soft font-medium text-link" : "border-border text-text-2 hover:bg-surface-3")}>All</Link>
        {ACTIVITY_CATEGORIES.map((c) => (
          <Link key={c.id} href={`/cx/activity?${params({ category: c.id })}`} className={cn("rounded-full border px-3 py-1 text-[12.5px]", category === c.id ? "border-link bg-brand-soft font-medium text-link" : "border-border text-text-2 hover:bg-surface-3")}>{c.label}</Link>
        ))}
      </div>

      {!rows.length ? (
        <Card><EmptyState icon={<ShieldAlert className="h-5 w-5" />} title="No activity in this view" description="Pick a longer period or clear the filters." /></Card>
      ) : (
        <section className="overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
          <table className="w-full min-w-[900px] text-left text-[13px]">
            <thead className="bg-surface-2 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">
              <tr><th className="px-4 py-2.5">When (IST)</th><th className="px-3 py-2.5">Who</th><th className="px-3 py-2.5">Area</th><th className="px-3 py-2.5">What</th><th className="px-3 py-2.5">On</th><th className="px-3 py-2.5">Details</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((a) => (
                <tr key={a.id} className="align-top">
                  <td className="px-4 py-2.5 whitespace-nowrap text-text-2 tabular-nums">{when(a.at)}</td>
                  <td className="px-3 py-2.5 font-medium whitespace-nowrap text-text">{a.who}</td>
                  <td className="px-3 py-2.5"><Badge tone={TONE[a.category] ?? "neutral"}>{ACTIVITY_CATEGORIES.find((c) => c.id === a.category)?.label ?? a.category}</Badge></td>
                  <td className="px-3 py-2.5 text-text">{a.label}</td>
                  <td className="px-3 py-2.5 text-text-2">{a.ticketId ? <Link href={`/cx/ticket/${a.ticketId}?brand=${brand.id}`} className="text-link hover:underline">{a.target}</Link> : a.target}</td>
                  <td className="max-w-[420px] px-3 py-2.5 break-words text-text-3">{a.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between border-t border-border px-4 py-2.5 text-[12.5px] text-text-3">
            <span>Showing {offset + 1}–{offset + rows.length}</span>
            <span className="flex gap-3">
              {offset > 0 && <Link href={`/cx/activity?${params({ offset: Math.max(0, offset - PAGE) })}`} className="text-link hover:underline">← Newer</Link>}
              {more && <Link href={`/cx/activity?${params({ offset: offset + PAGE })}`} className="text-link hover:underline">Older →</Link>}
            </span>
          </div>
        </section>
      )}
    </Page>
  );
}

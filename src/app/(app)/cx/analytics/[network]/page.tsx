import { ArrowRight, GitCompare } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NetworkIcon } from "@/components/cx/network-icon";
import { NoBrand } from "@/components/cx/listening/no-brand";
import { CollectButtons } from "@/components/cx/social-analytics/client";
import { Page } from "@/components/shell/page";
import { Badge } from "@/components/ui/badge";
import { Callout } from "@/components/ui/feedback";
import { requirePageUser } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { query } from "@/lib/db";
import { listAccounts } from "@/lib/cx/social-analytics/data";
import { ensureSocialAnalytics } from "@/lib/cx/social-analytics/jobs";

export const metadata: Metadata = { title: "Social analytics" };
type SP = Record<string, string | string[] | undefined>;
const NETS: Record<string, { name: string; built: boolean; soon?: string }> = {
  instagram: { name: "Instagram analytics", built: true },
  linkedin: { name: "LinkedIn analytics", built: true },
  facebook: { name: "Facebook insights", built: false, soon: "The Facebook Page dashboard (reach, engagement, posts) is being built next." },
  youtube: { name: "YouTube analytics", built: false, soon: "The YouTube channel dashboard (views, watch time, subscribers) is being built next." },
};
const fmt = (v: number | null | undefined) => (v == null ? "–" : v.toLocaleString("en-IN"));

/** One network's profiles: every connected account with its followers and collection state, into its dashboard. */
export default async function NetworkPage({ params, searchParams }: { params: Promise<{ network: string }>; searchParams: Promise<SP> }) {
  const user = await requirePageUser();
  const [{ network }, sp] = await Promise.all([params, searchParams]);
  const net = NETS[network];
  if (!net) notFound();
  const { brand } = await cxContext(user.id, sp);
  if (!brand) return <NoBrand title={net.name} />;
  if (brand.role !== "viewer" && net.built) await ensureSocialAnalytics(brand.id, user.id).catch(() => {});
  const head = (
    <div className="mb-5 flex flex-wrap items-center gap-3">
      <h1 className="mr-auto flex items-center gap-2 text-[22px] font-bold text-text"><NetworkIcon kind={network} className="h-6 w-6" /> {net.name}</h1>
      {net.built && <Link href={`/cx/analytics/${network}/compare?brand=${brand.id}`} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text hover:bg-surface-3"><GitCompare className="h-3.5 w-3.5" /> Compare</Link>}
      {net.built && <CollectButtons brand={brand.id} />}
    </div>
  );

  if (!net.built) {
    const chans = await query<{ id: string; name: string; config: Record<string, unknown> }>("SELECT id, name, config FROM cx_channels WHERE project_id=$1 AND kind=$2 AND status<>'paused' ORDER BY name", [brand.id, network]);
    return (
      <Page wide>
        {head}
        <Callout tone="info" className="mb-4">{net.soon}</Callout>
        {!chans.length ? <Callout tone="info">No {network === "youtube" ? "YouTube channel" : "Facebook Page"} connected. Add it in Settings → Omni-Channel Setup.</Callout> : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {chans.map((c) => (
              <li key={c.id} className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-card">
                {typeof c.config?.avatar === "string" && c.config.avatar ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.config.avatar} alt="" referrerPolicy="no-referrer" className="h-10 w-10 rounded-full border border-border object-cover" />
                ) : <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-3 text-[12px] font-semibold">{(c.name || "?").slice(0, 2).toUpperCase()}</span>}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-text">{c.name}</span>
                  <span className="block truncate text-[12px] text-text-3">{String(c.config?.label ?? c.config?.username ?? "")}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Page>
    );
  }

  const accounts = await listAccounts(brand.id, network);
  const latest = new Map((await query<{ account_id: string; followers: number | null; posts: number }>(
    `SELECT a.account_id,
            (SELECT d.followers FROM cx_sa_daily d WHERE d.project_id=a.project_id AND d.network=a.network AND d.account_id=a.account_id AND d.followers IS NOT NULL ORDER BY d.day DESC LIMIT 1) followers,
            (SELECT count(*)::int FROM cx_sa_posts p WHERE p.project_id=a.project_id AND p.network=a.network AND p.account_id=a.account_id) posts
       FROM cx_sa_accounts a WHERE a.project_id=$1 AND a.network=$2`, [brand.id, network])).map((r) => [r.account_id, r]));
  return (
    <Page wide>
      {head}
      {!accounts.length ? <Callout tone="info">No {network === "linkedin" ? "LinkedIn page" : "Instagram account"} connected. Add it in Settings → Omni-Channel Setup; collection starts automatically.</Callout> : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {accounts.map((a) => {
            const l = latest.get(a.account_id);
            return (
              <li key={a.account_id}>
                <Link href={`/cx/analytics/${network}/${encodeURIComponent(a.account_id)}?brand=${brand.id}`} className="flex h-full items-center gap-3 rounded-lg border border-border bg-surface p-4 shadow-card hover:border-link">
                  {a.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.avatar} alt="" referrerPolicy="no-referrer" className="h-11 w-11 rounded-full border border-border object-cover" />
                  ) : <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-3 text-[12px] font-semibold">{(a.name || a.username || "?").slice(0, 2).toUpperCase()}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[14px] font-semibold text-text">{a.name || a.username}</span>
                      {!a.own && <Badge>Competitor</Badge>}
                    </span>
                    <span className="block truncate text-[12px] text-text-3">{a.username ? `@${a.username}` : ""}</span>
                    <span className="mt-1 block text-[12px] text-text-2">
                      {fmt(l?.followers)} followers · {fmt(l?.posts)} posts ·{" "}
                      {a.last_error ? <span className="text-critical-ink">needs attention</span> : a.last_collected_at ? `updated ${new Date(a.last_collected_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}` : "collecting…"}
                    </span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-text-3" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Page>
  );
}

import { Download, Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BarChart } from "@/components/charts/bar-chart";
import { TrendChart } from "@/components/charts/trend-chart";
import { NetworkIcon } from "@/components/cx/network-icon";
import { NoBrand } from "@/components/cx/listening/no-brand";
import { CollectButtons } from "@/components/cx/social-analytics/client";
import { Page } from "@/components/shell/page";
import { Callout } from "@/components/ui/feedback";
import { requirePageUser } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { comparison, listAccounts, readRange } from "@/lib/cx/social-analytics/data";
import { ensureSocialAnalytics } from "@/lib/cx/social-analytics/jobs";
import { isNetwork, type Network } from "@/lib/cx/social-analytics/model";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Comparison" };
type SP = Record<string, string | string[] | undefined>;
const fmt = (v: number | null | undefined) => (v == null ? "–" : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(2)}M` : v >= 100_000 ? `${(v / 1000).toFixed(1)}K` : v.toLocaleString("en-IN"));
const dmy = (d: string) => d.split("-").reverse().join("/");
const NAME: Record<string, string> = { instagram: "Instagram", linkedin: "LinkedIn", facebook: "Facebook", youtube: "YouTube" };

function Delta({ v }: { v: number | null }) {
  if (v == null) return null;
  return <span className={cn("block text-[11.5px] font-semibold whitespace-nowrap", v >= 0 ? "text-good-ink" : "text-critical-ink")}>{v >= 0 ? "▲" : "▼"} {Math.abs(v)}%</span>;
}

/** Instagram / LinkedIn Comparison: own accounts and competitors side by side for a period, vs the previous period. */
export default async function ComparePage({ params, searchParams }: { params: Promise<{ network: string }>; searchParams: Promise<SP> }) {
  const user = await requirePageUser();
  const [{ network: net }, sp] = await Promise.all([params, searchParams]);
  if (!isNetwork(net)) notFound();
  const network = net as Network;
  const { brand } = await cxContext(user.id, sp);
  if (!brand) return <NoBrand title="Comparison" />;
  if (brand.role !== "viewer") await ensureSocialAnalytics(brand.id, user.id).catch(() => {});
  const r = readRange(sp);
  const all = await listAccounts(brand.id, network);
  const picked = typeof sp.accounts === "string" && sp.accounts ? sp.accounts.split(",") : undefined;
  const c = await comparison(brand.id, r, picked, network);
  const names = Object.fromEntries(all.map((a) => [a.account_id, a.name || a.username]));
  const csv = `/api/cx/analytics/export?${new URLSearchParams({ brand: brand.id, network, from: r.from, to: r.to, kind: "compare", ...(picked ? { accounts: picked.join(",") } : {}) })}`;
  const link = (a: string) => `/cx/analytics/${network}/${encodeURIComponent(a)}?brand=${brand.id}${r.days ? `&days=${r.days}` : `&from=${r.from}&to=${r.to}`}`;
  return (
    <Page wide>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto flex items-center gap-2 text-[22px] font-bold text-text"><NetworkIcon kind={network} className="h-6 w-6" /> {NAME[network]} Comparison</h1>
        <nav className="flex items-center gap-1" aria-label="Period">
          {[7, 14, 30, 90].map((n) => (
            <Link key={n} href={`/cx/analytics/${network}/compare?brand=${brand.id}&days=${n}`} className={cn("rounded-md border px-2.5 py-1 text-[12.5px]", r.days === n ? "border-link bg-brand-soft font-medium text-link" : "border-border text-text-2 hover:bg-surface-3")}>{n}D</Link>
          ))}
          <span className="px-1 text-[12.5px] text-text-3">{dmy(r.from)} – {dmy(r.to)}</span>
        </nav>
        {network === "instagram" && <Link href={`/cx/settings/social-profiles?brand=${brand.id}`} className="inline-flex h-8 items-center gap-1 rounded-md bg-brand px-3 text-[12.5px] font-medium text-white"><Plus className="h-3.5 w-3.5" /> Add competitor</Link>}
        <a href={csv} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text hover:bg-surface-3"><Download className="h-3.5 w-3.5" /> CSV</a>
        <CollectButtons brand={brand.id} />
      </div>
      {network !== "instagram" && <Callout tone="info" className="mb-4">{network === "linkedin" ? "LinkedIn doesn't let apps read other companies' pages, so this compares the brand's own connected LinkedIn pages." : `This compares the brand's own connected ${NAME[network]} ${network === "youtube" ? "channels" : "Pages"}.`}</Callout>}
      {!c.rows.length ? (
        <Callout tone="info">No {NAME[network]} accounts collected yet. Connect them in Omni-Channel Setup{network === "instagram" ? ", and add competitors in More Social Profiles" : ""}; the first collection starts automatically.</Callout>
      ) : (
        <>
          <section className="mb-5 overflow-x-auto rounded-lg border border-border bg-surface shadow-card">
            <table className="w-full min-w-[960px] text-left text-[13px]">
              <thead className="bg-surface-2 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">
                <tr><th className="px-4 py-2.5">Profile</th><th className="px-3 py-2.5">Posts</th><th className="px-3 py-2.5">Likes</th><th className="px-3 py-2.5">Comments</th><th className="px-3 py-2.5">Engagement</th><th className="px-3 py-2.5">Engagement as % of followers</th><th className="px-3 py-2.5">Followers</th><th className="px-3 py-2.5">Following</th><th className="px-3 py-2.5">Followers added</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {c.rows.map((x) => (
                  <tr key={x.account_id} className="align-top">
                    <td className="px-4 py-3">
                      <Link href={link(x.account_id)} className="flex items-center gap-2 font-medium text-link hover:underline">
                        {x.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={x.avatar} alt="" referrerPolicy="no-referrer" className="h-8 w-8 rounded-full border border-border object-cover" />
                        ) : <span className="flex h-8 w-8 items-center justify-center rounded-full bg-surface-3 text-[11px] font-semibold">{(x.name || x.username).slice(0, 2).toUpperCase()}</span>}
                        <span>{x.name || x.username}{!x.own && <span className="ml-1.5 rounded bg-surface-3 px-1.5 py-0.5 text-[10.5px] font-semibold text-text-2 uppercase">Competitor</span>}</span>
                      </Link>
                    </td>
                    <td className="px-3 py-3 tabular-nums">{fmt(x.posts)}<Delta v={x.change.posts} /></td>
                    <td className="px-3 py-3 tabular-nums">{fmt(x.likes)}<Delta v={x.change.likes} /></td>
                    <td className="px-3 py-3 tabular-nums">{fmt(x.comments)}<Delta v={x.change.comments} /></td>
                    <td className="px-3 py-3 font-semibold tabular-nums">{fmt(x.engagement)}<Delta v={x.change.engagement} /></td>
                    <td className="px-3 py-3 tabular-nums">{x.er == null ? "–" : x.er}<Delta v={x.change.er} /></td>
                    <td className="px-3 py-3 tabular-nums">{fmt(x.followers)}<Delta v={x.change.followers} /></td>
                    <td className="px-3 py-3 tabular-nums">{fmt(x.following)}</td>
                    <td className="px-3 py-3 tabular-nums">{fmt(x.added)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            <section className="rounded-lg border border-border bg-surface p-4 shadow-card">
              <h2 className="mb-3 text-[15px] font-semibold text-text">Total followers</h2>
              <BarChart data={c.rows.map((x) => ({ name: x.name || x.username, followers: x.followers ?? 0, href: link(x.account_id) }))} xKey="name" xFormat="raw" height={280} hrefKey="href" series={[{ key: "followers", label: "Followers" }]} />
            </section>
            <section className="rounded-lg border border-border bg-surface p-4 shadow-card">
              <h2 className="mb-3 text-[15px] font-semibold text-text">Engagement</h2>
              <BarChart data={c.rows.map((x) => ({ name: x.name || x.username, likes: x.likes, comments: x.comments, href: link(x.account_id) }))} xKey="name" xFormat="raw" height={280} hrefKey="href" stacked showLegend series={[{ key: "likes", label: "Likes" }, { key: "comments", label: "Comments" }]} />
            </section>
            <section className="rounded-lg border border-border bg-surface p-4 shadow-card xl:col-span-2">
              <h2 className="mb-3 text-[15px] font-semibold text-text">Followers over time</h2>
              {c.series.length > 1 ? (
                <TrendChart data={c.series} xKey="date" xFormat="day" height={260} yFormat="number" showLegend series={Object.keys(c.series[0]).filter((k) => k !== "date").map((k) => ({ key: k, label: names[k] ?? k }))} />
              ) : <p className="py-8 text-center text-[13px] text-text-3">Follower history builds up from the first collection (one point per day).</p>}
            </section>
          </div>
        </>
      )}
    </Page>
  );
}

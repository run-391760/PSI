import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { BarChart } from "@/components/charts/bar-chart";
import { TrendChart } from "@/components/charts/trend-chart";
import { NetworkIcon } from "@/components/cx/network-icon";
import { NoBrand } from "@/components/cx/listening/no-brand";
import { CollectButtons, PostsPanel, TopPosts } from "@/components/cx/social-analytics/client";
import { Page } from "@/components/shell/page";
import { Callout } from "@/components/ui/feedback";
import { requirePageUser } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { accountDashboard, listAccounts, readRange } from "@/lib/cx/social-analytics/data";
import { ensureSocialAnalytics } from "@/lib/cx/social-analytics/jobs";
import { change, engagementOf, KIND_LABEL, type Network } from "@/lib/cx/social-analytics/model";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Social analytics" };
type SP = Record<string, string | string[] | undefined>;

const fmt = (v: number | null | undefined) => (v == null ? "–" : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(2)}M` : v >= 100_000 ? `${(v / 1000).toFixed(1)}K` : v.toLocaleString("en-IN"));
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
/** Short date for KPI tiles: 3 Dec. */
const short = (d: string | null) => (d ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}` : "–");
const dmy = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "–");
const NETWORK_NAME: Record<string, string> = { instagram: "Instagram", linkedin: "LinkedIn" };
const LI_SECTIONS: [string, string][] = [["allPageViews", "Page views"], ["overviewPageViews", "Overview page views"], ["aboutPageViews", "About page views"], ["peoplePageViews", "People page views"], ["jobsPageViews", "Jobs page views"], ["careersPageViews", "Careers page views"], ["insightsPageViews", "Insights page views"], ["lifeAtPageViews", "Life page views"], ["productsPageViews", "Products page views"]];

/** A number that opens the posts behind it (or just shows when there is nothing to list). */
function Stat({ value, label, href, delta, big }: { value: ReactNode; label: string; href?: string; delta?: number | null; big?: boolean }) {
  const body = (
    <>
      <div className={cn("font-bold whitespace-nowrap tabular-nums", big ? "text-[clamp(18px,2vw,28px)] leading-none" : "text-[22px] leading-tight text-text")}>{value}</div>
      <div className={cn("mt-1 text-[11px] font-semibold tracking-[0.12em] uppercase", big ? "text-white/85" : "text-text-3")}>{label}</div>
      {delta != null && <div className={cn("mt-0.5 text-[11px] font-semibold", big ? "text-white/85" : delta >= 0 ? "text-good-ink" : "text-critical-ink")}>{delta >= 0 ? "▲" : "▼"} {Math.abs(delta)}% vs previous</div>}
    </>
  );
  return href ? <Link href={href} scroll={false} className={cn("block rounded-md p-2 transition-colors", big ? "hover:bg-white/10" : "hover:bg-surface-2")} title={`Open the posts behind ${label.toLowerCase()}`}>{body}</Link> : <div className="p-2">{body}</div>;
}
function Card({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-surface p-4 shadow-card">
      <div className="mb-3 flex items-center gap-2"><h2 className="mr-auto text-[15px] font-semibold text-text">{title}</h2>{action}</div>
      {children}
    </section>
  );
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-1 text-[11.5px] font-semibold tracking-[0.12em] text-text-3 uppercase">{title}</h3>
      <div className="grid grid-cols-2 gap-x-2">{children}</div>
    </div>
  );
}

export default async function AccountAnalyticsPage({ params, searchParams }: { params: Promise<{ network: string; account: string }>; searchParams: Promise<SP> }) {
  const user = await requirePageUser();
  const [{ network: net, account: raw }, sp] = await Promise.all([params, searchParams]);
  if (net !== "instagram" && net !== "linkedin") notFound();
  const network = net as Network;
  const account = decodeURIComponent(raw);
  const { brand } = await cxContext(user.id, sp);
  if (!brand) return <NoBrand title="Social analytics" />;
  if (brand.role !== "viewer") await ensureSocialAnalytics(brand.id, user.id).catch(() => {});
  const r = readRange(sp);
  const accounts = await listAccounts(brand.id, network);
  if (!accounts.some((a) => a.account_id === account)) notFound();
  const d = await accountDashboard(brand.id, account, r, network);
  const { now, before } = d;
  const base = (extra: Record<string, string> = {}) => {
    const q = new URLSearchParams({ brand: brand.id, ...(r.days ? { days: String(r.days) } : { from: r.from, to: r.to }), ...extra });
    return `/cx/analytics/${network}/${encodeURIComponent(account)}?${q}`;
  };
  const panel = (p: Record<string, string>) => base({ panel: "1", ...p });
  const series = now.series.map((x) => ({ ...x, image: x.photos, carousel: x.carousels, reel: x.reels, href: panel({ pday: x.date, ptitle: "Posts" }) }));
  const ig = network === "instagram";
  const ch = (k: "posts" | "engagement" | "views" | "reach" | "impressions") => change(now.kpis[k] ?? 0, before.kpis[k] ?? 0);
  const dailyCsv = `/api/cx/analytics/export?${new URLSearchParams({ brand: brand.id, network, accounts: account, from: r.from, to: r.to, kind: "daily" })}`;
  const tiles: { value: ReactNode; label: string; href?: string; delta?: number | null }[] = ig
    ? [
        { value: fmt(now.kpis.posts), label: "Posts", href: panel({ ptitle: "Posts" }), delta: ch("posts") },
        { value: fmt(now.kpis.stories), label: "Stories", href: panel({ pstories: "1", ptitle: "Stories" }) },
        { value: fmt(now.kpis.engagementPerPost), label: "Eng. / post", href: panel({ psort: "engagement", ptitle: "Posts by engagement" }) },
        { value: fmt(now.kpis.engagement), label: "Engagement", href: panel({ psort: "engagement", ptitle: "Posts by engagement" }), delta: ch("engagement") },
        { value: fmt(now.kpis.views), label: "Views", href: panel({ psort: "views", ptitle: "Posts by views" }), delta: ch("views") },
        { value: fmt(now.kpis.reach), label: "Reach", href: panel({ psort: "reach", ptitle: "Posts by reach" }), delta: ch("reach") },
        { value: now.kpis.engagementRate == null ? "–" : `${now.kpis.engagementRate}%`, label: "Engagement rate" },
        { value: fmt(now.kpis.followers), label: "Total followers" },
        { value: fmt(now.kpis.followersAdded), label: "Followers added" },
      ]
    : [
        { value: fmt(now.kpis.posts), label: "Posts", href: panel({ ptitle: "Posts" }), delta: ch("posts") },
        { value: fmt(now.kpis.engagement), label: "Engagement", href: panel({ psort: "engagement", ptitle: "Posts by engagement" }), delta: ch("engagement") },
        { value: fmt(now.kpis.engagementPerPost), label: "Eng. / post", href: panel({ psort: "engagement", ptitle: "Posts by engagement" }) },
        { value: fmt(now.kpis.impressions), label: "Impressions", href: panel({ psort: "impressions", ptitle: "Posts by impressions" }), delta: ch("impressions") },
        { value: short(now.kpis.mostEngagedOn), label: "Most engaged on", href: now.kpis.mostEngagedOn ? panel({ pday: now.kpis.mostEngagedOn, ptitle: "Posts" }) : undefined },
        { value: now.kpis.engagementRate == null ? "–" : `${now.kpis.engagementRate}%`, label: "Engagement rate" },
        { value: short(now.kpis.mostFollowedOn), label: "Most followed on" },
        { value: fmt(now.kpis.followers), label: "Total followers" },
        { value: fmt(now.kpis.followersAdded), label: "Followers added" },
      ];
  const top = now.topPost;
  return (
    <Page wide>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="relative">
          {d.account.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={d.account.avatar} alt="" referrerPolicy="no-referrer" className="h-12 w-12 rounded-full border border-border object-cover" />
          ) : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-3 text-[15px] font-semibold text-text-2">{(d.account.name || d.account.username || "?").slice(0, 2).toUpperCase()}</span>}
          <span className="absolute -right-1 -bottom-1 flex h-5 w-5 items-center justify-center rounded-full border border-border bg-surface"><NetworkIcon kind={network} className="h-3.5 w-3.5" /></span>
        </span>
        <div className="mr-auto min-w-0">
          <h1 className="truncate text-[22px] font-bold text-text">{d.account.name || d.account.username}</h1>
          <p className="text-[12.5px] text-text-3">{NETWORK_NAME[network]} analytics · {dmy(r.from)} – {dmy(r.to)}{d.account.last_collected_at ? ` · updated ${new Date(d.account.last_collected_at).toLocaleString("en-IN")}` : ""}</p>
        </div>
        <nav className="flex items-center gap-1" aria-label="Period">
          {[7, 14, 30, 90].map((n) => (
            <Link key={n} href={`/cx/analytics/${network}/${encodeURIComponent(account)}?brand=${brand.id}&days=${n}`} className={cn("rounded-md border px-2.5 py-1 text-[12.5px]", r.days === n ? "border-link bg-brand-soft font-medium text-link" : "border-border text-text-2 hover:bg-surface-3")}>{n}D</Link>
          ))}
          <form className="flex items-center gap-1" action={`/cx/analytics/${network}/${encodeURIComponent(account)}`}>
            <input type="hidden" name="brand" value={brand.id} />
            <input type="date" name="from" defaultValue={r.from} aria-label="From" className="h-8 rounded-md border border-border-strong bg-surface px-1.5 text-[12.5px]" />
            <input type="date" name="to" defaultValue={r.to} aria-label="To" className="h-8 rounded-md border border-border-strong bg-surface px-1.5 text-[12.5px]" />
            <button className="h-8 rounded-md border border-border-strong px-2 text-[12.5px] hover:bg-surface-3">Apply</button>
          </form>
        </nav>
        <a href={dailyCsv} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text hover:bg-surface-3"><Download className="h-3.5 w-3.5" /> Daily CSV</a>
        <CollectButtons brand={brand.id} />
      </div>
      {d.account.last_error && <Callout tone="warning" className="mb-4">Some {NETWORK_NAME[network]} data could not be read: {d.account.last_error}</Callout>}

      <div className={cn("mb-5 grid grid-cols-3 gap-1 rounded-xl p-3 text-white sm:grid-cols-5 xl:grid-cols-9", ig ? "bg-[linear-gradient(90deg,#4f46e5,#9333ea_45%,#db2777_75%,#ef4444)]" : "bg-[#36589c]")}>
        {tiles.map((t) => <div key={t.label} className="text-center"><Stat big {...t} /></div>)}
      </div>

      <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-[3fr_1fr]">
        <Card title={ig ? "Instagram summary" : "Summary"}>
          <div className={cn("grid grid-cols-1 gap-6", ig ? "md:grid-cols-3" : "md:grid-cols-2")}>
            {ig ? (
              <Group title="Profile overview">
                <Stat value={fmt(now.profile.reach)} label="Reach" />
                <Stat value={fmt(now.profile.views)} label="Views" />
                <Stat value={fmt(now.profile.followers)} label="Total followers" />
                <Stat value={fmt(now.profile.followersAdded)} label="Followers added" />
                <Stat value={fmt(now.profile.accountsEngaged)} label="Accounts engaged" />
                <Stat value={fmt(now.profile.contentInteractions)} label="Content interactions" />
                <Stat value={fmt(now.profile.profileViews)} label="Profile views" />
              </Group>
            ) : (
              <Group title="Profile overview">
                {LI_SECTIONS.flatMap(([k, label]) => (now.pageViews[k] == null ? [] : [<Stat key={k} value={fmt(now.pageViews[k])} label={label} />, ...(now.pageViews[`${k}.unique`] != null ? [<Stat key={`${k}u`} value={fmt(now.pageViews[`${k}.unique`])} label={`Unique ${label.toLowerCase()}`} />] : [])]))}
                {!Object.keys(now.pageViews).length && <p className="col-span-2 text-[12.5px] text-text-3">Page views appear after the first collection.</p>}
              </Group>
            )}
            <Group title={ig ? "Posts engagement overview" : "Engagement overview"}>
              <Stat value={fmt(now.postsOverview.posts)} label="Total posts" href={panel({ ptitle: "Posts" })} />
              <Stat value={fmt(now.postsOverview.likes)} label="Likes" href={panel({ psort: "likes", ptitle: "Posts by likes" })} />
              <Stat value={fmt(now.postsOverview.comments)} label="Comments" href={panel({ psort: "comments", ptitle: "Posts by comments" })} />
              {ig ? <Stat value={fmt(now.postsOverview.saves)} label="Saves" /> : <Stat value={fmt(now.postsOverview.shares)} label="Shares" />}
              {ig ? <Stat value={fmt(now.postsOverview.shares)} label="Shares" /> : <Stat value={fmt(now.postsOverview.clicks)} label="Clicks" href={panel({ psort: "clicks", ptitle: "Posts by clicks" })} />}
              {ig ? <Stat value={fmt(now.postsOverview.views)} label="Views" href={panel({ psort: "views", ptitle: "Posts by views" })} /> : <Stat value={fmt(now.postsOverview.impressions)} label="Impressions" href={panel({ psort: "impressions", ptitle: "Posts by impressions" })} />}
              {ig && <Stat value={fmt(now.postsOverview.reach)} label="Reach" href={panel({ psort: "reach", ptitle: "Posts by reach" })} />}
              <Stat value={fmt(now.postsOverview.engagement)} label="Engagement" href={panel({ psort: "engagement", ptitle: "Posts by engagement" })} />
              <Stat value={now.postsOverview.engagementRate == null ? "–" : `${now.postsOverview.engagementRate}%`} label="Engagement rate" />
              {ig && <Stat value={fmt(now.postsOverview.reels)} label="Total reels" href={panel({ ptype: "reel", ptitle: "Reels" })} />}
              {ig && <Stat value={fmt(now.postsOverview.reelViews)} label="Reel views" href={panel({ ptype: "reel", psort: "views", ptitle: "Reels by views" })} />}
              {ig && <Stat value={fmt(now.postsOverview.interactions)} label="Total interactions" />}
            </Group>
            {ig && (
              <Group title="Stories overview">
                <Stat value={fmt(now.storiesOverview.stories)} label="Total stories" href={panel({ pstories: "1", ptitle: "Stories" })} />
                <Stat value={fmt(now.storiesOverview.replies)} label="Replies" />
                <Stat value={fmt(now.storiesOverview.views)} label="Views" />
                <Stat value={fmt(now.storiesOverview.reach)} label="Reach" />
                <Stat value={fmt(now.storiesOverview.tapsForward)} label="Taps forward" />
                <Stat value={fmt(now.storiesOverview.tapsBack)} label="Taps back" />
                <Stat value={fmt(now.storiesOverview.exits)} label="Exits" />
                <Stat value={fmt(now.storiesOverview.follows)} label="Follows" />
                <Stat value={fmt(now.storiesOverview.profileVisits)} label="Profile visits" />
                <Stat value={fmt(now.storiesOverview.shares)} label="Shares" />
                <Stat value={fmt(now.storiesOverview.interactions)} label="Total interactions" />
              </Group>
            )}
          </div>
        </Card>
        <Card title="Most engaging post">
          {top ? (
            <div className="space-y-2">
              {(top.thumb_url ?? top.media_url) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={top.thumb_url ?? top.media_url ?? ""} alt="" referrerPolicy="no-referrer" className="aspect-square w-full rounded-md object-cover" />
              )}
              <p className="line-clamp-4 text-[13px] text-text">{top.caption || "No caption"}</p>
              <p className="text-[12.5px] text-text-2 tabular-nums">Likes {fmt(top.likes)} · Comments {fmt(top.comments)} · {ig ? <>Saves {fmt(top.saves)}</> : <>Shares {fmt(top.shares)} · Clicks {fmt(top.clicks)}</>} · <b>Engagement {fmt(engagementOf(top))}</b></p>
              {top.permalink && <a href={top.permalink} target="_blank" rel="noreferrer noopener" className="text-[12.5px] text-link hover:underline">Open on {NETWORK_NAME[network]} →</a>}
            </div>
          ) : <p className="text-[13px] text-text-3">No posts in this period.</p>}
          {now.bestType && (
            <Link href={panel({ ptype: now.bestType.kind, ptitle: KIND_LABEL[now.bestType.kind] ?? "Posts" })} scroll={false} className="mt-4 block rounded-md border border-border p-3 text-center hover:bg-surface-2">
              <div className="text-[11px] font-semibold tracking-[0.12em] text-text-3 uppercase">Most engaging content type</div>
              <div className="text-[20px] font-bold text-text">{now.bestType.label}</div>
              <div className="text-[12px] text-text-3">{fmt(now.bestType.engagement)} engagement · {now.bestType.posts} posts</div>
            </Link>
          )}
        </Card>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card title={ig ? "Posts and engagement" : "Posts and engagement"}>
          <p className="-mt-2 mb-2 text-[12px] text-text-3">Click a day to see its posts.</p>
          <BarChart data={series} xKey="date" xFormat="day" height={260} hrefKey="href" showLegend series={[{ key: "engagement", label: "Engagement" }]} />
        </Card>
        <Card title="Content published">
          <p className="-mt-2 mb-2 text-[12px] text-text-3">Click a segment to see that day's posts of that type.</p>
          <BarChart data={series} xKey="date" xFormat="day" height={260} hrefKey="href" seriesParam="ptype" stacked showLegend
            series={ig ? [{ key: "image", label: "Photos" }, { key: "carousel", label: "Carousels" }, { key: "reel", label: "Reels" }] : [{ key: "posts", label: "Posts" }]} />
        </Card>
        <Card title={ig ? "Account reach and views" : "Impressions"}>
          <TrendChart data={now.series} xKey="date" xFormat="day" height={240} yFormat="number" showLegend
            series={ig ? [{ key: "reach", label: "Reach" }, { key: "views", label: "Views" }] : [{ key: "impressions", label: "Impressions" }]} />
        </Card>
        <Card title="Followers">
          <BarChart data={now.series} xKey="date" xFormat="day" height={240} showLegend series={[{ key: "followersGained", label: "Followers added" }]} />
        </Card>
      </div>

      <TopPosts brand={brand.id} network={network} accounts={[account]} from={r.from} to={r.to} posts={d.posts} title={`${NETWORK_NAME[network]} top posts`} />
      <PostsPanel brand={brand.id} network={network} accounts={[account]} from={r.from} to={r.to} />
    </Page>
  );
}

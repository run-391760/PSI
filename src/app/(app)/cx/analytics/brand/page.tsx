import { ArrowRight, GitCompare } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { NetworkIcon } from "@/components/cx/network-icon";
import { NoBrand } from "@/components/cx/listening/no-brand";
import { CollectButtons } from "@/components/cx/social-analytics/client";
import { Page } from "@/components/shell/page";
import { requirePageUser } from "@/lib/auth";
import { cxContext } from "@/lib/cx/context";
import { query } from "@/lib/db";
import { listAccounts } from "@/lib/cx/social-analytics/data";
import { ensureSocialAnalytics } from "@/lib/cx/social-analytics/jobs";

export const metadata: Metadata = { title: "Brand analytics" };
type SP = Record<string, string | string[] | undefined>;

/** Networks shown on the hub; built ones list their accounts, the rest say what they need. */
const NETWORKS: { id: string; name: string; built: boolean; needs?: string }[] = [
  { id: "instagram", name: "Instagram analytics", built: true },
  { id: "linkedin", name: "LinkedIn analytics", built: true },
  { id: "facebook", name: "Facebook insights", built: false, needs: "Connected. The Facebook Page dashboard (reach, engagement, posts) is being built next." },
  { id: "youtube", name: "YouTube analytics", built: false, needs: "Connected. The YouTube channel dashboard (views, watch time, subscribers) is being built next." },
  { id: "x", name: "X analytics", built: false, needs: "Needs a paid X API plan for account metrics." },
];

/** Brand Analytics: every analysed profile per network, with the way into each dashboard and comparison. */
export default async function BrandAnalyticsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const { brand } = await cxContext(user.id, sp);
  if (!brand) return <NoBrand title="Brand analytics" />;
  if (brand.role !== "viewer") await ensureSocialAnalytics(brand.id, user.id).catch(() => {});
  const [ig, li, chans] = await Promise.all([
    listAccounts(brand.id, "instagram"),
    listAccounts(brand.id, "linkedin"),
    query<{ kind: string; id: string; name: string; config: Record<string, unknown> }>("SELECT kind, id, name, config FROM cx_channels WHERE project_id=$1 AND status<>'paused' ORDER BY name", [brand.id]),
  ]);
  const byNet: Record<string, typeof ig> = { instagram: ig, linkedin: li };
  const connected = (k: string) => chans.filter((c) => c.kind === k).length;
  // Networks without a dashboard yet still list the brand's connected profiles.
  const profilesOf = (k: string) => chans.filter((c) => c.kind === k);
  return (
    <Page wide>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-[24px] font-bold text-text">Brand analytics</h1>
        <CollectButtons brand={brand.id} />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {NETWORKS.map((n) => {
          const accounts = byNet[n.id] ?? [];
          return (
            <section key={n.id} className="flex min-h-[220px] flex-col rounded-lg border border-border bg-surface shadow-card">
              <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                <NetworkIcon kind={n.id} className="h-5 w-5" />
                <h2 className="mr-auto text-[13px] font-semibold tracking-[0.1em] text-text uppercase">{n.name}</h2>
                {n.built && <Link href={`/cx/analytics/${n.id}/compare?brand=${brand.id}`} className="inline-flex items-center gap-1 text-[12px] text-link hover:underline" title="Compare profiles"><GitCompare className="h-3.5 w-3.5" /> Compare</Link>}
              </div>
              <ul className="flex-1 divide-y divide-border">
                {accounts.map((a) => (
                  <li key={a.account_id}>
                    <Link href={`/cx/analytics/${n.id}/${encodeURIComponent(a.account_id)}?brand=${brand.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-surface-2">
                      {a.avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.avatar} alt="" referrerPolicy="no-referrer" className="h-9 w-9 rounded-full border border-border object-cover" />
                      ) : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 text-[12px] font-semibold text-text-2">{(a.name || a.username || "?").slice(0, 2).toUpperCase()}</span>}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-text">{a.name || a.username}</span>
                        <span className="block truncate text-[12px] text-text-3">{a.username && a.name ? `@${a.username}` : ""}{!a.own ? " · competitor" : ""}{a.last_error ? " · needs attention" : ""}</span>
                      </span>
                      <ArrowRight className="h-4 w-4 text-text-3" />
                    </Link>
                  </li>
                ))}
              </ul>
              {!n.built && profilesOf(n.id).length > 0 && (
                <>
                  <ul className="flex-1 divide-y divide-border">
                    {profilesOf(n.id).map((c) => (
                      <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                        {typeof c.config?.avatar === "string" && c.config.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={c.config.avatar} alt="" referrerPolicy="no-referrer" className="h-9 w-9 rounded-full border border-border object-cover" />
                        ) : <span className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-3 text-[12px] font-semibold text-text-2">{(c.name || "?").slice(0, 2).toUpperCase()}</span>}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-semibold text-text">{c.name}</span>
                          <span className="block truncate text-[12px] text-text-3">{String(c.config?.label ?? c.config?.username ?? "")}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="border-t border-border px-4 py-2 text-[12px] text-text-3">{n.needs}</p>
                </>
              )}
              {!accounts.length && (n.built || !profilesOf(n.id).length) && (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 py-6 text-center text-[13px] text-text-3">
                  {n.built
                    ? connected(n.id)
                      ? <p>Collecting the first data… refresh in a minute.</p>
                      : <><p>No profiles connected.</p><Link href={`/cx/settings/channels?brand=${brand.id}`} className="rounded-md bg-brand px-3 py-1.5 text-[12.5px] font-medium text-white">Add profile</Link></>
                    : <p>{n.id === "x" ? n.needs : `No ${n.name.split(" ")[0]} profile connected. Add it in Omni-Channel Setup.`}</p>}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </Page>
  );
}

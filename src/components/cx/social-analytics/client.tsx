"use client";

import { Download, ExternalLink, History, Loader2, RefreshCw, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { socialCollectAction, socialDrillAction, socialTagsAction } from "@/app/(app)/cx/analytics/actions";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { engagementOf, KIND_LABEL, rateBase, type Network, type PostRow } from "@/lib/cx/social-analytics/model";
import { cn } from "@/lib/utils";

const fmt = (v: number | null | undefined) => (v == null ? "–" : v >= 1_000_000 ? `${(v / 1_000_000).toFixed(2)}M` : v >= 10_000 ? `${(v / 1000).toFixed(1)}K` : v.toLocaleString("en-IN"));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–");

/** Refresh now / fetch the full history (Instagram: every post, ~2 years of reach; LinkedIn: 12 months, every post). */
export function CollectButtons({ brand }: { brand: string }) {
  const [busy, setBusy] = useState<null | "now" | "history">(null);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async (history: boolean) => {
    setBusy(history ? "history" : "now"); setMsg(null);
    const r = await socialCollectAction(brand, { history });
    setBusy(null);
    setMsg(r.ok ? (history ? "Fetching the full history in the background: posts appear as they arrive (large accounts take several minutes)." : "Collecting now: refresh the page in a minute.") : r.error);
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" loading={busy === "now"} onClick={() => run(false)}><RefreshCw className="h-3.5 w-3.5" /> Refresh now</Button>
      <Button size="sm" variant="ghost" loading={busy === "history"} onClick={() => run(true)} title="Every post and the daily history each network keeps"><History className="h-3.5 w-3.5" /> Fetch full history</Button>
      {msg && <span className="max-w-md text-[12px] text-text-2">{msg}</span>}
    </span>
  );
}

function PostLine({ p, network }: { p: PostRow; network: string }) {
  const img = p.thumb_url ?? p.media_url;
  return (
    <li className="flex gap-3 rounded-md border border-border bg-surface p-2.5">
      {img ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={img} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-16 w-16 shrink-0 rounded object-cover" />
      ) : <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded bg-surface-3 text-[11px] text-text-3">{KIND_LABEL[p.kind] ?? p.kind}</span>}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[12px] text-text-3">
          <span className="font-medium text-text-2">{KIND_LABEL[p.kind] ?? p.kind}</span>
          <span>{when(p.published_at)}</span>
          {p.permalink && <a href={p.permalink} target="_blank" rel="noreferrer noopener" className="ml-auto inline-flex items-center gap-1 text-link hover:underline">Open <ExternalLink className="h-3 w-3" /></a>}
        </div>
        <p className="mt-0.5 line-clamp-2 text-[13px] text-text">{p.caption || <span className="text-text-3">No caption</span>}</p>
        <p className="mt-1 text-[12px] text-text-2 tabular-nums">
          {p.kind === "story"
            ? <>Reach {fmt(p.reach)} · Views {fmt(p.views)} · Replies {fmt(p.replies)} · Taps forward {fmt(p.taps_forward)} · Exits {fmt(p.exits)}</>
            : <>Likes {fmt(p.likes)} · Comments {fmt(p.comments)} · {network === "linkedin" ? <>Shares {fmt(p.shares)} · Clicks {fmt(p.clicks)} · Impressions {fmt(p.impressions)}</> : <>Saves {fmt(p.saves)} · Shares {fmt(p.shares)} · Reach {fmt(p.reach)} · Views {fmt(p.views)}</>} · <b className="text-text">Engagement {fmt(engagementOf(p))}</b></>}
        </p>
      </div>
    </li>
  );
}

/** Query keys of the side panel (kept apart from the page's own filters). */
export const PANEL = ["panel", "pday", "ptype", "pstories", "psort", "ptitle"] as const;

/**
 * Side panel with the posts behind whatever was clicked: a day's bar, a tile, a content type or the stories.
 * Opened by links with ?panel=1 (+ pday / ptype / pstories / psort / ptitle); has its own CSV download.
 */
export function PostsPanel({ brand, network, accounts, from, to }: { brand: string; network: string; accounts: string[]; from: string; to: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const open = sp.get("panel") === "1";
  const q = { day: sp.get("pday") ?? undefined, kind: sp.get("ptype") ?? undefined, stories: sp.get("pstories") === "1", sort: sp.get("psort") ?? undefined };
  const title = sp.get("ptitle") ?? (q.stories ? "Stories" : "Posts");
  const [rows, setRows] = useState<PostRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = `${open}|${q.day}|${q.kind}|${q.stories}|${q.sort}|${from}|${to}|${accounts.join(",")}`;
  useEffect(() => {
    if (!open) return;
    setRows(null); setError(null);
    void socialDrillAction(brand, { network, accounts, from, to, ...q }).then((r) => (r.ok ? setRows(r.data) : setError(r.error)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const close = useCallback(() => {
    const p = new URLSearchParams(sp.toString());
    for (const k of PANEL) p.delete(k);
    router.replace(`${pathname}${p.toString() ? `?${p}` : ""}`, { scroll: false });
  }, [sp, pathname, router]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, close]);
  if (!open) return null;
  const csv = `/api/cx/analytics/export?${new URLSearchParams({ brand, network, accounts: accounts.join(","), from, to, kind: q.stories ? "stories" : "posts", ...(q.day ? { day: q.day } : {}), ...(q.kind ? { type: q.kind } : {}), ...(q.sort ? { sort: q.sort } : {}) })}`;
  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" aria-label="Close" onClick={close} className="absolute inset-0 bg-black/30" />
      <aside className="absolute top-0 right-0 flex h-full w-[min(720px,100vw)] flex-col border-l border-border bg-bg shadow-pop">
        <header className="flex items-center gap-3 border-b border-border bg-surface px-4 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-text">{title}{q.day ? ` · ${q.day.split("-").reverse().join("/")}` : ""}</h2>
            <p className="text-[12.5px] text-text-3">{rows ? `${rows.length} ${rows.length === 1 ? "item" : "items"}` : "Loading…"}</p>
          </div>
          <a href={csv} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text hover:bg-surface-3"><Download className="h-3.5 w-3.5" /> CSV</a>
          <button type="button" onClick={close} className="rounded p-1 text-text-3 hover:bg-surface-3 hover:text-text" aria-label="Close panel"><X className="h-5 w-5" /></button>
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-4">
          {error && <Callout tone="critical">{error}</Callout>}
          {!rows && !error && <p className="flex items-center justify-center gap-2 py-10 text-[13px] text-text-3"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
          {rows?.length === 0 && <p className="py-10 text-center text-[13px] text-text-3">Nothing here for this selection.</p>}
          <ul className="grid gap-2">{rows?.map((p) => <PostLine key={p.post_id} p={p} network={network} />)}</ul>
        </div>
      </aside>
    </div>
  );
}

/** Top posts table: search, content type, sort, content-bucket tags (editable) and CSV download. */
export function TopPosts({ brand, network, accounts, from, to, posts, title = "Top Posts" }: { brand: string; network: string; accounts: string[]; from: string; to: string; posts: PostRow[]; title?: string }) {
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [sort, setSort] = useState("date");
  const [tags, setTags] = useState<Record<string, string[]>>(() => Object.fromEntries(posts.map((p) => [p.post_id, p.tags])));
  const types = [...new Set(posts.filter((p) => p.kind !== "story").map((p) => p.kind))];
  const list = useMemo(() => {
    let l = posts.filter((p) => p.kind !== "story");
    if (type) l = l.filter((p) => p.kind === type);
    if (q) { const s = q.toLowerCase(); l = l.filter((p) => p.caption.toLowerCase().includes(s) || (tags[p.post_id] ?? []).some((t) => t.toLowerCase().includes(s))); }
    const v = (p: PostRow) => (sort === "engagement" ? engagementOf(p) : sort === "likes" ? p.likes ?? 0 : sort === "comments" ? p.comments ?? 0 : sort === "reach" ? p.reach ?? p.impressions ?? 0 : Date.parse(p.published_at ?? "") || 0);
    return [...l].sort((a, b) => v(b) - v(a));
  }, [posts, q, type, sort, tags]);
  const reachOf = (p: PostRow) => p[rateBase(network as Network)];
  const csv = `/api/cx/analytics/export?${new URLSearchParams({ brand, network, accounts: accounts.join(","), from, to, kind: "posts", sort, ...(type ? { type } : {}), ...(q ? { q } : {}) })}`;
  const saveTags = async (id: string, raw: string) => {
    const next = raw.split(",").map((t) => t.trim()).filter(Boolean);
    setTags((cur) => ({ ...cur, [id]: next }));
    const r = await socialTagsAction(brand, id, next);
    if (r.ok) setTags((cur) => ({ ...cur, [id]: r.data }));
  };
  return (
    <section className="rounded-lg border border-border bg-surface shadow-card" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <h2 className="mr-auto text-[15px] font-semibold text-text">{title}</h2>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search posts or tags" aria-label="Search posts" className="h-8 w-52 rounded-md border border-border-strong bg-surface px-2 text-[13px]" />
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Post type" className="h-8 rounded-md border border-border-strong bg-surface px-2 text-[13px]">
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{KIND_LABEL[t] ?? t}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort" className="h-8 rounded-md border border-border-strong bg-surface px-2 text-[13px]">
          <option value="date">Newest first</option><option value="engagement">Most engagement</option><option value="likes">Most likes</option><option value="comments">Most comments</option><option value="reach">{network === "linkedin" ? "Most impressions" : "Most reach"}</option>
        </select>
        <a href={csv} className="inline-flex h-8 items-center gap-1 rounded-md border border-border-strong px-2.5 text-[12.5px] text-text hover:bg-surface-3"><Download className="h-3.5 w-3.5" /> CSV</a>
      </div>
      <div className="scroll-thin max-h-[640px] overflow-auto">
        <table className="w-full min-w-[960px] text-left text-[13px]">
          <thead className="sticky top-0 bg-surface-2 text-[11.5px] font-semibold tracking-wide text-text-3 uppercase">
            <tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Caption</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Media</th><th className="px-3 py-2 text-right">Likes</th><th className="px-3 py-2 text-right">Comments</th><th className="px-3 py-2 text-right">Engagement</th><th className="px-3 py-2 text-right">{{ impressions: "Impressions", views: "Views", reach: "Reach" }[rateBase(network as Network)]}</th><th className="px-3 py-2 text-right">Eng. %</th><th className="px-3 py-2">Content bucket</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {list.map((p) => {
              const e = engagementOf(p), base = reachOf(p);
              const img = p.thumb_url ?? p.media_url;
              return (
                <tr key={p.post_id} className="align-top hover:bg-surface-2">
                  <td className="px-3 py-2 whitespace-nowrap">{p.permalink ? <a href={p.permalink} target="_blank" rel="noreferrer noopener" className="text-link hover:underline">{when(p.published_at)}</a> : when(p.published_at)}</td>
                  <td className="max-w-[360px] px-3 py-2"><p className="line-clamp-3">{p.caption || <span className="text-text-3">No caption</span>}</p></td>
                  <td className="px-3 py-2 text-text-2 uppercase">{KIND_LABEL[p.kind] ?? p.kind}</td>
                  <td className="px-3 py-2">{img ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={img} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-16 w-16 rounded object-cover" />
                  ) : null}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(p.likes)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(p.comments)}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums">{fmt(e)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(base)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{base ? `${Math.round((e / base) * 10000) / 100}` : "–"}</td>
                  <td className="px-3 py-2"><input defaultValue={(tags[p.post_id] ?? []).join(", ")} onBlur={(ev) => saveTags(p.post_id, ev.target.value)} placeholder="Add tags" aria-label="Content bucket tags" className={cn("h-8 w-40 rounded-md border border-border bg-surface px-2 text-[12.5px]")} /></td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={10} className="px-3 py-10 text-center text-text-3">No posts in this period.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

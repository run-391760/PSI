import { randomUUID } from "node:crypto";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { brandGoogleApi, setLinkError } from "./connect";
import { mapLocations, mapReview, needsTicket, type GbpLocation } from "./model";

/**
 * Google Business Profile reviews in Tickets (business.manage, through the brand's "Connect with Google"):
 * each picked location becomes a `gbp` profile; new and edited reviews arrive as one ticket per review, and an
 * agent's reply is posted as the business's reply on Google (Google keeps one reply per review: a new one
 * replaces it).
 */
type Obj = Record<string, any>;
const ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com/v1/accounts";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const V4 = "https://mybusiness.googleapis.com/v4";

/** Every location the connected Google account manages, with whether it's already a profile of the brand. */
export async function listGbpLocations(projectId: string): Promise<(GbpLocation & { account: string; added: boolean })[]> {
  const accounts: Obj[] = [];
  let token = "";
  for (let i = 0; i < 5; i++) {
    const j = await brandGoogleApi(projectId, "gbp", `${ACCOUNTS}?pageSize=20${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
    accounts.push(...((j.accounts ?? []) as Obj[]));
    token = String(j.nextPageToken ?? "");
    if (!token) break;
  }
  const out: (GbpLocation & { account: string })[] = [];
  for (const a of accounts) {
    let page = "";
    for (let i = 0; i < 10; i++) {
      const j = await brandGoogleApi(projectId, "gbp", `${INFO}/${a.name}/locations?readMask=name,title,storefrontAddress,metadata&pageSize=100${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
      out.push(...mapLocations(String(a.name), j).map((l) => ({ ...l, account: String(a.accountName ?? a.name) })));
      page = String(j.nextPageToken ?? "");
      if (!page) break;
    }
  }
  const have = new Set((await query<{ p: string }>("SELECT config->>'accountId' p FROM cx_channels WHERE project_id=$1 AND kind='gbp'", [projectId])).map((r) => r.p));
  await setLinkError(projectId, "gbp", null);
  return out.map((l) => ({ ...l, added: have.has(l.path) }));
}

/** Add the picked locations as Google Business profiles (checked against what Google lists, not trusted from the browser). */
export async function addGbpLocations(projectId: string, paths: string[]) {
  const all = await listGbpLocations(projectId);
  let added = 0;
  for (const l of all.filter((x) => paths.includes(x.path) && !x.added)) {
    const city = l.address.split(", ").slice(-2, -1)[0] ?? "";
    await query("INSERT INTO cx_channels(id,project_id,kind,name,config) VALUES($1,$2,'gbp',$3,$4::jsonb)", [
      randomUUID(), projectId, l.title.slice(0, 80), JSON.stringify({ accountId: l.path, label: city ? `${l.title} · ${city}` : l.title, mapsUri: l.mapsUri, via: "google" }),
    ]);
    added++;
  }
  if (added) {
    const { track } = await import("@/lib/cx/admin/activity");
    await track(projectId, "gbp.locations", `${added} location${added === 1 ? "" : "s"}`);
    const { ensureInboxJobs } = await import("@/lib/cx/inbox/jobs");
    const [p] = await query<{ owner_id: string }>("SELECT owner_id FROM projects WHERE id=$1", [projectId]);
    if (p) await ensureInboxJobs(projectId, p.owner_id, false).catch(() => {});
    await pollGbpReviews(projectId, true).catch((e) => console.error("[cx] gbp reviews", e));
  }
  return added;
}

/**
 * New and edited reviews of every Google Business profile (throttled to 15 minutes): the first check imports
 * the last 90 days; reviews the business already answered after their last edit are skipped.
 */
export async function pollGbpReviews(projectId: string, force = false) {
  const chans = await query<{ id: string; config: Obj }>("SELECT id, config FROM cx_channels WHERE project_id=$1 AND kind='gbp' AND status<>'paused' AND config->>'via'='google'", [projectId]);
  if (!chans.length) return 0;
  const { storeSocial } = await import("@/lib/cx/inbox/social");
  const { setChannelResult } = await import("@/lib/cx/inbox/channels");
  let stored = 0;
  for (const ch of chans) {
    const checked = ch.config.gbpCheckedAt ? Date.parse(ch.config.gbpCheckedAt) : 0;
    if (!force && Date.now() - checked < 15 * 60_000) continue;
    const location = String(ch.config.accountId ?? "");
    const startedAt = new Date().toISOString();
    const synced = ch.config.gbpSyncedAt ? Date.parse(ch.config.gbpSyncedAt) : 0;
    const since = (synced || Date.now() - 90 * 86_400_000) - 60 * 60_000;
    try {
      const items = [];
      let page = "";
      for (let i = 0; i < 20; i++) {
        const j = await brandGoogleApi(projectId, "gbp", `${V4}/${location}/reviews?pageSize=50&orderBy=${encodeURIComponent("updateTime desc")}${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`);
        const reviews = (j.reviews ?? []) as Obj[];
        let older = false;
        for (const r of reviews) {
          if ((Date.parse(r.updateTime ?? r.createTime ?? "") || 0) <= since) { older = true; continue; }
          if (!needsTicket(r)) continue;
          const m = mapReview(location, r, ch.config.mapsUri ?? null);
          if (m) items.push(m);
        }
        page = String(j.nextPageToken ?? "");
        if (!page || older) break;
      }
      items.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      stored += await storeSocial(items);
      await setChannelResult(ch.id, null, { gbpCheckedAt: startedAt, gbpSyncedAt: startedAt });
    } catch (e) {
      await setChannelResult(ch.id, `Google reviews: ${e instanceof Error ? e.message : String(e)}`.slice(0, 600), { gbpCheckedAt: startedAt });
    }
  }
  return stored;
}

/** Remove the business's reply from a Google review (the review itself stays). */
export async function deleteReviewReply(projectId: string, reviewName: string) {
  if (!/^accounts\/[^/]+\/locations\/[^/]+\/reviews\/[^/]+$/.test(reviewName)) throw new AppError("This ticket isn't linked to a Google review.", 400);
  await brandGoogleApi(projectId, "gbp", `${V4}/${reviewName}/reply`, { method: "DELETE" });
}

/** Post (or replace) the business's reply to a review. */
export async function replyToReview(projectId: string, reviewName: string, text: string) {
  if (!/^accounts\/[^/]+\/locations\/[^/]+\/reviews\/[^/]+$/.test(reviewName)) throw new AppError("This ticket isn't linked to a Google review.", 400);
  const body = text.trim().slice(0, 4000);
  if (!body) throw new AppError("Write a reply first.", 400);
  await brandGoogleApi(projectId, "gbp", `${V4}/${reviewName}/reply`, { method: "PUT", body: { comment: body } });
  return `${reviewName}/reply@${new Date().toISOString()}`;
}

import type { JobHandler } from "@/lib/jobs/types";

/**
 * cx.social.collect: Instagram analytics for one brand (own accounts' insights, posts, stories; competitors).
 * Scheduled hourly, but an account collected in the last 3 hours is skipped unless the run is manual, so
 * Meta's rate limits are respected while stories (24-hour lifespan) are still captured.
 */
export const jobs: Record<string, JobHandler> = {
  "cx.social.collect": async (job, ctx) => {
    if (!job.project_id) throw new Error("Brand not found.");
    const projectId = job.project_id;
    const { query } = await import("@/lib/db");
    const payload = (job.payload ?? {}) as { manual?: boolean; history?: boolean };
    if (!payload.manual) {
      // Hourly: skip when every own account was collected in the last 3 hours and has its history.
      const [r] = await query<{ all: number; recent: number; pending: number }>(
        "SELECT count(*)::int AS all, count(*) FILTER (WHERE last_collected_at > now() - interval '3 hours')::int AS recent, count(*) FILTER (WHERE history_at IS NULL)::int AS pending FROM cx_sa_accounts WHERE project_id=$1 AND own",
        [projectId],
      );
      if (r?.all && r.recent === r.all && !r.pending) return { skipped: "collected in the last 3 hours" };
    }
    // The worker's lease lasts 10 minutes: report progress often (at most every 20 seconds) so a long history
    // collection is never mistaken for a dead worker and restarted from the first account.
    let step = 0;
    let last = 0;
    let label = "Collecting";
    const beat = async () => {
      if (Date.now() - last < 20_000) return;
      last = Date.now();
      await ctx.progress(step, 2, label);
    };
    const { collectInstagram } = await import("./collect");
    const { collectLinkedIn } = await import("./linkedin");
    const { collectFacebook } = await import("./facebook");
    const { collectYouTube } = await import("./youtube");
    // 1. Every account's recent data first (dashboards fill within minutes), Instagram and LinkedIn side by side.
    label = "Collecting recent data for every account";
    await ctx.progress(0, 2, label);
    const [ig, li, fb, yt] = await Promise.all([collectInstagram(projectId, { beat }), collectLinkedIn(projectId, { beat }), collectFacebook(projectId, { beat }), collectYouTube(projectId, { beat })]);
    // 2. Archived history: every post and the longest daily history each network keeps, for accounts without it
    // yet (all of them when "Fetch full history" was clicked).
    step = 1;
    label = "Fetching archived history";
    await ctx.progress(1, 2, label);
    const force = !!payload.history;
    const [igH, liH, fbH, ytH] = await Promise.all([
      collectInstagram(projectId, { beat, history: true, force, competitors: false }), collectLinkedIn(projectId, { beat, history: true, force }),
      collectFacebook(projectId, { beat, history: true, force }), collectYouTube(projectId, { beat, history: true, force }),
    ]);
    const tag = (n: string) => (r: { account: string; ok: boolean; error?: string }) => ({ ...r, network: n });
    const report = [...ig.map(tag("instagram")), ...li.map(tag("linkedin")), ...fb.map(tag("facebook")), ...yt.map(tag("youtube")), ...igH.map(tag("instagram-history")), ...liH.map(tag("linkedin-history")), ...fbH.map(tag("facebook-history")), ...ytH.map(tag("youtube-history"))];
    await ctx.progress(2, 2, `${[...ig, ...li, ...fb, ...yt].filter((r) => r.ok).length} of ${ig.length + li.length + fb.length + yt.length} accounts collected`);
    return { report };
  },
};

/** Start the hourly collection for a brand (idempotent) and run it now when nothing was collected yet. */
export async function ensureSocialAnalytics(projectId: string, ownerId: string) {
  const { getSchedule, setSchedule, enqueue, latestJob } = await import("@/lib/jobs/queue");
  if (!(await getSchedule(projectId, "cx.social.collect"))) await setSchedule(projectId, "cx.social.collect", { cadence: "hourly", startNow: true });
  const { query } = await import("@/lib/db");
  const [any] = await query<{ n: number }>("SELECT count(*)::int n FROM cx_sa_accounts WHERE project_id=$1", [projectId]);
  const running = await latestJob(projectId, "cx.social.collect");
  if (!any?.n && !(running && ["queued", "running"].includes(running.status))) await enqueue({ kind: "cx.social.collect", ownerId, projectId, payload: { manual: true } });
}

import type { JobHandler } from "@/lib/jobs/types";

/**
 * cx.social.collect: Instagram analytics for one brand (own accounts' insights, posts, stories; competitors).
 * Scheduled hourly, but an account collected in the last 3 hours is skipped unless the run is manual, so
 * Meta's rate limits are respected while stories (24-hour lifespan) are still captured.
 */
export const jobs: Record<string, JobHandler> = {
  "cx.social.collect": async (job, ctx) => {
    if (!job.project_id) throw new Error("Brand not found.");
    const { query } = await import("@/lib/db");
    const manual = !!(job.payload as { manual?: boolean })?.manual;
    if (!manual) {
      const [recent] = await query<{ n: number }>("SELECT count(*)::int n FROM cx_sa_accounts WHERE project_id=$1 AND own AND last_collected_at > now() - interval '3 hours'", [job.project_id]);
      const [all] = await query<{ n: number }>("SELECT count(*)::int n FROM cx_sa_accounts WHERE project_id=$1 AND own", [job.project_id]);
      if (all?.n && recent?.n === all.n) return { skipped: "collected in the last 3 hours" };
    }
    // history: re-fetch everything each network keeps (Instagram: every post, ~2 years of reach;
    // LinkedIn: every post, 12 months of daily statistics).
    const history = (job.payload as { history?: boolean })?.history ? true : undefined;
    await ctx.progress(0, 2, "Collecting Instagram analytics");
    const { collectInstagram } = await import("./collect");
    const ig = await collectInstagram(job.project_id, { history });
    await ctx.progress(1, 2, "Collecting LinkedIn analytics");
    const { collectLinkedIn } = await import("./linkedin");
    const li = await collectLinkedIn(job.project_id, { history });
    const report = [...ig.map((r) => ({ ...r, network: "instagram" })), ...li.map((r) => ({ ...r, network: "linkedin" }))];
    await ctx.progress(2, 2, `${report.filter((r) => r.ok).length} of ${report.length} accounts collected`);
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

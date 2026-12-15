"use server";

import { isNetwork } from "@/lib/cx/social-analytics/model";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { requireUser } from "@/lib/auth";
import { getCxBrand } from "@/lib/cx/context";
import type { ErFormula } from "@/lib/cx/listening/social";
import { saveFormula } from "@/lib/cx/listening/social-data";

export async function saveFormulaAction(brandId: string, f: ErFormula): Promise<ActionResult<ErFormula>> {
  try {
    const user = await requireUser();
    const project = await getCxBrand(user.id, brandId);
    const saved = await saveFormula(project.id, f);
    revalidatePath("/cx/analytics");
    return { ok: true, data: saved };
  } catch (e) {
    return actionError(e);
  }
}

/** The posts behind a chart bar, a tile or a content type (Social Analytics side panel). */
export async function socialDrillAction(brandId: string, q: { network?: string; accounts: string[]; from: string; to: string; day?: string; kind?: string; stories?: boolean; sort?: string; q?: string }): Promise<ActionResult<import("@/lib/cx/social-analytics/model").PostRow[]>> {
  try {
    const user = await requireUser();
    const project = await getCxBrand(user.id, brandId);
    const ok = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
    if (!ok(q.from) || !ok(q.to)) throw new Error("Choose a period.");
    const { drillPosts } = await import("@/lib/cx/social-analytics/data");
    const rows = await drillPosts(project.id, (q.accounts ?? []).slice(0, 20), { from: q.from, to: q.to }, { day: ok(q.day) ? q.day : undefined, kind: q.kind?.slice(0, 20), stories: !!q.stories, sort: q.sort?.slice(0, 20), q: q.q?.slice(0, 100) }, isNetwork(q.network) ? q.network : "instagram");
    return { ok: true, data: rows.slice(0, 300) };
  } catch (e) {
    return actionError(e);
  }
}

/** Content bucket tags on a post (Top Posts). */
export async function socialTagsAction(brandId: string, postId: string, tags: string[]): Promise<ActionResult<string[]>> {
  try {
    const user = await requireUser();
    const project = await getCxBrand(user.id, brandId, { write: true });
    const { setPostTags } = await import("@/lib/cx/social-analytics/data");
    const saved = await setPostTags(project.id, postId, tags);
    revalidatePath("/cx/analytics");
    return { ok: true, data: saved };
  } catch (e) {
    return actionError(e);
  }
}

/** Collect Instagram analytics now (own accounts' insights, posts, stories; competitors). */
export async function socialCollectAction(brandId: string, opts: { history?: boolean } = {}): Promise<ActionResult<{ jobId: string }>> {
  try {
    const user = await requireUser();
    const project = await getCxBrand(user.id, brandId, { write: true });
    const { enqueue, latestJob } = await import("@/lib/jobs/queue");
    const running = await latestJob(project.id, "cx.social.collect");
    if (running && ["queued", "running"].includes(running.status)) return { ok: true, data: { jobId: running.id } };
    const job = await enqueue({ kind: "cx.social.collect", ownerId: user.id, projectId: project.id, payload: { manual: true, history: !!opts.history } });
    const { track } = await import("@/lib/cx/admin/activity");
    await track(project.id, "social.collect", opts.history ? "Fetch full history" : "Refresh now");
    return { ok: true, data: { jobId: job.id } };
  } catch (e) {
    return actionError(e);
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { requireUser } from "@/lib/auth";
import { enqueue, latestJob } from "@/lib/jobs/queue";
import { getCxBrand } from "@/lib/cx/context";
import { bulkUpdate, createTicketFromMention, updateMentionLabels } from "@/lib/cx/listening/data";

const FETCH = "cx.listening.fetch";

async function brand(brandId: string) {
  const user = await requireUser();
  const project = await getCxBrand(user.id, brandId);
  return { user, project };
}

async function startFetch(ownerId: string, projectId: string) {
  const running = await latestJob(projectId, FETCH);
  if (running && ["queued", "running"].includes(running.status)) return running.id;
  const job = await enqueue({ kind: FETCH, ownerId, projectId, payload: { manual: true } });
  return job.id;
}

export async function fetchNowAction(brandId: string): Promise<ActionResult<{ jobId: string }>> {
  try {
    const { user, project } = await brand(brandId);
    return { ok: true, data: { jobId: await startFetch(user.id, project.id) } };
  } catch (e) {
    return actionError(e);
  }
}

export async function bulkMentionsAction(brandId: string, ids: string[], op: "read" | "new" | "ignored" | "actioned" | "tag" | "untag", tag?: string): Promise<ActionResult<{ count: number }>> {
  try {
    const { project } = await brand(brandId);
    const count = await bulkUpdate(project.id, { ids, op, tag });
    revalidatePath("/cx/listening");
    return { ok: true, data: { count } };
  } catch (e) {
    return actionError(e);
  }
}

export async function labelMentionAction(brandId: string, id: string, patch: { sentiment?: string; intent?: string }): Promise<ActionResult<null>> {
  try {
    const { project } = await brand(brandId);
    await updateMentionLabels(project.id, id, patch);
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}

export async function createTicketAction(brandId: string, mentionId: string): Promise<ActionResult<{ ticketId: string; number: number; existing: boolean }>> {
  try {
    const { project } = await brand(brandId);
    const r = await createTicketFromMention(project.id, mentionId);
    revalidatePath("/cx/listening");
    return { ok: true, data: r };
  } catch (e) {
    return actionError(e);
  }
}

/** Like an item (a ticket's post / comment, or a listening mention) as the brand's own profile on that network. */
export async function likeAction(brandId: string, ref: { ticketId?: string; mentionId?: string }): Promise<ActionResult<{ as: string }>> {
  try {
    const { user, project } = await brand(brandId);
    if (project.role === "viewer") throw new Error("Viewers cannot like posts.");
    const { likeItem, mentionTarget, recordEngagement, ticketTarget } = await import("@/lib/cx/engage");
    const target = ref.mentionId ? await mentionTarget(project.id, ref.mentionId) : await ticketTarget(project.id, String(ref.ticketId ?? ""));
    const r = await likeItem(project.id, target);
    await recordEngagement(project.id, { id: user.id, name: user.name }, ref, "like", target.network, r.as).catch((e) => console.error("[cx] like history", e));
    revalidatePath("/cx/inbox");
    return { ok: true, data: r };
  } catch (e) {
    return actionError(e);
  }
}

/** Reply to a listening mention (YouTube video / comment, X post) as the brand's own profile. */
export async function replyMentionAction(brandId: string, mentionId: string, text: string): Promise<ActionResult<{ as: string; url: string | null }>> {
  try {
    const { user, project } = await brand(brandId);
    if (project.role === "viewer") throw new Error("Viewers cannot reply.");
    const { mentionTarget, recordEngagement, replyItem } = await import("@/lib/cx/engage");
    const target = await mentionTarget(project.id, mentionId);
    const r = await replyItem(project.id, target, String(text ?? "").slice(0, 10000));
    await recordEngagement(project.id, { id: user.id, name: user.name }, { mentionId }, "reply", target.network, r.as).catch((e) => console.error("[cx] reply history", e));
    revalidatePath("/cx/listening");
    return { ok: true, data: r };
  } catch (e) {
    return actionError(e);
  }
}

/** One inbox ticket per selected mention, several at a time (already-ticketed mentions keep their ticket). */
export async function createTicketsAction(brandId: string, mentionIds: string[]): Promise<ActionResult<{ created: number; existing: number; failed: number }>> {
  try {
    const { project } = await brand(brandId);
    if (project.role === "viewer") throw new Error("Viewers cannot create tickets.");
    const ids = [...new Set(mentionIds)].slice(0, 200);
    let created = 0, existing = 0, failed = 0;
    for (let i = 0; i < ids.length; i += 5) {
      const batch = await Promise.allSettled(ids.slice(i, i + 5).map((id) => createTicketFromMention(project.id, id)));
      for (const r of batch) r.status === "fulfilled" ? (r.value.existing ? existing++ : created++) : failed++;
    }
    revalidatePath("/cx/listening");
    revalidatePath("/cx/inbox");
    return { ok: true, data: { created, existing, failed } };
  } catch (e) {
    return actionError(e);
  }
}

/** Which brand profile acts on each network (Publishing → Channels & roles). */
export async function actingProfilesAction(brandId: string): Promise<ActionResult<Record<string, string>>> {
  try {
    const { project } = await brand(brandId);
    const { actingProfiles } = await import("@/lib/cx/engage");
    return { ok: true, data: await actingProfiles(project.id) };
  } catch (e) {
    return actionError(e);
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { requireUser } from "@/lib/auth";
import { enqueue, latestJob } from "@/lib/jobs/queue";
import { getCxBrand } from "@/lib/cx/context";
import { bulkUpdate, createTicketFromMention, updateMentionLabels } from "@/lib/cx/listening/data";

const FETCH = "cx.listening.fetch";

async function brand(brandId: string, needs: import("@/lib/cx/inbox/feature-needs").Need[] = []) {
  const user = await requireUser();
  const project = await getCxBrand(user.id, brandId);
  if (needs.length) await (await import("@/lib/cx/admin/roles")).requireAll(project.id, user.id, needs);
  return { user, project };
}
const ACT = { perm: "listening_act", what: "act on listening mentions" } as const;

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
    const { project } = await brand(brandId, [ACT]);
    const count = await bulkUpdate(project.id, { ids, op, tag });
    revalidatePath("/cx/listening");
    return { ok: true, data: { count } };
  } catch (e) {
    return actionError(e);
  }
}

export async function labelMentionAction(brandId: string, id: string, patch: { sentiment?: string; intent?: string }): Promise<ActionResult<null>> {
  try {
    const { project } = await brand(brandId, [ACT]);
    await updateMentionLabels(project.id, id, patch);
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}

export async function createTicketAction(brandId: string, mentionId: string): Promise<ActionResult<{ ticketId: string; number: number; existing: boolean }>> {
  try {
    const { project } = await brand(brandId, [ACT]);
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
    const { user, project } = await brand(brandId, [ref.mentionId ? ACT : { perm: "reply_public", what: "like posts as the brand" }]);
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
    const { user, project } = await brand(brandId, [ACT, { perm: "reply_public", what: "reply as the brand" }]);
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
export async function createTicketsAction(brandId: string, mentionIds: string[]): Promise<ActionResult<{ created: number; existing: number; threaded: number; failed: number }>> {
  try {
    const { project } = await brand(brandId, [ACT]);
    if (project.role === "viewer") throw new Error("Viewers cannot create tickets.");
    const ids = [...new Set(mentionIds)].slice(0, 200);
    let created = 0, existing = 0, threaded = 0, failed = 0;
    for (let i = 0; i < ids.length; i += 5) {
      // Bucketing runs in a transaction per mention, so these go one at a time: two mentions of the same
      // conversation in flight together would each decide that no ticket existed yet.
      for (const id of ids.slice(i, i + 5)) {
        try {
          const r = await createTicketFromMention(project.id, id);
          if (r.threaded) threaded++;
          else if (r.existing) existing++;
          else created += 1 + r.alsoCreated;
        } catch {
          failed++;
        }
      }
    }
    revalidatePath("/cx/listening");
    revalidatePath("/cx/inbox");
    return { ok: true, data: { created, existing, threaded, failed } };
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

/**
 * The mentions behind something clicked on a platform dashboard (a day's bar, a sentiment segment, a stat or an
 * author), for the side panel. Same filters as the page's feed.
 */
export async function platformMentionsAction(brandId: string, q: { source: string; from: string; to: string; topic?: string; day?: string; sentiment?: string; author?: string; sort?: string; page?: number }): Promise<ActionResult<{ rows: import("@/components/cx/listening/mentions-feed").FeedMention[]; total: number; pages: number }>> {
  try {
    const { project } = await brand(brandId);
    const { isListenSource } = await import("@/lib/cx/listening/sources");
    if (!isListenSource(q.source)) throw new Error("Unknown platform.");
    const { platformFeed } = await import("@/lib/cx/listening/platforms");
    const { listTopics } = await import("@/lib/cx/listening/data");
    const day = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const from = day(q.from), to = day(q.to);
    if (!from || !to) throw new Error("Choose a period.");
    const sentiment = q.sentiment && ["positive", "neutral", "negative", "unknown"].includes(q.sentiment) ? q.sentiment : undefined;
    const r = await platformFeed(project.id, q.source, { from, to }, {
      topic: q.topic?.slice(0, 64) || undefined, sentiment, day: day(q.day), author: q.author?.slice(0, 200) || undefined,
      sort: q.sort === "engagement" ? "engagement" : "newest", page: Math.max(1, Math.min(1000, Number(q.page) || 1)),
    }, 30);
    const watched = [...new Set((await listTopics(project.id)).filter((t) => !t.sources.length || t.sources.includes(q.source as never)).flatMap((t) => t.keywords))].sort((x, y) => y.length - x.length);
    const keyword = (text: string) => watched.find((k) => k && text.toLowerCase().includes(k.toLowerCase())) ?? null;
    return {
      ok: true,
      data: {
        total: r.total,
        pages: r.pages,
        rows: r.rows.map((m) => ({
          id: m.id, topic_name: m.topic_name, topic_kind: m.topic_kind, source: m.source, external_id: m.external_id, keyword: keyword(`${m.title} ${m.body}`), url: m.url, author: m.author, author_handle: m.author_handle,
          author_followers: m.author_followers, title: m.title, body: m.body.slice(0, 1200), language: m.language, translation: m.translation?.slice(0, 1200) ?? null,
          published_at: m.published_at ? new Date(m.published_at).toISOString() : null, sentiment: m.sentiment, emotion: (m as { emotion?: string | null }).emotion ?? null, sarcasm: (m as { sarcasm?: boolean | null }).sarcasm ?? null, humor: (m as { humor?: boolean | null }).humor ?? null, intent: m.intent, engagement: m.engagement,
          status: m.status, tags: m.tags, ticket_id: m.ticket_id, ticket_number: m.ticket_number,
        })),
      },
    };
  } catch (e) {
    return actionError(e);
  }
}

/** Re-read mentions and tickets with AI now (sentiment, emotion, sarcasm, humor), instead of waiting for the hourly run. */
export async function rescoreNowAction(brandId: string): Promise<ActionResult<{ jobId: string }>> {
  try {
    const { user, project } = await brand(brandId);
    if (project.role === "viewer") throw new Error("Viewers cannot start a re-analysis.");
    const job = await enqueue({ kind: "cx.listening.rescore", ownerId: user.id, projectId: project.id, payload: { manual: true } });
    return { ok: true, data: { jobId: job.id } };
  } catch (e) {
    return actionError(e);
  }
}

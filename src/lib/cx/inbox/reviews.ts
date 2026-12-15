import { randomUUID } from "node:crypto";
import { z } from "zod";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { REVIEW_VERDICTS, type ReviewVerdict, type TicketReview } from "./reviews-model";
export { REVIEW_VERDICTS, type ReviewVerdict, type TicketReview } from "./reviews-model";

/**
 * Admin review of a closed ticket: how the agent handled it (1–5 stars, a verdict and a comment). One review per
 * ticket (saving again updates it). The agent who handled it (the last team member to reply, else the assignee)
 * gets a notification, which pops up on their screen, and the review is shown on the ticket and listed under
 * "Reviewed" in the inbox panel. Only the Super Admin (owner) and admins review.
 */
export const reviewInput = z.object({
  rating: z.number().int().min(1).max(5),
  verdict: z.enum(REVIEW_VERDICTS.map((v) => v.id) as [ReviewVerdict, ...ReviewVerdict[]]),
  comment: z.string().trim().max(2000).default(""),
});

export const canReview = (role: string) => role === "owner" || role === "admin";
const DONE = ["solved", "closed", "ignored"];

export async function getTicketReview(projectId: string, ticketId: string): Promise<TicketReview | null> {
  const [r] = await query<TicketReview>(
    `SELECT r.id, r.ticket_id, r.agent_id, COALESCE(NULLIF(u.name,''), u.email) AS agent_name, r.reviewer_name, r.rating, r.verdict, r.comment, r.created_at, r.updated_at
       FROM cx_ticket_reviews r LEFT JOIN users u ON u.id=r.agent_id WHERE r.project_id=$1 AND r.ticket_id=$2`,
    [projectId, ticketId],
  );
  return r ? { ...r, created_at: new Date(r.created_at).toISOString(), updated_at: new Date(r.updated_at).toISOString() } : null;
}

export async function saveTicketReview(projectId: string, reviewer: { id: string; name: string }, role: string, ticketId: string, raw: z.input<typeof reviewInput>) {
  if (!canReview(role)) throw new AppError("Only the Super Admin or an admin can review tickets.", 403);
  const input = reviewInput.parse(raw);
  const [t] = await query<{ number: number; subject: string; status: string; assignee_id: string | null; replier: string | null }>(
    `SELECT t.number, t.subject, t.status, t.assignee_id,
            (SELECT m.author_user_id FROM cx_messages m WHERE m.ticket_id=t.id AND m.direction='out' AND m.author_user_id IS NOT NULL ORDER BY m.created_at DESC LIMIT 1) AS replier
       FROM cx_tickets t WHERE t.id=$1 AND t.project_id=$2`,
    [ticketId, projectId],
  );
  if (!t) throw new AppError("Ticket not found.", 404);
  if (!DONE.includes(t.status)) throw new AppError("Only closed or resolved tickets can be reviewed.", 400);
  const agent = t.replier ?? t.assignee_id;
  const [prev] = await query<{ id: string }>("SELECT id FROM cx_ticket_reviews WHERE ticket_id=$1", [ticketId]);
  await query(
    `INSERT INTO cx_ticket_reviews(id, project_id, ticket_id, agent_id, reviewer_id, reviewer_name, rating, verdict, comment)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(ticket_id) DO UPDATE SET reviewer_id=$5, reviewer_name=$6, rating=$7, verdict=$8, comment=$9, updated_at=now()`,
    [prev?.id ?? randomUUID(), projectId, ticketId, agent, reviewer.id, reviewer.name.slice(0, 120), input.rating, input.verdict, input.comment],
  );
  const label = REVIEW_VERDICTS.find((v) => v.id === input.verdict)!.label;
  const { logEvent } = await import("./store");
  await logEvent(query, ticketId, reviewer.name, "reviewed", `${prev ? "updated the review" : "reviewed this ticket"}: ${"★".repeat(input.rating)} ${label}${input.comment ? ` · “${input.comment.slice(0, 200)}”` : ""}`);
  // The agent hears about it, unless they reviewed their own ticket.
  if (agent && agent !== reviewer.id) {
    const { notify } = await import("@/lib/jobs/queue");
    await notify({
      ownerId: agent, projectId, tool: "CX Review", severity: input.rating >= 4 ? "success" : input.rating <= 2 ? "warning" : "info",
      title: `${reviewer.name} reviewed your ticket #${t.number}: ${"★".repeat(input.rating)} ${label}`,
      body: input.comment ? input.comment.slice(0, 400) : t.subject.slice(0, 200),
      link: `/cx/ticket/${ticketId}?brand=${projectId}`,
    });
  }
  return getTicketReview(projectId, ticketId);
}

export async function deleteTicketReview(projectId: string, role: string, ticketId: string) {
  if (!canReview(role)) throw new AppError("Only the Super Admin or an admin can remove reviews.", 403);
  await query("DELETE FROM cx_ticket_reviews WHERE project_id=$1 AND ticket_id=$2", [projectId, ticketId]);
}

/** Notifications for this user newer than `since` (review pop-ups). */
export async function newNotifications(userId: string, since: string, tools = ["CX Review"]) {
  return query<{ id: string; title: string; body: string; link: string | null; severity: string; created_at: string }>(
    "SELECT id, title, body, link, severity, created_at FROM notifications WHERE owner_id=$1 AND created_at > $2 AND read_at IS NULL AND tool = ANY($3) ORDER BY created_at LIMIT 5",
    [userId, since, tools],
  );
}

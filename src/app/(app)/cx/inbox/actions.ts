"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { aiConfigured, suggestReply } from "@/lib/cx/ai";
import { classifyTicket } from "@/lib/cx/admin/fields";
import { query } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { useCanned } from "@/lib/cx/inbox/automation";
import { postReply, sendSurveysOnSolve, type Delivery, type ReplyInput } from "@/lib/cx/inbox/dispatch";
import { brandUser } from "@/lib/cx/inbox/guard";
import { can, requireAll } from "@/lib/cx/admin/roles";
import { patchNeeds, replyNeeds, type Need } from "@/lib/cx/inbox/feature-needs";
import { createHandOffTasks, settleHandOffTasks } from "@/lib/cx/ops/tasks";
import type { InboxPrefs, InboxSettings } from "@/lib/cx/inbox/model";
import { saveInboxSettings, savePrefs } from "@/lib/cx/inbox/settings";
import { createTicket, getTicket, mergeTickets, requireReopened, updateTickets, type Canned, type TicketPatch } from "@/lib/cx/inbox/store";
import {
  aiRewrite, assignWithNote, coachingNote, createChildTicket, deleteReminder, linkParent, saveReminder, saveSignature, sendTicketEmail, summarizeTicket, translateMessage, unlinkParent, type EmailInput,
} from "@/lib/cx/inbox/workspace";

/** Refuse unless the person has every feature (Settings → Users → Change role & access). */
const need = (brand: string, u: { id: string }, ...needs: Need[]) => requireAll(brand, u.id, needs);

async function run<T>(brand: string, fn: (u: { id: string; name: string; email: string }, role: string) => Promise<T>, opts: { write?: boolean; revalidate?: boolean } = {}): Promise<ActionResult<T>> {
  try {
    const { user, project } = await brandUser(brand, { write: opts.write !== false });
    const data = await fn(user, project.role);
    if (opts.revalidate !== false) revalidatePath("/cx/inbox");
    return { ok: true, data };
  } catch (e) {
    return actionError(e);
  }
}

export async function updateTicketsAction(brand: string, ids: string[], patch: TicketPatch): Promise<ActionResult<number>> {
  return run(brand, async (user, role) => {
    if (new Set(ids).size > 1 && (patch.status === "closed" || patch.status === "ignored") && role !== "owner")
      throw new AppError("Only the Super Admin can close or ignore several tickets at once. Close them one at a time, or ask the Super Admin.", 403);
    await need(brand, user, ...patchNeeds(patch, new Set(ids).size));
    // Closed / Ignored tickets: only Reopen until they are reopened.
    await requireReopened(brand, ids.slice(0, 500), "change it", patch);
    const n = await updateTickets(brand, ids.slice(0, 500), patch, user.name, { actorId: user.id });
    if ("assignee_id" in patch) await createHandOffTasks(brand, ids.slice(0, 500), user, patch.assignee_id ?? null);
    if (patch.status === "solved") await sendSurveysOnSolve(brand, ids.slice(0, 500), user.name);
    return n;
  });
}

export async function replyAction(brand: string, ticketId: string, input: ReplyInput): Promise<ActionResult<Delivery>> {
  return run(brand, async (user) => {
    await need(brand, user, ...replyNeeds(input));
    await requireReopened(brand, [ticketId], input.note ? "add a note" : "reply");
    // Without "Set Closed", a reply that would close the ticket leaves it open.
    const noAutoClose = !input.note && !input.status && !(await can(brand, user.id, "status:closed"));
    const r = await postReply(brand, ticketId, user, { ...input, noAutoClose });
    if (!input.note) await settleHandOffTasks(brand, [ticketId]);
    if (input.status === "solved" && !input.note) await sendSurveysOnSolve(brand, [ticketId], user.name);
    return r;
  });
}

/** Hide, unhide or delete a Facebook / Instagram comment on the brand's own post. */
export async function moderateCommentAction(brand: string, ticketId: string, messageId: string, action: "hide" | "unhide" | "delete"): Promise<ActionResult<string | null>> {
  return run(brand, async (user) => {
    await requireReopened(brand, [ticketId], "hide or delete comments");
    const { moderateComment } = await import("@/lib/cx/inbox/social");
    return moderateComment(brand, ticketId, messageId, action, { id: user.id, name: user.name });
  });
}

/** Edit or delete a reply the team already posted, on the platform too (own replies, or anyone's with the permission). */
export async function manageReplyAction(brand: string, ticketId: string, messageId: string, action: "edit" | "delete", text?: string): Promise<ActionResult<string | null>> {
  return run(brand, async (user) => {
    await requireReopened(brand, [ticketId], action === "edit" ? "edit replies" : "delete replies");
    const { manageSentReply } = await import("@/lib/cx/inbox/social");
    return manageSentReply(brand, ticketId, messageId, action, text ?? null, { id: user.id, name: user.name });
  });
}

/** Fetch new LinkedIn comments and mentions now (normally every 5 minutes). */
export async function syncLinkedInAction(brand: string): Promise<ActionResult<number>> {
  return run(brand, async () => {
    const { pollLinkedIn } = await import("@/lib/cx/inbox/linkedin");
    return pollLinkedIn(brand, true);
  });
}

/**
 * Check LinkedIn now and say what LinkedIn returned for each page: how many @mentions it has (it keeps 60 days),
 * the newest one, and how many were new since the last check. Tells "LinkedIn has nothing new" from a fault.
 */
export async function checkLinkedInAction(brand: string): Promise<ActionResult<string>> {
  return run(brand, async () => {
    const { pollLinkedIn } = await import("@/lib/cx/inbox/linkedin");
    const stored = await pollLinkedIn(brand, true);
    const chans = await query<{ name: string; last_error: string | null; config: { liLast?: { posts: number; comments: number; mentions: number; newestMention: string | null; newMentions: number } } }>(
      "SELECT name, last_error, config FROM cx_channels WHERE project_id=$1 AND kind='linkedin' AND status<>'paused' ORDER BY name", [brand]);
    const day = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
    const lines = chans.map((c) => {
      const l = c.config?.liLast;
      if (!l) return `${c.name}: not checked${c.last_error ? ` (${c.last_error})` : ""}.`;
      const newest = l.newestMention ? `newest ${day(l.newestMention)}` : "none";
      return `${c.name}: LinkedIn returned ${l.mentions} page mention${l.mentions === 1 ? "" : "s"} (${newest}), ${l.newMentions} since the last check; ${l.comments} new comment${l.comments === 1 ? "" : "s"} on its ${l.posts} latest posts.${c.last_error ? ` Error: ${c.last_error}` : ""}`;
    });
    return [`${stored} new item${stored === 1 ? "" : "s"} added to Tickets.`, ...lines].join("\n");
  }, { revalidate: true });
}

export async function mergeAction(brand: string, targetId: string, sourceIds: string[], numbers: number[] = []): Promise<ActionResult<number>> {
  return run(brand, async (user) => {
    const ids = [...sourceIds];
    if (numbers.length) {
      const rows = await query<{ id: string; number: number }>("SELECT id,number FROM cx_tickets WHERE project_id=$1 AND number = ANY($2)", [brand, numbers]);
      const missing = numbers.filter((n) => !rows.some((r) => r.number === n));
      if (missing.length) throw new AppError(`Ticket ${missing.map((n) => `#${n}`).join(", ")} not found.`);
      ids.push(...rows.map((r) => r.id));
    }
    await need(brand, user, { perm: "link_merge", what: "merge tickets" });
    await requireReopened(brand, [targetId, ...ids], "merge it");
    return mergeTickets(brand, targetId, ids, user.name);
  });
}

export async function suggestReplyAction(brand: string, ticketId: string): Promise<ActionResult<string | null>> {
  return run(brand, async (u) => {
    await need(brand, u, { perm: "ai_suggest", what: "use AI reply suggestions" });
    const { project } = await brandUser(brand);
    const d = await getTicket(brand, ticketId);
    if (!d) throw new AppError("Ticket not found.", 404);
    const conversation = d.messages.filter((m) => m.direction !== "note").slice(-20).map((m) => ({ from: m.direction === "in" ? ("customer" as const) : ("agent" as const), text: m.body.slice(0, 3000) }));
    // null = no AI key (the UI explains how to connect one); a configured provider that fails is an error.
    if (!aiConfigured()) return null;
    const reply = await suggestReply({ brand: project.name, conversation });
    if (reply === null) throw new AppError("The AI provider did not answer. Try again.", 502);
    return reply;
  }, { revalidate: false });
}

export async function cannedUsedAction(brand: string, id: string): Promise<ActionResult<null>> {
  return run(brand, async (u) => { await need(brand, u, { perm: "templates", what: "use response templates" }); await useCanned(brand, id); return null; }, { revalidate: false });
}

/**
 * Response templates for the reply box (fresh on every open, so one saved a minute ago is there), and whether
 * this user may add templates (roles with the Automation settings permission).
 */
export async function listTemplatesAction(brand: string): Promise<ActionResult<{ templates: Canned[]; canEdit: boolean; brandName: string }>> {
  return run(brand, async (u) => {
    await need(brand, u, { perm: "templates", what: "use response templates" });
    const [{ listCanned }, [p]] = await Promise.all([
      import("@/lib/cx/inbox/store"),
      query<{ name: string }>("SELECT name FROM projects WHERE id=$1", [brand]),
    ]);
    const [templates, canEdit] = await Promise.all([listCanned(brand), can(brand, u.id, "page:settings.automation")]);
    return { templates, canEdit, brandName: p?.name ?? "" };
  }, { write: false, revalidate: false });
}

/** Save the reply box text as a template everyone in the brand can use (Automation settings permission). */
export async function saveTemplateAction(brand: string, t: { title: string; shortcut: string; body: string }): Promise<ActionResult<null>> {
  return run(brand, async (u) => {
    const { requirePermission } = await import("@/lib/cx/admin/roles");
    await need(brand, u, { perm: "templates", what: "use response templates" });
    await requirePermission(brand, u.id, "page:settings.automation", "add response templates");
    const { saveCanned } = await import("@/lib/cx/inbox/automation");
    await saveCanned(brand, t);
    revalidatePath("/cx/settings/automation");
    return null;
  }, { revalidate: false });
}

export async function newTicketAction(brand: string, input: { name: string; email: string; phone: string; subject: string; body: string; channel: string }): Promise<ActionResult<{ id: string; number: number }>> {
  return run(brand, async (user) => {
    await need(brand, user, { perm: "new_ticket", what: "create tickets" });
    if (!input.subject.trim() || !input.body.trim()) throw new AppError("Subject and description are required.");
    if (!input.name.trim() && !input.email.trim() && !input.phone.trim()) throw new AppError("Add the customer's name, email or phone.");
    if (input.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) throw new AppError("Enter a valid email address.");
    const channel = ["phone", "email", "webform", "livechat", "other"].includes(input.channel) ? input.channel : "other";
    const r = await createTicket({
      projectId: brand, channelKind: channel, contact: { name: input.name || null, email: input.email || null, phone: input.phone || null },
      subject: input.subject.trim(), body: input.body.trim(), authorName: input.name.trim() || input.email.trim() || input.phone.trim(),
    });
    await updateTickets(brand, [r.id], { status: "open" }, user.name);
    return { id: r.id, number: r.number };
  });
}

// ---------------------------------------------------------------- reminders, parent–child, assignment, email

export const saveReminderAction = async (brand: string, input: { id?: string; ticketId: string; remindAt: string; note: string; userIds: string[] }) =>
  run(brand, async (u) => { await need(brand, u, { perm: "tasks", what: "add tasks or reminders" }); await requireReopened(brand, [input.ticketId], "set a reminder"); await saveReminder(brand, u, input); return null; });
export const deleteReminderAction = async (brand: string, id: string) => run(brand, async (u) => { await need(brand, u, { perm: "tasks", what: "add tasks or reminders" }); await deleteReminder(brand, u, id); return null; });

export const createChildAction = async (brand: string, parentId: string, input: { subject: string; body: string; assigneeId?: string | null }) =>
  run(brand, async (u) => { await need(brand, u, { perm: "link_merge", what: "link child and parent tickets" }); await requireReopened(brand, [parentId], "add a child ticket"); return createChildTicket(brand, parentId, u, input); });
export const linkParentAction = async (brand: string, childId: string, parentNumber: number) => run(brand, async (u) => { await need(brand, u, { perm: "link_merge", what: "link child and parent tickets" }); await requireReopened(brand, [childId], "link it to a parent"); await linkParent(brand, childId, parentNumber, u.name); return null; });
export const unlinkParentAction = async (brand: string, childId: string) => run(brand, async (u) => { await need(brand, u, { perm: "link_merge", what: "link child and parent tickets" }); await requireReopened(brand, [childId], "unlink it"); await unlinkParent(brand, childId, u.name); return null; });

export const assignAction = async (brand: string, ticketId: string, input: { assigneeId: string | null; note: string; attachmentIds: string[] }) =>
  run(brand, async (u) => { await need(brand, u, { perm: "assign", what: "assign tickets" }, ...(input.attachmentIds?.length ? [{ perm: "attach" as const, what: "attach files" }] : [])); await requireReopened(brand, [ticketId], "assign it"); await assignWithNote(brand, ticketId, u, input); return null; });

/** Admin/supervisor: leave a private coaching note for the agent who handled the ticket. Notifies that
 *  agent (alerts, optionally tasks); does not change ticket status or send anything to the customer. */
export const coachingNoteAction = async (brand: string, ticketId: string, input: { note: string; alsoTask?: boolean }) =>
  run(brand, async (u, role) => {
    if (!["owner", "admin", "supervisor"].includes(role)) throw new AppError("Only admins and supervisors can leave a coaching note.", 403);
    return coachingNote(brand, ticketId, u, input);
  });

export const sendEmailAction = async (brand: string, ticketId: string, input: EmailInput) =>
  run(brand, async (u) => { await need(brand, u, { perm: "send_email", what: "email, forward or escalate" }, ...(input.attachmentIds?.length ? [{ perm: "attach" as const, what: "attach files" }] : [])); await requireReopened(brand, [ticketId], "send an email"); return sendTicketEmail(brand, ticketId, u, input); });

export type ClassNode = { id: string; parentId: string | null; label: string; level: number; sentiment: string | null };
/** The brand's classification tree for the Classify button (hidden ones left out). */
export async function classificationTreeAction(brand: string): Promise<ActionResult<{ nodes: ClassNode[]; current: Record<string, string[]>; canSetUp: boolean }>> {
  return run(brand, async (_u, role) => {
    const { getClassificationTree } = await import("@/lib/cx/admin/fields");
    const nodes = (await getClassificationTree(brand)).filter((n) => !n.hidden).map((n) => ({ id: n.id, parentId: n.parentId, label: n.label, level: n.level, sentiment: n.sentiment }));
    return { nodes, current: {}, canSetUp: role === "owner" || role === "admin" };
  }, { write: false, revalidate: false });
}
/** One click: a starter classification tree for a university (Super Admin / Admin; only when none exists). */
export async function seedClassificationsAction(brand: string): Promise<ActionResult<number>> {
  return run(brand, async (u, role) => {
    if (role !== "owner" && role !== "admin") throw new AppError("Only the Super Admin or an Admin can set up classifications.", 403);
    const { getClassificationTree, saveClassification } = await import("@/lib/cx/admin/fields");
    if ((await getClassificationTree(brand)).length) throw new AppError("Classifications are already set up. Edit them in Settings → Fields.");
    const { UNIVERSITY_CLASSIFICATIONS } = await import("@/lib/cx/admin/classification-starter");
    let n = 0;
    for (const top of UNIVERSITY_CLASSIFICATIONS) {
      const id = await saveClassification(brand, { parentId: null, label: top.label, sentiment: top.sentiment ?? null, hidden: false });
      n++;
      for (const sub of top.children ?? []) { await saveClassification(brand, { parentId: id, label: sub.label, sentiment: sub.sentiment ?? null, hidden: false }); n++; }
    }
    const { track } = await import("@/lib/cx/admin/activity");
    await track(brand, "classification.seed", `${n} classifications`, u.name);
    return n;
  });
}

export const classifyAction = async (brand: string, ticketId: string, input: { classificationIds?: string[]; values?: Record<string, unknown> }) =>
  run(brand, async (u) => { await need(brand, u, { perm: "classify", what: "classify tickets or edit fields" }); await requireReopened(brand, [ticketId], "classify it"); await classifyTicket(brand, ticketId, input, u.id); return null; });

// ---------------------------------------------------------------- personal settings, ticket settings

export const savePrefsAction = async (brand: string, patch: Partial<InboxPrefs>) => run(brand, (u) => savePrefs(u.id, patch), { write: false });
export const saveSignatureAction = async (brand: string, input: { body: string; imageFileId: string | null; enabled: boolean }) =>
  run(brand, async (u) => { await saveSignature(brand, u.id, input); return null; });
export const saveSettingsAction = async (brand: string, patch: Partial<InboxSettings>) =>
  run(brand, async (_u, role) => {
    if (!["owner", "admin"].includes(role)) throw new AppError("Only brand admins can change ticket settings.", 403);
    return saveInboxSettings(brand, patch);
  });

// ---------------------------------------------------------------- AI helpers (null when no AI key)

export const aiRewriteAction = async (brand: string, kind: "grammar" | "translate", text: string, lang?: string) =>
  run(brand, async (u) => { await need(brand, u, { perm: "ai_rewrite", what: "use AI to fix or translate drafts" }); return aiRewrite(kind, text, lang); }, { revalidate: false });
const TRANSLATE = { perm: "translate", what: "translate messages" } as const;
export const translateTextAction = async (brand: string, text: string, lang = "English") => run(brand, async (u) => {
  await need(brand, u, TRANSLATE);
  const { translateText } = await import("@/lib/cx/inbox/workspace");
  return translateText(String(text ?? ""), lang);
}, { write: false, revalidate: false });
export const translateMessageAction = async (brand: string, messageId: string, lang: string) =>
  run(brand, async (u) => { await need(brand, u, TRANSLATE); return translateMessage(brand, messageId, lang); }, { write: false, revalidate: false });
export const summarizeAction = async (brand: string, ticketId: string) =>
  run(brand, async (u) => { await need(brand, u, { perm: "ai_summary", what: "summarise tickets with AI" }); return summarizeTicket(brand, ticketId); }, { write: false, revalidate: false });

// ---------------------------------------------------------------- LinkedIn people (tagging in replies)

/** People to tag in a LinkedIn reply, by name, notes or tags. */
export async function searchLinkedInPeopleAction(brand: string, q: string): Promise<ActionResult<import("@/lib/cx/inbox/linkedin-people").TagPerson[]>> {
  return run(brand, async (u) => {
    await need(brand, u, { perm: "linkedin_tag", what: "tag people in LinkedIn replies" });
    const { tagPeople } = await import("@/lib/cx/inbox/linkedin-people");
    return tagPeople(brand, q.slice(0, 60), 8);
  }, { write: false, revalidate: false });
}

/** AI: a warm comment for a LinkedIn post that tags relevant PU people from the directory. */
export async function suggestLinkedInTagsAction(brand: string, ticketId: string, opts: { allowNoCandidates?: boolean } = {}): Promise<ActionResult<{ comment: string; mentions: import("@/lib/cx/inbox/linkedin-people").TagPerson[]; reasons: { urn: string; why: string }[] }>> {
  return run(brand, async (u) => {
    await need(brand, u, { perm: "linkedin_tag", what: "tag people in LinkedIn replies" }, { perm: "ai_suggest", what: "use AI reply suggestions" });
    if (!aiConfigured()) throw new AppError("Connect an AI key (Gemini or Sarvam) to suggest people to tag.");
    const { suggestLinkedInTags } = await import("@/lib/cx/inbox/linkedin-suggest");
    return suggestLinkedInTags(brand, ticketId, opts);
  }, { write: false, revalidate: false });
}

/** The team's notes, tags and (when LinkedIn never gave one) name for a LinkedIn person. */
export async function saveLinkedInPersonAction(brand: string, urn: string, input: { name?: string; notes?: string; tags?: string[] | string; photo_url?: string; profile_url?: string; department?: string }): Promise<ActionResult<null>> {
  return run(brand, async () => {
    const { savePerson } = await import("@/lib/cx/inbox/linkedin-people");
    await savePerson(brand, urn, input);
    revalidatePath("/cx/settings/linkedin-people");
    return null;
  });
}

/** Super Admin / admin review of how a closed ticket was handled; the agent is notified. */
export async function saveTicketReviewAction(brand: string, ticketId: string, input: { rating: number; verdict: string; comment: string }): Promise<ActionResult<import("@/lib/cx/inbox/reviews").TicketReview | null>> {
  return run(brand, async (user, role) => {
    const { saveTicketReview } = await import("@/lib/cx/inbox/reviews");
    return saveTicketReview(brand, { id: user.id, name: user.name }, role, ticketId, input as never);
  });
}
export async function deleteTicketReviewAction(brand: string, ticketId: string): Promise<ActionResult<null>> {
  return run(brand, async (_user, role) => {
    const { deleteTicketReview } = await import("@/lib/cx/inbox/reviews");
    await deleteTicketReview(brand, role, ticketId);
    return null;
  });
}

/** The brand's connected LinkedIn pages, for "Replying as" on a post that tags several of them. */
export async function linkedInPagesAction(brand: string): Promise<ActionResult<{ id: string; name: string; urn: string }[]>> {
  return run(brand, async () => {
    const { query } = await import("@/lib/db");
    return query<{ id: string; name: string; urn: string }>("SELECT id, name, COALESCE(config->>'accountId','') AS urn FROM cx_channels WHERE project_id=$1 AND kind='linkedin' AND status<>'paused' ORDER BY name", [brand]);
  }, { write: false, revalidate: false });
}

export type ReplyProfile = { id: string; name: string; handle: string; avatar: string | null; urn: string };
/** The brand's connected profiles of one network, for "Comment from" (photo, name, @handle). */
export async function replyProfilesAction(brand: string, kind: string): Promise<ActionResult<ReplyProfile[]>> {
  return run(brand, async () => {
    if (!["facebook", "instagram", "linkedin"].includes(kind)) return [];
    const { query } = await import("@/lib/db");
    const rows = await query<{ id: string; name: string; config: Record<string, unknown> | null }>("SELECT id, name, config FROM cx_channels WHERE project_id=$1 AND kind=$2 AND status<>'paused' ORDER BY name", [brand, kind]);
    const s = (v: unknown) => (typeof v === "string" ? v : "");
    return rows.map((r) => ({
      id: r.id, name: r.name, urn: s(r.config?.accountId),
      handle: s(r.config?.username).replace(/^@/, "") || s(r.config?.label),
      avatar: /^https:\/\//.test(s(r.config?.avatar)) ? s(r.config?.avatar) : null,
    }));
  }, { write: false, revalidate: false });
}

/** Name a LinkedIn member from their ticket (LinkedIn does not send names for posts that mention the page). */
export async function nameLinkedInPersonAction(brand: string, urn: string, name: string, profileUrl = ""): Promise<ActionResult<null>> {
  return run(brand, async () => {
    const { nameLinkedInPerson } = await import("@/lib/cx/inbox/linkedin-people");
    await nameLinkedInPerson(brand, urn, name, profileUrl);
    return null;
  });
}

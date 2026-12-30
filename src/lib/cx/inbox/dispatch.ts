import { query, transaction } from "@/lib/db";
import { AppError } from "@/lib/domain";
import { channelInfo, metaGraphUrl } from "@/lib/cx/channels";
import { pickWhatsAppSender } from "@/lib/cx/providers";
import { channelSecret, type EmailConfig } from "./channels";
import { sendEmail } from "./email";
import { asAttachment, claimFiles, getFiles, readFileBytes, type FileRow } from "./files";
import { crmLabel, isCrmStatus, isTicketLocked, quoteMessage, toEmailHtml, toPlainText, toStored, type CrmStatus } from "./model";
import { getInboxSettings } from "./settings";
import { insertMessage, iso, logEvent, setOverlay, type Status } from "./store";
import { replySubject } from "./threading";
import { notifyMentions, signatureParts } from "./workspace";
import { parseMetaThread } from "./webhooks";
import { buildCommentMentions } from "./linkedin-text";

/**
 * Agent replies and internal notes. Replies are delivered through the ticket's channel where this
 * server can send (email via SMTP, live chat via the widget, web form via the brand's email channel,
 * WhatsApp/Meta when their tokens are configured); otherwise the reply is stored and marked as such.
 * Replies can carry attachments, a per-user signature (email), hyperlinks and target a specific
 * email in the thread (reply-on-reply). Notes notify @mentioned agents.
 */
export type Delivery = { delivery: "sent" | "stored" | "failed"; note: string | null; /** The ticket's stored status after the reply (the UI says what happened from this). */ status?: string };
export type ReplyInput = { body: string; note?: boolean; status?: Status | CrmStatus | null; attachmentIds?: string[]; replyToId?: string | null; signature?: boolean; /** Facebook/Instagram comment threads: DM the commenter instead of replying in public. */ privateReply?: boolean;
  /** LinkedIn: people tagged in the reply ("@Name" in the text), shown as mentions on LinkedIn. */ mentions?: { name: string; urn: string }[];
  /** Reply as another connected page / account of the brand (LinkedIn, Facebook, Instagram). */ asChannelId?: string | null;
  /** Also post the same reply from these other connected profiles of the same network ("Comment from" with several ticked). */ alsoChannelIds?: string[];
  /** Set by the server for people without "Set Closed": the reply leaves the ticket open instead of closing it. */ noAutoClose?: boolean };

export async function postReply(projectId: string, ticketId: string, user: { id: string; name: string }, input: ReplyInput): Promise<Delivery> {
  const body = input.body.trim();
  const files = await getFiles(projectId, input.attachmentIds ?? []);
  if (!body && !files.length) throw new AppError("Write a message first.");
  if (body.length > 20_000) throw new AppError("Message is too long.");
  const settings = await getInboxSettings(projectId);
  const [t] = await query<{ id: string; number: number; subject: string; status: string; overlay: string | null; resolved_at: string | null; assignee_id: string | null; channel_kind: string; channel_id: string | null; external_thread_id: string | null; contact_email: string | null; contact_phone: string | null; handles: Record<string, string> | null; first_response_at: string | null; open_children: number }>(
    `SELECT t.id,t.number,t.subject,t.status,t.resolved_at,t.assignee_id,tm.crm_status AS overlay,t.channel_kind,t.channel_id,t.external_thread_id,t.first_response_at,c.email AS contact_email,c.phone AS contact_phone,c.handles,
            (SELECT count(*)::int FROM cx_inbox_ticket_meta k JOIN cx_tickets ct ON ct.id=k.ticket_id WHERE k.parent_id=t.id AND ct.status NOT IN ('solved','closed')) AS open_children
       FROM cx_tickets t LEFT JOIN cx_inbox_ticket_meta tm ON tm.ticket_id=t.id LEFT JOIN cx_contacts c ON c.id=t.contact_id WHERE t.id=$1 AND t.project_id=$2`,
    [ticketId, projectId],
  );
  if (!t) throw new AppError("Ticket not found.", 404);
  const locked = isTicketLocked({ status: t.status, resolved_at: iso(t.resolved_at) }, settings.lockDays);
  const attachments = files.map(asAttachment);
  if (input.note) {
    const mid = await transaction(async (q) => {
      const id = await insertMessage(q, ticketId, { direction: "note", authorName: user.name, authorUserId: user.id, body, attachments });
      await q("UPDATE cx_tickets SET updated_at=now() WHERE id=$1", [ticketId]);
      return id;
    });
    await claimFiles(projectId, ticketId, files.map((f) => f.id));
    await notifyMentions(projectId, t, mid, body, user).catch(() => []);
    return { delivery: "stored", note: null };
  }
  if (locked) throw new AppError(`This ticket is locked (resolved more than ${settings.lockDays} days ago). Create a new ticket to reply.`, 409);
  if (input.status && !isCrmStatus(input.status)) throw new AppError("Invalid status.");
  if (settings.requireStatusOnReply && !input.status) throw new AppError("Choose the ticket status to send with this reply (required by your ticket settings).");
  const stored = input.status ? toStored(input.status as CrmStatus) : null;
  if (stored && ["solved", "closed"].includes(stored.status) && t.open_children > 0) throw new AppError(`#${t.number} stays open until its ${t.open_children} child ticket${t.open_children > 1 ? "s are" : " is"} closed.`, 409);

  let replyTo: { id: string; external_id: string | null; author_name: string; created_at: string; body: string } | null = null;
  if (input.replyToId) {
    [replyTo] = await query<{ id: string; external_id: string | null; author_name: string; created_at: string; body: string }>("SELECT id,external_id,author_name,created_at,body FROM cx_messages WHERE id=$1 AND ticket_id=$2", [input.replyToId, ticketId]);
    if (replyTo) replyTo.created_at = iso(replyTo.created_at)!;
  }
  let result: Delivery = { delivery: "stored", note: null };
  let externalId: string | null = null;
  /** Other connected accounts this reply went out from (not the ticket's own). */
  const sentFrom: string[] = [];
  try {
    const r = await deliver(projectId, t, body, { files, replyTo, signatureUser: input.signature === false ? null : user.id, privateReply: !!input.privateReply, mentions: input.mentions, asChannelId: input.asChannelId ?? null });
    result = r.result;
    externalId = r.externalId;
    if (result.delivery === "sent" && input.asChannelId && input.asChannelId !== t.channel_id && !input.privateReply) sentFrom.push(input.asChannelId);
    // "Comment from" with several profiles ticked: the same reply from each of the others; their outcome is noted.
    const extra = [...new Set((input.alsoChannelIds ?? []).filter((id) => id && id !== (input.asChannelId ?? t.channel_id)))].slice(0, 20);
    if (extra.length && !input.note && !input.privateReply && result.delivery === "sent") {
      const names = new Map((await query<{ id: string; name: string }>("SELECT id, name FROM cx_channels WHERE project_id=$1 AND id = ANY($2)", [projectId, extra])).map((c) => [c.id, c.name]));
      const ok: string[] = [], bad: string[] = [];
      for (const id of extra) {
        try {
          const x = await deliver(projectId, t, body, { replyTo, mentions: input.mentions, asChannelId: id });
          if (x.result.delivery === "sent") sentFrom.push(id);
          (x.result.delivery === "sent" ? ok : bad).push(x.result.delivery === "sent" ? names.get(id) ?? id : `${names.get(id) ?? id} (${x.result.note ?? "not sent"})`);
        } catch (e) {
          bad.push(`${names.get(id) ?? id} (${e instanceof Error ? e.message.slice(0, 120) : "failed"})`);
        }
      }
      result = { ...result, note: [result.note, ok.length ? `Also posted from ${ok.join(", ")}.` : "", bad.length ? `Not posted from ${bad.join("; ")}.` : ""].filter(Boolean).join(" ") || null };
    }
  } catch (e) {
    result = { delivery: "failed", note: e instanceof Error ? e.message.slice(0, 300) : "Delivery failed" };
  }
  // A reply without a chosen status closes the ticket (the setting, on by default): answered is done, and if the
  // customer writes again that is a new ticket. Live chat stays open (one chat, one ticket); a failed send, or a
  // parent with open child tickets, stays open too.
  const autoClose = !stored && settings.closeOnReply && !input.noAutoClose && t.channel_kind !== "livechat" && result.delivery !== "failed" && t.open_children === 0;
  const nextStatus = autoClose ? "closed" : stored?.status ?? (t.status === "new" ? "open" : t.status === "solved" || t.status === "closed" ? "open" : t.status);
  await transaction(async (q) => {
    // A LinkedIn reply is kept as LinkedIn shows it: tagged names without "@", highlighted.
    const tagged = t.channel_kind === "linkedin" && input.mentions?.length ? buildCommentMentions(body, input.mentions) : null;
    const mid = await insertMessage(q, ticketId, { direction: "out", authorName: user.name, authorUserId: user.id, body: tagged?.text ?? body, attachments, externalId, delivery: result.delivery, deliveryError: result.note });
    if (replyTo) await q("INSERT INTO cx_inbox_message_meta(message_id,reply_to) VALUES($1,$2)", [mid, replyTo.id]);
    // Posted from another connected profile: deleting or editing it later must act as that profile.
    if (externalId && input.asChannelId && input.asChannelId !== t.channel_id && !input.privateReply)
      await q("INSERT INTO cx_inbox_message_meta(message_id,via_channel_id) VALUES($1,$2) ON CONFLICT(message_id) DO UPDATE SET via_channel_id=$2", [mid, input.asChannelId]);
    if (tagged?.attributes.length) {
      const people = input.mentions!;
      const spans = tagged.attributes.map((a, i) => ({ kind: "mention", start: a.start, length: a.length, urn: String((a.value as any).person?.person ?? (a.value as any).organization?.organization ?? people[i]?.urn ?? ""), name: tagged.text.slice(a.start, a.start + a.length) }));
      await q("INSERT INTO cx_inbox_message_meta(message_id,rich) VALUES($1,$2::jsonb) ON CONFLICT(message_id) DO UPDATE SET rich=$2::jsonb", [mid, JSON.stringify(spans)]);
    }
    const counts = result.delivery !== "failed";
    await q(
      `UPDATE cx_tickets SET updated_at=now(), status=$2, first_response_at=CASE WHEN $3 THEN COALESCE(first_response_at, now()) ELSE first_response_at END,
              resolved_at=CASE WHEN $2 IN ('solved','closed') THEN COALESCE(resolved_at, now()) ELSE NULL END,
              assignee_id=COALESCE(assignee_id,$4) WHERE id=$1`,
      [ticketId, nextStatus, counts, user.id],
    );
    // Overlay: explicit status wins; otherwise a reply clears "Reopened" (ticket becomes Responded) and keeps WIP / Follow-up.
    if (stored) await setOverlay(q, ticketId, stored.overlay, ["solved", "closed"].includes(t.status) && !["solved", "closed"].includes(stored.status));
    else if (autoClose ? !!t.overlay : t.overlay === "reopened" || (t.overlay && ["solved", "closed"].includes(t.status))) await setOverlay(q, ticketId, null);
    if (input.status) await logEvent(q, ticketId, user.name, "update", `replied with status → ${crmLabel(input.status)}`);
    else if (autoClose) await logEvent(q, ticketId, user.name, "update", "status → Closed (replied)");
    else if (nextStatus !== t.status) await logEvent(q, ticketId, user.name, "update", `status → ${nextStatus.replace("_", " ")}`);
  });
  await claimFiles(projectId, ticketId, files.map((f) => f.id));
  // Answering an unassigned ticket makes it yours: in your queue if you're an agent, out of the queue otherwise
  // (so the queue never takes back a ticket a supervisor is answering).
  if (!t.assignee_id) {
    const { handOff } = await import("@/lib/cx/admin/queue");
    await handOff(projectId, [ticketId], user.id).catch((e) => console.error("[cx] reply hand-off", e));
  }
  // Replied from other tagged accounts too ("Comment from" with several ticked): their tickets for the same post are answered.
  if (sentFrom.length) await closeSiblingTickets(projectId, ticketId, sentFrom, user.name);
  return { ...result, status: nextStatus };
}

/**
 * A post that tags several of the brand's accounts has one ticket per account. When one reply goes out from
 * several of them at once, the other accounts' tickets for the same post are closed as answered.
 */
async function closeSiblingTickets(projectId: string, ticketId: string, channelIds: string[], actor: string) {
  const rows = await query<{ id: string }>(
    `SELECT s.id FROM cx_tickets t JOIN cx_tickets s ON s.project_id=t.project_id AND s.external_thread_id=t.external_thread_id AND s.id<>t.id
      WHERE t.id=$1 AND t.project_id=$2 AND t.external_thread_id IS NOT NULL AND s.channel_id = ANY($3::text[]) AND s.status NOT IN ('solved','closed')`,
    [ticketId, projectId, channelIds],
  );
  if (!rows.length) return 0;
  const [src] = await query<{ number: number }>("SELECT number FROM cx_tickets WHERE id=$1", [ticketId]);
  await transaction(async (q) => {
    for (const r of rows) {
      await q("UPDATE cx_tickets SET status='closed', updated_at=now(), first_response_at=COALESCE(first_response_at, now()), resolved_at=COALESCE(resolved_at, now()) WHERE id=$1", [r.id]);
      await setOverlay(q, r.id, null);
      await logEvent(q, r.id, actor, "update", `status → Closed (answered from this account in #${src?.number ?? "?"})`);
    }
  });
  const { settleHandOffTasks } = await import("@/lib/cx/ops/tasks");
  await settleHandOffTasks(projectId, rows.map((r) => r.id));
  return rows.length;
}

type T = { id: string; number: number; subject: string; channel_kind: string; channel_id: string | null; external_thread_id?: string | null; contact_email: string | null; contact_phone: string | null; handles: Record<string, string> | null };
type Extra = { files?: FileRow[]; replyTo?: { external_id: string | null; author_name: string; created_at: string; body: string } | null; signatureUser?: string | null; privateReply?: boolean; mentions?: { name: string; urn: string }[]; asChannelId?: string | null };

/** Which Meta messaging mode a DM reply may use, given hours since the customer's last message (pure). */
export function messagingTag(ageHours: number | null, humanAgent: boolean): "response" | "human_agent" | "closed" {
  if (ageHours === null || ageHours < 24) return "response";
  if (humanAgent && ageHours < 7 * 24) return "human_agent";
  return "closed";
}
async function lastInboundAgeHours(ticketId: string) {
  const [r] = await query<{ at: string | null }>("SELECT max(created_at) AS at FROM cx_messages WHERE ticket_id=$1 AND direction='in'", [ticketId]);
  return r?.at ? (Date.now() - new Date(r.at).getTime()) / 3_600_000 : null;
}
async function lastInboundExternalId(ticketId: string) {
  const [r] = await query<{ external_id: string | null }>("SELECT external_id FROM cx_messages WHERE ticket_id=$1 AND direction='in' AND external_id IS NOT NULL ORDER BY created_at DESC LIMIT 1", [ticketId]);
  return r?.external_id ?? null;
}

async function deliver(projectId: string, t: T, body: string, extra: Extra = {}): Promise<{ result: Delivery; externalId: string | null }> {
  const kind = t.channel_kind;
  if (kind === "livechat") return { result: { delivery: "sent", note: null }, externalId: null };
  if (kind === "email" || kind === "webform") {
    if (!t.contact_email) return { result: { delivery: "stored", note: "The customer has no email address, so the reply was stored only." }, externalId: null };
    type Ch = { id: string; config: EmailConfig; secret_enc: string | null };
    let [ch] = kind === "email" && t.channel_id ? await query<Ch>("SELECT id,config,secret_enc FROM cx_channels WHERE id=$1 AND project_id=$2 AND kind='email'", [t.channel_id, projectId]) : [];
    if (!ch) [ch] = await query<Ch>("SELECT id,config,secret_enc FROM cx_channels WHERE project_id=$1 AND kind='email' AND status<>'paused' ORDER BY created_at LIMIT 1", [projectId]);
    if (!ch) return { result: { delivery: "stored", note: "Connect an email channel (Settings → Channels) to send web form replies by email. The reply was stored." }, externalId: null };
    const ids = await query<{ external_id: string; direction: string }>("SELECT lower(external_id) AS external_id,direction FROM cx_messages WHERE ticket_id=$1 AND external_id IS NOT NULL AND external_id LIKE '%@%' ORDER BY created_at", [t.id]);
    const target = extra.replyTo?.external_id?.includes("@") ? extra.replyTo.external_id.toLowerCase() : null;
    const lastIn = target ?? [...ids].reverse().find((m) => m.direction === "in")?.external_id ?? ids.at(-1)?.external_id ?? null;
    const sig = extra.signatureUser ? await signatureParts(projectId, extra.signatureUser) : null;
    const quoted = extra.replyTo ? quoteMessage(extra.replyTo) : "";
    const files = await Promise.all((extra.files ?? []).map(async (f) => ({ filename: f.filename, content: await readFileBytes(f), contentType: f.mime })));
    const externalId = await sendEmail(ch, {
      to: t.contact_email, subject: replySubject(t.subject, t.number),
      text: toPlainText(body, sig?.text) + quoted,
      html: toEmailHtml(body, sig ? { text: sig.text, imageCid: sig.image?.cid } : null) + (quoted ? `<blockquote style="margin:12px 0 0;padding-left:10px;border-left:3px solid #ccc;color:#666;white-space:pre-wrap">${quoted.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</blockquote>` : ""),
      inReplyTo: lastIn, references: ids.map((m) => m.external_id).slice(-20),
      attachments: [...files, ...(sig?.image ? [sig.image] : [])],
    });
    return { result: { delivery: "sent", note: null }, externalId };
  }
  const plain = toPlainText(body) + ((extra.files ?? []).length ? `\n\n(${(extra.files ?? []).length} attachment(s) could not be sent on this channel)` : "");
  if (kind === "whatsapp") {
    // Send from the number the conversation came in on (channel config.accountId = phone number id).
    const [ch] = t.channel_id ? await query<{ secret_enc: string | null; config: { accountId?: string } | null }>("SELECT secret_enc,config FROM cx_channels WHERE id=$1 AND project_id=$2", [t.channel_id, projectId]) : [];
    const sender = pickWhatsAppSender(ch ? { phoneId: ch.config?.accountId ?? null, token: channelSecret(ch) } : null, process.env);
    const to = t.handles?.whatsapp ?? t.contact_phone?.replace(/^\+/, "");
    if (!sender || !to) return { result: { delivery: "stored", note: "WhatsApp sending needs WHATSAPP_TOKEN on the server and the phone number id (the channel's account id or WHATSAPP_PHONE_NUMBER_ID). The reply was stored only." }, externalId: null };
    const { token, phoneId } = sender;
    const r = await fetch(`${metaGraphUrl()}/${phoneId}/messages`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: plain } }), signal: AbortSignal.timeout(20_000) });
    const d = (await r.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
    if (!r.ok) throw new Error(d.error?.message ?? `WhatsApp API ${r.status}`);
    return { result: { delivery: "sent", note: null }, externalId: d.messages?.[0]?.id ?? null };
  }
  if ((kind === "facebook" || kind === "instagram") && t.channel_id) {
    // Another connected profile of the brand on the same network may answer (checked here, not trusted from the browser).
    let fromId = t.channel_id;
    if (extra.asChannelId && extra.asChannelId !== t.channel_id) {
      const [ok] = await query<{ id: string }>("SELECT id FROM cx_channels WHERE id=$1 AND project_id=$2 AND kind=$3 AND status<>'paused'", [extra.asChannelId, projectId, kind]);
      if (!ok) throw new AppError(`That ${kind === "facebook" ? "Facebook Page" : "Instagram account"} is not connected to this brand.`, 400);
      fromId = ok.id;
    }
    const [ch] = await query<{ project_id: string; secret_enc: string | null; config: { accountId?: string; humanAgent?: boolean } }>("SELECT project_id,secret_enc,config FROM cx_channels WHERE id=$1", [fromId]);
    const { graph, metaToken } = await import("./social");
    // The channel's Page token, else the brand's Publishing token for the same account, else META_PAGE_ACCESS_TOKEN.
    const token = ch ? await metaToken(ch, kind) : null;
    const thread = parseMetaThread(t.external_thread_id);
    const net = kind === "facebook" ? "Facebook" : "Instagram";
    if (thread) {
      // Public thread (comment, mention, tag, review): answer in public on the post, or privately by DM to the commenter.
      if (!token) return { result: { delivery: "stored", note: `Replying to ${net} comments needs a Page access token on the channel (or the Page connected in Publishing). The reply was stored only.` }, externalId: null };
      const target = extra.replyTo?.external_id && !extra.replyTo.external_id.startsWith("tag:") ? extra.replyTo.external_id : null;
      if (extra.privateReply) {
        const commentId = target ?? (thread.kind === "igm" ? thread.commentId : thread.kind === "fbc" || thread.kind === "igc" ? (await lastInboundExternalId(t.id)) : null);
        if (!commentId) return { result: { delivery: "stored", note: `A private reply needs a ${net} comment to answer. The reply was stored only.` }, externalId: null };
        // Meta allows one private reply per comment, within 7 days of the comment (same endpoint for FB and IG with a Page token).
        const d = await graph("me/messages", token, { recipient: JSON.stringify({ comment_id: commentId }), message: JSON.stringify({ text: plain }) });
        return { result: { delivery: "sent", note: "Sent as a private message to the commenter." }, externalId: d.message_id ? String(d.message_id) : null };
      }
      if (thread.kind === "igt") return { result: { delivery: "stored", note: "Instagram's API can't comment on posts you're only photo-tagged in. The reply was stored; answer on Instagram using the post link in the ticket." }, externalId: null };
      const d =
        thread.kind === "fbc" ? await graph(`${target ?? thread.id}/comments`, token, { message: plain })
        : thread.kind === "fbp" || thread.kind === "fbr" ? await graph(`${thread.id}/comments`, token, { message: plain })
        // Instagram only accepts replies on top-level comments, so replies always go under the thread's root comment.
        : thread.kind === "igc" ? await graph(`${thread.id}/replies`, token, { message: plain })
        : await graph(`${ch.config?.accountId}/mentions`, token, { media_id: thread.id, ...(thread.commentId ? { comment_id: thread.commentId } : {}), message: plain });
      return { result: { delivery: "sent", note: null }, externalId: d.id ? String(d.id) : null };
    }
    const psid = t.handles?.[kind];
    if (!token || !psid) return { result: { delivery: "stored", note: `Sending ${kind === "facebook" ? "Messenger" : "Instagram"} replies needs a Page access token on the channel (or the Page connected in Publishing). The reply was stored only.` }, externalId: null };
    // Messaging window: 24 h after the customer's last message; up to 7 days with the Human Agent tag (Meta approval).
    const age = await lastInboundAgeHours(t.id);
    const tag = messagingTag(age, !!ch?.config?.humanAgent);
    if (tag === "closed")
      return { result: { delivery: "stored", note: ch?.config?.humanAgent ? `The customer's last message is over 7 days old, so ${net} doesn't allow a reply. The reply was stored only.` : `The customer's last message is over 24 hours old. ${net} only allows replies within 24 hours (7 days with the Human Agent permission, enable it on the channel once Meta approves it). The reply was stored only.` }, externalId: null };
    const d = await graph("me/messages", token, {
      recipient: JSON.stringify({ id: psid }),
      message: JSON.stringify({ text: plain }),
      ...(tag === "human_agent" ? { messaging_type: "MESSAGE_TAG", tag: "HUMAN_AGENT" } : { messaging_type: "RESPONSE" }),
    });
    return { result: { delivery: "sent", note: tag === "human_agent" ? "Sent with the Human Agent tag (outside the 24-hour window)." : null }, externalId: d.message_id ? String(d.message_id) : null };
  }
  if (kind === "linkedin") {
    const { sendLinkedInReply } = await import("./linkedin");
    // Tagged people: "@Name" becomes "Name" plus a LinkedIn mention attribute at its position.
    const { text, attributes } = buildCommentMentions(plain, extra.mentions ?? []);
    // Another connected LinkedIn page of this brand may answer (checked here, not trusted from the browser).
    let channelId = t.channel_id;
    if (extra.asChannelId && extra.asChannelId !== t.channel_id) {
      const [ok] = await query<{ id: string }>("SELECT id FROM cx_channels WHERE id=$1 AND project_id=$2 AND kind='linkedin' AND status<>'paused'", [extra.asChannelId, projectId]);
      if (!ok) throw new AppError("That LinkedIn page is not connected to this brand.", 400);
      channelId = ok.id;
    }
    const externalId = await sendLinkedInReply(projectId, channelId, t.external_thread_id ?? null, text, attributes);
    if (externalId === null) return { result: { delivery: "stored", note: "Replying on LinkedIn needs an access token on the channel (or LinkedIn connected in Publishing). The reply was stored only." }, externalId: null };
    return { result: { delivery: "sent", note: null }, externalId };
  }
  if (kind === "gbp") {
    // Google review: the reply is posted as the business on Google (one reply per review; a new one replaces it).
    const { parseReviewThread } = await import("@/lib/cx/google/model");
    const review = parseReviewThread(t.external_thread_id);
    if (!review) return { result: { delivery: "stored", note: "This ticket isn't linked to a Google review, so the reply was stored only." }, externalId: null };
    const { replyToReview } = await import("@/lib/cx/google/gbp");
    const [prior] = await query("SELECT 1 FROM cx_messages WHERE ticket_id=$1 AND direction='out' AND delivery='sent'", [t.id]);
    const externalId = await replyToReview(projectId, review, plain);
    return { result: { delivery: "sent", note: prior ? "Google keeps one reply per review: this replaced the earlier reply." : null }, externalId };
  }
  if (kind === "x") {
    // Replying to an X ticket posts a real reply to the post the ticket came from, as the connected account.
    // The same code the Listening screen's Reply uses, so there is one X reply path and one set of errors.
    const { replyItem, ticketTarget, X_LIMIT } = await import("@/lib/cx/engage");
    const target = await ticketTarget(projectId, t.id).catch(() => null);
    if (!target?.id || target.network !== "x")
      return { result: { delivery: "stored", note: "This X ticket has no post to reply to (the original may have been deleted). The reply was stored; answer on X using the link in the ticket." }, externalId: null };
    if (plain.length > X_LIMIT)
      return { result: { delivery: "stored", note: `X allows ${X_LIMIT} characters and this reply is ${plain.length}. It was stored, not posted — shorten it by ${plain.length - X_LIMIT} and send again.` }, externalId: null };
    const r = await replyItem(projectId, target, plain);
    // The link is part of the note so "sent" can be checked against the post itself, not taken on trust.
    return { result: { delivery: "sent", note: `Posted on X as ${r.as}.${r.url ? ` ${r.url}` : ""}` }, externalId: r.id ?? null };
  }
  if (kind === "discord" || kind === "discourse" || kind === "telegram") {
    const { sendConnectorReply } = await import("@/lib/cx/admin/connectors");
    const externalId = await sendConnectorReply(projectId, t.id, plain);
    return { result: { delivery: "sent", note: null }, externalId };
  }
  const name = channelInfo(kind)?.name ?? kind;
  return { result: { delivery: "stored", note: `Replies to ${name} can't be sent from here yet — the reply was stored; post it on ${name} directly.` }, externalId: null };
}

/**
 * After tickets are solved: send the brand's auto-send CSAT/NPS survey link (Surveys module) as an outbound
 * message on email, live chat and web form tickets. Sent at most once per ticket and survey.
 */
export async function sendSurveysOnSolve(projectId: string, ticketIds: string[], actor: string) {
  const { surveyLinkForTicket } = await import("@/lib/cx/insights/surveys");
  let sent = 0;
  for (const id of ticketIds.slice(0, 100)) {
    try {
      const [t] = await query<T & { status: string }>(
        `SELECT t.id,t.number,t.subject,t.status,t.channel_kind,t.channel_id,c.email AS contact_email,c.phone AS contact_phone,c.handles
           FROM cx_tickets t LEFT JOIN cx_contacts c ON c.id=t.contact_id WHERE t.id=$1 AND t.project_id=$2`,
        [id, projectId],
      );
      if (!t || t.status !== "solved" || !SURVEY_CHANNELS.has(t.channel_kind)) continue;
      const link = await surveyLinkForTicket(projectId, id);
      if (!link) return sent; // brand has no active auto-send survey
      const [dupe] = await query("SELECT 1 FROM cx_messages WHERE ticket_id=$1 AND direction='out' AND position($2 in body) > 0", [id, link.url]);
      if (dupe) continue;
      let result: Delivery = { delivery: "stored", note: null };
      let externalId: string | null = null;
      try {
        const r = await deliver(projectId, t, link.text);
        result = r.result;
        externalId = r.externalId;
      } catch (e) {
        result = { delivery: "failed", note: e instanceof Error ? e.message.slice(0, 300) : "Delivery failed" };
      }
      await transaction(async (q) => {
        await insertMessage(q, id, { direction: "out", authorName: `${actor} (survey)`, body: link.text, externalId, delivery: result.delivery, deliveryError: result.note });
        await logEvent(q, id, actor, "survey", `Satisfaction survey ${result.delivery === "sent" ? "sent" : result.delivery === "failed" ? "failed to send" : "stored"}`);
      });
      if (result.delivery === "sent") sent++;
    } catch (e) {
      console.error("[cx inbox] survey on solve", e);
    }
  }
  return sent;
}
const SURVEY_CHANNELS = new Set(["email", "livechat", "webform"]);

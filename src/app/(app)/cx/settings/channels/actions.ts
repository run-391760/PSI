"use server";

import { revalidatePath } from "next/cache";
import { actionError, type ActionResult } from "@/app/(app)/projects/actions";
import { AppError } from "@/lib/domain";
import { createChannel, deleteChannel, getChannel, updateChannel, type EmailConfig } from "@/lib/cx/inbox/channels";
import { syncEmailChannel, testEmail } from "@/lib/cx/inbox/email";
import { channelSecret } from "@/lib/cx/inbox/channels";
import { brandUser as brandUser_ } from "@/lib/cx/inbox/guard";
import { ensureInboxJobs } from "@/lib/cx/inbox/jobs";
import { assertIpAllowed } from "@/lib/cx/admin/ip";
import { claimProfile, setProfileColor } from "@/lib/cx/admin/profiles";
import { requirePermission } from "@/lib/cx/admin/roles";

/** Brand access + Settings: channels permission + the brand's IP allowlist. */
async function brandUser(brand: string) {
  const r = await brandUser_(brand);
  await requirePermission(brand, r.user.id, "page:settings.channels", "change channels");
  await assertIpAllowed(brand, r.user.id);
  return r;
}

const done = () => {
  revalidatePath("/cx/settings/channels");
  revalidatePath("/cx/settings/clusters");
  revalidatePath("/cx/inbox");
};

export type EmailInput = Omit<EmailConfig, "lastUid" | "uidValidity" | "imported" | "lastCheck"> & { name: string; password: string };
function emailConfig(i: EmailInput): EmailConfig {
  const host = (h: string) => h.trim().toLowerCase().replace(/^[a-z]+:\/\//, "");
  const c: EmailConfig = {
    imapHost: host(i.imapHost), imapPort: Number(i.imapPort) || 993, imapSecure: !!i.imapSecure,
    smtpHost: host(i.smtpHost), smtpPort: Number(i.smtpPort) || 465, smtpSecure: !!i.smtpSecure,
    user: i.user.trim(), fromAddress: (i.fromAddress || i.user).trim(), fromName: i.fromName.trim(), mailbox: i.mailbox.trim() || "INBOX",
  };
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(c.imapHost) || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(c.smtpHost)) throw new AppError("Enter valid IMAP and SMTP host names.");
  if (!c.user) throw new AppError("Enter the mailbox user name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.fromAddress)) throw new AppError("Enter a valid From address.");
  return c;
}

export async function testEmailAction(brand: string, input: EmailInput, channelId?: string): Promise<ActionResult<{ imap: string | null; smtp: string | null; messages: number | null }>> {
  try {
    await brandUser(brand);
    let pass = input.password;
    if (!pass && channelId) pass = channelSecret(await getChannel(brand, channelId)) ?? "";
    if (!pass) return { ok: false, error: "Enter the app password." };
    return { ok: true, data: await testEmail(emailConfig(input), pass) };
  } catch (e) {
    return actionError(e);
  }
}

export async function saveEmailAction(brand: string, input: EmailInput, channelId?: string): Promise<ActionResult<string>> {
  try {
    const { user } = await brandUser(brand);
    const cfg = emailConfig(input);
    let id = channelId;
    if (id) await updateChannel(brand, id, { name: input.name || cfg.fromAddress, config: cfg, secret: input.password || null });
    else {
      if (!input.password) return { ok: false, error: "Enter the app password." };
      id = await createChannel(brand, "email", input.name || cfg.fromAddress, cfg, input.password);
    }
    await claimProfile(brand, id, user.id);
    await ensureInboxJobs(brand, user.id, true);
    done();
    return { ok: true, data: id };
  } catch (e) {
    return actionError(e);
  }
}

export async function syncEmailAction(brand: string, channelId: string): Promise<ActionResult<{ imported: number; threaded: number }>> {
  try {
    await brandUser(brand);
    const ch = await getChannel(brand, channelId);
    const r = await syncEmailChannel({ id: ch.id, project_id: brand, config: ch.config as EmailConfig, secret_enc: ch.secret_enc });
    done();
    return { ok: true, data: { imported: r.imported ?? 0, threaded: (r as { threaded?: number }).threaded ?? 0 } };
  } catch (e) {
    done();
    return actionError(e);
  }
}

export async function saveChannelAction(brand: string, kind: "livechat" | "webform" | "whatsapp" | "facebook" | "instagram" | "linkedin", name: string, config: Record<string, unknown>, channelId?: string, secret?: string, clearSecret?: boolean): Promise<ActionResult<string>> {
  try {
    const { user } = await brandUser(brand);
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(config)) clean[k] = typeof v === "string" ? v.slice(0, 1000) : typeof v === "boolean" ? v : v;
    if (typeof clean.color === "string" && !/^#[0-9a-f]{6}$/i.test(clean.color)) throw new AppError("Color must be a hex value like #4f46e5.");
    if (["whatsapp", "facebook", "instagram", "linkedin"].includes(kind) && !String(clean.accountId ?? "").trim()) throw new AppError("Enter the account / page id.");
    if (kind === "linkedin" && !/^urn:li:organization:\d+$/.test(String(clean.accountId).trim())) throw new AppError("Enter the organization as urn:li:organization:123456.");
    let id = channelId;
    if (id) await updateChannel(brand, id, { name, config: clean, secret: secret || null, clearSecret: !!clearSecret && !secret });
    else id = await createChannel(brand, kind, name, clean, secret || null);
    await claimProfile(brand, id, user.id);
    await ensureInboxJobs(brand, user.id, false);
    if (kind === "facebook" || kind === "instagram") {
      // Subscribe the Page to messages, comments/posts, mentions and reviews, and record what Meta granted.
      // The token need not be in this save: a profile edited without retyping it keeps the stored one. Gating
      // on a freshly typed token is how Pages ended up subscribed to only some of their fields, or to none —
      // and Instagram never subscribed at all, so its comments and mentions never arrived.
      await subscribeChannelWebhooks(brand, id, kind, String(clean.accountId), secret);
    }
    if (kind === "instagram" || kind === "linkedin" || kind === "whatsapp") {
      // The profile's own photo for its card right away (Instagram photo, LinkedIn page logo, WhatsApp business
      // photo); the inbox chain keeps it fresh. Cosmetic: never fails the save.
      const { query } = await import("@/lib/db");
      await query("UPDATE cx_channels SET config = config - 'avatarAt' WHERE id=$1", [id]).catch(() => {});
      await import("@/lib/cx/avatars").then((a) => a.refreshChannelAvatars(brand, id!)).catch(() => {});
    }
    done();
    return { ok: true, data: id };
  } catch (e) {
    return actionError(e);
  }
}

export async function channelStatusAction(brand: string, channelId: string, status: "active" | "paused"): Promise<ActionResult<null>> {
  try {
    await brandUser(brand);
    await updateChannel(brand, channelId, { status });
    done();
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}

export async function deleteChannelAction(brand: string, channelId: string): Promise<ActionResult<null>> {
  try {
    await brandUser(brand);
    await deleteChannel(brand, channelId);
    done();
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}

export async function profileColorAction(brand: string, channelId: string, color: string): Promise<ActionResult<null>> {
  try {
    await brandUser(brand);
    await setProfileColor(brand, channelId, color);
    done();
    return { ok: true, data: null };
  } catch (e) {
    return actionError(e);
  }
}


/**
 * Subscribe one profile's Page and record the outcome on it. Never fatal: a profile that cannot subscribe is
 * still saved, with the reason shown on its card. Returns what happened, for the caller to report.
 */
async function subscribeChannelWebhooks(
  brand: string,
  channelId: string,
  kind: string,
  accountId: string,
  secret?: string,
): Promise<"ok" | "gap" | "failed" | "no-token"> {
  const { subscribeForChannel, webhookGapNote } = await import("@/lib/cx/inbox/social");
  const { setChannelResult } = await import("@/lib/cx/inbox/channels");
  let token = secret?.trim() || "";
  if (!token) {
    const row = await getChannel(brand, channelId).catch(() => null);
    token = (row && channelSecret(row)) || "";
  }
  if (!token) return "no-token";
  try {
    const { granted } = await subscribeForChannel(kind, accountId, token);
    const note = webhookGapNote(granted);
    await setChannelResult(channelId, note);
    return note ? "gap" : "ok";
  } catch (e) {
    await setChannelResult(channelId, `Webhook subscription: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    return "failed";
  }
}

/**
 * Re-subscribe every Facebook and Instagram profile that has a stored token, or one of them.
 *
 * Needed because subscription used to run only when a token was typed into the save, so profiles whose token
 * was entered once and never retyped stayed subscribed to whatever they had — or to nothing.
 */
export async function resubscribeWebhooksAction(brand: string, channelId?: string): Promise<ActionResult<string>> {
  try {
    await brandUser(brand);
    const { listChannels } = await import("@/lib/cx/inbox/channels");
    const rows = (await listChannels(brand)).filter(
      (c) => (c.kind === "facebook" || c.kind === "instagram") && c.has_secret && (!channelId || c.id === channelId),
    );
    if (!rows.length)
      throw new AppError(channelId ? "This profile has no stored access token, so there is nothing to subscribe." : "No Facebook or Instagram profile has a stored access token yet.");
    const counts = { ok: 0, gap: 0, failed: 0, "no-token": 0 };
    for (const c of rows) counts[await subscribeChannelWebhooks(brand, c.id, c.kind, String(c.config?.accountId ?? ""))]++;
    done();
    const parts = [`${counts.ok + counts.gap} profile${counts.ok + counts.gap === 1 ? "" : "s"} subscribed`];
    if (counts.gap) parts.push(`${counts.gap} granted less than asked — see the profile`);
    if (counts.failed) parts.push(`${counts.failed} refused by Meta`);
    if (counts["no-token"]) parts.push(`${counts["no-token"]} had no usable token`);
    return { ok: true, data: parts.join(". ") + "." };
  } catch (e) {
    return actionError(e);
  }
}
